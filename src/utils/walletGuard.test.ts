// @vitest-environment node
// What is checked before a wallet is asked to send or sign, what a person is told when that stops it, and that no
// code goes around it.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";
import { describeError } from "./errors";
import {
  AccountChangedError,
  createWalletGuard,
  DISCONNECTED,
  nextStep,
  safeInTradeWallet,
  STILL_CONNECTING,
  SWITCH_REFUSED,
  SWITCH_SILENT,
  SWITCH_UNABLE,
  SWITCH_WAITING,
  switchProblem,
  WALLET_SILENT,
  WalletStopError,
  withNote,
} from "./walletGuard";

const error = (message: string, code?: number, cause?: unknown) =>
  Object.assign(new Error(message), { code, cause });

describe("what a failed switch says", () => {
  it("tells a refusal from a wallet that can't", () => {
    const refused = error("User rejected the request.", 4001);
    expect(switchProblem(refused)).toBe(SWITCH_REFUSED);
    expect(switchProblem(error("User rejected", 4001, refused))).toBe(SWITCH_REFUSED);
    // some phone wallets use their own code
    expect(switchProblem(error("User rejected.", 4001, error("User denied", 5000)))).toBe(SWITCH_REFUSED);
    // wagmi's wrapper says "rejected", the wallet itself said it can't add a network
    for (const inner of [
      error("the method wallet_addEthereumChain is not supported", -32601),
      error("Unrecognized chain ID", 4902),
    ])
      expect(switchProblem(error("User rejected the request.", 4001, inner))).toBe(SWITCH_UNABLE);
    for (const odd of [undefined, null, "text", {}]) expect(switchProblem(odd)).toBe(SWITCH_UNABLE);
  });

  it("says so when the wallet still shows an earlier request", () => {
    const pending = error("Switching failed", undefined, error("Already pending", -32002));
    expect(switchProblem(pending)).toBe(SWITCH_WAITING);
  });
});

const A = "0xaAaAaAaaAaAaAaaAaAAAAAAAAaaaAaAaAaaAaaAa";
const B = "0xbBbBBBBbbBBBbbbBbbBbbbbBBbBbbbbBbBbbBBbB";
const forever = () => new Promise<never>(() => {});

type Wallet = ReturnType<Parameters<typeof createWalletGuard>[0]["getAccount"]>;
type Change = (to: Partial<Wallet>) => void;

/** A pretend wallet on Optimism with account A. `onSwitch` is what it does when asked to switch. */
const setUp = ({ onSwitch, ...start }: Partial<Wallet> & { onSwitch?: (change: Change) => unknown } = {}) => {
  const wallet: Wallet = {
    isConnected: true,
    addresses: [A],
    chainId: 10,
    connector: { getChainId: async () => wallet.chainId! },
    ...start,
  };
  const listeners = new Set<(wallet: Wallet) => void>();
  const change: Change = (to) => {
    Object.assign(wallet, to);
    listeners.forEach((tell) => tell(wallet));
  };
  let asked = 0;
  const guard = createWalletGuard({
    optimism: 10,
    getAccount: () => wallet,
    switchChain: async () => {
      asked++;
      await onSwitch?.(change);
    },
    watchAccount: (tell) => {
      listeners.add(tell);
      return () => listeners.delete(tell);
    },
    answerMs: 30,
  });
  return { ...guard, asked: () => asked, listeners };
};

