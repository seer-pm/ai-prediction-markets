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

      const step = (name, body, { path = '/contests/zcash-q4', seed = {}, isConnected = true } = {}) =>
        t.test(name, { skip: !!ONLY && !new RegExp(ONLY, 'i').test(name) }, async () => {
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
            if (isConnected) await ui.connect();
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
      const csvWindow = (page) => page.getByRole('dialog', { name: 'Trade with CSV' });
      const csvButton = (page) => page.locator('.dp-csv-host button');
      const execute = (page) => csvWindow(page).getByRole('button', { name: 'Execute strategy' });
      const drop = (page) => csvWindow(page).getByText('Drop your predictions CSV here');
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

      await step('a file from the Run page is loaded, and its window is open on the trade', async (ui, page) => {
        await runFile(page, csv);
        await execute(page).waitFor({ timeout: 20_000 });
        assert.match(await csvWindow(page).innerText(), /mine\.csv\s*4 predictions loaded/);
        const box = await execute(page).boundingBox();
        assert.ok(box.y >= 0 && box.y + box.height <= view.options.viewport.height, `Execute strategy is on screen (${box.y})`);
        await ui.shot('file-loaded');
        await page.keyboard.press('Escape');
        // Leave and come back, then reload: still loaded, nothing opens by itself
        await page.goBack();
        await page.goForward();
        await page.waitForTimeout(1500);
        assert.equal(await csvWindow(page).count(), 0);
        await page.reload({ waitUntil: 'domcontentloaded' });
        await csvButton(page).waitFor();
        assert.equal(await csvWindow(page).count(), 0);
        assert.match(await csvButton(page).innerText(), /4 loaded/);
      }, { path: '/run?id=zcash-q4' });

      await step('the same for Round 3', async (ui, page) => {
        await uploadWay(page);
        await page.locator('#rn-example', { hasText: 'github.com' }).waitFor({ timeout: 60_000 });
        await runFile(page, await page.locator('#rn-example').innerText());
        await execute(page).waitFor({ timeout: 20_000 });
        assert.match(await csvWindow(page).innerText(), /\d+ predictions loaded/);
        await page.keyboard.press('Escape');
        // One repository can't be traded on its own there: its prices and holdings, and the way to trade
        await openCard(page);
        await card(page).getByText(/This contest is traded for many repositories at once/).waitFor();
        await card(page).getByText('You hold 0.00').nth(1).waitFor();
        assert.match(await card(page).innerText(), /More original\s*[\d.]+%\s*You hold 0\.00\s*Less original/);
        assert.equal(await card(page).locator('.dp-one-form').count(), 0);
        await card(page).getByRole('button', { name: 'Withdraw' }).waitFor();
        await ui.shot('round3-card');
        const picker = page.locator('.dp-pick select:visible');
        const first = Number(await picker.inputValue());
        await picker.focus();
        for (const next of [1, 2]) {
          await page.keyboard.press('ArrowDown');
          assert.equal(await picker.inputValue(), String(first + next), 'one press, one repository down the list');
        }
        await card(page).getByRole('button', { name: 'Trade with CSV' }).click();
        await execute(page).waitFor();
      }, { path: '/run?id=round3' });

      await step('a file the contest cannot read opens the window on the file, with the reason', async (ui, page) => {
        await runFile(page, 'project,probability\nNo such proposal,0.4\n', 'odd.csv');
        await drop(page).waitFor();
        assert.match(await csvWindow(page).innerText(), /odd\.csv was not loaded\. .*No such proposal/s);
        await ui.shot('file-refused');
      }, { path: '/run?id=zcash-q4' });

      await step('the example rows still lead to the window that asks for a file', async (ui, page) => {
        await uploadWay(page);
        await page.locator('#rn-example', { hasText: ',' }).waitFor({ timeout: 60_000 });
        await page.waitForTimeout(2500);
        await page.locator('#rn-sample').click();
        await page.locator('#rn-to-3:not([disabled])').click();
        await page.locator('#rn-go:not([disabled])').click();
        await drop(page).waitFor();
        assert.equal(await page.evaluate(() => localStorage.getItem('zcash-q4-probability')), null);
      }, { path: '/run?id=zcash-q4' });

      const onOld = { 'zcash-q4-probability': rows, 'wallet-storage': { state: { isUseOldWallet: true }, version: 0 } };
      await step('the old trade wallet is named in the card and the CSV window, with the way back', async (ui, page) => {
        await csvButton(page).click();
        await csvWindow(page).getByRole('button', { name: 'Use current wallet' }).waitFor();
        assert.equal(await execute(page).count(), 0);
        await page.keyboard.press('Escape');
        await openCard(page);
        const back = card(page).getByRole('button', { name: 'Use current wallet' });
        await back.waitFor();
        assert.equal(await back.count(), 1);
        await ui.shot('old-wallet');
        await back.click();
        await back.waitFor({ state: 'detached' });
        await card(page).getByRole('button', { name: /^Buy (yes|no)$/i }).waitFor();
        await ui.shot('old-wallet-left');
      }, { seed: onOld });

      await step('without a wallet a file is loaded and checked, and the wallet is connected from the same window', async (ui, page) => {
        await csvButton(page).click();
        await csvWindow(page).locator('input[type=file]').setInputFiles({ name: 'mine.csv', mimeType: 'text/csv', buffer: Buffer.from(`${csv}\n"${zcash.at(-1)[0]}",\n`) });
        await csvWindow(page).getByText('4 predictions read of 55 proposals').waitFor();
        await csvWindow(page).getByText('1 row skipped: no probability in it').waitFor();
        await ui.shot('no-wallet-file');
        await csvWindow(page).getByRole('button', { name: 'Continue' }).click();
        assert.equal(await execute(page).count(), 0);
        await csvWindow(page).getByRole('definition').filter({ hasText: /^4$/ }).first().waitFor({ timeout: 60_000 }); // the four markets
        await ui.shot('no-wallet-trade');
        const wide = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
        assert.equal(wide, false, 'nothing sticks out sideways');
        await csvWindow(page).getByRole('button', { name: 'Connect wallet' }).click();
        await page.locator('w3m-modal').getByText('Pretend Wallet').first().click();
        await execute(page).waitFor();
        assert.match(await csvWindow(page).innerText(), /mine\.csv\s*4 predictions loaded/);
      }, { isConnected: false });

      for (const isConnected of [false, true]) {
        await step(`the header is one line at every width, ${isConnected ? 'with' : 'with no'} wallet`, async (ui, page) => {
          await csvButton(page).waitFor();
          for (const width of [320, 340, 360, 390, 768, 1024, 1440]) {
            await page.setViewportSize({ width, height: 844 });
            await page.waitForTimeout(300);
            const seen = await page.evaluate(() => {
              const shown = [...document.querySelectorAll('.sa-top a, .sa-top button')].filter((el) => el.checkVisibility() && el.getBoundingClientRect().width > 0);
              const agent = shown.find((el) => /Use your agent/.test(el.textContent));
              const middle = shown.map((el) => el.getBoundingClientRect()).map((r) => r.top + r.height / 2);
              return {
                agent: agent && Math.round(agent.getBoundingClientRect().height),
                spread: Math.max(...middle) - Math.min(...middle),
                sideways: document.documentElement.scrollWidth - document.documentElement.clientWidth,
              };
            });
            assert.equal(seen.sideways, 0, `${width} px`);
            assert.ok(seen.spread < 4, `${width} px: ${JSON.stringify(seen)}`);
            // Under 360 px it is in the menu
            assert.equal(!!seen.agent, width >= 360, `${width} px: ${JSON.stringify(seen)}`);
            assert.ok(!seen.agent || seen.agent <= 46, `${width} px: ${JSON.stringify(seen)}`);
          }
        }, { isConnected });
      }

      await step('with no live figures at all, a file can still be loaded and the card has its wallet part', async (ui, page) => {
        await ui.context.route(`${SITE}/.netlify/functions/**`, (route) => route.abort());
        await forget(page);
        await page.reload({ waitUntil: 'domcontentloaded' });
        await csvButton(page).click();
        await csvWindow(page).locator('input[type=file]').setInputFiles({ name: 'mine.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
        await csvWindow(page).getByText('4 predictions read of 55 proposals').waitFor();
        await page.keyboard.press('Escape');
        if (isPhone) await page.locator('[data-sheet-open="dp-sheet"]:visible').click();
        await card(page).getByRole('button', { name: 'Withdraw' }).waitFor();
        await ui.shot('no-figures');
      });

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
        const dialog = csvWindow(page);
        await dialog.getByRole('button', { name: 'Execute strategy' }).click();
        await dialog.getByText('Keep this page open').waitFor();
        await dialog.getByText(/Strategy executed|The run stopped/).first().waitFor({ timeout: 120_000 });
        return dialog.innerText();
      };
      const openRun = async (page) => {
        await ranked(page).first().waitFor({ timeout: 60_000 });
        await csvButton(page).click();
        await csvWindow(page).getByPlaceholder('0.00').and(page.locator(':enabled')).fill('20', { timeout: 60_000 });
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

      await step('Round 3, repositories written in several ways: the window names the ones a run trades, and it trades no other', async (ui, page) => {
        await optimismGas(ui.context, chain);
        const r3 = await live('get-originality-r3-v3-markets-data?fresh=1');
        const all = Object.entries(r3.marketsData);
        const some = all.filter(([, m]) => m.upPrice > 0.2 && m.upPrice < 0.8 && m.downPrice).slice(0, 4);
        const [http, slash, capitals, bare] = some.map(([repo]) => repo);
        const written = [`http://github.com/${http}`, `https://github.com/${slash}/`, `https://github.com/${capitals.toUpperCase()}`, bare];
        const file = ['repo,originality', ...written.map((repo, i) => `${repo},${nudged(some[i][1].upPrice)}`), 'https://github.com/not/here,0.5'].join('\n');
        const tokensOf = ([, { id }]) => r3.markets.find((m) => m.id.toLowerCase() === id.toLowerCase()).wrappedTokens.slice(0, 2);
        const held = async (list) => (await Promise.all(list.flatMap(tokensOf).map((token) => chain.read(token, 'balanceOf', [holder])))).filter((n) => n > 0n).length;
        assert.equal(await held(all), 0);

        await ranked(page).first().waitFor({ timeout: 60_000 });
        await csvButton(page).click();
        await csvWindow(page).locator('input[type=file]').setInputFiles({ name: 'mixed.csv', mimeType: 'text/csv', buffer: Buffer.from(file) });
        const read = csvWindow(page).locator('.dp-read');
        await read.getByText(`of ${all.length} repositories`).waitFor({ timeout: 60_000 });
        const said = await read.innerText();
        await ui.shot('round3-mixed-names');
        await csvWindow(page).getByRole('button', { name: 'Continue' }).click();
        const loaded = csvWindow(page).getByText(/\d+ predictions? loaded/);
        const counted = await loaded.innerText();
        await csvWindow(page).getByPlaceholder('0.00').and(page.locator(':enabled')).fill('10', { timeout: 60_000 });
        await page.waitForTimeout(500);
        const before = await chain.read(SUSDS, 'balanceOf', [holder]);
        assert.match(await run(page), /Strategy executed/);
        const spent = before - (await chain.read(SUSDS, 'balanceOf', [holder]));
        assert.ok(spent > 0n && spent <= shares(10), `at most the 10 typed: ${spent}`);
        const [ofFile, ofAll] = [await held(some), await held(all)];
        assert.ok(ofFile >= some.length, `each repository of the file is traded: ${ofFile}`);
        assert.equal(ofAll, ofFile, 'and no other');
        assert.match(said, new RegExp(`^4 predictions read of ${all.length} repositories`));
        assert.match(said, /1 row skipped: not a repository of this contest \(https:\/\/github\.com\/not\/here\)/);
        assert.match(said, new RegExp(`${all.length - 4} repositories without a prediction: not traded`));
        assert.match(counted, /4 predictions loaded/);
      }, { path: '/contests/round3' });
    } finally {
      await browser?.close();
      chain.stop();
    }
  });
}
