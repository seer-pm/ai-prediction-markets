// A contest run and Sell all when a provider's answer to a sent batch is late, lost or missing: each batch is on
// the chain once. The built site against a private copy of Optimism, with pretend money; what is measured is
// what moved there.
//
//   npm run build && ANVIL=<path to anvil> node --test e2e/run-sent-once.test.mjs
//
// Skipped without ANVIL (foundry). SHOTS, DIST, ONLY, VIEW: as in trading-usability.test.mjs. About eight minutes a width.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keccak256, parseTransaction, recoverTransactionAddress } from 'viem';
import { openSite, shares, SITE, startChain, SUSDS } from './chain-copy.mjs';

const { ANVIL, SHOTS, ONLY, VIEW = 'desktop', DIST = 'dist' } = process.env;
const view = {
  desktop: { name: 'desktop', options: { reducedMotion: 'reduce', colorScheme: 'light', viewport: { width: 1440, height: 900 } } },
  phone: { name: 'phone', options: { reducedMotion: 'reduce', colorScheme: 'dark', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 } },
}[VIEW];
const MINT = 10;
const nudged = (price) => Number((price > 0.5 ? price - 0.15 : price + 0.15).toFixed(3));

/**
 * Stands between the page and the chain copy, and tells the first provider from the one asked after it.
 * `rules.onSend(tx, n)` says what becomes of the nth batch the run key signs, once for the same bytes:
 * - "late": the first provider takes it and never answers; the next one, asked then, knows its nonce as used.
 * - "kept": the same answers, but the batch is not on the chain yet; `rules.release()` puts it there.
 * `rules.lookUps` breaks the questions about what became of one: "fail", or a time (ms) until which there is no receipt.
 * `rules.behind` is a block that the first provider has not got past, while the other one fails those questions.
 */
