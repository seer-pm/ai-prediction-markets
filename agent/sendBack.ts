import { BaseError, getAddress, HttpRequestError, TimeoutError, type Address } from "viem";
import { ask, isBehind, type Chain, type Market } from "./chain";
import { moneyOf } from "./ballot";
import { paysNothing } from "./nested";
import { DUST, finish, GAS, type Plan, type Situation, type Step } from "./plan";
import type { ReturnAddress } from "./returnAddress";
import { clean, Nothing, say, show, showEth, showUp, Stop } from "./text";

type Held = Pick<Situation, "contest" | "markets" | "holdings">;

/**
 * The most that what is held can still pay, in the collateral, Invalid tokens aside. A market without
 * a result pays at most as if all of it went to the outcome there is most of; one with a result pays
 * by it. A token that other markets are paid in is worth itself and what those can still pay.
 */
export function atMost({ contest, markets, holdings }: Held): bigint {
  const paidInto = new Map<string, Market[]>();
  for (const market of markets) {
    const money = moneyOf(contest, market.id).toLowerCase();
    paidInto.set(money, [...(paidInto.get(money) ?? []), market]);
  }
  const payable = (token: string): bigint => (paidInto.get(token) ?? []).reduce((sum, market) => {
    const each = market.tokens.map((held) => (holdings[held] ?? 0n) + payable(held));
    const total = market.payouts.reduce((a, b) => a + b, 0n);
    if (market.resolved && total) return sum + each.reduce((a, held, i) => a + (held * market.payouts[i]) / total, 0n);
    return sum + each.slice(0, -1).reduce((a, b) => (b > a ? b : a), 0n);
  }, 0n);
  return payable(contest.collateral.address.toLowerCase());
}

/**
 * Less than one sUSDS at the very most is no reason to keep the ETH there. A sale in Round 3 always
 * leaves crumbs of that size, because a bundle only turns back whole.
 */
export const SMALL = 10n ** 18n;

/** What a contest still holds for the person: markets with something to sell or redeem, crumbs, and Invalid tokens nobody buys. */
export function leftIn(at: Held) {
  const { contest, markets: all, holdings } = at;
  // Up and Down of a repository that is certain to be paid nothing are not worth waiting for
  const isWorthless = paysNothing(at);
  const markets = all.filter((market) => !isWorthless(moneyOf(contest, market.id).toLowerCase()));
  const has = (market: Market, wanted: (i: number) => boolean) => market.tokens.some((token, i) => (holdings[token] ?? 0n) >= DUST && wanted(i));
  const open = markets.filter((market) => has(market, (i) => (market.resolved ? market.payouts[i] > 0n : i < market.tokens.length - 1))).length;
  const most = atMost(at);
  return {
    open: most < SMALL ? 0 : open,
    crumbs: most < SMALL && open ? most : 0n,
    invalid: markets.some((market) => !market.resolved && has(market, (i) => i === market.tokens.length - 1)),
  };
}

const later = (at: Situation) =>
  `${at.contest.title}: what is left there can still pay at most ${showUp(atMost(at))} ${at.contest.collateral.symbol}, not counting Invalid tokens: in the very best case, and usually far less. The plan of sell, or of redeem once there are results, shows what it gives today; the rest waits for the results.`;

/** The most that everything the wallet still holds can pay, over all contests. */
export const allLeft = (all: Held[]) => all.reduce((sum, one) => sum + atMost(one), 0n);

/** A smart wallet can take sUSDS and refuse ETH: a trial tells, before anything is sent. */
async function takesEth(chain: Chain, from: Address, to: Address) {
  const code = await ask("what is at the return address", () => chain.client.getCode({ address: to }));
  if (!code || code === "0x") return true;
  return ask("whether the return address takes ETH", async () => {
    try {
      await chain.client.estimateGas({ account: from, to, value: 1n });
      return true;
    } catch (error) {
      const noAnswer = isBehind(error) || (error instanceof BaseError && error.walk((e) => e instanceof HttpRequestError || e instanceof TimeoutError));
      if (noAnswer || !/revert|invalid opcode|out of gas|exceeds allowance|invalid jump|stack /i.test(String(error))) throw error;
      return false;
    }
  });
}

