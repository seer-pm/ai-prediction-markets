// Every page reads on any network (PR #42): with a wallet connected on Ethereum or Base, no page opens
// the wallet window or asks the wallet to switch to Optimism just for being visited.
// Read-only, headless: a pretend wallet that refuses every signature and transaction; nothing is
// signed or sent, and chain reads go to the real RPC.
//
//   npm run test:browser                               (against https://deep.seer.pm)
//   SITE=<deploy preview URL> npm run test:browser
//
// Ported from the PR #42 check script to the shared test kit (dev-kit); see e2e/dev-kit.mjs.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { kit, chromium } from './dev-kit.mjs';

const SITE = process.env.SITE ?? 'https://deep.seer.pm';
const PAGES = ['/', '/contests', '/ended', '/run', '/leaderboard', '/guide/beginner', '/guide/advanced', '/round3-withdraw',
  '/recover-positions', '/contests/round3', '/contests/zcash-q4', '/contests/zcash-nu7', '/contests/zcash',
  '/contests/octant', '/contests/round2-l2', '/contests/round2-l1', '/contests/round2', '/contests/round1'];
// What a wallet is asked without the user seeing anything.
const SILENT = /^(eth_chainId|eth_accounts|eth_requestAccounts|wallet_(get|request)Permissions|wallet_getCapabilities|eth_blockNumber|eth_call|eth_getBalance|eth_getCode)$/;

let browser;
before(async () => { browser = await chromium.launch({ headless: true }); });
after(async () => { await browser?.close(); });

for (const [chainId, lowercase] of [[1, false], [8453, true]]) {
  test(`wallet on chain ${chainId} (${lowercase ? 'lowercase' : 'checksum'} address): no page asks it to switch`, async () => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await kit.blockNetlifyToolbar(context);
    const wallet = await kit.installPretendWallet(context, { chainId, lowercase, refuseSigning: true });
    const page = await context.newPage();
    const errors = kit.watchPageErrors(page);
    page.setDefaultTimeout(20_000);
    const go = async (path) => {
      await page.goto(SITE + path, { waitUntil: 'domcontentloaded' });
      await page.locator('header button').first().waitFor({ timeout: 60_000 });
      await page.waitForTimeout(2500);
    };
    try {
      await go('/');
      await page.locator('button:visible', { hasText: /^\s*Connect wallet\s*$/ }).first().click();
      await page.locator('w3m-modal').getByText('Pretend Wallet').first().click({ timeout: 25_000 });
      await page.waitForFunction(() => window.ethereum.request({ method: 'eth_accounts' }).then((a) => a.length > 0), null, { timeout: 15_000 });
      await page.waitForTimeout(2500);
      const asked = [];
      for (const path of PAGES) {
        const from = wallet.requests().length;
        await go(path);
        const covered = await page.evaluate(() => !!document.querySelector('w3m-modal.open'));
        const loud = wallet.requests().slice(from).map((r) => r.method).filter((m) => !SILENT.test(m));
        if (covered || loud.length) asked.push(`${path}: ${covered ? 'wallet window open ' : ''}${loud.join(', ')}`);
      }
      assert.deepEqual(asked, [], 'pages that bothered the wallet');
      assert.equal(wallet.state.chainId, chainId, 'the wallet stayed on its network');
      errors.check();
    } finally { await context.close(); }
  });
}
