import { exactAmount } from "@/lib/trade/exactAmount";
import { originalityRows, spendCapacity, budgetOriginalityRows, type OriginalityPredictions } from "@/lib/trade/originalityRows";
import { OutOfBoundsError } from "@/lib/trade/ownNumber";
import { getOriginalityQuotes, getSellAllQuotes, getSellFromBalanceQuotes, type OutcomeQuoter } from "@/lib/trade/planOriginalityQuotes";
import type { OriginalityQuoteResult, OriginalityTableData, UniswapQuoteTradeResult, ZcashRow } from "@/types";
import { planCompleteSetMerges } from "@/utils/completeSets";
import { MIN_PRICE, VOLUME_MIN } from "@/utils/constants";
import { formatUnits, type Address } from "viem";
import { bundleOf, BUNDLES, levelsOf, moneyOf, type Splitter } from "./ballot";
import { isNoPool, quoterAt, readPools, tradable, unsoldLine, type Market, type Pools } from "./chain";
import {
  afterSales,
  balancesOf,
  DUST,
  finish,
  fitsNumber,
  holdingsAfter,
  lostBy,
  mint,
  moneySteps,
  needOf,
  protect,
  quoterAfter,
  sum,
  swapLegs,
  type Leg,
  type Phase,
  type Plan,
  type PlannedMarket,
  type Situation,
} from "./plan";
import { clean, Nothing, plural, show, showUp, Stop } from "./text";

/**
 * Round 3's contest: sUSDS turns into bundle tokens, those into a token of each repository, and those
 * into Up and Down of that repository, which is where the trading is. So a repository's trades are paid
 * in its own token, and what the person puts in is the sUSDS that is turned at the top. One amount
 * turned there gives every repository in the opened bundles that same amount to trade with.
 */

const least = (values: bigint[]) => values.reduce((a, b) => (b < a ? b : a));
const most = (values: bigint[]) => values.reduce((a, b) => (b > a ? b : a), 0n);
const above = (value: bigint, floor = 0n) => (value > floor ? value - floor : 0n);
const heldOf = (at: Situation, token: string) => at.holdings[token.toLowerCase()] ?? 0n;
export const repositories = (n: number) => plural(n, "repository", "repositories");

/** The website's rows from pools that were read already. */
function rowsFrom(at: Situation, markets: Market[], pools: Pools, predictions: OriginalityPredictions) {
  const marketsData = Object.fromEntries(
    markets.map((market) => {
      const [down, up] = market.tokens.map((token) => pools.site[token]);
      return [market.project, { id: market.id, upPrice: up?.price ?? null, upPool: up?.pool ?? null, downPrice: down?.price ?? null, downPool: down?.pool ?? null }];
    }),
  );
  const list = markets.map((market) => ({ id: market.id, wrappedTokens: market.tokens, collateralToken: moneyOf(at.contest, market.id) }));
  return originalityRows({ marketsData, markets: list } as never, predictions, balancesOf(at));
}

/** The rows exactly as the website builds them, from prices read on the chain. */
async function rowsOf(at: Situation, markets: Market[], predictions: OriginalityPredictions) {
  const pools = await readPools(at.chain, at.contest, markets, at.block, (market, side) => {
    const given = predictions[market.project]?.originality;
    if (given === undefined) return [];
    return [Math.max(side === 1 ? given : 1 - given, MIN_PRICE)];
  });
  return { rows: rowsFrom(at, markets, pools, predictions), pools };
}

interface Given {
  predictions: ZcashRow[];
  limit: bigint;
  used: bigint;
  slippageBps: number;
  maxFee?: bigint;
}

