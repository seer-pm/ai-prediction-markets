// What the script promises, tried in Round 3 on a private copy of Optimism. Everything about money is
// read from the chain: what left the person's own wallet, and what sits unused in the trade wallet.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { answer, call, drop, otherPerson, poolsOf, ROUTER, SUSDS, SWAP, units, wait } from './kit.mjs';
import { BUNDLES, KEY, N, ok, opts, REPOS, round3, TOP, TOP_INVALID } from './round3-kit.mjs';

const at = round3();
const LIMIT = 20;
const UP = 1; // the place of the Up token: Down, Up, Invalid
const NUMBERS = { 0: 0.95, 33: 0.2, 66: 0.95 }; // one repository in each bundle
const within = (amount, limit, what) => assert.ok(amount <= limit, `${amount} ${what}, with a limit of ${limit}`);
const marketsOf = (plan) => plan.steps.flatMap((step) => step.markets ?? []);
const reposOf = (plan) => marketsOf(plan).filter(({ market }) => market !== TOP && !BUNDLES.some(({ id }) => id === market));
const tryPlan = (limit, name, more = []) => at.me.deep(['plan', 'round3', 'numbers.csv', '--limit', String(limit), ...KEY, '--out', name, ...more]);
const elsewhere = () => ({ env: { DEEP_STATE_DIR: join(at.me.folder, 'other-computer') } });
const fromTradeWallet = (plan, calls) => at.chain.as(at.me.address, plan.tradeWallet, call('batchExecute', [calls]));
const DEAD = '0x000000000000000000000000000000000000dEaD';
/** Buys for the limit. */
async function bought(map = NUMBERS) {
  at.numbers(map);
  const { file, plan } = await at.buy(LIMIT);
  ok(await at.me.run(file, LIMIT));
  return plan;
}
/** Does something once, just before the `n`th transaction goes out. */
const beforeSending = (n, what) => {
  const seen = new Set();
  at.relay.on.eth_sendRawTransaction = async ([raw], forward) => {
    if (!seen.has(raw) && seen.add(raw).size === n) await what();
    return forward();
  };
};
const refusedSafely = async (result, pattern) => {
  assert.equal(result.code, 1, result.out);
  assert.match(result.out, pattern);
  assert.deepEqual(await at.sent(), [], 'nothing was sent');
};

// --- joining takes what is really there -----------------------------------------------------------------

test('join: tokens from a stranger come along, are shown, and do not count as money of the person', opts, async () => {
  const plan = await bought();
  const other = await at.neighbour(0, 5);
  const give = (token) => other.send(token, call('transfer', [plan.tradeWallet, units(5)]));
  // Five whole sets of Bundle A, and five of the other two bundles. Without the last token of the top
  // level they can't come back, and the plan says so
  for (const token of [...BUNDLES[0].tokens, BUNDLES[1].money, BUNDLES[2].money]) await give(token);
  const without = await at.sell();
  assert.match(without.out, /only [\d.]+ of the Invalid token that belongs with them/);
  assert.ok(N(without.plan.back.about) < LIMIT);
  await at.chain.rpc('evm_mine');
  const sale = without;
  await give(TOP_INVALID);
  const result = await at.me.run(sale.file);
  ok(result);
  const back = N(await at.chain.balance(SUSDS, plan.tradeWallet));
  assert.ok(back > N(sale.plan.back.about) + 4.9, `${back} came back; planned were ${N(sale.plan.back.about)}`);
  const [, turned, planned] = [...result.out.matchAll(/It turned ([\d.]+) of each token back; the plan expected about ([\d.]+)/g)].at(-1);
  assert.ok(turned - planned > 4.9, result.out);
  // More came back than went in. That gives no room for more than the limit
  assert.match(result.out, /Net sUSDS in this contest now: 0/);
  let before = back;
  for (let i = 0; i < 3; i++) {
    if ((await tryPlan(LIMIT, `more${i}.json`)).code) break;
    ok(await at.me.run(`more${i}.json`, LIMIT));
    within(before - N(await at.chain.balance(SUSDS, plan.tradeWallet)), LIMIT, 'went in again');
  }
  within(await at.left(), LIMIT, 'left the wallet');
  other.clean();
});

