// The Run page's two ways to take part, "Use your AI agent" and "Upload a file", on the built site with the live
// prices. Read-only and headless: no wallet, nothing is signed or sent. (The hand-over of a file to a run with a
// wallet is in trading-usability.test.mjs.)
//
//   npm run build && node --test e2e/run-page.test.mjs
//
// SHOTS=<folder> keeps screenshots, DIST=<folder> is another build, VIEW=desktop|phone one width.
// Zcash Grants Round 2 must be open: with Round 3 it is what the agent can join, and the one that closes first.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { kit, chromium } from './dev-kit.mjs';
import { keepContestsOpen } from './keep-contests-open.mjs';

const { SHOTS, VIEW, DIST = 'dist' } = process.env;
const SITE = 'https://deep.seer.pm';
const VIEWS = [
  { name: 'desktop', viewport: { width: 1440, height: 900 } },
  { name: 'phone', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 },
].filter((view) => !VIEW || view.name === VIEW);
const INSTALL = 'npx skills add seer-pm/ai-prediction-markets --skill deep-contests --yes';
/** While Zcash Grants Round 2 was still open: the Run page also goes by the closing time */
const BEFORE_CLOSE = new Date('2026-12-29T00:00:00Z');

let browser;
before(async () => { browser = await chromium.launch({ headless: true }); });
after(async () => { await browser?.close(); });

