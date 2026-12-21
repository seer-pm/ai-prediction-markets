import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Address } from "viem";

vi.mock("@/config/rpc", async () => ({ OPTIMISM_RPCS: (await import("./playedProviders")).RPCS }));

import { hash, KEY, NEW_KEY, OLD_KEY, played, playProviders } from "./playedProviders";
import { fateOf, forgetBatch, hasOpenBatch, noteBatch, notedBatch, type SentBatch } from "./sentOnce";

const EXECUTOR: Address = "0x00000000000000000000000000000000000000ee";
const batch: SentBatch = { tradeExecutor: EXECUTOR, key: KEY, nonce: 2, hash: hash(0xba7c4), permittedAt: 30 };
const first = () => played.first;
const second = () => played.second;

beforeEach(() => {
  localStorage.clear();
  playProviders();
  // Two of the key's transactions are long done; the third nonce is the batch's
  played.txs.push({ nonce: 0, hash: hash(1), block: 10 }, { nonce: 1, hash: hash(2), block: 20 });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("what became of a batch", () => {
  it("is its receipt once it is on the chain, done or reverted", async () => {
    played.txs.push({ nonce: 2, hash: batch.hash, block: 4990 });
    await expect(fateOf(batch)).resolves.toMatchObject({ status: "success", transactionHash: batch.hash });
    played.txs[2].status = "0x0";
    await expect(fateOf(batch)).resolves.toMatchObject({ status: "reverted" });
  });

  it.each([4999, 5000, 4321, 3000])("is void when another transaction of the key took its nonce, in block %i", async (block) => {
    played.txs.push({ nonce: 2, hash: hash(0x5eeb), block });
    await expect(fateOf(batch)).resolves.toBe("void");
  });

  it("is told by the provider that answers, at once, when the other hangs or fails", async () => {
    vi.useFakeTimers();
    played.txs.push({ nonce: 2, hash: hash(0x5eeb), block: 4990 });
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
    played.txs.push({ nonce: 2, hash: hash(0x5eeb), block: 4990 });
    first().height = 4989;
    second().slow = true;
    await expect(fateOf(batch)).resolves.toBe("void");
  });

  it("is open while its nonce is free: it may be waiting its turn", async () => {
    await expect(fateOf(batch)).resolves.toBe("open");
  });

  it("is open when its nonce is taken by itself and only the receipt is missing", async () => {
    played.txs.push({ nonce: 2, hash: batch.hash, block: 4990 });
    first().hidesReceipts = second().hidesReceipts = true;
    await expect(fateOf(batch)).resolves.toBe("open");
  });

  it("is open when nobody answers, and says so within half a minute", async () => {
    played.txs.push({ nonce: 2, hash: hash(0x5eeb), block: 4990 });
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
    played.permitted.push({ key: NEW_KEY, from: 5000 });
    await expect(fateOf(batch)).resolves.toBe("void");
    // A provider that has yet to see that block can't tell
    first().height = second().height = 4999;
    await expect(fateOf(batch)).resolves.toBe("open");
  });

  it("is not void because a provider is still before the batch's own permission", async () => {
    // The first batch of a run: the key got its permission in block 4990, and sent this in 4995
    const fresh: SentBatch = { ...batch, nonce: 0, permittedAt: 4990 };
    played.txs = [{ nonce: 0, hash: batch.hash, block: 4995 }];
    played.permitted = [{ key: OLD_KEY, from: 0 }, { key: KEY, from: 4990 }];
    first().state = "down";
    second().height = 4989;
    await expect(fateOf(fresh)).resolves.toBe("open");
    // Nor when that one answers before the one with the receipt
    Object.assign(first(), { state: undefined, slow: true });
    await expect(fateOf(fresh)).resolves.toMatchObject({ status: "success" });
  });

  it("is not void for a new key when it was not noted since when its own was permitted", async () => {
    played.permitted.push({ key: NEW_KEY, from: 5000 });
    await expect(fateOf({ ...batch, permittedAt: undefined })).resolves.toBe("open");
    // Another holder of the nonce needs no such block
    played.txs.push({ nonce: 2, hash: hash(0x5eeb), block: 4990 });
    await expect(fateOf({ ...batch, permittedAt: undefined })).resolves.toBe("void");
  });

  it("is not void for a new key when the batch itself came first", async () => {
    played.permitted.push({ key: NEW_KEY, from: 5000 });
    played.txs.push({ nonce: 2, hash: batch.hash, block: 5000 });
    first().hidesReceipts = second().hidesReceipts = true;
    await expect(fateOf(batch)).resolves.toBe("open");
    first().hidesReceipts = false;
    await expect(fateOf(batch)).resolves.toMatchObject({ status: "success" });
  });

  it("is asked again while tries are left, as a node can be a block behind", async () => {
    vi.useFakeTimers();
    first().height = second().height = 4989;
    played.txs.push({ nonce: 2, hash: batch.hash, block: 4990 });
    const fate = fateOf(batch, 3);
    await vi.advanceTimersByTimeAsync(500);
    first().height = 4990;
    await vi.advanceTimersByTimeAsync(3000);
    await expect(fate).resolves.toMatchObject({ status: "success" });
  });

  it.each([["a week", 302_400], ["a year", 15_768_000]])("finds a holder from %s ago, in few questions", async (_, blocks) => {
    played.txs.push({ nonce: 2, hash: hash(0x5eeb), block: 1200 });
    first().height = 1000 + blocks;
    second().state = "down";
    await expect(fateOf({ ...batch, permittedAt: 1000 })).resolves.toBe("void");
    expect(played.asked.filter((method) => method === "eth_getTransactionCount").length).toBeLessThan(35);
  });

  it("is open, not void, when the batch itself took the nonce a week ago and its receipt is no longer kept", async () => {
    played.txs.push({ nonce: 2, hash: batch.hash, block: 1200 });
    first().height = second().height = 303_400;
    first().hidesReceipts = second().hidesReceipts = true;
    await expect(fateOf({ ...batch, permittedAt: 1000 })).resolves.toBe("open");
  });

  it("finds a holder from before the block that was noted, as a node was behind when the batch was signed", async () => {
    played.txs.push({ nonce: 2, hash: hash(0x5eeb), block: 4990 });
    await expect(fateOf({ ...batch, permittedAt: 4992 })).resolves.toBe("void");
    await expect(fateOf({ ...batch, permittedAt: 5000 })).resolves.toBe("void");
    // A block that neither provider has yet
    await expect(fateOf({ ...batch, permittedAt: 5010 })).resolves.toBe("void");
  });

  it("finds a holder in few questions", async () => {
    played.txs.push({ nonce: 2, hash: hash(0x5eeb), block: 3000 });
    second().state = "down";
    await fateOf(batch);
    expect(played.asked.length).toBeLessThan(50);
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
