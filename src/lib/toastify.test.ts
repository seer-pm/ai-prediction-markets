import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OPTIMISM_MAX_TX_GAS } from "@/utils/constants";

// The RPC, the wallet and the session key are the edges; what is under test is how the batch loop
// simulates, signs, funds and retries around them.
const chain = vi.hoisted(() => ({
  simulateContract: vi.fn(),
  getBlockNumber: vi.fn(),
  getTransactionCount: vi.fn(),
  waitForTransactionReceipt: vi.fn(),
  getTransactionReceipt: vi.fn(),
  estimateFeesPerGas: vi.fn(),
  authorizeSessionKey: vi.fn(),
  fundSessionKey: vi.fn(),
  dataFee: vi.fn(),
  prepareTransactionRequest: vi.fn(),
  signTransaction: vi.fn(),
  sendRawTransaction: vi.fn(),
  /** What the page hears of each provider's own answer to a send */
  onResponse: undefined as unknown as (answer: { method: string; error?: unknown }) => void,
  fateOf: vi.fn(),
  writeContract: vi.fn(),
  sendCalls: vi.fn(),
  waitForCallsStatus: vi.fn(),
}));

vi.mock("@wagmi/core", () => ({
  simulateContract: chain.simulateContract,
  getBlockNumber: chain.getBlockNumber,
  getTransactionCount: chain.getTransactionCount,
  waitForTransactionReceipt: chain.waitForTransactionReceipt,
  estimateFeesPerGas: chain.estimateFeesPerGas,
  getCallsStatus: vi.fn(),
  getTransactionReceipt: chain.getTransactionReceipt,
  waitForCallsStatus: chain.waitForCallsStatus,
  ConnectorNotConnectedError: class extends Error {},
}));
vi.mock("@/config/wagmi", () => ({ config: {}, OPTIMISM_TRANSPORT: {} }));
vi.mock("@/utils/onOptimism", () => ({ writeContract: () => chain.writeContract, sendCalls: () => chain.sendCalls }));
vi.mock("@/hooks/useCheck7702Support", () => ({}));
vi.mock("./on-chain/sessionKey", () => ({
  authorizeSessionKey: chain.authorizeSessionKey,
  fundSessionKey: chain.fundSessionKey,
  readOwner: async () => OWNER,
}));
vi.mock("./on-chain/sentOnce", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./on-chain/sentOnce")>()),
  fateOf: chain.fateOf,
}));
vi.mock("./on-chain/runGas", () => ({ dataFee: chain.dataFee }));
vi.mock("viem", async (importOriginal) => ({
  ...(await importOriginal<typeof import("viem")>()),
  createWalletClient: () => ({
    prepareTransactionRequest: chain.prepareTransactionRequest,
    signTransaction: chain.signTransaction,
    sendRawTransaction: chain.sendRawTransaction,
    transport: { onResponse: (heard: typeof chain.onResponse) => void (chain.onResponse = heard) },
  }),
}));

const OWNER = "0x1111111111111111111111111111111111111111";
const EXECUTOR = "0x00000000000000000000000000000000000000ee";
const call = { to: "0x00000000000000000000000000000000000000c1", data: "0x" } as const;
const batch = (message: string) => ({ calls: [call], message, skipFailCalls: false });

// The nonces the batches were signed with, in order.
const signedNonces = () =>
  chain.prepareTransactionRequest.mock.calls.map(([request]) => request.nonce as number);
const sentBytes = () => chain.sendRawTransaction.mock.calls.map(([args]) => args.serializedTransaction);

// `lastSentBlock` and the nonce tracker are module state; a fresh module per test keeps one test's
// transactions out of the next.
const load = async () => {
  vi.resetModules();
  return import("./toastify");
};

