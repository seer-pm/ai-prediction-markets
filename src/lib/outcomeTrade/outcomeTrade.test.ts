import { decodeAbiParameters, decodeFunctionData, parseAbi, parseAbiParameters, parseUnits, type Address, type Hex } from "viem";
import { beforeEach, describe, expect, it, vi } from "vitest";

const chainReads = vi.hoisted(() => ({ readContract: vi.fn(), readContracts: vi.fn(), getBlockNumber: vi.fn() }));
vi.mock("@wagmi/core", () => chainReads);
vi.mock("@/config/wagmi", () => ({ config: {} }));

import { tradeChain } from "./chains";
import { readEarlierPrices, readMarket } from "./market";
import { readLimitPool } from "./orderBook";
import { isWithinLimit, minimumOut, priceImpact, priceLimit, sharePrice, swapCalls, v4PoolId, v4PoolKey, type Pool } from "./pools";
import { isQuote, quoteOrder, type Order } from "./quote";
import { ContractFunctionExecutionError, ContractFunctionRevertedError, ContractFunctionZeroDataError } from "viem";

const chain = tradeChain(10)!;
const Q96 = 2n ** 96n;
const LOW = "0x1111111111111111111111111111111111111111" as Address;
const HIGH = "0xffffffffffffffffffffffffffffffffffffffff" as Address;
const collateral = chain.collateral.address;
const e18 = (n: string) => parseUnits(n, 18);

const abi = parseAbi([
  "struct PoolKey { address currency0; address currency1; uint24 fee; int24 tickSpacing; address hooks; }",
  "struct Swap { address tokenIn; address tokenOut; uint24 fee; address recipient; uint256 amountIn; uint256 amountOutMinimum; uint160 sqrtPriceLimitX96; }",
  "function approve(address, uint256) returns (bool)",
  "function exactInputSingle(Swap) payable returns (uint256)",
  "function transfer(address, uint256) returns (bool)",
  "function execute(bytes commands, bytes[] inputs, uint256 deadline) payable",
]);

describe("prices and limits", () => {
  it.each([true, false])("a share costs half a collateral (outcome is token0: %s)", (isToken0) => {
    const root = BigInt(Math.round(Math.sqrt(isToken0 ? 0.5 : 2) * 2 ** 48)) << 48n;
    expect(sharePrice(root, isToken0)).toBeCloseTo(0.5, 6);
    for (const side of ["buy", "sell"] as const) expect(isWithinLimit(side, isToken0, root)).toBe(true);
    // Buying stops at 1 collateral per share, selling at next to nothing
    expect(sharePrice(priceLimit("buy", isToken0), isToken0)).toBe(1);
    expect(sharePrice(priceLimit("sell", isToken0), isToken0)).toBeCloseTo(1e-6, 12);
    // A pool already above 1 is not bought from
    const dear = isToken0 ? Q96 * 2n : Q96 / 2n;
    expect(isWithinLimit("buy", isToken0, dear)).toBe(false);
    expect(isWithinLimit("sell", isToken0, dear)).toBe(true);
  });

  it("takes 1% off for the minimum, and counts the impact from the price before the trade", () => {
    expect(minimumOut(10_000n)).toBe(9_900n);
    expect(priceImpact("buy", 0.5, e18("10"), e18("19"))).toBeCloseTo(0.05, 9);
    expect(priceImpact("sell", 0.5, e18("10"), e18("4"))).toBeCloseTo(0.2, 9);
  });

  // As Seer's app derives it (seer-pm-order-book getPoolId): the pair sorted, 0.01%, spacing 60, the hook
  it("names the same limit-order pool whichever way round the pair is given", () => {
    const key = v4PoolKey(chain, HIGH, LOW);
    expect(key).toEqual({ currency0: LOW, currency1: HIGH, fee: 100, tickSpacing: 60, hooks: chain.v4.pool.hooks });
    expect(v4PoolId(key)).toBe(v4PoolId(v4PoolKey(chain, LOW, HIGH)));
  });
});