test('join: a stranger sends tokens of one repository only: nothing changes', opts, async () => {
  const plan = await bought();
  const sale = await at.sell();
  const other = await at.neighbour(0, 5);
  await other.send(REPOS[0].money, call('transfer', [plan.tradeWallet, units(5)]));
  ok(await at.me.run(sale.file));
  const back = N(await at.chain.balance(SUSDS, plan.tradeWallet));
  assert.ok(Math.abs(back - N(sale.plan.back.about)) < 0.001, `${back}`);
  other.clean();
});

for (const [when, n] of [['between plan and run', 0], ['after the sales, just before a bundle is joined', 2], ['after the bundles, just before the last step', 5]]) {
  test(`join: another tab takes tokens away ${when}: it stops, and a new plan brings back the rest`, opts, async () => {
    const plan = await bought();
    const sale = await at.sell();
    const token = n === 5 ? BUNDLES[0].money : BUNDLES[0].tokens[10];
    const take = async () => {
      const receipt = await fromTradeWallet(plan, [{ to: token, data: call('transfer', [DEAD, units(5)]) }]);
      assert.equal(receipt.status, 'success');
    };
    if (n) beforeSending(n - 1, take);
    else await take();
    const result = await at.me.run(sale.file);
    assert.equal(result.code, 1, result.out);
    at.relay.reset();
    await at.chain.rpc('evm_mine');
    ok(await at.me.run((await at.sell()).file));
    const back = N(await at.chain.balance(SUSDS, plan.tradeWallet));
    assert.ok(back > 14.5 && back < 15.1, `${back} came back`);
    const { out } = await at.me.deep(['positions', 'round3', ...KEY]);
    // Tokens left without the script, so it does not claim to know; and the next trade asks
    assert.match(out, /The script's record does not explain these positions/);
    const next = await tryPlan(LIMIT, 'next.json');
    const really = await at.inContest(plan);
    if (n) {
      // The other tab used the number of this run's transaction, and the node can't say what became of that
      assert.match(next.out, /An earlier transaction can't be accounted for[^]*--already-spent <amount>/);
    } else {
      const figure = Number(/history, ([\d.]+) sUSDS net/.exec(next.out)?.[1]);
      assert.ok(Math.abs(figure - really) < 0.001, `it says ${figure}, and ${really} is in: ${next.out}`);
    }
    // The person's figure settles it, and the limit counts from there
    const { plan: more } = await at.buy(LIMIT, { more: ['--already-spent', really.toFixed(4)] });
    const adds = more.steps.reduce((sum, step) => sum + N(BigInt(step.need)), 0);
    assert.ok(adds > 0 && adds + really <= LIMIT + 0.001, `${really} is in, and ${adds} is added`);
  });
}

test('join: another tab sells and joins everything itself in between: nothing is counted twice', opts, async () => {
  const plan = await bought();
  const sale = await at.sell();
  // The same five transactions, not by the script
  for (const { tx } of sale.plan.steps) assert.equal((await at.chain.as(at.me.address, tx.to, tx.data)).status, 'success');
  assert.equal((await at.me.run(sale.file)).code, 1);
  const inside = await at.inContest(plan);
  const next = await tryPlan(LIMIT, 'next.json');
  if (!next.code) ok(await at.me.run('next.json', LIMIT));
  within(await at.left(), LIMIT, 'left the wallet');
  within(await at.inContest(plan), LIMIT + inside, 'is in the contest');
});

// --- the limit -------------------------------------------------------------------------------------------

test('limit: it holds over several runs, and with a sale in between', opts, async () => {
  const plan = await bought();
  const most = async () => { within(await at.left(), LIMIT, 'left the wallet'); within(await at.inContest(plan), LIMIT, 'is in the contest'); };
  await most();
  for (let round = 0; round < 2; round++) {
    const next = await tryPlan(LIMIT, `again${round}.json`);
    if (!next.code) ok(await at.me.run(`again${round}.json`, LIMIT));
    await most();
    if (!round) ok(await at.me.run((await at.sell()).file));
  }
  at.numbers({ 1: 0.95, 34: 0.95 });
  const other = await tryPlan(LIMIT, 'other.json');
  if (!other.code) ok(await at.me.run('other.json', LIMIT));
  await most();
  const high = await at.buy(100);
  assert.match((await at.me.run(high.file, LIMIT)).out, /over the limit/);
});

for (const moment of ['eth_estimateGas', 'eth_sendRawTransaction']) {
  test(`limit: two computers at once stay inside it together (at ${moment})`, opts, async () => {
    at.numbers({ 0: 0.95 });
    const first = await at.buy(5);
    ok(await at.chain.as(at.me.address, first.plan.steps[0].tx.to, first.plan.steps[0].tx.data).then(({ status }) => ({ code: status === 'success' ? 0 : 1 })));
    await at.chain.rpc('anvil_dealERC20', [first.plan.tradeWallet, SUSDS, `0x${units(50).toString(16)}`]);
    await at.chain.rpc('evm_mine');
    const a = await at.buy(5, { more: ['--slippage', '5'] });
    await at.chain.rpc('evm_mine');
    const b = await at.buy(5, { more: ['--slippage', '5'], ...elsewhere() });
    let other;
    at.relay.on[moment] = async (_, forward) => {
      other ??= at.me.deep(['run', a.file, '--confirm', '--limit', '5', ...KEY], { rpc: at.chain.url });
      await other;
      return forward();
    };
    await at.me.run(b.file, 5, elsewhere());
    ok(await other);
    within(await at.left(), 5, 'left the wallet');
    within(50 + (await at.inContest(first.plan)), 5, 'is in the contest');
  });
}

test('limit: a lost record is missed, and the figure from the chain is right', opts, async () => {
  const plan = await bought();
  ok(await at.me.run((await at.sell()).file));
  const lost = await at.inContest(plan);
  assert.ok(lost > 0.01);
  rmSync(at.me.state, { recursive: true });
  const refused = await tryPlan(LIMIT, 'again.json');
  assert.equal(refused.code, 1, refused.out);
  assert.match(refused.out, /--already-spent/);
  const figure = Number(/history, ([\d.]+) sUSDS net/.exec(refused.out)[1]);
  assert.ok(Math.abs(figure - lost) < 0.001, `it says ${figure}, and ${lost} is in`);
  const { plan: next } = await at.buy(LIMIT, { more: ['--already-spent', lost.toFixed(6)] });
  assert.ok(Math.abs(N(next.used) - lost) < 0.001);
});

test('limit: a deposit that hung lands after a new plan was made: the new plan adds nothing to it', opts, async () => {
  at.numbers(NUMBERS);
  const first = await at.buy(LIMIT);
  ok(await at.chain.as(at.me.address, first.plan.steps[0].tx.to, first.plan.steps[0].tx.data).then(({ status }) => ({ code: status === 'success' ? 0 : 1 })));
  await at.chain.rpc('evm_mine');
  const { file } = await at.buy(LIMIT);
  let kept, run;
  at.relay.on.eth_sendRawTransaction = async ([raw], _, { id }) => {
    if (!kept) setTimeout(() => run.child.kill('SIGKILL'), 1_000);
    kept ??= raw;
    return { jsonrpc: '2.0', id, result: `0x${'0'.repeat(64)}` };
  };
  run = at.me.startRun(file, LIMIT);
  await run.done;
  at.relay.reset();
  await at.chain.rpc('evm_mine');
  const next = await at.buy(LIMIT);
  await at.chain.rpc('eth_sendRawTransaction', [kept]);
  await wait(500);
  assert.ok((await at.left()) > 19, 'the old deposit arrived');
  assert.equal((await at.me.run(next.file, LIMIT)).code, 1);
  within(await at.left(), LIMIT, 'left the wallet');
  const last = await at.buy(LIMIT);
  assert.ok(!last.plan.steps.some(({ kind }) => kind === 'deposit'), 'it uses what is there');
  ok(await at.me.run(last.file, LIMIT));
  within(await at.left(), LIMIT, 'left the wallet');
});

// --- prices ------------------------------------------------------------------------------------------------

const priceOf = async (repo, side) => (await poolsOf(at.chain, repo.tokens[side], REPOS.find(({ id }) => id === repo.market).money)).find(({ fee }) => fee === 100).price;

test('price: it moved between plan and run: nothing is sent', opts, async () => {
  at.numbers(NUMBERS);
  const { file, plan } = await at.buy(LIMIT);
  const [repo] = reposOf(plan);
  const other = await at.neighbour(0, 900);
  await other.mint(repo.market, 800, other.money);
  await other.sell(repo.tokens[0], units(800), other.money);
  await refusedSafely(await at.me.run(file, LIMIT), /Prices moved since the plan was made/);
  other.clean();
});

test('price: it gets a little worse between a sale plan and its run: the sale goes through, with no less than its "at least"', opts, async () => {
  await bought();
  const { file, plan } = await at.sell();
  const repo = reposOf(plan).find(({ number }) => number === 1);
  const [swap] = repo.legs.filter((leg) => leg.do === 'swap');
  const other = await at.neighbour(0, 100);
  await other.mint(repo.market, 90, other.money);
  await other.sell(repo.tokens[swap.side === 'UP' ? 1 : 0], units(30), other.money);
  ok(await at.me.run(file));
  const back = await at.chain.balance(SUSDS, plan.tradeWallet);
  assert.ok(back >= BigInt(plan.back.least) && back < BigInt(plan.back.about), `${N(back)} came back; planned were ${N(plan.back.about)}, at least ${N(plan.back.least)}`);
  other.clean();
});

test('price: it falls after the last check of a sale: the chain refuses it, and no less than "at least" is taken', opts, async () => {
  await bought();
  const { file, plan } = await at.sell();
  const repo = reposOf(plan).find(({ number }) => number === 1);
  const swap = repo.legs.find((leg) => leg.do === 'swap');
  const token = repo.tokens[swap.side === 'UP' ? 1 : 0];
  const had = await at.held(plan, token);
  const other = await at.neighbour(0, 900);
  await other.mint(repo.market, 800, other.money);
  let moved;
  beforeSending(1, async () => {
    await other.sell(token, units(800), other.money);
    moved = true;
  });
  const result = await at.me.run(file);
  assert.ok(moved, 'the price fell');
  assert.equal(await at.held(plan, token), had, 'nothing was sold');
  assert.equal(result.code, 1, result.out);
  assert.match(result.out, /FAILED {3}1\./);
  other.clean();
});

test('price: it moves in the middle of a run: the trades are not sent, and a new plan goes on from there', opts, async () => {
  at.numbers(NUMBERS);
  const { file, plan } = await at.buy(LIMIT);
  const [repo] = reposOf(plan);
  const other = await at.neighbour(0, 900);
  await other.mint(repo.market, 800, other.money);
  beforeSending(5, () => other.sell(repo.tokens[0], units(800), other.money));
  const result = await at.me.run(file, LIMIT);
  assert.equal(result.code, 1, result.out);
  assert.match(result.out, /Prices moved/);
  assert.match(result.out, /NOT DONE 7/);
  at.relay.reset();
  ok(await at.me.run((await at.buy(LIMIT)).file, LIMIT));
  within(await at.left(), LIMIT, 'left the wallet');
  other.clean();
});

for (const [name, change] of [
  ['the pool bought up to just above the number', (other, repo) => other.buyTo(repo.tokens[UP], 0.956, 15_000, other.money)],
  ['the pool sold down', (other, repo) => other.sell(repo.tokens[UP], units(400), other.money)],
  ['another pool of the token, at a price of 150 and with much money parked in it', async (other, repo) => other.newPool(repo.tokens[UP], 150, 100, 200, other.money)],
  ['a pool of the token against sUSDS', async (other, repo) => { await at.chain.rpc('anvil_dealERC20', [other.address, SUSDS, `0x${units(2000).toString(16)}`]); await other.newPool(repo.tokens[UP], 0.99, 100, 500); }],
]) {
  test(`price: ${name}: nothing goes for less than the person's number makes it worth`, opts, async () => {
    await bought({ 0: 0.95 });
    const other = await at.neighbour(0, 20_000);
    const repo = { market: REPOS[0].id, tokens: marketsOf(JSON.parse(at.me.read((await at.sell()).file))).find(({ market }) => market === REPOS[0].id).tokens };
    await other.mint(repo.market, 450, other.money);
    await change(other, repo);
    const result = await tryPlan(40, 'next.json');
    if (result.code) return;
    const legs = marketsOf(JSON.parse(at.me.read('next.json'))).filter(({ market }) => market === repo.market).flatMap(({ legs }) => legs).filter((leg) => leg.do === 'swap');
    const worth = (side) => (side === 'UP' ? 0.95 : 0.05);
    for (const leg of legs) {
      assert.equal(leg.fee, 100, "only the contest's own pools");
      if (leg.action === 'sell') assert.ok(N(leg.minOut) >= N(leg.amountIn) * worth(leg.side) * 0.9997, `${leg.side}: ${N(leg.amountIn)} for ${N(leg.minOut)}`);
      else assert.ok(N(leg.amountIn) <= N(leg.minOut) * worth(leg.side) * 1.011, `${leg.side}: ${N(leg.minOut)} for ${N(leg.amountIn)}`);
    }
    ok(await at.me.run('next.json', 40));
    within(await at.left(), 40, 'left the wallet');
    other.clean();
  });
}

test('price: a pool that moves after the last check: the swap stops at the number, and no approval is left', opts, async () => {
  // Enough money for a wide range: only then is the average price still better than the number when the
  // last bit is past it. A first run sells Down until its price fits; the second one buys Up to the number
  const [place, number, much] = [0, 0.9, 10_000];
  await at.chain.fund(at.me.address, { susds: units(much) });
  const buying = ({ plan }) => reposOf(plan)[0].legs.find(({ action }) => action === 'buy');
  at.numbers({ [place]: number });
  ok(await at.me.run((await at.buy(much)).file, much));
  const { file, plan } = await at.buy(much, { more: ['--slippage', '5'] });
  const leg = buying({ plan });
  assert.equal(leg.side, 'UP');
  assert.ok(Math.abs(leg.priceAfter - number) < 0.002, `the plan buys up to the number ${number}: ${leg.priceAfter}`);
  const [repo] = reposOf(plan);
  const other = await at.neighbour(place, 20_000);
  // It would end just past the 0.02 that a swap may go beyond the number. (Further, and the 5% stops all of it.)
  const start = await priceOf(repo, UP);
  const moved = (Math.sqrt(start) + Math.sqrt(number + 0.021) - Math.sqrt(number)) ** 2;
  beforeSending(plan.steps.length, () => other.buyTo(repo.tokens[UP], moved, 15_000, other.money));
  ok(await at.me.run(file, much));
  const after = await priceOf(repo, UP);
  console.log(`number ${number}; the pool went ${start.toFixed(4)} -> ${moved.toFixed(4)} -> ${after.toFixed(4)}`);
  assert.ok(after > number + 0.0195 && after <= number + 0.0201, `the swap ended at ${after}`);
  for (const token of [SUSDS, ...BUNDLES.map(({ money }) => money), REPOS[place].money, ...repo.tokens]) {
    for (const spender of [SWAP, ROUTER]) assert.equal(await at.chain.allowance(token, plan.tradeWallet, spender), 0n);
  }
  within(much - N(await at.chain.balance(SUSDS, at.me.address)), much, 'left the wallet');
  other.clean();
});

// --- what is not in the file ---------------------------------------------------------------------------------

test('no number, no trade: a repository that is held but not in the file is left alone', opts, async () => {
  const plan = await bought();
  const held = async () => Promise.all(reposOf(plan).slice(0, 1).flatMap(({ tokens }) => tokens).map((token) => at.held(plan, token)));
  const had = await held();
  assert.ok(had.some((amount) => amount > units(1)));
  at.numbers({ 1: 0.95, 33: 0.9 });
  const next = await at.buy(LIMIT + 10);
  assert.deepEqual(reposOf(next.plan).map(({ market }) => market).sort(), [REPOS[1].id, REPOS[33].id].sort());
  ok(await at.me.run(next.file, LIMIT + 10));
  assert.deepEqual(await held(), had);
});

test('sell --project gives back only that repository, in its own token, and says so', opts, async () => {
  const plan = await bought();
  const [first, second] = reposOf(plan);
  const had = await Promise.all(second.tokens.map((token) => at.held(plan, token)));
  const sale = await at.sell(['--project', REPOS[0].repo.replace('https://github.com/', '')]);
  assert.match(sale.out, /no sUSDS/);
  assert.deepEqual(marketsOf(sale.plan).map(({ market }) => market), [first.market]);
  const before = await at.held(plan, REPOS[0].money);
  ok(await at.me.run(sale.file));
  assert.ok((await at.held(plan, REPOS[0].money)) > before + units(19));
  assert.deepEqual(await Promise.all(second.tokens.map((token) => at.held(plan, token))), had);
  // And the whole sale afterwards takes it along
  ok(await at.me.run((await at.sell()).file));
  assert.ok(N(await at.chain.balance(SUSDS, plan.tradeWallet)) > 19.5);
});

test('the earlier set with wrong questions is not a contest of the script', opts, async () => {
  at.numbers(NUMBERS);
  await refusedSafely(await at.me.deep(['plan', 'round3-incorrect', 'numbers.csv', '--limit', '20', ...KEY]), /cannot be traded with this script/);
});

// --- closed ----------------------------------------------------------------------------------------------------

for (const [name, market, named] of [
  ['a repository nobody holds', REPOS[90].id, /average originality score of/],
  ['a bundle', BUNDLES[1].id, /question "/],
  ['the top level', TOP, /question "/],
]) {
  test(`closed: an answer to ${name} stops new trades, names the question, and leaves the way out open`, opts, async () => {
    const plan = await bought();
    const next = await at.buy(40);
    const count = (await at.sent()).length;
    await answer(at.chain, market, 1n);
    for (const result of [await tryPlan(40, 'late.json'), await at.me.run(next.file, 40)]) {
      assert.equal(result.code, 1);
      assert.match(result.out, /takes no new trades/);
      assert.match(result.out, named);
      assert.match(result.out, /trading by hand goes on at deep\.seer\.pm/);
    }
    assert.equal((await at.sent()).length, count, 'nothing was sent');
    rmSync(at.me.state, { recursive: true });
    ok(await at.me.run((await at.sell()).file));
    ok(await at.me.run((await at.me.plan(['withdraw', 'round3'])).file));
    assert.ok((await at.left()) < 0.4);
    assert.equal(await at.chain.balance(SUSDS, plan.tradeWallet), 0n);
  });
}

test('closed: an answer posted in the middle of a run stops the buying', opts, async () => {
  at.numbers(NUMBERS);
  const { file } = await at.buy(LIMIT);
  beforeSending(4, () => answer(at.chain, REPOS[90].id, 1n));
  const result = await at.me.run(file, LIMIT);
  assert.equal(result.code, 1);
  assert.match(result.out, /has an answer/);
  assert.match(result.out, /NOT DONE 7/);
  at.relay.reset();
  ok(await at.me.run((await at.sell()).file));
  ok(await at.me.run((await at.me.plan(['withdraw', 'round3'])).file));
  assert.ok((await at.left()) < 0.01);
});

// --- the way out is always open ------------------------------------------------------------------------------------

const noDisk = { NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent("import fs from 'node:fs';import {syncBuiltinESMExports} from 'node:module';fs.fsyncSync=()=>{throw Object.assign(new Error('full'),{code:'ENOSPC'})};syncBuiltinESMExports();")}` };
test('a disk that takes no record: no buying, but selling and withdrawing work', opts, async () => {
  const plan = await bought();
  const before = (await at.sent()).length;
  const next = await at.buy(40);
  const refused = await at.me.run(next.file, 40, { env: noDisk });
  assert.match(refused.out, /could not be saved/);
  assert.equal((await at.sent()).length, before);
  ok(await at.me.run((await at.sell([], { env: noDisk })).file, undefined, { env: noDisk }));
  ok(await at.me.run((await at.me.plan(['withdraw', 'round3'], { env: noDisk })).file, undefined, { env: noDisk }));
  assert.equal(await at.chain.balance(SUSDS, plan.tradeWallet), 0n);
  assert.ok((await at.left()) < 0.4);
});

// --- the node -----------------------------------------------------------------------------------------------------------

test('the node answers late or not at all now and then: buying and selling still end well', opts, async () => {
  at.numbers(NUMBERS);
  let n = 0;
  at.relay.on['*'] = async (_, forward) => {
    n++;
    if (n % 5 === 0) await wait(400);
    if (n % 9 === 0) throw drop;
    return forward();
  };
  const { file, plan } = await at.buy(LIMIT);
  ok(await at.me.run(file, LIMIT));
  const sale = await at.sell();
  ok(await at.me.run(sale.file));
  assert.equal((await at.sent()).length, plan.steps.length + sale.plan.steps.length, 'every step exactly once');
  assert.ok(N(await at.chain.balance(SUSDS, plan.tradeWallet)) >= N(sale.plan.back.least));
});

// --- the plan file --------------------------------------------------------------------------------------------------------

test('a plan file that was changed is refused, also with a fitting id', opts, async () => {
  at.numbers(NUMBERS);
  const { plan } = await at.buy(LIMIT);
  const seal = (p) => (p.id = createHash('sha256').update(JSON.stringify({ ...p, id: undefined })).digest('hex'));
  const other = await otherPerson(at.chain, 1);
  const bend = async (from, change, limit = 1000) => {
    const copy = structuredClone(from);
    change(copy, copy.steps);
    seal(copy);
    at.me.file('bent.json', JSON.stringify(copy));
    const before = (await at.sent()).length;
    const result = await at.me.run('bent.json', limit);
    assert.equal(result.code, 1, result.out);
    assert.equal((await at.sent()).length, before, 'nothing was sent');
    return result.out;
  };
  const say = /does not match what the plan says/;
  // In what the plan says and in the transaction alike
  const everywhere = (step, from, to) => {
    const swap = (text) => text.replaceAll(from.slice(2).toLowerCase(), to.slice(2).toLowerCase());
    Object.assign(step, { markets: JSON.parse(swap(JSON.stringify(step.markets))), tx: JSON.parse(swap(JSON.stringify(step.tx))) });
  };
  const notOurs = /names a market or token that is not in this contest/;
  assert.match(await bend(plan, (_, steps) => (steps[2].markets[0].market = DEAD)), /without a number of yours/);
  assert.match(await bend(plan, (_, steps) => { steps[2].markets[0].market = DEAD; steps[2].markets[0].probability = 0.5; }), say);
  assert.match(await bend(plan, (_, steps) => (steps[3].markets[0].market = steps[6].markets[0].market)), /without a number of yours/);
  assert.match(await bend(plan, (_, steps) => (steps[3].markets[0].market = BUNDLES[1].id)), say);
  assert.match(await bend(plan, (_, steps) => (steps[3].markets[0].legs = [{ do: 'redeem', indexes: [0], amounts: ['1'], pays: '1' }])), /does something with a bundle that does not belong/);
  assert.match(await bend(plan, (_, steps) => (steps[3].markets[0].legs[0].do = 'redeem')), /an amount in it is not a number/);
  assert.match(await bend(plan, (_, steps) => (steps[6].markets[0].legs.find((leg) => leg.do === 'swap').minOut = '1')), say);
  assert.match(await bend(plan, (_, steps) => (steps[6].markets[0].tokens[0] = other.address)), say);
  assert.match(await bend(plan, (_, steps) => (steps[3].tx.to = DEAD)), say);
  ok(await at.me.run((await at.buy(LIMIT)).file, LIMIT));
  const sale = await at.sell();
  const join = sale.plan.steps.length - 1;
  assert.match(await bend(sale.plan, (_, steps) => (steps[join].markets[0].legs[0].amount = '1')), say);
  assert.match(await bend(sale.plan, (_, steps) => (steps[join].markets[0].market = DEAD)), /does something with a bundle that does not belong/);
  assert.match(await bend(sale.plan, (_, steps) => (steps[join].markets[0].tokens[0] = SUSDS)), say);
  assert.match(await bend(sale.plan, (_, steps) => (steps[join].tx.data = steps[join].tx.data.replace(TOP.slice(2).toLowerCase(), DEAD.slice(2).toLowerCase()))), say);
  // Forged so that it fits together: a token that is not of this contest
  assert.match(await bend(sale.plan, (_, steps) => everywhere(steps[join], BUNDLES[1].money, other.address)), notOurs);
  assert.match(await bend(sale.plan, (_, steps) => everywhere(steps[1], steps[1].markets[0].tokens[4], other.address)), notOurs);
  other.clean();
});
