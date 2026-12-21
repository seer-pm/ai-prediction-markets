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
import { abi, openSite, same, shares, SITE, startChain, SUSDS, V3_FACTORY, V3_ROUTER, V4_ROUTER } from './chain-copy.mjs';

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
  const isBox = Array.isArray(calls) && calls.some((call) => /^(exactInputSingle|swapExact)/.test(decode(call.data)?.functionName ?? ''));
  return isBox ? 'trade' : (decode(data)?.functionName ?? 'other');
};
const number = (text) => Number(text.replace(/[^0-9.]/g, ''));
const YES = 0, NO = 1;

for (const view of VIEWS) {
  test(`Buy/Sell box on a ${view.name}`, { skip: !ANVIL && 'set ANVIL to the path of anvil (foundry)', timeout: 30 * 60_000 }, async (t) => {
    const { kit, chromium } = await import('./dev-kit.mjs');
    const [user, other] = kit.PRETEND_ADDRESSES;
    const chain = await startChain(ANVIL);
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
      const box = page.locator('.dp-one');
      const form = page.locator('.dp-one-form');
      const amount = form.locator('input');
      const submit = form.locator('button[type=submit]');
      const dialog = page.getByRole('dialog', { name: /^(Buy|Sell) (Yes|No)$/ });
      const confirm = dialog.getByRole('button', { name: /^(Buy|Sell) (Yes|No)$/ });
      const done = dialog.locator('[role=status]', { hasText: 'You received' });
      const row = page.locator('#dp-tree .dp-br');
      const figure = async (where, label) => (await where.locator('dl > div', { hasText: label }).locator('dd').innerText()).trim();
      const drawn = () => row.first().waitFor({ timeout: 90_000 });
      const openCard = async () => {
        await drawn();
        if (phone) await page.locator('#dp-tradebar button').tap();
        await box.waitFor();
      };
      /** The box open on the page's first outcome, as a fresh page shows it */
      const openBox = async () => {
        await openCard();
        await box.locator('.dp-one-toggle').click();
        await amount.waitFor();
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
      const pick = (name) => form.getByRole('tab', { name, exact: true }).click();
      const review = async (text) => {
        await amount.fill(text);
        await form.locator('dl').waitFor();
        await submit.click();
        await dialog.locator('dl').waitFor();
      };
      const failed = async (message, shot, options) => {
        const alert = dialog.getByRole('alert').filter({ hasText: message });
        await alert.waitFor(options);
        await ui.shot(shot);
        assert.equal(await dialog.locator('.is-loading').count(), 0, 'nothing keeps turning');
        assert.equal(await kit.sidewaysOverflow(page), 0);
        // In a low window the message is still above the buttons, without scrolling
        const { width, height } = page.viewportSize();
        await page.setViewportSize({ width, height: 650 });
        await page.waitForTimeout(300);
        const [said, cancel] = [await alert.boundingBox(), await dialog.getByRole('button', { name: /^(Cancel|Close)$/ }).last().boundingBox()];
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
          Object.assign(ui.net, { down: false, receipts: undefined });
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
        const [approve, swap] = callsOf(ui.sent[0]);
        assert.ok(same(ui.sent[0].to, holder) && same(approve.to, payToken) && same(swap.to, router), `went to ${swap.to}`);
        assert.deepEqual([approve.args[0].toLowerCase(), approve.args[1]], [router.toLowerCase(), paid]);
        const minimum = swap.functionName === 'exactInputSingle' ? swap.args[0].amountOutMinimum : swap.args[1];
        assert.ok(Math.abs(Number(formatUnits(minimum, 18)) - least) < 0.011, `the minimum sent is the one shown: ${minimum} / ${least}`);
        assert.ok(got >= minimum);
        assert.equal(await chain.read(payToken, 'allowance', [holder, router]), 0n, 'no approval is left');
        assert.ok(Math.abs(number(await figure(done, 'You received')) - Number(formatUnits(got, 18))) < 0.011);
        assert.equal(await amount.inputValue(), '', 'the field is empty again');
        await dialog.getByRole('button', { name: 'Close', exact: true }).last().click();
        await dialog.waitFor({ state: 'detached' });
        return got;
      };

      await step('it waits closed, under the run, and its code loads only when opened', async () => {
        await openCard();
        assert.equal(await form.count(), 0);
        const loaded = () => page.evaluate(() => performance.getEntriesByType('resource').some((r) => /OutcomeTradeForm/.test(r.name)));
        assert.equal(await loaded(), false);
        assert.ok(await page.evaluate(() => {
          const top = (s) => document.querySelector(s).getBoundingClientRect().top;
          return top('.dp-one') > top('.dp-trade-host') && top('.dp-one') < top('.dp-trade-seer');
        }), 'between the run and the Seer link');
        await box.locator('.dp-one-toggle').click();
        await amount.waitFor();
        assert.equal(await loaded(), true);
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
        await pick('No');
        await trade('Buy', NO, '1', V3_ROUTER);
      });

      await step('only a v4 pool: both ways work, and paying over 1 sUSDS a share is refused', async () => {
        await chain.mint(other, market, shares(50_000));
        await chain.openV4Pool(other, tokens[YES], SUSDS, await poolPrice(tokens[YES]), shares(20_000));
        await chain.removeV3Pool(tokens[YES], SUSDS);
        await chain.deal(holder, SUSDS, shares(90_000));
        await reload();
        await openBox();
        await trade('Buy', YES, '20', V4_ROUTER);
        await pick('Sell');
        await trade('Sell', YES, '10', V4_ROUTER);
        await pick('Buy');
        // Shares would cost over 1 sUSDS each. Not more than that: emptied, the hook walks thousands of price
        // steps, which a live node does in a moment and the copy fetches one by one, for minutes
        await amount.fill('5000');
        await form.getByText('There is not enough liquidity for this amount.').waitFor();
        assert.ok(await submit.isDisabled());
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
        assert.match(await dialog.getByRole('alert').getByRole('link').getAttribute('href'), new RegExp(ui.sent[0].hash));
        assert.deepEqual(await balances(), before);
      });

      await step('fails: rejected in the wallet', async () => {
        await openBox();
        await review('5');
        ui.steps.before = () => { throw kit.rpcError(4001, 'User rejected the request.'); };
        await confirm.click();
        await failed('You cancelled the request in your wallet.', '8-rejected');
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
        await dialog.locator('.dp-net-note').waitFor();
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
      });

      await step('without a trade wallet: it points at the steps above', async () => {
        await chain.rpcCall('anvil_setCode', [holder, '0x']);
        await freshVisit();
        await openBox();
        await amount.fill('5');
        await form.locator('dl').waitFor();
        await form.getByText('Create your trade wallet first.').waitFor();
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

      /** A contest run on the page's first outcome, aiming at `price` */
      const contestRun = async (name, price) => {
        await page.getByRole('button', { name: 'Upload predictions' }).filter({ visible: true }).first().click();
        await page.locator('input[type=file]').setInputFiles({
          name: 'predictions.csv', mimeType: 'text/csv', buffer: Buffer.from(`project,probability\n"${name}",${price}\n`),
        });
        const upload = page.getByRole('dialog', { name: 'Upload predictions' });
        await upload.getByRole('button', { name: /^(Done|Close)$/ }).first().click();
        await upload.waitFor({ state: 'detached' });
        await page.getByRole('button', { name: 'Start trading' }).click();
        const run = page.getByRole('dialog', { name: 'Start trading' });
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
        if (phone) await page.locator('#dp-sheet').getByRole('button', { name: /close/i }).first().tap();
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
    } finally {
      await browser?.close();
      chain.stop();
    }
  });
}