/** One repository's trades as legs, or undefined where its pool gives a worse price than the number. */
function legsFor(at: Situation, market: Market, row: OriginalityTableData, sold: UniswapQuoteTradeResult[], result: OriginalityQuoteResult | undefined, bps: number): Leg[] | undefined {
  const available = { DOWN: heldOf(at, market.tokens[0]), UP: heldOf(at, market.tokens[1]) };
  const legs = swapLegs(sold, market, available, bps);
  if (result) {
    // Only as many sets as the sales need. The website turns the whole amount; the rest is the same
    // money either way, and unturned it can still go back
    const sales = result.quotes.filter((q) => q.swapType === "sell");
    const sets = most(sales.map((q) => above(BigInt(q.sellAmount), q.sellToken.toLowerCase() === market.tokens[1] ? available.UP : available.DOWN)));
    if (sets > 0n) {
      legs.push({ do: "mint", amount: String(sets) });
      available.UP += sets;
      available.DOWN += sets;
    }
    legs.push(...swapLegs(result.quotes, market, available, bps));
  }
  const safe = protect(legs, row.predictedOriginality!);
  return fitsNumber(safe, row.predictedOriginality!) ? safe : undefined;
}

export async function planNestedTrade(at: Situation, given: Given): Promise<Plan> {
  const { contest } = at;
  const { symbol } = contest.collateral;
  const { top, bundles } = levelsOf(contest)!;
  const room = above(given.limit, given.used);
  const predictions = Object.fromEntries(given.predictions.map(({ project, probability }) => [project, { repo: project, originality: probability }]));
  const markets = tradable(at.markets);
  const { rows: all, pools } = await rowsOf(at, markets, predictions);
  // As for the other contests: no number, no trade, and no whole sets sold for a gain that does not
  // come from the number. An amount too small to trade is none.
  const worth = (volume: number) => (volume >= VOLUME_MIN ? volume : 0);
  const rows = all
    .filter((row) => row.hasPrediction)
    .map((row) => ({ ...row, volumeUntilUpEqual: 0, volumeUntilDownEqual: 0, volumeUntilUpPrice: worth(row.volumeUntilUpPrice), volumeUntilDownPrice: worth(row.volumeUntilDownPrice) }));
  const marketOf = new Map(markets.map((market) => [market.id as string, market]));
  const quote: OutcomeQuoter = quoterAt(at.chain, contest, pools, at.block, contest.poolFee);

  // What a repository can spend of its own token: what is there, and what its bundle can still give
  const own = (row: OriginalityTableData) => heldOf(at, row.collateralToken);
  const reach = (row: OriginalityTableData) => own(row) + heldOf(at, top.tokens[bundleOf(row.marketId)]) + room;

  const presale = await getSellFromBalanceQuotes({ quote, tableData: rows });
  const settled = budgetOriginalityRows({ tableData: rows, amount: "0", sellFromBalanceQuotes: presale.quotes, presaleFailed: presale.failed });
  const unfair = new Set<string>();
  const unpriced = new Set<string>();
  const sort = (failed: { row: OriginalityTableData; error: unknown }[]) =>
    failed.forEach(({ row, error }) => (error instanceof OutOfBoundsError ? unfair : unpriced).add(row.marketId));
  sort(presale.failed);
  const planned = new Map<string, PlannedMarket>();
  // No more than its pools can take. The maths copes with more by itself now; this keeps the script's plans
  // from depending on it
  let todo = settled.map((row) => ({ ...row, amount: spendCapacity(row) > 0 ? exactAmount(spendCapacity(row), mint(row.amount) + reach(row)) : "0" }));
  // If a sale pays only its minimum, a repository needs a little more than planned. That must be there
  // as well, so its amount is brought down until it is.
  for (let i = 0; todo.length && i < 7; i++) {
    const { results, failed } = await getOriginalityQuotes({ quote: afterSales(quote, presale.quotes), tableData: todo });
    sort(failed);
    const again: typeof todo = [];
    for (const row of todo) {
      if (unfair.has(row.marketId) || unpriced.has(row.marketId)) continue; // never one side of two
      const market = marketOf.get(row.marketId)!;
      const sold = presale.quotes.filter((q) => market.tokens.includes(q.sellToken.toLowerCase() as Address));
      const legs = legsFor(at, market, row, sold, results.find((r) => r.row.marketId === row.marketId), given.slippageBps);
      if (!legs) {
        unfair.add(row.marketId);
        continue;
      }
      if (!legs.length) continue;
      const entry = { market: market.id, number: market.number, project: market.project, probability: row.predictedOriginality!, tokens: market.tokens, legs };
      const need = needOf(entry);
      if (need > reach(row)) again.push({ ...row, amount: formatUnits((mint(row.amount) * reach(row) * 99_999n) / (need * 100_000n), 18) });
      else planned.set(market.id, entry);
    }
    todo = again;
  }
  if (todo.length) throw new Stop("The trades could not be made to fit the limit. Nothing was planned.");

  const trades = markets.flatMap((market) => planned.get(market.id) ?? []);
  const named = (ids: Set<string>) => markets.filter((market) => ids.has(market.id)).map((market) => market.project);
  const unfairLines = named(unfair).map((project) => `${project}: its pool would trade at a worse price than your number`);
  const fundable = rows.filter((row) => spendCapacity(row) > 0);
  if (!trades.length) {
    if (unfairLines.length) throw new Stop(`Nothing to trade at a price your numbers agree with.\n  - ${unfairLines.map((line) => clean(line, 240)).join("\n  - ")}`);
    if (unpriced.size) throw new Stop(`${repositories(unpriced.size)} could not be priced, and nothing else had a trade to make. Try again in a minute.`);
    if (!fundable.length) throw new Nothing("Your numbers already match the market, so there is nothing to trade.");
    if (room === 0n) throw new Stop(`The limit of ${show(given.limit)} ${symbol} for this contest is used up (${show(given.used)} ${symbol} is in), and nothing you hold needs selling. A higher --limit raises the total.`);
    throw new Stop(`${show(room)} ${symbol} is too little to trade with. At least ${VOLUME_MIN} ${symbol} is needed, and twice that where both sides are bought.`);
  }

  // Each bundle is opened as far as its most demanding repository needs, and no further
  const opened = bundles.map((bundle, b): PlannedMarket | undefined => {
    const amount = most(trades.filter(({ market }) => bundleOf(market) === b).map((trade) => above(needOf(trade), heldOf(at, moneyOf(contest, trade.market)))));
    return amount > 0n ? splitterStep(bundle, [{ do: "mint", amount: String(amount) }]) : undefined;
  });
  const goesIn = most(opened.map((step, b) => (step ? above(needOf(step), heldOf(at, top.tokens[b])) : 0n)));
  if (goesIn > room) throw new Stop("The trades could not be made to fit the limit. Nothing was planned.");

  const notes: string[] = [];
  const small = fundable.filter((row) => !planned.has(row.marketId) && !unfair.has(row.marketId) && !unpriced.has(row.marketId));
  if (small.length) notes.push(`${repositories(small.length)} get no trade because what they can spend is too small.`);
  if (at.money > given.limit) notes.push(`The trade wallet already holds ${show(at.money)} ${symbol}, more than the limit. This plan still stays within the limit.`);
  const phases: Phase[] = [
    ...(goesIn > 0n ? [{ markets: [splitterStep(top, [{ do: "mint", amount: String(goesIn) }])], title: () => `Turn ${show(goesIn, 6)} ${symbol} into ${top.title} tokens` }] : []),
    ...opened.flatMap((step, b) => (step ? [{ markets: [step], title: () => `Turn ${BUNDLES[b]} tokens into tokens of its repositories` }] : [])),
    { markets: trades, title: ({ length }) => `Trade ${repositories(length)}` },
  ];
  /** The collateral that selling everything brings back, or undefined if a price could not be read. */
  const brings = async (state: Situation, quoter: OutcomeQuoter) => {
    const chosen = markets.filter((market) => market.tokens.some((token) => heldOf(state, token) > 0n));
    const { failed, joining } = await saleOf(state, chosen, rowsFrom(state, chosen, pools, {}), quoter, given.slippageBps);
    return failed.every(({ error }) => isNoPool(error)) ? joining.back.about : undefined;
  };
  const everything = phases.flatMap(({ markets: some }) => some);
  const roundTrip = async () => {
    const [now, then] = await Promise.all([
      brings(at, quoterAt(at.chain, contest, pools, at.block)),
      brings({ ...at, holdings: holdingsAfter(at.holdings, everything, contest) }, quoterAfter(at, pools, everything)),
    ]);
    return lostBy(goesIn, now, then);
  };
  return finish(at, "trade", phases, {
    roundTrip,
    before: moneySteps(at, goesIn),
    limit: String(given.limit),
    used: String(given.used),
    slippageBps: given.slippageBps,
    maxFee: given.maxFee,
    predictions: given.predictions,
    leftOut: [...named(unpriced).map((project) => `${project}: its price could not be read after several tries`), ...unfairLines],
    notes,
  });
}

