// Run page, step 1, for someone without an agent: the links to Claude and ChatGPT, "Copy the prompt",
// and the paste box, up to the contest's own upload dialog. Read-only and headless: no wallet, nothing
// is sent to Claude or ChatGPT (their addresses are answered here), prices come from the live site.
//
//   DIST=dist node --test e2e/ask-ai.test.mjs            (a local build, on the live site's data)
//   SITE=<deploy preview URL> node --test e2e/ask-ai.test.mjs
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { kit, chromium } from './dev-kit.mjs';

const SITE = process.env.SITE ?? 'https://deep.seer.pm';
const CONTEST = 'zcash-q4';
let browser;
before(async () => { browser = await chromium.launch({ headless: true }); });
after(async () => { await browser?.close(); });

async function open({ path = `/run?id=${CONTEST}`, setup, ...options } = {}) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, ...options });
  await kit.blockNetlifyToolbar(context);
  if (process.env.DIST) await kit.serveDir(context, resolve(process.env.DIST), { origin: SITE });
  for (const host of ['https://claude.ai/**', 'https://chatgpt.com/**'])
    await context.route(host, (route) => route.fulfill({ contentType: 'text/html', body: 'the assistant' }));
  const page = await context.newPage();
  page.setDefaultTimeout(45_000);
  const errors = kit.watchPageErrors(page);
  await setup?.(page, context);
  await page.goto(SITE + path, { waitUntil: 'domcontentloaded' });
  return { context, page, errors };
}
const ask = (page) => page.locator('.rn-ask');
const box = (page) => page.getByLabel('Or paste the rows');
const check = (page) => page.getByRole('button', { name: 'Check the rows' }).click();
/** The question as a person gets it from "Copy the prompt" */
async function question(page) {
  await page.evaluate(() => { navigator.clipboard.writeText = async (text) => { window.__copied = text; }; });
  await ask(page).getByRole('button', { name: 'Copy the prompt' }).click();
  await page.waitForFunction(() => !!window.__copied);
  return page.evaluate(() => window.__copied);
}
/** An answer to it: the same rows, each with its own number */
const rowsIn = (prompt) => prompt.slice(prompt.indexOf('UTC)\n') + 5).split('\n').map((line, i) => line.replace(/,[^,]*$/, `,0.${21 + (i % 70)}`));
const answer = (rows) => `Here are my forecasts:\n\n\`\`\`csv\nproject,probability\n${rows.join('\n')}\n\`\`\`\nAsk me about any of them.`;

async function toTheContest(page) {
  await page.getByRole('button', { name: 'Continue to the run' }).click();
  await page.getByRole('button', { name: /Run it in the contest/ }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByText('Expected columns').waitFor();
  return dialog;
}

test('each link opens a new tab with the whole question, and copies nothing', async () => {
  const { context, page, errors } = await open();
  try {
    const prompt = await question(page);
    assert.equal(rowsIn(prompt).length, 55);
    await page.evaluate(() => { window.__copied = null; });
    for (const [name, param] of [['Claude', 'q'], ['ChatGPT', 'prompt']]) {
      const popup = context.waitForEvent('page');
      await ask(page).getByRole('link', { name: new RegExp(`^${name}`) }).click();
      const url = new URL((await popup).url());
      assert.equal(url.searchParams.get(param), prompt, name);
      // Only the question: a "q" at ChatGPT would send by itself
      assert.deepEqual([...url.searchParams.keys()], [param]);
    }
    assert.equal(await page.evaluate(() => window.__copied), null);
    errors.check();
  } finally { await context.close(); }
});

test('the copy works without the clipboard permission, and shows the text when nothing may copy', async () => {
  const { context, page } = await open();
  try {
    const copy = ask(page).getByRole('button', { name: 'Copy the prompt' });
    await copy.waitFor();
    await page.evaluate(() => {
      navigator.clipboard.writeText = async () => { throw new Error('refused'); };
      const real = document.execCommand.bind(document);
      document.execCommand = (c) => { window.__old = getSelection().toString() || document.activeElement.value; return real(c); };
    });
    await copy.click();
    await page.waitForFunction(() => window.__old?.startsWith('Forecast for Deep'));
    await page.evaluate(() => { document.execCommand = () => false; });
    await copy.click();
    const byHand = page.getByLabel(/did not allow copying/);
    await byHand.waitFor();
    assert.match(await byHand.inputValue(), /^Forecast for Deep[\s\S]*FPF 2027 Program Administration Renewal/);
  } finally { await context.close(); }
});

test('a clean answer goes to the preview, survives new prices, and arrives in the contest', async () => {
  let release;
  const held = new Promise((r) => { release = r; });
  const { context, page, errors } = await open({
    setup: async (page) => {
      // A prepared answer 15 minutes old with another price; the live prices land only when released
      await page.route('**/get-deep-snapshot?*', async (route) => {
        const response = await route.fetch();
        const body = await response.json();
        body.raw.readAt = new Date(Date.now() - 15 * 60_000).toISOString();
        Object.values(body.raw.zcashQ4.marketsData)[0].yesPrice = 0.111;
        await route.fulfill({ response, json: body });
      });
      for (const name of ['get-zcash-markets-data?round=zcash-q4', 'get-originality-r3-v3-markets-data'])
        await page.route((url) => url.href.endsWith(name), async (route) => { await held; await route.continue(); });
    },
  });
  try {
    const text = answer(rowsIn(await question(page)));
    await box(page).fill(text);
    await check(page);
    await page.locator('#rn-result').getByText('55 rows read').waitFor();
    await page.getByText('All 55 rows read.').waitFor();
    await page.getByRole('button', { name: 'Continue to the run' }).waitFor();

    await box(page).focus();
    await page.evaluate(() => { document.querySelector('main.dp-run').dataset.before = '1'; });
    release();
    await page.waitForFunction(() => !document.querySelector('main.dp-run').dataset.before);
    assert.equal(await box(page).inputValue(), text, 'the pasted text is still there');
    assert.equal(await box(page).evaluate((el) => el === document.activeElement), true, 'the cursor is still in it');
    assert.match(await page.locator('#rn-result').innerText(), /Pasted answer: 55 rows read, 55 match/);

    const dialog = await toTheContest(page);
    await dialog.getByText('Pasted answer').waitFor();
    await dialog.getByText('55 predictions loaded').waitFor();
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('zcash-q4-probability')));
    assert.equal(stored.length, 55);
    assert.equal(stored[0].probability, 0.21);
    errors.check();
  } finally { await context.close(); }
});

