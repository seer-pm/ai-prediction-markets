// Round 3 with results: the first answer closes it for new trades, and redeem follows the results level
// by level, on a private copy of Optimism.
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { answer, numbersFrom, person, resolve, skip, startChain, SUSDS, units } from './kit.mjs';

const N = (text) => Number(text) / 1e18;
const opts = { skip, timeout: 20 * 60_000 };
const KEY = ['--key-env', 'MY_KEY'];
const NUMBERS = { 1: 0.9, 2: 0.1, 67: 0.5 }; // two in Bundle A, one in Bundle C
let chain, me;
before(async () => {
  if (skip) return;
  chain = await startChain({ contest: 'round3' });
  me = person(chain.url);
  me.file('numbers.csv', await numbersFrom(me, (i) => NUMBERS[i + 1], 'round3'));
});
after(() => {
  chain?.stop();
  me?.clean();
});
const redeem = async () => {
  const made = await me.plan(['redeem', 'round3']);
  const done = await me.run(made.file);
  assert.equal(done.code, 0, done.out);
  if (process.env.OUT) console.log(made.out);
  return made;
};

test('results come in level by level, and what is held turns into sUSDS', opts, async () => {
  await chain.fund(me.address, { susds: units(40) });
  const { file, plan } = await me.plan(['plan', 'round3', 'numbers.csv', '--limit', '20']);
  const markets = plan.steps.flatMap((s) => s.markets ?? []);
  assert.deepEqual(markets.map((m) => m.project).filter((p) => p.startsWith('Bundle')), ['Bundle A + Bundle B + Bundle C', 'Bundle A', 'Bundle C'], 'a bundle without a number is not opened');
  assert.equal((await me.run(file, 20)).code, 0);
  const [top, a, c] = markets;
  const [first, second, third] = markets.slice(3);
  const held = (token) => chain.balance(token, plan.tradeWallet);
  const early = await me.deep(['redeem', 'round3', ...KEY]);
  assert.match(early.out, /NOTHING TO DO: None of the \d+ markets you hold tokens in is resolved yet/);

  // Scores of 60 and 100 are posted; the second repository's question is voided
  await answer(chain, first.market, 60n * 10n ** 18n);
  const late = await me.deep(['plan', 'round3', 'numbers.csv', '--limit', '30', ...KEY]);
  assert.equal(late.code, 1);
  assert.match(late.out, /takes no new trades: its question "What will be the average originality score of ethereum\/py_ecc in Round 3[^"]+" has an answer\. .*trading by hand goes on at deep\.seer\.pm\./);
  assert.match((await me.deep(['contest', 'round3'], { withKey: false })).out, /CLOSED for new trades: its question "What will be the average originality score of ethereum\/py_ecc/);
  await answer(chain, second.market, 2n ** 256n - 1n);
  await answer(chain, third.market, 100n * 10n ** 18n);
  await resolve(chain, [first.market, second.market, third.market]);

  const own = Object.fromEntries(await Promise.all([[first, a.tokens[0]], [second, a.tokens[1]], [third, c.tokens[0]]].map(async ([m, token]) => [m.project, { token, idle: await held(token), tokens: await Promise.all(m.tokens.map(held)) }])));
  const one = await redeem();
  assert.match(one.out, /Comes back now: no sUSDS/);
  assert.match(one.out, /not resolved yet\. Redeem again later for those: sUSDS comes only once the last level/);
  const gives = ({ idle, tokens: [down, up, invalid] }, [d, u, i]) => idle + (down * d) / 100n + (up * u) / 100n + (invalid * i) / 100n;
  const near = (x, y, what) => assert.ok(x - y < 1000n && y - x < 1000n, `${what}: ${N(x)} and ${N(y)}`);
  near(await held(own[first.project].token), gives(own[first.project], [40n, 60n, 0n]), 'a score of 60');
  near(await held(own[second.project].token), gives(own[second.project], [0n, 0n, 100n]), 'a void question');
  near(await held(own[third.project].token), gives(own[third.project], [0n, 100n, 0n]), 'a score of 100');
  assert.equal(await held(first.tokens[2]), own[first.project].tokens[2], 'tokens that pay nothing stay');

  // Evaluated: the 1st and the 6th repository of Bundle A, two of Bundle B, the 1st one of Bundle C
  const b = '0x' + (await import('node:fs')).readFileSync(new URL('../../src/utils/originalityR3V3Markets.ts', import.meta.url), 'utf8').match(/marketId: "0x([0-9a-f]{40})"/g)[1].slice(13, -1);
  await answer(chain, a.market, 0b100001n);
  await answer(chain, b, 0b11n);
  await answer(chain, c.market, 0b1n);
  await resolve(chain, [a.market, b, c.market]);
  const [tokenA, sixth, tokenC] = [await held(own[first.project].token), await held(a.tokens[5]), await held(own[third.project].token)];
  const [bundleA, bundleB, bundleC] = await Promise.all(top.tokens.slice(0, 3).map(held));
  assert.ok(sixth > units(19), 'the tokens of repositories without a number are there too');
  await redeem();
  near(await held(top.tokens[0]), bundleA + (tokenA + sixth) / 2n, 'Bundle A');
  near(await held(top.tokens[2]), bundleC + tokenC, 'Bundle C');
  assert.equal(await held(own[second.project].token) > 0n, true, 'a repository that is not evaluated pays nothing, and its tokens are left alone');

  await answer(chain, top.market, [2n, 2n, 1n]);
  await resolve(chain, [top.market]);
  const last = await redeem();
  const expected = ((await Promise.resolve(bundleA + (tokenA + sixth) / 2n)) * 2n) / 5n + (bundleB * 2n) / 5n + (bundleC + tokenC) / 5n;
  near(await chain.balance(SUSDS, plan.tradeWallet), expected, 'sUSDS in the end');
  assert.ok(Math.abs(N(last.plan.back.about) - N(expected)) < 1e-9, 'as the plan said');
  console.log('put in 20, came back:', N(expected));

  const nothing = await me.deep(['redeem', 'round3', ...KEY]);
  assert.match(nothing.out, /NOTHING TO DO: The trade wallet holds no token that pays anything/);
  const positions = await me.deep(['positions', 'round3', ...KEY]);
  assert.doesNotMatch(positions.out, /use redeem|If everything were sold/, positions.out);
});
