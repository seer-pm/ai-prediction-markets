import { describe, expect, it } from "vitest";
import { TOKENS_BY_CHAIN } from "./constants";
import { MAINNET_SUSDS, superbridgeSusdsUrl } from "./susdsBridge";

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