/**
 * Everything unused goes back: the sUSDS of the trade wallet and of the wallet itself, then the ETH
 * that is left. The ETH stays as long as something can still be sold or redeemed: that costs a fee.
 * With `takeEth` the person chose to have the ETH home all the same.
 * `all` has the wallet in every contest on this chain, `at` the one the steps are written down under.
 */
export async function planSendBack(at: Situation, all: Situation[], home: ReturnAddress, given: { maxFee?: bigint; takeEth?: boolean }): Promise<Plan> {
  const { chain, contest, owner } = at;
  const { symbol } = contest.collateral;
  const { to } = home;
  const eth = await ask("the ETH balance", () => chain.client.getBalance({ address: owner, blockNumber: at.block.number }));
  const left = all.map((one) => ({ at: one, ...leftIn(one) }));
  const open = left.filter((one) => one.open);
  const total = at.money + at.ownMoney;
  const money: Omit<Step, "tx">[] = [
    ...(at.money > 0n ? [{ kind: "withdraw" as const, title: `Move ${show(at.money, 6)} ${symbol} from the trade wallet to the wallet that controls it`, amount: String(at.money), need: "0", gas: String(GAS.transfer) }] : []),
    ...(total > 0n ? [{ kind: "return" as const, title: `Send ${show(total, 6)} ${symbol} to your return address`, amount: String(total), to, need: "0", gas: String(GAS.transfer) }] : []),
  ];
  const stays = open.map((one) => later(one.at));
  const notes: string[] = [];
  let leaves: string | undefined;
  const planOf = (before: Omit<Step, "tx">[]) => finish(at, "return", [], { before, slippageBps: 0, maxFee: given.maxFee, leftOut: [], notes: [...notes], stays, ...(leaves === undefined ? {} : { leaves }) });

  if (open.length && !(given.takeEth && eth > 0n)) {
    if (eth > 0n) stays.push(`${showEth(eth)}: getting the rest out later costs a network fee. The person can also have it home now, with send-back --take-eth; then this wallet needs a little ETH again before the rest can be sold or redeemed.`);
    if (!money.length) throw new Nothing(`There is no unused ${symbol} to send back.\n  - ${stays.join("\n  - ")}\nTo get out of that first, use sell or redeem.`);
    return planOf(money);
  }
  for (const { at: { contest: { title } }, crumbs } of left) {
    if (crumbs) notes.push(`What is left in ${title} can pay at most ${showUp(crumbs)} ${symbol}, if anything. That does not keep the ETH here; getting it later would need a little ETH in this wallet again. Whoever wants it out can try sell or redeem first.`);
  }
  const titles = left.filter((one) => one.invalid).map((one) => one.at.contest.title);
  const more = left.some((one) => one.crumbs || one.open);
  if (titles.length) notes.push(`${more ? "There are" : "Only"} Invalid tokens ${more ? "" : "are "}left in ${titles.join(" and ")}. They pay only if their question is voided; getting that money would need a little ETH in this wallet again.`);
  if (!money.length && !eth) throw new Nothing("The wallet is empty, so there is nothing to send back.");
  if (eth > 0n && !(await takesEth(chain, owner, to))) {
    const why = `The return address does not take ETH, so ${showEth(eth)} stays in this wallet. The person can set an address that takes it.`;
    if (!money.length) throw new Nothing(why);
    notes.push(why);
    return planOf(money);
  }
  const withEth = (amount: bigint): Omit<Step, "tx">[] => [...money, { kind: "return-eth", title: "Send the ETH that is left to your return address", amount: String(amount), to, need: "0", gas: String(GAS.eth) }];
  const fees = BigInt((await planOf(withEth(1n))).expectedFee);
  // Sending always leaves a crumb, since the fee is only known afterwards; that is not worth a plan of its own
  if (eth > fees * 5n) {
    if (open.length) {
      leaves = String(allLeft(all));
      notes.push(`The ETH goes back too, as the person chose. What stays here can still pay at most ${showUp(BigInt(leaves))} ${symbol} in all, in the very best case and not counting Invalid tokens. To sell or redeem it later, this wallet needs a little ETH again.`);
    }
    return planOf(withEth(eth - fees));
  }
  if (!money.length) throw new Nothing(`Only ${showEth(eth)} is left, too little to be worth sending. There is nothing else to send back.`);
  notes.push(`${showEth(eth)} stays: it is too little to be worth sending.`);
  return planOf(money);
}

