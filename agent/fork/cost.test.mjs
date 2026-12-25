// What a plan says a trade costs, against what really happens on a private copy of Optimism: buying and
// selling again at once, and holding on until every result is what the person said.
import assert from 'node:assert/strict';
import { cpSync, existsSync, rmSync } from 'node:fs';
import test, { after, before, beforeEach } from 'node:test';
import { parseAbi } from 'viem';
import { answer, drop, numbersFrom, otherPerson, person, resolve, skip, startChain, startRelay, SUSDS, units } from './kit.mjs';
import { BUNDLES, KEY, N, ok, opts, REPOS, TOP } from './round3-kit.mjs';

const FACTORY = '0x1F98431c8aD98523631AE4a59f267346ea31F984';
const near = (says, really, what, most = 0.0051) => assert.ok(Math.abs(says - really) <= most, `${what}: the plan says ${says}, it was ${really}`);
/** The figure in a line of the plan; "less than 0.01" counts as 0. */
const figure = (out, pattern) => {
  const [, text] = new RegExp(`${pattern.source}(less than 0\\.01|about [\\d.]+) sUSDS`).exec(out) ?? assert.fail(`${pattern} is not in ${out}`);
  return text.startsWith('less') ? 0 : Number(text.slice(6));
};
const MARKET_VIEW = '336695ec9efbafd6322fb82eaadbcda02e38f348';
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const NOT_KNOWN = /Selling again: NOT KNOWN for this plan, because not every price could be read in time\. Before the person agrees, tell them plainly: what they would lose by selling again right away is not known, and it can be more than these trades can win\. A new plan in a minute may say it\./;
const ROUND_TRIP = /Selling again: making these trades and selling again right away costs /;

