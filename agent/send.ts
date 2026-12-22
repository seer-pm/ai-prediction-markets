import {
  BaseError,
  decodeEventLog,
  isAddress,
  keccak256,
  type Address,
  type Hex,
  type PrivateKeyAccount,
  type TransactionReceipt,
} from "viem";
import {
  ask,
  closedReason,
  erc20,
  feesNow,
  hasCode,
  isPastEnd,
  isReceiptOf,
  latestBlock,
  readHoldings,
  readMarkets,
  tradeWalletOf,
  type Block,
  type Chain,
} from "./chain";
import { isSplitter, moneyOf as paidIn } from "./ballot";
import { CONTESTS, type AgentContest } from "./contests";
import { historyTime, movesOnChain, usedBy } from "./history";
import {
  collateralNeed,
  fitsNumber,
  l1Fee,
  MAX_SLIPPAGE_BPS,
  PLAN_LIFETIME_SECONDS,
  planId,
  transactionOf,
  whatGotWorse,
  type Leg,
  type Plan,
  type Situation,
  type Step,
} from "./plan";
import { emptyBook, holdingsText, isExplained, isSpeck, isUnseen, leftWallet, loadBook, lock, reopen, sameHoldings, saveBook, SPECK, usedOf, type Book, type Entry } from "./record";
import { isContract, readReturnAddress, type ReturnAddress } from "./returnAddress";
import { allLeft, leftIn, SMALL } from "./sendBack";
import { clean, plural, say, show, showEth, Stop, wallet } from "./text";

const moneyOf = (chain: Chain, contest: AgentContest, who: Address, block: Block) =>
  ask("the balance", () =>
    chain.client.readContract({
      address: contest.collateral.address,
      abi: erc20,
      functionName: "balanceOf",
      args: [who],
      blockNumber: block.number,
    }),
  );

/** Everything a decision needs, all read at one block. */
export async function look(chain: Chain, contest: AgentContest, owner: Address): Promise<Situation> {
  const block = await latestBlock(chain);
  const markets = await readMarkets(chain, contest, block);
  const tradeWallet = tradeWalletOf(chain, owner).address;
  const [holdings, money, ownMoney, tradeWalletExists, sent] = await Promise.all([
    readHoldings(chain, tradeWallet, markets.flatMap((market) => market.tokens), block),
    moneyOf(chain, contest, tradeWallet, block),
    moneyOf(chain, contest, owner, block),
    hasCode(chain, tradeWallet, block),
    sentAt(chain, owner, block),
  ]);
  return { chain, contest, block, owner, tradeWallet, tradeWalletExists, holdings, money, ownMoney, markets, sent };
}

const sentAt = (chain: Chain, owner: Address, block: Block) =>
  ask("the wallet's transaction count", () => chain.client.getTransactionCount({ address: owner, blockNumber: block.number }));

const min = (a: bigint, b: bigint) => (a < b ? a : b);
const maxOf = (a: bigint, b: bigint) => (a > b ? a : b);
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const errorText = (error: unknown) =>
  error instanceof BaseError ? `${error.shortMessage} ${error.details ?? ""}` : String((error as Error)?.message ?? error);

/**
 * The receipt, or undefined while there is none. A node that fails to answer gives undefined too, and
 * so does one that answers with another transaction's, or without saying how it ended.
 */
const receiptOf = (chain: Chain, hash: Hex): Promise<TransactionReceipt | undefined> =>
  chain.client.getTransactionReceipt({ hash }).then(
    (receipt) => (isReceiptOf(receipt, hash) ? receipt : undefined),
    () => undefined,
  );

/** Writes down what a mined transaction did, from its own receipt. */
function enter(book: Book, entry: Entry, receipt: TransactionReceipt, contest: AgentContest, tradeWallet: Address) {
  const l1 = (receipt as { l1Fee?: Hex | bigint | null }).l1Fee ?? 0;
  entry.fee = String(receipt.gasUsed * receipt.effectiveGasPrice + BigInt(l1));
  entry.state = receipt.status === "success" ? "done" : "failed";
  delete entry.tx;
  delete entry.unproven;
  delete entry.aside;
  if (entry.state === "done" && entry.kind === "markets") {
    const contestBook = (book.contests[contest.id] ??= { base: "0", holdings: {} });
    const held = Object.fromEntries(Object.entries(contestBook.holdings).map(([k, v]) => [k, BigInt(v)]));
    const wallet = tradeWallet.toLowerCase();
    let cost = 0n;
    for (const log of receipt.logs) {
      let moved: { from: Address; to: Address; value: bigint };
      try {
        moved = decodeEventLog({ abi: erc20, eventName: "Transfer", data: log.data, topics: log.topics }).args;
      } catch {
        continue; // some other event
      }
      const amount =
        (moved.to.toLowerCase() === wallet ? moved.value : 0n) - (moved.from.toLowerCase() === wallet ? moved.value : 0n);
      const token = log.address.toLowerCase();
      if (token === contest.collateral.address.toLowerCase()) cost -= amount;
      else held[token] = (held[token] ?? 0n) + amount;
    }
    entry.cost = String(cost);
    contestBook.holdings = holdingsText(held);
  }
  // Another transaction with the same number can never happen now
  for (const other of book.entries) {
    if (other !== entry && other.nonce === entry.nonce && (other.state === "open" || isUnseen(other))) {
      other.state = "replaced";
      delete other.unproven;
      delete other.aside;
      delete other.tx;
    }
  }
}

const RECEIPT_WAIT_MS = 90_000;

/**
 * Finds out what became of the transactions an earlier run left open. One whose number is not used
 * yet stays open: it can still happen, until another one takes its number.
 */
