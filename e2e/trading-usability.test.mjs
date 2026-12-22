// From a file to a run, the old trade wallet, running out of ETH and the ranking's "Mine" switch, on the
// built site against a private copy of Optimism with pretend money.
//
//   npm run build && ANVIL=<path to anvil> node --test e2e/trading-usability.test.mjs
//
// Skipped without ANVIL (foundry). SHOTS=<folder> keeps screenshots, DIST=<folder> is another build,
// ONLY=<words in a step's name> runs those steps alone, VIEW=desktop|phone one width,
// SCHEME=light|dark the colours.
// Both contests must be open. Every step has its own page, so one that fails says nothing about the next.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encodeAbiParameters, encodePacked, keccak256 } from 'viem';
import { OldTradeExecutorBytecode } from '../src/abis/TradeExecutorAbi.ts';
import { openSite, shares, SITE, startChain, SUSDS } from './chain-copy.mjs';
import { optimismGas } from './optimism-gas.mjs';

const { ANVIL, SHOTS, ONLY, VIEW, SCHEME, DIST = 'dist' } = process.env;
const CREATE_CALL = '0x6F6537809831605f6920eF623B9dd8a6036bbc60';

const VIEWS = [
  { name: 'desktop', options: { reducedMotion: 'reduce', colorScheme: 'light', viewport: { width: 1440, height: 900 } } },
  { name: 'phone', options: { reducedMotion: 'reduce', colorScheme: 'dark', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 } },
].filter((view) => !VIEW || view.name === VIEW);
if (SCHEME) for (const { options } of VIEWS) options.colorScheme = SCHEME;

const live = async (name) => (await fetch(`${SITE}/.netlify/functions/${name}`)).json();
const nudged = (price) => Number((price > 0.5 ? price - 0.15 : price + 0.15).toFixed(3));