for (const contest of ['zcash-q4', 'round3']) {
  let chain, relay, me, snapshot;
  let tries = 0;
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
    await chain.fund(me.address, { susds: units(1000) });
    await chain.rpc('evm_mine');
  });
  const money = async (plan) => N((await chain.balance(SUSDS, me.address)) + (await chain.balance(SUSDS, plan.tradeWallet)));
  const numbers = async (probability) => me.file('numbers.csv', await numbersFrom(me, probability, contest));
  const buy = (limit, options) => me.plan(['plan', contest, 'numbers.csv', '--limit', String(limit)], options);
  /** The same, until the plan has its figure for selling again: a copy that is still fetching can be too slow for it. */
  const buyWithFigure = async (limit, before = () => {}) => {
    for (let i = 0; ; i++) {
      before();
      const made = await buy(limit);
      if (made.plan.roundTrip !== undefined || i === 4) return made;
    }
  };
  /** Does it, and takes it back again: the chain and the script's record are as before. */
  const tryOut = async (what) => {
    const [kept, at] = [`${me.folder}-kept${++tries}`, await chain.rpc('evm_snapshot')];
    if (existsSync(me.state)) cpSync(me.state, kept, { recursive: true });
    const result = await what();
    await chain.rpc('evm_revert', [at]);
    rmSync(me.state, { recursive: true, force: true });
    if (existsSync(kept)) cpSync(kept, me.state, { recursive: true });
    rmSync(kept, { recursive: true, force: true });
    return result;
  };
  const sellAll = async (plan) => {
    const before = await money(plan);
    ok(await me.run((await me.plan(['sell', contest])).file));
    return (await money(plan)) - before;
  };
  /** Buys and sells again for real, and gives what that lost against only selling what was held before. */
  const reallyLost = async ({ file, plan }, limit) => {
    const now = existsSync(me.state) && Object.values(plan.holdings).some((held) => BigInt(held) > 0n) ? await tryOut(() => sellAll(plan)) : 0;
    const before = await money(plan);
    ok(await me.run(file, limit));
    const paid = before - (await money(plan));
    return paid + now - (await tryOut(() => sellAll(plan)));
  };

  for (const [name, share, first, second] of [
    ['a few numbers, little money', 0.1, 10, 20],
    ['many numbers, much money', 0.8, 150, 400],
  ]) {
    test(`${contest}: buying and selling again costs what the plan says (${name}), also on top of what is held`, opts, async () => {
      let seed = 11;
      const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
      for (const limit of [first, second]) {
        await numbers(() => (random() < share ? (0.05 + 0.9 * random()).toFixed(2) : undefined));
        const made = await buyWithFigure(limit);
        const lost = await reallyLost(made, limit);
        near(N(made.plan.roundTrip), lost, `up to ${limit}, almost to the last digit`, 1e-4); // crumbs are not sold
        near(figure(made.out, ROUND_TRIP), lost, `up to ${limit}, as it is written`);
        assert.match(made.out, /right away costs .* sUSDS in all, at today's prices, without the network fees\./);
        console.log(`${contest}, up to ${limit}: said ${N(made.plan.roundTrip).toFixed(6)}, really ${lost.toFixed(6)}`);
      }
    });
  }

  test(`${contest}: the same after a change of mind, when the plan sells only a part of what is held`, opts, async () => {
    await numbers((i) => (i === 2 ? 0.95 : undefined));
    ok(await me.run((await buy(300)).file, 300));
    let partly = 0;
    for (const number of contest === 'round3' ? [0.785, 0.784, 0.77] : [0.9, 0.7, 0.45]) {
      await tryOut(async () => {
        await numbers((i) => (i === 2 ? number : undefined));
        const made = await buyWithFigure(300);
        const [market] = made.plan.steps.flatMap((step) => step.markets ?? []).filter((one) => one.probability !== undefined);
        const lost = await reallyLost(made, 300);
        const wanted = market.tokens[contest === 'round3' ? 1 : 0];
        if ((await chain.balance(wanted, made.plan.tradeWallet)) > units(1) && market.legs.some((leg) => leg.action === 'sell')) partly++;
        // With the other side bought, what is held can make whole sets again: then nothing is lost, and more comes back
        near(N(made.plan.roundTrip), Math.max(0, lost), `to ${number}`, 1e-4);
        console.log(`${contest}, to ${number}: said ${N(made.plan.roundTrip).toFixed(6)}, really ${lost.toFixed(6)}; ${market.legs.map((leg) => `${leg.action ?? leg.do} ${leg.side ?? ''}`).join(', ')}`);
      });
    }
    assert.ok(partly > 0, 'a part was sold and a part was kept');
  });

  test(`${contest}: a price that can't be read leaves the round trip open, in plain words, and the plan stays good`, opts, async () => {
    await numbers((i) => (i === 3 ? 0.9 : undefined));
    let [asked, allowed] = [0, Infinity];
    // Not an error that is asked again for seconds: the time limit of the figure would hide what is tested here
    relay.on.eth_call = async (params, forward, { id }) =>
      !/c6a5026a/.test(JSON.stringify(params)) || ++asked < allowed ? forward() : { jsonrpc: '2.0', id, error: { code: -32000, message: 'busy' } };
    const good = await buyWithFigure(20, () => (asked = 0));
    assert.match(good.out, ROUND_TRIP);
    [asked, allowed] = [0, asked]; // the last question a plan asks is about selling again
    await chain.rpc('evm_mine');
    const { file, out, plan } = await buy(20);
    assert.ok(asked >= allowed, 'something was refused');
    assert.match(out, NOT_KNOWN);
    assert.doesNotMatch(out, /Take care: |NaN|undefined/);
    assert.equal(plan.roundTrip, undefined);
    assert.deepEqual(plan.steps.map((step) => step.tx), good.plan.steps.map((step) => step.tx));
    relay.reset();
    ok(await me.run(file, 20));
  });

  test(`${contest}: a node that never answers the last questions: the plan comes all the same, without that figure`, { ...opts, timeout: 150_000 }, async () => {
    await numbers((i) => (i === 3 ? 0.9 : undefined));
    let [asked, allowed] = [0, Infinity];
    relay.on.eth_call = async (params, forward) => (!/c6a5026a/.test(JSON.stringify(params)) || ++asked < allowed ? forward() : new Promise(() => {}));
    const good = await buyWithFigure(20, () => (asked = 0));
    [asked, allowed] = [0, asked];
    await chain.rpc('evm_mine');
    const start = Date.now();
    const { file, out, plan } = await buy(20);
    const seconds = (Date.now() - start) / 1000;
    assert.ok(asked >= allowed, 'something was never answered');
    assert.ok(seconds < 49, `it took ${seconds} s`);
    assert.match(out, NOT_KNOWN);
    assert.match(out, /To carry it out, after the person said yes:/);
    assert.deepEqual(plan.steps.map((step) => step.tx), good.plan.steps.map((step) => step.tx));
    relay.reset();
    ok(await me.run(file, 20));
  });

  test(`${contest}: a node that takes long over the plan itself still gives the figure`, { ...opts, timeout: 180_000 }, async () => {
    await numbers((i) => (i === 3 ? 0.9 : undefined));
    await buyWithFigure(20);
    const start = Date.now();
    relay.on.eth_chainId = async (_, forward) => (await wait(10_000), forward());
    let blocks = 0;
    relay.on.eth_getBlockByNumber = async (_, forward) => (blocks++ || (await wait(9_000)), forward());
    const { out } = await buy(20);
    assert.ok(Date.now() - start > 19_000, 'the node was slow');
    assert.match(out, ROUND_TRIP);
  });

  test(`${contest}: a plan reads the markets once, and again only if the node was before the last transaction`, opts, async () => {
    await numbers((i) => (i === 3 ? 0.9 : undefined));
    // The chain copy has all of it by then, so no command has to be repeated while they are counted
    await buy(20);
    let views = 0;
    relay.on.eth_call = (params, forward) => ((views += params[0].data.includes(MARKET_VIEW)), forward());
    const { file } = await buy(20);
    const [once] = [views, (views = 0)];
    await me.deep(['positions', contest, '--key-env', 'MY_KEY']);
    assert.ok(once > 0);
    assert.equal(once, views, 'as often as a command that only looks');
    ok(await me.run(file, 20));

    // The first answer comes from a node that is still before the trade
    await numbers((i) => (i === 3 ? 0.9 : i === 5 ? 0.9 : undefined));
    const latest = Number(await chain.rpc('eth_blockNumber'));
    let blocks = 0;
    relay.on.eth_getBlockByNumber = async (_, forward, { id }) => (blocks++ ? forward() : { jsonrpc: '2.0', id, result: await chain.rpc('eth_getBlockByNumber', [`0x${(latest - 1).toString(16)}`, false]) });
    views = 0;
    const { out, plan } = await buy(40);
    assert.equal(views, 2 * once);
    assert.doesNotMatch(out, /no record of/);
    assert.ok(Number(plan.block) >= latest);
  });

  test(`${contest}: a node that gives a call little gas: prices that didn't fit in it are asked for again, one by one`, opts, async () => {
    await numbers((i) => (i % 4 === 1 ? 0.95 : undefined));
    const made = await buy(300);
    ok(await me.run(made.file, 300));
    const usual = await me.plan(['sell', contest]);
    let alone = 0;
    let shared = 0;
    relay.on.eth_call = async (params, forward) => {
      const isPrice = /c6a5026a/.test(JSON.stringify(params));
      if (params[0].gas) alone += isPrice;
      else if (isPrice) {
        shared++;
        params[0].gas = '0x493e0'; // 300,000: less than the prices in one call need together
      }
      return forward();
    };
    const again = await me.plan(['sell', contest]);
    assert.ok(shared > 0 && alone > 0, `${shared} calls, and ${alone} prices asked alone`);
    assert.deepEqual(again.plan.steps.map((step) => step.tx), usual.plan.steps.map((step) => step.tx));
    assert.deepEqual(again.plan.leftOut, usual.plan.leftOut);
  });

  test(`${contest}: when selling again costs more than the numbers can win, one sentence says so`, opts, async () => {
    const BEST = contest === 'round3' ? /Take care: {5}selling again before the results would cost more than your numbers can win, even if they are all exactly right\./ : /Take care: {5}selling again before the results would cost more than these trades can win, even if every answer goes your way\./;
    const AVERAGE = /Take care: {5}selling again before the results would cost more than these trades win on average, even if your numbers are right\./;
    await numbers((i) => (i === 2 ? 0.9 : undefined));
    for (const [limit, says] of contest === 'round3' ? [[20, undefined], [400, BEST]] : [[20, undefined], [100, AVERAGE], [900, BEST]]) {
      const { out, plan } = await buy(limit);
      const win = figure(out, contest === 'round3' ? /these trades win / : says === AVERAGE ? /these trades win / : /They win /);
      const lost = N(plan.roundTrip);
      if (says) assert.match(out, says);
      else assert.doesNotMatch(out, /Take care: /);
      assert.equal(out.match(/Take care: /g)?.length ?? 0, says ? 1 : 0);
      assert.equal(lost > win, !!says, `${limit}: ${lost} against ${win}`);
    }
  });

  test(`${contest}: with every result as good as it can be for the numbers, that is what the trades win`, opts, async () => {
    const mine = contest === 'round3' ? { 1: 0.9, 2: 0.1, 40: 0.35, 67: 0.5 } : { 1: 0.9, 2: 0.1, 20: 0.6 };
    await numbers((i) => mine[i]);
    const { file, out, plan } = await buy(60);
    const before = await money(plan);
    ok(await me.run(file, 60));
    const own = plan.steps.flatMap((step) => step.markets ?? []).filter((market) => market.probability !== undefined);
    assert.equal(own.length, Object.keys(mine).length);
    const redeem = async () => ok(await me.run((await me.plan(['redeem', contest])).file));
    if (contest === 'round3') {
      for (const market of own) await answer(chain, market.market, BigInt(Math.round(market.probability * 100)) * 10n ** 18n);
      const sizes = BUNDLES.map(({ tokens }) => tokens.length - 1);
      for (const [i, { id }] of BUNDLES.entries()) await answer(chain, id, (1n << BigInt(sizes[i])) - 1n);
      await answer(chain, TOP, sizes.map(BigInt));
      await resolve(chain, [...own.map(({ market }) => market), ...BUNDLES.map(({ id }) => id), TOP]);
      await redeem();
      assert.match((await me.deep(['redeem', contest, ...KEY])).out, /NOTHING TO DO/, 'one redeem took all three levels');
      const won = (await money(plan)) - before;
      near(figure(out, /On your numbers: these trades win /), won, 'if every number is exactly right');
      console.log('round3, won:', won);
    } else {
      // The better answer for each: Yes where Yes is held. The first outcome is number 0
      for (const { market, tokens } of own) {
        const [yes, no] = await Promise.all(tokens.slice(0, 2).map((token) => chain.balance(token, plan.tradeWallet)));
        await answer(chain, market, yes > no ? 0n : 1n);
      }
      await resolve(chain, own.map(({ market }) => market));
      await redeem();
      const won = (await money(plan)) - before;
      near(figure(out, /They win /), won, 'if every answer goes their way');
      console.log('zcash-q4, won:', won);
    }
  });
}

