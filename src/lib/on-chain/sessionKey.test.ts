import { afterEach, describe, expect, it, vi } from "vitest";

// The chain and the wallet are the edges; the key's lifecycle and the lock are what is under test.
const chain = vi.hoisted(() => ({
  permitted: "0x0000000000000000000000000000000000000000",
  expire: 0n,
  balances: {} as Record<string, bigint>,
  grant: vi.fn(),
  sent: [] as Array<{ from: string; to: string; value: bigint }>,
  sendFails: false,
  topUp: vi.fn(),
  connected: undefined as string | undefined,
  permittedOn: {} as Record<string, string>,
  fateOf: vi.fn(),
  /** What the top-up and the permission are known as once sent, when no receipt comes */
  unconfirmed: undefined as string | undefined,
  whyNot: undefined as Error | undefined,
}));

vi.mock("@/config/wagmi", () => ({ config: {}, OPTIMISM_TRANSPORT: {} }));
vi.mock("@wagmi/core", () => ({
  readContract: async (_config: unknown, { address, functionName }: { address: string; functionName: string }) =>
    functionName === "owner"
      ? address === EXECUTOR_B
        ? OWNER_B
        : OWNER
      : functionName === "permitted"
        ? (chain.permittedOn[address] ?? chain.permitted)
        : chain.expire,
  getAccount: () => ({ address: chain.connected }),
  // The people's own wallets hold plenty unless a test says otherwise
  getBalance: async (_config: unknown, { address }: { address: string }) => ({
    value: chain.balances[address.toLowerCase()] ?? ([OWNER, OWNER_B].includes(address) ? 10n ** 18n : 0n),
  }),
  estimateFeesPerGas: async () => ({ maxFeePerGas: 1n }),
}));
vi.mock("./sentOnce", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./sentOnce")>()),
  fateOf: chain.fateOf,
}));
vi.mock("@/utils/onOptimism", () => ({
  writeContract: () => async (_config: unknown, request: { account: string; args: [string, bigint] }) => {
    chain.grant(request.args[0], request.account);
    return "0xgrant";
  },
  sendTransaction: () => async (_config: unknown, request: unknown) => chain.topUp(request),
}));
vi.mock("../toastify", () => ({
  handleTx: async (write: () => Promise<unknown>) => {
    try {
      await write();
      if (chain.unconfirmed) {
        return { status: false, error: chain.whyNot ?? new Error("Timed out"), hash: chain.unconfirmed };
      }
      return { status: true, receipt: { blockNumber: 1n } };
    } catch (error) {
      return { status: false, error };
    }
  },
  nextNonce: async () => 0,
  noteNonce: () => {},
  noteSentBlock: () => {},
  waitForSentBlock: async () => {},
}));
vi.mock("viem", async (importOriginal) => ({
  ...(await importOriginal<typeof import("viem")>()),
  createWalletClient: ({ account }: { account: { address: string } }) => ({
    sendTransaction: async ({ to, value }: { to: string; value: bigint }) => {
      if (chain.sendFails) throw new Error("fetch failed");
      chain.sent.push({ from: account.address.toLowerCase(), to, value });
      return "0xsweep";
    },
  }),
}));

import { useOwnTradeStore } from "@/stores/ownTradeStore";
import { describeError, TradeError } from "@/utils/errors";
import { DISCONNECTED, WalletStopError } from "@/utils/walletGuard";
import { hasOpenBatch, noteBatch, notedBatch } from "./sentOnce";
import {
  SessionKeyManager,
  authorizeSessionKey,
  fundSessionKey,
  getSessionAccount,
  sweepRetiredSessionKeys,
  withdrawFundSessionKey,
  withRunLock,
} from "./sessionKey";

const OWNER = "0x00000000000000000000000000000000000000a1";
const EXECUTOR = "0x00000000000000000000000000000000000000e1";
const OWNER_B = "0x00000000000000000000000000000000000000b1";
const EXECUTOR_B = "0x00000000000000000000000000000000000000e2";
const now = () => BigInt(Math.floor(Date.now() / 1000));