const splitterStep = ({ id, title, tokens }: Splitter, legs: Leg[]): PlannedMarket => ({ market: id, number: 0, project: title, tokens, legs });

/** What a wallet can turn back: at the least, and at today's prices. */
interface Turned {
  least: bigint;
  about: bigint;
}

/**
 * What comes back when a holding of each repository's own token is joined upwards, and what stays. A
 * splitter only takes one of each of its tokens, so the one there is least of decides.
 */
export function joinUp(at: Situation, ownTokens: (repository: string, held: bigint) => Turned) {
  const { top, bundles } = levelsOf(at.contest)!;
  const joinOne = (tokens: Turned[]): Turned => ({ least: least(tokens.map((t) => t.least)), about: least(tokens.map((t) => t.about)) });
  const joined = bundles.map((bundle) => {
    const tokens = bundle.tokens.map((token, i) => (i < bundle.tokens.length - 1 ? ownTokens(bundle.names[i], heldOf(at, token)) : { least: heldOf(at, token), about: heldOf(at, token) }));
    const joins = joinOne(tokens);
    return { bundle, tokens, joins: joins.least >= DUST ? joins : { least: 0n, about: 0n } };
  });
  const topTokens = top.tokens.map((token, b): Turned => {
    const held = heldOf(at, token);
    return { least: held + (joined[b]?.joins.least ?? 0n), about: held + (joined[b]?.joins.about ?? 0n) };
  });
  const back = joinOne(topTokens);
  return { top, joined, topTokens, back: back.least >= DUST ? back : { least: 0n, about: 0n } };
}