test('zcash-q4: a part of one holding sold and another market bought: selling the rest again counts from the price after the first sale', opts, async (t) => {
  const chain = await startChain();
  const me = person(chain.url);
  t.after(() => (me.clean(), chain.stop()));
  await chain.fund(me.address, { susds: units(1000) });
  const plan = async (mine, limit) => {
    me.file('numbers.csv', await numbersFrom(me, (i) => mine[i]));
    return me.plan(['plan', 'zcash-q4', 'numbers.csv', '--limit', String(limit)]);
  };
  const money = async ({ tradeWallet }) => N((await chain.balance(SUSDS, me.address)) + (await chain.balance(SUSDS, tradeWallet)));
  const first = await plan({ 2: 0.95 }, 300);
  ok(await me.run(first.file, 300));
  const [yes, no] = first.plan.steps.at(-1).markets[0].tokens;
  // Somebody else makes No dear, so only the sale of Yes is left to do there
  const other = await otherPerson(chain, 5000);
  await other.buyTo(no, 0.35);
  const second = await plan({ 2: 0.7, 5: 0.9 }, 600);
  const [sale] = second.plan.steps.flatMap((step) => step.markets ?? []);
  assert.deepEqual(sale.legs.map((leg) => [leg.action, leg.side]), [['sell', 'YES']]);
  const sellAll = async () => {
    const before = await money(first.plan);
    ok(await me.run((await me.plan(['sell', 'zcash-q4'])).file));
    return (await money(first.plan)) - before;
  };
  const kept = `${me.folder}-kept`;
  cpSync(me.state, kept, { recursive: true });
  const at = await chain.rpc('evm_snapshot');
  const now = await sellAll();
  await chain.rpc('evm_revert', [at]);
  rmSync(me.state, { recursive: true });
  cpSync(kept, me.state, { recursive: true });
  rmSync(kept, { recursive: true });
  const before = await money(first.plan);
  ok(await me.run(second.file, 600));
  assert.ok((await chain.balance(yes, first.plan.tradeWallet)) > units(10), 'a part is kept');
  const lost = before - (await money(first.plan)) + now - (await sellAll());
  assert.ok(lost > 1, `enough to see: ${lost}`);
  near(N(second.plan.roundTrip), lost, 'selling again', 1e-4);
  console.log(`a part sold: said ${N(second.plan.roundTrip).toFixed(6)}, really ${lost.toFixed(6)}`);
  other.clean();
});

