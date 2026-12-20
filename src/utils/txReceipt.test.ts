import { encodeAbiParameters, encodeEventTopics, erc20Abi, type Address, type TransactionReceipt } from "viem";
import { describe, expect, it } from "vitest";
import { netMoves } from "./txReceipt";

const ME = "0x1111111111111111111111111111111111111111";
const OTHER = "0x2222222222222222222222222222222222222222";
const A = "0x00000000000000000000000000000000000000AA";
const B = "0x00000000000000000000000000000000000000bb";
const move = (address: Address, from: Address, to: Address, value: bigint) => ({
  address,
  topics: encodeEventTopics({ abi: erc20Abi, eventName: "Transfer", args: { from, to } }),
  data: encodeAbiParameters([{ type: "uint256" }], [value]),
});
const receipt = (...logs: ReturnType<typeof move>[]) => ({ logs }) as unknown as TransactionReceipt;

describe("netMoves", () => {
  it("adds up every transaction and leaves out what only passed through", () => {
    const net = netMoves(
      [receipt(move(A, ME, OTHER, 10n), move(B, OTHER, ME, 7n), move(B, ME, OTHER, 7n)), receipt(move(A, OTHER, ME, 4n))],
      ME,
    );
    expect([...net]).toEqual([[A.toLowerCase(), -6n]]);
  });
  it("is empty for a receipt with no transfers of the holder", () => {
    expect(netMoves([receipt(move(A, OTHER, OTHER, 1n))], ME).size).toBe(0);
  });
});
