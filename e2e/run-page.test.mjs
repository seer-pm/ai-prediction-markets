// The Run page's two ways to take part, "Use your AI agent" and "Upload a file", on the built site with the live
// prices. Read-only and headless: no wallet, nothing is signed or sent. (The hand-over of a file to a run with a
// wallet is in trading-usability.test.mjs.)
//
//   npm run build && node --test e2e/run-page.test.mjs
//
// SHOTS=<folder> keeps screenshots, DIST=<folder> is another build, VIEW=desktop|phone one width.
// Zcash Grants Round 2 must be open: it is the contest the agent can join.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { kit, chromium } from './dev-kit.mjs';

const { SHOTS, VIEW, DIST = 'dist' } = process.env;
const SITE = 'https://deep.seer.pm';
const VIEWS = [
  { name: 'desktop', viewport: { width: 1440, height: 900 } },
  { name: 'phone', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 },
].filter((view) => !VIEW || view.name === VIEW);
const INSTALL = 'npx skills add seer-pm/ai-prediction-markets --skill deep-contests --yes';

let browser;
before(async () => { browser = await chromium.launch({ headless: true }); });
after(async () => { await browser?.close(); });

for (const { name: viewName, ...options } of VIEWS) {
  const open = async (path, { colorScheme = 'light', setUp, prices = true } = {}) => {
    const context = await browser.newContext({ ...options, colorScheme, reducedMotion: 'reduce' });
    context.setDefaultTimeout(20_000);
    await kit.serveDir(context, DIST, { origin: SITE });
    // The live site's own functions answer, or none do
    await context.route(`${SITE}/.netlify/**`, (route) => (prices ? route.continue() : route.abort()));
    const page = await context.newPage();
    const errors = kit.watchPageErrors(page);
    await setUp?.(page, context);
    await page.goto(SITE + path, { waitUntil: 'domcontentloaded' });
    const drawn = () => page.locator('#rn-contest option').first().waitFor({ state: 'attached', timeout: 60_000 });
    if (prices) await drawn();
    return {
      page, context, errors,
      tab: (name) => page.getByRole('tab', { name }),
      search: () => new URL(page.url()).search,
      shot: async (name) => { if (!SHOTS) return; await page.evaluate(() => scrollTo(0, 0)); await page.waitForTimeout(200); await page.screenshot({ path: join(SHOTS, `${name}-${viewName}-${colorScheme}.png`), fullPage: true }); },
    };
  };
  const check = (name, body) => test(`${viewName}: ${name}`, { timeout: 120_000 }, body);
  const selected = async (ui) => (await ui.tab('Use your AI agent').getAttribute('aria-selected')) === 'true' ? 'agent' : 'csv';

  for (const colorScheme of ['light', 'dark']) {
    for (const [id, way] of [['zcash-q4', 'agent'], ['zcash-q4', 'csv'], ['round3', 'agent'], ['round3', 'csv']]) {
      check(`${id} with ${way}, ${colorScheme}: all of it fits and nothing is cut`, async () => {
        const ui = await open(`/run?id=${id}&with=${way}`, { colorScheme });
        try {
          assert.equal(await selected(ui), way);
          assert.equal(await ui.page.locator('#rn-with-agent').isVisible(), way === 'agent');
          assert.equal(await ui.page.locator('#rn-with-csv').isVisible(), way === 'csv');
          await ui.page.waitForTimeout(1000);
          await ui.shot(`${id}-${way}`);
          if (id === 'zcash-q4' && way === 'agent') {
            await ui.page.getByRole('button', { name: 'See the whole message' }).click();
            await ui.shot(`${id}-${way}-open`);
          }
          const wide = await kit.sidewaysOverflow(ui.page);
          assert.equal(wide, 0, (await kit.widestOffenders(ui.page)).join('; '));
          const cut = await ui.page.locator('.rn-ways *, .rn-ag *').evaluateAll((all) => all
            .filter((el) => {
              // By the text itself: scrollWidth also counts the kit's wider tap area around a button
              const range = document.createRange();
              range.selectNodeContents(el);
              return el.offsetParent && range.getBoundingClientRect().right > el.getBoundingClientRect().right + 1;
            })
            .map((el) => `${el.className || el.tagName}: ${el.textContent.slice(0, 40)}`));
          assert.deepEqual(cut, []);
          ui.errors.check();
        } finally { await ui.context.close(); }
      });
    }
  }

  check('the agent opens first for Zcash, the upload for Round 3, and an old /run still works', async () => {
    for (const [path, contest, way] of [['/run?id=zcash-q4', 'zcash-q4', 'agent'], ['/run?id=round3', 'round3', 'csv'], ['/run', 'zcash-q4', 'agent']]) {
      const ui = await open(path);
      try {
        assert.deepEqual([path, await ui.page.locator('#rn-contest').inputValue(), await selected(ui)], [path, contest, way]);
      } finally { await ui.context.close(); }
    }
  });

  check('a chosen file survives the other way, and the keys and the address follow', async () => {
    const ui = await open('/run?id=zcash-q4');
    const { page } = ui;
    try {
      await ui.tab('Use your AI agent').focus();
      await page.keyboard.press('ArrowRight');
      assert.deepEqual([await selected(ui), ui.search()], ['csv', '?id=zcash-q4&with=csv']);
      const text = await page.locator('#rn-example').innerText();
      await page.locator('#rn-file').setInputFiles({ name: 'mine.csv', mimeType: 'text/csv', buffer: Buffer.from(text) });
      await page.locator('#rn-result', { hasText: 'mine.csv' }).waitFor();
      await page.locator('#rn-to-3').click();
      await ui.tab('Use your AI agent').click();
      assert.equal(await page.locator('#rn-with-csv').isVisible(), false);
      await page.waitForTimeout(9000); // the live prices land and draw the page again
      await ui.tab('Upload a file').click();
      await page.locator('#rn-result', { hasText: 'mine.csv' }).waitFor({ timeout: 3000 });
      await page.locator('#rn-go:not([disabled])').click();
      await page.waitForURL(/\/contests\/zcash-q4/);
      await page.goBack();
      assert.equal(await page.locator('#rn-result', { hasText: 'mine.csv' }).isVisible(), true);
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.locator('#rn-with-csv').waitFor();
      assert.equal(await selected(ui), 'csv');
      ui.errors.check();
    } finally { await ui.context.close(); }
  });

  check('the copy button copies the whole message, closed or open', async () => {
    const ui = await open('/run?id=zcash-q4', { setUp: (page, context) => context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: SITE }) });
    try {
      await ui.page.getByRole('button', { name: 'Copy message' }).click();
      await ui.page.getByRole('button', { name: 'Copied' }).waitFor();
      // Copied while only the first sentence shows; the keyboard opens the rest in place
      const more = ui.page.locator('.rn-copy-more');
      assert.equal(await more.getAttribute('aria-expanded'), 'false');
      const first = await ui.page.locator('.rn-copy-text').textContent();
      await more.focus();
      await ui.page.keyboard.press('Enter');
      assert.equal(await more.getAttribute('aria-expanded'), 'true');
      const copied = (await ui.page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, '\n');
      assert.equal(copied, await ui.page.locator('.rn-copy-text').textContent());
      assert.ok(copied.includes(INSTALL), copied);
      assert.ok(copied.startsWith(`${first}\n\n`) && !first.includes('npx'), first);
    } finally { await ui.context.close(); }
  });

  check('a refused clipboard leaves the text selected, and says so', async () => {
    const ui = await open('/run?id=zcash-q4', {
      setUp: async (page) => { await kit.refuseClipboard(page); await page.addInitScript(() => { document.execCommand = () => false; }); },
    });
    try {
      await ui.page.getByRole('button', { name: 'Copy message' }).click();
      await ui.page.getByText('did not allow the copy').waitFor();
      assert.ok((await ui.page.locator('.rn-copy-text').textContent()).includes(INSTALL), 'all of it is open');
      assert.equal(await ui.page.evaluate(() => getSelection().toString().replace(/\r\n/g, '\n').trim()), await ui.page.locator('.rn-copy-text').textContent());
      await ui.shot('copy-refused');
    } finally { await ui.context.close(); }
  });

  check('without any prices the agent way is still there', async () => {
    const ui = await open('/run?id=zcash-q4', { prices: false });
    try {
      await ui.page.getByRole('button', { name: 'Copy message' }).waitFor();
      assert.equal(await selected(ui), 'agent');
    } finally { await ui.context.close(); }
  });

  check('once the contest has closed, nobody is told how to join it', async () => {
    const later = (page) => page.clock.setFixedTime(new Date('2026-12-29T20:00:00Z'));
    const closed = await open('/run?id=zcash-q4&with=agent', { setUp: later });
    try {
      await closed.page.getByText(/Zcash · Grants Round 2 closed on 29 Dec 2026, 20:00 UTC/).waitFor();
      assert.equal(await closed.page.locator('.rn-copy').count(), 0);
      assert.match(await closed.tab('Use your AI agent').innerText(), /This contest is closed/);
      await closed.shot('zcash-q4-closed');
      closed.errors.check();
    } finally { await closed.context.close(); }
    const bare = await open('/run', { setUp: later });
    try {
      assert.deepEqual([await bare.page.locator('#rn-contest').inputValue(), await selected(bare)], ['round3', 'csv']);
      await bare.tab('Use your AI agent').click();
      await bare.page.getByText(/only in yes\/no contests\. You can still upload/).waitFor();
      assert.equal(await bare.page.getByRole('button', { name: /Use your AI agent in/ }).count(), 0);
      await bare.shot('run-after-close');
    } finally { await bare.context.close(); }
  });

  check('buttons elsewhere say what they open', async () => {
    const ui = await open('/run');
    const { page } = ui;
    try {
      for (const [path, selector, text, href] of [
        ['/', '#dp-ix-run', 'Run your agent →', '/run?id=zcash-q4'],
        ['/', '#dp-run-more', 'Upload a file →', '/run?id=round3&with=csv'],
        ['/contests/zcash-q4', '#dp-run', 'Run your agent →', '/run?id=zcash-q4'],
        ['/contests/round3', '#dp-run', 'Upload a file →', '/run?id=round3'],
        ['/contests/octant', '#dp-run', 'Redeem your positions →', '/run?id=octant'],
      ]) {
        await page.goto(SITE + path, { waitUntil: 'domcontentloaded' });
        const link = page.locator(`${selector}[href*="id="]`);
        await link.waitFor({ timeout: 60_000 });
        assert.deepEqual([path, (await link.innerText()).trim(), await link.getAttribute('href')], [path, text, href]);
      }
      await page.goto(`${SITE}/run?id=octant`, { waitUntil: 'domcontentloaded' });
      await page.locator('.rn-endview').waitFor({ timeout: 60_000 });
      assert.equal(await page.locator('.rn-ways').count(), 0);
    } finally { await ui.context.close(); }
  });
}
