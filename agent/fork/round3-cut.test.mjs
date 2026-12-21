// Round 3, cut off. Buying takes seven transactions here and selling five, and between them the money is
// in tokens that are neither sUSDS nor a position. The script is killed at every one of them; after
// that the same command, a new plan, or a sale without the record has to finish or undo it.
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import test from 'node:test';
import { SUSDS } from './kit.mjs';
import { BUNDLES, HAD, N, ok, opts, REPOS, round3, TOP } from './round3-kit.mjs';

const at = round3();
const LIMIT = 20;
const [BUY_STEPS, SELL_STEPS] = [7, 5];
const NUMBERS = { 0: 0.95, 33: 0.2, 66: 0.95 }; // one repository in each bundle
const steps = (n) => Array.from({ length: n }, (_, i) => i + 1);
const data = (list) => list.map((tx) => tx.input ?? tx.tx.data);

for (const when of ['before', 'after']) {
  for (const n of steps(BUY_STEPS)) {
    test(`buying is killed just ${when} transaction ${n}: the same command finishes it`, opts, async () => {
      at.numbers(NUMBERS);
      const { file, plan } = await at.buy(LIMIT);
      assert.equal(plan.steps.length, BUY_STEPS);
      await at.cutAt(n, when, file, LIMIT);
      const again = await at.me.run(file, LIMIT);
      if (when === 'after' && n === BUY_STEPS) assert.match(again.out, /already carried out/);
      ok(again);
      assert.deepEqual(data(await at.sent()), data(plan.steps), 'every step exactly once');
      assert.equal(await at.left(), N(plan.steps.find(({ kind }) => kind === 'deposit').amount));
      assert.ok((await at.left()) <= LIMIT);
    });
  }
}

for (const n of steps(BUY_STEPS)) {
  test(`buying is killed just after transaction ${n}: a new plan takes what is there first`, opts, async () => {
    at.numbers(NUMBERS);
    const first = await at.buy(LIMIT);
    await at.cutAt(n, 'after', first.file, LIMIT);
    const next = await at.me.deep(['plan', 'round3', 'numbers.csv', '--limit', String(LIMIT), '--key-env', 'MY_KEY', '--out', 'next.json']);
    if (!next.code) ok(await at.me.run('next.json', LIMIT));
    else {
      assert.equal(n, BUY_STEPS, next.out); // everything was bought already
      assert.match(next.out, /used up/);
    }
    assert.ok((await at.left()) <= LIMIT && (await at.inContest(first.plan)) <= LIMIT, 'never more than the limit');
    assert.ok(N(await at.held(first.plan, BUNDLES[0].money)) < 0.5, 'bundle tokens are used, not left lying');
    for (const i of Object.keys(NUMBERS)) assert.ok(N(await at.held(first.plan, REPOS[i].money)) < 0.5, 'so are the repository tokens');
  });

  test(`buying is killed just after transaction ${n} and the record is gone: selling and withdrawing undo it`, opts, async () => {
    at.numbers(NUMBERS);
    const { file, plan } = await at.buy(LIMIT);
    await at.cutAt(n, 'after', file, LIMIT);
    rmSync(at.me.state, { recursive: true });
    if (n >= 3) ok(await at.me.run((await at.sell()).file));
    if (n >= 2) ok(await at.me.run((await at.me.plan(['withdraw', 'round3'])).file));
    const back = N(await at.chain.balance(SUSDS, at.me.address));
    assert.ok(back > HAD - 0.4, `${back} of ${HAD}`);
    assert.equal(await at.chain.balance(SUSDS, plan.tradeWallet), 0n);
  });
}

for (const n of steps(SELL_STEPS)) {
  test(`selling is killed just after transaction ${n}: the same command, or a new plan, finishes it`, opts, async () => {
    at.numbers(NUMBERS);
    const { file, plan } = await at.buy(LIMIT);
    ok(await at.me.run(file, LIMIT));
    const sale = await at.sell();
    assert.equal(sale.plan.steps.length, SELL_STEPS);
    const snapshot = await at.chain.rpc('evm_snapshot');
    await at.cutAt(n, 'after', sale.file);
    const again = await at.me.run(sale.file);
    ok(again);
    const [least, back] = [N(sale.plan.back.least), N(await at.chain.balance(SUSDS, plan.tradeWallet))];
    assert.ok(least > 19.5 && back >= least, `${back} came back, at least ${least} was planned`);
    assert.equal((await at.sent()).length, BUY_STEPS + SELL_STEPS, 'every step exactly once');

    // The same cut, and then a new sale instead of the rest of the old one
    await at.chain.rpc('evm_revert', [snapshot]);
    rmSync(at.me.state, { recursive: true });
    await at.chain.rpc('evm_mine');
    const second = await at.sell();
    await at.cutAt(n, 'after', second.file);
    rmSync(at.me.state, { recursive: true });
    const rest = await at.me.deep(['sell', 'round3', '--key-env', 'MY_KEY', '--out', 'rest.json']);
    if (rest.code) assert.match(rest.out, /NOTHING TO DO/);
    else ok(await at.me.run('rest.json'));
    assert.equal(rest.code === 1, n === SELL_STEPS, rest.out);
    const [total, bundles] = [N(await at.chain.balance(SUSDS, plan.tradeWallet)), await Promise.all(BUNDLES.map(({ money }) => at.held(plan, money)))];
    assert.ok(total >= least, `${total} came back in the end`);
    assert.ok(bundles.some((amount) => amount < 10n ** 14n), 'one bundle is used up, so no more can come back');
  });
}

test('a bundle without a number of the person is not opened, and turns back whole', opts, async () => {
  at.numbers({ 0: 0.95 });
  const { file, plan } = await at.buy(LIMIT);
  assert.deepEqual(plan.steps.flatMap((s) => s.markets ?? []).map((m) => m.market), [TOP, BUNDLES[0].id, REPOS[0].id]);
  ok(await at.me.run(file, LIMIT));
  assert.deepEqual(await Promise.all([1, 2].map((b) => at.held(plan, BUNDLES[b].money))), [BigInt(plan.steps[2].need), BigInt(plan.steps[2].need)]);
  ok(await at.me.run((await at.sell()).file));
  assert.ok(N(await at.chain.balance(SUSDS, plan.tradeWallet)) > 19.8);
});
