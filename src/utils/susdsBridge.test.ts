import { describe, expect, it } from "vitest";
import { TOKENS_BY_CHAIN } from "./constants";
import { canPsm3Pay, MAINNET_SUSDS, superbridgeSusdsUrl } from "./susdsBridge";

const OP_SUSDS = TOKENS_BY_CHAIN[10].sUSDS;

describe("superbridgeSusdsUrl", () => {
  it("presets Optimism to Ethereum for sUSDS leaving", () => {
    expect(superbridgeSusdsUrl("toEthereum")).toBe(
      `https://superbridge.app/?fromChainId=10&toChainId=1&fromTokenAddress=${OP_SUSDS}&toTokenAddress=${MAINNET_SUSDS}`,
    );
  });

  it("presets Ethereum to Optimism for sUSDS coming in", () => {
    expect(superbridgeSusdsUrl("toOptimism")).toBe(
      `https://superbridge.app/?fromChainId=1&toChainId=10&fromTokenAddress=${MAINNET_SUSDS}&toTokenAddress=${OP_SUSDS}`,
    );
  });
});

describe("canPsm3Pay", () => {
  it("is unknown until both the quote and the pool balance are read", () => {
    expect(canPsm3Pay(undefined, 10n)).toBeUndefined();
    expect(canPsm3Pay(10n, undefined)).toBeUndefined();
  });

  it("allows a swap the pool can pay, up to exactly what it holds", () => {
    expect(canPsm3Pay(5n, 10n)).toBe(true);
    expect(canPsm3Pay(10n, 10n)).toBe(true);
  });

  it("refuses a swap above what the pool holds, though the preview quoted it", () => {
    expect(canPsm3Pay(11n, 10n)).toBe(false);
  });
});
