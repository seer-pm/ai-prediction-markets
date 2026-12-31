// The Buy/Sell box of a contest page against a private copy of Optimism, with the contest's pools as they
// are there now, pretend money in the trade wallet, and Seer's v4 limit-order pool opened on the copy.
//
//   npm run build && ANVIL=<path to anvil> node --test e2e/outcome-trade.test.mjs
//   (PowerShell: $env:ANVIL="..."; node --test e2e/outcome-trade.test.mjs)
//
// Skipped without ANVIL (foundry). SHOTS=<folder> keeps a screenshot of every state, DIST=<folder> is another
// build, ONLY=<words in a step's name> runs those steps alone, VIEW=desktop|phone one width.
// CONTEST must be one that still trades, with markets paid for in sUSDS.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decodeFunctionData, formatUnits, parseUnits } from 'viem';
import { abi, HOOK, minimumOf, openSite, same, shares, SITE, startChain, startZcashChain, SUSDS, V3_FACTORY, V3_ROUTER, V4_ROUTER } from './chain-copy.mjs';

const { ANVIL, SHOTS, ONLY, VIEW, DIST = 'dist', CONTEST = 'zcash-q4' } = process.env;

const VIEWS = [
  { name: 'desktop', options: { reducedMotion: 'reduce', colorScheme: 'light', viewport: { width: 1440, height: 900 } } },
  { name: 'phone', options: { reducedMotion: 'reduce', colorScheme: 'dark', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 } },
].filter((view) => !VIEW || view.name === VIEW);

const decode = (data) => { try { return decodeFunctionData({ abi, data }); } catch { return undefined; } };
/** The trade wallet's calls in one of the box's transactions */
const callsOf = ({ data }) => decode(data).args[0].map((call) => ({ to: call.to, ...decode(call.data) }));
const nameOf = ({ data }) => {
  const calls = decode(data)?.args?.[0];
  const isBox = Array.isArray(calls) && calls.some((call) => /^(exactInputSingle|execute)$/.test(decode(call.data)?.functionName ?? ''));
  const order = Array.isArray(calls) && calls.map((call) => decode(call.data)?.functionName).find((name) => /^(placeOrder|cancelOrder|withdraw)$/.test(name));
  return isBox ? 'trade' : order || (decode(data)?.functionName ?? 'other');
};
const number = (text) => Number(text.replace(/[^0-9.]/g, ''));
const YES = 0, NO = 1;