/** jsdom has no Web Locks; a single-origin stand-in with the `ifAvailable` semantics used here. */
const installLocks = () => {
  const held = new Set<string>();
  const locks = {
    request: async (
      name: string,
      _options: { ifAvailable: boolean },
      callback: (lock: { name: string } | null) => unknown,
    ) => {
      if (held.has(name)) return callback(null);
      held.add(name);
      try {
        return await callback({ name });
      } finally {
        held.delete(name);
      }
    },
  };
  vi.stubGlobal("navigator", { ...navigator, locks });
};

const deferred = () => {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => (resolve = r));
  return { promise, resolve };
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("withRunLock", () => {
  it("refuses a second run while the first holds the lock", async () => {
    installLocks();
    const first = deferred();
    const running = withRunLock(() => first.promise)();

    await expect(withRunLock(async () => "second")()).rejects.toThrow(
      "Another trade is already running",
    );

    first.resolve();
    await running;
  });

  it("starts each run with nothing sent yet, and leaves that alone when it refuses one", async () => {
    installLocks();
    const { noteSent } = useOwnTradeStore.getState();
    const sent = () => useOwnTradeStore.getState().sent;
    noteSent(); // by an earlier run
    const first = deferred();
    const running = withRunLock(() => first.promise)();
    expect(sent()).toBe(false);
    noteSent(); // by the one under way
    await expect(withRunLock(async () => "second")()).rejects.toThrow("already running");
    expect(sent()).toBe(true);
    first.resolve();
    await running;
  });

  it("releases the lock when a run finishes, so the next one starts", async () => {
    installLocks();
    await withRunLock(async () => "first")();

    await expect(withRunLock(async () => "second")()).resolves.toBe("second");
  });

  it("releases the lock when a run fails", async () => {
    installLocks();
    await expect(
      withRunLock(async () => {
        throw new Error("run failed");
      })(),
    ).rejects.toThrow("run failed");

    await expect(withRunLock(async () => "next")()).resolves.toBe("next");
  });

  it("passes the mutation's arguments through", async () => {
    installLocks();
    const run = withRunLock(async (amount: string, market: string) => `${amount}@${market}`);

    await expect(run("50", "round3")).resolves.toBe("50@round3");
  });

  it("still runs where the browser has no Web Locks", async () => {
    vi.stubGlobal("navigator", { ...navigator, locks: undefined });

    await expect(withRunLock(async () => "ran")()).resolves.toBe("ran");
  });
});

describe("session key rotation", () => {
  // `restoreMocks` clears implementations between tests; storage and chain state are reset here.
  const reset = () => {
    localStorage.clear();
    chain.permitted = "0x0000000000000000000000000000000000000000";
    chain.expire = 0n;
    chain.balances = {};
    chain.grant.mockReset();
    chain.sent = [];
    chain.sendFails = false;
  };
  const currentKey = () => getSessionAccount(() => {}).address;

  it("reuses the key while its permission still runs", async () => {
    reset();
    const key = currentKey();
    SessionKeyManager.markGranted();
    chain.permitted = key;
    chain.expire = now() + 3600n;

    const account = await authorizeSessionKey(EXECUTOR, vi.fn());

    expect(account.address).toBe(key);
    expect(chain.grant).not.toHaveBeenCalled();
    expect(SessionKeyManager.getRetired()).toEqual([]);
  });

  it("grants a new permission to a fresh key once the old one's has run out", async () => {
    reset();
    const old = currentKey();
    SessionKeyManager.markGranted();
    chain.permitted = old;
    chain.expire = now() - 60n;

    const account = await authorizeSessionKey(EXECUTOR, vi.fn());

    expect(account.address).not.toBe(old);
    expect(chain.grant).toHaveBeenCalledWith(account.address, OWNER);
    // The old key is retired, not deleted; holding no gas, the sweep then forgets it.
    await sweepRetiredSessionKeys();
    expect(SessionKeyManager.getRetired()).toEqual([]);
  });

  it("treats a key stored before rotation existed as granted, and rotates it", async () => {
    reset();
    // The shape every key in the field has today: no `granted`, and the old tab bookkeeping.
    const legacy = currentKey();
    const data = SessionKeyManager.getData()!;
    localStorage.setItem(
      "trade_executor_session_key",
      JSON.stringify({ privateKey: data.privateKey, address: data.address, stale: true, createdAt: 0, activeTabs: ["x"] }),
    );
    chain.permitted = legacy;
    chain.expire = now() - 60n;

    const account = await authorizeSessionKey(EXECUTOR, vi.fn());

    expect(account.address).not.toBe(legacy);
  });

  it("keeps a key that never held a permission, so a rejected prompt does not churn keys", async () => {
    reset();
    const fresh = currentKey(); // created, never granted
    chain.permitted = "0x00000000000000000000000000000000000000b0"; // another device's key
    chain.expire = now() + 3600n;

    const account = await authorizeSessionKey(EXECUTOR, vi.fn());

    expect(account.address).toBe(fresh);
    expect(chain.grant).toHaveBeenCalledWith(fresh, OWNER);
  });

  it("does not wait for the full window on an unwind, so it neither prompts nor rotates", async () => {
    reset();
    const key = currentKey();
    SessionKeyManager.markGranted();
    chain.permitted = key;
    chain.expire = now() + 10n * 60n; // 10 minutes left: short of a fresh run's 30, enough for 5

    const account = await authorizeSessionKey(EXECUTOR, vi.fn(), 5 * 60);

    expect(account.address).toBe(key);
    expect(chain.grant).not.toHaveBeenCalled();
  });
});