beforeEach(() => {
  // `restoreMocks` clears implementations between tests, so every edge is re-armed here.
  chain.estimateFeesPerGas.mockResolvedValue({ maxFeePerGas: 10n, maxPriorityFeePerGas: 1n });
  chain.authorizeSessionKey.mockResolvedValue({ address: "0x00000000000000000000000000000000000000aa" });
  chain.fundSessionKey.mockReset().mockResolvedValue(undefined);
  chain.dataFee.mockResolvedValue(7n);
  chain.simulateContract.mockReset().mockResolvedValue({ request: {} });
  // The node answering reads is one block behind the one that returned the receipt.
  chain.getBlockNumber.mockReset().mockResolvedValue(99n);
  chain.getTransactionCount.mockReset().mockResolvedValue(5);
  chain.waitForTransactionReceipt.mockReset().mockResolvedValue({
    status: "success",
    blockNumber: 100n,
    transactionHash: "0xhash",
  });
  chain.prepareTransactionRequest.mockReset().mockImplementation(async (request) => request);
  // Distinct bytes per nonce, so a re-sign is visible in what was sent.
  chain.signTransaction
    .mockReset()
    .mockImplementation(async (request) => `0x${request.nonce.toString(16).padStart(2, "0")}aa`);
  chain.sendRawTransaction.mockReset().mockResolvedValue("0xignored");
  chain.fateOf.mockReset().mockResolvedValue("open");
  localStorage.clear();
});

