// The script from start to finish on a private copy of Optimism: wallet, 50 sUSDS plan, run, positions,
// sell, withdraw, and redeem after a simulated result.
//
//   ANVIL=<path to anvil> npm run test:agent        (PowerShell: $env:ANVIL="..."; npm run test:agent)
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { writeFileSync } from 'node:fs';
import { encodeFunctionData, parseAbi } from 'viem';
import { numbersFrom, person, skip, startChain, SUSDS, units } from './kit.mjs';

const N = (text) => Number(text) / 1e18;
let chain, me, numbers;
before(async () => {
  if (skip) return;
  chain = await startChain();
  me = person(chain.url);
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  numbers = me.file('numbers.csv', await numbersFrom(me, () => (0.05 + 0.9 * random()).toFixed(2)));
});
after(() => {
  chain?.stop();
  me?.clean();
});
const keep = (name, text) => process.env.OUT && writeFileSync(`${process.env.OUT}/${name}.txt`, text);

test('wallet, plan, run, positions, sell, withdraw', { skip, timeout: 20 * 60_000 }, async () => {
  await chain.fund(me.address, { susds: units(60) });
  const wallet = await me.deep(['wallet', '--key-env', 'MY_KEY']);
  keep('1-wallet', wallet.out);
  assert.match(wallet.out, /60 sUSDS/);

  const start = await chain.client.getBlockNumber({ cacheTime: 0 });
  const { file, out, plan } = await me.plan(['plan', 'zcash-q4', numbers, '--limit', '50']);
  keep('2-plan', out);
  assert.equal(await chain.client.getBlockNumber({ cacheTime: 0 }), start, 'planning sends nothing');
  const run = await me.run(file, 50);
  keep('3-run', run.out);
  assert.equal(run.code, 0, run.out);

  const sent = await chain.sentBy(me.address, start);
  assert.deepEqual(sent.map((tx) => [tx.to, tx.input]), plan.steps.map((s) => [s.tx.to.toLowerCase(), s.tx.data]), 'exactly the transactions of the plan');
  const receipts = await Promise.all(sent.map((tx) => chain.client.getTransactionReceipt({ hash: tx.hash })));
  console.log('gas used / planned per step:', receipts.map((r, i) => `${plan.steps[i].kind} ${r.gasUsed}/${plan.steps[i].gas}`).join(', '));
  assert.ok(receipts.every((r, i) => r.gasUsed <= BigInt(plan.steps[i].gas)), 'the gas figures are upper bounds');
  // 10 left in the person's own wallet: never more than the limit went to the trade wallet
  assert.ok((await chain.balance(SUSDS, me.address)) >= units(10));

  // Every approval was used up
  const markets = plan.steps.flatMap((s) => s.markets ?? []);
  for (const spender of ['0x179d8F8c811B8C759c33809dbc6c5ceDc62D05DD', '0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45']) {
    for (const token of [SUSDS, ...markets.slice(0, 6).flatMap((m) => m.tokens)]) assert.equal(await chain.allowance(token, plan.tradeWallet, spender), 0n);
  }

  const positions = await me.deep(['positions', 'zcash-q4', '--key-env', 'MY_KEY']);
  keep('4-positions', positions.out);
  assert.match(positions.out, /Net sUSDS put into this contest/);

  // Again at once: the plan is done, and a second run of it sends nothing
  const again = await me.run(file, 50);
  assert.match(again.out, /already carried out/);
  assert.equal((await chain.sentBy(me.address, start)).length, sent.length);

  const sell = await me.plan(['sell', 'zcash-q4']);
  keep('5-sell-plan', sell.out);
  const sold = await me.run(sell.file);
  keep('6-sell', sold.out);
  assert.equal(sold.code, 0, sold.out);
  const back = N(await chain.balance(SUSDS, plan.tradeWallet));
  console.log('in the trade wallet after selling everything:', back, 'of', N(plan.steps[1].amount));
  assert.ok(back > 49, 'selling right away costs little');

  const withdraw = await me.plan(['withdraw', 'zcash-q4']);
  const out2 = await me.run(withdraw.file);
  keep('7-withdraw', withdraw.out + out2.out);
  assert.equal(out2.code, 0, out2.out);
  assert.equal(await chain.balance(SUSDS, plan.tradeWallet), 0n);
  assert.ok(N(await chain.balance(SUSDS, me.address)) > 59);
});