describe("the trade wallet's calls", () => {
  const shared = { chain, tokenIn: collateral, tokenOut: HIGH, amountIn: 100n, minOut: 90n, holder: LOW };
  const decode = (calls: ReturnType<typeof swapCalls>) => calls.map(({ to, data }) => ({ to, ...decodeFunctionData({ abi, data }) }));

  it("v3: approves exactly the amount to the router, and swaps to itself for the minimum", () => {
    const [approve, swap] = decode(swapCalls({ ...shared, pool: { kind: "v3", fee: 100, sqrtPriceX96: Q96, liquidity: 1n } }));
    expect([approve.to, approve.args]).toEqual([collateral, [chain.v3.router, 100n]]);
    expect(swap.to).toBe(chain.v3.router);
    expect(swap.args![0]).toMatchObject({ fee: 100, recipient: LOW.toLowerCase(), amountIn: 100n, amountOutMinimum: 90n });
  });

  it("v4: hands the router exactly the amount, never an approval, and swaps to itself for the minimum", () => {
    const key = v4PoolKey(chain, collateral, HIGH);
    const pool: Pool = { kind: "v4", key, sqrtPriceX96: Q96, liquidity: 1n };
    const read = (tokenIn: Address, tokenOut: Address) => {
      const calls = decode(swapCalls({ ...shared, tokenIn, tokenOut, pool, now: 0 }));
      expect(calls.map((c) => [c.to.toLowerCase(), c.functionName])).toEqual([[tokenIn.toLowerCase(), "transfer"], [chain.v4.router, "execute"]]);
      expect([(calls[0].args![0] as string).toLowerCase(), calls[0].args![1]]).toEqual([chain.v4.router, 100n]);
      const [commands, inputs, deadline] = calls[1].args as [Hex, Hex[], bigint];
      expect([commands, inputs.length, deadline]).toEqual(["0x10", 1, 1200n]);
      const [actions, [swap, settle, take]] = decodeAbiParameters(parseAbiParameters("bytes, bytes[]"), inputs[0]);
      expect(actions).toBe("0x060b0e");
      const [asked] = decodeAbiParameters(
        parseAbiParameters([
          "Swap swap",
          "struct Swap { PoolKey poolKey; bool zeroForOne; uint128 amountIn; uint128 amountOutMinimum; bytes hookData; }",
          "struct PoolKey { address currency0; address currency1; uint24 fee; int24 tickSpacing; address hooks; }",
        ]),
        swap,
      );
      expect(v4PoolId(asked.poolKey)).toBe(v4PoolId(key));
      expect(asked).toMatchObject({ amountIn: 100n, amountOutMinimum: 90n, hookData: "0x" });
      const [paid, amount, fromWallet] = decodeAbiParameters(parseAbiParameters("address, uint256, bool"), settle);
      expect([paid.toLowerCase(), amount, fromWallet]).toEqual([tokenIn.toLowerCase(), 100n, false]);
      const [got, to, all] = decodeAbiParameters(parseAbiParameters("address, address, uint256"), take);
      expect([got.toLowerCase(), to.toLowerCase(), all]).toEqual([tokenOut.toLowerCase(), LOW.toLowerCase(), 0n]);
      return asked.zeroForOne;
    };
    expect(read(collateral, HIGH)).toBe(true);
    expect(read(HIGH, collateral)).toBe(false);
  });
});