async function relay(context, chain) {
  const rules = { batches: [], onSend: undefined, lookUps: undefined, behind: undefined, release: undefined };
  const ask = async (body) => (await fetch(chain.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json();
  const isOurs = (hash) => rules.batches.some((batch) => batch.hash === hash);
  await context.route('**/*', async (route) => {
    const req = route.request();
    if (req.method() !== 'POST') return route.fallback();
    let body;
    try { body = req.postDataJSON(); } catch { return route.fallback(); }
    const { method, params = [], id } = body ?? {};
    const reply = (rest) => route.fulfill({ json: { jsonrpc: '2.0', id, ...rest } }).catch(() => {});
    const isFirst = new URL(req.url()).host !== 'mainnet.optimism.io';
    if (rules.lookUps || rules.behind) {
      const isAbout = method === 'eth_getTransactionCount' || (method === 'eth_getBlockByNumber' && params[1] === true)
        || (method === 'eth_getTransactionReceipt' && isOurs(params[0]));
      if (isAbout && (rules.lookUps === 'fail' || (rules.behind && !isFirst))) return route.fulfill({ status: 503, body: '' }).catch(() => {});
      if (method === 'eth_getTransactionReceipt' && isOurs(params[0]) && Date.now() < rules.lookUps) return reply({ result: null });
      if (rules.behind) {
        if (method === 'eth_blockNumber') return reply({ result: `0x${rules.behind.toString(16)}` });
        if (method === 'eth_getTransactionReceipt' && isOurs(params[0])) return reply({ result: null });
        const block = { eth_getTransactionCount: params[1], eth_call: params[1], eth_getBlockByNumber: params[0] }[method];
        if (/^0x/.test(block) && BigInt(block) > rules.behind) return reply({ error: { code: -32000, message: 'header not found' } });
      }
    }
    if (method !== 'eth_sendRawTransaction') return route.fallback();
    const [raw] = params;
    const hash = keccak256(raw);
    let batch = rules.batches.find((one) => one.hash === hash);
    if (!batch) {
      const { nonce, data, to } = parseTransaction(raw);
      batch = { hash, raw, nonce, data, to, key: await recoverTransactionAddress({ serializedTransaction: raw }) };
      const isRun = data && data !== '0x';
      if (isRun) {
        rules.batches.push(batch);
        batch.fate = await rules.onSend?.(batch, rules.batches.length);
      }
    }
    if (batch.fate === 'late' && isFirst) { await ask(body); return; } // taken, and no answer
    if (batch.fate === 'kept') {
      if (!isFirst) return reply({ error: { code: -32000, message: 'nonce too low' } });
      rules.release = () => ask(body);
      return;
    }
    const { error, result } = await ask(body);
    return reply(error ? { error } : { result });
  });
  return rules;
}

test(`Each batch is sent once (${VIEW})`, { skip: !ANVIL && 'set ANVIL to the path of anvil (foundry)', timeout: 30 * 60_000 }, async (t) => {
  const { kit, chromium } = await import('./dev-kit.mjs');
  const [user] = kit.PRETEND_ADDRESSES;
  const { marketsData, markets } = await (await fetch(`${SITE}/.netlify/functions/get-zcash-markets-data?round=zcash-q4&fresh=1`)).json();
  const priced = Object.entries(marketsData).filter(([, m]) => m.yesPrice > 0.1 && m.yesPrice < 0.9 && m.noPrice);
  const rows = priced.map(([project, m]) => ({ project, probability: nudged(m.yesPrice) }));
  const yesOf = ([, { id }]) => markets.find((m) => m.id.toLowerCase() === id.toLowerCase()).wrappedTokens[0];
  const held = priced.slice(0, 2).map(yesOf);

  const chain = await startChain(ANVIL);
  let browser;
  try {
    const holder = chain.tradeWalletOf(user);
    await chain.gasFor(user);
    await chain.createTradeWallet(user);
    await chain.deal(holder, SUSDS, shares(100));
    browser = await chromium.launch({ headless: true });
    const susds = () => chain.read(SUSDS, 'balanceOf', [holder]);

    const step = (name, seedRows, body) =>
      t.test(name, { skip: !!ONLY && !name.includes(ONLY) }, async () => {
        const mark = await chain.rpcCall('evm_snapshot');
        const ui = await openSite(browser, kit, chain, {
          view, user, dist: DIST, shots: SHOTS, nameOf: ({ data }) => (!data || data === '0x' ? 'top-up' : 'permission'),
        });
        await ui.context.addInitScript((kept) => {
          if (localStorage.getItem('seeded')) return;
          for (const [key, value] of Object.entries({ seeded: 1, 'leaderboard-submit': false, ...kept })) localStorage.setItem(key, JSON.stringify(value));
        }, { 'zcash-q4-probability': seedRows });
        const rules = await relay(ui.context, chain);
        const { page } = ui;
        try {
          await page.goto(`${SITE}/contests/zcash-q4`, { waitUntil: 'domcontentloaded' });
          await ui.connect();
          await page.goto(`${SITE}/contests/zcash-q4`, { waitUntil: 'domcontentloaded' });
          await page.locator('#dp-tree .dp-br:visible').first().waitFor({ timeout: 60_000 });
          if (view.name === 'phone') await page.locator('[data-sheet-open="dp-sheet"]:visible').click();
          await body(ui, page, rules);
        } catch (error) {
          await ui.shot(`FAILED-${name.replace(/\W+/g, '-')}`).catch(() => {});
          throw error;
        } finally {
          await ui.context.close();
          await chain.rpcCall('evm_revert', [mark]);
        }
      });

    /** Which of the run key's batches are on the chain, and how often the same trades went through */
    const landed = async (rules) => {
      const done = [];
      for (const { hash, data } of rules.batches) {
        const receipt = await chain.client.getTransactionReceipt({ hash }).catch(() => undefined);
        if (receipt) done.push({ data, status: receipt.status });
      }
      const good = done.filter((one) => one.status === 'success');
      return { good: good.length, reverted: done.length - good.length, repeated: good.length - new Set(good.map((one) => one.data)).size };
    };
    const inShares = (wei) => Number(wei) / 1e18;
    /** The money first: what the page says comes after it */
    const spentOnce = async (before, rules, note) => {
      const spent = inShares(before - (await susds()));
      const on = await landed(rules);
      console.log(`    ${note}: ${spent.toFixed(3)} sUSDS spent of ${MINT}; batches signed ${rules.batches.length}, done ${on.good}, reverted ${on.reverted}, repeated ${on.repeated}`);
      assert.ok(spent <= MINT + 1e-9, `${spent} sUSDS moved, ${MINT} was asked for`);
      assert.equal(on.repeated, 0, 'the same trades ran twice');
      assert.ok(spent > MINT / 4, `the run traded (${spent})`);
    };
    const dialog = (page) => page.getByRole('dialog', { name: 'Start trading' });
    const openRun = async (page) => {
      const start = page.getByRole('button', { name: 'Start trading' });
      await page.waitForFunction(() => [...document.querySelectorAll('button')].some((b) => b.textContent.includes('Start trading') && !b.disabled), null, { timeout: 60_000 });
      await start.click();
      await dialog(page).locator('input').first().fill(String(MINT), { timeout: 90_000 }); // the copy's first reads can be slow
      await page.waitForTimeout(500);
    };
    /** To the end of a run. `hurry`: the page's clock goes five times as fast, for waits of minutes. */
    const run = async (page, { hurry } = {}) => {
      const execute = dialog(page).getByRole('button', { name: 'Execute strategy' });
      await execute.click();
      await dialog(page).getByText('Keep this window open').waitFor();
      const end = dialog(page).getByText(/Strategy executed|The run stopped|not confirmed yet|did go through/).first();
      const until = Date.now() + 240_000;
      while (!(await end.isVisible())) {
        assert.ok(Date.now() < until, 'the run ends');
        if (hurry) await page.clock.fastForward(2000);
        await page.waitForTimeout(500);
      }
      return dialog(page).innerText();
    };

    await step('the first batch: a provider takes it and hangs, the next says nonce too low', rows.slice(0, 3), async (ui, page, rules) => {
      rules.onSend = (_, n) => (n === 1 ? 'late' : undefined);
      await openRun(page);
      const before = await susds();
      const said = await run(page);
      await spentOnce(before, rules, 'first batch');
      assert.equal(rules.batches.length, 1, 'signed once');
      assert.match(said, /Strategy executed/);
    });

    await step('a later batch: the same', rows, async (ui, page, rules) => {
      rules.onSend = (_, n) => (n === 2 ? 'late' : undefined);
      await openRun(page);
      const before = await susds();
      const said = await run(page);
      assert.ok(rules.batches.length >= 2, 'the run has a second batch');
      await spentOnce(before, rules, 'later batch');
      assert.match(said, /Strategy executed/);
    });

    await step('the receipt stays away for a minute', rows.slice(0, 3), async (ui, page, rules) => {
      rules.onSend = (_, n) => { if (n === 1) { rules.lookUps = Date.now() + 60_000; return 'late'; } };
      await openRun(page);
      const before = await susds();
      const said = await run(page);
      await spentOnce(before, rules, 'receipt a minute late');
      assert.equal(rules.batches.length, 1, 'signed once');
      assert.match(said, /Strategy executed/);
    });

    await step('the only provider that answers is still before the permission of the key', rows.slice(0, 3), async (ui, page, rules) => {
      rules.onSend = async (_, n) => {
        if (n > 1) return;
        const { hash } = ui.sent.find((tx) => tx.name === 'permission');
        rules.behind = (await chain.client.getTransactionReceipt({ hash })).blockNumber - 1n;
        setTimeout(() => { rules.behind = undefined; }, 45_000);
        return 'late';
      };
      await openRun(page);
      const before = await susds();
      const said = await run(page);
      await spentOnce(before, rules, 'provider behind the permission');
      assert.equal(rules.batches.length, 1, 'signed once');
      assert.match(said, /Strategy executed/);
    });

    await step('nobody can say what became of it: the run stops, and the next one looks first', rows.slice(0, 3), async (ui, page, rules) => {
      rules.onSend = (_, n) => { if (n === 1) { rules.lookUps = 'fail'; return 'late'; } };
      await openRun(page);
      const before = await susds();
      await page.clock.install();
      const said = await run(page, { hurry: true });
      await ui.shot('not-confirmed');
      const onceStopped = rules.batches.length;
      rules.lookUps = undefined;
      const again = await run(page, { hurry: true });
      await ui.shot('went-through');
      await spentOnce(before, rules, 'look-ups down, then pressed again');
      assert.equal(onceStopped, 1);
      assert.match(said, /Sent, but not confirmed yet\..*looks it up first/s);
      assert.doesNotMatch(said, /The run stopped/);
      assert.match(again, /Your last transaction did go through\.\s*Nothing new was sent\./);
      assert.deepEqual(ui.sent.map((tx) => tx.name), ['permission', 'top-up'], 'the wallet was asked for nothing more');
      // Told once: the person decides, and a third press trades again
      rules.onSend = undefined;
      assert.match(await run(page), /Strategy executed/);
    });

    await step('one that is still on its way can do nothing once the next run has its permission', rows.slice(0, 3), async (ui, page, rules) => {
      rules.onSend = (_, n) => (n === 1 ? 'kept' : undefined);
      await openRun(page);
      const before = await susds();
      await page.clock.install();
      assert.match(await run(page, { hurry: true }), /Sent, but not confirmed yet\./);
      assert.equal(rules.batches.length, 1);
      assert.match(await run(page), /Strategy executed/);
      // It gets through at last, on a key that can pay for it
      await chain.gasFor(rules.batches[0].key);
      const { result, error } = await rules.release();
      assert.ok(result, error?.message);
      await spentOnce(before, rules, 'released late');
      assert.equal((await landed(rules)).reverted, 1, 'the trade wallet refused it');
      assert.equal(ui.sent.filter((tx) => tx.name === 'permission').length, 2);
    });

    await step('a nonce that a sweep of the same key took: the run goes on with the next one', rows.slice(0, 3), async (ui, page, rules) => {
      rules.onSend = async ({ key }, n) => {
        if (n > 1) return;
        const hash = await chain.rpcCall('eth_sendTransaction', [{ from: key, to: user, value: '0x1', gas: '0x7530' }]);
        await chain.client.waitForTransactionReceipt({ hash, pollingInterval: 100 });
      };
      await openRun(page);
      const before = await susds();
      const said = await run(page);
      await spentOnce(before, rules, 'nonce taken by a sweep');
      assert.match(said, /Strategy executed/);
      assert.deepEqual(rules.batches.slice(0, 2).map((batch) => batch.nonce), [0, 1]);
    });

    await step('Sell all: a provider takes the sale and hangs, the next says nonce too low', rows.slice(0, 3), async (ui, page, rules) => {
      for (const token of held) await chain.deal(holder, token, shares(5));
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.locator('#dp-tree .dp-br:visible').first().waitFor({ timeout: 60_000 });
      if (view.name === 'phone') await page.locator('[data-sheet-open="dp-sheet"]:visible').click();
      rules.onSend = (_, n) => (n === 1 ? 'late' : undefined);
      const before = await susds();
      await page.getByRole('button', { name: 'Sell all positions' }).filter({ visible: true }).click();
      const all = page.getByRole('dialog').filter({ hasText: /Sell all/ });
      await all.getByRole('button', { name: 'Sell everything' }).click();
      for (let i = 0; i < 90 && (await chain.read(held[0], 'balanceOf', [holder])) > 0n; i++) await page.waitForTimeout(1000);
      await page.waitForTimeout(20_000); // a second copy would be out by now
      const on = await landed(rules);
      console.log(`    Sell all: ${inShares((await susds()) - before).toFixed(3)} sUSDS came in; batches signed ${rules.batches.length}, done ${on.good}, reverted ${on.reverted}`);
      assert.equal(await chain.read(held[0], 'balanceOf', [holder]), 0n, 'sold');
      assert.equal(await chain.read(held[1], 'balanceOf', [holder]), 0n, 'sold');
      assert.deepEqual([rules.batches.length, on.good, on.reverted], [1, 1, 0], 'one sale');
      await ui.shot('sold');
    });
  } finally {
    await browser?.close();
    chain.stop();
  }
});
