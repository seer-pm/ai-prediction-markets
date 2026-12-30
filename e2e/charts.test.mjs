// The price charts, drawn from made-up trades: every day equally wide, a price held until the next trade,
// a finished contest's lines ending when it did, an old copy asked for again, and a line picked out at once.
// Read-only, headless. Only the chart data is made up; the rest of the page is the site's own.
//
//   SITE=<deploy preview URL> node --test e2e/charts.test.mjs      (default: https://deep.seer.pm)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { kit, chromium } from './dev-kit.mjs';
import { keepSiteContestsOpen } from './keep-contests-open.mjs';

const SITE = process.env.SITE ?? 'https://deep.seer.pm';
const DESKTOP = { viewport: { width: 1440, height: 900 } };
const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 };
const T = Date.UTC(2026, 5, 23, 3, 0, 10) / 1000;
const HOUR = 3600;
const END = T + 144 * HOUR;
// Forty trades within two hours of the second day, then one on the fifth: the days are equally wide all the same
const BUSY = Array.from({ length: 40 }, (_, i) => [T + 30 * HOUR + i * 180, 0.3 + (i % 2) / 100]);
const POINTS = [[T, 0.2], ...BUSY, [T + 100 * HOUR, 0.6]];

let browser;
before(async () => { browser = await chromium.launch({ headless: true }); });
after(async () => { await browser?.close(); });

/** The contest's page with one line; `ages` are the ages of the copies each request is answered with, in turn */
async function open(contest, device, { ages = [0], series = {}, then = series, each = () => ({}) } = {}) {
  const context = await browser.newContext(device);
  await kit.blockNetlifyToolbar(context);
  const asked = [];
  await context.route(/\/get-market-charts/, async (route) => {
    const url = new URL(route.request().url());
    asked.push(url.search);
    const times = asked.filter((search) => search === url.search).length;
    const cors = { 'access-control-allow-origin': '*', 'access-control-expose-headers': 'age' };
    const body = Object.fromEntries(url.searchParams.get('ids').split(',').map((id, i) => [id, {
      series: [{ marketId: id, outcomeName: 'Solidity', outcomeId: '0x0000000000000000000000000000000000000001', points: POINTS, lastPrice: 0.6, drainedAt: END, ...(times > 1 ? then : series), ...each(i) }],
      totalVolumeMarket: '10 Savings USDS', totalVolumeTokens: '20', totalLiquidityMarket: '0 Savings USDS', totalLiquidityTokens: '1',
    }]));
    await route.fulfill({ json: body, headers: { ...cors, age: `${ages[Math.min(times, ages.length) - 1]}` } });
  });
  const listSeen = await keepSiteContestsOpen(context, SITE);
  const page = await context.newPage();
  const errors = kit.watchPageErrors(page);
  await page.goto(`${SITE}/contests/${contest}`, { waitUntil: 'domcontentloaded' });
  await page.locator('.dp-ot-canvas canvas').first().waitFor({ timeout: 45_000 });
  listSeen();
  await page.waitForTimeout(2500);
  await page.locator('.dp-ot-canvas').first().scrollIntoViewIfNeeded();
  return { context, page, asked, errors };
}

/** The tooltip at 21 places across the plot: [share of the width, price in percent, unix seconds] */
async function readAcross(page) {
  const box = await page.locator('.dp-ot-canvas').first().boundingBox();
  const width = await page.evaluate(() => Math.max(...[...document.querySelectorAll('.dp-ot-canvas canvas')].map((c) => c.clientWidth)));
  const out = [];
  for (let k = 0; k <= 20; k++) {
    const x = box.x + 3 + ((width - 6) * k) / 20;
    await page.mouse.move(box.x + box.width / 2, box.y - 40);
    await page.waitForTimeout(60);
    let text = null;
    for (let y = 4; y < box.height - 26 && !text; y += 4) {
      await page.mouse.move(x, box.y + y);
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      text = await page.evaluate(() => document.querySelector('.dp-ot-tip.is-on')?.innerText ?? null);
    }
    const when = /(\d{1,2} [A-Z][a-z]{2,3} \d{4}), (\d\d:\d\d) UTC/.exec(text ?? '');
    if (when) out.push([k / 20, Number(/([\d.]+)%/.exec(text)[1]), Date.parse(`${when[1].replace('Sept', 'Sep')} ${when[2]} UTC`) / 1000]);
  }
  assert.ok(out.length >= 19, `the tooltip was read at ${out.length} of 21 places`);
  return out;
}