describe("the best pool for an order", () => {
  const order: Order = { chain, side: "buy", token: HIGH, collateral, amountIn: e18("10") };
  // collateral is token0 here: 2 shares per collateral is a price of 0.5
  const half = BigInt(Math.round(Math.sqrt(2) * 2 ** 48)) << 48n;
  const V3 = "0x2222222222222222222222222222222222222222";
  const zero = "0x0000000000000000000000000000000000000000";
  let v3: boolean, v4: boolean, v3Out: bigint | Error, v4Out: bigint | Error, v4Price: bigint, v4Liquidity: bigint, most: [bigint, bigint] | Error;
  /** The contest pool's price at the blocks looked back to */
  let earlier: Record<string, bigint | Error>;
  /** A pool's root price for shares at `price` */
  const root = (price: number) => BigInt(Math.round(Math.sqrt(1 / price) * 2 ** 48)) << 48n;
  const refusal = () =>
    new ContractFunctionExecutionError(new ContractFunctionRevertedError({ abi: [], functionName: "quote" }), { abi: [], functionName: "quote" });

  beforeEach(() => {
    chainReads.readContracts.mockClear();
    v3 = v4 = true;
    v3Out = e18("19");
    v4Out = e18("18");
    v4Price = half;
    v4Liquidity = e18("1000");
    most = [0n, 0n];
    chainReads.readContracts.mockImplementation(async (_: unknown, { contracts, blockNumber }: { contracts: { functionName: string; args?: unknown[] }[]; blockNumber?: bigint }) =>
      contracts.map(({ functionName, args }) => {
        if (blockNumber !== undefined) {
          const was = earlier[String(blockNumber)];
          if (was instanceof Error) throw was;
          return [was];
        }
        if (functionName === "getPool") return v3 && args![2] === 100 ? V3 : zero;
        if (functionName === "slot0") return [half];
        if (functionName === "getSlot0") return [v4 ? v4Price : 0n];
        if (functionName === "getLiquidity") return v4 ? v4Liquidity : 0n;
        return 1n;
      }),
    );
    chainReads.readContract.mockImplementation(async (_: unknown, { address, functionName, args }: { address: string; functionName: string; args: [{ amountIn?: bigint; sqrtPriceLimitX96: bigint }] }) => {
      const [asked] = args;
      // What the pool pays out in all, and what that costs
      const isAll = functionName === "quoteExactOutputSingle" || (address === chain.v3.quoter && asked.amountIn! > e18("1000000"));
      if (isAll && most instanceof Error) throw most;
      if (functionName === "quoteExactOutputSingle") return [(most as bigint[])[1], asked.sqrtPriceLimitX96];
      if (isAll) return [(most as bigint[])[0], asked.sqrtPriceLimitX96];
      const out = address === chain.v3.quoter ? v3Out : v4Out;
      if (out instanceof Error) throw out;
      return address === chain.v3.quoter ? [out, half] : [out, 0n];
    });
  });

  it("goes where most comes back", async () => {
    expect(await quoteOrder(order)).toMatchObject({ out: e18("19"), pool: { kind: "v3" } });
    v4Out = e18("19.5");
    const better = await quoteOrder(order);
    expect(better).toMatchObject({ out: e18("19.5"), minOut: e18("19.305"), pool: { kind: "v4" } });
    expect(isQuote(better) && better.impact).toBeCloseTo(0.025, 6);
  });

  it("needs the contest's own pool, and does without the other one", async () => {
    v4 = false;
    expect(await quoteOrder(order)).toMatchObject({ pool: { kind: "v3" } });
    // Anyone can open the v4 pool at any price, so alone it is nothing to go by
    [v3, v4] = [false, true];
    expect(await quoteOrder(order)).toEqual({ refused: "empty" });
    expect(await readLimitPool(chain, HIGH, collateral)).toBeNull();
  });

  it("says how much the contest's pool takes when that is less than the amount, whatever the other one offers", async () => {
    v3Out = refusal();
    v4Out = e18("20");
    most = [e18("14"), e18("7.5")];
    expect(await quoteOrder(order)).toEqual({ refused: "tooLarge", largest: e18("7.5") });
    most = [0n, 0n];
    expect(await quoteOrder(order)).toEqual({ refused: "empty" });
  });

  it("a contest pool with nothing in it at all has no liquidity, and one that could not be asked is an error", async () => {
    v3Out = most = refusal();
    expect(await quoteOrder(order)).toEqual({ refused: "empty" });
    most = new Error("HTTP request failed");
    await expect(quoteOrder(order)).rejects.toThrow("HTTP request failed");
  });

  it.each(["buy", "sell"] as const)("%s: the price and the impact are the contest pool's, whichever pool takes it", async (side) => {
    // The v4 pool pays a little more, at a price of its own that is far from the contest's
    [v3Out, v4Out] = side === "buy" ? [e18("12"), e18("12.5")] : [e18("3"), e18("3.1")];
    v4Price = root(side === "buy" ? 0.8 : 0.31);
    const quote = await quoteOrder({ ...order, side });
    expect(quote).toMatchObject({ pool: { kind: "v4" }, out: v4Out });
    expect(isQuote(quote) && quote.price).toBeCloseTo(0.5, 6);
    expect(isQuote(quote) && quote.impact).toBeCloseTo(side === "buy" ? 0.375 : 0.38, 6);
  });

  it("a limit order goes by the contest's price too", async () => {
    v4Price = root(0.7);
    expect((await readLimitPool(chain, HIGH, collateral))!.price).toBeCloseTo(0.5, 6);
    v4 = false;
    expect(await readLimitPool(chain, HIGH, collateral)).toBeNull();
  });

  it("no limit orders where the pool holds next to nothing: under 1 collateral within 5% of its price", async () => {
    // 1 = liquidity x root of the price x (root of 1.05, less 1)
    const least = 1 / (Math.sqrt(0.5) * (Math.sqrt(1.05) - 1));
    v4Liquidity = e18((least * 0.99).toFixed(6));
    expect(await readLimitPool(chain, HIGH, collateral)).toBeNull();
    v4Liquidity = e18((least * 1.01).toFixed(6));
    expect(await readLimitPool(chain, HIGH, collateral)).not.toBeNull();
  });

  it("reads the contest's price of half an hour and six hours ago", async () => {
    chainReads.getBlockNumber.mockResolvedValue(1_000_000n);
    earlier = { 999_100: root(0.4), 989_200: root(0.3) };
    const prices = await readEarlierPrices(chain, HIGH, collateral);
    expect(prices[0]).toBeCloseTo(0.4, 6);
    expect(prices[1]).toBeCloseTo(0.3, 6);
    // A pool younger than that has the later one only
    const noData = new ContractFunctionZeroDataError({ functionName: "slot0" });
    earlier[989_200] = new ContractFunctionExecutionError(noData, { abi, functionName: "slot0" });
    expect(await readEarlierPrices(chain, HIGH, collateral)).toHaveLength(1);
    // One that could not be read is not left out: half an hour ago alone would pass for both
    earlier[989_200] = new Error("HTTP request failed");
    await expect(readEarlierPrices(chain, HIGH, collateral)).rejects.toThrow();
  });

  it("looks in the contest's own v3 pool only", async () => {
    await quoteOrder(order);
    const asked = chainReads.readContracts.mock.calls.flatMap(([, { contracts }]) => contracts).filter((c) => c.functionName === "getPool");
    expect(asked.map((c) => c.args[2])).toEqual([100]);
  });

  it("never pays more than 1 collateral for a share", async () => {
    v3Out = v4Out = e18("9.9");
    expect(await quoteOrder(order)).toEqual({ refused: "tooLarge" });
  });

  // Limit orders in the way cost gas: a swap that only just fits one transaction would fail with its other calls
  it("asks the v4 pool with less gas than a transaction may use", async () => {
    await quoteOrder(order);
    const asked = chainReads.readContract.mock.calls.map(([, call]) => call).find((call) => call.address === chain.v4.quoter);
    expect(asked.gas).toBeLessThanOrEqual((chain.maxTxGas * 95n) / 100n);
  });

  it("a pool that could not be asked fails the quote, rather than pass for one without liquidity", async () => {
    v4Out = new Error("HTTP request failed");
    await expect(quoteOrder(order)).rejects.toThrow("HTTP request failed");
  });
});

