// What a browser test says about trading must not depend on which contest is open on the day it runs.
// These serve the site's contest list with the named contests still open, to the test's own browser only:
// neither the build on disk nor any site is changed. They cover the `finished` flag of the list in
// src/utils/contests.ts; a page that also goes by the closing time needs the test's clock set as well.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const OPEN = ['round3', 'zcash-q4'];
const entry = (id) => new RegExp(`(\\{id:[\`"]${id}[\`"],label:[\`"][^\`"]*[\`"],marketIds:[\\w$]+,finished:)![01]`);

/** The script with the contests of `ids` marked open; nothing when it does not hold the contest list */
function reopen(body, ids) {
  if (!ids.some((id) => entry(id).test(body))) return;
  return ids.reduce((text, id) => {
    if (!entry(id).test(text)) throw new Error(`${id} is not in the site's contest list`);
    return text.replace(entry(id), '$1!1');
  }, body);
}
const LOST = 'no script holds the contest list: see the pattern in e2e/keep-contests-open.mjs';
const script = (body) => ({ body, contentType: 'text/javascript' });

/** For a build served from disk. Call it after the route that serves the build, so this one is asked first */
export async function keepContestsOpen(context, dist, origin, ids = OPEN) {
  for (const name of readdirSync(join(dist, 'assets')).filter((file) => file.endsWith('.js'))) {
    const body = reopen(readFileSync(join(dist, 'assets', name), 'utf8'), ids);
    if (body) return context.route(`${origin}/assets/${name}`, (route) => route.fulfill(script(body)));
  }
  throw new Error(LOST);
}

/** For a site read over the network. Call what it returns once the page is drawn: it fails if the list never came */
export async function keepSiteContestsOpen(context, origin, ids = OPEN) {
  let found = false;
  await context.route((url) => url.origin === new URL(origin).origin && /^\/assets\/.*\.js$/.test(url.pathname), async (route) => {
    try {
      const response = await route.fetch();
      const body = reopen(await response.text(), ids);
      found ||= !!body;
      await route.fulfill(body ? { response, ...script(body) } : { response });
    } catch { /* the page closed */ }
  });
  return () => { if (!found) throw new Error(LOST); };
}
