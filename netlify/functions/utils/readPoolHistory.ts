import type { PoolHourData } from "@/types";
import { CHAIN_ID } from "@/utils/constants";
import { getSubgraphUrl } from "@seer-pm/sdk";
import pLimit from "p-limit";

/**
 * Every swap and hourly candle of a set of pools, read from the index.
 *
 * Asked per pool (`pools { swaps poolHourData }`), oldest first. Asking for the swaps of many pools at
 * once is what lost them before: sorted by time and paged by id, everything whose id sorted below the
 * page's last one was skipped (Round 3's full read returned 3,936 of 29,927), and sorted by id the index
 * gives up on a full history. Per pool, twenty pools' whole history comes back in half a second.
 *
 * Nothing here returns less than it was asked for without saying so: a read that fails, or leaves out a
 * pool, throws; one from an indexer that has seen less than another is named in `behind`.
 */

export type PoolSwap = { time: number; logIndex: number; sqrtPriceX96: string };

export type PoolHistory = {
  id: string;
  token0: { id: string; name: string };
  token1: { id: string; name: string };
  hours: PoolHourData[];
  /** In the order they happened: OP Mainnet has one block per timestamp, and the log index orders a block */
  swaps: PoolSwap[];
};

type SwapRow = { id: string; timestamp: string; logIndex: string | null; sqrtPriceX96: string };
type HourRow = Omit<PoolHourData, "pool"> & { id: string };
type PoolRow = {
  id: string;
  txCount: string;
  liquidity: string;
  token0: { id: string; name: string };
  token1: { id: string; name: string };
  swaps: SwapRow[];
  poolHourData: HourRow[];
};

/** The index's most per list */
const PAGE = 1000;
const POOLS_PER_READ = { all: 20, recent: 100 };
const CONCURRENCY = 8;
const TRIES = 4;
const TIMEOUT_MS = 30_000;

const SWAP_FIELDS = "id timestamp logIndex sqrtPriceX96";
const HOUR_FIELDS = "id periodStartUnix token0Price token1Price sqrtPrice liquidity";

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function ask(query: string): Promise<PoolRow[]> {
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetch(getSubgraphUrl("uniswap", CHAIN_ID)!, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const json = (await response.json()) as { data?: { pools?: PoolRow[] }; errors?: { message: string }[] };
      if (json.errors?.length) throw new Error(json.errors[0].message);
      if (!json.data?.pools) throw new Error("no data in the answer");
      return json.data.pools;
    } catch (e) {
      if (attempt === TRIES) throw new Error(`The index could not be read: ${(e as Error).message}`);
      await wait(500 * 2 ** attempt);
    }
  }
}

/** What a list holds beyond its first page: from the last time seen on, leaving out what is there */
async function readRest<T extends { id: string }>(
  { id: poolId, txCount }: { id: string; txCount: number },
  rows: T[],
  timeOf: (row: T) => number,
  field: (from: number) => string,
  pick: (pool: PoolRow) => T[],
): Promise<T[]> {
  const byId = new Map(rows.map((row) => [row.id, row]));
  let page = rows;
  while (page.length === PAGE) {
    const query = `{pools(where:{id:"${poolId}"}){id txCount ${field(timeOf(page[page.length - 1]))}}}`;
    let pool: PoolRow | undefined;
    // From an indexer that has seen less than the first page's, the list would end early
    for (let attempt = 1; Number(pool?.txCount ?? -1) < txCount; attempt++) {
      if (attempt > TRIES) throw new Error(`The index left out part of pool ${poolId}`);
      if (attempt > 1) await wait(500 * attempt);
      [pool] = await ask(query);
    }
    if (!pool) throw new Error(`The index left out pool ${poolId}`);
    page = pick(pool);
    const before = byId.size;
    for (const row of page) byId.set(row.id, row);
    if (page.length === PAGE && byId.size === before) throw new Error(`Pool ${poolId}: over ${PAGE} rows at one time`);
  }
  return [...byId.values()];
}