/** What stays behind after such a joining, in words. */
function whatStays({ top, joined, topTokens, back }: ReturnType<typeof joinUp>): string[] {
  const lines: string[] = [];
  for (const { bundle, tokens, joins } of joined) {
    const left = tokens.slice(0, -1).map(({ about }, i) => ({ name: bundle.names[i], left: above(about, joins.about) })).filter((t) => t.left >= DUST);
    if (!left.length) continue;
    const [low, high] = [least(left.map((t) => t.left)), most(left.map((t) => t.left))];
    const amounts = show(low, 2) === show(high, 2) ? show(high, 2) : `${show(low, 2)} to ${show(high, 2)}`;
    const fewest = tokens.slice(0, -1).reduce((a, t, i) => (t.about < tokens[a].about ? i : a), 0);
    const why = tokens[tokens.length - 1].about < tokens[fewest].about
      ? `the trade wallet has only ${show(tokens[tokens.length - 1].about, 2)} of its Invalid token`
      : tokens[fewest].about < DUST ? `there is no ${bundle.names[fewest]} token` : `${bundle.names[fewest]} has the fewest after this sale: ${show(tokens[fewest].about, 2)}, with what was there before`;
    lines.push(`${amounts} tokens of ${left.length === tokens.length - 1 ? "each of the" : "each of"} ${repositories(left.length)} in ${bundle.title}. The bundle only turns back whole, with one token of every repository in it, and ${why}.`);
  }
  const over = topTokens.slice(0, -1).map(({ about }, b) => ({ name: top.names[b], left: above(about, back.about), about })).filter((t) => t.left >= DUST);
  if (over.length) {
    const fewest = topTokens.slice(0, -1).reduce((a, t, b) => (t.about < topTokens[a].about ? b : a), 0);
    const invalid = topTokens[topTokens.length - 1].about;
    const why = invalid < topTokens[fewest].about
      ? `the trade wallet has only ${show(invalid, 2)} of the Invalid token that belongs with them`
      : `there is ${topTokens[fewest].about < DUST ? `no ${top.names[fewest]} token` : `least of ${top.names[fewest]}, ${show(topTokens[fewest].about, 2)}`}`;
    lines.push(`${over.map((t) => `${show(t.left, 2)} ${t.name}`).join(" and ")} tokens. sUSDS only comes back for equal amounts of all three bundles, and ${why}.`);
  }
  return lines;
}