for (const [name, device] of [['desktop', DESKTOP], ['phone', PHONE]]) {
  test(`${name}: the days are equally wide, prices hold until the next trade, and the lines end with the contest`, async () => {
    const { context, page, errors } = await open('octant', device);
    try {
      const read = await readAcross(page);
      const [[x0, , t0]] = read;
      const [x1, , t1] = read.at(-1);
      const off = read.map(([x, , t]) => Math.abs((t - t0) / (t1 - t0) - (x - x0) / (x1 - x0)));
      assert.ok(Math.max(...off) < 0.02, `a date sits ${(Math.max(...off) * 100).toFixed(1)}% of the axis from where it belongs`);
      assert.ok(t1 <= END + 600, `the lines run on to ${new Date(t1 * 1000).toISOString()}`);
      for (const [, price, t] of read) {
        if (t > T + 600 && t < T + 29 * HOUR) assert.equal(price, 20, `at ${new Date(t * 1000).toISOString()}`);
        if (t > T + 33 * HOUR && t < T + 99 * HOUR) assert.equal(price, 31, `at ${new Date(t * 1000).toISOString()}`);
      }
      errors.check();
    } finally { await context.close(); }
  });
}

test('after a tap on the chart, a refresh still brings the newest price into view', async () => {
  const later = [...POINTS, [T + 300 * HOUR, 0.7]];
  const { context, page, asked } = await open('zcash-q4', DESKTOP, { ages: [900, 10], series: { drainedAt: null }, then: { drainedAt: null, points: later, lastPrice: 0.7 } });
  try {
    assert.equal(asked.length, new Set(asked).size, 'still the first copy');
    const box = await page.locator('.dp-ot-canvas').first().boundingBox();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await page.waitForTimeout(12_000);
    const read = await readAcross(page);
    assert.ok(read.at(-1)[2] > T + 290 * HOUR, `the chart ends at ${new Date(read.at(-1)[2] * 1000).toISOString()}`);
  } finally { await context.close(); }
});

/** How often each list was asked for, each number once */
const times = (asked) => [...new Set(asked.map((one) => asked.filter((other) => other === one).length))];

test('an old copy of the chart is asked for again, a recent one is not', async () => {
  const old = await open('zcash-q4', DESKTOP, { ages: [900, 10] });
  try {
    await old.page.waitForTimeout(12_000);
    assert.deepEqual(times(old.asked), [2], 'times each list of charts was asked for');
  } finally { await old.context.close(); }
  const recent = await open('zcash-q4', DESKTOP, { ages: [10] });
  try {
    await recent.page.waitForTimeout(12_000);
    assert.deepEqual(times(recent.asked), [1], 'times each list of charts was asked for');
  } finally { await recent.context.close(); }
});