test('redeem after the markets have a result', { skip, timeout: 20 * 60_000 }, async () => {
  const winner = person(chain.url);
  await chain.fund(winner.address, { susds: units(60) });
  const lines = me.read('template.csv').trim().split('\n');
  winner.file('four.csv', [lines[0], `${lines[1]}0.9`, `${lines[2]}0.9`, `${lines[3]}0.1`, `${lines[4]}0.9`].join('\n'));
  const { file, plan } = await winner.plan(['plan', 'zcash-q4', 'four.csv', '--limit', '12']);
  assert.equal((await winner.run(file, 12)).code, 0);
  const early = await winner.deep(['redeem', 'zcash-q4', '--key-env', 'MY_KEY']);
  assert.match(early.out, /None of the 4 markets you hold tokens in is resolved yet/);

  // Someone answers on Reality: the first is approved, the second is not, the third is void
  const other = person(chain.url);
  await chain.fund(other.address, { eth: 10n ** 18n });
  const markets = plan.steps.at(-1).markets.slice(0, 3); // the fourth gets no answer
  const read = (address, text, args = []) => chain.client.readContract({ address, abi: parseAbi([`function ${text}`]), functionName: text.split('(')[0], args });
  const results = [0n, 1n, 2n ** 256n - 1n];
  for (const [i, { market }] of markets.entries()) {
    const [question] = await read(market, 'questionsIds() view returns (bytes32[])');
    const data = encodeFunctionData({ abi: parseAbi(['function submitAnswer(bytes32,bytes32,uint256) payable']), args: [question, `0x${results[i].toString(16).padStart(64, '0')}`, 0n] });
    assert.equal((await chain.as(other.address, '0x0eF940F7f053a2eF5D6578841072488aF0c7d89A', data, 10n ** 16n)).status, 'success');
  }
  await chain.rpc('evm_increaseTime', [5 * 24 * 3600]);
  await chain.rpc('evm_mine');
  for (const { market } of markets) {
    const proxy = await read(market, 'realityProxy() view returns (address)');
    const data = encodeFunctionData({ abi: parseAbi(['function resolve(address)']), args: [market] });
    assert.equal((await chain.as(other.address, proxy, data)).status, 'success');
  }
  const positions = await winner.deep(['positions', 'zcash-q4', '--key-env', 'MY_KEY']);
  keep('8-positions-resolved', positions.out);
  assert.equal((positions.out.match(/RESOLVED/g) ?? []).length, 3);

  // Only the market without a result can still be sold. The first and the void one pay; the second was a wrong Yes
  const mixed = await winner.plan(['sell', 'zcash-q4']);
  assert.deepEqual(mixed.plan.steps.flatMap((s) => s.markets.map((m) => m.number)), [4]);
  assert.match(mixed.out, /Already resolved: 2 markets where you hold tokens that pay\. Use redeem/);

  const before = await chain.balance(SUSDS, plan.tradeWallet);
  const held = await Promise.all(markets.map((m, i) => chain.balance(m.tokens[i], plan.tradeWallet)));
  const redeem = await winner.plan(['redeem', 'zcash-q4']);
  const done = await winner.run(redeem.file);
  keep('9-redeem', redeem.out + done.out);
  assert.equal(done.code, 0, done.out);
  const paid = (await chain.balance(SUSDS, plan.tradeWallet)) - before;
  console.log('redeemed', N(paid), 'for winning tokens', held.map(N).join(' + '));
  // The tokens of the wrong answers are still there, and nobody is sent to redeem them again
  const rest = await winner.plan(['sell', 'zcash-q4']);
  assert.deepEqual(rest.plan.steps.flatMap((s) => s.markets.map((m) => m.number)), [4]);
  assert.doesNotMatch(rest.out, /Already resolved/);
  const gone = await winner.deep(['sell', 'zcash-q4', '--project', markets[0].project, '--key-env', 'MY_KEY']);
  assert.equal(gone.code, 1);
  assert.match(gone.out, /what is left there pays nothing/);

  // A sale far too big for its pool says so; the small one above did not
  assert.doesNotMatch(rest.out, /far less than today's value/);
  await chain.rpc('anvil_dealERC20', [plan.tradeWallet, plan.steps.at(-1).markets[3].tokens[0], `0x${units(3000).toString(16)}`]);
  assert.match((await winner.plan(['sell', 'zcash-q4'])).out, /gives far less than today's value/);
  assert.ok(paid > 0n && held.reduce((a, b) => a + b, 0n) - paid < 10n, 'every winning token pays 1');
  other.clean();
  winner.clean();
});