describe("the check before something is sent", () => {
  it("asks nothing on Optimism, and for the switch elsewhere", async () => {
    const there = setUp();
    await there.readyFor(A.toLowerCase());
    expect(there.asked()).toBe(0);
    const away = setUp({ chainId: 1, onSwitch: (change) => change({ chainId: 10 }) });
    await away.readyFor(A);
    expect(away.asked()).toBe(1);
    expect(away.listeners.size).toBe(0);
  });

  it("asks the wallet itself: the app can still think it is on Optimism", async () => {
    let real = 1;
    const quiet = setUp({ connector: { getChainId: async () => real }, onSwitch: () => (real = 10) });
    await quiet.readyFor(A);
    expect(quiet.asked()).toBe(1);
  });

  it("goes on when the person switches in the wallet and leaves the request unanswered", async () => {
    const byHand = setUp({
      chainId: 1,
      onSwitch: (change) => {
        change({ chainId: 10 });
        return forever();
      },
    });
    await byHand.readyFor(A);
  });

  it("stops when the wallet stays where it is, or doesn't answer", async () => {
    await expect(setUp({ chainId: 1 }).readyFor(A)).rejects.toThrow(SWITCH_UNABLE);
    await expect(setUp({ chainId: 1, onSwitch: forever }).readyFor(A)).rejects.toThrow(SWITCH_SILENT);
    await expect(setUp({ connector: { getChainId: forever } }).readyFor(A)).rejects.toThrow(WALLET_SILENT);
  });

  it("stops when the wallet is on another account, before and after the switch", async () => {
    const before = setUp({ addresses: [B], chainId: 1 });
    await expect(before.readyFor(A)).rejects.toThrow(AccountChangedError);
    expect(before.asked()).toBe(0);
    const during = setUp({
      chainId: 1,
      onSwitch: (change) => change({ chainId: 10, addresses: [B] }),
    });
    await expect(during.readyFor(A)).rejects.toThrow("Change it back to 0xaAaA…aaAa");
    // a wallet that shares both accounts still asks with the right one
    await setUp({ addresses: [B, A] }).readyFor(A);
  });

  it("says so when the wallet dropped out, also while it was asked to switch", async () => {
    const gone = { isConnected: false, addresses: undefined };
    await expect(setUp(gone).readyFor(A)).rejects.toThrow(DISCONNECTED);
    const during = setUp({
      chainId: 1,
      onSwitch: (change) => {
        change(gone);
        return forever();
      },
    });
    await expect(during.switchToOptimism()).rejects.toThrow(DISCONNECTED);
    await expect(setUp({ connector: {} }).readyFor(A)).rejects.toThrow(STILL_CONNECTING);
  });
});

it("asks a dropped-out wallet to connect, and leaves a busy button alone", () => {
  const there = { isConnected: true, isElsewhere: false };
  expect(nextStep(there)).toBe("go");
  expect(nextStep({ ...there, isElsewhere: true })).toBe("switch");
  expect(nextStep({ ...there, isConnected: false })).toBe("connect");
  expect(nextStep({ busy: true, isConnected: false, isElsewhere: true })).toBe("go");
});

it("a stop is shown in its own words, with where the money is", () => {
  const stop = withNote(new WalletStopError(DISCONNECTED), A, safeInTradeWallet);
  expect(describeError(stop)).toEqual({
    headline: DISCONNECTED,
    recovery: "Nothing is lost: what this run holds is in the trade wallet of 0xaAaA…aaAa.",
  });
  // the first note is the closest to what happened
  expect(withNote(stop, B, () => "later").note).toContain("trade wallet");
  const other = new Error("User rejected the request.");
  expect(withNote(other, A, safeInTradeWallet)).toBe(other);
  expect(describeError(other).recovery).toBeUndefined();
});

