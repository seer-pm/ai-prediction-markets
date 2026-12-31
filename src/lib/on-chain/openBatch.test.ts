import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Address } from "viem";

/**
 * The next run and a batch an earlier one left open, with the look-up itself: the two providers it asks are
 * played, and one of them is still before the block in which the batch's own key was permitted.
 */
const wallet = vi.hoisted(() => ({ grant: vi.fn() }));

vi.mock("@/config/rpc", async () => ({ OPTIMISM_RPCS: (await import("./playedProviders")).RPCS }));
vi.mock("@/config/wagmi", () => ({ config: {}, OPTIMISM_TRANSPORT: {} }));
vi.mock("@wagmi/core", async () => {
  const { played } = await import("./playedProviders");
  return {
    readContract: async (_: unknown, { functionName }: { functionName: string }) =>
      functionName === "owner"
        ? "0x00000000000000000000000000000000000000a1"
        : functionName === "permitted"
          ? played.permitted.at(-1)!.key
          : BigInt(Math.floor(Date.now() / 1000) + 3600),
    getBalance: async () => ({ value: 0n }),
    estimateFeesPerGas: async () => ({ maxFeePerGas: 1n }),
  };
});
vi.mock("@/utils/onOptimism", () => ({
  writeContract: () => async (_: unknown, { args }: { args: [Address, bigint] }) => wallet.grant(args[0]),
  sendTransaction: () => vi.fn(),
}));
vi.mock("../toastify", () => ({
  handleTx: async (write: () => Promise<unknown>) => {
    await write();
    return { status: true, receipt: { blockNumber: 5001n } };
  },
  nextNonce: async () => 0,
  noteNonce: () => {},
  noteSentBlock: () => {},
  waitForSentBlock: async () => {},
}));

import { hash, OLD_KEY, played, playProviders } from "./playedProviders";
import { noteBatch, notedBatch } from "./sentOnce";
import { authorizeSessionKey, getSessionAccount, SessionKeyManager } from "./sessionKey";

const EXECUTOR: Address = "0x00000000000000000000000000000000000000ee";
const start = () => authorizeSessionKey(EXECUTOR, vi.fn());

/** The key got its permission in block 4990; its first batch is on the chain in 4995 */
beforeEach(() => {
  localStorage.clear();
  playProviders();
  const key = getSessionAccount(() => {}).address;
  SessionKeyManager.markGranted();
  played.key = key;
  played.permitted = [{ key: OLD_KEY, from: 0 }, { key, from: 4990 }];
  played.txs = [{ nonce: 0, hash: hash(0xba7c4), block: 4995 }];
  noteBatch({ tradeExecutor: EXECUTOR, key, nonce: 0, hash: hash(0xba7c4), permittedAt: 4990 });
  wallet.grant.mockReset().mockImplementation((granted: Address) => {
    played.permitted.push({ key: granted, from: 5001 });
  });
  played.first.height = 4989;
});
afterEach(() => void vi.unstubAllGlobals());

it("hears that it went through from the provider that has it, though the other one answers sooner", async () => {
  played.second.slow = true;
  await expect(start()).rejects.toThrow("Your last transaction did go through.");
  expect(wallet.grant).not.toHaveBeenCalled();
});

it("sends nothing on the word of a provider that is behind, before and after the new permission", async () => {
  played.second.state = "down";
  await expect(start()).rejects.toThrow("Sent, but not confirmed yet.");
  expect(wallet.grant).toHaveBeenCalledTimes(1);
  expect(notedBatch(EXECUTOR)?.hash).toBe(hash(0xba7c4));
  // Pressed again, still behind, then with the other one back
  await expect(start()).rejects.toThrow("Sent, but not confirmed yet.");
  played.second = { height: 5002 };
  await expect(start()).rejects.toThrow("Your last transaction did go through.");
  expect(wallet.grant).toHaveBeenCalledTimes(1);
}, 20_000);

it("still goes on with the new key when a provider that is past both permissions sees the nonce free", async () => {
  played.txs = [];
  const old = played.key;
  played.second.height = 5000;
  wallet.grant.mockImplementation((granted: Address) => {
    played.permitted.push({ key: granted, from: 5001 });
    played.second.height = 5001;
  });
  const { address } = await start();
  expect(address).not.toBe(old);
  expect(wallet.grant).toHaveBeenCalledTimes(1);
  expect(notedBatch(EXECUTOR)).toBeUndefined();
}, 20_000);

it("goes on a week later, though another transaction of the retired key took the nonce back then", async () => {
  // The batch never landed; the next run swept that key's gas, and its own permission was refused
  played.txs = [{ nonce: 0, hash: hash(0x5eeb), block: 5200 }];
  played.first.height = played.second.height = 5200 + 302_400;
  await start();
  expect(notedBatch(EXECUTOR)).toBeUndefined();
});