describe("sweepRetiredSessionKeys", () => {
  const reset = () => {
    localStorage.clear();
    chain.balances = {};
    chain.sent = [];
    chain.sendFails = false;
  };
  const retireCurrentKey = (balance: bigint) => {
    const address = getSessionAccount(() => {}).address;
    chain.balances[address.toLowerCase()] = balance;
    SessionKeyManager.rotate(OWNER);
    return address;
  };

  it("sends a retired key's gas back to the wallet that funded it, then forgets the key", async () => {
    reset();
    const retired = retireCurrentKey(100_000n);

    await sweepRetiredSessionKeys();

    // Fee estimate 1 wei/gas: the transfer keeps back 30,000 for its own gas.
    expect(chain.sent).toEqual([{ from: retired.toLowerCase(), to: OWNER, value: 70_000n }]);
    expect(SessionKeyManager.getRetired()).toEqual([]);
  });

  it("keeps a key whose sweep failed, and retries it next time", async () => {
    reset();
    const retired = retireCurrentKey(100_000n);
    chain.sendFails = true;

    await sweepRetiredSessionKeys();
    expect(SessionKeyManager.getRetired().map((key) => key.address)).toEqual([retired]);

    chain.sendFails = false;
    await sweepRetiredSessionKeys();
    expect(chain.sent).toHaveLength(1);
    expect(SessionKeyManager.getRetired()).toEqual([]);
  });

  it("forgets a key holding less than a transfer would cost, without sending", async () => {
    reset();
    retireCurrentKey(20_000n);

    await sweepRetiredSessionKeys();

    expect(chain.sent).toEqual([]);
    expect(SessionKeyManager.getRetired()).toEqual([]);
  });
});

