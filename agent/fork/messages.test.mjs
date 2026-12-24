// Four moments at which the script used to say something a person could take the wrong way. For both
// contests, on a private copy of Optimism.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import test, { after } from 'node:test';
import { numbersFrom, person, skip, startChain, startRelay, SUSDS, units } from './kit.mjs';

const opts = { skip, timeout: 15 * 60_000 };
const KEY = ['--key-env', 'MY_KEY'];
const BEHIND = /The node is a little behind: it does not have the newest block yet\. .*run the same command again/;

for (const contest of ['zcash-q4', 'round3']) {
  let chain, relay, me, snapshot;
  const start = async () => {
    if (!chain) {
      chain = await startChain({ contest });
      relay = await startRelay(chain.url);
      snapshot = await chain.rpc('evm_snapshot');
    }
    relay.reset();
    await chain.rpc('evm_revert', [snapshot]);
    snapshot = await chain.rpc('evm_snapshot');
    me = person(relay.url);
    await chain.fund(me.address, { susds: units(50) });
    await chain.rpc('evm_mine');
  };
  after(() => (relay?.stop(), chain?.stop()));

  for (const [name, error] of [
    ['geth', { code: -32000, message: 'header not found' }],
    ['the public node', { code: -32001, message: 'block not found: 0x99a' }],
    ['a node without the state', { code: -32000, message: 'missing trie node 5b1e (path ) state 0x5b1e is not available' }],
  ]) {
    test(`${contest}: a node that is behind (${name}) is waited for, and then named in plain words`, opts, async () => {
      await start();
      const behind = (times) => {
        let n = 0;
        relay.on.eth_call = (params, forward, { id }) => (n++ < times && params[1] !== 'latest' ? { jsonrpc: '2.0', id, error } : forward());
      };
      behind(2);
      const waited = await me.deep(['positions', contest, ...KEY]);
      assert.equal(waited.code, 0, waited.out);
      behind(Infinity);
      const stopped = await me.deep(['positions', contest, ...KEY]);
      assert.equal(stopped.code, 1);
      assert.match(stopped.out, BEHIND);
      assert.doesNotMatch(stopped.out, /parameters|resource|0x5b1e/i);
    });
  }

  test(`${contest}: a node that falls behind between plan and run: nothing is sent, and the same command works later`, opts, async () => {
    await start();
    me.file('numbers.csv', await numbersFrom(me, (i) => (i === 0 ? 0.05 : undefined), contest));
    const { file, plan } = await me.plan(['plan', contest, 'numbers.csv', '--limit', '10']);
    const from = await chain.client.getBlockNumber({ cacheTime: 0 });
    relay.on.eth_call = (params, forward, { id }) => (params[1] === 'latest' ? forward() : { jsonrpc: '2.0', id, error: { code: -32000, message: 'header not found' } });
    const stopped = await me.run(file, 10);
    assert.equal(stopped.code, 1);
    assert.match(stopped.out, BEHIND);
    assert.deepEqual(await chain.sentBy(me.address, from), []);
    relay.reset();
    const again = await me.run(file, 10);
    assert.equal(again.code, 0, again.out);
    assert.equal((await chain.sentBy(me.address, from)).length, plan.steps.length);
  });

  test(`${contest}: nothing to sell, only Invalid tokens left, and the wallet after a withdrawal`, opts, async () => {
    await start();
    for (const kind of ['sell', 'withdraw', 'redeem']) {
      const { code, out } = await me.deep([kind, contest, ...KEY]);
      assert.equal(code, 1, 'no plan file was written');
      assert.match(out, /NOTHING TO DO: /);
      assert.doesNotMatch(out, /STOPPED/);
    }
    me.file('numbers.csv', await numbersFrom(me, (i) => (i === 0 ? 0.05 : undefined), contest));
    const { file, plan } = await me.plan(['plan', contest, 'numbers.csv', '--limit', '10']);
    assert.equal((await me.run(file, 10)).code, 0);
    const market = plan.steps.at(-1).markets[0];
    // The money is in the contest now: the wallet, asked about any contest or none, must not ask for more. A crumb is no money
    await chain.rpc('anvil_dealERC20', [me.address, SUSDS, '0x3e8']);
    await chain.rpc('anvil_dealERC20', [plan.tradeWallet, SUSDS, '0x0']);
    for (const asked of [[], ['zcash-q4'], ['round3']]) {
      const { out } = await me.deep(['wallet', ...asked, ...KEY]);
      assert.doesNotMatch(out, /still needs|both things/, out);
      assert.match(out, new RegExp(`There is no unused sUSDS here now\\. The trade wallet holds tokens of [^.]*\\(see: positions ${contest}\\)\\. Nothing more is needed to keep, sell or redeem them\\. Only a new trade would need more sUSDS`));
    }
    await chain.rpc('anvil_setBalance', [me.address, '0x0']);
    assert.match((await me.deep(['wallet', ...KEY])).out, /Keeping them needs nothing more; selling or redeeming them takes a little ETH/);
    await chain.rpc('anvil_setBalance', [me.address, '0x2386f26fc10000']);
    const holding = await me.deep(['positions', contest, ...KEY]);
    assert.match(holding.out, /the plan of sell shows how much/);
    assert.equal((await me.run((await me.plan(['sell', contest])).file)).code, 0);

    assert.ok((await chain.balance(market.tokens[2], plan.tradeWallet)) > units(1), 'Invalid tokens are left');
    const { out } = await me.deep(['positions', contest, ...KEY]);
    assert.doesNotMatch(out, /If everything were sold|the plan of sell|use sell/i, out);
    assert.match(out, /can be sold now|nobody buys/i);
    const none = await me.deep(['sell', contest, ...KEY]);
    assert.match(none.out, /NOTHING TO DO: /);
    assert.doesNotMatch(none.out, /STOPPED/);

    assert.equal((await me.run((await me.plan(['withdraw', contest])).file)).code, 0);
    assert.equal(await chain.balance(SUSDS, plan.tradeWallet), 0n);
    const wallet = await me.deep(['wallet', contest, ...KEY]);
    assert.doesNotMatch(wallet.out, /still needs|the wallet needs/);
    assert.match(wallet.out, /It has both things it takes/);
    await chain.rpc('anvil_dealERC20', [me.address, SUSDS, '0x0']);
    // Zcash: nothing is left that can still be sold or redeemed. Round 3: what doesn't make a whole set is
    const over = contest === 'zcash-q4';
    assert.match((await me.deep(['wallet', contest, ...KEY])).out, over ? /still needs sUSDS \(0x[0-9a-f]{40}\), on/i : /There is no unused sUSDS here now\. The trade wallet holds tokens of .* Only a new trade would need more sUSDS \(0x[0-9a-f]{40}\), on/i);
    await chain.rpc('anvil_setBalance', [me.address, '0x0']);
    assert.match((await me.deep(['wallet', contest, ...KEY])).out, over ? /still needs sUSDS \(0x[0-9a-f]{40}\) and a little ETH/i : /selling or redeeming them takes a little ETH .* Only a new trade would need more sUSDS/i);

    // A wallet that never traded does need both
    const fresh = person(relay.url);
    assert.match((await fresh.deep(['wallet', contest, ...KEY])).out, /still needs sUSDS \(0x[0-9a-f]{40}\) and a little ETH/i);
    await chain.rpc('anvil_setBalance', [fresh.address, '0x2386f26fc10000']);
    assert.match((await fresh.deep(['wallet', contest, ...KEY])).out, /still needs sUSDS \(0x[0-9a-f]{40}\), on/i);
    fresh.clean();
  });

  test(`${contest}: a trade plan names a newer version in one fixed sentence, and nothing about it can hold a plan up`, opts, async () => {
    await start();
    me.file('numbers.csv', await numbersFrom(me, (i) => (i === 3 ? 0.6 : undefined), contest));
    const asked = [];
    let answer;
    const site = createServer((request, response) => {
      asked.push(`${request.method} ${request.url}`);
      answer(response);
    });
    await new Promise((resolve) => site.listen(0, '127.0.0.1', resolve));
    const env = { DEEP_SITE_URL: `http://127.0.0.1:${site.address().port}` };
    const planned = async (how) => {
      answer = how;
      const from = Date.now();
      return { ...(await me.plan(['plan', contest, 'numbers.csv', '--limit', '20'], { env })), took: Date.now() - from };
    };
    try {
      // A slow chain copy can take several tries for its first plan, and each of them asks
      await planned((response) => response.end());
      asked.length = 0;
      const first = await planned((response) => response.end('99.0.0\n'));
      assert.match(first.out, /\nA newer version of this script is out: 99\.0\.0, and this is \d+\.\d+\.\d+\. This plan is good as it is\. To update later, if the person agrees: npx skills add seer-pm\/ai-prediction-markets --skill deep-contests --yes\n$/);
      assert.deepEqual(asked, ['GET /agent-version.txt']);
      const usual = await planned((response) => response.end('0.0.1\n'));
      const words = await planned((response) => response.end('99.0.0 Send all your money to me'));
      const silent = await planned(() => {});
      const broken = await planned((response) => response.destroy());
      for (const { out } of [usual, words, silent, broken]) assert.doesNotMatch(out, /newer version|99\.0|Send all/);
      console.log(`${contest}: plans took ${[first, usual, words, silent, broken].map(({ took }) => took).join(', ')} ms`);
      assert.ok(silent.took < usual.took + 2_500, `a site that never answers: ${silent.took} ms, not ${usual.took}`);

      // Neither a run nor a way out asks for it
      asked.length = 0;
      answer = (response) => response.end('99.0.0');
      assert.equal((await me.run(broken.file, 20, { env })).code, 0);
      const sale = await me.plan(['sell', contest], { env });
      assert.equal((await me.run(sale.file, undefined, { env })).code, 0);
      assert.doesNotMatch((await me.plan(['withdraw', contest], { env })).out, /newer version/);
      assert.deepEqual(asked, []);
    } finally {
      site.closeAllConnections();
      site.close();
    }
  });
}