describe("what became of one transaction", () => {
  const landed = { status: "success", blockNumber: 100n, transactionHash: "0xhash" };
  const send = async () => "0xhash" as const;
  beforeEach(() => {
    chain.getTransactionReceipt.mockReset();
    vi.useFakeTimers();
  });
  afterEach(() => void vi.useRealTimers());

  it("is asked of the chain again after the wait for it broke: it was sent", async () => {
    chain.waitForTransactionReceipt.mockRejectedValue(new Error("HTTP request failed."));
    chain.getTransactionReceipt.mockRejectedValueOnce(new Error("HTTP request failed.")).mockResolvedValue(landed);
    const { handleTx } = await load();
    const result = handleTx(send, { of: "deposit" });
    await vi.advanceTimersByTimeAsync(5000);
    await expect(result).resolves.toEqual({ status: true, receipt: landed });
  });

  it("is a failure when it reverted, with the transaction to look up", async () => {
    // wagmi throws its guess at the reason instead of answering with the receipt
    chain.waitForTransactionReceipt.mockRejectedValue(new Error("execution reverted"));
    chain.getTransactionReceipt.mockResolvedValue({ ...landed, status: "reverted" });
    const { handleTx } = await load();
    await expect(handleTx(send, { of: "deposit" })).resolves.toMatchObject({
      status: false,
      hash: "0xhash",
      error: { message: "The transaction reverted on chain.", hash: "0xhash" },
    });
  });

  it("is a failure when the wallet cancelled it, though the one in its place went through", async () => {
    chain.waitForTransactionReceipt.mockImplementation(async (_, { onReplaced }) => {
      onReplaced({ reason: "cancelled" });
      return landed;
    });
    const { handleTx } = await load();
    await expect(handleTx(send, { of: "deposit" })).resolves.toMatchObject({
      status: false,
      error: { message: "The transaction was cancelled in your wallet." },
    });
  });

  it("asks nothing of the chain when the wallet refused to send it", async () => {
    const { handleTx } = await load();
    const refused = new Error("User rejected the request.");
    await expect(handleTx(() => Promise.reject(refused), { of: "deposit" })).resolves.toEqual({
      status: false,
      error: refused,
      hash: undefined,
      isSent: false,
    });
    expect(chain.getTransactionReceipt).not.toHaveBeenCalled();
  });

  it("is unconfirmed, not failed, when no receipt ever comes", async () => {
    vi.stubGlobal("window", { innerWidth: 1440 });
    try {
      chain.waitForTransactionReceipt.mockRejectedValue(new Error("Timed out"));
      chain.getTransactionReceipt.mockRejectedValue(new Error("not found"));
      const { toastifyTx } = await load();
      const result = toastifyTx(send, { of: "deposit" });
      await vi.advanceTimersByTimeAsync(75_000);
      await expect(result).resolves.toMatchObject({
        status: false,
        error: { message: "Sent, but not confirmed yet.", hash: "0xhash" },
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("what a page loaded again can still look up", () => {
  const HASH = `0x${"ab".repeat(32)}` as const;
  const kept = () => localStorage.getItem("deep:sent") ?? "";
  beforeEach(() => {
    localStorage.clear();
    chain.getTransactionReceipt.mockReset();
    vi.useFakeTimers();
  });
  afterEach(() => void vi.useRealTimers());
  const ends = async (receipt: object | undefined) => {
    chain.waitForTransactionReceipt.mockRejectedValue(new Error("Timed out"));
    if (receipt) chain.getTransactionReceipt.mockResolvedValue({ blockNumber: 100n, transactionHash: HASH, ...receipt });
    else chain.getTransactionReceipt.mockRejectedValue(new Error("not found"));
    const { handleTx } = await load();
    const result = handleTx(async () => HASH, { of: "deposit" });
    await vi.advanceTimersByTimeAsync(1);
    const during = kept();
    await vi.advanceTimersByTimeAsync(75_000);
    return { during, ...(await result) };
  };

  it("is one that nobody confirmed", async () => {
    expect((await ends(undefined)).status).toBe(false);
    expect(kept()).toContain(HASH);
  });

  it("is not one that went through or was refused", async () => {
    for (const status of ["success", "reverted"]) {
      await ends({ status });
      expect(kept()).toBe("");
    }
  });
});

describe("what counts as a trade of the user's own", () => {
  it("is a run that sent something, not one that stopped before", async () => {
    chain.simulateContract.mockRejectedValue(new Error("execution reverted"));
    const { toastifyBatchTxSessionKey } = await load();
    const { useOwnTradeStore } = await import("@/stores/ownTradeStore");
    await toastifyBatchTxSessionKey(EXECUTOR, [batch("mint")], vi.fn());
    expect(useOwnTradeStore.getState().sent).toBe(false);
    chain.simulateContract.mockResolvedValue({ request: {} });
    await toastifyBatchTxSessionKey(EXECUTOR, [batch("mint")], vi.fn());
    expect(useOwnTradeStore.getState().sent).toBe(true);
  });
});

describe("simulation after a batch lands", () => {
  it("simulates the next batch no earlier than the block of the last receipt", async () => {
    const { toastifyBatchTxSessionKey } = await load();

    const result = await toastifyBatchTxSessionKey(EXECUTOR, [batch("mint"), batch("split")], vi.fn());

    expect(result.status).toBe(true);
    expect(chain.simulateContract.mock.calls[1][1].blockNumber).toBe(100n);
  });

  it("retries a failed simulation, so a lagging node does not stop the run", async () => {
    chain.simulateContract
      .mockResolvedValueOnce({ request: {} })
      .mockRejectedValueOnce(new Error("header not found"))
      .mockResolvedValue({ request: {} });
    const { toastifyBatchTxSessionKey } = await load();

    const result = await toastifyBatchTxSessionKey(EXECUTOR, [batch("mint"), batch("split")], vi.fn());

    expect(result.status).toBe(true);
    expect(chain.sendRawTransaction).toHaveBeenCalledTimes(2);
  });

  it("reports how many batches landed when a later one really fails", async () => {
    chain.simulateContract
      .mockResolvedValueOnce({ request: {} })
      .mockRejectedValue(new Error("execution reverted"));
    const { toastifyBatchTxSessionKey } = await load();

    const result = await toastifyBatchTxSessionKey(EXECUTOR, [batch("mint"), batch("split")], vi.fn());

    expect(result).toMatchObject({ status: false, completedBatches: 1 });
    // One simulation for the mint, then the full retry budget for the split before giving up.
    expect(chain.simulateContract).toHaveBeenCalledTimes(4);
    expect(chain.sendRawTransaction).toHaveBeenCalledTimes(1);
  });
});

describe("nonce", () => {
  it("resends the identical signed bytes when a send errors, so a batch can land only once", async () => {
    chain.sendRawTransaction.mockRejectedValueOnce(new Error("fetch failed")).mockResolvedValue("0x");
    const { toastifyBatchTxSessionKey } = await load();

    const result = await toastifyBatchTxSessionKey(EXECUTOR, [batch("mint")], vi.fn());

    expect(result.status).toBe(true);
    expect(signedNonces()).toEqual([5]);
    expect(sentBytes()).toEqual(["0x05aa", "0x05aa"]);
  });

  it("takes 'already known' as sent and waits for that transaction", async () => {
    chain.sendRawTransaction.mockRejectedValue(new Error("already known"));
    const { toastifyBatchTxSessionKey } = await load();

    const result = await toastifyBatchTxSessionKey(EXECUTOR, [batch("mint")], vi.fn());

    expect(result.status).toBe(true);
    expect(chain.sendRawTransaction).toHaveBeenCalledTimes(1);
  });

  it("re-signs with a later nonce when another transaction is shown to hold the first one", async () => {
    chain.fateOf.mockResolvedValue("void");
    chain.sendRawTransaction.mockRejectedValueOnce(new Error("nonce too low")).mockResolvedValue("0x");
    const { toastifyBatchTxSessionKey } = await load();

    const result = await toastifyBatchTxSessionKey(EXECUTOR, [batch("mint")], vi.fn());

    expect(result.status).toBe(true);
    expect(signedNonces()).toEqual([5, 6]);
  });

  it("never re-signs once the bytes may have reached a node — nonce too low then means it landed", async () => {
    chain.sendRawTransaction
      .mockRejectedValueOnce(new Error("fetch failed"))
      .mockRejectedValueOnce(new Error("nonce too low"));
    const { toastifyBatchTxSessionKey } = await load();

    const result = await toastifyBatchTxSessionKey(EXECUTOR, [batch("mint")], vi.fn());

    expect(result.status).toBe(true);
    expect(signedNonces()).toEqual([5]);
  });

  it("never reuses a nonce across batches, even when the node's count is stale", async () => {
    // The node keeps reporting 5 though batch one already used it.
    const { toastifyBatchTxSessionKey } = await load();

    await toastifyBatchTxSessionKey(EXECUTOR, [batch("mint"), batch("split")], vi.fn());

    expect(signedNonces()).toEqual([5, 6]);
  });
});

describe("a batch whose send does not say what became of it", () => {
  const landed = { status: "success", blockNumber: 100n, transactionHash: "0xhash" };
  const refusal = (message: string) => Object.assign(new Error(message), { code: -32000 });
  /** The first provider takes it and answers too late; the second is asked and knows that nonce as used */
  const takenAndRefused = async () => {
    chain.onResponse({ method: "eth_sendRawTransaction", error: new Error("The request took too long to respond.") });
    chain.onResponse({ method: "eth_sendRawTransaction", error: refusal("nonce too low") });
    throw refusal("nonce too low");
  };
  const noReceipt = () => {
    chain.waitForTransactionReceipt.mockRejectedValue(new Error("Timed out"));
    chain.getTransactionReceipt.mockReset().mockRejectedValue(new Error("not found"));
  };
  const noted = () => JSON.parse(localStorage.getItem("trade_executor_sent_batches") ?? "{}");
  const run = async (...names: string[]) => {
    const { toastifyBatchTxSessionKey } = await load();
    const result = toastifyBatchTxSessionKey(EXECUTOR, names.map(batch), vi.fn());
    await vi.advanceTimersByTimeAsync(600_000);
    return result;
  };
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it.each([
    ["the first", 0, [5]],
    ["a later one", 1, [5, 6]],
  ])("is signed once when a provider took it and the next says nonce too low: %s", async (_, before, nonces) => {
    for (let i = 0; i < before; i++) chain.sendRawTransaction.mockResolvedValueOnce("0x");
    chain.sendRawTransaction.mockImplementationOnce(takenAndRefused);
    chain.fateOf.mockResolvedValue(landed);
    const result = await run(...["mint", "trade"].slice(0, before + 1));
    expect(signedNonces()).toEqual(nonces);
    expect(result.status).toBe(true);
    expect(noted()).toEqual({});
  });

  it("stops as not confirmed yet when that can't be told, and keeps the nonce and the hash", async () => {
    chain.sendRawTransaction.mockImplementation(takenAndRefused);
    noReceipt();
    const result = await run("mint", "trade");
    expect(signedNonces()).toEqual([5]);
    expect(new Set(sentBytes()).size).toBe(1);
    const [note] = Object.values(noted()) as Array<{ nonce: number; hash: string }>;
    expect(note.nonce).toBe(5);
    expect(result).toMatchObject({
      status: false,
      completedBatches: 0,
      error: { message: "Sent, but not confirmed yet.", hash: note.hash },
    });
  });

  it("stops the same way when every provider knows the nonce as used and none can say by what", async () => {
    chain.sendRawTransaction.mockImplementation(async () => {
      chain.onResponse({ method: "eth_sendRawTransaction", error: refusal("nonce too low") });
      throw refusal("nonce too low");
    });
    noReceipt();
    expect(await run("mint")).toMatchObject({ status: false, error: { message: "Sent, but not confirmed yet." } });
    expect(signedNonces()).toEqual([5]);
  });

  it("is waited for when the receipt is late, without signing again", async () => {
    chain.sendRawTransaction.mockImplementation(takenAndRefused);
    noReceipt();
    const start = Date.now();
    chain.getTransactionReceipt.mockImplementation(async () => {
      if (Date.now() - start < 60_000) throw new Error("not found");
      return landed;
    });
    expect((await run("mint")).status).toBe(true);
    expect(signedNonces()).toEqual([5]);
  });

  it("is noted before it is sent, so that a closed tab forgets nothing", async () => {
    let atSend: unknown;
    chain.sendRawTransaction.mockImplementationOnce(async () => {
      atSend = noted();
      return "0x";
    });
    await run("mint");
    // With the block its simulation passed in as the key, so one in which the key was permitted
    expect(atSend).toMatchObject({ [EXECUTOR]: { nonce: 5, permittedAt: 99 } });
    expect(noted()).toEqual({});
  });

  it("gives way to another one when its nonce turns out taken while it is waited for", async () => {
    noReceipt();
    chain.fateOf.mockResolvedValueOnce("void");
    chain.waitForTransactionReceipt.mockRejectedValueOnce(new Error("Timed out")).mockResolvedValue(landed);
    expect((await run("mint")).status).toBe(true);
    expect(signedNonces()).toEqual([5, 6]);
  });

  it("is a revert when that is what the chain says in the end", async () => {
    chain.sendRawTransaction.mockRejectedValue(new Error("fetch failed"));
    chain.fateOf.mockResolvedValue({ ...landed, status: "reverted" });
    expect(await run("mint")).toMatchObject({
      status: false,
      error: { message: "The transaction reverted on chain." },
    });
    expect(noted()).toEqual({});
  });

  it("counts as sent when no provider answered, and not when every one said no", async () => {
    chain.sendRawTransaction.mockImplementation(async () => {
      chain.onResponse({ method: "eth_sendRawTransaction", error: refusal("transaction rejected") });
      throw refusal("transaction rejected");
    });
    expect(await run("mint")).toMatchObject({ status: false, error: { message: "transaction rejected" } });
    chain.sendRawTransaction.mockImplementation(async () => {
      chain.onResponse({ method: "eth_sendRawTransaction", error: new Error("fetch failed") });
      throw new Error("fetch failed");
    });
    expect(await run("mint")).toMatchObject({ status: false, error: { message: "Sent, but not confirmed yet." } });
  });
});

describe("funds", () => {
  it("funds every batch at the full gas limit and the fee cap the batches are signed with, and the data fee", async () => {
    const { toastifyBatchTxSessionKey } = await load();

    await toastifyBatchTxSessionKey(EXECUTOR, [batch("mint"), batch("split")], vi.fn());

    // Estimate 10 with 50% headroom.
    const feeCap = 15n;
    expect(chain.fundSessionKey.mock.calls[0].slice(0, 2)).toEqual([
      OWNER,
      OPTIMISM_MAX_TX_GAS * 2n * feeCap + 7n,
    ]);
    // Asked for the two transactions as they go out, not for the gas alone
    expect(chain.dataFee.mock.calls[0][0]).toHaveLength(2);
    expect(chain.dataFee.mock.calls[0][0][0]).toBeGreaterThan(200);
    expect(chain.prepareTransactionRequest.mock.calls[0][0]).toMatchObject({
      gas: OPTIMISM_MAX_TX_GAS,
      maxFeePerGas: feeCap,
    });
  });

  it("resends once before asking the user for more gas — a lagging node may not see the top-up", async () => {
    chain.sendRawTransaction
      .mockRejectedValueOnce(new Error("insufficient funds for gas * price + value"))
      .mockResolvedValue("0x");
    const { toastifyBatchTxSessionKey } = await load();

    const result = await toastifyBatchTxSessionKey(EXECUTOR, [batch("mint")], vi.fn());

    expect(result.status).toBe(true);
    // Only the up-front funding: no second wallet prompt.
    expect(chain.fundSessionKey).toHaveBeenCalledTimes(1);
    expect(sentBytes()).toEqual(["0x05aa", "0x05aa"]);
  });
});

describe("a node that has yet to see the gas", () => {
  const refusal = new Error("insufficient funds for gas * price + value");
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("is waited for after the second top-up, which is the only one: the run then goes on by itself", async () => {
    let toppedUpAt = Infinity;
    chain.fundSessionKey.mockImplementation(async () => {
      if (chain.fundSessionKey.mock.calls.length === 2) toppedUpAt = Date.now();
    });
    chain.sendRawTransaction.mockImplementation(async () => {
      if (Date.now() < toppedUpAt + 2500) throw refusal;
      return "0x";
    });
    const { toastifyBatchTxSessionKey } = await load();
    const run = toastifyBatchTxSessionKey(EXECUTOR, [batch("mint")], vi.fn());
    await vi.advanceTimersByTimeAsync(20_000);
    expect(await run).toMatchObject({ status: true });
    expect(chain.fundSessionKey).toHaveBeenCalledTimes(2);
    // Twice the first at most, and one signed transaction, so nothing can go out a second time
    expect(chain.fundSessionKey.mock.calls[1][1]).toBe(2n * chain.fundSessionKey.mock.calls[0][1]);
    expect(new Set(sentBytes()).size).toBe(1);
  });

  it("is given up on in the end, in words that do not send the person for more ETH", async () => {
    chain.sendRawTransaction.mockRejectedValue(refusal);
    const { toastifyBatchTxSessionKey } = await load();
    const run = toastifyBatchTxSessionKey(EXECUTOR, [batch("mint")], vi.fn());
    await vi.advanceTimersByTimeAsync(60_000);
    expect(await run).toMatchObject({
      status: false,
      error: { message: "The network has not taken the gas top-up yet." },
    });
    expect(chain.fundSessionKey).toHaveBeenCalledTimes(2);
  });
});

describe("a deposit that a wallet sends as one bundle", () => {
  it("is not called failed when it was sent and no answer came", async () => {
    vi.useFakeTimers();
    chain.sendCalls.mockReset().mockResolvedValue({ id: "0xbundle" });
    chain.waitForCallsStatus.mockReset().mockRejectedValue(new Error("Timed out."));
    const { toastifySendCallsTx } = await load();
    const { errorKind } = await import("@/utils/errors");
    const sent = toastifySendCallsTx(OWNER, [{ ...call, value: 0n }], {} as never, { of: "deposit" });
    await vi.advanceTimersByTimeAsync(300_000);
    const result = await sent;
    vi.useRealTimers();
    expect(result.status).toBe(false);
    expect(errorKind((result as { error: Error }).error)).toBe("unknown");
  });

  it("is a No when the wallet said No", async () => {
    chain.sendCalls.mockReset().mockRejectedValue(new Error("User rejected the request."));
    const { toastifySendCallsTx } = await load();
    const { errorKind } = await import("@/utils/errors");
    const result = await toastifySendCallsTx(OWNER, [{ ...call, value: 0n }], {} as never, { of: "deposit" });
    expect(errorKind((result as { error: Error }).error)).toBe("stopped");
  });
});

describe("session key", () => {
  it("passes the caller's permission window through, so an unwind does not demand a fresh one", async () => {
    const { toastifyBatchTxSessionKey, UNWIND_MIN_PERMISSION_SECONDS } = await load();

    await toastifyBatchTxSessionKey(EXECUTOR, [batch("merge")], vi.fn(), undefined, {
      minPermissionSeconds: UNWIND_MIN_PERMISSION_SECONDS,
    });

    expect(chain.authorizeSessionKey.mock.calls[0][2]).toBe(5 * 60);
  });
});

describe("the wallet that has to sign", () => {
  it("is the owner's, and a stop says that the money is in the trade wallet", async () => {
    const { toastifyBatchTxSessionKey, toastifyBatchTxOwner } = await load();
    const { WalletStopError } = await import("@/utils/walletGuard");
    const note = "Nothing is lost: what this run holds is in the trade wallet of 0x1111…1111.";

    for (const edge of [chain.authorizeSessionKey, chain.fundSessionKey]) {
      edge.mockRejectedValueOnce(new WalletStopError("Gone."));
      const run = toastifyBatchTxSessionKey(EXECUTOR, [batch("mint")], vi.fn());
      await expect(run).rejects.toMatchObject({ message: "Gone.", note });
    }

    chain.writeContract.mockReset().mockRejectedValue(new WalletStopError("Gone."));
    const result = await toastifyBatchTxOwner(EXECUTOR, [batch("sell")], vi.fn());
    expect(result).toMatchObject({ status: false, error: { message: "Gone.", note } });
    // unnamed, every call of a wallet that dropped out "fails", and is left out as if it could not work
    expect(chain.simulateContract.mock.lastCall![1].account).toBe(OWNER);
    expect(chain.writeContract.mock.lastCall![1].account).toBe(OWNER);
  });
});
