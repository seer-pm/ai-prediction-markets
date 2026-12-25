import { formatUnits, parseUnits } from "viem";

/** A refusal or a stop, in words for the person. Everything else that is thrown is a surprise. */
export class Stop extends Error {}
/** Not a problem: there is simply nothing to do. Shown as such, and no plan is written. */
export class Nothing extends Stop {}

const secrets = new Set<string>();
/** From here on this text is taken out of everything the script prints. */
export const hide = (secret: string) => {
  if (secret) secrets.add(secret);
};

/**
 * Whether this holds something like a private key, also one with a typing mistake, quotes or spaces
 * around it or in it. Wallet addresses are 40 characters, so they and everything shorter pass.
 */
export const looksLikeKey = (text: string) => /[0-9a-f]{41}/i.test(text.replace(/[\s"'`“”‘’]/g, ""));

/** The two addresses the script itself sends people to; any other address could hold a key. */
const SHOWN = /^https:\/\/(deep\.seer\.pm|optimistic\.etherscan\.io|forum\.zcashcommunity\.com)(\/|$)/;

/** Nothing leaves the script without passing here: no key, and no RPC address, which can hold one. */
export function redact(text: string): string {
  let out = text;
  for (const secret of secrets) out = out.split(secret).join("[hidden]");
  return out.replace(/\b(?:https?|wss?):\/\/[^\s"'`<>)\]]+/gi, (url) =>
    SHOWN.test(url) ? url : "[address hidden]",
  );
}

export const say = (line = "") => process.stdout.write(`${redact(line)}\n`);

/**
 * Names that come from a chain, a file or a web page. They are data: control characters, terminal
 * codes, invisible and direction-changing characters go, and a long one is cut.
 */
export function clean(text: string, max = 160): string {
  const flat = text
    .normalize("NFC")
    // eslint-disable-next-line no-control-regex -- terminal codes are exactly what must go
    .replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, "")
    .replace(/[\p{Cc}\p{Cf}\p{Co}\p{Cs}\u2028\u2029]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

/** An amount for reading, cut (never rounded up) to `places`. */
export function show(amount: bigint, places = 4, decimals = 18): string {
  const negative = amount < 0n;
  const [whole, part = ""] = formatUnits(negative ? -amount : amount, decimals).split(".");
  const cut = part.slice(0, places).replace(/0+$/, "");
  if (whole === "0" && !cut && amount !== 0n) return `${negative ? "-" : ""}<0.${"0".repeat(places - 1)}1`;
  return `${negative ? "-" : ""}${whole.replace(/\B(?=(\d{3})+$)/g, ",")}${cut ? `.${cut}` : ""}`;
}

/**
 * An amount to type or paste into a command, as `readAmount` takes it. Rounded up at the 6th decimal,
 * or a limit could be passed by what was left off.
 */
export function typed(amount: bigint): string {
  const step = 10n ** 12n;
  return formatUnits(((amount + step - 1n) / step) * step, 18);
}

/** For figures that are worked out, not counted: two decimals, and never less than nothing. */
export const about = (amount: number) => (amount < 0.005 ? "less than 0.01" : `about ${amount.toFixed(2)}`);

/** What a plan's trades cost with selling again. `roundTrip` is the plan's own figure, if there is one. */
export const sayRoundTrip = (roundTrip: string | undefined, symbol: string, cost: number, more = "") => {
  if (roundTrip === undefined) return say(
    "Selling again: NOT KNOWN for this plan, because not every price could be read in time. Before the person agrees, tell them plainly: what they would lose by selling again right away is not known, and it can be more than these trades can win. A new plan in a minute may say it.",
  );
  const lost = Number(roundTrip) / 1e18;
  const less = Math.round(lost * 100) < Math.round(cost * 100) ? " That is less than the trading cost alone, because selling again moves the prices back." : "";
  say(`Selling again: making these trades and selling again right away costs ${about(lost)} ${symbol} in all, at today's prices, without the network fees.${less}${more}`);
};
/** A token pays 1 at the most, so such a price looks like a mistake. */
export const ABOVE_ONE = "A price above 1 is only where a pool stands before or after a trade. What a trade pays on average is never past your number, apart from the pool's small fee.";
/** Whether that is more than `win`, by as much as the plan's two decimals show. */
/** A sale that loses more than this part of what its tokens are worth today gets a note. An agent asks again then. */
const FAR_LESS = 0.1;
export const sayFarLess = (part: number) => {
  if (part > FAR_LESS) say("Note:          this sale gives far less than today's value, because it is big for its market.");
};

export const costsMore = (roundTrip: string | undefined, win: number) =>
  roundTrip !== undefined && Math.round(Number(roundTrip) / 1e16) > Math.round(Math.max(win, 0) * 100);

/** For "at most": two decimals, rounded up. */
export const showUp = (amount: bigint) => show(amount + 10n ** 16n - 1n, 2);

/**
 * The wallet whose key signs, by its address: "your own wallet" can also be read as the trade wallet,
 * or as the wallet app that the money came from.
 */
export const wallet = (address: string) => `wallet ${address.slice(0, 6)}…${address.slice(-4)}`;

/** ETH, with enough places to see a fee on a cheap chain. */
export const showEth = (amount: bigint) => `${show(amount, 8)} ETH`;

/** "50" → wei. Only plain decimal numbers: no signs, no exponents, no thousands separators. */
export function readAmount(text: string | undefined, flag: string, decimals = 18): bigint {
  if (!text || !/^\d+(\.\d+)?$/.test(text)) {
    throw new Stop(`${flag} needs a plain number, such as 50 or 12.5.`);
  }
  if ((text.split(".")[1] ?? "").length > decimals) throw new Stop(`${flag} has too many decimals.`);
  return parseUnits(text, decimals);
}

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