test('round3: the trading cost of a plan is what its trades lose against the prices before them', opts, async (t) => {
  const chain = await startChain({ contest: 'round3' });
  const me = person(chain.url);
  t.after(() => (me.clean(), chain.stop()));
  await chain.fund(me.address, { susds: units(500) });
  me.file('numbers.csv', await numbersFrom(me, (i) => (i % 7 === 2 ? 0.95 : undefined), 'round3'));
  const { file, out, plan } = await me.plan(['plan', 'round3', 'numbers.csv', '--limit', '300']);
  const own = plan.steps.flatMap((step) => step.markets ?? []).filter((market) => market.probability !== undefined);
  assert.equal(own.length, 14);
  const abi = parseAbi(['function getPool(address,address,uint24) view returns (address)', 'function slot0() view returns (uint160,int24,uint16,uint16,uint16,uint8,bool)']);
  const priceOf = async (token, money) => {
    const pool = await chain.client.readContract({ address: FACTORY, abi, functionName: 'getPool', args: [token, money, 100] });
    const [root] = await chain.client.readContract({ address: pool, abi, functionName: 'slot0' });
    const price = (Number(root) / 2 ** 96) ** 2;
    return token.toLowerCase() < money.toLowerCase() ? price : 1 / price;
  };
  const moneyOf = ({ market }) => REPOS.find(({ id }) => id.toLowerCase() === market.toLowerCase()).money;
  const prices = await Promise.all(own.map((market) => Promise.all(market.tokens.slice(0, 2).map((token) => priceOf(token, moneyOf(market))))));
  ok(await me.run(file, 300));
  const each = N(plan.steps.reduce((sum, step) => sum + BigInt(step.need), 0n)); // of its own token, for every repository
  let lost = 0;
  for (const [i, market] of own.entries()) {
    const [down, up, sets, left] = await Promise.all([...market.tokens, moneyOf(market)].map(async (token) => N(await chain.balance(token, plan.tradeWallet))));
    // Against making the sets and trading nothing: what went out and came in, at the prices before
    lost += (sets - down) * prices[i][0] + (sets - up) * prices[i][1] - (left - (each - sets));
  }
  assert.ok(lost / 98 > 0.1, 'enough to see');
  near(figure(out, /Trading cost:  /), lost / 98, 'the trading cost');
});