export async function settle(chain: Chain, book: Book, contest: AgentContest, owner: Address, save: () => void) {
  const tradeWallet = tradeWalletOf(chain, owner).address;
  const open = () => book.entries.filter((entry) => entry.state === "open" && entry.contest === contest.id);
  // What went through in another contest is over: nothing is left to finish there
  for (const entry of book.entries.filter((e) => e.state === "open" && e.contest !== contest.id)) {
    const its = CONTESTS.find((one) => one.id === entry.contest);
    const receipt = its && (await receiptOf(chain, entry.hash));
    if (!receipt) continue;
    enter(book, entry, receipt, its, tradeWallet);
    save();
  }
  const elsewhere = book.entries.find((entry) => entry.state === "open" && entry.contest !== contest.id);
  if (elsewhere) {
    const goesOut = ["withdraw", "return", "return-eth"].includes(elsewhere.kind);
    throw new Stop(
      goesOut
        ? "Sending money back (send-back, or withdraw) was interrupted and is not finished. Finish that first: make a new plan with the same command and run it. Nothing was sent."
        : "A run in another contest was interrupted and is not finished. Finish that one first. Nothing was sent.",
    );
  }
  // One that nobody saw go through may have done so after all
  for (const entry of book.entries.filter((e) => isUnseen(e) && e.contest === contest.id)) {
    const receipt = await receiptOf(chain, entry.hash);
    if (receipt) enter(book, entry, receipt, contest, tradeWallet);
  }
  if (book.entries.some((e) => isUnseen(e) && e.contest === contest.id)) {
    reopen(book, contest.id, await sentAt(chain, owner, await latestBlock(chain)));
    save();
  }
  const until = Date.now() + RECEIPT_WAIT_MS;
  for (let told = false; open().length; ) {
    for (const entry of open()) {
      const receipt = await receiptOf(chain, entry.hash);
      if (receipt) {
        enter(book, entry, receipt, contest, tradeWallet);
        save();
      }
    }
    const block = await latestBlock(chain);
    const count = await sentAt(chain, owner, block);
    const gone = open().filter((entry) => entry.nonce < count);
    if (!gone.length) return;
    if (Date.now() < until) {
      if (!told) say("An earlier transaction went through or was replaced; looking for its receipt (up to 90 seconds)...");
      told = true;
      await wait(3_000);
      continue;
    }
    // No receipt, but its number is used. If the trade wallet is as it was before, or holds exactly
    // what everything else in the record makes it, it did nothing.
    const now = await look(chain, contest, owner);
    // Another node behind the same address can still be before it
    if (now.block.number < block.number) throw new Stop("The node answers from different moments, so it can't be said what became of an earlier transaction. Nothing new was sent. Try again in a minute.");
    const expected = moneyByRecord(book, contest.id);
    const explained = expected !== undefined && isSpeck(now.money - expected) && isExplained(book, contest.id, now.holdings);
    for (const entry of gone) {
      const { before } = entry;
      const unchanged =
        now.tradeWalletExists === before.exists &&
        (explained || (isSpeck(now.money - BigInt(before.money)) && sameHoldings(before.holdings, now.holdings)));
      if (!unchanged) {
        throw new Stop(
          `An earlier transaction can't be accounted for: the node has no receipt for it, but the trade wallet changed.\n  ${entry.title}\n  ${chain.info.explorer}/tx/${entry.hash}\nNothing new was sent. Try again in a few minutes. If it stays like this, look the transaction up, work out with the person how much of the limit is used, and make a new plan with --already-spent <amount>.`,
        );
      }
      entry.state = "replaced";
      entry.unproven = true;
    }
    save();
  }
}

/**
 * Whether the record knows everything this wallet did in the contest. The holdings alone don't tell:
 * whoever bought and sold everything again, on the website or another computer, holds what they held
 * before and is down money. So it also goes by the number of transactions the wallet ever sent, and
 * by the money in the trade wallet, since the website trades with a key of its own. Where one of them
 * is not what the record makes it, the chain's history tells.
 */
export async function accountedFor(book: Book, at: Situation): Promise<{ ok: true } | { ok: false; used?: bigint; unread?: boolean }> {
  const { chain, contest } = at;
  const wallets = { tradeWallet: at.tradeWallet, owner: at.owner };
  const record = book.contests[contest.id];
  const seen = { nonce: at.sent, block: String(at.block.number), money: String(at.money) };
  const all = async (): Promise<{ ok: false; used?: bigint; unread?: boolean }> => {
    const moves = await movesOnChain(chain, contest, at.markets, wallets, BigInt(contest.fromBlock), at.block);
    return moves ? { ok: false, used: usedBy(moves) } : { ok: false, unread: true };
  };
  const history = (from = BigInt(contest.fromBlock)) =>
    say(`This wallet did things this script has no record of. Reading the chain's history, ${historyTime(chain, at.block.number - from)}...`);
  if (!isExplained(book, contest.id, at.holdings)) {
    history();
    return all();
  }
  if (!record?.seen) {
    if (at.tradeWalletExists) {
      history();
      const found = await all();
      if (found.unread || found.used) return found;
    }
    book.contests[contest.id] = { base: record?.base ?? "0", holdings: record?.holdings ?? holdingsText(at.holdings), seen };
    return { ok: true };
  }
  const last = record.seen;
  // A node that is behind where we were has nothing new to tell, and what was counted must not be counted again
  if (at.block.number < BigInt(last.block)) return { ok: true };
  const known = new Set(book.entries.filter((e) => e.state === "done" || e.state === "failed").map((e) => e.nonce));
  const missed = Array.from({ length: Math.max(0, at.sent - last.nonce) }, (_, i) => last.nonce + i).some((n) => !known.has(n));
  if (missed || at.money !== moneyByRecord(book, contest.id)) {
    history(BigInt(last.block));
    const moves = await movesOnChain(chain, contest, at.markets, wallets, BigInt(last.block) + 1n, at.block);
    if (!moves) return { ok: false, unread: true };
    const ours = new Set(book.entries.map((entry) => entry.hash));
    if (moves.trades.some(({ hash }) => !ours.has(hash))) return all();
    const back = moves.returned + book.entries
      .filter((e) => e.state === "done" && moves.hashes.has(e.hash))
      .reduce((sum, e) => sum + (e.kind === "deposit" ? BigInt(e.amount ?? 0) : e.kind === "withdraw" ? -BigInt(e.amount ?? 0) : 0n), 0n);
    // Money the person took back on the website is back in their own wallet
    if (back > 0n) book.entries.push(takenBack(contest, back));
  }
  record.seen = seen;
  return { ok: true };
}

