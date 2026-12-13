import { Config } from "@netlify/functions";
import { WARM_PATHS } from "./utils/warmPaths";

/**
 * Asks for the answers Deep's pages start from, so the CDN always has a copy of each, at most about
 * ten minutes old, for the next visitor. Through the public address on purpose: that is what fills
 * the shared cache. An old copy comes straight back and is rebuilt behind the request.
 *
 * Runs on the published site only. Every 10 minutes, because live prices are kept for 12 (see
 * `utils/cacheHeaders`).
 */
const SITE = process.env.WARM_DEEP_URL ?? "https://deep.seer.pm";

export default async () => {
  if (process.env.DISABLE_SCHEDULED_FUNCTIONS === "true") {
    return;
  }
  await Promise.all(
    WARM_PATHS.map(async (path) => {
      const started = Date.now();
      try {
        const response = await fetch(`${SITE}/.netlify/functions/${path}`, { signal: AbortSignal.timeout(25_000) });
        await response.arrayBuffer();
        console.log(path, response.status, `${Date.now() - started} ms`, `age ${response.headers.get("age") ?? 0} s`);
      } catch (e) {
        console.log(path, e);
      }
    }),
  );
};

export const config: Config = {
  schedule: "*/10 * * * *",
};
