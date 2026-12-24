// What goes wrong, made to really happen on a private copy of Optimism: a run killed at the worst
// moments, prices that moved, a node that fails, too little money, the wrong chain, two runs at once,
// a bad file, a closed contest, a lost record. After each: did the person lose track of any money?
import assert from 'node:assert/strict';
import { readdirSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test, { after, before, beforeEach } from 'node:test';
import { encodeFunctionData, keccak256, parseAbi } from 'viem';
import { drop, numbersFrom, person, skip, startChain, startRelay, SUSDS, units, wait } from './kit.mjs';

const N = (value) => Number(value) / 1e18;
let chain, relay, numbers, me, start, snapshot;
before(async () => {
  if (skip) return;
  chain = await startChain();
  relay = await startRelay(chain.url);
  const first = person(chain.url);
  // 24 of 55: three transactions with trades
  numbers = await numbersFrom(first, (i) => (i < 24 ? [0.2, 0.7, 0.35, 0.9][i % 4] : undefined));
  first.clean();
  snapshot = await chain.rpc('evm_snapshot');
});
after(() => {
  relay?.stop();
  chain?.stop();
});
beforeEach(async () => {
  if (skip) return;
  relay.reset();
  await chain.rpc('evm_revert', [snapshot]);
  snapshot = await chain.rpc('evm_snapshot');
  me = person(relay.url);
  me.file('numbers.csv', numbers);
  await chain.fund(me.address, { susds: units(200) });
  // A revert does not take back a base fee that a test set
  await chain.rpc('anvil_setNextBlockBaseFeePerGas', ['0xf4240']);
  await chain.rpc('evm_mine');
  start = await chain.client.getBlockNumber({ cacheTime: 0 });
});
const LIMIT = 30;
const buy = (more = [], limit = LIMIT) => me.plan(['plan', 'zcash-q4', 'numbers.csv', '--limit', String(limit), ...more]);
const sent = () => chain.sentBy(me.address, start);
/** Net sUSDS that left the person for good: what they had, less what both wallets hold. */
const gone = async (plan) => N(units(200) - (await chain.balance(SUSDS, me.address)) - (await chain.balance(SUSDS, plan.tradeWallet)));
const opts = { skip, timeout: 15 * 60_000 };
const refusedSafely = async (result, pattern) => {
  assert.equal(result.code, 1, result.out);
  assert.match(result.out, pattern);
  assert.deepEqual(await sent(), [], 'nothing was sent');
};
const show = (name, text) => process.env.OUT && writeFileSync(`${process.env.OUT}/fail-${name}.txt`, text);

// --- cut off in the middle -------------------------------------------------------------------------

/** Kills the script when the `n`th transaction is (about to be) sent, or just after. */
const killAt = (n, when, run) => {
  const seen = new Set(); // the script sends the same one again when an answer takes long
  relay.on.eth_sendRawTransaction = async ([raw], forward) => {
    if (seen.has(raw) || seen.add(raw).size !== n) return forward();
    if (when === 'before') run().child.kill('SIGKILL');
    const answer = await (when === 'before' ? undefined : forward());
    if (when === 'after') run().child.kill('SIGKILL');
    await wait(300);
    return answer ?? Promise.reject(drop);
  };
};
for (const when of ['before', 'after']) {
  test(`killed just ${when} a transaction goes out, then started again`, opts, async () => {
    const { file, plan } = await buy();
    assert.equal(plan.steps.length, 5);
    let run;
    killAt(4, when, () => run);
    run = me.startRun(file, LIMIT);
    const cut = await run.done;
    assert.notEqual(cut.code, 0);
    const expected = when === 'after' ? 4 : 3;
    for (let i = 0; i < 100 && (await sent()).length < expected; i++) await wait(200); // taken, not mined yet
    assert.equal((await sent()).length, expected);
    relay.reset();
    const where = await me.deep(['positions', 'zcash-q4', '--key-env', 'MY_KEY']);
    assert.match(where.out, /UNFINISHED/);

    const second = await me.run(file, LIMIT);
    show(`killed-${when}`, `${cut.out}\n=== killed here; positions:\n${where.out}\n=== the same command again:\n${second.out}`);
    assert.equal(second.code, 0, second.out);
    const all = await sent();
    assert.deepEqual(all.map((tx) => tx.input), plan.steps.map((s) => s.tx.data), 'every step exactly once');
    assert.ok((await gone(plan)) <= LIMIT);
  });

  test(`killed just ${when} a transaction goes out, then a new plan instead`, opts, async () => {
    const { file } = await buy();
    let run;
    killAt(3, when, () => run);
    run = me.startRun(file, LIMIT);
    await run.done;
    relay.reset();
    const { file: next, plan, out } = await buy();
    const second = await me.run(next, LIMIT);
    show(`killed-${when}-new-plan`, `${out}\n${second.out}`);
    assert.equal(second.code, 0, second.out);
    assert.ok(BigInt(plan.used) > 0n === (when === 'after'), 'the first transaction counts if and only if it happened');
    assert.ok((await gone(plan)) <= LIMIT, `${await gone(plan)} went in`);
  });
}

for (const [name, wrong] of [
  ['is that of another transaction', (receipt) => receipt],
  ['does not say how it ended', (receipt, hash) => ({ ...receipt, transactionHash: hash, status: undefined })],
  ['does not say whose it is', (receipt) => ({ ...receipt, transactionHash: undefined })],
  ['leaves out the gas it used', (receipt, hash) => ({ ...receipt, transactionHash: hash, gasUsed: undefined })],
  ['leaves out the price of the gas', (receipt, hash) => ({ ...receipt, transactionHash: hash, effectiveGasPrice: null })],
]) {
  test(`a receipt that ${name} is none: the script waits for the right one`, opts, async () => {
    const { file, plan } = await buy();
    const seen = [];
    let [kept, run, asked, open] = [undefined, undefined, 0, undefined];
    relay.on.eth_sendRawTransaction = async ([raw], forward, { id }) => {
      if (!seen.includes(raw)) seen.push(raw);
      if (seen.length < 3 || open) return forward();
      kept = raw; // the node says it has it, and does not mine it yet
      return { jsonrpc: '2.0', id, result: keccak256(raw) };
    };
    relay.on.eth_getTransactionReceipt = async ([hash], forward, { id }) => {
      if (!kept || open || hash !== keccak256(kept)) return forward();
      const [earlier] = (await sent()).slice(-1);
      const receipt = await chain.rpc('eth_getTransactionReceipt', [earlier.hash]);
      if (++asked === 3) {
        open = me.book().entries.find((entry) => entry.hash === hash).state;
        await chain.rpc('eth_sendRawTransaction', [kept]);
      }
      return { jsonrpc: '2.0', id, result: wrong(receipt, hash) };
    };
    run = await me.run(file, LIMIT);
    assert.equal(open, 'open', `it was taken for the receipt after ${asked} answers`);
    assert.equal(run.code, 0, run.out);
    const all = await sent();
    assert.equal(all.length, plan.steps.length);
    const real = await Promise.all(all.map(({ hash }) => chain.client.getTransactionReceipt({ hash })));
    const paid = (receipt) => receipt.gasUsed * receipt.effectiveGasPrice + BigInt(receipt.l1Fee ?? 0);
    assert.deepEqual(me.book().entries.map(({ hash, state, fee }) => [hash, state, fee]), real.map((receipt) => [receipt.transactionHash, 'done', String(paid(receipt))]));
  });
}

test('a transaction that was never confirmed is replaced, not added to', opts, async () => {
  const { file } = await buy();
  const kept = [];
  const seen = new Set();
  let run;
  relay.on.eth_sendRawTransaction = async ([raw], forward, { id }) => {
    if (seen.add(raw).size < 3) return forward();
    kept.push(raw); // the node says it has it, and never mines it
    if (kept.length === 1) setTimeout(() => run.child.kill('SIGKILL'), 2_000);
    return { jsonrpc: '2.0', id, result: `0x${'0'.repeat(64)}` };
  };
  run = me.startRun(file, LIMIT);
  await run.done;
  relay.reset();
  const { file: next, plan } = await buy();
  const second = await me.run(next, LIMIT);
  assert.equal(second.code, 0, second.out);
  // The old one turns up after all
  await assert.rejects(chain.rpc('eth_sendRawTransaction', [kept[0]]), /nonce/i);
  assert.ok((await gone(plan)) <= LIMIT);
});

test('the limit holds over several runs, and a second one can not spend it twice', opts, async () => {
  const first = await buy();
  assert.equal((await me.run(first.file, LIMIT)).code, 0);
  const once = await gone(first.plan);
  const count = (await sent()).length;
  const again = await me.run(first.file, LIMIT);
  assert.match(again.out, /already carried out/);
  assert.equal((await sent()).length, count);
  // More money on the same numbers, until nothing is left of the limit
  for (let i = 0; i < 3; i++) {
    const next = await me.deep(['plan', 'zcash-q4', 'numbers.csv', '--limit', String(LIMIT), '--key-env', 'MY_KEY', '--out', `more${i}.json`]);
    if (next.code) break;
    assert.equal((await me.run(`more${i}.json`, LIMIT)).code, 0);
    assert.ok((await gone(first.plan)) <= LIMIT, `${await gone(first.plan)} went in`);
  }
  assert.ok((await gone(first.plan)) > once);
  // A plan made for a higher limit does not pass with the lower one
  const high = await buy([], 100);
  const refused = await me.run(high.file, LIMIT);
  show('over-limit', refused.out);
  assert.equal(refused.code, 1);
  assert.match(refused.out, /over the limit/);
  assert.ok((await gone(first.plan)) <= LIMIT);
});

test('two runs at once: one of them refuses', opts, async () => {
  const { file, plan } = await buy();
  const runs = await Promise.all([me.run(file, LIMIT), me.run(file, LIMIT), me.run(file, LIMIT)]);
  assert.equal(runs.filter((r) => r.code === 0 && /done\./.test(r.out)).length, 1);
  const refused = runs.filter((r) => /Another run for this wallet/.test(r.out));
  show('two-at-once', refused[0]?.out ?? '');
  assert.equal(refused.length, 2);
  assert.deepEqual((await sent()).map((tx) => tx.input), plan.steps.map((s) => s.tx.data));
});

// --- the record ------------------------------------------------------------------------------------

test('the record is lost: it refuses, and offers the figure from the chain', opts, async () => {
  const first = await buy();
  assert.equal((await me.run(first.file, LIMIT)).code, 0);
  const used = await gone(first.plan);
  rmSync(me.state, { recursive: true });
  const refused = await me.deep(['plan', 'zcash-q4', 'numbers.csv', '--limit', String(LIMIT), '--key-env', 'MY_KEY']);
  show('lost-record', refused.out);
  assert.equal(refused.code, 1);
  assert.match(refused.out, /--already-spent/);
  assert.ok(Math.abs(Number(/history, ([\d.]+) sUSDS net/.exec(refused.out)[1]) - used) < 0.001);
  const { plan } = await buy(['--already-spent', used.toFixed(6)]);
  assert.ok(Math.abs(N(plan.used) - used) < 0.001);
});

test('a record that can not be read stops everything', opts, async () => {
  const first = await buy();
  assert.equal((await me.run(first.file, LIMIT)).code, 0);
  writeFileSync(join(me.state, readdirSync(me.state).find((f) => f.endsWith('.json'))), '{"format":1,');
  const refused = await me.deep(['plan', 'zcash-q4', 'numbers.csv', '--limit', '30', '--key-env', 'MY_KEY']);
  assert.match(refused.out, /record of earlier runs cannot be read/);
});

test('the record can not be written: nothing is sent', opts, async () => {
  const { file } = await buy();
  // A folder where the draft goes makes every save fail
  const result = await me.deep(['run', file, '--confirm', '--limit', '30', '--key-env', 'MY_KEY'], {
    env: { NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent("import fs from 'node:fs';import {syncBuiltinESMExports} from 'node:module';fs.fsyncSync=()=>{throw Object.assign(new Error('full'),{code:'ENOSPC'})};syncBuiltinESMExports();")}` },
  });
  show('disk-full', result.out);
  await refusedSafely(result, /could not be saved \(ENOSPC\)/);
});

// --- the market ------------------------------------------------------------------------------------

/** Someone else buys or sells a market's token between the plan and the run. */
async function movePrice(plan, { market = 0, sell = 60 } = {}) {
  const other = person(chain.url);
  await chain.fund(other.address, { susds: units(1000) });
  const abi = parseAbi([
    'function approve(address,uint256)',
    'function splitPosition(address,address,uint256)',
    'function exactInputSingle((address tokenIn,address tokenOut,uint24 fee,address recipient,uint256 amountIn,uint256 amountOutMinimum,uint160 sqrtPriceLimitX96))',
  ]);
  const call = (functionName, args) => encodeFunctionData({ abi, functionName, args });
  const target = plan.steps.flatMap((s) => s.markets ?? [])[market];
  const leg = target.legs.find((l) => l.do === 'swap' && l.action === 'sell');
  const token = target.tokens[leg.side === 'YES' ? 0 : 1];
  const ROUTER = '0x179d8F8c811B8C759c33809dbc6c5ceDc62D05DD';
  const SWAP = '0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45';
  for (const [to, data] of [
    [SUSDS, call('approve', [ROUTER, units(sell)])],
    [ROUTER, call('splitPosition', [SUSDS, target.market, units(sell)])],
    [token, call('approve', [SWAP, units(sell)])],
    [SWAP, call('exactInputSingle', [{ tokenIn: token, tokenOut: SUSDS, fee: leg.fee, recipient: other.address, amountIn: units(sell), amountOutMinimum: 0n, sqrtPriceLimitX96: 0n }])],
  ]) {
    assert.equal((await chain.as(other.address, to, data)).status, 'success');
  }
  other.clean();
  return target;
}

test('the price moved between plan and run', opts, async () => {
  const { file, plan } = await buy();
  const target = await movePrice(plan);
  const result = await me.run(file, LIMIT);
  show('price-moved', result.out);
  await refusedSafely(result, /Prices moved since the plan was made/);
  assert.ok(result.out.includes(target.project));
});

test('the price moves between two steps of a run: the rest is not sent', opts, async () => {
  const { file, plan } = await buy();
  const last = plan.steps.at(-1).markets[0];
  const index = plan.steps.flatMap((s) => s.markets ?? []).indexOf(last);
  const seen = new Set();
  relay.on.eth_sendRawTransaction = async ([raw], forward) => {
    const answer = await forward();
    if (!seen.has(raw) && seen.add(raw).size === 3) await movePrice(plan, { market: index });
    return answer;
  };
  const result = await me.run(file, LIMIT);
  show('price-moved-midway', result.out);
  assert.equal(result.code, 1);
  assert.match(result.out, /trial of it fails\. Prices moved/);
  assert.match(result.out, /NOT DONE 5/);
  assert.equal((await sent()).length, 4);
  // And the rest can be planned from there
  const next = await buy();
  assert.equal((await me.run(next.file, LIMIT)).code, 0);
  assert.ok((await gone(plan)) <= LIMIT);
});

test('a plan of 16 minutes ago is refused', opts, async () => {
  const { file } = await buy();
  await chain.rpc('evm_increaseTime', [16 * 60]);
  await chain.rpc('evm_mine');
  await refusedSafely(await me.run(file, LIMIT), /minutes old/);
});

test('a closed contest: no plan, and no run of an older plan', opts, async () => {
  const { file } = await buy();
  await chain.rpc('evm_setNextBlockTimestamp', [Date.parse('2026-12-29T20:00:00Z') / 1000]);
  await chain.rpc('evm_mine');
  const plan = await me.deep(['plan', 'zcash-q4', 'numbers.csv', '--limit', '30', '--key-env', 'MY_KEY']);
  show('closed', plan.out);
  await refusedSafely(plan, /takes no new trades: it closed on 2026-12-29/);
  await refusedSafely(await me.run(file, LIMIT), /minutes old|closed/);
});

test('a question that has an answer closes the contest, whatever the date', opts, async () => {
  const { file, plan } = await buy();
  await answer(plan.steps.at(-1).markets[0].market);
  await refusedSafely(await me.run(file, LIMIT), /takes no new trades: 1 of its 55 markets already have an answer/);
  await refusedSafely(await me.deep(['plan', 'zcash-q4', 'numbers.csv', '--limit', '30', '--key-env', 'MY_KEY']), /already have an answer/);
});

const REALITY = '0x0eF940F7f053a2eF5D6578841072488aF0c7d89A';
async function answer(market) {
  const questionId = (
    await chain.client.readContract({ address: market, abi: parseAbi(['function questionsIds() view returns (bytes32[])']), functionName: 'questionsIds' })
  )[0];
  await chain.fund(me.address, { susds: units(200) });
  const other = person(chain.url);
  await chain.rpc('anvil_setBalance', [other.address, '0x8ac7230489e80000']);
  const data = encodeFunctionData({ abi: parseAbi(['function submitAnswer(bytes32,bytes32,uint256) payable']), args: [questionId, `0x${'0'.repeat(64)}`, 0n] });
  assert.equal((await chain.as(other.address, REALITY, data, 10n ** 16n)).status, 'success');
  other.clean();
}

// --- the node --------------------------------------------------------------------------------------

for (const status of [429, 500, 503]) {
  test(`the node answers ${status}`, opts, async () => {
    const { file } = await buy();
    relay.status = status;
    const result = await me.run(file, LIMIT);
    show(`node-${status}`, result.out);
    await refusedSafely(result, /did not give a usable answer/);
  });
}

test('the node cuts the connection', opts, async () => {
  const { file } = await buy();
  relay.on['*'] = () => Promise.reject(drop);
  await refusedSafely(await me.run(file, LIMIT), /did not give a usable answer/);
});

test('the node is on another chain', opts, async () => {
  const { file } = await buy();
  const base = await startChain({ chainId: 8453, fork: false });
  const result = await me.run(file, LIMIT, { rpc: base.url });
  base.stop();
  show('wrong-chain', result.out);
  await refusedSafely(result, /Wrong chain/);
});

test('the node answers late or not at all now and then, and the run still ends well', opts, async () => {
  let n = 0;
  relay.on['*'] = async (_, forward) => {
    n++;
    if (n % 3 === 0) await wait(700);
    if (n % 7 === 0) throw drop;
    return forward();
  };
  const { file, plan } = await buy();
  const result = await me.run(file, LIMIT);
  assert.equal(result.code, 0, result.out);
  assert.deepEqual((await sent()).map((tx) => tx.input), plan.steps.map((s) => s.tx.data));
});

test('the answer to a sent transaction gets lost: it is found by its hash, not sent twice', opts, async () => {
  const { file, plan } = await buy();
  relay.on.eth_sendRawTransaction = async (_, forward) => {
    await forward();
    throw drop;
  };
  const result = await me.run(file, LIMIT);
  assert.equal(result.code, 0, result.out);
  assert.deepEqual((await sent()).map((tx) => tx.input), plan.steps.map((s) => s.tx.data));
});

// --- the money -------------------------------------------------------------------------------------

test('too little sUSDS, and too little ETH', opts, async () => {
  const { file } = await buy();
  await chain.fund(me.address, { susds: units(5) });
  const poor = await me.run(file, LIMIT);
  show('too-little-susds', poor.out);
  await refusedSafely(poor, /holds 5 sUSDS, and this plan needs/);
  await chain.fund(me.address, { susds: units(200), eth: 10n ** 12n });
  const noGas = await me.run(file, LIMIT);
  show('too-little-eth', noGas.out);
  await refusedSafely(noGas, /network fees need about/);
});

test('network fees go far past what was expected: it stops', opts, async () => {
  const { file, plan } = await buy();
  await chain.rpc('anvil_setNextBlockBaseFeePerGas', [`0x${(5n * 10n ** 9n).toString(16)}`]);
  await chain.rpc('evm_mine');
  await chain.fund(me.address, { susds: units(200), eth: 10n ** 18n });
  const result = await me.run(file, LIMIT);
  show('fees', result.out);
  await refusedSafely(result, /Network fees are too high for this plan/);
  assert.ok(BigInt(plan.maxFee) >= 3n * BigInt(plan.expectedFee));
});

test('network fees allow the first step but not all of them: it does not start', opts, async () => {
  const { file, plan } = await buy();
  await chain.fund(me.address, { susds: units(200), eth: 10n ** 18n });
  const gas = plan.steps.reduce((sum, step) => sum + BigInt(step.gas), 0n);
  const price = (BigInt(plan.maxFee) * 3n) / gas;
  assert.ok(price * BigInt(plan.steps[0].gas) * 2n < BigInt(plan.maxFee), 'the first step alone fits');
  await chain.rpc('anvil_setNextBlockBaseFeePerGas', [`0x${price.toString(16)}`]);
  await chain.rpc('evm_mine');
  await refusedSafely(await me.run(file, LIMIT), /Network fees are too high for this plan/);
});

// --- what the person types -------------------------------------------------------------------------

test('run refuses without --confirm, a limit, or a key', opts, async () => {
  const { file } = await buy();
  await refusedSafely(await me.deep(['run', file, '--limit', '30', '--key-env', 'MY_KEY']), /needs --confirm/);
  await refusedSafely(await me.deep(['run', file, '--confirm', '--key-env', 'MY_KEY']), /needs --limit/);
  await refusedSafely(await me.deep(['run', file, '--confirm', '--limit', '30']), /where the key is/);
  await refusedSafely(await me.deep(['run', file, '--confirm', '--limit', '30', me.key]), /looks like a private key/);
  await refusedSafely(await me.run(file, 29), /over the limit/);
});

test('a plan file that was changed is refused', opts, async () => {
  const { plan } = await buy();
  const mine = '0x000000000000000000000000000000000000dEaD';
  const bend = async (change, pattern) => {
    const copy = structuredClone(plan);
    change(copy);
    me.file('bent.json', JSON.stringify(copy));
    await refusedSafely(await me.run('bent.json', 1000), pattern);
  };
  await bend((p) => (p.steps[1].tx.to = mine), /changed after it was made/);
  // ...also by someone who works out the id again
  const { createHash } = await import('node:crypto');
  const seal = (p) => (p.id = createHash('sha256').update(JSON.stringify({ ...p, id: undefined })).digest('hex'));
  await bend((p) => { p.steps[1].tx.data = p.steps[1].tx.data.replace(/0{24}[0-9a-f]{40}/, `${'0'.repeat(24)}${mine.slice(2)}`); seal(p); }, /does not match what the plan says/);
  await bend((p) => { p.steps[2].markets[0].legs.find((l) => l.do === 'swap').minOut = '1'; seal(p); }, /does not match what the plan says/);
  await bend((p) => { p.slippageBps = 5000; seal(p); }, /too much slippage/);
  const thief = person(relay.url);
  await chain.fund(thief.address, { susds: units(200) });
  thief.file('plan.json', JSON.stringify(plan));
  assert.match((await thief.run('plan.json', 1000)).out, /was made for the wallet/);
  thief.clean();
});

test('a bad numbers file is never planned', opts, async () => {
  const [header, one, two, ...rest] = numbers.trim().split('\n');
  const cases = {
    unknown: [[header, one, 'No Such Proposal,0.4'], /No Such Proposal/],
    duplicate: [[header, one, one], /already on line 2/],
    range: [[header, one.replace(/[\d.]+$/, '70')], /70/],
    header: [['name,number', one], /project,probability/],
    empty: [[header], /no/i],
  };
  for (const [name, [lines, pattern]] of Object.entries(cases)) {
    me.file('bad.csv', lines.join('\n'));
    const result = await me.deep(['plan', 'zcash-q4', 'bad.csv', '--limit', '30', '--key-env', 'MY_KEY']);
    show(`file-${name}`, result.out);
    await refusedSafely(result, pattern);
    assert.match(result.out, /Nothing was planned/);
  }
  assert.ok(two && rest.length);
});

test('the trade wallet already holds more than the limit', opts, async () => {
  const { plan: probe } = await buy();
  await chain.rpc('anvil_dealERC20', [probe.tradeWallet, SUSDS, `0x${units(80).toString(16)}`]);
  const { file, plan, out } = await buy();
  show('holds-more', out);
  assert.match(out, /already holds 80 sUSDS, more than the limit/);
  assert.ok(!plan.steps.some((s) => s.kind === 'deposit'), 'nothing is added to it');
  assert.equal((await me.run(file, LIMIT)).code, 0);
  assert.ok(80 - N(await chain.balance(SUSDS, plan.tradeWallet)) <= LIMIT);
  assert.equal(await chain.balance(SUSDS, me.address), units(200));
});

test('a lock left by a killed run does not stop the next one', opts, async () => {
  const { file } = await buy();
  const lock = join(me.state, `10-${me.address.toLowerCase()}.lock`);
  writeFileSync(lock, '999999999');
  assert.equal((await me.run(file, LIMIT)).code, 0);
  assert.throws(() => unlinkSync(lock), /ENOENT/);
});