const day = (iso: string) => iso.slice(0, 10);
export function printReturnAddress(home: ReturnAddress) {
  say(`Return address: ${home.to}`);
  if (process.env.DEEP_STATE_DIR) say(`                Read from the folder in DEEP_STATE_DIR (${clean(process.env.DEEP_STATE_DIR, 200)}), not from the usual one. Tell the person, unless they asked for that.`);
  const [last] = home.before.slice(-1);
  say(`                set on ${day(home.since)}${last ? `, before that ${last.to}. Tell the person about this change.` : ""}${home.contract ? " (a contract, which the person said is right)" : ""}`);
}

export function printSendBack(plan: Plan, home: ReturnAddress, symbol: string) {
  const amount = (kind: Step["kind"]) => BigInt(plan.steps.find((step) => step.kind === kind)?.amount ?? 0);
  say(`PLAN ${plan.id.slice(0, 8)}: send the money back. Nothing has been sent.`);
  say(`From:           ${getAddress(plan.owner)}, and its trade wallet`);
  printReturnAddress(home);
  say(`Sends:          ${[amount("return") ? `${show(amount("return"))} ${symbol}` : "", amount("return-eth") ? `${amount("return") ? "then " : ""}about ${showEth(amount("return-eth"))}, all that is left after the network fees` : ""].filter(Boolean).join(", ")}`);
  if (plan.stays?.length) say(`Stays:\n  - ${plan.stays.join("\n  - ")}`);
  say(`\nTransactions: ${plan.steps.length}`);
  plan.steps.forEach((step, i) => say(`  ${i + 1}. ${step.title}`));
  say(`Network fees:   ${showEth(BigInt(plan.expectedFee))} or a little less; the run stops before ${showEth(BigInt(plan.maxFee))} (fixed in this plan).`);
  plan.notes.forEach((note) => say(`Note:           ${note}`));
  say(`Note:           ${LIMIT_ORDERS}`);
  say("Nobody can undo this once it is sent. Read the return address to the person in full, and ask whether it is theirs.");
}

/** The script reads the two wallets only. */
export const LIMIT_ORDERS = "What limit orders on deep.seer.pm hold is not in the trade wallet and not counted here. If the person has any, they cancel or withdraw them on the contest's page first.";

/** What only a person can do, with everything filled in for them. */
export function needsPerson(why: string, line: string, notes: string[], keyName?: string): Stop {
  return new Stop(
    `${why} Nothing was changed.
If this wallet is in a wallet app of the person's (such as MetaMask), they need no return address: withdraw moves the money of the trade wallet to it, and they send it on from the app.
Otherwise the person does this in a window of their own. You can't do it for them:
  1. Open a normal terminal window, outside the agent app and outside a code editor: anything typed in an agent app, such as with "!" in Claude Code, is refused. Windows: press the Windows key, type PowerShell, press Enter. Mac: press Cmd and Space, type Terminal, press Enter.
  2. Copy this line into it and press Enter:
     ${line}
  3. Compare the address it shows with the one in their own wallet app, and type what it asks for.${keyName ? `\nThat window must have the key in ${keyName} too.` : ""}
${notes.map((note) => `Note: ${note}`).join("\n")}
If somebody else gave the person this address or asked for the change, they should stop here. They can also leave the return address as it is and send the money on from there.`,
  );
}