describe("a run's gas", () => {
  const reset = () => {
    localStorage.clear();
    chain.balances = {};
    chain.sent = [];
    chain.sendFails = false;
    chain.connected = undefined;
    chain.topUp.mockReset();
  };
  const key = () => getSessionAccount(() => {}).address.toLowerCase();

  it("stays on the key while nobody is known to have paid for it", async () => {
    reset(); // runs first: no run in this file has funded a key yet
    chain.balances[key()] = 100_000n;
    await withdrawFundSessionKey();
    expect(chain.sent).toEqual([]);
  });

  it("is asked of the trade wallet's owner, and goes back there when the wallet has moved or gone", async () => {
    reset();
    await fundSessionKey(OWNER, 100_000n, vi.fn());
    expect(chain.topUp).toHaveBeenCalledWith(
      expect.objectContaining({ account: OWNER, value: 100_000n }),
    );
    for (const connected of ["0x00000000000000000000000000000000000000b2", undefined]) {
      chain.connected = connected;
      chain.sent = [];
      chain.balances[key()] = 100_000n;
      await withdrawFundSessionKey();
      expect(chain.sent).toEqual([{ from: key(), to: OWNER, value: 70_000n }]);
    }
  });

  it("passes on why the wallet stopped, and keeps its own words for anything else", async () => {
    reset();
    const stop = new WalletStopError(DISCONNECTED);
    chain.topUp.mockRejectedValueOnce(stop);
    await expect(fundSessionKey(OWNER, 1n, vi.fn())).rejects.toBe(stop);
    chain.topUp.mockRejectedValueOnce(new Error("User rejected the request."));
    const refused = await fundSessionKey(OWNER, 1n, vi.fn()).catch((e) => e);
    expect(refused.message).toBe("The gas top-up was not sent.");
    expect(describeError(refused).headline).toBe("You rejected the request in your wallet.");
  });

  it("says how much ETH is missing and where it goes, without asking for what the wallet cannot pay", async () => {
    reset();
    chain.balances[OWNER] = 20_000_000_000_000n;
    const stopped = await fundSessionKey(OWNER, 50_000_000_000_000n, vi.fn()).catch((e) => e);
    expect(chain.topUp).not.toHaveBeenCalled();
    expect(stopped.message).toBe("Not enough ETH on Optimism for the network fee.");
    // 0.00003 is missing, and the fee of sending it; half more, because fees move
    expect(stopped.recovery).toContain(`Send at least 0.000046 ETH on Optimism to your connected wallet, ${OWNER}.`);

    // The ETH arrives: the same page goes on
    chain.balances[OWNER] = 90_000_000_000_000n;
    await fundSessionKey(OWNER, 50_000_000_000_000n, vi.fn());
    expect(chain.topUp).toHaveBeenCalledTimes(1);
  });

  it("says so as well when the wallet itself refused for want of ETH, also at the permission", async () => {
    reset();
    // The ETH goes elsewhere while the wallet asks
    chain.balances[OWNER] = 100_000n;
    chain.topUp.mockImplementationOnce(async () => {
      chain.balances[OWNER] = 5n;
      throw new Error("User rejected the request.");
    });
    await expect(fundSessionKey(OWNER, 1n, vi.fn())).rejects.toThrow("Not enough ETH on Optimism");
    // A wallet that reckons with a higher fee than the site: the amount is still said
    chain.balances[OWNER] = 10n ** 18n;
    chain.topUp.mockRejectedValueOnce(new Error("insufficient funds for gas * price + value"));
    const refused = await fundSessionKey(OWNER, 50_000_000_000_000n, vi.fn()).catch((e) => e);
    expect(refused.recovery).toMatch(/^Send at least 0\.0000\d+ ETH on Optimism to your connected wallet/);
    chain.balances[OWNER] = 5n;
    chain.expire = 0n;
    chain.grant.mockImplementationOnce(() => {
      throw new Error("User rejected the request.");
    });
    await expect(authorizeSessionKey(EXECUTOR, vi.fn())).rejects.toThrow("Not enough ETH on Optimism");
  });
});

describe("a top-up or a permission that is sent and not confirmed", () => {
  const reset = () => {
    localStorage.clear();
    Object.assign(chain, { balances: {}, permittedOn: {}, expire: 0n, unconfirmed: "0xsent" });
    chain.permitted = "0x0000000000000000000000000000000000000000";
  };
  afterEach(() => void Object.assign(chain, { unconfirmed: undefined, whyNot: undefined }));

  it("is not said of one that reverted", async () => {
    reset();
    chain.whyNot = new TradeError("The transaction reverted on chain.", undefined, "0xsent");
    await expect(authorizeSessionKey(EXECUTOR, vi.fn())).rejects.toThrow("The signing permission was not given.");
  });

  it("says so, with the transaction, whatever ETH the wallet has left", async () => {
    reset();
    chain.topUp.mockImplementationOnce(async () => void (chain.balances[OWNER] = 5n));
    const topUp = await fundSessionKey(OWNER, 50_000_000_000_000n, vi.fn()).catch((e) => e);
    expect(topUp.message).toBe("The gas top-up was sent, but is not confirmed yet.");
    expect(topUp).toMatchObject({ hash: "0xsent" });
    const permission = await authorizeSessionKey(EXECUTOR, vi.fn()).catch((e) => e);
    expect(permission.message).toBe("The signing permission was sent, but is not confirmed yet.");
    expect(permission.hash).toBe("0xsent");
  });
});

