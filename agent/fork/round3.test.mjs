// Round 3 from start to finish on a private copy of Optimism: plan, run, positions, sell, withdraw, and
// redeem level by level after a simulated result. sUSDS turns into bundle tokens, those into a token of
// each repository, and those into Up and Down, so what is checked is mostly that nothing is left behind.
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { writeFileSync } from 'node:fs';
import { numbersFrom, person, skip, startChain, SUSDS, units } from './kit.mjs';

const N = (text) => Number(text) / 1e18;
const opts = { skip, timeout: 20 * 60_000 };
let chain, me, numbers;
before(async () => {
  if (skip) return;
  chain = await startChain({ contest: 'round3' });
  me = person(chain.url);
  let seed = 11;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  numbers = me.file('numbers.csv', await numbersFrom(me, () => (0.05 + 0.9 * random()).toFixed(2), 'round3'));
});
after(() => {
  chain?.stop();
  me?.clean();
});
const keep = (name, text) => process.env.OUT && writeFileSync(`${process.env.OUT}/r3-${name}.txt`, text);

test('wallet, plan, run, positions, sell, withdraw', opts, async () => {
  await chain.fund(me.address, { susds: units(60) });
  const start = await chain.client.getBlockNumber({ cacheTime: 0 });
  const { file, out, plan } = await me.plan(['plan', 'round3', numbers, '--limit', '50']);
  keep('2-plan', out);
  assert.equal(await chain.client.getBlockNumber({ cacheTime: 0 }), start, 'planning sends nothing');
  const run = await me.run(file, 50);
  keep('3-run', run.out);
  assert.equal(run.code, 0, run.out);

  const sent = await chain.sentBy(me.address, start);
  assert.deepEqual(sent.map((tx) => [tx.to, tx.input]), plan.steps.map((s) => [s.tx.to.toLowerCase(), s.tx.data]), 'exactly the transactions of the plan');
  const receipts = await Promise.all(sent.map((tx) => chain.client.getTransactionReceipt({ hash: tx.hash })));
  console.log('gas used / planned per step:', receipts.map((r, i) => `${plan.steps[i].kind}${plan.steps[i].markets?.length ?? ''} ${r.gasUsed}/${plan.steps[i].gas}`).join(', '));
  assert.ok(receipts.every((r, i) => r.gasUsed <= BigInt(plan.steps[i].gas)), 'the gas figures are upper bounds');
  assert.ok((await chain.balance(SUSDS, me.address)) >= units(10), 'never more than the limit left the wallet');

  const positions = await me.deep(['positions', 'round3', '--key-env', 'MY_KEY']);
  keep('4-positions', positions.out);
  assert.match(positions.out, /Net sUSDS put into this contest, by the script's record: 50\./);
  const again = await me.run(file, 50);
  assert.match(again.out, /already carried out/);

  const sell = await me.plan(['sell', 'round3']);
  keep('5-sell-plan', sell.out);
  const before = await chain.client.getBlockNumber({ cacheTime: 0 });
  const sold = await me.run(sell.file);
  keep('6-sell', sold.out);
  assert.equal(sold.code, 0, sold.out);
  const sales = await Promise.all((await chain.sentBy(me.address, before)).map((tx) => chain.client.getTransactionReceipt({ hash: tx.hash })));
  console.log('gas used / planned per step of the sale:', sales.map((r, i) => `${sell.plan.steps[i].markets.length} ${r.gasUsed}/${sell.plan.steps[i].gas}`).join(', '));
  assert.ok(sales.every((r, i) => r.gasUsed <= BigInt(sell.plan.steps[i].gas)), 'the gas figures are upper bounds');
  const back = N(await chain.balance(SUSDS, plan.tradeWallet));
  console.log('in the trade wallet after selling everything:', back, 'planned', N(sell.plan.back.about), 'at least', N(sell.plan.back.least));
  assert.ok(back >= N(sell.plan.back.least));
  const after = await me.deep(['positions', 'round3', '--key-env', 'MY_KEY']);
  keep('7-positions-after', after.out);
  const invalid = /([\d.,]+) Invalid tokens of (\d+) repositor/.exec(sell.out).slice(1);
  assert.deepEqual(/losing tokens of (\d+) repositor\w+, ([\d.,]+) in all/.exec(after.out).slice(1).reverse(), invalid, 'the plan and the positions name the same Invalid tokens');

  const withdraw = await me.plan(['withdraw', 'round3']);
  assert.equal((await me.run(withdraw.file)).code, 0);
  assert.equal(await chain.balance(SUSDS, plan.tradeWallet), 0n);
});
