import { randomUUID } from "node:crypto";
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, statSync, unlinkSync, utimesSync, writeSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Address, Hex } from "viem";
import type { Holdings } from "./chain";
import type { StepKind, Tx } from "./plan";
import { Stop } from "./text";

/**
 * What this script sent, per wallet. A transaction is written here, with its number and its hash,
 * BEFORE it goes out, so after a crash there is always a name to look it up by. It never holds a key,
 * nor a signed transaction.
 */
export interface Entry {
  hash: Hex;
  nonce: number;
  plan: string;
  step: number;
  kind: StepKind;
  title: string;
  contest: string;
  /** open: may have been sent, outcome not known yet. replaced: can never happen any more. */
  state: "open" | "done" | "failed" | "replaced";
  /**
   * A "replaced" one that only the node's word speaks for: its number is used, but nobody has seen by
   * what. It counts as if it went through, since a dishonest node could still bring it out.
   */
  unproven?: boolean;
  /**
   * A "replaced" one that the person's own figure of what is used took the place of. It is not counted
   * any more, but never forgotten: its number is used by the node's word alone.
   */
  aside?: boolean;
  /** Kept while it may still go out, to send the very same transaction again. */
  tx?: Tx;
  gas: string;
  maxFeePerGas: string;
  maxPriorityFeePerGas: string;
  /** The trade wallet just before: if this is unchanged after the number was used, it did nothing. */
  before: { money: string; holdings: Record<string, string>; exists: boolean };
  /** For tokens turned back together: how many of each, and what the plan had counted on. */
  joined?: { took: string; atLeast: string; about: string }[];
  /** The collateral it moves: between the two wallets, or at most from the trade wallet into markets. */
  amount?: string;
  /** Collateral that went into the contest; negative when it came out. */
  cost?: string;
  fee?: string;
}

export interface Book {
  format: 1;
  chainId: number;
  owner: Address;
  contests: Record<
    string,
    {
      /** Part of the limit that was used outside this record, as the person said. */
      base: string;
      /** The contest's tokens in the trade wallet after the last thing recorded. */
      holdings: Record<string, string>;
      /**
       * Up to here everything this wallet ever sent is accounted for: how many transactions it had
       * sent, at which block, and what was in the trade wallet then. Missing: never looked at.
       */
      seen?: { nonce: number; block: string; money: string };
      /** What was in the trade wallet when the person said how much is used: it left their own wallet too. */
      idle?: string;
    }
  >;
  entries: Entry[];
}

export const stateDir = () => process.env.DEEP_STATE_DIR || join(homedir(), ".deep-contests");
const nameOf = (chainId: number, owner: Address) => `${chainId}-${owner.toLowerCase()}`;
export const bookPath = (chainId: number, owner: Address) => join(stateDir(), `${nameOf(chainId, owner)}.json`);

export const emptyBook = (chainId: number, owner: Address): Book => ({ format: 1, chainId, owner, contests: {}, entries: [] });

export function loadBook(chainId: number, owner: Address): Book {
  const path = bookPath(chainId, owner);
  if (!existsSync(path)) return emptyBook(chainId, owner);
  try {
    const book = JSON.parse(readFileSync(path, "utf8")) as Book;
    if (book.format !== 1 || book.chainId !== chainId || book.owner.toLowerCase() !== owner.toLowerCase() || !Array.isArray(book.entries)) throw new Error();
    return book;
  } catch {
    // Not the same as having no record: what it knew about the limit would be lost without a word
    throw new Stop(`The record of earlier runs cannot be read: ${path}\nNothing was sent. Put back a copy, or move it away; the script will then ask how much of the limit is used already.`);
  }
}

const pause = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/** All of it: one call can write only a part, such as on a disk that is nearly full. */
function writeAll(file: number, text: string) {
  const bytes = Buffer.from(text);
  for (let at = 0; at < bytes.length; ) {
    const written = writeSync(file, bytes, at);
    if (!(written > 0)) throw Object.assign(new Error("nothing written"), { code: "ENOSPC" });
    at += written;
  }
}

