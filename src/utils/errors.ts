import { WalletStopError } from "./walletGuard";

/**
 * Turns whatever the chain, the wallet or the strategy layer threw into
 * something a person can act on.
 *
 * The app already authored good domain messages (see `describeSellFailure` and
 * the unwind path in the strategy hooks) but they were wrapped in plain Error
 * and rendered through the same box as a multi-paragraph viem dump, so users
 * could not tell an instruction from a stack trace. `TradeError` marks the
 * authored ones; everything else gets mapped down to a short headline with the
 * raw text tucked behind a disclosure.
 */

/** A message we wrote for a human. Passed through verbatim. */
export class TradeError extends Error {
  /** Optional follow-up: what to do about it. */
  readonly recovery?: string;
  /** The transaction it is about, when one was sent: shown as a link. */
  readonly hash?: string;

  constructor(message: string, recovery?: string, hash?: string) {
    super(message);
    this.name = "TradeError";
    this.recovery = recovery;
    this.hash = hash;
  }
}

/** Sent, but the network never said what became of it. It can still go through. */
export class UnconfirmedError extends TradeError {
  constructor(
    hash: string,
    recovery = "It can still go through. Look the transaction up before you try again, or you may do it twice.",
    message = "Sent, but not confirmed yet.",
  ) {
    super(message, recovery, hash);
  }
}

/** A run's own: the next one looks this batch up by itself (lib/on-chain/sentOnce) */
export const unconfirmedBatch = (hash: string) =>
  new UnconfirmedError(
    hash,
    "It can still go through. Wait a few minutes, then start again: the site looks it up first, so nothing is done twice.",
  );

/**
 * The run found nothing to trade. Thrown by every strategy hook in place of a bare
 * "No quote found", which read like a broken pool when the usual cause is an amount too small to
 * split: each market's share has to reach `minShare` before its pool is asked for a quote.
 *
 * `minAmount` is the contest's own estimate of the smallest amount that trades (what its dialog
 * enforces); when the amount is under it, the error says the amount is not enough and names the
 * figure. Otherwise it cannot tell a small amount from a failed or empty pool, and says both.
 */
export function noTradeError({
  amount,
  minAmount,
  minShare,
  symbol,
}: {
  amount: string | undefined;
  minAmount?: number;
  minShare: number;
  symbol: string;
}): TradeError {
  const value = Number(amount);
  const entered = amount?.trim() && value > 0;
  if (entered && minAmount !== undefined && value < minAmount) {
    return new TradeError(
      `${amount} ${symbol} is not enough to trade.`,
      `The amount is split across the markets you predicted, and each share must be at least ${minShare} ${symbol} to trade. Enter at least ${minAmount} ${symbol}.`,
    );
  }
  return new TradeError(
    "None of your markets got a quote.",
    entered
      ? `The amount may be too small: each market's share of it must be at least ${minShare} ${symbol}. If a larger amount does not help, the prices could not be read, or the pools do not hold enough money to trade at your numbers. Close this window, open it again and retry.`
      : "Close this window and open it again to get new prices. If it happens again, the pools may not hold enough money to trade at your numbers.",
  );
}

export interface DescribedError {
  /** One sentence, plain language. Safe to show as a panel or toast title. */
  headline: string;
  /** What the user can do next, when we know. */
  recovery?: string;
  /** Untouched original text, for the "Show technical details" disclosure. */
  raw?: string;
  /** The transaction it is about, when one was sent. */
  hash?: string;
}

/**
 * What the same action had sent before this stopped it, for the reader. "Nothing was sent" would be untrue over it,
 * so ErrorPanel says this instead.
 */
export const withDone = <T,>(error: T, done: string | undefined): T => {
  if (done && error instanceof Error) Object.assign(error, { done });
  return error;
};
export const doneBefore = (error: unknown) => (error as { done?: string } | undefined)?.done;

/**
 * How it is shown: a No in the wallet is no failure, and one that is sent but not confirmed is not known yet.
 */
export type ErrorKind = "stopped" | "unknown" | "failed";

interface ErrorLike {
  name?: string;
  message?: string;
  shortMessage?: string;
  reason?: string;
  details?: string;
  cause?: unknown;
  body?: { description?: string };
}

const REJECTED = "You rejected the request in your wallet.";

/**
 * Matched against the whole error text, first hit wins. Ordered most specific
 * first — "insufficient funds for gas" must beat the bare "insufficient".
 */