test('rows that cannot be used are named, and only the good ones go on', async () => {
  const { context, page } = await open();
  try {
    const rows = rowsIn(await question(page));
    const [first, second, third, ...rest] = rows;
    const bad = [first.replace(/,[^,]*$/, ',82'), second.replace(/,[^,]*$/, ',0.6-0.7'), ...rest, 'Some Invented Grant,0.5'];
    await box(page).fill(answer(bad));
    await check(page);
    const report = page.locator('.rn-paste-report');
    await report.getByText('52 of 55 rows can be used.').waitFor();
    const said = await report.innerText();
    const name = (row) => row.replace(/,[^,]*$/, '').replaceAll('"', '');
    for (const line of [`Missing (1): ${name(third)}`, 'Not in this contest (1): Some Invented Grant', `Not between 0 and 1 (1): ${name(first)} (82)`, `No single number (1): ${name(second)}`])
      assert.ok(said.includes(line), `${line}\n--- in ---\n${said}`);
    assert.equal(await page.locator('#rn-result').innerText(), '', 'nothing is previewed before the person says so');
    await report.getByRole('button', { name: 'Preview the 52 good rows' }).click();
    await page.locator('#rn-result').getByText('52 rows read').waitFor();
    const dialog = await toTheContest(page);
    await dialog.getByText('52 predictions loaded').waitFor();
  } finally { await context.close(); }
});

test('the question pasted back is refused', async () => {
  const { context, page } = await open();
  try {
    await box(page).fill(await question(page));
    await check(page);
    await page.getByText('That is the question, not the answer.').waitFor();
    assert.equal(await page.locator('#rn-result').innerText(), '');
  } finally { await context.close(); }
});

test('a file goes along to the contest; the example rows never do', async () => {
  for (const sample of [false, true]) {
    const { context, page } = await open();
    try {
      await ask(page).waitFor();
      if (sample) await page.getByRole('button', { name: 'Use the example rows' }).click();
      else await page.locator('#rn-file').setInputFiles({ name: 'mine.csv', mimeType: 'text/csv', buffer: Buffer.from('project,probability\nToken Holder Voting,0.4\n') });
      const dialog = await toTheContest(page);
      if (sample) {
        await dialog.getByText('Drop your predictions CSV here').waitFor();
        assert.equal(await page.evaluate(() => localStorage.getItem('zcash-q4-probability')), null);
      } else {
        await dialog.getByText('mine.csv').waitFor();
        await dialog.getByText('1 prediction loaded').waitFor();
      }
    } finally { await context.close(); }
  }
});

test('on a phone nothing sticks out sideways', async () => {
  const { context, page } = await open({ viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true });
  try {
    const rows = rowsIn(await question(page));
    await box(page).fill(rows.slice(0, 20).join('\n'));
    await page.getByRole('button', { name: 'Check the rows' }).tap();
    await page.locator('.rn-paste-report').waitFor();
    assert.equal(await kit.sidewaysOverflow(page), 0);
  } finally { await context.close(); }
});

// A built site only: the pages are a function's
test('the text pages answer', { skip: process.env.DIST ? 'needs a deploy' : false }, async () => {
  const get = async (path) => { const r = await fetch(SITE + path); return { status: r.status, type: r.headers.get('content-type'), body: await r.text() }; };
  const index = await get('/llms.txt');
  assert.match(index.type, /text\/plain/);
  const pages = [...index.body.matchAll(/\/ai\/([a-z0-9-]+)\.txt/g)].map((m) => m[0]);
  assert.ok(pages.length >= 2);
  for (const path of pages) {
    const { status, type, body } = await get(path);
    assert.equal(status, 200, path);
    assert.match(type, /text\/plain/);
    assert.match(body, /^Forecast for Deep/);
  }
  assert.equal((await get('/ai/no-such-contest.txt')).status, 404);
  assert.match((await get('/ai/octant.txt')).body, /has ended/);
  assert.match((await get('/guide/advanced.md')).body, /^# Advanced guide/);
});
