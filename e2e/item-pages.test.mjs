// The items' own pages (src/items, src/infofi/ItemPage.tsx) in a real browser, on a computer and a phone, from
// the build on disk with the live site's data. Read-only and headless: no wallet, nothing is sent.
//
//   npm run build && node --test e2e/item-pages.test.mjs
//   SITE=<deploy preview URL> node --test e2e/item-pages.test.mjs
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { kit, chromium } from './dev-kit.mjs';

const SITE = (process.env.SITE ?? 'https://deep.seer.pm').replace(/\/$/, '');
const ITEMS = readdirSync('content', { recursive: true }).map((f) => f.replaceAll('\\', '/')).filter((f) => f.endsWith('.json'))
  .map((f) => ({ path: `/contests/${f.slice(0, -5)}`, ...JSON.parse(readFileSync(`content/${f}`, 'utf8')) }));
// One of each contest is enough here; the unit tests check every file
const SHOWN = ITEMS.filter((item, i) => ITEMS.findIndex((other) => other.path.split('/')[2] === item.path.split('/')[2]) === i);
const SIZES = { computer: { width: 1440, height: 900 }, phone: { width: 390, height: 844 } };

let browser;
before(async () => { browser = await chromium.launch({ headless: true }); });
after(async () => { await browser?.close(); });

async function open(size, path, prepare) {
  const context = await browser.newContext({ viewport: SIZES[size], hasTouch: size === 'phone', permissions: ['clipboard-read', 'clipboard-write'] });
  await kit.blockNetlifyToolbar(context);
  if (!process.env.SITE) await kit.serveDir(context, 'dist', { origin: SITE });
  await prepare?.(context);
  const page = await context.newPage();
  page.setDefaultTimeout(30_000);
  const errors = kit.watchPageErrors(page);
  await page.goto(SITE + path, { waitUntil: 'domcontentloaded' });
  return { context, page, errors };
}
const tooWide = (page) => page.evaluate(() => {
  const width = document.documentElement.clientWidth;
  return [...document.querySelectorAll('main *')].filter((el) => !el.closest('svg') && el.getBoundingClientRect().right > width + 1).map((el) => el.className);
});
// Words are never in the figures' font
const wordsInMono = (page) => page.evaluate(() => [...document.querySelectorAll('.ip-page *')]
  .filter((el) => !el.children.length && /[a-z]{2}/i.test(el.textContent) && /mono/i.test(getComputedStyle(el).fontFamily.split(',')[0]))
  .map((el) => el.textContent));

describe('item pages', { concurrency: 4 }, () => {
  for (const size of Object.keys(SIZES)) {
    for (const item of SHOWN) {
      test(`${size}: ${item.item} opens from its address with its text and a live price`, async () => {
        const { context, page, errors } = await open(size, item.path);
        try {
          await page.getByRole('heading', { level: 1, name: item.item, exact: true }).waitFor();
          await page.waitForFunction(() => /\d%|Approved|Not approved|Invalid/.test(document.querySelector('.ip-price')?.textContent ?? ''));
          const text = await page.locator('main.ip-page').innerText();
          for (const claim of [...item.for, ...item.against]) assert.ok(text.includes(claim.text), claim.text);
          assert.deepEqual(await tooWide(page), [], 'nothing is wider than the screen');
          assert.deepEqual(await wordsInMono(page), []);
          assert.ok((await page.title()).startsWith(`${item.item} · `));
          errors.check();
        } finally { await context.close(); }
      });
    }

    test(`${size}: the ranking leads to the page, and back`, async () => {
      const { context, page, errors } = await open(size, '/contests/zcash-q4');
      try {
        await page.locator('#dp-tree [data-more]').click();
        assert.match(await page.locator('#dp-tree .dp-br', { hasText: 'LeoDex' }).innerText(), /\$40,000/);
        assert.equal(await page.locator('#dp-tree a.dp-page').count(), ITEMS.filter((i) => i.path.startsWith('/contests/zcash-q4/')).length);
        await page.getByRole('link', { name: 'Read about LeoDex' }).click();
        await page.getByRole('heading', { level: 1, name: 'LeoDex' }).waitFor();
        assert.equal(new URL(page.url()).pathname, '/contests/zcash-q4/leodex');
        await page.waitForFunction(() => window.scrollY === 0);
        await page.getByRole('link', { name: '← Zcash · Grants Round 2' }).click();
        await page.waitForURL('**/contests/zcash-q4');
        await page.locator('#dp-tree .dp-br').first().waitFor();
        await page.goBack();
        await page.getByRole('heading', { level: 1, name: 'LeoDex' }).waitFor();
        errors.check();
      } finally { await context.close(); }
    });
  }

  test('share copies the page address, and a correction starts with the page named', async () => {
    const { context, page } = await open('computer', '/contests/zcash-q4/leodex');
    try {
      await page.getByRole('button', { name: 'Share this page' }).click();
      await page.getByRole('button', { name: 'Link copied' }).waitFor();
      assert.equal(await page.evaluate(() => navigator.clipboard.readText()), 'https://deep.seer.pm/contests/zcash-q4/leodex');
      const issue = new URL(await page.getByRole('link', { name: /Suggest a correction/ }).getAttribute('href'));
      assert.equal(issue.searchParams.get('title'), 'Correction: LeoDex');
      assert.match(issue.searchParams.get('body'), /contests\/zcash-q4\/leodex/);
    } finally { await context.close(); }
  });

  test('an item without a page opens its contest', async () => {
    const { context, page } = await open('computer', '/contests/zcash-q4/zebra-block-suppression-and-ipv6-ban-evasion-fix');
    try {
      await page.locator('#dp-tree .dp-br').first().waitFor();
      assert.equal(new URL(page.url()).pathname, '/contests/zcash-q4');
    } finally { await context.close(); }
  });

  test('prices that cannot be read: the text stands, and Try again brings them', async () => {
    let isDown = true;
    const { context, page } = await open('phone', '/contests/round3/supranational-blst', (ctx) =>
      ctx.route((url) => url.pathname.startsWith('/.netlify/') || url.origin !== new URL(SITE).origin, (route) => (isDown ? route.abort() : route.fallback())));
    try {
      await page.getByText('The price could not be read.').waitFor();
      assert.ok(await page.getByRole('heading', { name: 'Mostly its own work' }).isVisible());
      isDown = false;
      await page.getByRole('button', { name: 'Try again' }).click();
      await page.waitForFunction(() => /\d\.\d%/.test(document.querySelector('.ip-price')?.textContent ?? ''));
    } finally { await context.close(); }
  });
});