describe("the ETH a run asks for", () => {
  it("counts the fee of sending it, so a wallet with just the top-up is told before it is asked", async () => {
    localStorage.clear();
    chain.topUp.mockReset();
    chain.balances = { [OWNER]: 50_000_000_000_000n };
    await expect(fundSessionKey(OWNER, 50_000_000_000_000n, vi.fn())).rejects.toThrow("Not enough ETH on Optimism");
    expect(chain.topUp).not.toHaveBeenCalled();
  });

  it("is never less than anyone would send", async () => {
    chain.balances = { [OWNER]: 50_000_000_000_000n };
    const { recovery } = await fundSessionKey(OWNER, 50_000_000_000_000n, vi.fn()).catch((e) => e);
    expect(recovery).toContain("Send at least 0.00001 ETH on Optimism");
  });
});

describe("a batch an earlier run left open", () => {
  const key = () => getSessionAccount(() => {}).address;
  const landed = { status: "success", blockNumber: 1n };
  /** A run with `key` had its permission, sent a batch and never learned what became of it */
  const leave = () => {
    localStorage.clear();
    Object.assign(chain, { balances: {}, sent: [], permittedOn: {}, expire: now() + 3600n });
    chain.grant.mockReset().mockImplementation((granted: string) => void (chain.permitted = granted));
    chain.fateOf.mockReset();
    const old = key();
    SessionKeyManager.markGranted();
    chain.permitted = old;
    noteBatch({ tradeExecutor: EXECUTOR, key: old, nonce: 4, hash: "0xopen" });
    return old;
  };

  it("stops the next run when it went through after all, once", async () => {
    const old = leave();
    chain.fateOf.mockResolvedValue(landed);
    const stopped = await authorizeSessionKey(EXECUTOR, vi.fn()).catch((e) => e);
    expect(stopped).toMatchObject({ message: "Your last transaction did go through.", hash: "0xopen" });
    expect(chain.grant).not.toHaveBeenCalled();
    expect(useOwnTradeStore.getState().sent).toBe(true);
    await expect(authorizeSessionKey(EXECUTOR, vi.fn())).resolves.toMatchObject({ address: old });
  });

  it.each(["void", { ...landed, status: "reverted" }])("lets the next run go on when it can do nothing any more", async (fate) => {
    const old = leave();
    chain.fateOf.mockResolvedValue(fate);
    await expect(authorizeSessionKey(EXECUTOR, vi.fn())).resolves.toMatchObject({ address: old });
    expect(chain.grant).not.toHaveBeenCalled();
    expect(notedBatch(EXECUTOR)).toBeUndefined();
  });

  it("is shut out by a permission for a new key, and the run goes on with that one", async () => {
    const old = leave();
    chain.fateOf.mockImplementation(async (batch: { key: string }) => (chain.permitted === batch.key ? "open" : "void"));
    const account = await authorizeSessionKey(EXECUTOR, vi.fn());
    expect(account.address).not.toBe(old);
    expect(chain.grant).toHaveBeenCalledTimes(1);
    expect(notedBatch(EXECUTOR)).toBeUndefined();
  });

  it("stops the run when it got in just before that permission", async () => {
    leave();
    chain.fateOf.mockImplementation(async (batch: { key: string }) => (chain.permitted === batch.key ? "open" : landed));
    await expect(authorizeSessionKey(EXECUTOR, vi.fn())).rejects.toThrow("Your last transaction did go through.");
  });

  it("stops the run while it can't be told, and asks for one permission, not one for each try", async () => {
    leave();
    chain.fateOf.mockResolvedValue("open");
    for (let i = 0; i < 3; i++) {
      await expect(authorizeSessionKey(EXECUTOR, vi.fn())).rejects.toThrow("Sent, but not confirmed yet.");
    }
    expect(chain.grant).toHaveBeenCalledTimes(1);
    expect(notedBatch(EXECUTOR)?.hash).toBe("0xopen");
  });

  it("gets a new key also when the permission of the old one was never seen confirmed", async () => {
    const old = leave();
    SessionKeyManager.setData({ ...SessionKeyManager.getData()!, granted: false });
    chain.fateOf.mockImplementation(async (batch: { key: string }) => (chain.permitted === batch.key ? "open" : "void"));
    expect((await authorizeSessionKey(EXECUTOR, vi.fn())).address).not.toBe(old);
  });

  it("is nothing to another trade wallet, and keeps its gas until it is settled", async () => {
    const old = leave();
    SessionKeyManager.markFunded(OWNER);
    chain.balances[old.toLowerCase()] = 100_000n;
    await withdrawFundSessionKey();
    expect(chain.sent).toEqual([]);
    chain.fateOf.mockResolvedValue("void");
    await authorizeSessionKey(EXECUTOR, vi.fn());
    expect(hasOpenBatch(old)).toBe(false);
    await withdrawFundSessionKey();
    expect(chain.sent).toHaveLength(1);
  });
});

