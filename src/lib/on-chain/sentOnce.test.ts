import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { encodeAbiParameters, type Address, type Hash } from "viem";

vi.mock("@/config/rpc", () => ({ OPTIMISM_RPCS: ["https://first.test/", "https://second.test/"] }));

import { fateOf, forgetBatch, hasOpenBatch, noteBatch, notedBatch, type SentBatch } from "./sentOnce";

const KEY: Address = "0x00000000000000000000000000000000000000aa";
const NEW_KEY: Address = "0x00000000000000000000000000000000000000bb";
const EXECUTOR: Address = "0x00000000000000000000000000000000000000ee";
const hash = (n: number): Hash => `0x${n.toString(16).padStart(64, "0")}`;
const batch: SentBatch = { tradeExecutor: EXECUTOR, key: KEY, nonce: 2, hash: hash(0xba7c4) };

/** A small chain, and two providers of it that can each be broken */
interface Provider {
  height: number;
  /** "silent" takes the request and never answers */
  state?: "silent" | "down";
  hidesReceipts?: boolean;
  slow?: boolean;
}
let txs: Array<{ nonce: number; hash: Hash; block: number; status?: "0x0" | "0x1" }>;
let replacedAt: number;
let providers: Record<string, Provider>;
let asked: string[];
const first = () => providers["https://first.test/"];
const second = () => providers["https://second.test/"];

const answer = (provider: Provider, method: string, params: unknown[]): unknown => {
  const hex = (n: number) => `0x${n.toString(16)}`;
  const upTo = (tag: unknown) => {
    const block = Number(tag);
    if (Number.isNaN(block) || block > provider.height) throw new Error("header not found");
    return block;
  };
  switch (method) {
    case "eth_blockNumber":
      return hex(provider.height);
    case "eth_getTransactionCount": {
      const block = upTo(params[1]);
      return hex(txs.filter((tx) => tx.block <= block).length);
    }
    case "eth_getTransactionReceipt": {
      const tx = txs.find((one) => one.hash === params[0] && one.block <= provider.height);
      return tx && !provider.hidesReceipts
        ? { transactionHash: tx.hash, blockNumber: hex(tx.block), status: tx.status ?? "0x1", logs: [], type: "0x2" }
        : null;
    }
    case "eth_getBlockByNumber": {
      const block = upTo(params[0]);
      const mine = txs.filter((tx) => tx.block === block);
      return {
        number: hex(block),
        transactions: [
          { from: NEW_KEY, nonce: "0x2", hash: hash(0x0de4), type: "0x2" },
          ...mine.map((tx) => ({ from: KEY, nonce: hex(tx.nonce), hash: tx.hash, type: "0x2" })),
        ],
      };
    }
    case "eth_call":
      return encodeAbiParameters([{ type: "address" }], [upTo(params[1]) >= replacedAt ? NEW_KEY : KEY]);
    default:
      throw new Error(`not played: ${method}`);
  }
};

