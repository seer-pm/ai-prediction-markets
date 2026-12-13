import { SNAPSHOT_VERSION } from "@/infofi/live/sources";

/**
 * The answers a visitor waits for, exactly as the app asks for them: the CDN keeps one copy per
 * address, parameters and their order included (warmPaths.test.ts compares them with the app's).
 *
 * The prepared answer, the live contests' prices, and the leaderboard as it first opens. Not the
 * settled contests: the prepared answer covers them, and their own copies last a day.
 */
export const WARM_PATHS = [
  `get-deep-snapshot?v=${SNAPSHOT_VERSION}`,
  "get-originality-r3-v3-markets-data",
  "get-zcash-markets-data?round=zcash-q4",
  "get-leaderboard?scope=global&period=all&sortBy=pnl&sortDir=desc&limit=25&offset=0",
  "get-leaderboard?scope=global&period=all&sortBy=pnl&sortDir=desc&limit=3&offset=0",
] as const;
