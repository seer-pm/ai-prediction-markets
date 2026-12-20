import {
  BaseError,
  decodeEventLog,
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
  latestBlock,
  readHoldings,
  readMarkets,
  tradeWalletOf,
  type Block,
  type Chain,
} from "./chain";
import type { AgentContest } from "./contests";
import {
  l1Fee,
  MAX_SLIPPAGE_BPS,
  needOf,
  PLAN_LIFETIME_SECONDS,
  planId,
  transactionOf,
  whatGotWorse,
  type Plan,
  type Situation,
  type Step,
} from "./plan";
import { holdingsText, isExplained, loadBook, lock, sameHoldings, saveBook, usedOf, type Book, type Entry } from "./record";
import { clean, plural, say, show, showEth, Stop } from "./text";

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
  const [holdings, money, ownMoney, tradeWalletExists] = await Promise.all([
    readHoldings(chain, tradeWallet, markets.flatMap((market) => market.tokens), block),
    moneyOf(chain, contest, tradeWallet, block),
    moneyOf(chain, contest, owner, block),
    hasCode(chain, tradeWallet, block),
  ]);
  return { chain, contest, block, owner, tradeWallet, tradeWalletExists, holdings, money, ownMoney, markets };
}

const min = (a: bigint, b: bigint) => (a < b ? a : b);
const maxOf = (a: bigint, b: bigint) => (a > b ? a : b);
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const errorText = (error: unknown) =>
  error instanceof BaseError ? `${error.shortMessage} ${error.details ?? ""}` : String((error as Error)?.message ?? error);

/** The receipt, or undefined while there is none. A node that fails to answer gives undefined too. */
const receiptOf = (chain: Chain, hash: Hex): Promise<TransactionReceipt | undefined> =>
  chain.client.getTransactionReceipt({ hash }).catch(() => undefined);

/** Writes down what a mined transaction did, from its own receipt. */
function enter(book: Book, entry: Entry, receipt: TransactionReceipt, contest: AgentContest, tradeWallet: Address) {
  const l1 = (receipt as { l1Fee?: Hex | bigint | null }).l1Fee ?? 0;
  entry.fee = String(receipt.gasUsed * receipt.effectiveGasPrice + BigInt(l1));
  entry.state = receipt.status === "success" ? "done" : "failed";
  delete entry.tx;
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
    if (other !== entry && other.nonce === entry.nonce && other.state === "open") {
      other.state = "replaced";
      delete other.tx;
    }
  }
}

const RECEIPT_WAIT_MS = 90_000;

/**
 * Finds out what became of the transactions an earlier run left open. One whose number is not used
 * yet stays open: it can still happen, until another one takes its number.
 */
export async function settle(chain: Chain, book: Book, contest: AgentContest, owner: Address) {
  const tradeWallet = tradeWalletOf(chain, owner).address;
  const open = () => book.entries.filter((entry) => entry.state === "open" && entry.contest === contest.id);
  if (book.entries.some((entry) => entry.state === "open" && entry.contest !== contest.id)) {
    throw new Stop("A run in another contest was interrupted and is not finished. Finish that one first. Nothing was sent.");
  }
  const until = Date.now() + RECEIPT_WAIT_MS;
  for (let told = false; open().length; ) {
    for (const entry of open()) {
      const receipt = await receiptOf(chain, entry.hash);
      if (receipt) {
        enter(book, entry, receipt, contest, tradeWallet);
        saveBook(book);
      }
    }
    const block = await latestBlock(chain);
    const count = await ask("the wallet's transaction count", () =>
      chain.client.getTransactionCount({ address: owner, blockNumber: block.number }),
    );
    const gone = open().filter((entry) => entry.nonce < count);
    if (!gone.length) return;
    if (Date.now() < until) {
      if (!told) say("An earlier transaction went through or was replaced; looking for its receipt (up to 90 seconds)...");
      told = true;
      await wait(3_000);
      continue;
    }
    // No receipt, but its number is used. If the trade wallet is as it was before, it did nothing.
    const now = await look(chain, contest, owner);
    for (const entry of gone) {
      const { before } = entry;
      const unchanged =
        String(now.money) === before.money &&
        now.tradeWalletExists === before.exists &&
        sameHoldings(before.holdings, now.holdings);
      if (!unchanged) {
        throw new Stop(
          `An earlier transaction can't be accounted for: the node has no receipt for it, but the trade wallet changed.\n  ${entry.title}\n  ${chain.info.explorer}/tx/${entry.hash}\nNothing new was sent. Try again in a few minutes. If it stays like this, look the transaction up, work out with the person how much of the limit is used, and make a new plan with --already-spent <amount>.`,
        );
      }
      entry.state = "replaced";
      delete entry.tx;
    }
    saveBook(book);
  }
}

