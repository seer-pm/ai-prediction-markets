// Loads the shared test kit (github.com/nvm1410/dev-kit). Its README lists the
// rules each helper builds in. Browser tests here need it on this PC.
import { existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const KIT = process.env.DEV_KIT_DIR ?? 'D:/Code/dev-kit';
if (!existsSync(`${KIT}/test-kit/index.mjs`)) {
  throw new Error(`The browser tests use the shared test kit: clone github.com/nvm1410/dev-kit to ${KIT} (or set DEV_KIT_DIR) and run npm ci there.`);
}
export const kit = await import(pathToFileURL(`${KIT}/test-kit/index.mjs`).href);
export const { chromium } = await kit.loadPlaywright();