/**
 * Whole or not at all: a full disk or a crash leaves the old record as it was. `mine` stops it when
 * another run has taken over in the meantime, whose newer record this one would overwrite.
 */
export const saveBook = (book: Book, mine: () => void) =>
  replaceFile(bookPath(book.chainId, book.owner), JSON.stringify(book, null, 1), "The record of this run", mine);

export function replaceFile(path: string, text: string, what: string, mine = () => {}) {
  const draft = `${path}.${process.pid}.tmp`;
  try {
    mkdirSync(stateDir(), { recursive: true });
    const file = openSync(draft, "w", 0o600);
    try {
      writeAll(file, text);
      fsyncSync(file);
    } finally {
      closeSync(file);
    }
    for (let attempt = 0; ; attempt++) {
      mine();
      try {
        renameSync(draft, path);
        break;
      } catch (error) {
        // On Windows a virus scanner can hold the file for a moment
        if (attempt >= 20) throw error;
        pause(50);
      }
    }
  } catch (error) {
    try {
      unlinkSync(draft);
    } catch {
      // it was never made
    }
    if (error instanceof Stop) throw error;
    throw new Stop(`${what} could not be saved (${(error as NodeJS.ErrnoException).code ?? "error"}): ${path}`);
  }
}

const alive = (pid: number) => {
  if (!(pid > 0)) return true; // not written yet: its age decides
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
};

/** A lock not refreshed for this long is from a run that is gone, whoever has its process number now. */
const LOCK_DEAD_MS = 60_000;

export interface Lock {
  /** Stops if another run took over, such as after this computer slept for a while. */
  check: () => void;
  release: () => void;
}

/**
 * One run at a time per wallet on this computer. With `optional`, a folder that cannot be written to
 * is no reason to stop: a person must be able to leave a contest with a full disk too.
 */
