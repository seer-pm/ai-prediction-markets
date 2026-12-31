// The guard in front of the four calls that reach a person's wallet
import { beforeEach, expect, it, vi } from "vitest";

const A = "0xAAAAaaaaAAAAaaaaAAAAaaaaAAAAaaaaAAAAaaaa";
const wallet = vi.hoisted(() => ({
  chain: 1,
  addresses: [] as string[],
  asked: [] as string[],
  answer: (name: string) => async (_config: unknown, request: { chainId?: number }) => {
    wallet.asked.push(`${name} for ${request.chainId} on ${wallet.chain}`);
    return "0xhash";
  },
}));
vi.mock("@/config/wagmi", () => ({ config: {} }));
vi.mock("@wagmi/core", () => ({
  getAccount: () => ({
    isConnected: true,
    addresses: wallet.addresses,
    chainId: wallet.chain,
    connector: { getChainId: async () => wallet.chain },
  }),
  switchChain: async (_config: unknown, { chainId }: { chainId: number }) => {
    wallet.asked.push("switch");
    wallet.chain = chainId;
  },
  watchAccount: () => () => {},
  writeContract: wallet.answer("write"),
  sendTransaction: wallet.answer("send"),
  sendCalls: wallet.answer("calls"),
  signMessage: wallet.answer("sign"),
}));

import { sendCalls, sendTransaction, signMessage, writeContract } from "./onOptimism";

const calls = { write: writeContract("trade"), send: sendTransaction("trade"), calls: sendCalls("trade"), sign: signMessage("trade") };
const ask = (call: unknown, request: object) =>
  (call as (config: object, request: object) => Promise<unknown>)({}, request);

beforeEach(() => {
  Object.assign(wallet, { chain: 1, addresses: [A], asked: [] });
});

it.each(Object.entries(calls))("%s asks for the switch, then names Optimism", async (name, call) => {
  await ask(call, { account: A });
  const on = name === "sign" ? "undefined" : "10"; // a signature has no network
  expect(wallet.asked).toEqual(["switch", `${name} for ${on} on 10`]);
});

it.each(Object.entries(calls))("%s is not asked of another account, or of none named", async (_name, call) => {
  wallet.addresses = ["0xbbbbBBBBbbbbBBBBbbbbBBBBbbbbBBBBbbbbBBBB"];
  await expect(ask(call, { account: A })).rejects.toThrow("changed accounts");
  await expect(ask(call, {})).rejects.toThrow("No account was given");
  expect(wallet.asked).toEqual([]);
});
