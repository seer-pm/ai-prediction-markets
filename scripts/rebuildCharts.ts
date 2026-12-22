/**
 * Reads the whole price history of every chart from the index again and stores it as single trades.
 *
 * The 15-minute job keeps charts up to date but never looks further back than its last run, so charts
 * stored before single trades were kept show hourly prices for everything older than a week. This is
 * the one run that replaces those. Run it after the job that writes single trades is live.
 *
 *   npm run rebuild:charts                        dry run: the new rows go to --out, nothing is stored
 *   npm run rebuild:charts -- --write             stores them
 *   npm run rebuild:charts -- --market 0x…        one market only (with or without --write)
 *   npm run rebuild:charts -- --restore <file> --write    puts a saved copy back
 *
 * Before it stores anything, always, it saves every chart row as it is to chart-backups/ and reads the file
 * back. Each market is then merged into its rows as they are at that moment and checked again at the
 * end, so a run of the job in between loses nothing. Volume and liquidity are not touched.
 */
import type { ChartWithMarketData } from "@/types";
import { getToken0Token1 } from "@/utils/common";
import { CHAIN_ID } from "@/utils/constants";
import { createClient } from "@supabase/supabase-js";
import { createReadStream, createWriteStream, mkdirSync, writeFileSync } from "node:fs";
import { once } from "node:events";
import { createInterface } from "node:readline";
import pLimit from "p-limit";
import { areTradePoints, buildChartSeries, getMarketChartSeriesKey } from "../netlify/functions/utils/buildChartSeries";
import { chartOf, indexByPair, mergeHistory } from "../netlify/functions/utils/chartHistory";
import { getPoolIds } from "../netlify/functions/utils/getPoolIds";
import { getPoolVolumes, isStaleReading, sumMarketTotals } from "../netlify/functions/utils/poolVolumes";
import { readPoolHistory } from "../netlify/functions/utils/readPoolHistory";

const RAW = "market_chart_hour_data_";
const LINE = "market_chart_series_";
const SUFFIX = `_${CHAIN_ID}_deep_pm`;

const args = process.argv.slice(2);
const option = (name: string) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const write = args.includes("--write");
const only = option("--market")?.toLowerCase();
const restore = option("--restore");
const out = option("--out") ?? "scripts/out/charts";

const url = process.env.SUPABASE_PROJECT_URL!;
const supabase = createClient(url, process.env.SUPABASE_API_KEY!);
const parallel = pLimit(4);

type Row = { key: string; value: Record<string, unknown> };
type Raw = { chartData: ChartWithMarketData; marketId: string } & Record<string, unknown>;

const readRow = async (key: string): Promise<Row> => {
  for (let attempt = 1; ; attempt++) {
    const { data, error } = await supabase.from("key_value").select("key,value").eq("key", key).single();
    if (data) return data;
    if (attempt === 3) throw new Error(`${key}: ${error?.message}`);
  }
};

const writeRows = async (rows: Row[]) => {
  const { error } = await supabase.from("key_value").upsert(rows, { onConflict: "key" });
  if (error) throw new Error(`${rows[0].key}: ${error.message}`);
};

const chartKeys = async (): Promise<string[]> => {
  const keys: string[] = [];
  for (const prefix of [RAW, LINE]) {
    for (let from = 0; ; from += 1000) {
      const { data, error } = await supabase
        .from("key_value")
        .select("key")
        .like("key", `${prefix}%${SUFFIX}`)
        .order("key")
        .range(from, from + 999);
      if (error) throw error;
      keys.push(...data.map((row) => row.key as string));
      if (data.length < 1000) break;
    }
  }
  return keys.filter((key) => !only || key.toLowerCase().includes(only));
};

async function* savedRows(file: string): AsyncGenerator<Row> {
  for await (const line of createInterface({ input: createReadStream(file, "utf8") })) if (line) yield JSON.parse(line);
}