for (const view of VIEWS) {
  test(`Buy/Sell box on a ${view.name}`, { skip: !ANVIL && 'set ANVIL to the path of anvil (foundry)', timeout: 30 * 60_000 }, async (t) => {
    const { kit, chromium } = await import('./dev-kit.mjs');
    const [user, other] = kit.PRETEND_ADDRESSES;
    const chain = await (CONTEST === 'zcash-q4' ? startZcashChain : startChain)(ANVIL);
    let browser;
    try {
      const holder = chain.tradeWalletOf(user);
      for (const account of [user, other]) await chain.gasFor(account);
      await chain.createTradeWallet(user);
      await chain.deal(holder, SUSDS, shares(500));
      await chain.deal(other, SUSDS, shares(200_000));
      t.diagnostic(`the trade wallet starts with ${formatUnits(await chain.read(SUSDS, 'balanceOf', [holder]), 18)} sUSDS`);

      browser = await chromium.launch({ headless: true });
      const ui = await openSite(browser, kit, chain, { view, user, dist: DIST, shots: SHOTS, nameOf });
      const { page } = ui;
      const phone = view.name === 'phone';
      const box = page.locator('.dp-one:not(.dp-orders)');
      const form = page.locator('.dp-one-form');
      const amount = form.locator('input');
      const submit = form.locator('button[type=submit]');
      const dialog = page.getByRole('dialog', { name: /^(Buy|Sell) (Yes|No)( at a limit)?$|order$/ });
      const confirm = dialog.getByRole('button', { name: /^((Buy|Sell) (Yes|No)|Place limit order|Cancel order|Withdraw|Try again)$/ });
      const done = dialog.locator('[role=status]', { hasText: 'You received' });
      const row = page.locator('#dp-tree .dp-br:visible');
      const figure = async (where, label) => (await where.locator('dl > div', { hasText: label }).locator('dd').innerText()).trim();
      const drawn = () => row.first().waitFor({ timeout: 90_000 });
      const openCard = async () => {
        await drawn();
        if (phone) await page.locator('#dp-tradebar button:visible').tap();
        await box.waitFor();
      };
      /** The card with its form on the page's first outcome, as a fresh page shows it */
      const openBox = async () => {
        await openCard();
        await amount.waitFor();
      };
      const closeSheet = async () => {
        if (!phone) return;
        const open = page.locator('#dp-sheet[data-open="true"]');
        for (let tries = 0; tries < 5; tries++) {
          // New figures redraw the page: the sheet is a new element then, opened again a frame later
          await page.waitForTimeout(100);
          if (!(await open.count())) return;
          await page.evaluate(() => { document.getElementById('dp-sheet').wasTapped = true; });
          await open.getByRole('button', { name: /close/i }).first().tap();
          await page.waitForTimeout(400);
          if (!(await open.count())) return;
          const isSame = await page.evaluate(() => !!document.getElementById('dp-sheet').wasTapped);
          t.diagnostic(`the sheet is open after a tap on its close button; ${isSame ? 'the same sheet' : 'the page was redrawn meanwhile'}`);
          assert.equal(isSame, false, 'a tap on Close closes the sheet');
        }
        assert.fail('the sheet can not be closed');
      };
      const picker = page.locator('.dp-pick select:visible');
      const csvButton = page.locator('.dp-csv-host button:visible');
      const csvWindow = page.getByRole('dialog', { name: 'Trade with CSV' });
      /** A file with one prediction, loaded in the "Trade with CSV" window, which is left on the trade */
      const loadCsv = async (name, price) => {
        await closeSheet();
        await csvButton.click();
        const change = csvWindow.getByRole('button', { name: 'Change file' });
        if (await change.count()) await change.click();
        await csvWindow.locator('input[type=file]').setInputFiles({
          name: 'predictions.csv', mimeType: 'text/csv', buffer: Buffer.from(`project,probability\n"${name}",${price}\n`),
        });
        await csvWindow.getByText('1 prediction read').waitFor();
        await csvWindow.getByRole('button', { name: 'Continue' }).click();
      };
      const reload = () => page.reload({ waitUntil: 'domcontentloaded' });
      /** Without what the page keeps between visits (balances, the trade wallet, the last trade): the chain was put back */
      const freshVisit = async () => {
        await page.goto(`${SITE}/blank-for-test`); // an open contest page would write its figures back
        await page.evaluate(() => new Promise((resolve, reject) => {
          localStorage.removeItem('deep-own-trade-at');
          for (const kept of Object.keys(localStorage)) if (/^zcash/i.test(kept)) localStorage.removeItem(kept); // uploaded predictions
          const gone = indexedDB.deleteDatabase('keyval-store');
          gone.onsuccess = resolve;
          gone.onerror = gone.onblocked = () => reject(new Error('the kept figures could not be removed'));
        }));
        await page.goto(`${SITE}/contests/${CONTEST}`, { waitUntil: 'domcontentloaded' });
      };
      await ui.context.route(`${SITE}/blank-for-test`, (route) => route.fulfill({ contentType: 'text/html', body: '' }));
      const pick = (name) => form.getByRole(/^(Yes|No)$/.test(name) ? 'radio' : 'tab', { name, exact: true }).click();
      const review = async (text) => {
        await amount.fill(text);
        await form.locator('dl').waitFor();
        await submit.click();
        await dialog.locator('dl').waitFor();
      };
      const failed = async (message, shot, options) => {
        const alert = dialog.locator('.st-box').filter({ hasText: message });
        await alert.waitFor(options);
        await ui.shot(shot);
        assert.equal(await dialog.locator('.is-loading').count(), 0, 'nothing keeps turning');
        assert.equal(await kit.sidewaysOverflow(page), 0);
        // In a low window the message is still above the buttons, without scrolling
        const { width, height } = page.viewportSize();
        await page.setViewportSize({ width, height: 650 });
        await page.waitForTimeout(300);
        const [said, cancel] = [await alert.boundingBox(), await dialog.getByRole('button', { name: /^(Cancel|Keep it|Close)$/ }).last().boundingBox()];
        await page.setViewportSize({ width, height });
        assert.ok(said.y >= 0 && said.y + said.height <= cancel.y && cancel.y + cancel.height <= 650, `${JSON.stringify([said, cancel])}`);
        return alert.innerText();
      };

      await page.goto(`${SITE}/contests/${CONTEST}`, { waitUntil: 'domcontentloaded' });
      await ui.connect();
      await reload(); // closes the phone's menu; the wallet connects again by itself
      await drawn();
      // The market behind the page's first outcome
      const href = await page.locator('.dp-trade-seer').first().getAttribute('href');
      const market = href.match(/markets\/10\/(0x[0-9a-fA-F]{40})/)[1];
      const tokens = [];
      for (const i of [YES, NO]) tokens.push((await chain.read(market, 'wrappedOutcome', [BigInt(i)]))[0]);
      const balances = async () => Object.fromEntries(await Promise.all(
        [SUSDS, ...tokens].map(async (token) => [token, await chain.read(token, 'balanceOf', [holder])])));
      const poolPrice = async (token) =>
        (await chain.read(await chain.read(V3_FACTORY, 'getPool', [token, SUSDS, 100]), 'slot0'))[0];
      // Enough to pass the minimum, and little enough that the pool can still fill the order after it
      const bump = () => chain.tradeV3(other, SUSDS, tokens[YES], shares(3));

      // Each step starts from the same chain and a fresh page: a failed step leaves nothing behind
      const step = (name, run) => t.test(name, { skip: !!ONLY && !new RegExp(ONLY, 'i').test(name) }, async () => {
        const snapshot = await chain.rpcCall('evm_snapshot');
        ui.sent.length = 0;
        try { await run(); } catch (error) {
          await ui.shot(`FAILED-${name.replace(/\W+/g, '-').slice(0, 60)}`);
          throw error;
        } finally {
          ui.steps.before = ui.steps.gas = undefined;
          Object.assign(ui.net, { down: false, receipts: undefined, search: undefined, hook: undefined, earlier: undefined });
          ui.wallet.state.chainId = 10;
          await chain.rpcCall('evm_revert', [snapshot]);
          await freshVisit();
        }
      });

      /** Reviews and sends what is typed, and checks the chain did what both screens promised. */
      const trade = async (side, outcome, text, router, shot) => {
        const [payToken, getToken] = side === 'Buy' ? [SUSDS, tokens[outcome]] : [tokens[outcome], SUSDS];
        await review(text);
        if (shot) await ui.shot(`${shot}-review`);
        const least = number(await figure(dialog, 'At least'));
        const before = await balances();
        ui.sent.length = 0;
        await confirm.click();
        await done.waitFor();
        if (shot) await ui.shot(`${shot}-done`);
        const after = await balances();
        const paid = before[payToken] - after[payToken], got = after[getToken] - before[getToken];
        assert.equal(paid, parseUnits(text, 18), 'the whole amount was taken');
        assert.deepEqual(ui.sent.map((s) => s.name), ['trade'], 'one transaction');
        const [give, swap] = callsOf(ui.sent[0]);
        const isV4 = router === V4_ROUTER;
        assert.ok(same(ui.sent[0].to, holder) && same(give.to, payToken) && same(swap.to, router), `went to ${swap.to}`);
        assert.deepEqual([give.functionName, give.args[0].toLowerCase(), give.args[1]], [isV4 ? 'transfer' : 'approve', router.toLowerCase(), paid]);
        const minimum = isV4 ? minimumOf(swap) : swap.args[0].amountOutMinimum;
        if (isV4) for (const token of [payToken, getToken]) assert.equal(await chain.read(token, 'balanceOf', [router]), 0n, 'nothing stays in the router');
        assert.ok(Math.abs(Number(formatUnits(minimum, 18)) - least) < 0.011, `the minimum sent is the one shown: ${minimum} / ${least}`);
        assert.ok(got >= minimum);
        assert.equal(await chain.read(payToken, 'allowance', [holder, router]), 0n, 'no approval is left');
        assert.ok(Math.abs(number(await figure(done, 'You received')) - Number(formatUnits(got, 18))) < 0.011);
        assert.equal(await amount.inputValue(), '', 'the field is empty again');
        await dialog.getByRole('button', { name: 'Close', exact: true }).last().click();
        await dialog.waitFor({ state: 'detached' });
        return got;
      };

      await step('it is open in the card, under the picker of every outcome, with both prices', async () => {
        await openBox();
        assert.ok(await page.evaluate(() => {
          const top = (s) => [...document.querySelectorAll(s)].find((el) => el.offsetParent).getBoundingClientRect().top;
          return top('.dp-pick') < top('.dp-one') && top('.dp-one') < top('.dp-trade-seer');
        }), 'the picker, the form, the Seer link');
        assert.equal(await picker.locator('option').count(), number(await page.locator('#dp-stats dd').first().innerText()));
        await form.locator('.if-trade-onum').nth(1).waitFor();
        const [yes, no] = await Promise.all(['Yes', 'No'].map(async (name) => number(await form.getByRole('radio', { name }).innerText())));
        assert.ok(Math.abs(yes + no - 1) < 0.05, `${yes} + ${no}`);
        // None of the file's controls are left here: they are in the "Trade with CSV" window
        assert.equal(await page.locator('.dp-trade').getByRole('button', { name: /upload|submit|start trading|export/i }).count(), 0);
        // No limit-order pool here: no control for one, and the reason
        await form.getByText("Limit orders aren't available for this contest yet.").waitFor();
        assert.equal(await form.getByRole('tab', { name: 'Limit', exact: true }).count(), 0);
        assert.equal(await page.locator('.dp-orders').count(), 0);
        await box.scrollIntoViewIfNeeded();
        await ui.shot('1-open');
      });

      await step('buy Yes, sell half, then Max', async () => {
        await openBox();
        await trade('Buy', YES, '5', V3_ROUTER, '2-buy');
        await pick('Sell');
        await trade('Sell', YES, '2.5', V3_ROUTER, '3-sell');
        const left = (await balances())[tokens[YES]];
        // The balance is read again after a trade
        await form.getByText(`Balance ${Math.floor(Number(formatUnits(left, 18)) * 100) / 100}`).waitFor();
        await form.getByRole('button', { name: 'Max' }).click();
        assert.equal(parseUnits(await amount.inputValue(), 18), left, 'Max is the fresh balance to the last unit');
        await trade('Sell', YES, await amount.inputValue(), V3_ROUTER);
        assert.equal((await balances())[tokens[YES]], 0n);
      });

      await step('buy No', async () => {
        await openBox();
        await pick('No');
        await trade('Buy', NO, '2', V3_ROUTER);
      });

      await step('a v4 limit-order pool with more liquidity: buy and sell go there, and a worse one is left alone', async () => {
        await chain.mint(other, market, shares(50_000));
        await chain.openV4Pool(other, tokens[YES], SUSDS, await poolPrice(tokens[YES]), shares(20_000));
        // The No pool opens at a price no one should take: shares cost 44% more there
        const no = await poolPrice(tokens[NO]);
        const isToken0 = tokens[NO].toLowerCase() < SUSDS.toLowerCase();
        await chain.openV4Pool(other, tokens[NO], SUSDS, isToken0 ? (no * 12n) / 10n : (no * 10n) / 12n, shares(20_000));
        await openBox();
        await trade('Buy', YES, '10', V4_ROUTER, '4-v4-buy');
        await pick('Sell');
        await trade('Sell', YES, '5', V4_ROUTER);
        await pick('Buy');
        // The v4 pool could take all of this at nearly the same price: the contest's own has to, or it is refused
        await amount.fill('400');
        await form.getByText(/^There is not enough liquidity for this amount\. The most you can pay now is [\d,.]+ sUSDS\.$/).waitFor({ timeout: 120_000 });
        assert.ok(await submit.isDisabled());
        await ui.shot('4b-too-large');
        await pick('No');
        await trade('Buy', NO, '1', V3_ROUTER);
      });

      await step("only a v4 pool: nothing is traded by its price, and no limit order is offered", async () => {
        await chain.mint(other, market, shares(50_000));
        await chain.openV4Pool(other, tokens[YES], SUSDS, await poolPrice(tokens[YES]), shares(20_000));
        await chain.removeV3Pool(tokens[YES], SUSDS);
        await reload();
        await openBox();
        for (const side of ['Buy', 'Sell']) {
          await pick(side);
          await amount.fill('5');
          await form.getByText(`Yes has no liquidity right now, so it can't be ${side === 'Buy' ? 'bought' : 'sold'}.`).waitFor();
          assert.ok(await submit.isDisabled());
        }
        await form.getByText("Limit orders aren't available for this contest yet.").waitFor();
        assert.equal(await form.getByRole('tab', { name: 'Limit', exact: true }).count(), 0);
      });

      await step("the contest's pool with nothing in it: says so, both ways, with a full v4 pool beside it", async () => {
        await chain.mint(other, market, shares(50_000));
        await chain.openV4Pool(other, tokens[YES], SUSDS, await poolPrice(tokens[YES]), shares(20_000));
        await chain.emptyV3Pool(tokens[YES], SUSDS);
        await openBox();
        for (const side of ['Buy', 'Sell']) {
          await pick(side);
          await amount.fill('5');
          await form.getByText(`Yes has no liquidity right now, so it can't be ${side === 'Buy' ? 'bought' : 'sold'}.`).waitFor();
        }
        await ui.shot('4c-emptied');
      });

      await step('fails: the price moved before the press, and the new one can be taken', async () => {
        await openBox();
        await review('5');
        await bump();
        const was = await figure(dialog, 'At least');
        await confirm.click();
        await failed('The price moved, so nothing was traded.', '5-price-moved');
        assert.equal(ui.sent.length, 0);
        await dialog.locator('dl > div', { hasText: 'At least' }).filter({ hasNotText: was }).waitFor();
        // The rival's trade is in the latest block, where an estimate leaves out a write that ours has to pay for
        await confirm.click();
        await done.waitFor();
        const { hash, gas } = ui.sent[0];
        const [receipt, block] = [await chain.client.getTransactionReceipt({ hash }), await chain.client.getBlock()];
        assert.ok(gas > (receipt.gasUsed * 5n) / 4n && gas < block.gasLimit, `a limit of ${gas} for ${receipt.gasUsed} used`);
        const at = (blockNumber) => chain.client.getBalance({ address: user, blockNumber });
        const paid = (await at(receipt.blockNumber - 1n)) - (await at(receipt.blockNumber));
        assert.equal(paid, receipt.gasUsed * receipt.effectiveGasPrice, 'only the gas that was used is paid for');
      });

      await step('fails: the price moves while the wallet asks, and the minimum stops it', async () => {
        await openBox();
        await review('5');
        ui.steps.before = bump;
        const before = await balances();
        await confirm.click();
        await failed('The trade was refused, so nothing was traded.', '6-minimum-held');
        assert.deepEqual(await balances(), before);
      });

      await step('fails: it reverts on chain, with a link to it', async () => {
        await openBox();
        await review('5');
        ui.steps.before = bump;
        ui.steps.gas = () => '0x7a120'; // named, so that nothing is estimated: it is mined, and reverts
        const before = await balances();
        await confirm.click();
        await failed('The trade was refused, so nothing was traded.', '7-reverted');
        assert.equal((await chain.rpcCall('eth_getTransactionReceipt', [ui.sent[0].hash])).status, '0x0');
        assert.match(await dialog.locator('.st-box').getByRole('link').getAttribute('href'), new RegExp(ui.sent[0].hash));
        assert.deepEqual(await balances(), before);
      });

      await step('fails: rejected in the wallet', async () => {
        await openBox();
        await review('5');
        ui.steps.before = () => { throw kit.rpcError(4001, 'User rejected the request.'); };
        await confirm.click();
        await failed('You rejected the request in your wallet.', '8-rejected');
        assert.equal(ui.sent.length, 0);
        assert.ok(await confirm.isEnabled(), 'one can try again');
      });

      await step('fails: sent, but the receipt never comes, so no second press is offered', async () => {
        await openBox();
        await review('5');
        ui.steps.before = () => { ui.net.receipts = 'hidden'; };
        await confirm.click();
        const said = await failed('Sent, but not confirmed yet.', '9-no-receipt', { timeout: 130_000 });
        assert.doesNotMatch(said, /nothing was traded|did not go through/i, 'it can still go through');
        assert.equal(await confirm.count(), 0);
      });

      await step('fails: the network is down when the button is pressed', async () => {
        await openBox();
        await review('5');
        ui.net.down = true;
        await confirm.click();
        await failed('The network did not answer, so nothing was traded.', '10-network-down', { timeout: 60_000 });
        assert.equal(ui.sent.length, 0);
      });

      await step('fails: the trade wallet was emptied meanwhile', async () => {
        await openBox();
        await review('5');
        await chain.deal(holder, SUSDS, shares(1));
        await confirm.click();
        await failed('Your trade wallet no longer holds that much, so nothing was traded.', '11-emptied');
        assert.equal(ui.sent.length, 0);
      });

      await step('two quick presses send one trade', async () => {
        await openBox();
        await review('5');
        await kit.doubleClickAt(page, confirm);
        await done.waitFor();
        await page.waitForTimeout(1500);
        assert.deepEqual(ui.sent.map((s) => s.name), ['trade']);
      });

      await step('a contest run under way in this browser: refused', async () => {
        await openBox();
        await review('5');
        await page.evaluate(() => { void navigator.locks.request('trade-executor-session-key-run', () => new Promise(() => {})); });
        await confirm.click();
        await failed('Another trade is already running in this browser', '12-run-under-way');
        assert.equal(ui.sent.length, 0);
      });

      await step('a wallet on another network switches first, then trades', async () => {
        await openBox();
        await review('5');
        await ui.wallet.switchChain(8453);
        await dialog.locator('.st-box.is-needs').waitFor();
        assert.equal(await confirm.count(), 0);
        await ui.shot('13-other-network');
        await dialog.getByRole('button', { name: /Switch to Optimism/ }).click();
        await confirm.waitFor();
        await page.waitForTimeout(1000); // presses are held for a moment after the switch
        await confirm.click();
        await done.waitFor();
      });

      await step('amounts at the edges, and one the pools cannot take', async () => {
        await openBox();
        await amount.fill('0.005');
        await form.getByText('The smallest trade is 0.01 sUSDS.').waitFor();
        await amount.fill('501');
        const tooMuch = form.getByText('Your trade wallet holds 500');
        await tooMuch.waitFor();
        assert.ok(await submit.isDisabled());
        // Picking something else empties the field, and what was said about the old amount goes with it
        for (const other of ['Sell', 'Buy', 'No', 'Yes']) {
          await pick(other);
          assert.equal(await amount.inputValue(), '');
          assert.equal(await tooMuch.count(), 0, `${other}: the message is gone`);
          assert.ok(await submit.isDisabled());
          await amount.fill(other === 'Sell' ? '0.5' : '501');
          await form.getByText(/Your trade wallet holds/).waitFor();
        }
        await trade('Buy', YES, '0.01', V3_ROUTER);
        await chain.deal(holder, SUSDS, shares(50_000));
        await reload();
        await openBox();
        await amount.fill('50000');
        const refused = form.getByText(/^There is not enough liquidity for this amount\. The most you can pay now is [\d,.]+ sUSDS\.$/);
        await refused.waitFor();
        await ui.shot('14-too-large');
        assert.ok(await submit.isDisabled());
        // The amount it names works, and one sUSDS more does not
        const most = (await refused.innerText()).match(/is ([\d,.]+) sUSDS/)[1].replaceAll(',', '');
        await amount.fill(String(Number(most) + 1));
        await refused.waitFor();
        await trade('Buy', YES, most, V3_ROUTER);
      });

      await step("a v4 pool at a price of its own: the contest's pool decides what is offered and what is said", async () => {
        await chain.mint(other, market, shares(50_000));
        await chain.deal(holder, tokens[NO], shares(5_000));
        const isToken0 = tokens[NO].toLowerCase() < SUSDS.toLowerCase();
        const at = (price) => BigInt(Math.floor(Math.sqrt(isToken0 ? price : 1 / price) * 2 ** 48)) * 2n ** 48n;
        const now = Number(await poolPrice(tokens[NO])) / 2 ** 96;
        const real = isToken0 ? now ** 2 : 1 / now ** 2;
        // A little under half the price: for a middling sale it still pays more than the contest's pool
        await chain.openV4Pool(other, tokens[NO], SUSDS, at(real * 0.45), shares(20_000));
        await reload();
        await openBox();
        await pick('No');
        await pick('Sell');
        // More than the contest's pool takes is not sold elsewhere
        await amount.fill('5000');
        const refused = form.getByText(/^There is not enough liquidity for this amount\. The most you can sell now is [\d,.]+ shares\.$/);
        await refused.waitFor({ timeout: 120_000 }); // the copy fetches the pools' far ends once
        assert.ok(await submit.isDisabled());
        await ui.shot('14b-too-large-to-sell');
        const most = number((await refused.innerText()).match(/is ([\d,.]+) shares/)[1]);
        // Most of what it takes: the other pool pays more, and the price and the impact are still the contest pool's
        await amount.fill(String(Math.floor(most * 0.9)));
        await form.getByText('This amount moves the price a lot.').waitFor();
        assert.ok(Math.abs(number(await figure(form, 'Price now')) - real) < 0.001, "the contest pool's price");
        const impact = number(await figure(form, 'Price impact, fee included'));
        assert.ok(impact > 50 && impact < 60, `impact ${impact}%`);
        assert.ok(await submit.isEnabled());
        await ui.shot('14c-own-price');
        await trade('Sell', NO, String(Math.floor(most * 0.9)), V4_ROUTER);
        assert.equal(await kit.sidewaysOverflow(page), 0);
      });

      await step('no pool at all: says so', async () => {
        await chain.removeV3Pool(tokens[YES], SUSDS);
        await openBox();
        await amount.fill('5');
        await form.getByText("Yes has no liquidity right now, so it can't be bought.").waitFor();
        await ui.shot('15-no-liquidity');
        assert.ok(await submit.isDisabled());
      });

      await step('another outcome picked: the box follows, with an empty amount', async () => {
        await openBox();
        await amount.fill('5');
        const name = form.locator('.dp-one-name');
        const first = await name.innerText();
        if (phone) await page.keyboard.press('Escape');
        await row.nth(1).click(); // on a phone this opens the card again by itself
        await page.waitForFunction((was) => document.querySelector('.dp-one-name')?.textContent !== was, first);
        await amount.waitFor();
        assert.equal(await amount.inputValue(), '');
        assert.equal(await name.innerText(), await page.locator('.dp-trade-seer-name').innerText());
        // And back to the one that was open before
        await amount.fill('7');
        if (phone) await page.keyboard.press('Escape');
        await row.nth(0).click();
        await page.waitForFunction((was) => document.querySelector('.dp-one-name')?.textContent === was, first);
        await amount.waitFor();
        assert.equal(await amount.inputValue(), '');
        if (phone) await page.keyboard.press('Escape');
        await row.nth(1).click();
        await page.waitForFunction((was) => document.querySelector('.dp-one-name')?.textContent !== was, first);
        // And by keyboard from the picker, which the ranking follows
        await picker.focus();
        await page.keyboard.press('ArrowDown');
        await page.waitForFunction(() => document.querySelector('#dp-tree .dp-br[data-i="2"][aria-pressed="true"]'));
        assert.equal(await picker.inputValue(), '2');
        await page.waitForFunction(() => document.querySelector('.dp-one-name')?.textContent === document.querySelector('.dp-pick select').selectedOptions[0].text);
        await form.getByRole('radio', { name: 'Yes' }).press('ArrowRight');
        assert.equal(await form.getByRole('radio', { name: 'No' }).getAttribute('aria-checked'), 'true');
        assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-label')), 'No');
      });

      await step('without a trade wallet: the step that is left is in the place of the button', async () => {
        await chain.rpcCall('anvil_setCode', [holder, '0x']);
        await freshVisit();
        await openBox();
        await amount.fill('5');
        await form.locator('dl').waitFor();
        await page.locator('.dp-trade').getByText('Step 2 of 3: Create a trade wallet').waitFor();
        await page.locator('.dp-trade').getByRole('button', { name: 'Create trade wallet' }).waitFor();
        assert.equal(await submit.count(), 0);
        await ui.shot('16-no-trade-wallet');
      });

      await step("bought here, then sold by the contest's own Sell all", async () => {
        await openBox();
        await trade('Buy', YES, '5', V3_ROUTER);
        const before = await balances();
        await page.getByRole('button', { name: 'Sell all positions' }).click();
        const all = page.getByRole('dialog').filter({ hasText: /Sell all/ });
        await all.waitFor();
        await ui.shot('17-sell-all');
        await all.getByRole('button', { name: 'Sell everything' }).click();
        for (let i = 0; i < 120 && (await balances())[tokens[YES]] > 0n; i++) await page.waitForTimeout(1000);
        const after = await balances();
        assert.equal(after[tokens[YES]], 0n, 'sold');
        assert.ok(after[SUSDS] > before[SUSDS]);
      });

      await step('a CSV trade can be put away while it runs: the page says so, nothing else trades meanwhile, and its result waits', async () => {
        await openBox();
        await loadCsv(await form.locator('.dp-one-name').getAttribute('title'), '0.05');
        // Closed and opened again: the file is still there
        await csvWindow.getByRole('button', { name: 'Cancel' }).click();
        assert.match(await csvButton.innerText(), /^Trade with CSV\s*1 loaded$/);
        await csvButton.click();
        await csvWindow.getByText('predictions.csv').waitFor();
        await csvWindow.getByLabel(/^Mint new positions/).fill('10');
        const signed = csvWindow.getByRole('switch');
        if (await signed.getAttribute('aria-checked') === 'true') await signed.click();
        const start = await balances();
        let go;
        const held = new Promise((resolve) => { go = resolve; });
        ui.steps.before = async () => { ui.steps.before = undefined; await held; };
        await csvWindow.getByRole('button', { name: 'Execute strategy' }).click();
        await csvWindow.getByText(/^Step \d+ of \d+$/).waitFor();
        await page.keyboard.press('Escape');
        assert.equal(await csvWindow.count(), 1, 'Escape does not put a running trade away');
        await csvWindow.getByRole('button', { name: 'Hide' }).click();
        await csvWindow.waitFor({ state: 'detached' });
        assert.match(await csvButton.innerText(), /^CSV trade running/);
        await ui.shot('45-run-hidden');
        await openCard();
        await page.locator('.dp-trade').getByText('Your CSV trade is running.').waitFor();
        // The wallet is busy: neither the form nor a withdrawal gets in between
        await review('5');
        await confirm.click();
        await dialog.getByText('Another trade is already running in this browser').waitFor();
        await dialog.getByRole('button', { name: 'Cancel', exact: true }).last().click();
        await page.locator('.dp-card-wallet').getByRole('button', { name: 'Withdraw' }).click();
        const out = page.getByRole('dialog', { name: 'Withdraw sUSDS' });
        await out.getByRole('button', { name: 'Max' }).click();
        await out.getByRole('button', { name: 'Withdraw', exact: true }).last().click();
        await out.getByText('Another trade is already running in this browser').waitFor();
        await out.getByRole('button', { name: 'Cancel', exact: true }).last().click();
        // Money that comes in meanwhile is not the run's to spend
        await chain.deal(holder, SUSDS, start[SUSDS] + shares(50));
        // Another contest and back: it is still there, and goes on
        await closeSheet();
        const switcher = page.locator('.dp-switch select:visible');
        await switcher.selectOption('round3');
        await page.locator('#dp-h1:visible', { hasText: 'Round 3' }).waitFor();
        await page.locator('.dp-switch select:visible').selectOption(CONTEST);
        await csvButton.filter({ hasText: /^CSV trade running/ }).waitFor();
        assert.match(await csvButton.innerText(), /^CSV trade running/);
        await openCard();
        // A deposit beside it: its window speaks of the deposit alone, also while the run's own batches are on their way
        await chain.deal(user, SUSDS, shares(1));
        let refuse;
        const answered = new Promise((_, reject) => { refuse = () => reject(kit.rpcError(4001, 'User rejected the request.')); });
        answered.catch(() => {});
        await page.locator('.dp-card-wallet').getByRole('button', { name: 'Deposit' }).click();
        const into = page.getByRole('dialog', { name: 'Deposit sUSDS' });
        await into.getByRole('spinbutton').or(into.getByRole('textbox')).first().fill('1');
        ui.steps.before = () => answered;
        await into.getByRole('button', { name: 'Deposit', exact: true }).last().click();
        const says = into.locator('.st-box-h');
        await says.filter({ hasText: 'Confirm in your wallet' }).waitFor();
        ui.steps.before = undefined;
        go();
        const heard = new Set();
        const isDone = page.locator('.dp-trade').getByText('Your CSV trade is done.');
        for (const end = Date.now() + 180_000; Date.now() < end && !(await isDone.count()); await page.waitForTimeout(100)) heard.add((await says.allInnerTexts()).join(' | '));
        assert.deepEqual([...heard], ['Confirm in your wallet'], 'nothing of the run is said about the deposit');
        refuse();
        await into.getByText('Nothing was sent').waitFor();
        await into.getByRole('button', { name: 'Cancel', exact: true }).last().click();
        await isDone.waitFor({ timeout: 180_000 });
        await page.locator('.dp-trade').getByRole('button', { name: 'Show it' }).click();
        await csvWindow.getByText('Strategy executed').waitFor();
        await ui.shot('46-run-result');
        const left = (await balances())[SUSDS];
        assert.ok(left >= start[SUSDS] + shares(40) && left < start[SUSDS] + shares(50), `spent at most the 10 typed: ${left}`);
        await csvWindow.getByRole('button', { name: 'Done' }).click();
        await csvButton.filter({ hasText: /^Trade with CSV/ }).waitFor();
      });

      /** From the Run page, reached inside the app: a file for the contest's outcome number `i`, handed over to its window */
      const fromRunPage = async (file, i) => {
        await page.getByRole('tab', { name: 'Upload a file' }).click();
        await page.locator('#rn-example', { hasText: ',' }).waitFor({ timeout: 60_000 });
        await page.waitForTimeout(2500); // the pool figures land and draw the page again
        await page.locator('#rn-file').setInputFiles({ name: file, mimeType: 'text/csv', buffer: Buffer.from(`project,probability\n"${names[i]}",0.05\n`) });
        await page.locator('#rn-to-3:not([disabled])').click();
        await page.locator('#rn-go:not([disabled])').click();
        await page.waitForURL(/\/contests\//);
      };
      let names;
      const readNames = async () => {
        await openBox();
        names = await page.locator('.dp-pick select').first().evaluate((list) => [...list.options].map((one) => one.text));
        await closeSheet();
      };
      const mint = csvWindow.getByLabel(/^Mint new positions/);
      const execute = csvWindow.getByRole('button', { name: 'Execute strategy' });
      const submits = async (on) => {
        const toggle = csvWindow.getByRole('switch');
        if ((await toggle.getAttribute('aria-checked') === 'true') !== on) await toggle.click();
      };

      await step('a newer file came in while a hidden run was going, and the run stops: it is named, and not traded with the old amount', async () => {
        await readNames();
        await page.goto(`${SITE}/run?id=${CONTEST}`, { waitUntil: 'domcontentloaded' });
        await fromRunPage('old.csv', 0);
        await mint.fill('20');
        await submits(false);
        const start = (await balances())[SUSDS];
        let refuse;
        ui.steps.before = () => new Promise((_, reject) => { refuse = () => reject(kit.rpcError(4001, 'User rejected the request.')); });
        await execute.click();
        await csvWindow.getByText(/^Step \d+ of \d+$/).waitFor();
        await csvWindow.getByRole('button', { name: 'Hide' }).click();
        await page.goBack();
        await fromRunPage('new.csv', 1);
        await csvWindow.getByText(/^Step \d+ of \d+$/).waitFor();
        await page.waitForTimeout(500);
        ui.steps.before = undefined;
        refuse();
        await csvWindow.getByText('The run stopped').waitFor();
        await page.waitForTimeout(500);
        await mint.press('Enter'); // at once, with whatever stands in the field
        await page.waitForTimeout(8000); // time enough for a run to spend
        assert.equal((await balances())[SUSDS], start, 'nothing is traded with the amount typed for the other file');
        await csvWindow.getByText('new.csv').waitFor();
        await csvWindow.getByText('This is not the file that the stopped run traded.').waitFor();
        assert.equal(await mint.inputValue(), '');
        assert.equal(await kit.sidewaysOverflow(page), 0);
        await ui.shot('47-other-file-after-stop');
        await mint.fill('5');
        await execute.click();
        await csvWindow.getByText('Strategy executed').waitFor({ timeout: 180_000 });
        const after = await balances();
        const spent = start - after[SUSDS];
        assert.ok(spent > 0n && spent <= shares(5), `at most the 5 typed for the new file: ${spent}`);
        assert.deepEqual([after[tokens[YES]], after[tokens[NO]]], [0n, 0n], "nothing in the old file's market");
      });

      await step('a newer file came in while the wallet was asked to sign: nothing is traded until it is pressed again', async () => {
        await readNames();
        await page.goto(`${SITE}/run?id=${CONTEST}`, { waitUntil: 'domcontentloaded' });
        await fromRunPage('old.csv', 0);
        await mint.fill('20');
        await submits(true);
        const start = (await balances())[SUSDS];
        let sign;
        ui.wallet.state.hooks.personal_sign = () => new Promise((resolve) => { sign = () => resolve(`0x${'11'.repeat(65)}`); });
        try {
          await execute.click();
          for (let i = 0; i < 100 && !sign; i++) await page.waitForTimeout(100);
          await page.goBack();
          await fromRunPage('new.csv', 1);
          await csvWindow.getByText('new.csv').waitFor();
          sign();
          await page.waitForTimeout(8000); // time enough for a run to spend
          assert.equal((await balances())[SUSDS], start, 'the file that is no longer named is not traded');
          await csvWindow.getByText('Another file was loaded while your wallet was asking').waitFor();
          assert.equal(await mint.inputValue(), '');
          assert.equal(await kit.sidewaysOverflow(page), 0);
          await ui.shot('48-other-file-while-signing');
        } finally {
          delete ui.wallet.state.hooks.personal_sign;
        }
        await submits(false);
        await mint.fill('5');
        await execute.click();
        await csvWindow.getByText('Strategy executed').waitFor({ timeout: 180_000 });
        const after = await balances();
        const spent = start - after[SUSDS];
        assert.ok(spent > 0n && spent <= shares(5), `at most the 5 typed for the new file: ${spent}`);
        assert.deepEqual([after[tokens[YES]], after[tokens[NO]]], [0n, 0n], "nothing in the old file's market");
      });

      await step('a withdrawal the wallet never answered, and the wallet dropped: the next one goes through without a reload', async () => {
        await openCard();
        const out = page.getByRole('dialog', { name: 'Withdraw sUSDS' });
        const withdraw = out.getByRole('button', { name: 'Withdraw', exact: true }).last();
        const mine = () => chain.read(SUSDS, 'balanceOf', [user]);
        const before = await mine();
        let isAsked = false;
        ui.steps.before = () => { isAsked = true; return new Promise(() => {}); };
        await page.locator('.dp-card-wallet').getByRole('button', { name: 'Withdraw' }).click();
        await out.locator('input').fill('30');
        await withdraw.click();
        for (let i = 0; i < 100 && !isAsked; i++) await page.waitForTimeout(100);
        assert.ok(isAsked, 'the wallet was asked');
        await ui.wallet.drop();
        await out.waitFor({ state: 'detached' });
        ui.steps.before = undefined;
        await ui.wallet.reconnect();
        await page.waitForTimeout(1500); // the wallet and its window come back by themselves
        if (!(await page.locator('.ef-pill-btn').count())) {
          await closeSheet();
          await ui.connect();
          if (phone) await page.keyboard.press('Escape'); // the menu
        }
        if (!(await out.count())) await openCard();
        if (!(await out.count())) await page.locator('.dp-card-wallet').getByRole('button', { name: 'Withdraw' }).click();
        await out.locator('input').fill('30');
        await withdraw.click();
        for (let i = 0; i < 40 && (await mine()) === before; i++) await page.waitForTimeout(500);
        assert.equal(await mine() - before, shares(30), 'once, and all of it');
      });

      await step('a hidden run has ended and the wallet changes accounts: the card follows, and the result is still there', async () => {
        await chain.createTradeWallet(other);
        await chain.deal(chain.tradeWalletOf(other), SUSDS, shares(70));
        await openBox();
        await loadCsv(await form.locator('.dp-one-name').getAttribute('title'), '0.05');
        await mint.fill('10');
        await submits(false);
        await execute.click();
        await csvWindow.getByText(/^Step \d+ of \d+$/).waitFor();
        await csvWindow.getByRole('button', { name: 'Hide' }).click();
        await openCard();
        await page.locator('.dp-trade').getByText('Your CSV trade is done.').waitFor({ timeout: 180_000 });
        const held = page.locator('.dp-card-wallet p');
        await held.filter({ hasText: /4\d\d\.\d\d sUSDS/ }).waitFor();
        try {
          await ui.wallet.switchAccount(other);
          await held.filter({ hasText: '70.00 sUSDS' }).waitFor();
          await ui.shot('49-account-after-hidden-run');
          await page.locator('.dp-trade').getByRole('button', { name: 'Show it' }).click();
          await csvWindow.getByText('Strategy executed').waitFor();
          await csvWindow.getByRole('button', { name: 'Done' }).click();
          await held.filter({ hasText: '70.00 sUSDS' }).waitFor();
        } finally {
          await ui.wallet.switchAccount(user);
        }
      });

      /** A contest run on the page's first outcome, aiming at `price` */
      const contestRun = async (name, price) => {
        await loadCsv(name, price);
        const run = csvWindow;
        await run.getByLabel(/^Mint new positions/).fill('10');
        const signed = run.getByRole('switch');
        if (await signed.getAttribute('aria-checked') === 'true') await signed.click(); // nothing goes to the live leaderboard
        await ui.shot('18-run');
        await run.getByRole('button', { name: 'Execute strategy' }).click();
        await run.getByText('Strategy executed').waitFor({ timeout: 180_000 });
        return run;
      };
      // Held from before, and one unit too many once it has been through a plain number
      const HELD = 5_925_823_273_770_238_598n;
      const withPosition = async () => {
        await chain.deal(holder, tokens[YES], HELD);
        await reload();
        await openBox();
        return form.locator('.dp-one-name').getAttribute('title');
      };

      await step('a contest run that sells a whole position sells it to the last unit', async () => {
        assert.ok(parseUnits(Number(formatUnits(HELD, 18)).toFixed(15), 18) > HELD, 'the balance is one that rounds up');
        const run = await contestRun(await withPosition(), '0.05');
        assert.equal((await balances())[tokens[YES]], 0n, 'nothing stays behind');
        assert.equal(await run.getByText(/left out|not sold/).count(), 0);
      });

      await step('a contest run also sells what came in after the page read the balances', async () => {
        await openBox();
        const name = await form.locator('.dp-one-name').getAttribute('title');
        await pick('Sell');
        await form.getByText(/Balance\s*0\.00/).waitFor();
        await chain.deal(holder, tokens[YES], HELD); // bought on Seer, or in another tab
        await contestRun(name, '0.05');
        assert.equal((await balances())[tokens[YES]], 0n);
      });

      await step('a sale the run had to leave out is named, and still held', async () => {
        const name = await withPosition();
        await chain.mint(other, market, shares(300));
        // As the wallet is asked to start the run, someone else sells: the price is gone
        ui.steps.before = async () => { ui.steps.before = undefined; await chain.tradeV3(other, tokens[YES], SUSDS, shares(20)); };
        const run = await contestRun(name, '0.05');
        await run.getByText('1 position was not sold').waitFor();
        await run.getByText(`Not sold, and still in your trade wallet: ${name} (YES).`).waitFor();
        await run.getByText(/^Run the strategy again to retry/).waitFor();
        await ui.shot('21-not-sold');
        assert.ok((await balances())[tokens[YES]] >= HELD, 'the position is still there');
        assert.equal(await kit.sidewaysOverflow(page), 0);
      });

      await step('bought here, then a contest run sells it down and the rest of the sUSDS is withdrawn', async () => {
        await openBox();
        const name = await form.locator('.dp-one-name').getAttribute('title');
        const bought = await trade('Buy', YES, '5', V3_ROUTER);
        const price = number(await row.first().locator('.dp-val').first().innerText()) / 100;
        // A little under the market: the run sells some of what is held, down to this price
        const run = await contestRun(name, (price - 0.02).toFixed(3));
        await ui.shot('19-run-done');
        const after = await balances();
        assert.ok(after[tokens[YES]] < bought, `the run sold from it: ${formatUnits(after[tokens[YES]], 18)} of ${formatUnits(bought, 18)}`);
        await run.getByRole('button', { name: 'Done' }).click();

        const left = Number(formatUnits(after[SUSDS], 18)).toFixed(2); // the header rounds
        await page.locator('.ef-pill-btn', { hasText: left }).first().waitFor({ state: 'attached' });
        const owned = await chain.read(SUSDS, 'balanceOf', [user]);
        if (phone) await page.getByRole('button', { name: /menu/i }).filter({ visible: true }).first().tap();
        await page.getByRole('button', { name: /sUSDS/ }).filter({ visible: true }).first().click();
        await page.locator('.dp-wallet-menu').getByRole('button', { name: /^Withdraw/ }).click();
        const out = page.getByRole('dialog', { name: 'Withdraw sUSDS' });
        await out.getByRole('button', { name: 'Max' }).click();
        await ui.shot('20-withdraw');
        await out.getByRole('button', { name: 'Withdraw', exact: true }).last().click();
        for (let i = 0; i < 60 && (await balances())[SUSDS] > 0n; i++) await page.waitForTimeout(500);
        const end = await balances();
        assert.equal(end[SUSDS], 0n);
        assert.equal(await chain.read(SUSDS, 'balanceOf', [user]) - owned, after[SUSDS], 'all of it came to the owner');
        assert.equal(end[tokens[YES]], after[tokens[YES]], 'the shares stay');
      });

      // Limit orders: the pool is opened on the copy, at the price the contest has
      const orders = page.locator('.dp-orders');
      const limit = async (side, outcome, price, text, shot) => {
        await pick(side);
        await pick(outcome === YES ? 'Yes' : 'No');
        await pick('Limit');
        await form.getByLabel('Limit price').fill(price);
        await form.getByLabel('Shares').fill(text);
        await form.locator('dl').waitFor();
        if (shot) await ui.shot(`${shot}-form`);
        await form.getByRole('button', { name: 'Place limit order' }).click();
        await dialog.locator('dl').waitFor();
        if (shot) await ui.shot(`${shot}-review`);
      };
      const closeDone = async () => {
        await dialog.getByRole('button', { name: 'Close', exact: true }).last().click();
        await dialog.waitFor({ state: 'detached' });
      };
      const place = async (...args) => {
        await limit(...args);
        ui.sent.length = 0;
        await confirm.click();
        await dialog.getByText('Order placed').waitFor();
        assert.deepEqual(ui.sent.map((s) => s.name), ['placeOrder'], 'one transaction');
        assert.ok(same(ui.sent[0].to, holder), 'the trade wallet places it, so it is its own');
        await closeDone();
      };
      const takeBack = async (verb, shot) => {
        await orders.getByRole('button', { name: verb, exact: true }).click();
        await dialog.locator('dl').waitFor();
        if (shot) await ui.shot(`${shot}-${verb.toLowerCase()}`);
        ui.sent.length = 0;
        await confirm.click();
        await dialog.locator('[role=status]', { hasText: 'Back in your trade wallet' }).waitFor();
        if (shot) await ui.shot(`${shot}-${verb.toLowerCase()}-done`);
        assert.deepEqual(ui.sent.map((s) => s.name), [verb === 'Cancel' ? 'cancelOrder' : 'withdraw']);
        await closeDone();
        await orders.waitFor({ state: 'detached' });
      };
      /** The phone's sheet hides what is too wide instead of scrolling, so the page's own width says nothing */
      const fitsCard = async () => {
        const wide = await page.locator('.dp-trade').filter({ visible: true }).first().evaluate((card) => {
          const edge = card.getBoundingClientRect().right + 0.5;
          return [...card.querySelectorAll('*')].filter((el) => el.getBoundingClientRect().right > edge).map((el) => el.className || el.tagName);
        });
        assert.deepEqual(wide, [], 'nothing sticks out of the trade card');
      };
      const showOrders = async () => {
        await drawn();
        if (phone) await page.locator('#dp-tradebar button:visible').tap();
      };
      /** The filled order as the page shows it, found by the search and then by its number alone */
      const showFilled = async (pool) => {
        const shown = [];
        await chain.fetchOrders(pool, holder);
        for (const search of [undefined, 'refused']) {
          ui.net.search = search;
          await reload(); // the list looks again by itself every half minute
          await showOrders();
          await orders.getByText('Filled').waitFor({ timeout: 60_000 });
          shown.push(await orders.locator('.dp-order-what').innerText());
        }
        assert.equal(shown[0], shown[1], 'the same either way');
      };
      const openPool = async (reach, liquidity = 5_000) => {
        await chain.mint(other, market, shares(50_000));
        return chain.openV4Pool(other, tokens[YES], SUSDS, await poolPrice(tokens[YES]), shares(liquidity), reach);
      };
      const near = (a, b, off, what) => assert.ok(Math.abs(Number(formatUnits(a, 18)) - b) <= off, `${what}: ${formatUnits(a, 18)} / ${b}`);
      const shareNow = () => row.first().locator('.dp-val').first().innerText().then((text) => number(text) / 100);

      await step('limit buy: placed, cancelled, placed again, filled by someone else, withdrawn', async () => {
        const pool = await openPool();
        const price = ((await shareNow()) - 0.04).toFixed(3);
        await openBox();
        const start = await balances();
        await place('Buy', YES, price, '10', '21-limit-buy');
        const placed = await balances();
        near(start[SUSDS] - placed[SUSDS], Number(price) * 10, 0.06, 'paid the limit price or just under');
        assert.ok(start[SUSDS] - placed[SUSDS] <= parseUnits(price, 18) * 10n, 'and never over it');
        assert.equal(await chain.read(SUSDS, 'allowance', [holder, HOOK]), 0n, 'no approval is left');
        await orders.getByText('Waiting').waitFor();
        await ui.shot('22-order-waiting');
        await fitsCard();
        await takeBack('Cancel', '23');
        near((await balances())[SUSDS], Number(formatUnits(start[SUSDS], 18)), 1e-9, 'all of it is back');
        await place('Buy', YES, price, '10');
        await chain.tradeV4(other, pool, tokens[YES], shares(300));
        await showFilled(pool);
        await ui.shot('24-order-filled');
        await fitsCard();
        await takeBack('Withdraw', '25');
        const end = await balances();
        assert.ok(end[tokens[YES]] >= shares(10) - 1000n, `the shares asked for: ${end[tokens[YES]]}`);
        near(end[SUSDS], Number(formatUnits(placed[SUSDS], 18)), 1e-9, 'and nothing more was paid');
      });

      // An estimate as of a block in which someone else traded leaves out writes that the real transaction pays for
      await step('someone else trades in the same pools just before every press: limit orders and trades go through with gas to spare', async () => {
        let pool;
        const rival = async () => {
          if (pool) await chain.tradeV4(other, pool, SUSDS, shares(1));
          await chain.tradeV3(other, SUSDS, tokens[YES], shares('0.2'));
        };
        const press = async (what, isDone) => {
          await rival();
          ui.sent.length = 0;
          await confirm.click();
          await isDone.waitFor();
          assert.equal(ui.sent.length, 1);
          const { to, data, hash, gas } = ui.sent[0];
          const { gasUsed, blockNumber, status } = await chain.client.getTransactionReceipt({ hash });
          const bare = BigInt(await chain.rpcCall('eth_estimateGas', [{ from: user, to, data }, `0x${(blockNumber - 1n).toString(16)}`]));
          t.diagnostic(`${what}: ${gasUsed} used, limit ${gas}, the bare estimate was ${bare}`);
          assert.equal(status, 'success');
          assert.ok(gas > (gasUsed * 5n) / 4n && gas <= 2n ** 24n, `${what}: a limit of ${gas} for ${gasUsed} used`);
          await closeDone();
        };
        const swap = async (side, text) => {
          await pick(side);
          await review(text);
          await press(`${side}, ${pool ? 'v4' : 'v3'}`, done);
        };
        await openBox();
        await swap('Buy', '5');
        await swap('Sell', '3');
        pool = await openPool();
        await reload();
        await openBox();
        const price = ((await shareNow()) - 0.04).toFixed(3);
        await swap('Buy', '5');
        await swap('Sell', '3');
        const placed = dialog.getByText('Order placed');
        const back = dialog.locator('[role=status]', { hasText: 'Back in your trade wallet' });
        const close = async (verb) => {
          await orders.getByRole('button', { name: verb, exact: true }).click();
          await dialog.locator('dl').waitFor();
          await press(verb, back);
        };
        await limit('Buy', YES, price, '10');
        await press('Place', placed);
        await close('Cancel');
        await orders.waitFor({ state: 'detached' });
        await limit('Buy', YES, price, '10');
        await press('Place again', placed);
        await chain.tradeV4(other, pool, tokens[YES], shares(300));
        await reload();
        await showOrders();
        await orders.getByText('Filled').waitFor({ timeout: 60_000 });
        await close('Withdraw');
      });

      await step('limit sell: placed with Max, filled by someone else, withdrawn', async () => {
        const pool = await openPool();
        const price = ((await shareNow()) + 0.04).toFixed(3);
        await chain.send(other, tokens[YES], 'transfer', [holder, 5_925_823_273_770_238_598n]);
        await openBox();
        const start = await balances();
        await pick('Sell');
        await pick('Limit');
        await form.getByLabel('Limit price').fill(price);
        await form.getByRole('button', { name: 'Max' }).click();
        const most = await form.getByLabel('Shares').inputValue();
        assert.equal(most, '5.925823273770238598', 'the whole balance, to the last unit');
        await form.getByRole('button', { name: 'Place limit order' }).click();
        await confirm.click();
        await dialog.getByText('Order placed').waitFor();
        await closeDone();
        assert.ok((await balances())[tokens[YES]] < 1000n, 'all of it waits in the order');
        await chain.tradeV4(other, pool, SUSDS, shares(400));
        await showFilled(pool);
        await takeBack('Withdraw');
        const got = (await balances())[SUSDS] - start[SUSDS];
        assert.ok(Number(formatUnits(got, 18)) >= Number(price) * 5.9258 - 1e-6, `at the limit price or better: ${formatUnits(got, 18)}`);
      });

      await step('limit orders: prices and amounts that cannot work are refused in the form', async () => {
        await openPool();
        const now = await shareNow();
        await openBox();
        await pick('Limit');
        const price = form.getByLabel('Limit price'), amountOf = form.getByLabel('Shares');
        const button = form.getByRole('button', { name: 'Place limit order' });
        for (const [side, typed, says] of [
          ['Buy', (now + 0.03).toFixed(3), /go down to 0\.\d+ or less/], ['Buy', '1.2', /at most, so the price has to be below 1/], ['Buy', '0', /greater than zero/],
          ['Sell', (now - 0.03).toFixed(3), /go up to 0\.\d+ or more/],
        ]) {
          await pick(side);
          await price.fill(typed);
          const error = form.getByText(says);
          await error.waitFor();
          assert.equal(await button.isEnabled(), false);
          if (typed === '1.2') continue;
          // The price it names is one it takes
          const named = (await error.innerText()).match(/0\.\d+/)?.[0];
          if (named) { await price.fill(named); await error.waitFor({ state: 'detached' }); }
        }
        await pick('Buy');
        await price.fill('0.5');
        await amountOf.fill('1010'); // the order's own price can be 0.6% under the one typed
        await form.getByText(/^That costs 50\d\.\d+ sUSDS\. Your trade wallet holds 500\.00\.$/).waitFor();
        await ui.shot('26-limit-too-much');
        await form.getByRole('button', { name: 'Max' }).click();
        await form.getByText(/That costs/).waitFor({ state: 'detached' });
        assert.equal(await button.isEnabled(), true, 'Max can be paid');
        assert.equal(await kit.sidewaysOverflow(page), 0);
      });

      await step('limit orders fail: rejected, price reached before the press, reached while the wallet asks, filled before the cancel', async () => {
        const pool = await openPool();
        const price = ((await shareNow()) - 0.02).toFixed(3);
        await openBox();
        const start = await balances();
        const fill = () => chain.tradeV4(other, pool, tokens[YES], shares(300));
        const asItWas = async (snapshot) => { await chain.rpcCall('evm_revert', [snapshot]); return chain.rpcCall('evm_snapshot'); };
        let snapshot = await chain.rpcCall('evm_snapshot');
        await limit('Buy', YES, price, '10');
        ui.steps.before = () => { throw kit.rpcError(4001, 'User rejected the request.'); };
        await confirm.click();
        await failed('You rejected the request in your wallet.', '27-limit-rejected');
        ui.steps.before = async () => { ui.steps.before = undefined; await fill(); };
        await confirm.click();
        await failed('The order was refused, so nothing was placed.', '28-limit-refused');
        await confirm.click(); // the price is past it now
        await failed('The price has reached your limit already, so no order was placed.', '29-limit-reached');
        assert.deepEqual(await balances(), start, 'nothing left the trade wallet');
        snapshot = await asItWas(snapshot);
        await confirm.click();
        await dialog.getByText('Order placed').waitFor();
        await closeDone();
        await orders.getByRole('button', { name: 'Cancel', exact: true }).click();
        await fill();
        await confirm.click();
        await failed('This order has filled, so it was not cancelled.', '30-cancel-too-late');
      });

      // Each order the price passes is filled in the same transaction, at about 130,000 gas, of which a fifth is given back at the end
      await step("limit orders in the way: passed and filled, and past as many as one transaction can pass the contest's pool is used", async () => {
        const pool = await openPool(12_000, 900);
        const root = Number(await poolPrice(tokens[YES])) / 2 ** 96;
        const isToken0 = same(tokens[YES], pool.currency0);
        const now = Math.floor(Math.log(root ** 2) / Math.log(1.0001) / 60) * 60;
        await chain.send(other, SUSDS, 'approve', [HOOK, 2n ** 200n]);
        await chain.deal(holder, tokens[YES], shares(20_000));
        // Someone else's 180 orders to buy Yes, one at every price step below the market
        const steps = Array.from({ length: 180 }, (_, i) => (isToken0 ? now - 60 * (i + 1) : now + 60 * (i + 1)));
        for (const tick of steps) await chain.send(other, HOOK, 'placeOrder', [pool, tick, !isToken0, shares(1)]);
        await reload();
        await openBox();
        await pick('Sell');
        const gasOf = async () => (await chain.client.getTransactionReceipt({ hash: ui.sent[0].hash })).gasUsed;
        await trade('Sell', YES, '40', V4_ROUTER, '34-through-orders');
        const few = await gasOf();
        const before = await chain.rpcCall('evm_snapshot');
        await trade('Sell', YES, '380', V4_ROUTER); // some 108 orders
        const many = await gasOf();
        t.diagnostic(`gas: ${few} past a few orders, ${many} past many`);
        assert.ok(few > 700_000n && many > 9_000_000n && many < 16_777_216n, `gas ${few}, ${many}`);
        await chain.rpcCall('evm_revert', [before]);
        await trade('Sell', YES, '600', V3_ROUTER); // the v4 pool would pay more, but not in one transaction
      });

      await step('a limit order is not lost sight of: Sell all and Withdraw name it, and so does another contest', async () => {
        await openPool();
        const price = ((await shareNow()) - 0.04).toFixed(3);
        await openBox();
        await trade('Buy', YES, '5', V4_ROUTER); // the better price here
        await place('Buy', YES, price, '10');
        await page.getByRole('button', { name: 'Sell all positions' }).click();
        await page.getByRole('dialog').getByText('1 limit order not included').waitFor();
        await ui.shot('31-sell-all-notice');
        await page.getByRole('dialog').getByRole('button', { name: 'Cancel', exact: true }).last().click();
        if (phone) {
          await page.locator('#dp-sheet').getByRole('button', { name: /close/i }).first().tap();
          await page.getByRole('button', { name: /menu/i }).filter({ visible: true }).first().tap();
        }
        await page.getByRole('button', { name: /sUSDS/ }).filter({ visible: true }).first().click();
        await page.locator('.dp-wallet-menu').getByRole('button', { name: /^Withdraw/ }).click();
        await page.getByRole('dialog', { name: 'Withdraw sUSDS' }).getByText('1 limit order not included').waitFor();
        await ui.shot('32-withdraw-notice');
        // An ended contest has no box, but an order is named there too
        await page.goto(`${SITE}/contests/zcash`, { waitUntil: 'domcontentloaded' });
        await drawn();
        if (phone) await page.locator('#dp-tradebar button:visible').tap();
        await orders.getByText('1 more in other contests').waitFor();
        assert.equal(await form.count(), 0);
        await ui.shot('33-other-contest');
        await fitsCard();
      });

      const UNREAD = /Your limit orders could not be read/;
      const LOOKING = /Still looking for your limit orders/;
      const openWithdraw = async () => {
        if (phone) {
          await page.locator('#dp-sheet').getByRole('button', { name: /close/i }).first().tap();
          await page.getByRole('button', { name: /menu/i }).filter({ visible: true }).first().tap();
        }
        await page.getByRole('button', { name: /sUSDS/ }).filter({ visible: true }).first().click();
        await page.locator('.dp-wallet-menu').getByRole('button', { name: /^Withdraw/ }).click();
        return page.getByRole('dialog', { name: 'Withdraw sUSDS' });
      };

      await step('open orders that cannot be read: said in the card and in every window that empties the wallet, then found again', async () => {
        const pool = await openPool();
        const price = ((await shareNow()) - 0.04).toFixed(3);
        await openBox();
        await trade('Buy', YES, '5', V4_ROUTER);
        await place('Buy', YES, price, '10');
        // The backup provider's answer to the search: the orders are found by their numbers
        await chain.fetchOrders(pool, holder);
        ui.net.search = 'refused';
        await reload();
        await showOrders();
        await orders.getByText(/^Buy 10\.0\d Yes at 0\.\d+$/).waitFor({ timeout: 90_000 });
        // And without those reads either
        ui.net.hook = 'down';
        await reload();
        await showOrders();
        const said = page.locator('.dp-one-host').getByText(UNREAD);
        await said.waitFor({ timeout: 90_000 });
        await said.scrollIntoViewIfNeeded();
        await ui.shot('35-orders-unread');
        await fitsCard();
        await page.getByRole('button', { name: 'Sell all positions' }).click();
        await page.getByRole('dialog').getByText(UNREAD).last().waitFor();
        await ui.shot('36-sell-all-unread');
        assert.equal(await kit.sidewaysOverflow(page), 0);
        await page.getByRole('dialog').getByRole('button', { name: 'Cancel', exact: true }).last().click();
        const out = await openWithdraw();
        await out.getByText(UNREAD).waitFor();
        await ui.shot('37-withdraw-unread');
        // The network is back: nobody has to reload
        Object.assign(ui.net, { search: undefined, hook: undefined });
        await out.getByText('1 limit order not included').waitFor({ timeout: 60_000 });
      });

      await step('open orders that take long to read: said in the card and in every window that empties the wallet, and a late answer takes its place', async () => {
        const pool = await openPool();
        const price = ((await shareNow()) - 0.04).toFixed(3);
        await openBox();
        await trade('Buy', YES, '5', V4_ROUTER);
        await place('Buy', YES, price, '10');
        await chain.fetchOrders(pool, holder);
        Object.assign(ui.net, { search: 'refused', hook: 'silent' });
        await reload();
        await showOrders();
        const said = page.locator('.dp-one-host').getByText(LOOKING);
        await said.waitFor({ timeout: 60_000 });
        await said.scrollIntoViewIfNeeded();
        await ui.shot('43-orders-slow');
        await fitsCard();
        await page.getByRole('button', { name: 'Sell all positions' }).click();
        await page.getByRole('dialog').getByText(LOOKING).last().waitFor({ timeout: 2000 });
        await ui.shot('44-sell-all-slow');
        assert.equal(await kit.sidewaysOverflow(page), 0);
        await page.getByRole('dialog').getByRole('button', { name: 'Cancel', exact: true }).last().click();
        const out = await openWithdraw();
        await out.getByText(LOOKING).waitFor({ timeout: 2000 });
        await ui.shot('45-withdraw-slow');
        // Answered at last, with the window open
        ui.net.hook = undefined;
        await out.getByText('1 limit order not included').waitFor({ timeout: 90_000 });
        assert.equal(await page.getByText(LOOKING).count(), 0);
      });

      await step('without the page\'s own figures: an open order is listed and can be cancelled', async () => {
        await openPool();
        const price = ((await shareNow()) - 0.04).toFixed(3);
        await openBox();
        const start = await balances();
        await place('Buy', YES, price, '10');
        const away = [`${SITE}/.netlify/functions/**`, '**/app.seer.pm/**'];
        for (const url of away) await ui.context.route(url, (route) => route.abort());
        try {
          await page.goto(`${SITE}/blank-for-test`);
          await page.evaluate(() => new Promise((resolve) => { indexedDB.deleteDatabase('keyval-store').onsuccess = resolve; }));
          await page.goto(`${SITE}/contests/${CONTEST}`, { waitUntil: 'domcontentloaded' });
          await page.getByText(/The contest could not be loaded/).waitFor({ timeout: 120_000 });
          if (phone) await page.locator('#dp-tradebar button:visible').tap();
          await orders.getByText(/^Buy 10\.0\d .+ at 0\.\d+$/).waitFor({ timeout: 60_000 });
          await ui.shot('38-no-figures');
          await fitsCard();
          await takeBack('Cancel');
        } finally {
          for (const url of away) await ui.context.unroute(url);
        }
        near((await balances())[SUSDS], Number(formatUnits(start[SUSDS], 18)), 1e-9, 'all of it is back');
      });

      await step('the pool runs dry while the wallet asks: the window stays, and then no new order is taken, but the old one is', async () => {
        const pool = await openPool();
        const price = ((await shareNow()) - 0.04).toFixed(3);
        await openBox();
        await limit('Buy', YES, price, '10');
        ui.steps.before = async () => {
          ui.steps.before = undefined;
          await chain.drainV4Pool(pool);
          await form.getByText(/takes no limit orders right now/).waitFor({ state: 'attached', timeout: 40_000 });
        };
        await confirm.click();
        await dialog.getByText('Order placed').waitFor({ timeout: 60_000 });
        await closeDone();
        await form.getByText(/takes no limit orders right now/).waitFor();
        await ui.shot('39-pool-dry');
        assert.equal(await form.getByRole('button', { name: 'Place limit order' }).isEnabled(), false);
        await takeBack('Cancel');
        // Someone new to the page is not offered them
        await reload();
        await openBox();
        await form.getByText("Limit orders aren't available for this contest yet.").waitFor();
        assert.equal(await form.getByRole('tab', { name: 'Limit', exact: true }).count(), 0);
      });

      await step('a v4 pool with next to nothing in it: no limit orders', async () => {
        await openPool(6000, 20);
        await openBox();
        await form.getByText("Limit orders aren't available for this contest yet.").waitFor();
        assert.equal(await form.getByRole('tab', { name: 'Limit', exact: true }).count(), 0);
      });

      await step('a limit order that is sent and never confirmed: no second press, and it is listed later', async () => {
        await openPool();
        const price = ((await shareNow()) - 0.04).toFixed(3);
        await openBox();
        await limit('Buy', YES, price, '10');
        ui.steps.before = () => { ui.net.receipts = 'hidden'; };
        await confirm.click();
        const said = await failed('Sent, but not confirmed yet.', '40-limit-no-receipt', { timeout: 130_000 });
        assert.doesNotMatch(said, /nothing was placed|no order was placed|still in the trade wallet/i, 'it can still go through');
        assert.equal(await confirm.count(), 0);
        assert.deepEqual(ui.sent.map((s) => s.name), ['placeOrder']);
        ui.net.receipts = undefined;
        await reload();
        await showOrders();
        await orders.getByText('Waiting').waitFor();
      });

      await step('two tabs place an order at the same moment: one goes out, the other is told why', async () => {
        await openPool();
        const price = ((await shareNow()) - 0.04).toFixed(3);
        await openBox();
        const second = await ui.context.newPage();
        try {
          second.setDefaultTimeout(30_000);
          await second.goto(`${SITE}/contests/${CONTEST}`, { waitUntil: 'domcontentloaded' });
          await second.locator('#dp-tree .dp-br').first().waitFor({ timeout: 90_000 });
          if (phone) await second.locator('#dp-tradebar button').tap();
          const theirs = second.locator('.dp-one-form');
          await theirs.getByRole('tab', { name: 'Limit', exact: true }).click();
          await theirs.getByLabel('Limit price').fill(price);
          await theirs.getByLabel('Shares').fill('10');
          await theirs.getByRole('button', { name: 'Place limit order' }).click();
          const press = [page, second].map((tab) => tab.getByRole('dialog').getByRole('button', { name: 'Place limit order' }));
          await press[1].waitFor();
          await page.bringToFront();
          await limit('Buy', YES, price, '10');
          // The first one to the wallet waits there until the other tab has had its answer
          const refused = [page, second].map((tab) => tab.getByRole('dialog').getByText('Another trade is already running in this browser').waitFor({ timeout: 25_000 }));
          ui.steps.before = async () => { ui.steps.before = undefined; await Promise.any(refused); };
          const start = await balances();
          await Promise.all(press.map((button) => button.evaluate((el) => el.click())));
          const outcome = await Promise.allSettled(refused);
          assert.deepEqual(outcome.map((o) => o.status).sort(), ['fulfilled', 'rejected'], 'exactly one is refused');
          const placedIn = [page, second][outcome.findIndex((o) => o.status === 'rejected')];
          await placedIn.getByText('Order placed').waitFor();
          assert.deepEqual(ui.sent.map((s) => s.name), ['placeOrder']);
          near(start[SUSDS] - (await balances())[SUSDS], Number(price) * 10, 0.06, 'paid for one order');
        } finally { await second.close(); }
      });

      await step('the price jumped a moment ago: the limit form and the last look say so, and name the price from before', async () => {
        const was = await shareNow();
        // The half hour and the six hours looked back to are live blocks from before the copy: the price then
        await chain.tradeV3(other, SUSDS, tokens[YES], shares(12));
        await openPool(); // at the price there is now
        // As long as the earlier prices don't come, no price is named, and both places say so
        ui.net.earlier = 'silent';
        await openBox();
        await pick('Limit');
        const uncompared = /could not be compared with what it was earlier today/;
        await form.getByText(uncompared).waitFor({ timeout: 10_000 });
        await form.getByLabel('Limit price').fill('0.99');
        const unnamed = form.getByText(/go below the price there is now/);
        await unnamed.waitFor();
        assert.doesNotMatch(await unnamed.innerText(), /\d/);
        await ui.shot('46-price-uncompared');
        await fitsCard();
        await form.getByLabel('Limit price').fill((was - 0.05).toFixed(3));
        await form.getByLabel('Shares').fill('10');
        await form.getByRole('button', { name: 'Place limit order' }).click();
        await dialog.getByText(uncompared).waitFor();
        await ui.shot('47-price-uncompared-review');
        // They come with the last look open
        ui.net.earlier = undefined;
        const moved = /^The price rose to 0\.\d+ from 0\.\d+ within the last 6 hours\./;
        await dialog.getByText(moved).waitFor({ timeout: 60_000 });
        assert.equal(await page.getByText(uncompared).count(), 0);
        await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
        await form.getByText(moved).waitFor({ timeout: 60_000 });
        const [, now, before] = (await form.getByText(moved).innerText()).match(/to (0\.\d+) from (0\.\d+)/).map(Number);
        assert.ok(now > before * 1.05 && Math.abs(before - was) < 0.03, `${now} now, ${before} before, the page said ${was}`);
        await form.getByLabel('Limit price').fill('0.99');
        const error = form.getByText(/go down to 0\.\d+ or less/);
        await error.waitFor();
        const named = number((await error.innerText()).match(/0\.\d+/)[0]);
        assert.ok(named <= before, `names ${named}, before the jump it was ${before}`);
        await ui.shot('41-price-jumped');
        await fitsCard();
        await form.getByLabel('Limit price').fill(String(((now + before) / 2).toFixed(3))); // dear, and now the person's own choice
        await form.getByLabel('Shares').fill('10');
        await form.getByRole('button', { name: 'Place limit order' }).click();
        await dialog.getByText(moved).waitFor();
        await ui.shot('42-price-jumped-review');
        assert.equal(await kit.sidewaysOverflow(page), 0);
        // The other way round nothing is said: a sale gains by it
        await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
        await pick('Sell');
        await form.getByLabel('Limit price').waitFor();
        assert.equal(await form.getByText(/The price (rose|fell)/).count(), 0);
      });
    } finally {
      await browser?.close();
      chain.stop();
    }
  });
}
