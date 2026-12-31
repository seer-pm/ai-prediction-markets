// Every loading animation must keep turning, also with "reduce motion" on (Windows: Animation effects off).
// The kit lets every animation run once there, from the base layer, where its !important beats the app's own.
// So the built stylesheets are loaded whole, kit included, and every rule in them that loops is tried.
//
//   npm run build && node --test e2e/spinners.test.mjs          (DIST=<folder> for another build)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { kit, chromium } from './dev-kit.mjs';

const DIST = process.env.DIST ?? 'dist';
const SITE = 'https://app.test';
/** What people wait on. The test finds the loops by itself; these must be among them. */
const REQUIRED = ['.animate-spin', '.animate-pulse', '.st-spin', '.ef-btn.is-loading::before'];
/** Loops that may stop, and why. */
const MAY_STOP = {
  '.if-progress i': 'the kit draws a still, full-width bar instead; Deep does not use it',
};

let browser;
before(async () => { browser = await chromium.launch({ headless: true }); });
after(async () => { await browser?.close(); });

/** Each rule that declares an animation, on an element built to match it, and what the browser makes of it. */
const readAnimations = async (reducedMotion) => {
  const context = await browser.newContext({ reducedMotion });
  try {
    const entry = readFileSync(`${DIST}/index.html`, 'utf8').match(/assets\/[^"]+\.css/)[0];
    const rest = readdirSync(`${DIST}/assets`).filter((f) => f.endsWith('.css')).map((f) => `assets/${f}`).filter((f) => f !== entry);
    const links = [entry, ...rest].map((f) => `<link rel="stylesheet" href="/${f}">`).join('');
    await kit.serveDir(context, DIST, { origin: SITE });
    await context.route(`${SITE}/loops`, (route) => route.fulfill({ contentType: 'text/html', body: `<!doctype html><html>${links}<body></body></html>` }));
    const page = await context.newPage();
    await page.goto(`${SITE}/loops`, { waitUntil: 'load' });
    assert.equal(await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches), reducedMotion === 'reduce');
    return await page.evaluate(() => {
      const selectors = new Set();
      const walk = (rules) => {
        for (const rule of rules) {
          if (rule.selectorText && (rule.style.animation || rule.style.animationName)) {
            for (const s of rule.selectorText.split(/,(?![^(]*\))/)) selectors.add(s.trim());
          }
          if (rule.cssRules && rule.type !== CSSRule.KEYFRAMES_RULE) walk(rule.cssRules);
        }
      };
      for (const sheet of document.styleSheets) walk(sheet.cssRules);
      const build = (selector) => {
        let parent = document.body;
        let el;
        for (const part of selector.replace(/::?[\w-]+(\([^)]*\))?/g, '').split(/\s*[>+~]\s*|\s+/).filter(Boolean)) {
          el = document.createElement(part.match(/^[a-z][\w-]*/i)?.[0] ?? 'div');
          for (const [, name] of part.matchAll(/\.((?:\\.|[\w-])+)/g)) el.classList.add(name.replace(/\\/g, ''));
          for (const [, name, value] of part.matchAll(/\[([\w-]+)(?:=["']?([^"'\]]*)["']?)?\]/g)) el.setAttribute(name, value ?? '');
          parent.append(el);
          parent = el;
        }
        return el;
      };
      return [...selectors].map((selector) => {
        const pseudo = selector.match(/::(before|after)$/)?.[0];
        const el = build(selector);
        if (!el) return { selector, name: 'none', count: '1', seconds: 0 };
        const style = getComputedStyle(el, pseudo);
        return { selector, name: style.animationName, count: style.animationIterationCount, seconds: parseFloat(style.animationDuration) };
      });
    });
  } finally { await context.close(); }
};

const turns = ({ name, count }) => name !== 'none' && count === 'infinite';

test('every loading animation loops, and slowly under reduced motion', async (t) => {
  const normal = await readAnimations('no-preference');
  const reduced = new Map((await readAnimations('reduce')).map((a) => [a.selector, a]));
  const loops = normal.filter(turns);
  t.diagnostic(`${normal.length} animated rules, ${loops.length} loop: ${loops.map((l) => l.selector).join(', ')}`);
  for (const selector of REQUIRED) {
    assert.ok(loops.some((l) => l.selector === selector), `${selector} turns without reduced motion`);
  }
  for (const loop of loops) {
    const now = reduced.get(loop.selector);
    await t.test(`${loop.selector} under reduced motion`, { skip: MAY_STOP[loop.selector] }, () => {
      assert.ok(turns(now), `it stops: ${JSON.stringify(now)}`);
      assert.ok(now.seconds > loop.seconds && now.seconds >= 1.5, `a slow turn, not ${now.seconds}s (${loop.seconds}s without)`);
    });
  }
});
