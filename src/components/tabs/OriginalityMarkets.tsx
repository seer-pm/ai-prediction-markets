import { retryFailedReads } from "@/utils/retryReads";
import { ContestBar } from "@/components/contest/ContestBar";
import { ContestChart } from "@/components/contest/ContestChart";
import { ContestVolumeRefresh } from "@/components/contest/ContestVolumeRefresh";
import { balanceCell, diffCell, holdingsState, mineRows, targetCell, usePublishMine } from "@/components/contest/contestMine";
import { OldPricesNotice } from "@/components/contest/OldPricesNotice";
import { useContest } from "@/components/contest/contestState";
import { tradeDisabledReason } from "@/utils/contest";
import { balancesResolved, redeemAvailability } from "@/utils/redeem";
import { WITHDRAW_PHASES, mergeFirstSellCopy } from "@/utils/txPhases";
import { CsvFilePanel } from "@/components/predictions/CsvFilePanel";
import { OriginalityTradingInterface } from "@/components/trade/OriginalityTradingInterface";
import { Button, Card, ErrorPanel, Unread, Wait } from "@/components/ui";
import { useCsvTrade } from "@/hooks/useCsvTrade";
import { useLocalStorage } from "@/hooks/useLocalStorage";
import { liveSeries, useMarketCharts } from "@/hooks/useMarketCharts";
import { useOriginalityMarketsData } from "@/hooks/useOriginalityMarketsData";
import { useProcessOriginalityPredictions } from "@/hooks/useProcessOriginalityPredictions";
import { useRedeemOriginality } from "@/hooks/useRedeemOriginality";
import { useSellToCollateral } from "@/hooks/useSellToCollateral";
import type { LeaderboardSubmission } from "@/hooks/useSubmitPredictions";
import { useTokensBalances } from "@/hooks/useTokensBalances";
import { useTradeWalletStatus } from "@/hooks/useTradeWalletStatus";
import { useUnreadBalances } from "@/hooks/useUnreadBalances";
import { OriginalityRow, OriginalityTableData } from "@/types";
import { downloadCsv, minBigIntArray } from "@/utils/common";
import { getContest } from "@/utils/contests";
import { parseOriginalityCSV } from "@/utils/csvParser";
import { originalityPredictionLegs } from "@/utils/originalitySubmission";
import {
  ORIGINALITY_ROUND_2,
  ORIGINALITY_ROUND_3,
  ORIGINALITY_ROUND_3_INCORRECT,
  OriginalityRound,
} from "@/utils/originalityRounds";

import { sampleOriginalityPredictions } from "@/utils/sampleOriginalityPredictions";
import { MarketStatus } from "@seer-pm/sdk";
import { startTransition, useCallback, useMemo, useState } from "react";
import { Address } from "viem";
import { downloadSample, type SampleCsvConfig } from "@/utils/sampleCsv";
import { GenericCSVUpload } from "../GenericCSVUpload";
import { ORIGINALITY_CSV_FORMAT } from "@/utils/csvFormats";
import { RedeemL2Interface } from "../trade/RedeemL2Interface";
import { SellAllTokensInterface } from "../trade/SellAllTokensInterface";
import { SkippedMarketsNotice } from "../trade/SkippedMarketsNotice";

const NO_ROWS: OriginalityTableData[] = [];

const ORIGINALITY_SAMPLE_CONFIG: SampleCsvConfig = {
  columns: [
    { key: "repo", title: "repo" },
    { key: "originality", title: "originality" },
  ],
  dataMapper: (row) => ({ repo: row.repo, originality: row.originality }),
  sampleData: sampleOriginalityPredictions,
  filename: "originality-predictions",
};

// The ranking's legend wording (deep.js legend()), so the chart and the list read alike
const ORIGINALITY_KEYS = { line: "original (UP price)", pair: "dependencies (DOWN price)" };