/** Saves every row to one file and reads it back: returns once the copy is known to be whole */
async function backUp(keys: string[]): Promise<{ file: string; raw: Map<string, Raw>; txCounts: Map<string, unknown> }> {
  mkdirSync("chart-backups", { recursive: true });
  const file = `chart-backups/charts-${new Date().toISOString().replace(/[:.]/g, "-")}.jsonl`;
  const stream = createWriteStream(file);
  await Promise.all(
    keys.map((key) =>
      parallel(async () => {
        if (!stream.write(`${JSON.stringify(await readRow(key))}\n`)) await once(stream, "drain");
      }),
    ),
  );
  await new Promise<void>((done, fail) => stream.end((e?: Error | null) => (e ? fail(e) : done())));

  const raw = new Map<string, Raw>();
  const txCounts = new Map<string, unknown>();
  const saved = new Set<string>();
  for await (const row of savedRows(file)) {
    saved.add(row.key);
    if (row.key.startsWith(RAW)) raw.set(row.key, row.value as Raw);
    else txCounts.set(row.key, row.value.poolTxCount);
  }
  if (keys.some((key) => !saved.has(key))) throw new Error(`The saved copy is not whole: ${saved.size} of ${keys.length} rows`);
  console.log(`saved ${saved.size} rows to ${file}`);
  return { file, raw, txCounts };
}

const seriesKeyOf = (rawKey: string) => getMarketChartSeriesKey(rawKey.slice(RAW.length, -SUFFIX.length), CHAIN_ID);

const tradeKeys = (chart: ChartWithMarketData) =>
  chart.flatMap((o) => (o.trades ?? []).map(([time, log]) => `${o.outcomeId.toLowerCase()}:${time}:${log}`));

/** A market's two rows with the history added to what they hold now */
async function rebuilt(rawKey: string, fresh: ChartWithMarketData, through: number): Promise<{ rows: Row[]; chart: ChartWithMarketData }> {
  const [raw, line] = await Promise.all([readRow(rawKey), readRow(seriesKeyOf(rawKey))]);
  const chart = (raw.value as Raw).chartData.map((stored) => {
    const read = fresh.find((o) => o.outcomeId.toLowerCase() === stored.outcomeId.toLowerCase())!;
    return { ...stored, ...mergeHistory(stored, read, stored.collateral) };
  });
  const timestamp = Date.now();
  return {
    chart,
    rows: [
      { key: raw.key, value: { ...raw.value, chartData: chart, timestamp } },
      { key: line.key, value: { ...line.value, series: buildChartSeries(chart, through), stepsAt: timestamp, partialHistory: false, timestamp } },
    ],
  };
}

async function putBack(file: string) {
  const rows: Row[] = [];
  for await (const row of savedRows(file)) if (!only || row.key.toLowerCase().includes(only)) rows.push(row);
  console.log(`${rows.length} rows in ${file}`);
  if (!write) return console.log("Dry run: nothing was stored. Add --write to put them back.");
  await backUp(await chartKeys());
  // A market's two rows go together, so that a run of the job never finds one without the other
  const markets = new Map<string, Row[]>();
  for (const row of rows) {
    const market = (/0x[0-9a-f]{40}/i.exec(row.key)?.[0] ?? row.key).toLowerCase();
    markets.set(market, [...(markets.get(market) ?? []), row]);
  }
  await Promise.all([...markets.values()].map((both) => parallel(() => writeRows(both))));
  console.log("put back");
}