/** What one that went through did to the money in the trade wallet. */
const intoTradeWallet = (entry: Entry) =>
  entry.kind === "deposit" ? BigInt(entry.amount ?? 0) : entry.kind === "withdraw" ? -BigInt(entry.amount ?? 0) : -BigInt(entry.cost ?? 0);

/** What the trade wallet holds in money, if only what the record knows has happened since it was last accounted for. */
function moneyByRecord(book: Book, contest: string): bigint | undefined {
  const last = book.contests[contest]?.seen;
  if (!last) return undefined;
  return book.entries
    .filter((e) => e.state === "done" && e.nonce >= last.nonce) // of every contest: they share the trade wallet
    .reduce((sum, e) => sum + intoTradeWallet(e), BigInt(last.money));
}

/** A trade nobody saw go through, though its number is used. It counts in full until the person has said what is used. */
export const hasUnprovenTrade = (book: Book, contest: AgentContest) =>
  book.entries.some((entry) => entry.unproven && entry.kind === "markets" && entry.contest === contest.id);

const takenBack = (contest: AgentContest, amount: bigint): Entry => ({
  hash: "0x",
  nonce: -1,
  plan: "",
  step: 0,
  kind: "withdraw",
  title: "Moved back to the wallet that controls it, outside this script",
  contest: contest.id,
  state: "done",
  amount: String(amount),
  gas: "0",
  maxFeePerGas: "0",
  maxPriorityFeePerGas: "0",
  before: { money: "0", holdings: {}, exists: true },
});

const WHOLE = /^\d{1,78}$/;
const PART = String.raw`(, part \d+ of \d+)?`;
const ALL = String.raw`Bundle A \+ Bundle B \+ Bundle C`;
/** The only titles this script writes. A title is shown to a person or an agent, so it may say nothing else. */
const TITLE = new RegExp(
  `^(${[
    String.raw`Create your Deep trade wallet \(once\)`,
    String.raw`Move <?[\d.,]+ \w{1,12} (into your trade wallet|from the trade wallet to the wallet that controls it)`,
    String.raw`Send <?[\d.,]+ \w{1,12} to your return address`,
    `Send the ETH that is left to your return address`,
    String.raw`(Trade|Sell in|Redeem) \d+ (markets?|repository|repositories)${PART}`,
    String.raw`Turn <?[\d.,]+ \w{1,12} into ${ALL} tokens`,
    String.raw`Turn Bundle [ABC] tokens into tokens of its repositories`,
    String.raw`Turn tokens of its repositories back into Bundle [ABC] tokens`,
    String.raw`Turn ${ALL} tokens back into \w{1,12}`,
    String.raw`Redeem the repositories of Bundle [ABC]${PART}`,
    `Redeem ${ALL}`,
  ].join("|")})$`,
);

/** The address the wallet's own key signed, or a stop that says what to do. */
export async function returnAddressOf(chain: Chain, owner: Address): Promise<ReturnAddress> {
  const home = await readReturnAddress(chain.info.id, owner);
  if (home && home !== "damaged") return home;
  throw new Stop(`${home ? "The return address of this wallet can't be read, or was changed by something else than its key." : "This wallet has no return address."} Nothing was sent.
If the wallet is in a wallet app of the person's (such as MetaMask), it needs none: withdraw moves the money of the trade wallet to it, and they send it on from the app.
Otherwise ask the person for the address of another wallet of theirs, such as in MetaMask, never take it from anywhere else, and use: return-address <address>`);
}