describe("gas left between runs", () => {
  const key = () => getSessionAccount(() => {}).address;
  // The sweep a rotation starts runs in the background
  const background = () => new Promise((resolve) => setTimeout(resolve, 20));
  const reset = () => {
    localStorage.clear();
    Object.assign(chain, { balances: {}, sent: [], sendFails: false, permittedOn: {}, expire: 0n });
    chain.permitted = "0x0000000000000000000000000000000000000000";
  };

  it("goes back to the wallet that put it there, not to the next one to run", async () => {
    reset();
    // A's run got a permission and gas, then stopped
    const a = key();
    SessionKeyManager.markGranted();
    await fundSessionKey(OWNER, 100_000n, vi.fn());
    chain.balances[a.toLowerCase()] = 100_000n;
    chain.permittedOn[EXECUTOR] = a;

    // B runs in the same browser: B's trade wallet names another key, so this one is retired
    chain.permittedOn[EXECUTOR_B] = "0x00000000000000000000000000000000000000c0";
    await authorizeSessionKey(EXECUTOR_B, vi.fn());
    await background();

    expect(chain.sent).toEqual([{ from: a.toLowerCase(), to: OWNER, value: 70_000n }]);
  });

  it("waits, for a key that never said whose gas it holds, until that wallet's trade wallet is opened", async () => {
    reset();
    // What the live site stored: no owner
    const a = key();
    SessionKeyManager.setData({ ...SessionKeyManager.getData()!, granted: true });
    expect(SessionKeyManager.getData()).not.toHaveProperty("owner");
    chain.balances[a.toLowerCase()] = 100_000n;
    chain.permittedOn[EXECUTOR] = a;

    chain.permittedOn[EXECUTOR_B] = "0x00000000000000000000000000000000000000c0";
    await authorizeSessionKey(EXECUTOR_B, vi.fn());
    await background();
    await sweepRetiredSessionKeys();
    expect(chain.sent).toEqual([]);
    expect(SessionKeyManager.getRetired().map((retired) => retired.address)).toEqual([a]);

    // A comes back: A's trade wallet still names the key, so it was A's
    chain.permittedOn[EXECUTOR] = a;
    chain.expire = now() + 3600n;
    await authorizeSessionKey(EXECUTOR, vi.fn());
    await background();
    expect(chain.sent).toEqual([{ from: a.toLowerCase(), to: OWNER, value: 70_000n }]);
    expect(SessionKeyManager.getRetired()).toEqual([]);
  });

  it("is the owner's own when that owner's permission has only run out", async () => {
    reset();
    const a = key();
    SessionKeyManager.setData({ ...SessionKeyManager.getData()!, granted: true });
    chain.balances[a.toLowerCase()] = 100_000n;
    chain.permittedOn[EXECUTOR] = a; // expired: expire is 0
    await authorizeSessionKey(EXECUTOR, vi.fn());
    await background();
    expect(chain.sent).toEqual([{ from: a.toLowerCase(), to: OWNER, value: 70_000n }]);
  });
});