export function lock(chainId: number, owner: Address, optional = false): Lock {
  const path = join(stateDir(), `${nameOf(chainId, owner)}.lock`);
  const me = `${process.pid} ${randomUUID()}`;
  const take = (file: string) => {
    const handle = openSync(file, "wx");
    try {
      writeAll(handle, me);
    } catch (error) {
      closeSync(handle);
      unlinkSync(file);
      throw error;
    }
    closeSync(handle);
  };
  const busy = () => new Stop(`Another run for this wallet is going on right now. Wait for it to finish. Nothing was sent by this one.\n(If it was cut off just now, try again in a minute.)`);
  const old = (file: string) => Date.now() - statSync(file).mtimeMs > LOCK_DEAD_MS;
  const gone = () => !alive(parseInt(readFileSync(path, "utf8"), 10)) || old(path);
  const none: Lock = { check: () => {}, release: () => {} };
  /** The disk is the problem, and not another run. */
  const unwritable = (error: unknown) => !(error instanceof Stop) && !["EEXIST", "ENOENT"].includes((error as NodeJS.ErrnoException).code ?? "");
  try {
    mkdirSync(stateDir(), { recursive: true });
    take(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST" && optional) return none;
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw new Stop(`Cannot write to ${stateDir()}: ${(error as NodeJS.ErrnoException).code}`);
    // Left behind by a run that was killed? Only one process may decide that, hence the second file.
    const deciding = `${path}.takeover`;
    try {
      if (existsSync(deciding) && old(deciding)) unlinkSync(deciding);
      take(deciding);
    } catch (problem) {
      if (optional && unwritable(problem) && gone()) return none;
      throw busy();
    }
    try {
      if (!gone()) throw busy();
      unlinkSync(path);
      take(path);
    } catch (problem) {
      if (optional && unwritable(problem)) return none;
      throw problem instanceof Stop ? problem : busy();
    } finally {
      unlinkSync(deciding);
    }
  }
  const mine = () => {
    try {
      return readFileSync(path, "utf8") === me;
    } catch {
      return false;
    }
  };
  const refresh = setInterval(() => {
    try {
      if (mine()) utimesSync(path, new Date(), new Date());
    } catch {
      // a moment later again
    }
  }, 5_000);
  refresh.unref();
  return {
    check: () => {
      if (!mine()) throw new Stop("Another run for this wallet took over from this one. Nothing more was sent by this one.");
    },
    release: () => {
      clearInterval(refresh);
      if (mine()) unlinkSync(path);
    },
  };
}

export const holdingsText = (holdings: Holdings) =>
  Object.fromEntries(Object.entries(holdings).filter(([, v]) => v !== 0n).map(([k, v]) => [k, String(v)]));

/** Adds up in order and never goes below zero, so money that came back cannot raise the limit later. */
export const runningTotal = (start: bigint, amounts: bigint[]) =>
  amounts.reduce((sum, amount) => (sum + amount > 0n ? sum + amount : 0n), start);

const counted = (entry: Entry) => entry.state === "done" || (entry.state === "replaced" && entry.unproven);

/** Net collateral this contest has taken so far. A profit does not raise the limit. */
export const usedOf = (book: Book, contest: string): bigint =>
  runningTotal(
    BigInt(book.contests[contest]?.base ?? 0),
    book.entries
      .filter((entry) => entry.contest === contest && entry.kind === "markets" && counted(entry))
      .map((entry) => BigInt((entry.unproven ? entry.amount : entry.cost) ?? 0)),
  );

/**
 * Net collateral that left the person's own wallet for this contest. It is held against the same
 * limit, apart from what the markets took: whatever happens in the trade wallet, this is the money
 * the person can lose.
 */
export const leftWallet = (book: Book, contest: string): bigint =>
  runningTotal(
    BigInt(book.contests[contest]?.base ?? 0) + BigInt(book.contests[contest]?.idle ?? 0),
    book.entries
      .filter((entry) => entry.contest === contest && counted(entry))
      .map((entry) => (entry.kind === "deposit" ? BigInt(entry.amount ?? 0) : entry.kind === "withdraw" && !entry.unproven ? -BigInt(entry.amount ?? 0) : 0n)),
  );

/** A hundredth of a token: anyone can send a speck to a wallet, and that must not stop a run. */
export const SPECK = 10n ** 16n;

export const isSpeck = (amount: bigint) => amount <= SPECK && amount >= -SPECK;

export function sameHoldings(a: Record<string, string | bigint>, b: Record<string, string | bigint>): boolean {
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].every((token) => isSpeck(BigInt(a[token] ?? 0) - BigInt(b[token] ?? 0)));
}

/** Whether the record explains everything the trade wallet holds in this contest. */
export const isExplained = (book: Book, contest: string, holdings: Holdings) =>
  sameHoldings(book.contests[contest]?.holdings ?? {}, holdings);

/** Taken for replaced, though nobody has seen what used its number. */
export const isUnseen = (entry: Entry) => Boolean(entry.unproven || entry.aside);

/**
 * A transaction taken for replaced because a node gave too high a number is open again once the
 * wallet turns out not to have sent that many: it can still go out.
 */
export function reopen(book: Book, contest: string, sent: number) {
  for (const entry of book.entries) {
    if (!isUnseen(entry) || entry.contest !== contest || entry.nonce < sent) continue;
    entry.state = "open";
    delete entry.unproven;
    delete entry.aside;
  }
}

/**
 * Starts the contest's record again from what the person says is used. A transaction that can still
 * go out stays in it: what it does is not part of what the person just told us. One whose number is
 * used, as far as the node says, is only set aside.
 */
export function restate(book: Book, contest: string, used: bigint, at: { holdings: Holdings; money: bigint; sent: number; block: { number: bigint } }) {
  reopen(book, contest, at.sent);
  book.entries = book.entries.filter((entry) => entry.contest !== contest || entry.state === "open" || isUnseen(entry));
  for (const entry of book.entries) {
    if (entry.contest !== contest || entry.nonce >= at.sent) continue;
    entry.state = "replaced";
    entry.aside = true;
    delete entry.unproven;
  }
  book.contests[contest] = { base: String(used), holdings: holdingsText(at.holdings), seen: { nonce: at.sent, block: String(at.block.number), money: String(at.money) }, idle: String(at.money) };
}