for (const view of VIEWS) {
  test(`Trading steps on a ${view.name}`, { skip: !ANVIL && 'set ANVIL to the path of anvil (foundry)', timeout: 20 * 60_000 }, async (t) => {
    const { kit, chromium } = await import('./dev-kit.mjs');
    const [user] = kit.PRETEND_ADDRESSES;
    const isPhone = view.name === 'phone';
    const { marketsData, markets } = await live('get-zcash-markets-data?round=zcash-q4&fresh=1');
    const zcash = Object.entries(marketsData);
    const yesOf = ([, { id }]) => markets.find((m) => m.id.toLowerCase() === id.toLowerCase()).wrappedTokens[0];
    const priced = zcash.filter(([, m]) => m.yesPrice > 0.1 && m.yesPrice < 0.9 && m.noPrice);
    const rows = priced.slice(0, 4).map(([project, m]) => ({ project, probability: nudged(m.yesPrice) }));
    const csv = ['project,probability', ...rows.map((r) => `"${r.project}",${r.probability}`)].join('\n');

    const chain = await startChain(ANVIL);
    let browser;
    try {
      const holder = chain.tradeWalletOf(user);
      await chain.gasFor(user);
      await chain.createTradeWallet(user);
      await chain.deal(holder, SUSDS, shares(100));
      const args = encodeAbiParameters([{ type: 'address' }], [user]).slice(2);
      await chain.send(user, CREATE_CALL, 'performCreate2', [0n, `0x${OldTradeExecutorBytecode.trim().replace(/^0x/, '')}${args}`,
        keccak256(encodePacked(['string', 'address'], ['TradeExecutorV1', user]))]);
      browser = await chromium.launch({ headless: true });

      const step = (name, body, { path = '/contests/zcash-q4', seed = {} } = {}) =>
        t.test(name, { skip: !!ONLY && !name.includes(ONLY) }, async () => {
          const ui = await openSite(browser, kit, chain, {
            view, user, dist: DIST, shots: SHOTS,
            nameOf: ({ data }) => (!data || data === '0x' ? 'top-up' : 'permission'),
          });
          await ui.context.addInitScript((kept) => {
            if (localStorage.getItem('seeded')) return;
            for (const [key, value] of Object.entries({ seeded: 1, 'leaderboard-submit': false, ...kept })) localStorage.setItem(key, JSON.stringify(value));
          }, seed);
          const { page } = ui;
          const { baseFeePerGas } = await chain.client.getBlock();
          ui.steps.fees = { maxPriorityFeePerGas: '0xf4240', maxFeePerGas: `0x${(baseFeePerGas * 2n + 1_000_000n).toString(16)}` };
          try {
            await page.goto(`${SITE}/contests/zcash-q4`, { waitUntil: 'domcontentloaded' });
            await ui.connect();
            // Closes the phone's menu; the wallet connects again by itself
            await page.goto(`${SITE}${path}`, { waitUntil: 'domcontentloaded' });
            await body(ui, page);
          } catch (error) {
            await ui.shot(`FAILED-${name.replace(/\W+/g, '-')}`).catch(() => {});
            throw error;
          } finally {
            await ui.context.close();
          }
        });

      const ranked = (page) => page.locator('#dp-tree .dp-br:visible');
      const card = (page) => page.locator('.dp-trade:visible');
      const openCard = async (page) => {
        await ranked(page).first().waitFor({ timeout: 60_000 });
        if (isPhone && !(await card(page).count())) await page.locator('[data-sheet-open="dp-sheet"]:visible').click();
        await card(page).waitFor();
      };
      // The page keeps the balances it has read, for half a minute without asking again
      const forget = (page) => page.evaluate(async () => {
        for (const { name } of await indexedDB.databases()) {
          await new Promise((done) => { const gone = indexedDB.deleteDatabase(name); gone.onsuccess = gone.onerror = gone.onblocked = done; });
        }
      });
      const upload = (page) => page.getByRole('dialog', { name: 'Upload predictions' });
      const start = (page) => page.getByRole('button', { name: 'Start trading' });
      // The Run page's other way is the agent's, which opens first where the agent can join
      const uploadWay = (page) => page.getByRole('tab', { name: 'Upload a file' }).click();
      const runFile = async (page, text, name = 'mine.csv') => {
        await uploadWay(page);
        await page.locator('#rn-example', { hasText: ',' }).waitFor({ timeout: 60_000 });
        await page.waitForTimeout(2500); // the pool figures land and draw the page again
        await page.locator('#rn-file').setInputFiles({ name, mimeType: 'text/csv', buffer: Buffer.from(text) });
        await page.locator('#rn-to-3:not([disabled])').click();
        await page.locator('#rn-go:not([disabled])').click();
        await page.waitForURL(/\/contests\//);
      };

      await step('a file from the Run page is loaded, with Start trading in view and no upload window', async (ui, page) => {
        await runFile(page, csv);
        await start(page).waitFor({ timeout: 20_000 });
        await page.waitForTimeout(2000); // what would still open has opened
        assert.equal(await upload(page).count(), 0, 'no upload window');
        assert.match(await card(page).innerText(), /4 predictions loaded/);
        const box = await start(page).boundingBox();
        assert.ok(box.y >= 0 && box.y + box.height <= view.options.viewport.height, `Start trading is on screen (${box.y})`);
        await ui.shot('file-loaded');
        await start(page).click();
        await page.getByRole('dialog', { name: 'Start trading' }).waitFor();
        await page.keyboard.press('Escape');
        // Leave and come back, then reload: still loaded, nothing opens by itself
        await page.goBack();
        await page.goForward();
        await page.waitForTimeout(1500);
        assert.equal(await upload(page).count(), 0);
        await page.reload({ waitUntil: 'domcontentloaded' });
        await openCard(page);
        await start(page).waitFor();
        assert.equal(await upload(page).count(), 0);
        assert.match(await card(page).innerText(), /4 predictions loaded/);
      }, { path: '/run?id=zcash-q4' });

      await step('the same for Round 3', async (ui, page) => {
        await uploadWay(page); // an agent can join this contest too, so its page starts with that way
        await page.locator('#rn-example', { hasText: 'github.com' }).waitFor({ timeout: 60_000 });
        await runFile(page, await page.locator('#rn-example').innerText());
        await start(page).waitFor({ timeout: 20_000 });
        await page.waitForTimeout(2000);
        assert.equal(await upload(page).count(), 0, 'no upload window');
        assert.match(await card(page).innerText(), /\d+ predictions loaded/);
      }, { path: '/run?id=round3' });

      await step('a file the contest cannot read opens the upload window, with the reason', async (ui, page) => {
        await runFile(page, 'project,probability\nNo such proposal,0.4\n', 'odd.csv');
        await upload(page).waitFor();
        assert.match(await upload(page).innerText(), /odd\.csv was not loaded\. .*No such proposal/s);
        await ui.shot('file-refused');
      }, { path: '/run?id=zcash-q4' });

      await step('the example rows still lead to the upload window', async (ui, page) => {
        await uploadWay(page);
        await page.locator('#rn-example', { hasText: ',' }).waitFor({ timeout: 60_000 });
        await page.waitForTimeout(2500);
        await page.locator('#rn-sample').click();
        await page.locator('#rn-to-3:not([disabled])').click();
        await page.locator('#rn-go:not([disabled])').click();
        await upload(page).waitFor();
        assert.equal(await page.evaluate(() => localStorage.getItem('zcash-q4-probability')), null);
      }, { path: '/run?id=zcash-q4' });

      const onOld = { 'zcash-q4-probability': rows, 'wallet-storage': { state: { isUseOldWallet: true }, version: 0 } };
      await step('the old trade wallet is named in the card and the Buy/Sell box, with the way back', async (ui, page) => {
        await openCard(page);
        await card(page).getByText(/Buy or sell one outcome/).click();
        const buttons = card(page).getByRole('button', { name: 'Use current wallet' });
        await buttons.nth(1).waitFor();
        assert.equal(await buttons.count(), 2);
        assert.equal(await start(page).count(), 0);
        await ui.shot('old-wallet');
        await buttons.nth(1).click();
        await start(page).waitFor();
        assert.equal(await buttons.count(), 0);
        await card(page).getByRole('button', { name: /^Buy (yes|no)$/i }).waitFor();
        await ui.shot('old-wallet-left');
      }, { seed: onOld });

      await step('Mine lists what the trade wallet holds', async (ui, page) => {
        await ranked(page).first().waitFor({ timeout: 60_000 });
        const mine = page.locator('.dp-mine');
        await mine.waitFor();
        const all = await ranked(page).count();
        await mine.click();
        await page.getByText('Your trade wallet holds none of these proposals yet.').waitFor();
        await ui.shot('mine-empty');
        const held = [priced[0], zcash.at(-1)];
        for (const one of held) await chain.deal(holder, yesOf(one), shares(5));
        await forget(page);
        await page.reload({ waitUntil: 'domcontentloaded' });
        await ranked(page).first().waitFor({ timeout: 60_000 });
        await page.locator('.dp-mine', { hasText: 'Mine · 2' }).click();
        assert.equal(await ranked(page).count(), 2);
        await mine.scrollIntoViewIfNeeded();
        await ui.shot('mine');
        await page.locator('.dp-list-find input').fill(held[0][0]);
        assert.equal(await ranked(page).count(), 1);
        await page.locator('.dp-list-find input').fill('');
        await mine.click();
        assert.equal(await ranked(page).count(), all);
        const wide = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
        assert.equal(wide, false, 'nothing sticks out sideways');
      });

      await step('Mine never says nothing is held when that could not be read', async (ui, page) => {
        await ranked(page).first().waitFor({ timeout: 60_000 });
        ui.net.down = true;
        await forget(page);
        await page.reload({ waitUntil: 'domcontentloaded' });
        await ranked(page).first().waitFor({ timeout: 60_000 });
        await page.locator('.dp-mine').click();
        const said = page.locator('#dp-tree [role=status]');
        await said.waitFor();
        assert.doesNotMatch(await said.innerText(), /none/);
        await page.getByText(/holds could not be read/).waitFor({ timeout: 90_000 });
      });

      const run = async (page) => {
        const dialog = page.getByRole('dialog', { name: 'Start trading' });
        await dialog.getByRole('button', { name: 'Execute strategy' }).click();
        await dialog.getByText('Keep this window open').waitFor();
        await dialog.getByText(/Strategy executed|The run stopped/).first().waitFor({ timeout: 120_000 });
        return dialog.innerText();
      };
      const openRun = async (page) => {
        await openCard(page);
        await page.waitForFunction(() => [...document.querySelectorAll('button')].some((b) => b.textContent.includes('Start trading') && !b.disabled), null, { timeout: 60_000 });
        await start(page).click();
        await page.getByRole('dialog', { name: 'Start trading' }).locator('input').first().fill('20');
        await page.waitForTimeout(500);
      };
      const setEth = (wei) => chain.rpcCall('anvil_setBalance', [user, `0x${wei.toString(16)}`]);
      const seed = { 'zcash-q4-probability': rows };

      await step('a short run goes through in one go, with one gas top-up', async (ui, page) => {
        const gas = await optimismGas(ui.context, chain);
        await openRun(page);
        assert.match(await run(page), /Strategy executed/);
        assert.deepEqual(ui.sent.map((tx) => tx.name), ['permission', 'top-up']);
        assert.ok(gas.taken >= 1);
      }, { seed });

      await step('without ETH a run says how much to send and where, and goes on once it is there', async (ui, page) => {
        await optimismGas(ui.context, chain);
        await openRun(page);
        ui.steps.before = async (name) => { if (name === 'permission') await setEth(1_000n); };
        const said = await run(page);
        await ui.shot('no-eth');
        const [, amount, to] = said.match(/Send at least (0\.0\d+) ETH on Optimism to your connected wallet, (0x[0-9a-fA-F]{40})\./) ?? assert.fail(said);
        assert.equal(to.toLowerCase(), user.toLowerCase());
        ui.steps.before = undefined;
        const before = await chain.read(SUSDS, 'balanceOf', [holder]);
        await setEth(BigInt(Math.round(Number(amount) * 1e18))); // exactly what it asked for
        assert.match(await run(page), /Strategy executed/);
        assert.ok(before - (await chain.read(SUSDS, 'balanceOf', [holder])) <= shares(20), 'no more than was typed');
        await chain.gasFor(user);
      }, { seed });
    } finally {
      await browser?.close();
      chain.stop();
    }
  });
}