beforeEach(() => {
  localStorage.clear();
  asked = [];
  replacedAt = Infinity;
  providers = { "https://first.test/": { height: 5000 }, "https://second.test/": { height: 5000 } };
  // Two of the key's transactions are long done; the third nonce is the batch's
  txs = [
    { nonce: 0, hash: hash(1), block: 10 },
    { nonce: 1, hash: hash(2), block: 20 },
  ];
  vi.stubGlobal("fetch", async (url: string | URL, init: RequestInit) => {
    const provider = providers[String(url)];
    const { id, method, params } = JSON.parse(init.body as string);
    asked.push(method);
    if (provider.state === "down") throw new TypeError("Failed to fetch");
    if (provider.state === "silent") {
      return new Promise((_, reject) =>
        init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))),
      );
    }
    if (provider.slow) await new Promise((resolve) => setTimeout(resolve, 20));
    let body: object;
    try {
      body = { result: answer(provider, method, params) };
    } catch (error) {
      body = { error: { code: -32000, message: (error as Error).message } };
    }
    return new Response(JSON.stringify({ jsonrpc: "2.0", id, ...body }), {
      headers: { "content-type": "application/json" },
    });
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("what became of a batch", () => {
  it("is its receipt once it is on the chain, done or reverted", async () => {
    txs.push({ nonce: 2, hash: batch.hash, block: 4990 });
    await expect(fateOf(batch)).resolves.toMatchObject({ status: "success", transactionHash: batch.hash });
    txs[2].status = "0x0";
    await expect(fateOf(batch)).resolves.toMatchObject({ status: "reverted" });
  });

  it.each([4999, 5000, 4321, 3000])("is void when another transaction of the key took its nonce, in block %i", async (block) => {
    txs.push({ nonce: 2, hash: hash(0x5eeb), block });
    await expect(fateOf(batch)).resolves.toBe("void");
  });

  it("is told by the provider that answers, at once, when the other hangs or fails", async () => {
    vi.useFakeTimers();
    txs.push({ nonce: 2, hash: hash(0x5eeb), block: 4990 });
    for (const [broken, state] of [[first, "silent"], [first, "down"], [second, "silent"], [second, "down"]] as const) {
      broken().state = state;
      const told = vi.fn();
      void fateOf(batch).then(told);
      await vi.advanceTimersByTimeAsync(1000);
      expect(told).toHaveBeenCalledWith("void");
      await vi.advanceTimersByTimeAsync(20_000); // what still hangs ends by itself
      broken().state = undefined;
    }
  });

  it("is told by the slower provider when the first to answer is behind", async () => {
    txs.push({ nonce: 2, hash: hash(0x5eeb), block: 4990 });
    first().height = 4989;
    second().slow = true;
    await expect(fateOf(batch)).resolves.toBe("void");
  });

  it("is open while its nonce is free: it may be waiting its turn", async () => {
    await expect(fateOf(batch)).resolves.toBe("open");
  });

  it("is open when its nonce is taken by itself and only the receipt is missing", async () => {
    txs.push({ nonce: 2, hash: batch.hash, block: 4990 });
    first().hidesReceipts = second().hidesReceipts = true;
    await expect(fateOf(batch)).resolves.toBe("open");
  });

  it("is open when nobody answers, and says so within half a minute", async () => {
    txs.push({ nonce: 2, hash: hash(0x5eeb), block: 4990 });
    first().state = second().state = "down";
    await expect(fateOf(batch)).resolves.toBe("open");
    vi.useFakeTimers();
    first().state = second().state = "silent";
    const told = vi.fn();
    void fateOf(batch, 3).then(told);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(told).toHaveBeenCalledWith("open");
    await vi.advanceTimersByTimeAsync(60_000); // the questions still out end by themselves
  });

  it("is void once the trade wallet has another key and the nonce was still free", async () => {
    replacedAt = 5000;
    await expect(fateOf(batch)).resolves.toBe("void");
    // A provider that has yet to see that block can't tell
    first().height = second().height = 4999;
    await expect(fateOf(batch)).resolves.toBe("open");
  });

  it("is not void for a new key when the batch itself came first", async () => {
    replacedAt = 5000;
    txs.push({ nonce: 2, hash: batch.hash, block: 5000 });
    first().hidesReceipts = second().hidesReceipts = true;
    await expect(fateOf(batch)).resolves.toBe("open");
    first().hidesReceipts = false;
    await expect(fateOf(batch)).resolves.toMatchObject({ status: "success" });
  });

  it("is asked again while tries are left, as a node can be a block behind", async () => {
    vi.useFakeTimers();
    first().height = second().height = 4989;
    txs.push({ nonce: 2, hash: batch.hash, block: 4990 });
    const fate = fateOf(batch, 3);
    await vi.advanceTimersByTimeAsync(500);
    first().height = 4990;
    await vi.advanceTimersByTimeAsync(3000);
    await expect(fate).resolves.toMatchObject({ status: "success" });
  });

  it("finds a holder in few questions", async () => {
    txs.push({ nonce: 2, hash: hash(0x5eeb), block: 3000 });
    second().state = "down";
    await fateOf(batch);
    expect(asked.length).toBeLessThan(50);
  });
});

describe("the note of a batch", () => {
  it("is kept for each trade wallet by itself, over a reload, until it is settled", () => {
    const other: SentBatch = { ...batch, tradeExecutor: NEW_KEY, key: NEW_KEY };
    noteBatch(batch);
    noteBatch(other);
    expect(notedBatch(EXECUTOR.toUpperCase().replace("0X", "0x") as Address)).toEqual(batch);
    expect(hasOpenBatch(KEY)).toBe(true);
    forgetBatch(EXECUTOR);
    expect(notedBatch(EXECUTOR)).toBeUndefined();
    expect(hasOpenBatch(KEY)).toBe(false);
    expect(notedBatch(NEW_KEY)).toEqual(other);
  });
});
