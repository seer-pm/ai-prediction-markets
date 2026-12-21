import { zeroAddress, type Address } from "viem";
import { beforeEach, describe, expect, it, vi } from "vitest";

const chainReads = vi.hoisted(() => ({ readContracts: vi.fn(), getPublicClient: vi.fn(), getBlockNumber: vi.fn() }));
vi.mock("@wagmi/core", () => chainReads);
vi.mock("@/config/wagmi", () => ({ config: {} }));

import { tradeChain } from "./chains";
import { describeOrder, orderAmounts } from "./limitOrders";
import { readOrders } from "./orderBook";
import { v4PoolId, v4PoolKey, type PoolKey } from "./pools";

const chain = tradeChain(10)!;
const ME = "0x1111111111111111111111111111111111111111" as Address;
const STRANGER = "0x2222222222222222222222222222222222222222" as Address;
const [LOW, HIGH] = ["0x3333333333333333333333333333333333333333", "0xffffffffffffffffffffffffffffffffffffffff"] as Address[];

interface Order { key: PoolKey; tick: number; zeroForOne: boolean; isFilled?: boolean; held: Record<string, bigint> }
/** The hook's books: an order's number is its place, from 1 */
let book: Order[];
let search: () => unknown;

/** What the hook answers, as its code does: a filled order has left its price step */
function answer({ functionName, args }: { functionName: string; args: unknown[] }) {
  if (functionName === "getOrderId") {
    const [key, tick, zeroForOne] = args as [PoolKey, number, boolean];
    const i = book.findIndex((o) => !o.isFilled && o.tick === tick && o.zeroForOne === zeroForOne && v4PoolId(o.key) === v4PoolId(key));
    return BigInt(i + 1);
  }
  const order = book[Number(args[0]) - 1];
  if (functionName === "getOrderLiquidity") return order?.held[args[1] as string] ?? 0n;
  if (!order) return [false, zeroAddress, zeroAddress, 0n, 0n, 0n];
  const { amount0, amount1 } = orderAmounts(order.tick, 60, order.held.all);
  // With a crumb of fees in the token it paid with
  const got = !order.isFilled ? [0n, 0n] : order.zeroForOne ? [amount0 / 5000n, amount1 + amount1 / 10_000n] : [amount0 + amount0 / 10_000n, amount1 / 5000n];
  return [!!order.isFilled, order.key.currency0, order.key.currency1, ...got, order.held.all];
}

const order = (token: Address, tick: number, zeroForOne: boolean, mine: bigint, isFilled = false): Order => ({
  key: v4PoolKey(chain, token, chain.collateral.address), tick, zeroForOne, isFilled,
  held: { [ME]: mine, [STRANGER]: 7n * 10n ** 18n, all: mine + 7n * 10n ** 18n },
});

beforeEach(() => {
  const multicall = vi.fn(async ({ contracts }) => contracts.map(answer));
  chainReads.readContracts.mockImplementation(async (_: unknown, { contracts }) => contracts.map(answer));
  chainReads.getPublicClient.mockReturnValue({ getLogs: async () => search(), multicall });
  const e18 = 10n ** 18n;
  book = [
    order(LOW, -7080, true, 25n * e18), // a sale, waiting
    order(LOW, -9000, false, 0n), // a stranger's
    order(HIGH, 12_060, true, 3n * e18), // a buy, waiting
    order(LOW, -6900, false, 40n * e18, true), // a buy, filled
    order(HIGH, 5040, false, 12n * e18, true), // a sale, filled
    order(LOW, -4020, true, 9n * e18, true), // and one on the other side of its pool
    // Enough for a second page, with one of mine at its end
    ...Array.from({ length: 1200 }, () => order(LOW, -30_000, true, 0n, true)),
    order(HIGH, 46_020, false, 2n * e18),
  ];
  search = () =>
    book.flatMap((o, i) => (o.held[ME] ? [{ args: { owner: ME, orderId: BigInt(i + 1), key: o.key, tickLower: o.tick, zeroForOne: o.zeroForOne, liquidity: o.held[ME] } }] : []));
});

describe("the orders of a trade wallet", () => {
  it("are the same whether or not the provider takes the search through all events", async () => {
    const searched = await readOrders(ME);
    expect(searched.map((o) => [Number(o.id), o.isFilled])).toEqual([[6, true], [5, true], [4, true], [1207, false], [3, false], [1, false]]);
    search = () => { throw new Error("eth_getLogs is limited to a 10,000 range"); };
    const numbered = await readOrders(ME);
    const plain = (orders: typeof searched) => orders.map((o) => ({ ...describeOrder(chain, o)!, key: v4PoolId(o.key) }));
    expect(plain(numbered)).toEqual(plain(searched));
  });

  it("none is none, and one that can't be placed is an error, never left out", async () => {
    search = () => { throw new Error("no"); };
    expect(await readOrders("0x4444444444444444444444444444444444444444")).toEqual([]);
    book[0].tick = -120_000; // past the steps looked at
    await expect(readOrders(ME)).rejects.toThrow("Order 1 was not found");
  });

  it("no answer from any read is an error, not an empty list", async () => {
    search = () => { throw new Error("no"); };
    chainReads.getPublicClient.mockReturnValue({ getLogs: async () => search(), multicall: async () => { throw new Error("no"); } });
    await expect(readOrders(ME)).rejects.toThrow();
  });
});
