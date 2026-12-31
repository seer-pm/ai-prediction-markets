import { useUnreadBalances } from "@/hooks/useUnreadBalances";
import { retryFailedReads } from "@/utils/retryReads";
import { ContestBar } from "@/components/contest/ContestBar";
import { ContestChart } from "@/components/contest/ContestChart";
import { ContestVolumeRefresh } from "@/components/contest/ContestVolumeRefresh";
import { balanceCell, diffCell, holdingsState, mineRows, targetCell, usePublishMine } from "@/components/contest/contestMine";
import { OldPricesNotice } from "@/components/contest/OldPricesNotice";
import { useContest } from "@/components/contest/contestState";
import { CsvFilePanel } from "@/components/predictions/CsvFilePanel";
import { ZcashTradingInterface } from "@/components/trade/ZcashTradingInterface";
import { Button, ErrorPanel, Panel } from "@/components/ui";
import { useCsvTrade } from "@/hooks/useCsvTrade";
import { useLocalStorage } from "@/hooks/useLocalStorage";
import { liveSeries, useMarketCharts } from "@/hooks/useMarketCharts";
import { useProcessZcashPredictions } from "@/hooks/useProcessZcashPredictions";
import { useRedeemZcash } from "@/hooks/useRedeemZcash";
import type { LeaderboardSubmission } from "@/hooks/useSubmitPredictions";
import { useSellZcashToCollateral } from "@/hooks/useSellZcashToCollateral";
import { useTokensBalances } from "@/hooks/useTokensBalances";
import { useTradeWalletStatus } from "@/hooks/useTradeWalletStatus";
import { useZcashMarketsData } from "@/hooks/useZcashMarketsData";
import { ZcashRow, ZcashTableData } from "@/types";
import { downloadCsv } from "@/utils/common";
import { tradeDisabledReason } from "@/utils/contest";
import { getContest } from "@/utils/contests";
import { parseZcashCSV } from "@/utils/csvParser";

import { balancesResolved, redeemAvailability } from "@/utils/redeem";
import { TOP_LEVEL_WITHDRAW_PHASES, mergeFirstSellCopy } from "@/utils/txPhases";
import { isZcashRowFundable } from "@/utils/zcashBudget";
import { YES_INDEX } from "@/utils/zcashMarkets";

// The ranking's legend wording (deep.js legend())
const ODDS_KEYS = { line: "market: YES price" };
import { sampleZcashRoundPredictions, ZCASH_ROUNDS, type ZcashRoundId } from "@/utils/zcashRounds";
import { MarketStatus } from "@seer-pm/sdk";
import { startTransition, useCallback, useMemo, useState } from "react";
import { Address } from "viem";
import { downloadSample, type SampleCsvConfig } from "@/utils/sampleCsv";
import { GenericCSVUpload } from "../GenericCSVUpload";
import { csvFormatOf } from "@/utils/csvFormats";
import { RedeemL2Interface } from "../trade/RedeemL2Interface";
import { SellAllTokensInterface } from "../trade/SellAllTokensInterface";
import { SkippedMarketsNotice } from "@/components/trade/SkippedMarketsNotice";

const NO_ROWS: ZcashTableData[] = [];

const sampleConfigOf = (roundId: ZcashRoundId): SampleCsvConfig => ({
  columns: [
    { key: "project", title: "project" },
    { key: "probability", title: "probability" },
  ],
  dataMapper: (row) => ({
    project: row.project,
    probability: row.probability,
  }),
  sampleData: sampleZcashRoundPredictions(roundId),
  filename: ZCASH_ROUNDS[roundId].sampleFilename,
});

/** Zcash Grants, Q3 2026: 37 proposals. */
export const ZcashMarkets = () => <ZcashGrantsMarkets roundId="zcash" />;

/** Zcash Grants Round 2, Q4 2026: 55 proposals. */
export const ZcashQ4Markets = () => <ZcashGrantsMarkets roundId="zcash-q4" />;

