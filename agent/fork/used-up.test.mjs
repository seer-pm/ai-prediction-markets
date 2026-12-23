// Pools without money at their price, on a private copy of Optimism: one that a purchase took to its end
// still buys its tokens back, and one that never had any does not.
import assert from 'node:assert/strict';
import test, { after, before, beforeEach } from 'node:test';
import { encodeAbiParameters, keccak256, parseAbi } from 'viem';
import { numbersFrom, otherPerson, person, poolsOf, skip, startChain, startRelay, SUSDS, units } from './kit.mjs';
import { BUNDLES, KEY, N, ok, opts, REPOS, TOP } from './round3-kit.mjs';

const near = (says, really, what, most = 1e-4) => assert.ok(Math.abs(says - really) <= most, `${what}: the plan says ${says}, it was ${really}`);
const bitmapAbi = parseAbi(['function tickBitmap(int16) view returns (uint256)']);
const slotOf = (type, key, slot) => keccak256(encodeAbiParameters([{ type }, { type: 'uint256' }], [key, slot]));
const word = (n) => `0x${BigInt(n).toString(16).padStart(64, '0')}`;

for (const contest of ['zcash-q4', 'round3']) {
  let chain, relay, me, snapshot;
  before(async () => {
    if (skip) return;
    chain = await startChain({ contest });
    relay = await startRelay(chain.url);
    snapshot = await chain.rpc('evm_snapshot');
  });
  after(() => (relay?.stop(), chain?.stop()));
  beforeEach(async () => {
    if (skip) return;
    relay.reset();
    await chain.rpc('evm_revert', [snapshot]);
    snapshot = await chain.rpc('evm_snapshot');
    me = person(relay.url);
    await chain.fund(me.address, { susds: units(3000) });
    await chain.rpc('evm_mine');
  });
  const isRound3 = contest === 'round3';
  const money = async ({ tradeWallet }) => N((await chain.balance(SUSDS, me.address)) + (await chain.balance(SUSDS, tradeWallet)));
  const buy = async (mine, limit) => {
    me.file('numbers.csv', await numbersFrom(me, (i) => mine[i], contest));
    // On a busy computer the figure for selling again can come too late; it says so then
    let made;
    for (let i = 0; i < 3 && made?.plan.roundTrip === undefined; i++) made = await me.plan(['plan', contest, 'numbers.csv', '--limit', String(limit)]);
    return made;
  };
  const sell = () => me.plan(['sell', contest]);
  // The side with the thinner pool: Yes, and Down
  const sure = isRound3 ? [0.01, 0.015] : [0.99, 0.985];
  const likely = isRound3 ? 0.1 : 0.9;
  /** The first market a plan trades in, the token it buys there, and what that is paid in. */
  const tradedIn = ({ steps }) => {
    const market = steps.flatMap((step) => step.markets ?? []).find(({ probability }) => probability !== undefined);
    return { market, token: market.tokens[0], other: market.tokens[1], own: isRound3 ? REPOS.find(({ id }) => id.toLowerCase() === market.market.toLowerCase()).money : SUSDS };
  };
  const poolOf = async (token, own) => (await poolsOf(chain, token, own)).find(({ fee }) => fee === 100);
  /** Somebody else, with this market's money. */
  const stranger = async (own, amount) => {
    const other = await otherPerson(chain, amount + 100);
    if (isRound3) {
      const { bundle } = REPOS.find(({ money }) => money === own);
      await other.mint(TOP, amount);
      await other.mint(BUNDLES[bundle].id, amount, BUNDLES[bundle].money);
    }
    return other;
  };

  test(`${contest}: a purchase that uses up its pool can be sold again, for what the plan says`, opts, async () => {
    // Twice: once from nothing, and once on top of tokens held already
    let paid = 0;
    let used = 0;
    for (const [mine, limit] of [[{ 16: sure[0] }, isRound3 ? 1200 : 300], [{ 16: sure[0], 5: sure[1] }, isRound3 ? 2600 : 600]]) {
      const now = paid ? await tryOut(async () => await sold()) : 0;
      const made = await buy(mine, limit);
      // Only a price above 1 is explained, and always when one is shown
      const prices = made.plan.steps.flatMap((step) => step.markets ?? []).flatMap(({ legs }) => legs).filter((leg) => leg.do === 'swap').flatMap((leg) => [leg.priceBefore, leg.priceAfter]);
      assert.equal(/A price above 1 is only where a pool stands/.test(made.out), prices.some((price) => price > 1));
      const start = await money(made.plan);
      ok(await me.run(made.file, limit));
      const { token, own } = tradedIn(made.plan);
      if ((await poolOf(token, own)).liquidity === 0) used++;
      paid = start - (await money(made.plan));
      const back = await tryOut(sold);
      console.log(`${contest}, up to ${limit}: said ${N(made.plan.roundTrip).toFixed(4)}, really ${(paid + now - back).toFixed(4)}`);
      assert.ok(back > 10, `something comes back: ${back}`);
      near(N(made.plan.roundTrip), paid + now - back, `up to ${limit}`);
    }
    assert.ok(used > 0, 'a pool was used up');
  });
  const sold = async () => {
    const { file, plan, out } = await sell();
    assert.doesNotMatch(out, /no pool takes/);
    const before = await money(plan);
    ok(await me.run(file));
    return (await money(plan)) - before;
  };
  /** Does it, and puts the chain back. The script's record goes to a folder of its own. */
  const tryOut = async (what) => {
    const at = await chain.rpc('evm_snapshot');
    const put = me.keep();
    const result = await what();
    await chain.rpc('evm_revert', [at]);
    put();
    await chain.rpc('evm_mine');
    return result;
  };

  for (const [name, price] of [['to its end', 1.05], ['and its price ran on far past that', 1e8]]) {
    test(`${contest}: somebody else buys a pool ${name}: what is held there can still be sold`, opts, async () => {
      const made = await buy({ 16: likely }, isRound3 ? 200 : 40);
      ok(await me.run(made.file, isRound3 ? 200 : 40));
      const { token, own, market } = tradedIn(made.plan);
      const usual = (await sell()).plan;
      const priceOf = (plan) => plan.steps.flatMap((step) => step.markets ?? []).find((one) => one.market === market.market).legs.find((leg) => leg.do === 'swap');
      const other = await stranger(own, 2000);
      if (price > 2) await chain.warm((await poolOf(token, own)).pool, token.toLowerCase() < own.toLowerCase());
      await other.buyTo(token, price, 2000, own);
      const pool = await poolOf(token, own);
      assert.equal(pool.liquidity, 0);
      near(pool.price / price, 1, 'where the price stands');

      const held = await chain.balance(token, made.plan.tradeWallet);
      const { file, plan, out } = await sell();
      assert.doesNotMatch(out, /no pool takes/);
      const [then, now] = [priceOf(usual), priceOf(plan)];
      assert.ok(BigInt(now.out) > BigInt(then.out), 'a dearer token brings more');
      assert.ok(now.priceBefore > then.priceBefore && now.priceBefore < 1.01, `priced from the end of the pool: ${now.priceBefore}`);
      const start = await money(plan);
      ok(await me.run(file));
      assert.ok((await chain.balance(token, plan.tradeWallet)) * 1000n < held, 'sold');
      if (!isRound3) near((await money(plan)) - start, N(now.out), 'what it brings');
      const shown = await me.deep(['contest', contest]);
      assert.doesNotMatch(shown.out, /\d{4,}(\.\d+)?%|Infinity|NaN/);
      other.clean();
    });
  }

  test(`${contest}: a pool that never had money is none, also when somebody sends it tokens`, opts, async () => {
    const made = await buy({ 16: likely }, isRound3 ? 200 : 40);
    ok(await me.run(made.file, isRound3 ? 200 : 40));
    const { token, other, own, market } = tradedIn(made.plan);
    for (const one of [token, other]) {
      const { pool } = await poolOf(one, own);
      // As on the day it was made: no liquidity, no price step in use, no tokens
      const words = Array.from({ length: 700 }, (_, i) => i - 350);
      const used = await Promise.all(words.map((w) => chain.client.readContract({ address: pool, abi: bitmapAbi, functionName: 'tickBitmap', args: [w] })));
      assert.ok(used.some((bits) => bits > 0n));
      for (const [i, bits] of used.entries()) if (bits) await chain.rpc('anvil_setStorageAt', [pool, slotOf('int16', words[i], 6n), word(0)]);
      await chain.rpc('anvil_setStorageAt', [pool, word(4), word(0)]);
      for (const inside of [one, own]) await chain.rpc('anvil_dealERC20', [pool, inside, '0x0']);
    }
    for (const gift of [0n, units(50)]) {
      if (gift) {
        const { pool } = await poolOf(token, own);
        await chain.warm(pool, true);
        await chain.warm(pool, false);
        for (const inside of [token, own]) await chain.rpc('anvil_dealERC20', [pool, inside, `0x${gift.toString(16)}`]);
      }
      await chain.rpc('evm_mine');
      const shown = await me.deep(['contest', contest]);
      assert.ok(shown.out.includes(`1 market without a pool: ${market.project}`), shown.out.slice(-600));
      const again = await me.deep(['plan', contest, 'numbers.csv', '--limit', '500', '--out', `again${gift}.json`, ...KEY]);
      assert.notEqual(again.code, 0, again.out);
      const { code, out } = await me.deep(['sell', contest, '--project', market.project, '--out', `none${gift}.json`, ...KEY]);
      assert.notEqual(code, 0);
      assert.match(out, /Nothing can be sold now\.\n {2}- .*: no pool takes what you hold/);
    }
  });
}