test('round3: a sale with a price that can\'t be read stops: one repository decides what all the others bring back', opts, async (t) => {
  const chain = await startChain({ contest: 'round3' });
  const relay = await startRelay(chain.url);
  const me = person(relay.url);
  t.after(() => (me.clean(), relay.stop(), chain.stop()));
  await chain.fund(me.address, { susds: units(100) });
  me.file('numbers.csv', await numbersFrom(me, (i) => (i === 3 ? 0.6 : undefined), 'round3'));
  const { file } = await me.plan(['plan', 'round3', 'numbers.csv', '--limit', '50']);
  ok(await me.run(file, 50));
  relay.on.eth_call = async (params, forward, { id }) =>
    /c6a5026a/.test(JSON.stringify(params)) ? { jsonrpc: '2.0', id, error: { code: -32005, message: 'too many requests' } } : forward();
  const { code, out } = await me.deep(['sell', 'round3', '--out', 'none.json', ...KEY]);
  assert.notEqual(code, 0);
  assert.match(out, /1 repository could not be priced, and a sale without it could bring back next to nothing\. Nothing was planned\./);
  assert.ok(!existsSync(`${me.folder}/none.json`));
  relay.reset();
  const small = await me.plan(['sell', 'round3']);
  assert.doesNotMatch(small.out, /far less than today's value/);
  ok(await me.run(small.file));
});

test('round3: a price the node never gives takes no other repository with it', opts, async (t) => {
  const chain = await startChain({ contest: 'round3' });
  const relay = await startRelay(chain.url);
  const me = person(relay.url);
  t.after(() => (me.clean(), relay.stop(), chain.stop()));
  await chain.fund(me.address, { susds: units(100) });
  me.file('numbers.csv', await numbersFrom(me, (i) => (i < 12 ? 0.6 : undefined), 'round3'));
  const plan = ['plan', 'round3', 'numbers.csv', '--limit', '50'];
  const whole = await me.plan(plan);
  const all = whole.plan.steps.flatMap(({ markets }) => markets ?? []).filter(({ probability }) => probability !== undefined);
  assert.ok(all.length > 8, `${all.length} repositories`);
  assert.equal(whole.plan.leftOut.length, 0);
  const [bad] = all.slice(5);
  const tokens = bad.tokens.slice(0, 2).map((token) => token.slice(2).toLowerCase());
  let [shared, cut] = [0, 0];
  relay.on.eth_call = async (params, forward) => {
    const data = JSON.stringify(params).toLowerCase();
    if (!data.includes('c6a5026a') || !tokens.some((token) => data.includes(token))) return forward();
    cut++;
    if (data.split('c6a5026a').length > 2) shared++;
    throw drop;
  };
  const { plan: rest, out } = await me.plan(plan);
  assert.ok(shared, 'its price was asked for together with others');
  assert.equal(rest.leftOut.length, 1, out);
  assert.ok(rest.leftOut[0].startsWith(`${bad.project}: its price could not be read`), rest.leftOut[0]);
  assert.equal(rest.steps.flatMap(({ markets }) => markets ?? []).filter(({ probability }) => probability !== undefined).length, all.length - 1);
  console.log(`${cut} requests cut, ${shared} of them with others in them`);
});
