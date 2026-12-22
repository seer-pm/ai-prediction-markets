/**
 * Reads one market's last trades from the index again and puts its stored chart right.
 *
 * The 15-minute job only re-reads the last six hours, so a price it stored wrongly stays until the
 * market trades again. This reads the market's pools over the week the chart keeps single trades for,
 * merges them the way the job does (what was read now wins), and writes that market's two rows: the
 * candles (`market_chart_hour_data_*`) and the line (`market_chart_series_*`). Volume, liquidity, the
 * job's cursor and every other market are left as they are.
 *
 *   npm run reread:chart -- --market 0x…            shows what would change, writes nothing
 *   npm run reread:chart -- --market 0x… --write    saves both rows to chart-backups/, then writes
 *
 * Start it between two runs of the job (they start at :00, :15, :30 and :45 and take 2 to 3 minutes),
 * so that the job is not writing the same rows.
 */
import type { ChartWithMarketData } from "@/types";
import { getToken0Token1 } from "@/utils/common";
import { CHAIN_ID } from "@/utils/constants";
import { createClient } from "@supabase/supabase-js";
import { mkdirSync, writeFileSync } from "node:fs";
import { buildChartSeries, getMarketChartSeriesKey } from "../netlify/functions/utils/buildChartSeries";
import { getChartData, getPoolIds } from "../netlify/functions/utils/getChartData";
import { mergeCandles, SUB_HOUR_RETENTION_SECONDS } from "../netlify/functions/utils/mergeCandles";
import { poolPairKey } from "../netlify/functions/utils/poolVolumes";

const args = process.argv.slice(2);
const market = args[args.indexOf("--market") + 1]?.toLowerCase();
const write = args.includes("--write");
if (!args.includes("--market") || !/^0x[0-9a-f]{40}$/.test(market)) {
  console.error("Usage: npm run reread:chart -- --market 0x… [--write]");
  process.exit(1);
}

const supabase = createClient(process.env.SUPABASE_PROJECT_URL!, process.env.SUPABASE_API_KEY!);

async function main() {
  // The candles' key keeps whatever casing its writer used, hence the case-blind match
  const { data: rows, error } = await supabase
    .from("key_value")
    .select("key,value")
    .or(`key.ilike.market_chart_hour_data_${market}_${CHAIN_ID}_deep_pm,key.eq.${getMarketChartSeriesKey(market, CHAIN_ID)}`);
  if (error) throw error;
  const raw = rows.find((row) => row.key.startsWith("market_chart_hour_data_"));
  const line = rows.find((row) => row.key.startsWith("market_chart_series_"));
  if (rows.length !== 2 || !raw || !line) throw new Error(`Expected this market's two rows, found ${rows.length}`);

  const stored = raw.value.chartData as ChartWithMarketData;
  const through = Math.floor(Date.now() / 1000);
  const poolIds = await getPoolIds(stored.map((o) => getToken0Token1(o.outcomeId, o.collateral)));
  const { chartData } = await getChartData(poolIds, through - SUB_HOUR_RETENTION_SECONDS);
  const merged = stored.map((outcome) => ({
    ...outcome,
    poolHourDatas: mergeCandles(
      outcome.poolHourDatas,
      chartData.filter(
        (row) =>
          `${row.pool.token0.id}_${row.pool.token1.id}`.toLowerCase() === poolPairKey(outcome.outcomeId, outcome.collateral),
      ),
      through,
    ),
  }));
  const series = buildChartSeries(merged);

  console.log(`${market}: ${poolIds.length} pools, ${chartData.length} rows read again`);
  const before = line.value.series as typeof series;
  series.forEach((s, i) =>
    console.log(`  ${s.outcomeName}: latest price ${before[i]?.lastPrice} -> ${s.lastPrice}, points ${before[i]?.points.length} -> ${s.points.length}`),
  );
  if (!chartData.length) throw new Error("The index returned nothing for this week: nothing to correct from");
  if (!write) return console.log("Dry run: nothing was written. Add --write to store it.");

  mkdirSync("chart-backups", { recursive: true });
  const file = `chart-backups/${market}-${through}.json`;
  writeFileSync(file, JSON.stringify(rows));
  console.log(`both rows saved to ${file}`);

  const timestamp = Date.now();
  const { error: writeError } = await supabase.from("key_value").upsert(
    [
      { key: raw.key, value: { ...raw.value, chartData: merged, timestamp } },
      { key: line.key, value: { ...line.value, series, timestamp } },
    ],
    { onConflict: "key" },
  );
  if (writeError) throw writeError;
  console.log("written");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
