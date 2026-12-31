import { useUnreadBalances } from "@/hooks/useUnreadBalances";
import { retryFailedReads } from "@/utils/retryReads";
import { ContestBar } from "@/components/contest/ContestBar";
import { ContestChart } from "@/components/contest/ContestChart";
import { ContestVolumeRefresh } from "@/components/contest/ContestVolumeRefresh";
import { balanceCell, diffCell, mineRows, targetCell, usePublishMine } from "@/components/contest/contestMine";
import { useContest } from "@/components/contest/contestState";
import { tradeDisabledReason } from "@/utils/contest";
import { balancesResolved, redeemAvailability } from "@/utils/redeem";
import { Button, ErrorPanel } from "@/components/ui";
import { useLocalStorage } from "@/hooks/useLocalStorage";
import { useOctantMarketsData } from "@/hooks/useOctantMarketsData";
import { useProcessOctantPredictions } from "@/hooks/useProcessOctantPredictions";
import { useRedeemOctant } from "@/hooks/useRedeemOctant";
import { useSellOctantToCollateral } from "@/hooks/useSellOctantToCollateral";
import { useTokensBalances } from "@/hooks/useTokensBalances";
import { useTradeWalletStatus } from "@/hooks/useTradeWalletStatus";
import { OctantRow } from "@/types";
import { downloadCsv } from "@/utils/common";
import { OCTANT_MARKET_ID } from "@/utils/constants";
import { liveSeries, useMarketChart } from "@/hooks/useMarketCharts";
import { parseOctantCSV } from "@/utils/csvParser";
import { formatPercent, formatSignedPercent } from "@/utils/format";
import { sampleOctantPredictions } from "@/utils/sampleOctantPredictions";
import { MarketStatus } from "@seer-pm/sdk";
import { startTransition, useCallback, useMemo, useState } from "react";
import { Address } from "viem";
import { GenericCSVUpload } from "../GenericCSVUpload";
import type { CSVFormatInfo } from "../GenericCSVUpload";
import type { SampleCsvConfig } from "@/utils/sampleCsv";
import { OctantTradingInterface } from "../trade/OctantTradingInterface";
import { RedeemL2Interface } from "../trade/RedeemL2Interface";
import { SellAllTokensInterface } from "../trade/SellAllTokensInterface";

/** What the volume figure covers, for the refresh control. Module-level to keep it referentially stable. */
const OCTANT_VOLUME_MARKETS = [OCTANT_MARKET_ID];
// The ranking's legend wording (deep.js legend())
const WEIGHT_KEYS = { line: "market weight" };
// Module scope so the memoised chart isn't handed a new function each render.
const formatOctantShare = (value: number) => `${formatPercent(value * 100)}%`;

const OCTANT_CSV_FORMAT: CSVFormatInfo = {
  headers: "project,percent",
  exampleRows: ["Protocol Guild,13.27", "Solidity,12.58"],
  description: "One row per project: its name, and the share of the round you predict (0–100).",
  valueColumn: "percent",
};

const OCTANT_SAMPLE_CONFIG: SampleCsvConfig = {
  columns: [
    { key: "project", title: "project" },
    { key: "percent", title: "percent" },
  ],
  dataMapper: (row) => ({ project: row.project, percent: row.percent }),
  sampleData: sampleOctantPredictions,
  filename: "octant-predictions",
};