/**
 * @param since Unix seconds: only swaps and candles strictly after this. 0 reads everything.
 * @param txCounts How many events the freshest indexer has seen in each pool (`getPoolVolumes`). The
 *   index is served by several indexers and some lag; an answer that has seen fewer is asked for again,
 *   and if none is better, the pool is named in `behind` for the caller to read again later.
 */
export async function readPoolHistory(
  poolIds: string[],
  since = 0,
  txCounts: Map<string, number> = new Map(),
): Promise<{ pools: PoolHistory[]; behind: string[] }> {
  const ids = [...new Set(poolIds.map((id) => id.toLowerCase()))];
  const size = since > 0 ? POOLS_PER_READ.recent : POOLS_PER_READ.all;
  const swapsFrom = (filter: string) => `swaps(first:${PAGE},orderBy:timestamp,where:{${filter}}){${SWAP_FIELDS}}`;
  const hoursFrom = (filter: string) =>
    `poolHourData(first:${PAGE},orderBy:periodStartUnix,where:{${filter}}){${HOUR_FIELDS}}`;

  const readBatch = async (batch: string[]) => {
    const best = new Map<string, PoolRow>();
    const isBehind = (id: string) => Number(best.get(id)?.txCount ?? 0) < (txCounts.get(id) ?? 0);
    for (let attempt = 1; attempt <= TRIES; attempt++) {
      const left = batch.filter((id) => !best.has(id) || isBehind(id));
      if (!left.length) break;
      if (attempt > 1) await wait(500 * attempt);
      const rows = await ask(
        `{pools(first:${size},where:{id_in:${JSON.stringify(left)}}){id txCount liquidity token0{id name} token1{id name} ` +
          `${swapsFrom(`timestamp_gt:${since}`)} ${hoursFrom(`periodStartUnix_gt:${since}`)}}}`,
      );
      for (const row of rows) {
        const seen = best.get(row.id);
        if (!seen || Number(row.txCount) > Number(seen.txCount)) best.set(row.id, row);
      }
    }
    const missing = batch.filter((id) => !best.has(id));
    if (missing.length) throw new Error(`The index left out ${missing.length} of ${batch.length} pools, first ${missing[0]}`);

    const pools: PoolHistory[] = [];
    for (const row of best.values()) {
      const { id, liquidity, token0, token1 } = row;
      const from = { id, txCount: Number(row.txCount) };
      const swaps = await readRest(from, row.swaps, (s) => Number(s.timestamp), (t) => swapsFrom(`timestamp_gte:${t}`), (p) => p.swaps);
      const hours = await readRest(from, row.poolHourData, (h) => h.periodStartUnix, (t) => hoursFrom(`periodStartUnix_gte:${t}`), (p) => p.poolHourData);
      pools.push({
        id,
        token0,
        token1,
        hours: hours.map(({ token0Price, token1Price, periodStartUnix, sqrtPrice, liquidity: inHour }) => ({
          token0Price,
          token1Price,
          periodStartUnix,
          sqrtPrice,
          liquidity: inHour,
          pool: { id, liquidity, token0, token1 },
        })),
        swaps: swaps
          .map((s) => ({ time: Number(s.timestamp), logIndex: Number(s.logIndex ?? 0), sqrtPriceX96: s.sqrtPriceX96 }))
          // The index breaks a tie by the swap's id as text, "…-102" before "…-82"
          .sort((a, b) => a.time - b.time || a.logIndex - b.logIndex),
      });
    }
    return { pools, behind: batch.filter(isBehind) };
  };

  const batches: string[][] = [];
  for (let i = 0; i < ids.length; i += size) batches.push(ids.slice(i, i + size));
  const limit = pLimit(CONCURRENCY);
  const read = await Promise.all(batches.map((batch) => limit(() => readBatch(batch))));
  return { pools: read.flatMap((r) => r.pools), behind: read.flatMap((r) => r.behind) };
}