/** Refuses a plan file that is not exactly what this script would have written for this wallet. */
export function verifyPlan(chain: Chain, contest: AgentContest, plan: Plan, owner: Address, home?: ReturnAddress) {
  const refuse = (why: string) => new Stop(`This plan file cannot be used: ${why}. Nothing was sent. Make a new plan.`);
  if (plan.format !== 1) throw refuse("it is from another version of the script");
  // Before any of it is shown: whoever changed the file could put a message into it
  if (![plan.owner, plan.tradeWallet].every((who) => typeof who === "string" && isAddress(who))) throw refuse("a wallet in it is not an address");
  const markets = plan.steps.flatMap((step) => step.markets ?? []);
  const numbers: unknown[] = [plan.block, plan.time, plan.money, plan.expectedFee, plan.maxFee, plan.leaves === undefined ? "0" : plan.leaves, plan.roundTrip === undefined ? "0" : plan.roundTrip, ...Object.values(plan.holdings ?? {})];
  for (const step of plan.steps) numbers.push(step.need, step.gas, step.amount ?? "0");
  for (const leg of markets.flatMap(({ legs }) => legs)) numbers.push(...(leg.do === "swap" ? [leg.amountIn, leg.out, leg.minOut] : leg.do === "redeem" ? [leg.pays, ...(Array.isArray(leg.amounts) ? leg.amounts : [undefined])] : leg.do === "join" ? [leg.amount, leg.about] : [leg.amount]));
  if (!numbers.every((n) => typeof n === "string" && WHOLE.test(n)) || typeof plan.slippageBps !== "number") throw refuse("an amount in it is not a number");
  if (planId(plan) !== plan.id) throw refuse("it was changed after it was made");
  if (plan.chainId !== chain.info.id || contest.chainId !== chain.info.id) throw refuse("it is for another chain");
  if (plan.owner.toLowerCase() !== owner.toLowerCase()) throw refuse(`it was made for the wallet ${plan.owner}, and the key is for ${owner}`);
  if (plan.tradeWallet.toLowerCase() !== tradeWalletOf(chain, owner).address) throw refuse("its trade wallet is not this wallet's");
  if (!(plan.slippageBps >= 0 && plan.slippageBps <= MAX_SLIPPAGE_BPS)) throw refuse("it allows too much slippage");
  const allowed: Record<Plan["kind"], Step["kind"][]> = {
    trade: ["create", "deposit", "markets"],
    sell: ["markets"],
    redeem: ["markets"],
    withdraw: ["withdraw"],
    return: ["withdraw", "return", "return-eth"],
  };
  for (const step of plan.steps) {
    if (typeof step.title !== "string" || !TITLE.test(step.title)) throw refuse("a step in it has a title this script does not write");
    if (!allowed[plan.kind]?.includes(step.kind)) throw refuse("it has a step that does not belong in it");
    // Only what the wallet's own key signed says where money goes back to
    const goesBack = step.kind === "return" || step.kind === "return-eth";
    if (goesBack ? !home || step.to !== home.to : step.to !== undefined) throw refuse("it sends to an address that is not this wallet's return address");
    // The person's numbers first: the price limits in the transaction are worked out from them
    for (const { market, probability, legs } of step.markets ?? []) {
      const splits = isSplitter(contest, market);
      const part: Leg["do"] | undefined = splits ? ({ trade: "mint", sell: "join", redeem: "redeem", withdraw: undefined, return: undefined } as const)[plan.kind] : undefined;
      if (legs.some((leg) => (splits ? leg.do !== part : leg.do === "join"))) throw refuse("it does something with a bundle that does not belong in it");
      const sides = contest.shape === "nested-up-down" ? ["UP", "DOWN"] : ["YES", "NO"];
      if (legs.some((leg) => leg.do === "swap" && !sides.includes(leg.side))) throw refuse("it trades an outcome this contest does not have");
      if (plan.kind !== "trade" || splits ? probability !== undefined : typeof probability !== "number" || !(probability >= 0 && probability <= 1)) {
        throw refuse(plan.kind === "trade" && !splits ? "it trades in a market without a number of yours" : "it has a number where none belongs");
      }
    }
    if (JSON.stringify(transactionOf(chain, contest, owner, step)) !== JSON.stringify(step.tx)) throw refuse("a transaction does not match what the plan says");
    const need = collateralNeed(contest, step.markets ?? []);
    if (String(need) !== step.need) throw refuse("its amounts do not add up");
    for (const { legs, probability } of plan.kind === "trade" ? (step.markets ?? []).filter(({ market }) => !isSplitter(contest, market)) : []) {
      if (legs.some((leg) => leg.do === "swap" && leg.fee !== contest.poolFee)) throw refuse("it trades in a pool that is not the contest's own");
      if (!fitsNumber(legs, probability!)) throw refuse("it trades at a worse price than your number");
    }
    for (const leg of (step.markets ?? []).flatMap(({ legs }) => legs)) {
      if (plan.kind !== "trade" && (leg.do === "mint" || (leg.do === "swap" && leg.action === "buy"))) throw refuse("it buys, and it should not");
      if (leg.do === "swap" && BigInt(leg.minOut) < (BigInt(leg.out) * BigInt(10_000 - plan.slippageBps)) / 10_000n) throw refuse("a trade may lose more than the slippage it names");
    }
  }
}

/** What a plan did and did not do, from the record. */
export function account(plan: Plan, book: Book, chain: Chain, symbol: string) {
  say("\nWhat happened:");
  plan.steps.forEach((step, index) => {
    const entries = book.entries.filter((e) => e.plan === plan.id && e.step === index && e.state !== "replaced");
    const entry = entries.find((e) => e.state === "done") ?? entries.find((e) => e.state === "open") ?? entries.at(-1);
    const word = entry ? { done: "DONE    ", open: "UNKNOWN ", failed: "FAILED  ", replaced: "" }[entry.state] : "NOT DONE";
    const cost = BigInt(entry?.cost ?? 0);
    const moved = entry?.state === "done" && cost ? ` (${show(cost < 0n ? -cost : cost)} ${symbol} ${cost < 0n ? "came back" : "went in"})` : entry?.state === "done" && entry.kind === "return-eth" ? ` (${showEth(BigInt(entry.amount ?? 0))})` : "";
    say(`  ${word} ${index + 1}. ${step.title}${moved}${entry ? `  ${chain.info.explorer}/tx/${entry.hash}` : ""}`);
    for (const { took, atLeast, about } of (entry?.state === "done" && entry.joined) || []) {
      say(`           It turned ${show(BigInt(took))} of each token back; the plan expected about ${show(BigInt(about))} and at least ${show(BigInt(atLeast))}.`);
    }
    if (entry?.state === "failed") say("           The chain refused it, so nothing in this step happened. Only its network fee was paid.");
    if (entry?.state === "open") say("           Prepared and perhaps sent, but not confirmed: it can still go through. Run the same command again to finish it; it is never done twice.");
  });
}