export const OriginalityMarkets = ({ round = ORIGINALITY_ROUND_2 }: { round?: OriginalityRound }) => {
  const [predictions, setPredictions] = useLocalStorage<OriginalityRow[]>(
    round.predictionsStorageKey,
    [],
  );
  const { finished } = useContest();
  const wallet = useTradeWalletStatus();
  const { isUnread, readAgain } = useUnreadBalances(wallet.tradeExecutor);
  const { account, tradeExecutor, canTrade, isCreated, isUseOldWallet } = wallet;

  const [isSellAllDialogOpen, setIsSellAllDialogOpen] = useState(false);
  const [isUploadOpen, setIsUploadOpen] = useState(false);
  const [isRedeemDialogOpen, setIsRedeemDialogOpen] = useState(false);

  const {
    data: tableData,
    isLoading,
    isLoadingBalances,
    error,
    prices,
    readRows,
    marketIdToRepo,
    unknownRepos,
    readCount,
  } = useProcessOriginalityPredictions(predictions, round);
  const csv = useCsvTrade({
    storageKey: round.predictionsStorageKey,
    loadedCount: readCount,
    parseFn: parseOriginalityCSV,
    onDataParsed: setPredictions,
  });

  // What this round sends to the leaderboard — from the trade dialog's "Leaderboard submit" and from
  // "Submit predictions" alike, so the two always send the same numbers. Checked against the
  // contest's own market list, which is also what the write endpoint accepts.
  const leaderboardSubmission = useMemo<LeaderboardSubmission | undefined>(() => {
    if (!round.submissionContest) return undefined;
    const marketIds = getContest(round.submissionContest)?.marketIds ?? [];
    return {
      contest: round.submissionContest,
      legs: originalityPredictionLegs(tableData ?? [], marketIds),
    };
  }, [round.submissionContest, tableData]);

  // The contest's volume figure sums every child market; its refresh asks about all of them
  const chartMarketIds = useMemo(() => Object.keys(marketIdToRepo), [marketIdToRepo]);
  // One chart, one line per repository — so every child market is needed at once, and the batch
  // endpoint fetches them in a single request rather than one per repository. The withdraw-only
  // view draws no chart, so it asks for none.
  const {
    data: charts,
    isLoading: isLoadingCharts,
    error: chartsError,
  } = useMarketCharts(round.incorrect ? undefined : chartMarketIds, finished);
  const chartData = useMemo(() => {
    if (!charts) return undefined;
    return Object.entries(marketIdToRepo).flatMap(([marketId, repo]) => {
      // Outcome 0 is DOWN, 1 is UP: the line is UP (original), its pair DOWN (dependencies)
      const all = liveSeries(charts[marketId.toLowerCase()], finished);
      const up = all?.[1];
      return up ? [{ ...up, outcomeName: repo, pair: all?.[0] }] : [];
    });
  }, [charts, marketIdToRepo, finished]);

  // The ranking's line per repository: what the old table showed of yours (contest page only)
  const mine = useMemo(
    () =>
      mineRows(tableData, { account, hasPredictions: predictions.length > 0 }, (r) => r.repo, (r) => [
        targetCell(r.predictedOriginality, { account, hasPredictions: predictions.length > 0 }),
        balanceCell(r.upBalance, { account, hasPredictions: false }, "UP"),
        balanceCell(r.downBalance, { account, hasPredictions: false }, "DOWN"),
        diffCell(r.upDifference, { account, hasPredictions: predictions.length > 0 }, "Difference UP"),
      ]),
    [tableData, account, predictions.length],
  );
  const holdings = holdingsState(
    wallet,
    isLoading || isLoadingBalances,
    tableData?.flatMap((r) => [r.upBalance, r.downBalance]),
  );
  usePublishMine(round.incorrect ? null : mine, round.incorrect ? "off" : holdings);

  // Raw market data for withdraw (React Query will deduplicate with useProcessOriginalityPredictions)
  const { data: originalityMarketData } = useOriginalityMarketsData(round);

  const sellAll = useSellToCollateral();
  const redeem = useRedeemOriginality();

  const closedMarkets = useMemo(
    () =>
      (originalityMarketData?.markets ?? [])
        .filter((m) => m.marketStatus === MarketStatus.CLOSED)
        .map(({ id, collateralToken, wrappedTokens }) => ({ id, collateralToken, wrappedTokens })),
    [originalityMarketData?.markets],
  );

  // Conditional tokens for every closed market — used to detect redeemable
  // balances independently of the per-repo deduped `tableData`, which can
  // drop a closed market's row in favor of an active market for the same repo.
  const closedTokens = useMemo(() => closedMarkets.flatMap((m) => m.wrappedTokens), [closedMarkets]);
  const { data: closedBalances, isLoading: isLoadingClosedBalances } = useTokensBalances(
    tradeExecutor as Address,
    closedTokens,
  );

  // Parent market outcome tokens — redeemable independently of closedTokens when
  // phase 1 (conditional → parent) already ran but phase 2 (parent → sUSDS) hasn't.
  const parentTokens = useMemo(
    () => originalityMarketData?.parentWrappedTokens ?? [],
    [originalityMarketData?.parentWrappedTokens],
  );
  // Only once the parent itself has settled. Minting leaves parent tokens in the wallet — the
  // Invalid leg is never traded — so before that a balance here is an open position, not a claim,
  // and redeeming it reverts.
  const isParentClosed = originalityMarketData?.parentMarketStatus === MarketStatus.CLOSED;
  const redeemableParentTokens = useMemo(
    () => (isParentClosed ? parentTokens : []),
    [isParentClosed, parentTokens],
  );
  const { data: parentBalances, isLoading: isLoadingParentBalances } = useTokensBalances(
    tradeExecutor as Address,
    redeemableParentTokens,
  );

  // The settled markets of the middle level, where the round has one. Their tokens are held
  // outright as well as paid out by a closed repo market: a mint leaves each middle market's
  // Invalid token, and any repo token a trade did not spend.
  const settledMiddleMarkets = useMemo(() => {
    const settled = new Set(
      (originalityMarketData?.middleMarkets ?? [])
        .filter((market) => market.payoutReported)
        .map((market) => market.id.toLowerCase()),
    );
    return (round.middleMarkets ?? []).filter((market) => settled.has(market.marketId.toLowerCase()));
  }, [originalityMarketData?.middleMarkets, round.middleMarkets]);
  const middleTokens = useMemo(
    () => settledMiddleMarkets.flatMap((market) => [...market.wrappedTokens]),
    [settledMiddleMarkets],
  );
  const { data: middleBalances, isLoading: isLoadingMiddleBalances } = useTokensBalances(
    tradeExecutor as Address,
    middleTokens,
  );

  // Besides traded UP/DOWN, Sell all merges complete sets: per middle market (its repo tokens and
  // its Invalid) and at the parent (the bundle tokens, or round 2's repo tokens, and the parent's
  // Invalid). These are the same sets, read the same way, as its closing merges. A run that stops
  // after minting leaves exactly a parent set, and while the parent is open this button is the only
  // way back to sUSDS — it used to count neither, and stayed disabled over the user's sUSDS.
  const parentSetTokens = useMemo(
    () => [
      ...(round.middleMarkets?.length
        ? round.middleMarkets.map((middle) => middle.collateralToken)
        : [
            ...new Map(
              (tableData ?? []).map((x) => [x.collateralToken.toLowerCase(), x.collateralToken]),
            ).values(),
          ]),
      round.parentInvalidToken,
    ],
    [round.middleMarkets, round.parentInvalidToken, tableData],
  );
  const middleSetTokens = useMemo(
    () => (round.middleMarkets ?? []).flatMap((middle) => [...middle.wrappedTokens]),
    [round.middleMarkets],
  );
  const { data: parentSetBalances, isLoading: isLoadingParentSet } = useTokensBalances(
    tradeExecutor as Address,
    parentSetTokens,
  );
  const { data: middleSetBalances, isLoading: isLoadingMiddleSet } = useTokensBalances(
    tradeExecutor as Address,
    middleSetTokens,
  );
  const isLoadingSellBalances = isLoadingParentSet || isLoadingMiddleSet;
  const hasMergeAmount = useMemo(() => {
    // A failed read comes back as []; the length checks keep it from reading as a set.
    if (
      parentSetBalances?.length === parentSetTokens.length &&
      minBigIntArray(parentSetBalances) > 0n
    ) {
      return true;
    }
    if (!middleSetTokens.length || middleSetBalances?.length !== middleSetTokens.length) {
      return false;
    }
    let offset = 0;
    return (round.middleMarkets ?? []).some((middle) => {
      const set = middleSetBalances.slice(offset, (offset += middle.wrappedTokens.length));
      return minBigIntArray(set) > 0n;
    });
  }, [parentSetBalances, parentSetTokens, middleSetBalances, middleSetTokens, round.middleMarkets]);
  const hasSellTokens = useMemo(
    () => !!tableData?.filter((x) => x.upBalance || x.downBalance)?.length || hasMergeAmount,
    [tableData, hasMergeAmount],
  );

  const hasRedeemable = useMemo(
    () =>
      (closedBalances ?? []).some((b) => b > 0n) ||
      (middleBalances ?? []).some((b) => b > 0n) ||
      (parentBalances ?? []).some((b) => b > 0n),
    [closedBalances, middleBalances, parentBalances],
  );

  // Only a *confident* "nothing to claim" hides the button — see `@/utils/redeem`.
  const redeemState = redeemAvailability({
    hasRedeemable,
    isResolved:
      !isLoading &&
      !isLoadingBalances &&
      !!originalityMarketData &&
      balancesResolved(closedBalances, closedTokens) &&
      balancesResolved(middleBalances, middleTokens) &&
      balancesResolved(parentBalances, redeemableParentTokens),
  });

  const tradableCount = useMemo(
    () => tableData?.filter((row) => row.upDifference || row.downDifference).length ?? 0,
    [tableData],
  );

  const handleSellAll = useCallback(() => {
    if (!tableData || !tradeExecutor) return;
    sellAll.mutate({
      tradeExecutor,
      tableData,
      parentMarketId: round.parentMarketId,
      parentInvalidToken: round.parentInvalidToken,
      middleMarkets: round.middleMarkets,
    });
  }, [tableData, sellAll, tradeExecutor, round]);

  const exportWeight = useCallback(() => {
    if (!tableData) return;
    downloadCsv(
      [
        { key: "repo", title: "repo" },
        { key: "originality", title: "originality" },
      ],
      tableData
        .filter((row) => !row.repo.includes("Invalid result"))
        .map((row) => ({ repo: row.repo, originality: row.upPrice ?? 0 })),
      "originality-weights",
    );
  }, [tableData]);

  const disabledReason = tradeDisabledReason({
    hasPredictions: readCount > 0,
    hasDifferences: tradableCount > 0,
    isLoading,
  });

  // Before the data as well as after: a file can be loaded and checked meanwhile. The key keeps it the same
  // window when the figures fail and come back: a trade under way in it goes on
  const csvWindow = (
    <OriginalityTradingInterface
      key="csv-window"
      csv={{
        ...csv,
        rows: predictions,
        storageKey: round.predictionsStorageKey,
        filePanel: (
          <CsvFilePanel<OriginalityRow>
            parseFn={parseOriginalityCSV}
            onDataParsed={csv.load}
            storageKey={round.predictionsStorageKey}
            loadedCount={predictions.length}
            problem={csv.problem}
            formatInfo={ORIGINALITY_CSV_FORMAT}
            downloads={[
              { label: "CSV template", onClick: () => downloadSample(ORIGINALITY_SAMPLE_CONFIG) },
              { label: "Market prices", onClick: exportWeight, disabled: !tableData },
            ]}
            check={{
              one: "repository",
              many: "repositories",
              total: tableData?.length ?? 0,
              read: readCount,
              unknown: unknownRepos,
            }}
            onClear={() => setPredictions([])}
          />
        ),
      }}
      blockedReason={disabledReason}
      open={csv.isOpen}
      onOpenChange={csv.onOpenChange}
      tradeExecutor={tradeExecutor}
      markets={tableData ?? NO_ROWS}
      isLoadingBalances={isLoadingBalances}
      prices={prices}
      readRows={readRows}
      parentMarketId={round.parentMarketId}
      parentInvalidToken={round.parentInvalidToken}
      middleMarkets={round.middleMarkets}
      leaderboardSubmission={leaderboardSubmission}
    />
  );

  if (error) {
    return (
      <>
        {!round.incorrect && csvWindow}
        <ErrorPanel className="dp-tab-failed" title="Market data could not be loaded" error={error} onRetry={retryFailedReads} />
      </>
    );
  }

  // Rendered at two sites below (the normal bar and the deprecated-wallet one), so the
  // "nothing to claim" guard lives on the element rather than at either call site.
  const redeemButton = redeemState === "some" && (
    <Button
      size="sm"
      variant="success"
      onClick={() => startTransition(() => setIsRedeemDialogOpen(true))}
      disabled={!account}
    >
      Redeem to sUSDS
    </Button>
  );

  // Every round's way out merges matched UP and DOWN tokens back at full value and sells only the
  // rest: putting both sides of every pair into the pools returned about a third as much on the
  // incorrect set. There it is the only action left, so it is named for what it is, a withdraw.
  const sellAllButton = (
    <Button
      size="sm"
      onClick={() => startTransition(() => setIsSellAllDialogOpen(true))}
      disabled={!hasSellTokens && !isUnread}
      disabledReason={!hasSellTokens && !isUnread ? "You hold no outcome tokens here." : undefined}
    >
      {round.incorrect ? "Withdraw" : "Sell all positions"}
    </Button>
  );

  const sellAllDialog = (
    <SellAllTokensInterface
      open={isSellAllDialogOpen}
      onOpenChange={setIsSellAllDialogOpen}
      {...(round.incorrect && { title: "Withdraw", confirmLabel: "Withdraw" })}
      {...mergeFirstSellCopy("UP and DOWN")}
      phases={WITHDRAW_PHASES}
      isError={sellAll.isError}
      error={sellAll.error}
      isPending={sellAll.isPending}
      isSuccess={sellAll.isSuccess}
      progress={sellAll.progress}
      reset={sellAll.reset}
      onSellAll={handleSellAll}
      isLoading={isLoadingSellBalances || isLoading || isLoadingBalances}
      hasTokens={hasSellTokens}
      runNotice={
        sellAll.data && (
          <SkippedMarketsNotice
            markets={sellAll.data.skippedMarkets}
            prunedCalls={sellAll.data.prunedCalls}
            notSold={sellAll.data.notSold}
            tooLarge={sellAll.data.tooLarge}
            whileUnsold="Until then, part of your sUSDS can stay tied up in other tokens in your trade wallet."
            retry="Those positions are still in your wallet, and part of the merge back to sUSDS waits on them. Run Sell all again to finish."
          />
        )
      }
    />
  );

  const redeemDialog = (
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
        tradeExecutor &&
        redeem.mutate({
          tradeExecutor,
          closedMarkets,
          parentMarketId: round.parentMarketId,
          parentTokens: redeemableParentTokens,
          middleMarkets: settledMiddleMarkets,
          isOldWallet: isUseOldWallet,
        })
      }
      isLoading={
        isLoadingSellBalances ||
        isLoading ||
        isLoadingBalances ||
        isLoadingClosedBalances ||
        isLoadingMiddleBalances ||
        isLoadingParentBalances
      }
      hasRedeemable={hasRedeemable}
    />
  );

  // An incorrect set is only for getting out of: the two ways out and nothing else. No chart, no
  // predictions, no table.
  if (round.incorrect) {
    const isReadingPositions = isLoading || isLoadingBalances || isLoadingSellBalances;
    const status = !account
      ? "Connect the wallet you traded with to see your positions."
      : !isCreated
        ? "This wallet has no trade wallet, so it holds no positions in these markets."
        : isReadingPositions
          ? <Wait>Reading your positions…</Wait>
          : hasSellTokens
            ? "You hold positions in these markets."
            : redeemState === "some"
              ? "You hold a payout from these markets."
              : isUnread
                ? <Unread onRetry={readAgain}>Could not read what you hold in these markets.</Unread>
                : "You hold no positions in these markets.";

    return (
      <>
        <OldPricesNotice {...prices} />
        <Card className="flex flex-col gap-4 !px-6 !py-4 sm:flex-row sm:items-center sm:justify-between">
          <span className="text-body text-ink-3">{status}</span>
          <div className="flex flex-wrap items-center gap-3 empty:hidden">
            {canTrade && sellAllButton}
            {(canTrade || (isCreated && isUseOldWallet)) && redeemButton}
          </div>
        </Card>
        {sellAllDialog}
        {redeemDialog}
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
        title="Share of original work over time"
        description="Each line shows how much of a repository's work the market thinks is original (the UP price)."
        keys={ORIGINALITY_KEYS}
      />

      <ContestBar
        predictionCount={predictions.length}
        onUpload={() => startTransition(() => setIsUploadOpen(true))}
        onClear={() => startTransition(() => setPredictions([]))}
        onExport={exportWeight}
        exportDisabled={!tableData}
        notice={!finished && <OldPricesNotice {...prices} />}
        actions={
          <>
            {canTrade && (
              <>
                {/* Trading stops with the contest; claiming what you already hold does not. */}
                {!finished && sellAllButton}
                {redeemButton}
              </>
            )}
            {isCreated && isUseOldWallet && redeemButton}
          </>
        }
      />

      <GenericCSVUpload<OriginalityRow>
        storageKey={round.predictionsStorageKey}
        loadedCount={predictions.length}
        open={isUploadOpen}
        onOpenChange={setIsUploadOpen}
        onDataParsed={setPredictions}
        parseFn={parseOriginalityCSV}
        formatInfo={ORIGINALITY_CSV_FORMAT}
        sampleConfig={ORIGINALITY_SAMPLE_CONFIG}
      />

      {csvWindow}

      {sellAllDialog}

      {redeemDialog}
    </>
  );
};

/** Round 3: same view, over the bundled multi-scalar parent. The bundles never surface here. */
export const OriginalityR3Markets = () => <OriginalityMarkets round={ORIGINALITY_ROUND_3} />;

/** The first round-3 set, built without its middle level. Withdraw-only — see `Round3Withdraw`. */
export const OriginalityR3IncorrectMarkets = () => (
  <OriginalityMarkets round={ORIGINALITY_ROUND_3_INCORRECT} />
);