describe("a market as the chain has it", () => {
  const answer = (over: Record<string, unknown>) =>
    chainReads.readContracts.mockImplementation(async (_: unknown, { contracts }: { contracts: { functionName: string; args?: bigint[] }[] }) =>
      contracts.map(
        ({ functionName, args }) =>
          ({
            numOutcomes: 2n,
            parentMarket: "0x0000000000000000000000000000000000000000",
            conditionId: "0x00",
            payoutDenominator: 0n,
            outcomes: `outcome ${args?.[0]}`,
            wrappedOutcome: [`0x${args?.[0]}`, "0x"],
            ...over,
          })[functionName],
      ),
    );
  const ref = { chainId: 10, id: LOW, outcome: 1 };

  it("a yes/no market offers both, a long one only the outcome picked", async () => {
    answer({});
    expect((await readMarket(ref))!.outcomes.map((o) => o.index)).toEqual([0, 1]);
    answer({ numOutcomes: 67n });
    expect((await readMarket(ref))!.outcomes).toEqual([{ index: 1, name: "outcome 1", token: "0x1" }]);
  });

  it("knows one paid for with another market's token, and one that has paid out", async () => {
    answer({ parentMarket: HIGH, payoutDenominator: 1n });
    expect(await readMarket(ref)).toMatchObject({ isConditional: true, isSettled: true });
    answer({});
    expect(await readMarket(ref)).toMatchObject({ isConditional: false, isSettled: false });
  });

  it("a chain without an entry in chains.ts is not traded on", async () => {
    expect(await readMarket({ ...ref, chainId: 8453 })).toBeNull();
  });
});