test('the line under the mouse is picked out in the same frame as its tooltip, and looked for once', async () => {
  // Flat lines, each at its own price
  const each = (i) => ({ points: [[T, 0.05 + i * 0.02], [END, 0.05 + i * 0.02]], lastPrice: 0.05 + i * 0.02, drainedAt: null });
  const { context, page, errors } = await open('zcash-q4', DESKTOP, { each });
  try {
    const box = await page.locator('.dp-ot-canvas').first().boundingBox();
    await page.mouse.move(box.x + 200, box.y + 2);
    await page.waitForTimeout(300);
    await page.evaluate(() => {
      const seen = (window.seen = { tips: 0, moves: 0, drawn: [], picks: [] });
      const tip = document.querySelector('.dp-ot-tip');
      new MutationObserver((records) => { seen.tips += records.length; }).observe(tip, { childList: true });
      // The picked line's name, cut short, is written on the price scale when the chart is drawn
      const { fillText } = CanvasRenderingContext2D.prototype;
      CanvasRenderingContext2D.prototype.fillText = function (text, ...rest) { seen.drawn.push(String(text)); return fillText.call(this, text, ...rest); };
      let last = null;
      window.addEventListener('mousemove', () => {
        seen.moves++;
        const name = tip.classList.contains('is-on') ? tip.firstChild.textContent : null;
        if (name === last) return;
        last = name;
        seen.drawn = [];
        // Asked for after the chart's own, so it runs once the chart has drawn this frame
        if (name) requestAnimationFrame(() => seen.picks.push([name, seen.drawn.some((text) => text.length > 3 && name.includes(text.replace('…', '')))]));
      });
    });
    for (let y = 4; y < box.height - 40; y += 4) {
      await page.mouse.move(box.x + 200, box.y + y);
      await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    }
    const { tips, moves, picks } = await page.evaluate(() => window.seen);
    assert.ok(new Set(picks.map(([name]) => name)).size >= 5, `picked ${picks.length} lines`);
    assert.deepEqual(picks.filter(([, drawn]) => !drawn), [], 'lines that lit up later than their tooltip');
    assert.ok(tips <= moves, `the tooltip was written ${tips} times for ${moves} moves`);
    errors.check();
  } finally { await context.close(); }
});

test('phone: no tap on the chart makes the page wider than the screen, nor does turning the phone back', async () => {
  // Flat lines, each at its own price. Their names are the contest's own, short and long, so the tooltip changes width
  const each = (i) => ({
    points: [[T, 0.05 + (i % 45) * 0.02], [END, 0.05 + (i % 45) * 0.02]], lastPrice: 0.05 + (i % 45) * 0.02, drainedAt: null,
  });
  for (const width of [320, 430]) {
    const { context, page, errors } = await open('zcash-q4', { ...PHONE, viewport: { width, height: 844 } }, { each });
    try {
      const picked = new Set();
      const wide = [];
      const tapDown = async (share) => {
        const box = await page.locator('.dp-ot-canvas').first().boundingBox();
        for (let y = 8; y < box.height - 30; y += 12) {
          await page.touchscreen.tap(box.x + box.width * share, box.y + y);
          await page.waitForTimeout(60);
          const [name, now, screen] = await page.evaluate(() => [document.querySelector('.dp-ot-tip.is-on .dp-ot-tip-h')?.textContent, document.documentElement.scrollWidth, innerWidth]);
          if (name) picked.add(name);
          if (Math.max(now, screen) > page.viewportSize().width) wide.push(`${Math.max(now, screen) - page.viewportSize().width}px at ${share}, ${y}`);
        }
      };
      for (const share of [0.2, 0.7, 0.35, 0.8, 0.5]) await tapDown(share);
      assert.ok(picked.size >= 8, `picked ${picked.size} lines`);
      assert.deepEqual(wide, [], `taps that made the ${width}px page wider`);
      // Turned to landscape, a tooltip placed far to the right, and turned back
      const portrait = (await page.locator('.dp-ot-canvas').first().boundingBox()).width;
      await page.setViewportSize({ width: 844, height: 844 });
      await page.waitForTimeout(1500);
      await page.locator('.dp-ot-canvas').first().scrollIntoViewIfNeeded();
      const box = await page.locator('.dp-ot-canvas').first().boundingBox();
      // How far right of the plot's left edge the tooltip reaches, without its sideways place being cut
      const tipEnd = () => page.evaluate(() => {
        const tip = document.querySelector('.dp-ot-tip.is-on');
        return tip ? tip.getBoundingClientRect().right - tip.parentElement.getBoundingClientRect().left : 0;
      });
      for (let y = box.height - 40; y > 8 && (await tipEnd()) <= portrait + 40; y -= 8) {
        await page.touchscreen.tap(box.x + box.width * 0.75, box.y + y);
        await page.waitForTimeout(80);
      }
      assert.ok((await tipEnd()) > portrait + 40, 'a tooltip stands past the edge of the portrait screen');
      await page.setViewportSize({ width, height: 844 });
      await page.waitForTimeout(1000);
      assert.equal(await page.evaluate(() => Math.max(document.documentElement.scrollWidth, innerWidth)), width, 'the page after turning back');
      errors.check();
    } finally { await context.close(); }
  }
});