/** Everything held in `chosen`, as legs, and what it joins to. `rows` are theirs, in the same order. */
async function saleOf(at: Situation, chosen: Market[], rows: OriginalityTableData[], quote: OutcomeQuoter, bps: number) {
  const { merges, rows: left } = planCompleteSetMerges(rows, chosen.flatMap((market) => market.tokens.map((token) => heldOf(at, token))));
  const worthwhile = left.map((row) => ({ ...row, upBalance: (row.upBalance ?? 0n) >= DUST ? row.upBalance : 0n, downBalance: (row.downBalance ?? 0n) >= DUST ? row.downBalance : 0n }));
  const { quotes, failed } = await getSellAllQuotes({ quote, tableData: worthwhile });
  const sales = chosen.flatMap((market, i): PlannedMarket[] => {
    const set = merges.find((m) => m.marketId === market.id)?.amount ?? 0n;
    const legs: Leg[] = set >= DUST ? [{ do: "merge", amount: String(set) }] : [];
    const available = { DOWN: left[i].downBalance ?? 0n, UP: left[i].upBalance ?? 0n };
    legs.push(...swapLegs(quotes.filter((q) => market.tokens.includes(q.sellToken.toLowerCase() as Address)), market, available, bps));
    return legs.length ? [{ market: market.id, number: market.number, project: market.project, tokens: market.tokens, legs }] : [];
  });
  const gives = (sale: PlannedMarket, atLeast: boolean) =>
    sum(sale.legs.map((leg) => (leg.do === "merge" ? BigInt(leg.amount) : leg.do === "swap" ? BigInt(atLeast ? leg.minOut : leg.out) : 0n)));
  const sale = new Map(sales.map((s) => [s.project, s]));
  const joining = joinUp(at, (repository, own) => {
    const sold = sale.get(repository);
    return { least: own + (sold ? gives(sold, true) : 0n), about: own + (sold ? gives(sold, false) : 0n) };
  });
  return { merges, sales, failed, gives, joining };
}