const PATTERNS: Array<{ test: RegExp; headline: string; recovery?: string }> = [
  {
    test: /user rejected|user denied|rejected the request|action_rejected/i,
    headline: REJECTED,
  },
  {
    test: /insufficient funds for (gas|intrinsic)/i,
    headline: "Not enough ETH for the network fee.",
    recovery: "Add a small amount of ETH on Optimism to the connected account and try again.",
  },
  {
    test: /transfer amount exceeds balance|insufficient balance|erc20: transfer/i,
    headline: "The trade wallet does not hold enough of that token.",
    recovery: "Refresh balances and try again — a previous run may have moved them.",
  },
  {
    test: /nonce (too low|has already been used)|replacement transaction underpriced/i,
    headline: "Another transaction from this account is still being processed.",
    recovery: "Wait for the pending transaction to confirm, then try again.",
  },
  {
    test: /chain mismatch|chain of the wallet|does not match the target chain/i,
    headline: "Your wallet is on the wrong network.",
    recovery: "Switch to Optimism and try again.",
  },
  {
    test: /connectornotconnected|no connector|not connected/i,
    headline: "Connect your wallet to continue.",
  },
  {
    test: /timed out|timeout|took too long/i,
    headline: "The network took too long to respond.",
    recovery: "Check the block explorer before retrying — the transaction may still have landed.",
  },
  {
    // A cross-origin request the browser blocked, or a host it could not reach, surfaces only as
    // `TypeError: Failed to fetch` with no detail at all. In development the usual cause is one of our
    // own Netlify functions not being deployed yet: the SPA catch-all in `netlify.toml` answers the
    // preflight with `index.html` and no CORS headers, so the browser refuses the real request.
    test: /failed to fetch|fetch failed|networkerror when attempting|load failed|http request failed/i,
    headline: "Could not reach the network.",
    recovery: "Check your connection and try again in a moment.",
  },
  {
    test: /too many requests|rate limit|429/i,
    headline: "The network is getting too many requests at the moment.",
    recovery: "Wait a moment and try again.",
  },
  {
    test: /gas required exceeds|out of gas|exceeds block gas limit/i,
    headline: "The batch was too large to fit in one transaction.",
    recovery: "Use fewer predictions at a time, and run the rest after that.",
  },
  {
    test: /slippage|sqrt_price_limit|spl\b|too little received/i,
    headline: "Prices moved while the trade was being submitted.",
    recovery: "Close this window and open it again to get new prices, then try again.",
  },
  {
    test: /execution reverted/i,
    headline: "The network refused the transaction.",
    recovery: "Prices or balances have probably changed. Close this window and open it again to get new prices, then try again.",
  },
  {
    // What wallets answer when their own network connection fails
    test: /internal (json-?rpc )?error|unknown rpc error/i,
    headline: "Your wallet could not send it.",
    recovery: "Try again in a moment. If it happens again, check the network connection in your wallet.",
  },
];

function collectText(error: unknown): string {
  const parts: string[] = [];
  let current: unknown = error;
  let depth = 0;

  while (current && depth < 5) {
    const e = current as ErrorLike;
    for (const value of [e.shortMessage, e.reason, e.details, e.message, e.body?.description]) {
      if (typeof value === "string" && value && !parts.includes(value)) parts.push(value);
    }
    current = e.cause;
    depth++;
  }

  return parts.join("\n");
}

/** Trim viem's boilerplate tail so the disclosure stays readable. */
function tidyRaw(raw: string): string {
  return raw
    .split("\n")
    .filter((line) => !/^\s*(Docs:|Version:)/.test(line))
    .join("\n")
    .trim();
}

export function describeError(error: unknown): DescribedError {
  if (!error) return { headline: "Something went wrong." };

  if (error instanceof TradeError) {
    // The code reads the word in the message (useSusdsPool, outcomeTrade/send); the reader gets a plain one
    const headline = /reverted on chain/.test(error.message) ? "The network refused the transaction." : error.message;
    return { headline, recovery: error.recovery, hash: error.hash };
  }

  if (error instanceof WalletStopError) {
    return { headline: error.message, recovery: error.note };
  }

  if (typeof error === "string") {
    return { headline: error };
  }

  const e = error as ErrorLike;
  const text = collectText(error);
  const raw = tidyRaw(text) || undefined;

  for (const { test, headline, recovery } of PATTERNS) {
    if (test.test(text)) return { headline, recovery, raw };
  }

  // Fall back to the shortest thing viem gives us, never the full dump.
  const short = e.shortMessage ?? e.reason ?? e.body?.description;
  if (short) return { headline: short, raw };

  const firstLine = text.split("\n")[0]?.trim();
  if (firstLine) {
    return {
      headline: firstLine.length > 160 ? "The transaction could not be completed." : firstLine,
      raw,
    };
  }

  return { headline: "The transaction could not be completed.", raw };
}

export const errorKind = (error: unknown): ErrorKind => {
  if (error instanceof UnconfirmedError) return "unknown";
  return describeError(error).headline === REJECTED ? "stopped" : "failed";
};

/** Single-line form, for toasts and other tight spaces. */
export function getErrorHeadline(error: unknown): string {
  return describeError(error).headline;
}
