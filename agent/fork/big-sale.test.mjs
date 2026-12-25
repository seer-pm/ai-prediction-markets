// A big Round 3 position on a private copy of Optimism. Each sale crosses much of its pool, so far fewer of
// them fit into one transaction than after a small purchase.
import assert from 'node:assert/strict';
import test from 'node:test';
import { SUSDS, units } from './kit.mjs';
import { N, ok, opts, round3 } from './round3-kit.mjs';

const at = round3();
const CAP = 2 ** 24;

test('round3: 2,000 sUSDS over all 98 repositories can be sold again, also after a cut in the middle', opts, async () => {
  let seed = 9;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  at.numbers(Object.fromEntries(at.names.map((_, i) => [i, random().toFixed(3)])));
  await at.chain.fund(at.me.address, { susds: units(2000) });
  let made;
  for (let i = 0; i < 3 && made?.plan.roundTrip === undefined; i++) made = await at.buy(2000);
  const money = async () => N((await at.chain.balance(SUSDS, at.me.address)) + (await at.chain.balance(SUSDS, made.plan.tradeWallet)));
  const start = await money();
  ok(await at.me.run(made.file, 2000));

  const sale = await at.sell();
  const sales = sale.plan.steps.filter(({ title }) => title.startsWith('Sell in'));
  assert.ok(sales.length > 3, `${sales.length} transactions for the sales`);
  assert.doesNotMatch(sale.out, /Left out/);
  // An agent with a yes given beforehand asks again when it sees this sentence
  const share = Number(/Trading cost: +about ([\d.]+)% of what is traded/.exec(sale.out)[1]);
  console.log(`the sales lose ${share}% of what they trade`);
  assert.ok(share > 10, 'enough for the note');
  assert.match(sale.out, /Note: +this sale gives far less than today's value, because it is big for its market\./);
  // Cut off after the second transaction; the same command then does the rest, and nothing twice
  await at.cutAt(2, 'after', sale.file);
  ok(await at.me.run(sale.file));
  const sent = (await at.sent()).slice(-sale.plan.steps.length);
  assert.equal(new Set(sent.map(({ input }) => input)).size, sale.plan.steps.length);
  assert.equal((await at.sent()).length, made.plan.steps.length + sale.plan.steps.length);
  for (const [i, { gas }] of sent.entries()) {
    const { title } = sale.plan.steps[i];
    // What \`run\` gives a transaction is what it needs and a quarter more
    assert.ok(Number(gas) < CAP * 0.9, `${title} had ${gas} gas`);
  }
  const lost = start - (await money());
  console.log(`up to 2,000: said ${N(made.plan.roundTrip).toFixed(4)}, really ${lost.toFixed(4)}, in ${sale.plan.steps.length} transactions`);
  assert.ok(lost > 100, 'enough to see');
  assert.ok(Math.abs(lost - N(made.plan.roundTrip)) < 1e-2, `the plan said ${N(made.plan.roundTrip)}, it was ${lost}`);
});