/** Refuses a plan file that is not exactly what this script would have written for this wallet. */
export function verifyPlan(chain: Chain, contest: AgentContest, plan: Plan, owner: Address) {
  const refuse = (why: string) => new Stop(`This plan file cannot be used: ${why}. Nothing was sent. Make a new plan.`);
  if (plan.format !== 1) throw refuse("it is from another version of the script");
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
  };
  for (const step of plan.steps) {
    if (clean(step.title, 200) !== step.title) throw refuse("it has odd characters in it");
    if (!allowed[plan.kind]?.includes(step.kind)) throw refuse("it has a step that does not belong in it");
    if (JSON.stringify(transactionOf(chain, contest, owner, step)) !== JSON.stringify(step.tx)) throw refuse("a transaction does not match what the plan says");
    const need = (step.markets ?? []).reduce((sum, market) => sum + needOf(market), 0n);
    if (String(need) !== step.need) throw refuse("its amounts do not add up");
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
    const moved = entry?.state === "done" && cost ? ` (${show(cost < 0n ? -cost : cost)} ${symbol} ${cost < 0n ? "came back" : "went in"})` : "";
    say(`  ${word} ${index + 1}. ${step.title}${moved}${entry ? `  ${chain.info.explorer}/tx/${entry.hash}` : ""}`);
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
}: {
  chain: Chain;
  contest: AgentContest;
  plan: Plan;
  signer: PrivateKeyAccount;
  limit?: bigint;
}) {
  const owner = signer.address;
  const { symbol } = contest.collateral;
  verifyPlan(chain, contest, plan, owner);
  const held = lock(chain.info.id, owner);
  try {
    const book = loadBook(chain.info.id, owner);
    try {
      await execute(book);
    } finally {
      account(plan, book, chain, symbol);
      if (plan.kind !== "withdraw") {
        say(`\nNet ${symbol} in this contest now: ${show(usedOf(book, contest.id))}${limit === undefined ? "" : ` of your limit of ${show(limit)}`}.`);
      }
      say(`Network fees paid for this plan: ${showEth(feesOf(book))}.`);
      const idle = await latestBlock(chain).then((block) => moneyOf(chain, contest, plan.tradeWallet, block)).catch(() => 0n);
      if (idle > 0n) say(`Not in use in the trade wallet: ${show(idle)} ${symbol}. A later plan uses it first; withdraw moves it to your own wallet.`);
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
    if (plan.kind === "trade" && Number(block.timestamp) >= Date.parse(contest.closes) / 1000) {
      throw new Stop(`${contest.title} takes no new trades: it closed on ${contest.closes}. Nothing more was sent.`);
    }
  }

  function checkLimit(book: Book, need: bigint) {
    if (plan.kind !== "trade") return;
    if (limit === undefined) throw new Stop("A run that trades needs --limit.");
    const used = usedOf(book, contest.id);
    if (used + need > limit) {
      throw new Stop(`This would go over the limit: ${show(used)} ${symbol} is in this contest already, the plan can take ${show(need)} more, and the limit is ${show(limit)}. Nothing more was sent.`);
    }
  }

  async function execute(book: Book) {
    await settle(chain, book, contest, owner);
    const done = new Set(book.entries.filter((e) => e.plan === plan.id && e.state === "done").map((e) => e.step));
    if (done.size === plan.steps.length) {
      say("This plan was already carried out. Nothing was sent.");
      return;
    }
    const so = done.size ? "Nothing more was sent." : "Nothing was sent.";
    const at = await look(chain, contest, owner);
    checkAge(at.block);
    const closed = plan.kind === "trade" && closedReason(contest, at.markets, at.block.timestamp);
    if (closed) throw new Stop(`${contest.title} takes no new trades: ${closed}. ${so}`);
    // Only putting money in needs this: whatever the record says, a person can always sell and leave
    const explained = isExplained(book, contest.id, at.holdings);
    if (plan.kind === "trade" && !explained) {
      throw new Stop(`The trade wallet's tokens in this contest are not what the script's record says: they were traded somewhere else. ${so} Make a new plan; it will say what to do.`);
    }
    const left = plan.steps.map((step, index) => ({ step, index })).filter(({ index }) => !done.has(index));
    const marketsLeft = left.flatMap(({ step }) => step.markets ?? []);
    for (const market of marketsLeft) {
      const real = at.markets.find((m) => m.id === market.market);
      if (!real || real.project !== market.project || real.tokens.join() !== market.tokens.join()) {
        throw new Stop(`The plan names a market or token that is not in this contest: ${clean(market.project)}. ${so}`);
      }
    }
    const inThese = (holdings: Record<string, string | bigint>) =>
      Object.fromEntries(marketsLeft.flatMap((m) => m.tokens).map((token) => [token, holdings[token] ?? 0n]));
    if (!sameHoldings(inThese(plan.holdings), inThese(at.holdings))) throw new Stop(`What you hold changed since this plan was made. ${so} Make a new plan.`);

    // The whole rest of the plan against the limit and the balances, before anything goes out
    const toCome = left.reduce((sum, { step }) => sum + BigInt(step.need), 0n);
    checkLimit(book, toCome);
    const deposit = left.reduce((sum, { step }) => sum + (step.kind === "deposit" ? BigInt(step.amount!) : 0n), 0n);
    if (deposit > at.ownMoney) {
      throw new Stop(`Your wallet holds ${show(at.ownMoney)} ${symbol}, and this plan needs ${show(deposit)}. ${so} Send ${symbol} on ${chain.info.name} to ${owner}, or plan with a lower limit.`);
    }
    const fromWallet = plan.kind === "withdraw" ? BigInt(plan.steps[0].amount!) : toCome;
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

    // Tokens the record can't explain stay unexplained, so a later plan still asks about them
    if (explained) book.contests[contest.id] ??= { base: "0", holdings: holdingsText(at.holdings) };
    const tokens = at.markets.flatMap((market) => market.tokens);
    for (const { step, index } of left) await send(book, step, index, tokens);
  }

  async function send(book: Book, step: Step, index: number, tokens: Address[]) {
    const tag = `${index + 1}/${plan.steps.length} ${step.title}`;
    let entry = book.entries.find((e) => e.plan === plan.id && e.step === index && e.state === "open");
    if (entry) {
      say(`${tag}: sending the same transaction again (it counts once)...`);
    } else {
      entry = await prepare(book, step, index, tag, tokens);
      // On disk before it is on the network. If this fails, nothing goes out.
      book.entries.push(entry);
      try {
        saveBook(book);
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

  async function prepare(book: Book, step: Step, index: number, tag: string, tokens: Address[]): Promise<Entry> {
    const gas = await estimate(step, tag);
    const block = await latestBlock(chain);
    checkAge(block);
    checkLimit(book, step.kind === "deposit" ? BigInt(step.amount!) : BigInt(step.need));
    const gasLimit = min((gas * 125n) / 100n, chain.info.maxTxGas);
    const count = (blockTag: "latest" | "pending") =>
      ask("the wallet's transaction count", () => chain.client.getTransactionCount({ address: owner, blockTag }));
    const [next, pending, money, holdings, exists] = await Promise.all([
      count("latest"),
      count("pending"),
      moneyOf(chain, contest, plan.tradeWallet, block),
      readHoldings(chain, plan.tradeWallet, tokens, block),
      hasCode(chain, plan.tradeWallet, block),
    ]);
    // A node behind the others can still give the number our last transaction used
    const last = Math.max(-1, ...book.entries.filter((e) => e.state === "done" || e.state === "failed").map((e) => e.nonce));
    const nonce = Math.max(next, last + 1);
    const rivals = book.entries.filter((e) => e.state === "open" && e.nonce === nonce);
    if (pending > nonce && !rivals.length) {
      throw new Stop("Another transaction from this wallet is on its way, sent by something else. Wait for it, then run again.");
    }
    const after = plan.steps.filter((_, i) => i > index).reduce((sum, { gas }) => sum + BigInt(gas), 0n);
    const fees = await feesFor(book, { gas, gasLimit, after }, step, rivals);
    const bare = { gas: String(gasLimit), maxFeePerGas: String(fees.max), maxPriorityFeePerGas: String(fees.tip), nonce, tx: step.tx };
    return {
      hash: keccak256(await signer.signTransaction(unsigned(bare))),
      plan: plan.id,
      step: index,
      kind: step.kind,
      title: step.title,
      contest: contest.id,
      state: "open",
      before: { money: String(money), holdings: holdingsText(holdings), exists },
      ...bare,
    };
  }

  /** Asks the node to run the step now, which checks every minimum in it, and says what it costs. */
  async function estimate(step: Step, tag: string): Promise<bigint> {
    for (let attempt = 0; ; attempt++) {
      try {
        const gas = await chain.client.estimateGas({ account: owner, to: step.tx.to, data: step.tx.data, value: 0n });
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
    return { max, tip: min(tip, max) };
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
        saveBook(book);
        if (candidate !== entry) throw new Stop("An earlier transaction of this wallet went through instead of this one. Make a new plan: it will start from what you hold now.");
        for (let i = 0; i < 10 && (await latestBlock(chain)).number < receipt.blockNumber; i++) await wait(1_000);
        return;
      }
      await wait(1_500);
    }
    throw new Stop(`"${entry.title}" is not confirmed after ${RECEIPT_WAIT_MS / 1000} seconds.${refusal ? ` The node said: ${clean(refusal, 160)}` : ""} Run the same command again to look it up and finish.`);
  }
}