const root = path.resolve(import.meta.dirname, "../..");
const sources = readdirSync(path.join(root, "src"), { recursive: true, encoding: "utf8" })
  .map((file) => `src/${file.replaceAll("\\", "/")}`)
  .filter((file) => /\.tsx?$/.test(file) && !/\.test\.|^src\/(gql|infofi\/vendor)\//.test(file))
  .map((file) => ({ file, text: readFileSync(path.join(root, file), "utf8") }));

describe("no code goes around it", () => {
  const eslint = new ESLint({ cwd: root });
  const caught = async (code: string, filePath = "src/probe.ts") =>
    (await eslint.lintText(code, { filePath }))[0].messages.filter(
      (message) => message.ruleId === "no-restricted-imports",
    );

  it("the lint rule stops imports that send or sign without the check", { timeout: 60_000 }, async () => {
    for (const code of [
      'import { writeContract } from "@wagmi/core";',
      'import { writeContract as w } from "@wagmi/core/actions";',
      'import * as core from "@wagmi/core";',
      'export { signMessage } from "@wagmi/core";',
      'import { sendCalls, deployContract } from "@wagmi/core";',
      'import { getConnectorClient } from "@wagmi/core";',
      'import { getWalletClient } from "wagmi/actions";',
      'import { useWriteContract } from "wagmi";',
      'import { useSendTransaction } from "wagmi";',
      'import { useSignMessage } from "wagmi";',
      'import { useSendCalls } from "wagmi/experimental";',
      'import { sendTransaction } from "viem/actions";',
      'import { createWalletClient } from "viem";',
    ])
      expect(await caught(code), code).not.toHaveLength(0);
    for (const code of [
      'import { getAccount, readContract, switchChain } from "@wagmi/core";',
      'import { useAccount, useDisconnect } from "wagmi";',
      'import { signatureToHex, formatUnits } from "viem";',
      'import { signMessage, writeContract } from "@/utils/onOptimism";',
    ])
      expect(await caught(code), code).toHaveLength(0);
  });

  // `npm run build` does not lint, so this is what holds the rule
  it("and nothing in the app breaks that rule", { timeout: 120_000 }, async () => {
    const senders = sources.filter(({ text }) => /from "(wagmi|@wagmi\/core|viem)/.test(text));
    expect(senders.length).toBeGreaterThan(40);
    for (const { file, text } of senders) expect(await caught(text, file), file).toHaveLength(0);
  });

  it("every transaction and signature names the account it was started with", () => {
    const calls = sources.flatMap(({ file, text }) =>
      [...text.matchAll(/\b(writeContract|sendTransaction|sendCalls|signMessage)\((?:"\w+"|config\.of)\)\((config|wagmiConfig), \{\s*(\w+)/g)].map(
        (match) => ({ file, first: match[3] }),
      ),
    );
    expect(calls).toHaveLength(14);
    for (const { file, first } of calls) expect(first, file).toBe("account");
  });

  it("every dialog that sends or signs has the switch in its button's place", () => {
    const text = (file: string) => sources.find((s) => s.file === `src/components/${file}.tsx`)!.text;
    for (const file of [
      "trade/AmountDialog",
      "trade/StrategyDialog",
      "trade/SellAllTokensInterface",
      "trade/RedeemInterface",
      "trade/RedeemL2Interface",
      "trade/TradeDialog",
      "ConvertInterface",
      "profile/ProfileDialog",
    ]) {
      expect(text(file), file).toContain("<OptimismAction");
      // with a form, Enter submits it without the button
      if (text(file).includes('type="submit"')) expect(text(file), file).toMatch(/<OptimismAction[^>]*form={formId}/);
    }
    for (const file of ["ReadinessRail", "RecoverPositions", "predictions/SubmitPredictionsButton"])
      expect(text(file), file).toContain("askToSwitch()");
  });

  it("the page takes no press for a moment after a switch, wherever the switch button was", () => {
    // Tested in OptimismAction.test; held once for the whole page, so it has to be on
    const app = sources.find((s) => s.file === "src/App.tsx")!.text;
    expect(app.match(/^\s*useHoldPressesAfterSwitch\(\);$/gm)).toHaveLength(1);
  });

  it("the wallet connects on the network it is on, and no window covers the page", () => {
    const { text } = sources.find(({ file }) => file === "src/config/wagmi.ts")!;
    expect(text).toContain("chainId: undefined");
    expect(text).toContain("new AnyNetworkAdapter(");
    expect(text).toContain("allowUnsupportedChain: true");
  });

  it("every read of the chain names Optimism", () => {
    /** What stands between a call's first bracket and the one that closes it */
    const argumentsAt = (text: string, start: number) => {
      let depth = 0;
      for (let i = start; i < text.length; i++) {
        if (text[i] === "(") depth++;
        if (text[i] === ")" && --depth === 0) return text.slice(start, i);
      }
      return "";
    };
    const reads = sources.flatMap(({ file, text }) =>
      [
        ...text.matchAll(
          /\b(getBalance|getBytecode|readContract|readContracts|simulateContract|estimateGas|estimateFeesPerGas|getBlockNumber|getTransactionCount|getTransactionReceipt|waitForTransactionReceipt)(?=\((config|wagmiConfig)\b)/g,
        ),
      ].map((match) => ({
        file,
        what: match[1],
        args: argumentsAt(text, match.index + match[0].length),
      })),
    );
    expect(reads.length).toBeGreaterThan(15);
    for (const { file, what, args } of reads) expect(args, `${file}: ${what}`).toMatch(/\bchainId\b/);
  });
});
