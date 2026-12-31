import { renderHook } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

const reads = vi.hoisted(() => ({ executor: {} as object, balance: {} as object }));
vi.mock("wagmi", () => ({ useAccount: () => ({ isConnected: true, isConnecting: false }) }));
vi.mock("@/stores/walletHoldStore", () => ({ useWalletAccount: () => "0x1" }));
vi.mock("./useCheckTradeExecutorCreated", () => ({ useCheckTradeExecutorCreated: () => reads.executor }));
vi.mock("./useTokenBalance", () => ({ useTokenBalance: () => reads.balance }));

import { useTradeWalletStatus } from "./useTradeWalletStatus";

const created = { data: { isCreated: true, predictedAddress: "0x2" }, isLoading: false, isError: false };
const status = () => renderHook(() => useTradeWalletStatus()).result.current;

beforeEach(() => {
  reads.executor = created;
  reads.balance = { data: { value: 0n }, isLoading: false, isError: false };
});

it("asks to create a trade wallet or to add money only when that is known", () => {
  expect(status().step).toBe("fund");
  reads.executor = { data: { isCreated: false }, isLoading: false, isError: false };
  expect(status().step).toBe("create");
});

it("a look-up that failed is not known, not \"none\"", () => {
  reads.executor = { data: undefined, isLoading: false, isError: true };
  expect(status()).toMatchObject({ isExecutorUnread: true, canTrade: false, hasNoTradeWallet: false });
  expect(status().step).not.toBe("create");
});

it("a balance that could not be read is not known, not zero", () => {
  reads.balance = { data: undefined, isLoading: false, isError: true };
  expect(status().isBalanceUnread).toBe(true);
  expect(status().step).not.toBe("fund");
});