export async function run({
  chain,
  contest,
  plan,
  signer,
  limit,
  contests = [contest],
}: {
  chain: Chain;
  contest: AgentContest;
  plan: Plan;
  signer: PrivateKeyAccount;
  limit?: bigint;
  /** Every contest this wallet can hold something in: ETH only goes back when nothing is left in any. */
  contests?: AgentContest[];
}) {
  const owner = signer.address;
  const { symbol } = contest.collateral;
  const home = plan.kind === "return" ? await returnAddressOf(chain, owner) : undefined;
  verifyPlan(chain, contest, plan, owner, home);
  // Only putting money in depends on the record. Whatever happened to it, a person can always get out.
  const leaving = plan.kind !== "trade";
  const held = lock(chain.info.id, owner, leaving);
  let kept = true;
  const keep = (book: Book) => {
    if (!kept) return;
    try {
      saveBook(book, held.check);
    } catch (error) {
      held.check();
      if (!leaving) throw error;
      kept = false;
      say(`${(error as Error).message}\nThis is not a trade, so it goes on without it. The next trade asks how much of the limit is used.`);
    }
  };
  try {
    let book: Book;
    try {
      book = loadBook(chain.info.id, owner);
    } catch (error) {
      if (!leaving) throw error;
      kept = false; // and the file is left as it is
      book = emptyBook(chain.info.id, owner);
      say("The record of earlier runs cannot be read. This is not a trade, so it goes on without it.");
    }
    try {
      await execute(book);
    } finally {
      account(plan, book, chain, symbol);
      if (home) say(`\nReturn address: ${home.to}\nWhat it received: ${chain.info.explorer}/address/${home.to}#tokentxns`);
      else if (plan.kind === "trade" || (kept && plan.kind !== "withdraw")) {
        say(`\nNet ${symbol} in this contest now: ${show(usedOf(book, contest.id))}${limit === undefined ? "" : ` of your limit of ${show(limit)}`}.`);
      }
      if (plan.kind === "trade") say(`Net ${symbol} moved out of ${wallet(owner)} for it: ${show(leftWallet(book, contest.id))}.`);
      say(`Network fees paid for this plan: ${showEth(feesOf(book))}.`);
      const idle = await latestBlock(chain).then((block) => moneyOf(chain, contest, plan.tradeWallet, block)).catch(() => 0n);
      if (idle > 0n) say(`Not in use in the trade wallet: ${show(idle)} ${symbol}. A later plan uses it first; withdraw moves it to ${wallet(owner)}, and send-back to that wallet's return address, if it has one.`);
    }
  } finally {
    held.release();
  }

  function feesOf(book: Book) {
    return book.entries.filter((e) => e.plan === plan.id).reduce((sum, e) => sum + BigInt(e.fee ?? 0), 0n);
  }

  function checkAge(block: Block) {
    const age = Number(block.timestamp) - Number(plan.time);
    if (age > PLAN_LIFETIME_SECONDS || age < -60) {
      throw new Stop(`This plan is ${Math.round(age / 60)} minutes old, and its prices are only good for ${PLAN_LIFETIME_SECONDS / 60}. Nothing more was sent. Make a new plan.`);
    }
    if (plan.kind === "trade" && isPastEnd(contest, block.timestamp)) {
      throw new Stop(`${contest.title} takes no new trades: it closed on ${contest.closes}. Nothing more was sent.`);
    }
  }

  /** `need`: what the trades can still take. `deposit`: what is still to leave the person's own wallet. */
  function checkLimit(book: Book, need: bigint, deposit: bigint) {
    if (leaving) return;
    if (limit === undefined) throw new Stop("A run that trades needs --limit.");
    const used = usedOf(book, contest.id);
    if (used + need > limit) {
      throw new Stop(`This would go over the limit: ${show(used)} ${symbol} is in this contest already, the plan can take ${show(need)} more, and the limit is ${show(limit)}. Nothing more was sent.`);
    }
    const out = leftWallet(book, contest.id);
    if (deposit > 0n && out + deposit > limit) {
      throw new Stop(`This would go over the limit: ${show(out)} ${symbol} has left ${wallet(owner)} for this contest already, the plan moves ${show(deposit)} more, and the limit is ${show(limit)}. Nothing more was sent. Make a new plan; it will say what to do.`);
    }
  }

  /** Between the two wallets only what the plan counted on: more there means an earlier deposit arrived after all. */
  function checkMoney(money: bigint, so: string) {
    if (money > BigInt(plan.money) + SPECK) {
      throw new Stop(`The trade wallet holds ${show(money)} ${symbol} now, more than when the plan was made (${show(BigInt(plan.money))}), so moving more there could pass your limit. ${so} Make a new plan: it uses what is there first.`);
    }
  }

  /**
   * Nothing new goes out next to one that is signed already and may still go out too. Only one with
   * the very number that comes next is no danger: of those two, one can happen.
   */
  function checkLate(book: Book, sent: number, so: string, others: (entry: Entry) => boolean = () => true) {
    // By the number that counts now: the one it was set aside by may have been wrong
    reopen(book, contest.id, sent);
    const open = book.entries.filter((e) => e.state === "open" && others(e));
    if (open.some((e) => e.nonce < sent)) {
      throw new Stop(`The node gives different transaction numbers for this wallet from one moment to the next, so it can't be said what became of an earlier transaction of this script. ${so} Try again in a minute, or with another node.`);
    }
    const late = open.find((e) => e.nonce > sent);
    if (late) {
      throw new Stop(`An earlier transaction of this script can still go out later, and is not counted yet: "${late.title}", number ${late.nonce} of this wallet, which is now at ${sent}. A node gave a wrong number then. ${so} Selling and withdrawing still work. New trades wait until this wallet has sent ${plural(late.nonce - sent, "more transaction")}: any ordinary one counts, such as a sale or a withdrawal, and waiting alone does nothing. If that is too many, withdraw and go on with a new wallet.`);
    }
  }

  async function execute(book: Book) {
    if (leaving) await settleQuickly(book);
    else await settle(chain, book, contest, owner, () => keep(book));
    const done = new Set(book.entries.filter((e) => e.plan === plan.id && e.state === "done").map((e) => e.step));
    if (done.size === plan.steps.length) {
      say("This plan was already carried out. Nothing was sent.");
      return;
    }
    const so = done.size ? "Nothing more was sent." : "Nothing was sent.";
    const at = await look(chain, contest, owner);
    checkAge(at.block);
    const closed = !leaving && closedReason(contest, at.markets, at.block.timestamp);
    if (closed) throw new Stop(`${contest.title} takes no new trades: ${closed}. ${so}`);
    if (!leaving) {
      if (!(await accountedFor(book, at)).ok) {
        throw new Stop(`This wallet traded in this contest in a way the script's record does not know: on the website, on another computer, or before the record was lost. ${so} Make a new plan; it will say what to do.`);
      }
      keep(book);
      if (hasUnprovenTrade(book, contest)) {
        throw new Stop(`An earlier trade of this script was cut off, and this wallet used its transaction number for something else, as far as the node can tell. ${so} Make a new plan; it will say what to do.`);
      }
      checkLate(book, at.sent, so, (e) => e.plan !== plan.id);
    }
    const left = plan.steps.map((step, index) => ({ step, index })).filter(({ index }) => !done.has(index));
    const marketsLeft = left.flatMap(({ step }) => step.markets ?? []);
    for (const market of marketsLeft) {
      const real = at.markets.find((m) => m.id === market.market);
      if (!real || real.project !== market.project || real.tokens.join() !== market.tokens.join()) {
        throw new Stop(`The plan names a market or token that is not in this contest: ${clean(market.project)}. ${so}`);
      }
    }
    // What a step that is done changed can't be as it was. A joining takes what is there, so it has a
    // check of its own when it is sent
    const changed = new Set(plan.steps.filter((_, i) => done.has(i)).flatMap((step) => step.markets ?? []).flatMap((m) => [...m.tokens, paidIn(contest, m.market).toLowerCase()]));
    const fixed = marketsLeft.filter((m) => !m.legs.some((leg) => leg.do === "join")).flatMap((m) => m.tokens).filter((token) => !changed.has(token));
    const inThese = (holdings: Record<string, string | bigint>) => Object.fromEntries(fixed.map((token) => [token, holdings[token] ?? 0n]));
    if (!sameHoldings(inThese(plan.holdings), inThese(at.holdings))) throw new Stop(`What you hold changed since this plan was made. ${so} Make a new plan.`);

    // The whole rest of the plan against the limit and the balances, before anything goes out
    const toCome = left.reduce((sum, { step }) => sum + BigInt(step.need), 0n);
    const deposit = left.reduce((sum, { step }) => sum + (step.kind === "deposit" ? BigInt(step.amount!) : 0n), 0n);
    checkLimit(book, toCome, deposit);
    // One that is signed already is sent as it is, or finds its number used
    const signed = (index: number) => book.entries.some((e) => e.plan === plan.id && e.step === index && e.state === "open");
    if (left.some(({ step, index }) => step.kind === "deposit" && !signed(index))) checkMoney(at.money, so);
    if (deposit > at.ownMoney) {
      throw new Stop(`Your wallet holds ${show(at.ownMoney)} ${symbol}, and this plan needs ${show(deposit)}. ${so} Send ${symbol} on ${chain.info.name} to ${owner}, or plan with a lower limit.`);
    }
    const amountOf = (kind: Step["kind"]) => BigInt(left.find(({ step }) => step.kind === kind)?.step.amount ?? 0);
    const fromWallet = amountOf("withdraw") || toCome;
    if (at.ownMoney + amountOf("withdraw") < amountOf("return")) throw new Stop(`Your wallet has less ${symbol} than when the plan was made. ${so} Make a new plan.`);
    if (at.money + deposit < fromWallet) throw new Stop(`The trade wallet has less ${symbol} than when the plan was made. ${so} Make a new plan.`);
    const [eth, { price: gasPrice }] = await Promise.all([
      ask("the ETH balance", () => chain.client.getBalance({ address: owner, blockNumber: at.block.number })),
      feesNow(chain),
    ]);
    const fees = left.reduce((sum, { step }) => sum + BigInt(step.gas), 0n) * gasPrice;
    if (eth < fees || eth === 0n) {
      throw new Stop(`Your wallet holds ${showEth(eth)}, and the network fees need about ${showEth(fees)}. ${so} Send a little ETH on ${chain.info.name} to ${owner}.`);
    }
    const worse = await whatGotWorse(at, marketsLeft);
    if (worse.length) {
      const list = worse.slice(0, 10).map((line) => clean(line, 240)).join("\n  - ");
      throw new Stop(`Prices moved since the plan was made, beyond the ${plan.slippageBps / 100}% it allows, in ${plural(worse.length, "market")}:\n  - ${list}${worse.length > 10 ? `\n  - and ${worse.length - 10} more` : ""}\n${so} Make a new plan.`);
    }

    const tokens = at.markets.flatMap((market) => market.tokens);
    for (const { step, index } of left) await send(book, step, index, tokens);
  }

  async function send(book: Book, step: Step, index: number, tokens: Address[]) {
    const tag = `${index + 1}/${plan.steps.length} ${step.title}`;
    if (step.to) await checkHome(step);
    let entry = book.entries.find((e) => e.plan === plan.id && e.step === index && e.state === "open");
    // Signed with a number this wallet has not reached, it would wait for ever. A person who is leaving gets one that fits
    if (entry && leaving && entry.nonce > (await numberFor(book)).nonce) {
      say(`${tag}: an earlier copy of this has a transaction number that is not next, so a new one goes out. If the old one still goes through later, it does the same again or fails.`);
      entry = undefined;
    }
    if (entry) {
      say(`${tag}: sending the same transaction again (it counts once)...`);
    } else {
      entry = await prepare(book, step, index, tag, tokens);
      // On disk before it is on the network. If this fails, nothing goes out.
      book.entries.push(entry);
      try {
        keep(book);
      } catch (error) {
        book.entries.pop();
        throw error;
      }
      say(`${tag}: sending...`);
    }
    held.check();
    const raw = await signer.signTransaction(unsigned(entry));
    if (keccak256(raw) !== entry.hash) throw new Stop("The transaction in the record is not the one this key signs. It was not sent.");
    await broadcast(book, entry, raw);
    if ((entry.state as Entry["state"]) === "failed") {
      throw new Stop(`"${step.title}" was refused by the chain, most likely because prices moved at that moment. Nothing in this step happened. Make a new plan for the rest.`);
    }
    say(`${tag}: done. ${chain.info.explorer}/tx/${entry.hash}`);
  }

  /**
   * The step as it is sent. A joining takes as much as there is of every token: how much the sales
   * before it brought is only known now. Never less than the plan counted on, and everything else in
   * it is as in the plan: the person's own trade wallet and the contest's own markets.
   */
  function asSent(step: Step, holdings: Record<string, bigint>): { tx: Step["tx"]; joined?: Entry["joined"] } {
    const joined: NonNullable<Entry["joined"]> = [];
    const markets = step.markets?.map((market) => ({
      ...market,
      legs: market.legs.map((leg) => {
        if (leg.do !== "join") return leg;
        const took = market.tokens.map((token) => holdings[token] ?? 0n).reduce(min);
        if (took < BigInt(leg.amount)) {
          throw new Stop(`"${step.title}" was not sent: ${show(took)} of each token can turn back now, and the plan counted on at least ${show(BigInt(leg.amount))}. Something else used some of them. Make a new plan for the rest.`);
        }
        joined.push({ took: String(took), atLeast: leg.amount, about: leg.about });
        return { ...leg, amount: String(took) };
      }),
    }));
    return joined.length ? { tx: transactionOf(chain, contest, owner, { ...step, markets }), joined } : { tx: step.tx };
  }

  /** Again before each step that sends money away: the address the key signed, and what is there. */
  async function checkHome(step: Step) {
    const now = await returnAddressOf(chain, owner);
    if (step.to !== now.to) throw new Stop(`The return address was changed while this was running. "${step.title}" was not sent. Make a new plan.`);
    if (!now.contract && (await isContract(chain, now.to))) {
      throw new Stop(`There is a contract at the return address ${now.to} now, and there was none when it was set. "${step.title}" was not sent. Ask the person about it, and set the address again.`);
    }
  }

  /** ETH is the last to go: whatever is still in a contest, or came in meanwhile, needs some to get out. */
  async function checkNothingLeft(step: Step) {
    const all = await Promise.all(contests.map((one) => look(chain, one, owner)));
    const [{ money, ownMoney }] = all;
    // The person can have chosen to leave something behind, but only as much as the plan named. A
    // stranger's crumbs don't count, as when nothing was to be left
    const { leaves } = plan;
    const left = leaves === undefined ? all.some((one) => leftIn(one).open) : allLeft(all) >= BigInt(leaves) + SMALL;
    const more = left ? `There is ${leaves === undefined ? "something" : "more"} to sell or redeem in the trade wallet now${leaves === undefined ? "" : " than the plan said"}` : !isSpeck(money + ownMoney) ? `${show(money + ownMoney)} ${symbol} came in meanwhile` : "";
    if (more) throw new Stop(`${more}, and getting it out costs a network fee. So the ETH stays for now: "${step.title}" was not sent. Make a new plan.`);
  }

  async function prepare(book: Book, step: Step, index: number, tag: string, tokens: Address[]): Promise<Entry> {
    const joins = step.markets?.some(({ legs }) => legs.some((leg) => leg.do === "join"));
    const trial = joins ? { ...step, tx: asSent(step, await readHoldings(chain, plan.tradeWallet, step.markets!.flatMap((m) => m.tokens), await latestBlock(chain))).tx } : step;
    const gas = await estimate(trial, tag);
    const gasLimit = min((gas * 125n) / 100n, chain.info.maxTxGas);
    const { block, nonce } = await numberFor(book);
    checkAge(block);
    const toCome = plan.steps.filter((_, i) => i >= index).reduce((sum, { need }) => sum + BigInt(need), 0n);
    checkLimit(book, toCome, step.kind === "deposit" ? BigInt(step.amount!) : 0n);
    const [pending, money, holdings, exists, markets] = await Promise.all([
      ask("the wallet's transaction count", () => chain.client.getTransactionCount({ address: owner, blockTag: "pending" })),
      moneyOf(chain, contest, plan.tradeWallet, block),
      readHoldings(chain, plan.tradeWallet, tokens, block),
      hasCode(chain, plan.tradeWallet, block),
      leaving ? [] : readMarkets(chain, contest, block),
    ]);
    // All of this was read at the block the number comes from. Any other transaction of this wallet
    // after that block uses the number up, so ours can only happen if all of it is still true.
    if (!leaving) {
      const so = `"${step.title}" was not sent.`;
      // Again with the number that is used: the one from the start of the run may have been wrong
      checkLate(book, nonce, so);
      const closed = closedReason(contest, markets, block.timestamp);
      if (closed) throw new Stop(`${contest.title} takes no new trades: ${closed}. ${so}`);
      if (step.kind === "deposit") checkMoney(money, so);
      if (!isExplained(book, contest.id, holdings)) throw new Stop(`The trade wallet's tokens changed while this was running: something else trades with it. ${so} Make a new plan; it will say what to do.`);
    }
    const rivals = book.entries.filter((e) => e.state === "open" && e.nonce === nonce);
    if (pending > nonce && !rivals.length) {
      throw new Stop("Another transaction from this wallet is on its way, sent by something else. Wait for it, then run again.");
    }
    const { tx: planned, joined } = asSent(step, holdings);
    const after = plan.steps.filter((_, i) => i > index).reduce((sum, { gas }) => sum + BigInt(gas), 0n);
    const fees = await feesFor(book, { gas, gasLimit, after }, step, rivals);
    let tx = planned;
    if (step.kind === "return-eth") {
      await checkNothingLeft(step);
      // What is really there now, less the most this can cost, and never more than the plan said
      const spare = fees.balance - gasLimit * fees.max - (fees.data * 5n) / 4n;
      if (spare <= 0n) throw new Stop(`${showEth(fees.balance)} is left, too little to send. It stays in the wallet.`);
      tx = { ...planned, value: String(min(spare, BigInt(step.amount!))) };
    }
    const bare = { gas: String(gasLimit), maxFeePerGas: String(fees.max), maxPriorityFeePerGas: String(fees.tip), nonce, tx };
    return {
      hash: keccak256(await signer.signTransaction(unsigned(bare))),
      plan: plan.id,
      step: index,
      kind: step.kind,
      title: step.title,
      contest: contest.id,
      state: "open",
      amount: step.kind === "return-eth" ? tx.value : step.amount ?? step.need,
      before: { money: String(money), holdings: holdingsText(holdings), exists },
      joined,
      ...bare,
    };
  }

  /** The wallet's next transaction number, and the block it was read at. */
  async function numberFor(book: Book) {
    // Numbers of this wallet that are used for certain: a node behind the others can still give one of those
    const known = new Set(book.entries.filter((e) => e.state === "done" || e.state === "failed").map((e) => e.nonce));
    const last = Math.max(-1, ...known);
    for (let attempt = 0; ; attempt++) {
      const block = await latestBlock(chain);
      const next = await sentAt(chain, owner, block);
      if (next > last) {
        const from = book.contests[contest.id]?.seen?.nonce;
        for (let n = from ?? next; !leaving && n < next; n++) {
          if (!known.has(n)) throw new Stop("This wallet sent a transaction that is not from this run while it was going on. Nothing more was sent. Make a new plan; it will say what to do.");
        }
        return { block, nonce: next };
      }
      if (attempt >= 20) {
        if (leaving) return { block, nonce: last + 1 };
        throw new Stop("The node is behind: it does not know the last transaction of this wallet yet. Nothing more was sent. Try again in a minute.");
      }
      await wait(1_500);
    }
  }

  /** One look for what is still open. A person who is leaving does not wait for an answer. */
  async function settleQuickly(book: Book) {
    for (const entry of book.entries.filter((e) => e.state === "open" && e.contest === contest.id)) {
      const receipt = await receiptOf(chain, entry.hash);
      if (receipt) enter(book, entry, receipt, contest, plan.tradeWallet);
    }
    keep(book);
  }

  /** Asks the node to run the step now, which checks every minimum in it, and says what it costs. */
  async function estimate(step: Step, tag: string): Promise<bigint> {
    for (let attempt = 0; ; attempt++) {
      try {
        const gas = await chain.client.estimateGas({ account: owner, to: step.tx.to, data: step.tx.data, value: step.kind === "return-eth" ? 1n : 0n });
        if (gas > chain.info.maxTxGas) throw new Stop(`"${step.title}" needs more gas than ${chain.info.name} allows in one transaction. It was not sent.`);
        return gas;
      } catch (error) {
        if (error instanceof Stop) throw error;
        // Another node behind the same address can be a block or two behind our last transaction
        if (attempt < 4) {
          await wait(1_500);
          continue;
        }
        const worse = step.markets ? await whatGotWorse(await look(chain, contest, owner), step.markets).catch(() => []) : [];
        const why = worse.length
          ? `. Prices moved:\n  - ${worse.slice(0, 5).map((line) => clean(line, 240)).join("\n  - ")}`
          : `: ${clean(errorText(error), 200)}`;
        throw new Stop(`${tag}: not sent, because a trial of it fails${why}\nMake a new plan for the rest.`);
      }
    }
  }

  /** Fees inside the plan's cap: the most this transaction can cost never goes past what is left of it. */
  async function feesFor(book: Book, { gas, gasLimit, after }: Record<"gas" | "gasLimit" | "after", bigint>, step: Step, rivals: Entry[]) {
    const [{ base, tip: usual, price: now }, balance, data] = await Promise.all([
      feesNow(chain),
      ask("the ETH balance", () => chain.client.getBalance({ address: owner })),
      l1Fee(chain, step.tx.data),
    ]);
    const cap = BigInt(plan.maxFee) - feesOf(book) - data;
    const overCap = () =>
      new Stop(`Network fees are too high for this plan: it may pay ${showEth(BigInt(plan.maxFee))} in all, has paid ${showEth(feesOf(book))}, and the rest of it would go past that. "${step.title}" was not sent. Wait for lower fees, or make a new plan for the rest, with a higher --max-fee if you accept it.`);
    // The steps after this one have to fit as well: better not to start than to stop half-way
    if (cap <= 0n || (gas + after) * now > cap) throw overCap();
    let tip = usual;
    let max = base * 3n + tip;
    for (const old of rivals) {
      // It takes the place of one that was never confirmed; the network asks for a higher fee then
      max = maxOf(max, (BigInt(old.maxFeePerGas) * 5n) / 4n + 1n);
      tip = maxOf(tip, (BigInt(old.maxPriorityFeePerGas) * 5n) / 4n + 1n);
    }
    max = min(max, cap / gasLimit);
    if (max < now || rivals.some((old) => max <= BigInt(old.maxFeePerGas))) throw overCap();
    if (balance < gasLimit * max + data) {
      max = balance > data ? (balance - data) / gasLimit : 0n;
      if (max < (now * 11n) / 10n) {
        throw new Stop(`Your wallet holds ${showEth(balance)}, too little for the network fee of "${step.title}" (about ${showEth(gas * now + data)}). It was not sent. Send a little ETH on ${chain.info.name} to ${owner}, then run the same command again.`);
      }
    }
    return { max, tip: min(tip, max), balance, data };
  }

  function unsigned(entry: Pick<Entry, "gas" | "maxFeePerGas" | "maxPriorityFeePerGas" | "nonce" | "tx">) {
    const tx = entry.tx!;
    return {
      type: "eip1559" as const,
      chainId: tx.chainId,
      to: tx.to,
      data: tx.data,
      value: BigInt(tx.value),
      nonce: entry.nonce,
      gas: BigInt(entry.gas),
      maxFeePerGas: BigInt(entry.maxFeePerGas),
      maxPriorityFeePerGas: BigInt(entry.maxPriorityFeePerGas),
    };
  }

  /** Sends the same bytes until the chain has them, or has something else with that number. */
  async function broadcast(book: Book, entry: Entry, raw: Hex) {
    const until = Date.now() + RECEIPT_WAIT_MS;
    let refusal = "";
    for (let attempt = 0; Date.now() < until; attempt++) {
      if (attempt % 5 === 0) {
        refusal = await chain.client.sendRawTransaction({ serializedTransaction: raw }).then(
          () => "",
          (error) => errorText(error),
        );
      }
      for (const candidate of book.entries.filter((e) => e.state === "open" && e.nonce === entry.nonce)) {
        const receipt = await receiptOf(chain, candidate.hash);
        if (!receipt) continue;
        enter(book, candidate, receipt, contest, plan.tradeWallet);
        keep(book);
        if (candidate !== entry) throw new Stop("An earlier transaction of this wallet went through instead of this one. Make a new plan: it will start from what you hold now.");
        for (let i = 0; i < 10 && (await latestBlock(chain)).number < receipt.blockNumber; i++) await wait(1_000);
        return;
      }
      await wait(1_500);
    }
    throw new Stop(`"${entry.title}" is not confirmed after ${RECEIPT_WAIT_MS / 1000} seconds.${refusal ? ` The node said: ${clean(refusal, 160)}` : ""} Run the same command again to look it up and finish.`);
  }
}
