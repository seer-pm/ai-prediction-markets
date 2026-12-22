// Round 3 with far more money than one repository's pools can take, after somebody sold the other side down
// already: the run buys what the pools can give, instead of finding nothing to trade. The built site against a
// private copy of Optimism, with pretend money.
//
//   npm run build && ANVIL=<path to anvil> node --test e2e/far-too-much.test.mjs
//
// Skipped without ANVIL (foundry). SHOTS, DIST, VIEW: as in trading-usability.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { openSite, shares, SITE, startChain, SUSDS, V3_FACTORY, V3_ROUTER } from './chain-copy.mjs';

const { ANVIL, SHOTS, VIEW = 'desktop', DIST = 'dist' } = process.env;
const view = {
  desktop: { name: 'desktop', options: { reducedMotion: 'reduce', viewport: { width: 1440, height: 900 } } },
  phone: { name: 'phone', options: { reducedMotion: 'reduce', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 } },
}[VIEW];
const REPO = 'LFDT-web3j/web3j';
const AMOUNT = 20_000;
const SOLD = 60_000;
const source = readFileSync(new URL('../src/utils/originalityR3V3Markets.ts', import.meta.url), 'utf8');
const [, MARKET, bundle, slot] = new RegExp(`repo: "[^"]*${REPO}", address: "(0x\\w{40})", bundle: (\\d), slot: (\\d+)`).exec(source);
/** The repository's own token, which its Up and Down are traded for */
const OWN = [...source.matchAll(/marketId: "0x\w+",\s*collateralToken: "0x\w+",\s*wrappedTokens: \[([^\]]+)\]/g)][bundle][1].match(/0x\w{40}/g)[slot];

test(`Round 3, ${AMOUNT} sUSDS on one repository (${VIEW})`, { skip: !ANVIL && 'set ANVIL to the path of anvil (foundry)', timeout: 15 * 60_000 }, async () => {
  const { kit, chromium } = await import('./dev-kit.mjs');
  const [user] = kit.PRETEND_ADDRESSES;
  const chain = await startChain(ANVIL);
  let browser;
  try {
    const holder = chain.tradeWalletOf(user);
    await chain.gasFor(user);
    await chain.createTradeWallet(user);
    await chain.deal(holder, SUSDS, shares(AMOUNT + 100));
    // Down costs less than the number makes it worth already, so there is nothing to win by selling more of it
    const [, , other] = kit.PRETEND_ADDRESSES;
    const [down, up] = await Promise.all([0n, 1n].map(async (i) => (await chain.read(MARKET, 'wrappedOutcome', [i]))[0]));
    await chain.gasFor(other);
    await chain.deal(other, down, shares(SOLD));
    await chain.send(other, down, 'approve', [V3_ROUTER, shares(SOLD)]);
    const downFirst = down.toLowerCase() < OWN.toLowerCase();
    const sqrtPriceLimitX96 = BigInt(Math.floor(Math.sqrt(downFirst ? 0.1 : 10) * 2 ** 48)) * 2n ** 48n;
    await chain.send(other, V3_ROUTER, 'exactInputSingle', [{ tokenIn: down, tokenOut: OWN, fee: 100, recipient: other, amountIn: shares(SOLD), amountOutMinimum: 0n, sqrtPriceLimitX96 }]);
    browser = await chromium.launch({ headless: true });
    const ui = await openSite(browser, kit, chain, { view, user, dist: DIST, shots: SHOTS, nameOf: ({ data }) => (!data || data === '0x' ? 'top-up' : 'permission') });
    // The page gets its prices from the live site, which knows nothing of that sale: the pool as it is on the copy
    const pool = await chain.read(V3_FACTORY, 'getPool', [down, OWN, 100]);
    const [sqrtPrice, tick] = await chain.read(pool, 'slot0');
    await ui.context.route(/get-originality-r3-v3-markets-data/, async (route) => {
      const response = await route.fetch();
      const data = await response.json();
      const row = Object.values(data.marketsData).find(({ id }) => id.toLowerCase() === MARKET.toLowerCase());
      row.downPrice = 0.1;
      Object.assign(row.downPool, { sqrtPrice: String(sqrtPrice), tick: String(tick) });
      await route.fulfill({ response, json: data });
    });
    await ui.context.addInitScript(() => localStorage.setItem('leaderboard-submit', 'false'));
    const { page } = ui;
    try {
      await page.goto(`${SITE}/contests/zcash-q4`, { waitUntil: 'domcontentloaded' });
      await ui.connect();
      await page.goto(`${SITE}/run?id=round3&with=csv`, { waitUntil: 'domcontentloaded' });
      await page.locator('#rn-example', { hasText: 'github.com' }).waitFor({ timeout: 60_000 });
      const header = (await page.locator('#rn-example').innerText()).trim().split('\n')[0];
      await page.waitForTimeout(2500); // the pool figures land and draw the page again
      await page.locator('#rn-file').setInputFiles({ name: 'one.csv', mimeType: 'text/csv', buffer: Buffer.from(`${header}\nhttps://github.com/${REPO},0.9\n`) });
      await page.locator('#rn-to-3:not([disabled])').click();
      await page.locator('#rn-go:not([disabled])').click();
      await page.waitForURL(/\/contests\//);
      const dialog = page.getByRole('dialog', { name: 'Start trading' });
      await page.waitForFunction(() => [...document.querySelectorAll('button')].some((b) => b.textContent.includes('Start trading') && !b.disabled), null, { timeout: 90_000 });
      await page.getByRole('button', { name: 'Start trading' }).click();
      await dialog.locator('input').first().fill(String(AMOUNT), { timeout: 90_000 }); // the copy's first reads can be slow
      await page.waitForTimeout(500);
      await dialog.getByRole('button', { name: 'Execute strategy' }).click();
      const end = dialog.getByText(/Strategy executed|The run stopped|None of your predictions produced a trade/).first();
      await end.waitFor({ timeout: 300_000 });
      const said = await dialog.innerText();
      await ui.shot('far-too-much');
      const bought = Number(await chain.read(up, 'balanceOf', [holder])) / 1e18;
      const left = Number(await chain.read(SUSDS, 'balanceOf', [holder])) / 1e18;
      console.log(`    Up bought: ${bought.toFixed(2)}; sUSDS left: ${left.toFixed(2)}`);
      // What happened to the money first, then what the page says about it
      assert.ok(bought > 1000, `Up held after the run: ${bought}. The page: ${said.slice(0, 600)}`);
      assert.match(said, /Strategy executed/);
    } catch (error) {
      await ui.shot('FAILED-far-too-much').catch(() => {});
      throw error;
    }
  } finally {
    await browser?.close();
    chain.stop();
  }
});
