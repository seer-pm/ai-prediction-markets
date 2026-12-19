// @vitest-environment node
import { encodeAbiParameters, getCreate2Address, keccak256, parseUnits } from "viem";
import { describe, expect, it } from "vitest";
import { collateral, TOKENS_BY_CHAIN, UNISWAP_FACTORY_ADDRESSES } from "./constants";
import {
  atFullRate,
  findLargest,
  fitsPool,
  formatCut,
  formatGap,
  gapToFullRate,
  MAX_GAP,
  minReceived,
  neverFits,
  poolStatus,
  readableLimit,
  runsOut,
  SUSDS_POOL_FEE,
  tokensFor,
  USDC,
  type PoolState,
} from "./susdsPool";

const RATE = 1_120318329985985109n;
const POOL = "0xF8D503a342336cca3b1eC826433935f1bFddB5fD";
const usdc = (n: string) => parseUnits(n, 6);
const susds = (n: string) => parseUnits(n, 18);
const state = (u: string, s: string, pool: PoolState["pool"] = POOL): PoolState => ({
  pool,
  usdc: usdc(u),
  susds: susds(s),
  rate: RATE,
});

describe("the pool", () => {
  it("is the factory's USDC/sUSDS pool at 0.05%", () => {
    const salt = keccak256(
      encodeAbiParameters(
        [{ type: "address" }, { type: "address" }, { type: "uint24" }],
        [USDC.address, collateral.address, SUSDS_POOL_FEE],
      ),
    );
    const bytecodeHash = "0xe34f199b19b2b4f47f68442619d555527d244f78a3297ea89325f843f87b8b54";
    expect(getCreate2Address({ from: UNISWAP_FACTORY_ADDRESSES[10], salt, bytecodeHash })).toBe(POOL);
    expect(USDC.address.toLowerCase()).toBe(TOKENS_BY_CHAIN[10].USDC);
  });

  it("pays USDC to buy, sUSDS to sell", () => {
    expect(tokensFor("buy")).toEqual({ tokenIn: USDC, tokenOut: collateral });
    expect(tokensFor("sell")).toEqual({ tokenIn: collateral, tokenOut: USDC });
  });
});

describe("the full rate", () => {
  it("converts both ways across 6 and 18 decimals", () => {
    expect(atFullRate("sell", susds("1000"), RATE)).toBe(1120_318329n);
    expect(Number(atFullRate("buy", usdc("1120.318330"), RATE)) / 1e18).toBeCloseTo(1000, 6);
  });

  it("measures how far a quote falls short", () => {
    expect(gapToFullRate(990n, 1000n)).toBe(0.01);
    expect(gapToFullRate(989n, 1000n)).toBeGreaterThan(MAX_GAP);
    expect(gapToFullRate(1010n, 1000n)).toBe(-0.01);
    expect(gapToFullRate(0n, 1000n)).toBe(1);
    expect(gapToFullRate(0n, 0n)).toBe(1);
  });

  it("refuses an order the pool fills only in part, even within 1%", () => {
    expect(runsOut(4295128740n)).toBe(true);
    expect(runsOut(1461446703485210103287273052203988822378723970341n)).toBe(true);
    expect(runsOut(74854914781780000000000000000000000n)).toBe(false);
    expect(fitsPool({ out: 995n, gap: 0.005, isPartial: true })).toBe(false);
    expect(fitsPool({ out: 995n, gap: 0.005, isPartial: false })).toBe(true);
    expect(fitsPool({ out: 989n, gap: 0.011, isPartial: false })).toBe(false);
  });

  it("asks for at least 0.2% under the quote", () => {
    expect(minReceived(susds("1000"))).toBe(susds("998"));
    expect(minReceived(999n)).toBeLessThan(999n);
  });
});

describe("poolStatus", () => {
  it("is unavailable with no pool, an empty one or dust", () => {
    expect(poolStatus(state("5000", "4400", null), "buy")).toBe("unavailable");
    expect(poolStatus(state("0", "0"), "buy")).toBe("unavailable");
    expect(poolStatus(state("0.1", "0.1"), "sell")).toBe("unavailable");
  });

  it("is sold out only on the side that ran out", () => {
    expect(poolStatus(state("10000", "0.2"), "buy")).toBe("soldOut");
    expect(poolStatus(state("10000", "0.2"), "sell")).toBe("open");
    expect(poolStatus(state("0.5", "9000"), "sell")).toBe("soldOut");
    expect(poolStatus(state("0.5", "9000"), "buy")).toBe("open");
  });
});

describe("findLargest", () => {
  // A pool that sells its last token at a price that gets worse with size, as the real one
  const search = async (limit: bigint, direction: "buy" | "sell", pool: PoolState) => {
    let asked = 0;
    const found = await findLargest(neverFits(pool, direction), async (amount) => {
      asked++;
      return amount <= limit;
    });
    return { found, asked };
  };

  it.each(["5000", "4870.12", "12.5", "3"])("finds a limit of %s USDC to 0.5%%, never above it", async (limit) => {
    const { found, asked } = await search(usdc(limit), "buy", state("5000", "4463"));
    expect(found).toBeLessThanOrEqual(usdc(limit));
    expect(found).toBeGreaterThan((usdc(limit) * 995n) / 1000n);
    expect(asked).toBeLessThanOrEqual(64);
  });

  it("finds nothing when no size fits", async () => {
    expect((await search(0n, "sell", state("5000", "4463"))).found).toBeLessThan(susds("0.01"));
  });

  it("starts above all the pool holds", () => {
    const pool = state("5000", "4463");
    for (const direction of ["buy", "sell"] as const) {
      const out = direction === "buy" ? pool.susds : pool.usdc;
      expect(gapToFullRate(out, atFullRate(direction, neverFits(pool, direction), RATE))).toBeGreaterThan(MAX_GAP);
    }
  });

  it("fails rather than guess when a quote fails", async () => {
    await expect(findLargest(1000n, () => Promise.reject(new Error("no answer")))).rejects.toThrow("no answer");
  });
});

describe("what is shown", () => {
  it("cuts limits to whole tokens from 100, to cents under it", () => {
    expect(readableLimit(usdc("4870.99"), 6)).toBe(usdc("4870"));
    expect(readableLimit(usdc("99.999"), 6)).toBe(usdc("99.99"));
    expect(readableLimit(susds("0.004"), 18)).toBe(0n);
  });

  it("never rounds an amount up", () => {
    expect(formatCut(susds("1234.5699"), 18)).toBe("1,234.56");
    expect(formatCut(susds("0.00899"), 18)).toBe("0.0089");
    expect(formatCut(usdc("10"), 6)).toBe("10.00");
  });

  it("prints the price impact", () => {
    expect(formatGap(0.0008)).toBe("0.08%");
    expect(formatGap(0)).toBe("Less than 0.01%");
    expect(formatGap(-0.002)).toBe("Less than 0.01%");
  });
});