export const OctantMarkets = () => {
  const [predictions, setPredictions] = useLocalStorage<OctantRow[]>("octant-default", []);
  const { finished } = useContest();
  const { account, tradeExecutor, canTrade } = useTradeWalletStatus();
  const { isUnread } = useUnreadBalances(tradeExecutor);

  const [isSellAllDialogOpen, setIsSellAllDialogOpen] = useState(false);
  const [isTradeDialogOpen, setIsTradeDialogOpen] = useState(false);
  const [isCsvDialogOpen, setIsCsvDialogOpen] = useState(false);
  const [isRedeemDialogOpen, setIsRedeemDialogOpen] = useState(false);

  const {
    data: tableData,
    isLoading,
    isLoadingBalances,
    error,
  } = useProcessOctantPredictions(predictions);

  const sellAll = useSellOctantToCollateral();
  const redeem = useRedeemOctant();

  // Redeem needs the outcome tokens in outcome order — `tableData` is sorted by
  // price, so the row index no longer matches the on-chain outcome index.
  // React Query dedupes both of these with useProcessOctantPredictions.
  const { data: octantMarketData } = useOctantMarketsData();
  const wrappedTokens = useMemo(
    () => (octantMarketData?.wrappedTokens ?? []) as Address[],
    [octantMarketData?.wrappedTokens],
  );
  const { data: outcomeBalances, isLoading: isLoadingOutcomeBalances } = useTokensBalances(
    tradeExecutor as Address,
    wrappedTokens,
  );

  const hasRedeemable = useMemo(
    () =>
      octantMarketData?.marketStatus === MarketStatus.CLOSED &&
      (outcomeBalances ?? []).some((b) => b > 0n),
    [octantMarketData?.marketStatus, outcomeBalances],
  );

  // Only a *confident* "nothing to claim" hides the button — see `@/utils/redeem`.
  const redeemState = redeemAvailability({
    hasRedeemable,
    isResolved:
      !isLoading &&
      !isLoadingBalances &&
      octantMarketData?.marketStatus !== undefined &&
      balancesResolved(outcomeBalances, wrappedTokens),
  });

  // The ranking's line per project: what the old table showed of yours, in percent as it did
  const mine = useMemo(() => {
    const on = { account, hasPredictions: predictions.length > 0 };
    return mineRows(tableData, on, (r) => r.repo, (r) => [
      targetCell(r.predictedWeight, on, "Your target", (v) => `${formatPercent(v * 100)}%`),
      balanceCell(r.balance, on),
      diffCell(r.difference, on, "Difference", (v) => `${formatSignedPercent(v * 100)} pts`),
    ]);
  }, [tableData, account, predictions.length]);
  usePublishMine(mine);

  // Its own query, so the ranking need not wait on the price history — see `useMarketCharts`.
  const {
    data: chart,
    isLoading: isLoadingChart,
    error: chartError,
  } = useMarketChart(OCTANT_MARKET_ID, finished);
  const chartData = useMemo(
    () => liveSeries(chart, finished)?.filter((x) => !x.outcomeName.toLowerCase().includes("invalid result")),
    [chart, finished],
  );

  const tradableCount = useMemo(
    () => tableData?.filter((row) => row.difference).length ?? 0,
    [tableData],
  );

  const hasSellTokens = useMemo(
    () => !!tableData?.filter((x) => x.currentPrice && x.balance)?.length,
    [tableData],
  );

  const handleSellAll = useCallback(() => {
    if (!tableData || !tradeExecutor) return;
    sellAll.mutate({ tradeExecutor, tableData });
  }, [tableData, sellAll, tradeExecutor]);

  const exportWeight = useCallback(() => {
    if (!tableData) return;
    downloadCsv(
      [
        { key: "project", title: "project" },
        { key: "percent", title: "percent" },
      ],
      tableData
        .filter((row) => !row.repo.includes("Invalid result"))
        .map((row) => ({ project: row.repo, percent: (row.currentPrice ?? 0) * 100 })),
      "octant-weights",
    );
  }, [tableData]);

  if (error) {
    return <ErrorPanel className="dp-tab-failed" title="Market data could not be loaded" error={error} onRetry={retryFailedReads} />;
  }

  const disabledReason = tradeDisabledReason({
    hasPredictions: predictions.length > 0,
    hasDifferences: tradableCount > 0,
    isLoading,
  });

  return (
    <>
      <ContestVolumeRefresh marketIds={OCTANT_VOLUME_MARKETS} />

      <ContestChart
        data={chartData}
        isLoading={isLoadingChart}
        error={chartError}
        onRetry={retryFailedReads}
        keys={WEIGHT_KEYS}
        title="Project funding share over time"
        formatValue={formatOctantShare}
      />

      <ContestBar
        predictionCount={predictions.length}
        onUpload={() => startTransition(() => setIsCsvDialogOpen(true))}
        onClear={() => startTransition(() => setPredictions([]))}
        onExport={exportWeight}
        exportDisabled={!tableData}
        actions={
          canTrade && (
            <>
              {/* Trading stops with the contest; claiming what you already hold does not. */}
              {!finished && (
                <Button
                  size="sm"
                  onClick={() => startTransition(() => setIsSellAllDialogOpen(true))}
                  disabled={!hasSellTokens && !isUnread}
                  disabledReason={!hasSellTokens && !isUnread ? "You hold no outcome tokens here." : undefined}
                >
                  Sell all positions
                </Button>
              )}
              {redeemState === "some" && (
                <Button
                  size="sm"
                  variant="success"
                  onClick={() => startTransition(() => setIsRedeemDialogOpen(true))}
                  disabled={!account}
                >
                  Redeem to sUSDS
                </Button>
              )}
              {!finished && (
                <Button
                  size="sm"
                  variant="primary"
                  onClick={() => startTransition(() => setIsTradeDialogOpen(true))}
                  disabled={!!disabledReason || !account}
                  disabledReason={disabledReason}
                >
                  Start trading
                </Button>
              )}
            </>
          )
        }
      />

      <GenericCSVUpload<OctantRow>
        storageKey={"octant-default"}
        loadedCount={predictions.length}
        open={isCsvDialogOpen}
        onOpenChange={setIsCsvDialogOpen}
        onDataParsed={setPredictions}
        parseFn={parseOctantCSV}
        formatInfo={OCTANT_CSV_FORMAT}
        sampleConfig={OCTANT_SAMPLE_CONFIG}
      />

      {tradeExecutor && tableData && (
        <OctantTradingInterface
          open={isTradeDialogOpen}
          onOpenChange={setIsTradeDialogOpen}
          tradeExecutor={tradeExecutor}
          rows={tableData}
          isLoadingBalances={isLoadingBalances}
        />
      )}

      <SellAllTokensInterface
        open={isSellAllDialogOpen}
        onOpenChange={setIsSellAllDialogOpen}
        isError={sellAll.isError}
        error={sellAll.error}
        isPending={sellAll.isPending}
        isSuccess={sellAll.isSuccess}
        progress={sellAll.progress}
        reset={sellAll.reset}
        onSellAll={handleSellAll}
        isLoading={isLoading || isLoadingBalances}
        hasTokens={hasSellTokens}
      />

      <RedeemL2Interface
        open={isRedeemDialogOpen}
        onOpenChange={setIsRedeemDialogOpen}
        isError={redeem.isError}
        error={redeem.error}
        isPending={redeem.isPending}
        isSuccess={redeem.isSuccess}
        progress={redeem.progress}
        reset={redeem.reset}
        onRedeem={() =>
          tradeExecutor && redeem.mutate({ tradeExecutor, wrappedTokens })
        }
        isLoading={isLoading || isLoadingBalances || isLoadingOutcomeBalances}
        hasRedeemable={hasRedeemable}
      />
    </>
  );
};
