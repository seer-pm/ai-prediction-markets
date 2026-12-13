import { afterEach, expect, it, vi } from "vitest";
import { fetchLeaderboard, firstLeaderboards } from "@/hooks/useLeaderboard";
import { LIVE_SOURCES } from "@/infofi/live/livePrices";
import { SNAPSHOT_VERSION } from "@/infofi/live/sources";
import { fetchAppJson } from "@/utils/appFetch";
import { WARM_PATHS } from "./warmPaths";

afterEach(() => vi.unstubAllGlobals());

it("warms the addresses the app asks for, to the letter", async () => {
  const asked: string[] = [];
  vi.stubGlobal("fetch", async (url: string) => {
    asked.push(String(url).split("/.netlify/functions/")[1]);
    return new Response("{}");
  });
  await fetchAppJson("get-deep-snapshot", { v: SNAPSHOT_VERSION });
  for (const { name, params } of Object.values(LIVE_SOURCES)) await fetchAppJson(name, params);
  for (const query of firstLeaderboards("global")) await fetchLeaderboard(query);
  expect([...WARM_PATHS].sort()).toEqual(asked.sort());
});
