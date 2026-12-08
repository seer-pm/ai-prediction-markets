// In utils/: Netlify deploys every file at the top of netlify/functions as a function.
import { MarketStatus } from "@seer-pm/sdk";
import { beforeEach, describe, expect, it, vi } from "vitest";

const chain = vi.hoisted(() => ({ fetchMarketsOnChain: vi.fn() }));
vi.mock("./marketView", () => ({ fetchMarketsOnChain: chain.fetchMarketsOnChain }));

import handler from "../get-redeem-status";

const call = async () => {
  const res = await handler(new Request("https://deep.seer.pm/.netlify/functions/get-redeem-status"));
  return { status: res.status, body: await res.json() };
};

beforeEach(() => {
  chain.fetchMarketsOnChain.mockReset();
});

describe("get-redeem-status", () => {
  it("is redeemable once Round 1 is closed on chain", async () => {
    chain.fetchMarketsOnChain.mockResolvedValue([{ marketStatus: MarketStatus.CLOSED }]);
    expect(await call()).toEqual({ status: 200, body: { isRedeemable: true } });
  });

  it("is not redeemable while the market is still open", async () => {
    chain.fetchMarketsOnChain.mockResolvedValue([{ marketStatus: MarketStatus.OPEN }]);
    expect(await call()).toEqual({ status: 200, body: { isRedeemable: false } });
  });

  it("answers 500 with the real error when the chain read fails", async () => {
    chain.fetchMarketsOnChain.mockRejectedValue(new Error("RPC timeout"));
    expect(await call()).toEqual({ status: 500, body: { error: "RPC timeout" } });
  });
});
