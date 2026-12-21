import { describe, expect, it } from "vitest";
import { balanceCell, holdingsState, mineRows, targetCell } from "./contestMine";

const account = "0xAAaA000000000000000000000000000000001111";

describe("the ranking's You line", () => {
  it("shows a holding only above zero", () => {
    expect(balanceCell(0n, { account, hasPredictions: false }, "UP")).toBeNull();
    expect(balanceCell(1n, { account, hasPredictions: false }, "UP")?.label).toBe("UP");
    expect(balanceCell(5n, { account: null, hasPredictions: false })).toBeNull();
  });

  it("leaves out every row the wallet holds nothing of, and keeps an UP-only holding without a DOWN 0", () => {
    const rows = [
      { repo: "a/none", up: 0n, down: 0n },
      { repo: "a/up", up: 10n ** 18n, down: 0n },
      { repo: "a/both", up: 10n ** 18n, down: 2n * 10n ** 18n },
    ];
    const on = { account, hasPredictions: false };
    const out = mineRows(rows, on, (r) => r.repo, (r) => [balanceCell(r.up, on, "UP"), balanceCell(r.down, on, "DOWN")]);
    expect(Object.keys(out ?? {})).toEqual(["a/up", "a/both"]);
    expect(out?.["a/up"].map((c) => c.label)).toEqual(["UP"]);
    expect(out?.["a/both"].map((c) => c.label)).toEqual(["UP", "DOWN"]);
  });

  it("has no rows without a wallet or a file", () => {
    const rows = [{ repo: "a/up", up: 10n ** 18n }];
    const on = { account: null, hasPredictions: false };
    expect(mineRows(rows, on, (r) => r.repo, (r) => [balanceCell(r.up, on, "UP")])).toBeNull();
  });

  it("keeps a loaded file's target on a row held at zero", () => {
    const rows = [{ repo: "a/none", up: 0n, target: 0.7 }];
    const on = { account, hasPredictions: true };
    const out = mineRows(rows, on, (r) => r.repo, (r) => [targetCell(r.target, on), balanceCell(r.up, on, "UP")]);
    expect(out?.["a/none"].map((c) => c.label)).toEqual(["Your target"]);
  });
});

describe("holdingsState", () => {
  const wallet = { isConnected: true, tradeExecutor: "0xe1", hasNoTradeWallet: false, isCheckingExecutor: false };
  it("is read only when every balance was, an empty wallet included", () => {
    expect(holdingsState(wallet, false, [0n, 0n])).toBe("read");
    expect(holdingsState(wallet, true, [0n, 5n])).toBe("read"); // a refresh over known ones
    expect(holdingsState(wallet, false, [5n, undefined])).toBe("failed");
  });
  it("is never none while the read is under way, failed, or waits for the trade wallet's address", () => {
    expect(holdingsState(wallet, true, [undefined, undefined])).toBe("loading");
    expect(holdingsState(wallet, true, undefined)).toBe("loading");
    expect(holdingsState({ ...wallet, tradeExecutor: undefined, isCheckingExecutor: true }, false, [undefined])).toBe("loading");
    expect(holdingsState(wallet, false, [undefined, undefined])).toBe("failed");
    expect(holdingsState({ ...wallet, isConnected: false }, false, undefined)).toBe("off");
    expect(holdingsState({ ...wallet, tradeExecutor: undefined, hasNoTradeWallet: true }, false, [undefined])).toBe("none");
  });
});
