/*
  Draws Deep's share picture from card.html into public/ (1200x630), with Chrome or Edge installed:

    node scripts/share-picture/draw.mjs

  CHROME=<path> picks the browser. The picture is committed, so neither the build nor a visitor draws it.
  After changing the card, raise the number in PICTURE (src/utils/shareMeta.ts): Slack, X and
  Telegram keep a picture by its address for weeks.
*/
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");
const file = /PICTURE = "\/([^"]+)"/.exec(readFileSync(path.join(root, "src/utils/shareMeta.ts"), "utf8"))[1];
const chrome = [
  process.env.CHROME,
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
].find((p) => p && existsSync(p));
if (!chrome) throw new Error("No Chrome found: set CHROME to its path");

const profile = mkdtempSync(path.join(tmpdir(), "share-picture-"));
try {
  execFileSync(
    chrome,
    [
      "--headless=new",
      "--hide-scrollbars",
      "--force-device-scale-factor=1",
      "--window-size=1200,630",
      "--virtual-time-budget=8000", // the font
      `--user-data-dir=${profile}`,
      `--screenshot=${path.join(root, "public", file)}`,
      pathToFileURL(path.join(here, "card.html")).href,
    ],
    { stdio: "ignore", timeout: 60_000 },
  );
} finally {
  rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
console.log(`public/${file}`);
