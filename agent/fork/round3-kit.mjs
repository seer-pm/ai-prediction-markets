// What the Round 3 tests share: one chain copy with a relay in front, and a fresh person for each test.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, beforeEach } from 'node:test';
import { drop, numbersFrom, otherPerson, person, skip, startChain, startRelay, SUSDS, units, wait } from './kit.mjs';

export const N = (value) => Number(value) / 1e18;
export const HAD = 200;
export const opts = { skip, timeout: 15 * 60_000 };
export const KEY = ['--key-env', 'MY_KEY'];
export const ok = (result) => assert.equal(result.code, 0, result.out);

const source = readFileSync(new URL('../../src/utils/originalityR3V3Markets.ts', import.meta.url), 'utf8');
export const TOP = /PARENT_MARKET_ID: Address = "(0x\w+)"/.exec(source)[1];
export const TOP_INVALID = /PARENT_INVALID_TOKEN: Address =\s*"(0x\w+)"/.exec(source)[1];
export const BUNDLES = [...source.matchAll(/marketId: "(0x\w+)",\s*collateralToken: "(0x\w+)",\s*wrappedTokens: \[([^\]]+)\]/g)].map(([, id, money, list]) => ({ id, money, tokens: list.match(/0x\w{40}/g) }));
export const REPOS = [...source.matchAll(/repo: "([^"]+)", address: "(0x\w+)", bundle: (\d), slot: (\d+)/g)].map(([, repo, id, bundle, slot]) => ({ repo, id, bundle: Number(bundle), slot: Number(slot), money: BUNDLES[bundle].tokens[slot] }));

/** Call once per file. What it gives is filled in before each test. */
export function round3() {
  const at = {};
  let snapshot;
  before(async () => {
    if (skip) return;
    at.chain = await startChain({ contest: 'round3' });
    at.relay = await startRelay(at.chain.url);
    const first = person(at.chain.url);
    at.names = (await numbersFrom(first, () => undefined, 'round3')).trim().split('\n').slice(1);
    first.clean();
    snapshot = await at.chain.rpc('evm_snapshot');
  });
  after(() => {
    at.relay?.stop();
    at.chain?.stop();
  });
  beforeEach(async () => {
    if (skip) return;
    const { chain, relay } = at;
    relay.reset();
    await chain.rpc('evm_revert', [snapshot]);
    snapshot = await chain.rpc('evm_snapshot');
    at.me = person(relay.url);
    await chain.fund(at.me.address, { susds: units(HAD) });
    await chain.rpc('anvil_setNextBlockBaseFeePerGas', ['0xf4240']);
    await chain.rpc('evm_mine');
    at.start = await chain.client.getBlockNumber({ cacheTime: 0 });
  });
  return Object.assign(at, {
    /** A numbers file: { place of the repository in the list: number }. */
    numbers: (map, name = 'numbers.csv') => at.me.file(name, `repo,originality\n${Object.entries(map).map(([i, p]) => `${at.names[i]}${p}`).join('\n')}\n`),
    buy: (limit, { file = 'numbers.csv', more = [], ...options } = {}) => at.me.plan(['plan', 'round3', file, '--limit', String(limit), ...more], options),
    sell: (more = [], options) => at.me.plan(['sell', 'round3', ...more], options),
    sent: () => at.chain.sentBy(at.me.address, at.start),
    /** What left the person's own wallet, and what is in the contest: both read from the chain. */
    left: async () => N(units(HAD) - (await at.chain.balance(SUSDS, at.me.address))),
    inContest: async (plan) => N(units(HAD) - (await at.chain.balance(SUSDS, at.me.address)) - (await at.chain.balance(SUSDS, plan.tradeWallet))),
    held: (plan, token) => at.chain.balance(token, plan.tradeWallet),
    /** Kills the script when its `n`th transaction is (about to be) sent, or just after. */
    async cutAt(n, when, file, limit, options) {
      const seen = new Set();
      let run;
      at.relay.on.eth_sendRawTransaction = async ([raw], forward) => {
        if (seen.has(raw) || seen.add(raw).size !== n) return forward();
        if (when === 'before') run.child.kill('SIGKILL');
        const answer = await (when === 'before' ? undefined : forward());
        if (when === 'after') run.child.kill('SIGKILL');
        await wait(300);
        return answer ?? Promise.reject(drop);
      };
      const before = (await at.sent()).length;
      run = at.me.start(['run', file, '--confirm', ...(limit === undefined ? [] : ['--limit', String(limit)]), ...KEY], options);
      const cut = await run.done;
      assert.notEqual(cut.code, 0, 'it was cut off');
      const expected = before + (when === 'after' ? n : n - 1);
      for (let i = 0; i < 100 && (await at.sent()).length < expected; i++) await wait(200); // taken, not mined yet
      assert.equal((await at.sent()).length, expected);
      at.relay.reset();
      await at.chain.rpc('evm_mine'); // two plans of one block are the same plan
      return cut;
    },
    /** Somebody with some of a repository's own token, and money left. */
    async neighbour(repo, amount) {
      const { bundle, money } = REPOS[repo];
      const other = await otherPerson(at.chain, amount + 100);
      await other.mint(TOP, amount);
      await other.mint(BUNDLES[bundle].id, amount, BUNDLES[bundle].money);
      return Object.assign(other, { money, market: REPOS[repo].id });
    },
  });
}
