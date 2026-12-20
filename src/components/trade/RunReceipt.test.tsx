import { renderToStaticMarkup } from "react-dom/server";
import { encodeAbiParameters, encodeEventTopics, erc20Abi, type Address, type TransactionReceipt } from "viem";
import { describe, expect, it, vi } from "vitest";
import { collateral } from "@/utils/constants";
import { RunReceipt } from "./RunReceipt";

vi.mock("@/components/ui", () => import("../ui/TxLink"));

const WALLET = "0x1111111111111111111111111111111111111111";
const POOL = "0x2222222222222222222222222222222222222222";
const TOKENS: Address[] = [
  "0x00000000000000000000000000000000000000aa",
  "0x00000000000000000000000000000000000000bb",
];
const move = (address: Address, from: Address, to: Address, value: bigint) => ({
  address,
  topics: encodeEventTopics({ abi: erc20Abi, eventName: "Transfer", args: { from, to } }),
  data: encodeAbiParameters([{ type: "uint256" }], [value]),
});
const receipt = (transactionHash: string, ...logs: ReturnType<typeof move>[]) =>
  ({ transactionHash, to: WALLET, logs }) as unknown as TransactionReceipt;
const text = (receipts: TransactionReceipt[]) =>
  renderToStaticMarkup(<RunReceipt receipts={receipts} />);

describe("RunReceipt", () => {
  it("adds up every transaction of a run and links each", () => {
    const html = text([
      receipt("0xone", move(collateral.address, WALLET, POOL, 10n ** 19n), move(TOKENS[0], POOL, WALLET, 5n)),
      receipt("0xtwo", move(collateral.address, WALLET, POOL, 25n * 10n ** 17n), move(TOKENS[1], POOL, WALLET, 5n)),
    ]);
    expect(html).toMatch(/Paid<\/dt><dd[^>]*>12\.50 sUSDS</);
    expect(html).toMatch(/Received<\/dt><dd[^>]*>tokens of 2 outcomes</);
    expect(html).toContain("/tx/0xone");
    expect(html).toContain("/tx/0xtwo");
  });

  it("shows a sale the other way round", () => {
    const html = text([
      receipt("0xone", move(TOKENS[0], WALLET, POOL, 5n), move(collateral.address, POOL, WALLET, 10n ** 18n)),
    ]);
    expect(html).toMatch(/Paid<\/dt><dd[^>]*>tokens of 1 outcome</);
    expect(html).toMatch(/Received<\/dt><dd[^>]*>1\.00 sUSDS</);
  });
});