for (const { name: viewName, ...options } of VIEWS) {
  const open = async (path, { colorScheme = 'light', setUp, prices = true } = {}) => {
    const context = await browser.newContext({ ...options, colorScheme, reducedMotion: 'reduce' });
    context.setDefaultTimeout(20_000);
    await kit.serveDir(context, DIST, { origin: SITE });
    await keepContestsOpen(context, DIST, SITE);
    // The live site's own functions answer, or none do
    await context.route(`${SITE}/.netlify/**`, (route) => (prices ? route.continue() : route.abort()));
    const page = await context.newPage();
    const errors = kit.watchPageErrors(page);
    await page.clock.setFixedTime(BEFORE_CLOSE);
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
  const phone = viewName === 'phone';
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
          if (way === 'agent') {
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

  check('the agent opens first for both contests, and an old /run still works', async () => {
    for (const [path, contest, way] of [['/run?id=zcash-q4', 'zcash-q4', 'agent'], ['/run?id=round3', 'round3', 'agent'], ['/run', 'zcash-q4', 'agent']]) {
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
      assert.deepEqual([await bare.page.locator('#rn-contest').inputValue(), await selected(bare)], ['round3', 'agent']);
      await bare.page.getByText('Closes when the first result comes in.').waitFor();
      await bare.shot('run-after-close');
    } finally { await bare.context.close(); }
  });

  // The pretend wallet, through the site's own window; the page is read again so the phone's menu is shut
  const connect = async (page) => {
    if (phone) await page.getByRole('button', { name: 'Menu' }).click();
    await page.locator('button:visible', { hasText: /^Connect wallet$/ }).first().click();
    await page.locator('w3m-modal').getByText('Pretend Wallet').first().click({ timeout: 25_000 });
    await page.waitForFunction(() => localStorage.getItem('@appkit/connection_status') === 'connected');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => [...document.querySelectorAll('.sa-actions .sa-seer')].some((el) => el.textContent === 'Profile'));
  };
  // White text on a colour, at the bar's two gradient ends and, on hover, at the darker one
  const contrast = (page) => page.evaluate(() => {
    const button = [...document.querySelectorAll('.dp-tw')].find((el) => el.getClientRects().length);
    const stops = getComputedStyle(button).backgroundImage.match(/rgba?\([^)]+\)/g).map((c) => c.match(/[\d.]+/g).slice(0, 3).map(Number));
    const light = (rgb) => rgb.map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
      .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
    const mixes = stops.slice(1).flatMap((to, i) => Array.from({ length: 21 }, (_, n) => stops[i].map((v, k) => v + ((to[k] - v) * n) / 20)));
    return { text: getComputedStyle(button).color, lowest: Math.min(...mixes.map((rgb) => 1.05 / (light(rgb) + 0.05))) };
  });
  const bar = (page) => page.evaluate(() => {
    const seen = (el) => el.getClientRects().length > 0;
    const items = [...document.querySelectorAll('.sa-row > .sa-lock, .sa-nav a, .sa-actions a, .sa-actions button')].filter(seen);
    const boxes = items.map((el) => ({ name: el.textContent.trim() || el.ariaLabel, ...el.getBoundingClientRect().toJSON() })).sort((a, b) => a.left - b.left);
    return {
      touching: boxes.slice(1).flatMap((box, i) => (box.left < boxes[i].right + 2 ? [`${boxes[i].name} | ${box.name}`] : [])),
      outside: boxes.filter((box) => box.left < 0 || box.right > innerWidth || box.top < 0 || box.bottom > 64).map((box) => box.name),
      cut: items.filter((el) => el.scrollWidth > el.clientWidth + 1).map((el) => el.textContent),
      twoLines: items.filter((el) => el.matches('.dp-tw, .ef-pill-btn') && el.getBoundingClientRect().height > 46).map((el) => el.textContent),
      buttons: boxes.filter((box) => box.name === 'Use your agent').length,
      height: document.querySelector('.sa-top').getBoundingClientRect().height,
    };
  });
  for (const colorScheme of ['light', 'dark']) {
    for (const connected of [false, true]) {
      check(`the header fits with its coloured button, ${connected ? 'wallet connected' : 'no wallet'}, ${colorScheme}`, async () => {
        const ui = await open('/run?id=zcash-q4', { colorScheme, setUp: async (_, context) => {
          if (!connected) return;
          const wallet = await kit.installPretendWallet(context, { chainId: 10 });
          await kit.answerRpcRequests(context, wallet.chain, { passthrough: true });
        } });
        const { page } = ui;
        try {
          if (connected) await connect(page);
          for (const width of phone ? [320, 360, 390, 430, 768] : [1024, 1100, 1280, 1440]) {
            await page.setViewportSize({ width, height: 844 });
            await page.waitForTimeout(150);
            assert.deepEqual([width, await bar(page)], [width, { touching: [], outside: [], cut: [], twoLines: [], buttons: width < 360 ? 0 : 1, height: 64 }]);
            assert.equal(await kit.sidewaysOverflow(page), 0);
            if (width >= 360) {
              const { text, lowest } = await contrast(page);
              assert.equal(text, 'rgb(255, 255, 255)');
              assert.ok(lowest >= 4.5, `${lowest}`);
            }
            if (SHOTS) await page.screenshot({ path: join(SHOTS, `header-${width}-${connected ? 'wallet' : 'none'}-${colorScheme}.png`), clip: { x: 0, y: 0, width, height: 260 } });
          }
          ui.errors.check();
        } finally { await ui.context.close(); }
      });
    }
  }

  check('the coloured button opens the agent side, from a contest, the file side and the menu', async () => {
    const ui = await open('/run?id=round3&with=csv');
    const { page } = ui;
    const button = page.locator('.sa-actions .dp-tw');
    try {
      assert.equal(await button.getAttribute('aria-current'), 'page');
      await button.click();
      await page.getByRole('button', { name: 'Copy message' }).waitFor();
      assert.deepEqual([await selected(ui), ui.search()], ['agent', '?with=agent']);
      await page.goto(`${SITE}/contests/zcash-q4`, { waitUntil: 'domcontentloaded' });
      await page.locator('#dp-tree .dp-br').first().waitFor({ timeout: 60_000 });
      assert.equal(await button.getAttribute('aria-current'), null);
      if (phone) {
        // One of the two: in the bar where it fits, else the menu's first item
        const inMenu = page.getByRole('dialog').getByRole('link', { name: 'Use your agent' });
        await page.getByRole('button', { name: 'Menu' }).tap();
        await page.getByRole('dialog').waitFor();
        assert.deepEqual([await button.isVisible(), await inMenu.count()], [true, 0]);
        await page.setViewportSize({ width: 320, height: 640 });
        assert.deepEqual([await button.isVisible(), await inMenu.count()], [false, 1]);
        const first = page.getByRole('dialog').getByRole('link').first();
        assert.equal((await first.innerText()).trim(), 'Use your agent');
        await first.tap();
        await page.getByRole('dialog').waitFor({ state: 'detached' });
      } else await button.click();
      await page.getByRole('button', { name: 'Copy message' }).waitFor();
      assert.deepEqual([await selected(ui), ui.search()], ['agent', '?id=zcash-q4&with=agent']);
      assert.equal(await page.title(), 'Trade with your AI agent · Deep by Seer');
      await page.goBack();
      await page.locator('#dp-tree .dp-br').first().waitFor();
      ui.errors.check();
    } finally { await ui.context.close(); }
  });

  check('a press that spans a redraw of the header still opens the page', async () => {
    let wallet;
    const ui = await open('/run?id=zcash-q4', { setUp: async (_, context) => {
      wallet = await kit.installPretendWallet(context, { chainId: 10 });
      await kit.answerRpcRequests(context, wallet.chain, { passthrough: true });
    } });
    const { page } = ui;
    try {
      await connect(page);
      for (const [name, account, address] of phone
        ? [['Use your agent', 1, '/run?id=round3&with=agent']]
        : [['Use your agent', 1, '/run?id=round3&with=agent'], ['Leaderboard', 0, '/leaderboard']]) {
        await page.goto(`${SITE}/contests/round3`, { waitUntil: 'domcontentloaded' });
        await page.locator('#dp-tree .dp-br').first().waitFor({ timeout: 60_000 });
        await page.waitForTimeout(1500);
        const link = page.locator('.sa-top a:visible', { hasText: name });
        const box = await link.boundingBox();
        const drawn = await page.evaluate(() => {
          window.redraws = 0;
          new MutationObserver(() => { window.redraws += 1; }).observe(document.querySelector('.sa-top'), { subtree: true, childList: true, characterData: true });
          return document.querySelector('.sa-actions').textContent;
        });
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.mouse.down();
        await wallet.switchAccount(kit.PRETEND_ADDRESSES[account]);
        await page.waitForFunction((before) => window.redraws > 0 && document.querySelector('.sa-actions').textContent !== before, drawn);
        await page.mouse.up();
        await page.waitForFunction((path) => location.pathname + location.search === path, address, { timeout: 5_000 });
      }
    } finally { await ui.context.close(); }
  });

  if (phone) {
    check("the menu's wallet button has a visible shape in both themes", async () => {
      for (const colorScheme of ['light', 'dark']) {
        const ui = await open('/run', { colorScheme });
        try {
          await ui.page.getByRole('button', { name: 'Menu' }).tap();
          const button = ui.page.getByRole('dialog').getByRole('button', { name: 'Connect wallet' });
          const { fill, edge } = await button.evaluate((el) => ({ fill: getComputedStyle(el).backgroundColor, edge: getComputedStyle(el).boxShadow }));
          assert.ok(colorScheme === 'light' ? fill === 'rgb(233, 233, 238)' : /inset/.test(edge), `${colorScheme}: ${fill} ${edge}`);
          if (SHOTS) for (const width of [320, 360]) {
            await ui.page.setViewportSize({ width, height: 640 });
            await ui.page.waitForTimeout(300);
            await ui.page.screenshot({ path: join(SHOTS, `menu-${width}-${colorScheme}.png`) });
          }
        } finally { await ui.context.close(); }
      }
    });
  }

  check('buttons elsewhere say what they open', async () => {
    const ui = await open('/run');
    const { page } = ui;
    try {
      for (const [path, selector, text, href] of [
        ['/', '#dp-run-more', 'Upload a file →', '/run?id=round3&with=csv'],
        ['/contests/octant', '#dp-run', 'Redeem your positions →', '/run?id=octant'],
      ]) {
        await page.goto(SITE + path, { waitUntil: 'domcontentloaded' });
        const link = page.locator(`${selector}[href*="id="]`);
        await link.waitFor({ timeout: 60_000 });
        assert.deepEqual([path, (await link.innerText()).trim(), await link.getAttribute('href')], [path, text, href]);
      }
      // An open contest has one button there, for a file; the agent's is the header's
      for (const id of ['zcash-q4', 'round3']) {
        await page.goto(`${SITE}/contests/${id}`, { waitUntil: 'domcontentloaded' });
        await page.locator('.dp-csv-host button').waitFor({ timeout: 60_000 });
        assert.deepEqual([id, await page.locator('.dp-ctas').locator('a:visible, button:visible').allInnerTexts()], [id, ['Trade with CSV']]);
      }
      await page.goto(`${SITE}/run?id=octant`, { waitUntil: 'domcontentloaded' });
      await page.locator('.rn-endview').waitFor({ timeout: 60_000 });
      assert.equal(await page.locator('.rn-ways').count(), 0);
    } finally { await ui.context.close(); }
  });
}