const ZcashGrantsMarkets = ({ roundId }: { roundId: ZcashRoundId }) => {
  const round = ZCASH_ROUNDS[roundId];
  const csvFormat = useMemo(() => csvFormatOf(roundId), [roundId]);
  const sampleConfig = useMemo(() => sampleConfigOf(roundId), [roundId]);
  const parseCsv = useCallback((text: string) => parseZcashCSV(text, roundId), [roundId]);
  const [predictions, setPredictions] = useLocalStorage<ZcashRow[]>(round.storageKey, []);
  const { finished } = useContest();
  const wallet = useTradeWalletStatus();
  const { account, tradeExecutor, canTrade } = wallet;
  const { isUnread } = useUnreadBalances(tradeExecutor);

  const [isSellAllDialogOpen, setIsSellAllDialogOpen] = useState(false);
  const [isUploadOpen, setIsUploadOpen] = useState(false);
  const csv = useCsvTrade({
    storageKey: round.storageKey,
    loadedCount: predictions.length,
    parseFn: parseCsv,
    onDataParsed: setPredictions,
  });
  const [isRedeemDialogOpen, setIsRedeemDialogOpen] = useState(false);

  const {
    data: tableData,
    isLoading,
    isLoadingBalances,
    error,
    prices,
    readRows,
    marketIdToProject,
  } = useProcessZcashPredictions(predictions, roundId);

  // The contest's volume figure sums every proposal's market; its refresh asks about all of them
  const chartMarketIds = useMemo(() => Object.keys(marketIdToProject), [marketIdToProject]);
  // Every proposal shares one chart, so they are fetched together rather than once each.
  const {
    data: charts,
    isLoading: isLoadingCharts,
    error: chartsError,
  } = useMarketCharts(chartMarketIds, finished);
  const chartData = useMemo(() => {
    if (!charts) return undefined;
    return Object.entries(marketIdToProject).flatMap(([marketId, project]) => {
      // Index 0 is YES — the number this pilot exists to publish.
      const series = liveSeries(charts[marketId.toLowerCase()], finished)?.[YES_INDEX];
      return series ? [{ ...series, outcomeName: project }] : [];
    });
  }, [charts, marketIdToProject, finished]);

  // The ranking's line per proposal: what the old table showed of yours (contest page only)
  const mine = useMemo(() => {
    const on = { account, hasPredictions: predictions.length > 0 };
    return mineRows(tableData, on, (r) => r.project, (r) => [
      targetCell(r.predictedProbability, on, "Your YES"),
      balanceCell(r.yesBalance, on, "YES"),
      balanceCell(r.noBalance, on, "NO"),
      diffCell(r.yesDifference, on, "Difference YES"),
    ]);
  }, [tableData, account, predictions.length]);
  usePublishMine(mine, holdingsState(
    wallet,
    isLoading || isLoadingBalances,
    tableData?.flatMap((r) => [r.yesBalance, r.noBalance]),
  ));

  // Raw market data for redeem scope (React Query dedupes with useProcessZcashPredictions).
  const { data: zcashMarketData } = useZcashMarketsData(roundId);

  const sellAll = useSellZcashToCollateral();
  const redeem = useRedeemZcash();

  const closedMarkets = useMemo(
    () =>
      (zcashMarketData?.markets ?? [])
        .filter((market) => market.marketStatus === MarketStatus.CLOSED)
        .map(({ id, wrappedTokens }) => ({ id, wrappedTokens })),
    [zcashMarketData?.markets],
  );

  // Every outcome token of every closed market, Invalid included — a proposal that resolves Invalid
  // (withdrawn, in Q3; one that cannot be matched to a ballot item, in both rounds) leaves that
  // token as the only one worth redeeming.
  const closedTokens = useMemo(
    () => closedMarkets.flatMap((market) => market.wrappedTokens),
    [closedMarkets],
  );
  const { data: closedBalances, isLoading: isLoadingClosedBalances } = useTokensBalances(
    tradeExecutor as Address,
    closedTokens,
  );

  const hasSellTokens = useMemo(
    () => !!tableData?.filter((row) => row.yesBalance || row.noBalance)?.length,
    [tableData],
  );

  // What this round sends to the leaderboard — from the trade dialog's "Leaderboard submit" and
  // from "Submit predictions" alike, so the two always send the same numbers. Only this contest's
  // own markets, which is also what the write endpoint accepts.
  const leaderboardSubmission = useMemo<LeaderboardSubmission>(() => {
    const allowed = new Set((getContest(roundId)?.marketIds ?? []).map((id) => id.toLowerCase()));
    return {
      contest: roundId,
      legs: (tableData ?? [])
        .filter(
          (row) =>
            row.predictedProbability !== null &&
            !!row.marketId &&
            allowed.has(row.marketId.toLowerCase()),
        )
        .map((row) => ({
          marketId: row.marketId,
          outcomeIndex: YES_INDEX,
          prediction: row.predictedProbability as number,
        })),
    };
  }, [roundId, tableData]);

  const hasRedeemable = useMemo(() => (closedBalances ?? []).some((b) => b > 0n), [closedBalances]);

  // Only a *confident* "nothing to claim" hides the button — see `@/utils/redeem`.
  const redeemState = redeemAvailability({
    hasRedeemable,
    isResolved:
      !isLoading &&
      !isLoadingBalances &&
      !!zcashMarketData &&
      balancesResolved(closedBalances, closedTokens),
  });

  // Same predicate the budget uses, so the button, the preflight count and the allocation cannot
  // disagree about which markets are in play.
  const tradableCount = useMemo(
    () => tableData?.filter(isZcashRowFundable).length ?? 0,
    [tableData],
  );

  // No pool exists on either side of any market. Pools were seeded on 2026-08-22, so this should
  // now be false; it stays because it is also what a re-seed window or a withdrawn pool set looks
  // like, and a table of "No pool" badges otherwise reads as a failure rather than a state.
  const hasNoLiquidity = useMemo(
    () =>
      !!tableData?.length &&
      tableData.every((row) => row.yesPrice === null && row.noPrice === null),
    [tableData],
  );

  const handleSellAll = useCallback(() => {
    if (!tableData || !tradeExecutor) return;
    sellAll.mutate({ tradeExecutor, tableData });
  }, [tableData, sellAll, tradeExecutor]);

  const exportMarketView = useCallback(() => {
    if (!tableData) return;
    downloadCsv(
      [
        { key: "project", title: "project" },
        { key: "probability", title: "probability" },
      ],
      // The market's own number, written in the format the upload expects: download it, edit the
      // rows you disagree with, upload it back.
      tableData.map((row) => ({
        project: row.project,
        probability: Number((row.yesPrice ?? 0).toFixed(4)),
      })),
      round.exportFilename,
    );
  }, [tableData, round.exportFilename]);

  const disabledReason =
    hasNoLiquidity && !isLoading
      ? "No liquidity has been seeded yet, so there is nothing to trade against."
      : tradeDisabledReason({
          hasPredictions: predictions.length > 0,
          hasDifferences: tradableCount > 0,
          isLoading,
        });

  // Before the data as well as after: a file can be loaded and checked meanwhile. The key keeps it the same
  // window when the figures fail and come back: a trade under way in it goes on
  const csvWindow = (
    <ZcashTradingInterface
      key="csv-window"
      csv={{
        ...csv,
        rows: predictions,
        storageKey: round.storageKey,
        filePanel: (
          <CsvFilePanel<ZcashRow>
            parseFn={parseCsv}
            onDataParsed={csv.load}
            storageKey={round.storageKey}
            loadedCount={predictions.length}
            problem={csv.problem}
            formatInfo={csvFormat}
            downloads={[
              { label: "CSV template", onClick: () => downloadSample(sampleConfig) },
              { label: "Market prices", onClick: exportMarketView, disabled: !tableData || hasNoLiquidity },
            ]}
            // A proposal this round doesn't have stops the whole file (parseZcashCSV), so none is unknown here
            check={{ one: "proposal", many: "proposals", total: round.markets.length, read: predictions.length, unknown: [] }}
            onClear={() => setPredictions([])}
          />
        ),
      }}
      blockedReason={disabledReason}
      leaderboardSubmission={leaderboardSubmission}
      open={csv.isOpen}
      onOpenChange={csv.onOpenChange}
      tradeExecutor={tradeExecutor}
      markets={tableData ?? NO_ROWS}
      isLoadingBalances={isLoadingBalances}
      prices={prices}
      readRows={readRows}
    />
  );

  if (error) {
    return (
      <>
        {csvWindow}
        <ErrorPanel className="dp-tab-failed" title="Market data could not be loaded" error={error} onRetry={retryFailedReads} />
      </>
    );
  }

  return (
    <>
      <ContestVolumeRefresh marketIds={chartMarketIds} />

      <ContestChart
        data={chartData}
        isLoading={isLoadingCharts}
        error={chartsError}
        onRetry={retryFailedReads}
        title="Approval odds over time"
        keys={ODDS_KEYS}
        description="Each line shows how likely the market thinks one proposal is to be approved (the YES price)."
      />

      {hasNoLiquidity && !finished && (
        <Panel tone="info" title="Not tradable yet">
          All {round.markets.length} markets are on Optimism, but there is no money in their pools yet, so there are no
          prices. You can upload your predictions now. Prices and trading start when the pools have money.
        </Panel>
      )}

      <ContestBar
        predictionCount={predictions.length}
        onUpload={() => startTransition(() => setIsUploadOpen(true))}
        onClear={() => startTransition(() => setPredictions([]))}
        onExport={exportMarketView}
        exportDisabled={!tableData || hasNoLiquidity}
        exportLabel="Export market view"
        notice={!finished && <OldPricesNotice {...prices} />}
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
            </>
          )
        }
      />

      <GenericCSVUpload<ZcashRow>
        storageKey={round.storageKey}
        loadedCount={predictions.length}
        open={isUploadOpen}
        onOpenChange={setIsUploadOpen}
        onDataParsed={setPredictions}
        parseFn={parseCsv}
        formatInfo={csvFormat}
        sampleConfig={sampleConfig}
      />

      {csvWindow}

      <SellAllTokensInterface
        open={isSellAllDialogOpen}
        onOpenChange={setIsSellAllDialogOpen}
        {...mergeFirstSellCopy("YES and NO")}
        phases={TOP_LEVEL_WITHDRAW_PHASES}
        isError={sellAll.isError}
        error={sellAll.error}
        isPending={sellAll.isPending}
        isSuccess={sellAll.isSuccess}
        progress={sellAll.progress}
        reset={sellAll.reset}
        onSellAll={handleSellAll}
        isLoading={isLoading || isLoadingBalances}
        hasTokens={hasSellTokens}
        runNotice={
          sellAll.data && (
            <SkippedMarketsNotice
              markets={sellAll.data.skippedMarkets}
              prunedCalls={sellAll.data.prunedCalls}
              notSold={sellAll.data.notSold}
              tooLarge={sellAll.data.tooLarge}
              whileUnsold={finished ? undefined : "A smaller part may still sell now: pick the project on this page, then Sell."}
              retry="Those positions are still in your wallet. Run Sell all again to sell them."
            />
          )
        }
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
        onRedeem={() => tradeExecutor && redeem.mutate({ tradeExecutor, markets: closedMarkets })}
        isLoading={isLoading || isLoadingBalances || isLoadingClosedBalances}
        hasRedeemable={hasRedeemable}
      />
    </>
  );
};