async function main() {
  console.log(`store: ${/localhost|127\.0\.0\.1/.test(url) ? "a local one" : "the hosted one"}, ${write ? "WRITING" : "dry run"}`);
  if (restore) return putBack(restore);

  const keys = await chartKeys();
  if (!keys.length) throw new Error("No stored charts found");
  const { file, raw, txCounts: storedCounts } = await backUp(keys);

  const outcomes = [...raw.values()].flatMap((row) => row.chartData);
  const pairs = outcomes.map((o) => getToken0Token1(o.outcomeId, o.collateral));
  const chunks = Array.from({ length: Math.ceil(pairs.length / 100) }, (_, i) => pairs.slice(i * 100, i * 100 + 100));
  const listed = (await readRow("deep_pm_pool_ids")).value.poolIds as string[];
  const poolIds = new Set(outcomes.flatMap((o) => o.poolHourDatas.map((row) => row.pool.id.toLowerCase())));
  const known = poolIds.size;
  if (!only) for (const id of listed) poolIds.add(id.toLowerCase());
  for (const ids of await Promise.all(chunks.map((chunk) => parallel(() => getPoolIds(chunk))))) for (const id of ids) poolIds.add(id.toLowerCase());

  const { realPoolIds, txCounts, byPair: volumes } = await getPoolVolumes([...poolIds]);
  // The index at times answers a list of pools short, without an error. Each market's stored count of
  // pool events, which only ever rises, says whether all of its pools are here.
  const short = [...raw.values()].filter((row) => {
    const { txCount } = sumMarketTotals(volumes, row.chartData.map((o) => o.outcomeId), row.chartData[0].collateral);
    return isStaleReading({ poolTxCount: storedCounts.get(getMarketChartSeriesKey(row.marketId, CHAIN_ID)) }, txCount);
  });
  if (short.length) throw new Error(`The index left out pools of ${short.length} markets, first ${short[0].marketId}. Run it again.`);
  console.log(`${known} pools with stored history, ${realPoolIds.length} pools in all`);
  const through = Math.floor(Date.now() / 1000);
  const { pools, behind } = await readPoolHistory(realPoolIds, 0, txCounts);
  if (behind.length) throw new Error(`${behind.length} pools were answered by an indexer that is behind. Run it again.`);
  console.log(`read ${pools.length} pools: ${pools.reduce((n, p) => n + p.swaps.length, 0)} trades, ${pools.reduce((n, p) => n + p.hours.length, 0)} hourly candles`);
  const byPair = indexByPair(pools);

  if (!write) mkdirSync(out, { recursive: true });
  const totals = { trades: 0, points: 0, pointsBefore: 0, bytes: 0 };
  const storeOne = async (rawKey: string) => {
    const stored = raw.get(rawKey)!;
    const fresh = stored.chartData.flatMap((o) =>
      chartOf(byPair, { marketId: o.marketId, tokens: [o.outcomeId], outcomes: [o.outcomeName], collateral: o.collateral }),
    );
    const { rows, chart } = await rebuilt(rawKey, fresh, through);
    const series = rows[1].value.series as { points: unknown[] }[];
    totals.trades += tradeKeys(chart).length;
    totals.points += series.reduce((n, s) => n + s.points.length, 0);
    totals.bytes += JSON.stringify(series).length;
    if (write) await writeRows(rows);
    else for (const row of rows) writeFileSync(`${out}/${row.key}.json`, JSON.stringify(row));
    return tradeKeys(fresh);
  };

  let left = [...raw.keys()];
  for (let round = 1; left.length; round++) {
    if (round > 3) throw new Error(`${left.length} markets were overwritten each time, first ${left[0]}. The saved copy is ${file}`);
    const read = await Promise.all(left.map((key) => parallel(async () => ({ key, trades: await storeOne(key) }))));
    console.log(`${write ? "stored" : "built"} ${read.length} markets`);
    if (!write) break;
    // Whatever the job wrote meanwhile, every trade read above has to be there
    const checked = await Promise.all(
      read.map(({ key, trades }) =>
        parallel(async () => {
          const [stored, line] = await Promise.all([readRow(key), readRow(seriesKeyOf(key))]);
          const there = new Set(tradeKeys((stored.value as Raw).chartData));
          // Both rows are written together with one time: a line of another time was put over this one
          const same = areTradePoints(line.value) && line.value.timestamp === stored.value.timestamp;
          return same && trades.every((trade) => there.has(trade)) ? undefined : key;
        }),
      ),
    );
    left = checked.filter((key): key is string => key !== undefined);
    console.log(left.length ? `${left.length} were written over by another run, storing them again` : "checked: every trade is stored");
  }
  console.log(`${totals.trades} trades kept, ${totals.points} points in the lines, ${(totals.bytes / 1e6).toFixed(1)} MB of lines`);
  if (!write) console.log(`Dry run: nothing was stored. The rows are in ${out}. Add --write to store them.`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