/** Joins matched sets, sells the rest for each repository's own token, and joins those upwards. */
export async function planNestedSell(at: Situation, given: { only?: Market[]; slippageBps: number; maxFee?: bigint }): Promise<Plan> {
  const { contest } = at;
  const markets = given.only ?? tradable(at.markets);
  const heldIn = (market: Market) => market.tokens.map((token) => heldOf(at, token));
  const held = markets.filter((market) => heldIn(market).some((amount) => amount > 0n));
  if (given.only && !held.length) throw new Nothing("The trade wallet holds no Up or Down tokens there, so there is nothing to sell.");
  const chosen = held.filter((market) => !market.resolved);
  const paying = held.filter((market) => market.resolved && heldIn(market).some((amount, i) => amount > 0n && market.payouts[i] > 0n));
  const notes: string[] = [];
  if (paying.length) notes.push(`Already resolved: ${repositories(paying.length)} where you hold tokens that pay. Use redeem for those first: it gives the full value.`);

  const { rows, pools } = chosen.length ? await rowsOf(at, chosen, {}) : { rows: [], pools: { open: {}, site: {} } };
  const { merges, sales, failed, gives, joining } = await saleOf(at, chosen, rows, quoterAt(at.chain, contest, pools, at.block), given.slippageBps);
  const leftOut = [...new Set(failed.map(({ row, error }) => unsoldLine(row.repo, error)))];
  const unsold = chosen.map((market) => heldIn(market)[2] - (merges.find((m) => m.marketId === market.id)?.amount ?? 0n)).filter((amount) => amount >= DUST);
  const invalid = sum(unsold);
  const invalidNote = `${show(invalid, 2)} Invalid tokens of ${repositories(unsold.length)}: nobody buys them. They pay only if their question is voided, and then in the repository's own token.`;

  if (given.only) {
    if (!sales.length) {
      if (leftOut.length) throw new Stop(`Nothing can be sold now.\n  - ${leftOut.map((l) => clean(l)).join("\n  - ")}`);
      throw new Nothing(notes[0] ?? "What the trade wallet holds there is too little to sell.");
    }
    const about = sum(sales.map((sale) => gives(sale, false)));
    return finish(at, "sell", [{ markets: sales, title: ({ length }) => `Sell in ${repositories(length)}` }], {
      slippageBps: given.slippageBps,
      maxFee: given.maxFee,
      leftOut,
      notes,
      back: { least: "0", about: "0" },
      stays: [
        `About ${show(about, 2)} of ${sales[0].project}'s own token, which this sale is paid in. It turns back into sUSDS only together with one token of every other repository in ${BUNDLES[bundleOf(sales[0].market)]}: sell without --project does that, as far as it goes.`,
        ...(invalid >= DUST ? [invalidNote] : []),
      ],
    });
  }

  // One repository decides what all the others bring back: a plan without its price would be far off
  const unread = new Set(failed.filter(({ error }) => !isNoPool(error)).map(({ row }) => row.repo)).size;
  if (unread) throw new Stop(`${repositories(unread)} could not be priced, and a sale without ${unread === 1 ? "it" : "them"} could bring back next to nothing. Nothing was planned. Try again in a minute.`);
  const stays = whatStays(joining);
  const join = (splitter: Splitter, { least, about }: Turned) => splitterStep(splitter, [{ do: "join", amount: String(least), about: String(about) }]);
  const phases: Phase[] = [
    { markets: sales, title: ({ length }) => `Sell in ${repositories(length)}` },
    ...joining.joined.flatMap(({ bundle, joins }) => (joins.least > 0n ? [{ markets: [join(bundle, joins)], title: () => `Turn tokens of its repositories back into ${bundle.title} tokens` }] : [])),
    ...(joining.back.least > 0n ? [{ markets: [join(joining.top, joining.back)], title: () => `Turn ${joining.top.title} tokens back into ${contest.collateral.symbol}` }] : []),
  ];
  if (!phases.some(({ markets: some }) => some.length)) {
    if (leftOut.length) throw new Stop(`Nothing can be sold now.\n  - ${leftOut.map((l) => clean(l)).join("\n  - ")}`);
    if (stays.length) throw new Nothing(`There is nothing to sell, and what is there cannot turn back into ${contest.collateral.symbol} now:\n  - ${stays.join("\n  - ")}\nIt pays, if it does, once the contest has its results.`);
    throw new Nothing(notes[0] ?? (held.length ? "What the trade wallet holds there is too little to sell, or only Invalid tokens, which nobody buys." : "The trade wallet holds no tokens there, so there is nothing to sell."));
  }
  // After the results each level is shared out between its tokens, so no more than its largest rest
  const rest = most(joining.topTokens.slice(0, -1).map(({ about }, b) => above(about, joining.back.about) + most(joining.joined[b].tokens.slice(0, -1).map((t) => above(t.about, joining.joined[b].joins.about)))));
  if (stays.length) stays.push(`All of that together can pay at most ${showUp(rest)} ${contest.collateral.symbol} after the results, and maybe nothing. If less comes back than went in, count that difference once: these tokens may still make up for some of it, or for none.`);
  if (invalid >= DUST) stays.push(invalidNote);
  return finish(at, "sell", phases, {
    slippageBps: given.slippageBps,
    maxFee: given.maxFee,
    leftOut,
    notes,
    back: { least: String(joining.back.least), about: String(joining.back.about) },
    stays,
  });
}

/** More outcomes than this in one redeeming would pass the chain's limit for a transaction. */
const REDEEM_AT_ONCE = 30;

