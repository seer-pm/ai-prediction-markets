import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const chainSide = vi.hoisted(() => ({ readLimitPool: vi.fn(), sendBatch: vi.fn() }));
vi.mock("@/config/wagmi", () => ({ config: {} }));
vi.mock("@wagmi/core", () => ({ readContract: async () => 10n ** 21n }));
vi.mock("@/lib/on-chain/sessionKey", () => ({ withRunLock: (run: unknown) => run }));
vi.mock("@/lib/outcomeTrade/orderBook", () => ({ readLimitPool: chainSide.readLimitPool, readOrder: vi.fn() }));
vi.mock("@/lib/outcomeTrade/send", () => ({ readable: (_: string, read: unknown) => read, readBalances: vi.fn(), sendBatch: chainSide.sendBatch }));

import { tradeChain } from "@/lib/outcomeTrade/chains";
import { planOrder } from "@/lib/outcomeTrade/limitOrders";
import { v4PoolKey } from "@/lib/outcomeTrade/pools";
import { usePlaceOrder } from "./useLimitOrders";

const chain = tradeChain(10)!;
const token = "0xffffffffffffffffffffffffffffffffffffffff" as const;
const key = v4PoolKey(chain, token, chain.collateral.address);
const plan = planOrder({ side: "buy", key, token, price: 0.4, shares: 10n ** 19n })!;
/** Shares at `price`, the outcome being the pool's second token */
const pool = (price: number) => ({ key, tick: Math.floor(-Math.log(price) / Math.log(1.0001)), price });

const press = async () => {
  const wrapper = ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>;
  const { result } = renderHook(() => usePlaceOrder(), { wrapper });
  act(() => result.current.mutate({ account: "0x1", tradeExecutor: "0x2", chain, plan, name: "Yes" }));
  await waitFor(() => expect(result.current.isPending || result.current.isIdle).toBe(false));
  return result.current;
};

describe("placing a limit order looks at the pool once more", () => {
  beforeEach(() => chainSide.sendBatch.mockReset().mockResolvedValue({ transactionHash: "0x9" }));

  it("sends it while the pool takes it", async () => {
    chainSide.readLimitPool.mockResolvedValue(pool(0.5));
    expect((await press()).isSuccess).toBe(true);
    expect(chainSide.sendBatch).toHaveBeenCalledOnce();
  });

  it.each([
    ["has run dry", null, /takes no limit orders right now/],
    ["is past the limit", pool(0.3), /The price has reached your limit already/],
  ])("sends nothing once the pool %s", async (_, now, says) => {
    chainSide.readLimitPool.mockResolvedValue(now);
    expect((await press()).error?.message).toMatch(says);
    expect(chainSide.sendBatch).not.toHaveBeenCalled();
  });
});