/** Whether a token is certain to pay nothing, by the results that are there, on its own level or above. */
export function paysNothing({ contest, markets }: Pick<Situation, "contest" | "markets">) {
  const levels = levelsOf(contest);
  const byId = new Map(markets.map((market) => [market.id.toLowerCase(), market]));
  const isWorthless = (token: string): boolean => {
    if (!levels) return false;
    for (const splitter of [levels.top, ...levels.bundles]) {
      const slot = splitter.tokens.indexOf(token as Address);
      if (slot < 0) continue;
      const market = byId.get(splitter.id)!;
      return (market.resolved && market.payouts[slot] === 0n) || (splitter !== levels.top && isWorthless(moneyOf(contest, splitter.id)));
    }
    return false;
  };
  return isWorthless;
}

/** Turns what has a result into what it pays, level by level. Tokens that pay nothing are left alone. */
export async function planNestedRedeem(at: Situation, given: { maxFee?: bigint }): Promise<Plan> {
  const held: Record<string, bigint> = { ...at.holdings };
  const byId = new Map(at.markets.map((market) => [market.id.toLowerCase(), market]));
  const { top } = levelsOf(at.contest)!;
  const isWorthless = paysNothing(at);
  const redeem = (market: Market): PlannedMarket[] => {
    const money = moneyOf(at.contest, market.id).toLowerCase();
    const total = sum(market.payouts);
    if (!market.resolved || total === 0n || isWorthless(money)) return [];
    const paying = market.tokens.flatMap((token, i) => ((held[token] ?? 0n) > 0n && market.payouts[i] > 0n ? [i] : []));
    const chunks: number[][] = [];
    for (let i = 0; i < paying.length; i += REDEEM_AT_ONCE) chunks.push(paying.slice(i, i + REDEEM_AT_ONCE));
    return chunks.map((indexes) => {
      const amounts = indexes.map((i) => held[market.tokens[i]]);
      const pays = sum(indexes.map((i, k) => (amounts[k] * market.payouts[i]) / total));
      indexes.forEach((i) => (held[market.tokens[i]] = 0n));
      held[money] = (held[money] ?? 0n) + pays;
      return { market: market.id, number: market.number, project: market.project, tokens: market.tokens, legs: [{ do: "redeem", indexes, amounts: amounts.map(String), pays: String(pays) }] };
    });
  };
  const level = (name: Market["level"]) => at.markets.filter((market) => market.level === name);
  const phases: Phase[] = [
    { markets: level("repository").flatMap(redeem), title: ({ length }) => `Redeem ${repositories(length)}` },
    ...level("bundle").map((market) => ({ markets: redeem(market), title: () => `Redeem the repositories of ${market.project}` })),
    ...level("top").map((market) => ({ markets: redeem(market), title: () => `Redeem ${market.project}` })),
  ];
  const waiting = at.markets.filter((market) => !market.resolved && !isWorthless(moneyOf(at.contest, market.id).toLowerCase()) && market.tokens.some((token) => (held[token] ?? 0n) > 0n)).length;
  if (!phases.some(({ markets }) => markets.length)) {
    throw new Nothing(waiting ? `None of the ${plural(waiting, "market")} you hold tokens in is resolved yet, so there is nothing to redeem.` : "The trade wallet holds no token that pays anything.");
  }
  const back = sum(phases.flatMap(({ markets }) => markets).filter(({ market }) => market === top.id).flatMap(({ legs }) => legs.map((leg) => (leg.do === "redeem" ? BigInt(leg.pays) : 0n))));
  const notes: string[] = [];
  if (waiting) notes.push(`${plural(waiting, "market")} you hold tokens in are not resolved yet. Redeem again later for those${back ? "" : `: ${at.contest.collateral.symbol} comes only once the last level, "${byId.get(top.id)!.name}", has its result`}.`);
  return finish(at, "redeem", phases, { slippageBps: 0, maxFee: given.maxFee, leftOut: [], notes, back: { least: String(back), about: String(back) } });
}
