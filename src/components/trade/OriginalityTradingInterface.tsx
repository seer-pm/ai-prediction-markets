import { useExecuteOriginalityStrategy } from "@/hooks/useExecuteOriginalityStrategy";
import { getOriginalityMinMint } from "@/lib/trade/originalityRows";
import type { LeaderboardSubmission } from "@/hooks/useSubmitPredictions";
import { useTokenBalance } from "@/hooks/useTokenBalance";
import { OriginalityTableData } from "@/types";
import { collateral } from "@/utils/constants";
import { formatWeight } from "@/utils/format";
import React, { type ComponentProps, useMemo } from "react";
import { Address } from "viem";
import { OriginalityMiddleMarket } from "@/utils/originalityRounds";
import { OldPricesNotice, type PricesState } from "@/components/contest/OldPricesNotice";
import { LIVE_STRATEGY_PHASES } from "@/utils/txPhases";
import { SkippedMarketsNotice } from "./SkippedMarketsNotice";
import { StrategyDialog } from "./StrategyDialog";

interface TradingInterfaceProps {
  csv: ComponentProps<typeof StrategyDialog>["csv"];
  /** Why there is nothing to trade, if there isn't */
  blockedReason?: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  markets: OriginalityTableData[];
  /** Absent until there is a trade wallet: the file can be checked without one */
  tradeExecutor?: Address;
  isLoadingBalances: boolean;
  prices: PricesState;
  /** The same rows from prices read when it is called: what a run sizes its trades on. */
  readRows: () => Promise<OriginalityTableData[]>;
  /** The parent market the sUSDS is split on. */
  parentMarketId: Address;
  /** The parent's Invalid outcome token, for undoing a mint when a run stops part-way. */
  parentInvalidToken: Address;
  /** Markets the mint is split on after the parent — see `OriginalityRound.middleMarkets`. */
  middleMarkets?: readonly OriginalityMiddleMarket[];
  /** Offers "Leaderboard submit" for a round that takes submissions — see `StrategyDialog`. */
  leaderboardSubmission?: LeaderboardSubmission;
}

export const OriginalityTradingInterface: React.FC<TradingInterfaceProps> = ({
  csv,
  blockedReason,
  open,
  onOpenChange,
  tradeExecutor,
  markets,
  isLoadingBalances,
  prices,
  readRows,
  parentMarketId,
  parentInvalidToken,
  middleMarkets,
  leaderboardSubmission,
}) => {
  const { data: balanceData, isLoading: isBalanceLoading } = useTokenBalance({
    address: tradeExecutor,
    token: collateral.address,
  });

  const executeTradeMutation = useExecuteOriginalityStrategy();

  // Nothing held and nothing minted means the run has no input at all.
  const hasPositions = useMemo(
    () => markets.some((m) => (m.upBalance ?? 0n) > 0n || (m.downBalance ?? 0n) > 0n),
    [markets],
  );

  const { repoCount, buyCount, sellCount, largestDelta } = useMemo(() => {
    const deltas = markets.flatMap((market) => [market.upDifference, market.downDifference]);
    const live = deltas.filter((d): d is number => !!d);
    return {
      repoCount: markets.filter((m) => m.upDifference || m.downDifference).length,
      buyCount: live.filter((d) => d > 0).length,
      sellCount: live.filter((d) => d < 0).length,
      largestDelta: live.reduce((max, d) => Math.max(max, Math.abs(d)), 0),
    };
  }, [markets]);

  const minMint = useMemo(() => getOriginalityMinMint(markets), [markets]);

  return (
    <StrategyDialog
      open={open}
      onOpenChange={onOpenChange}
      csv={csv}
      title="Trade with CSV"
      leaderboardSubmission={leaderboardSubmission}
      stats={[
        { label: "Repositories", value: String(repoCount) },
        { label: "To buy", value: String(buyCount), tone: "long" },
        { label: "To sell", value: String(sellCount), tone: "short" },
        { label: "Largest Δ", value: formatWeight(largestDelta) },
      ]}
      balance={balanceData}
      balanceLoading={isBalanceLoading}
      balancesLoading={isLoadingBalances}
      hasPositions={hasPositions}
      mutation={executeTradeMutation}
      phases={LIVE_STRATEGY_PHASES}
      priceNotice={<OldPricesNotice {...prices} />}
      runNotice={
        executeTradeMutation.data && (
          <SkippedMarketsNotice
            markets={executeTradeMutation.data.skippedMarkets}
            heldBack={executeTradeMutation.data.heldBackMarkets}
            prunedCalls={executeTradeMutation.data.prunedCalls}
            notSold={executeTradeMutation.data.notSold}
            salesOnly={executeTradeMutation.data.salesOnly}
            retry={
              executeTradeMutation.data.salesOnly
                ? "Run the strategy again to retry them."
                : "Their share of the amount is still in your wallet as their tokens. Run the strategy again to retry them."
            }
          />
        )
      }
      blockedReason={blockedReason}
      minAmount={
        minMint === undefined
          ? undefined
          : {
              value: String(minMint),
              reason: "the amount is shared across the repositories that trade, and each needs enough to trade.",
            }
      }
      onSubmit={(value) =>
        tradeExecutor &&
        executeTradeMutation.mutate({
          amount: value,
          readRows,
          tradeExecutor,
          parentMarketId,
          parentInvalidToken,
          middleMarkets,
        })
      }
      howItWorks={
        <>
          <p className="mb-2">
            Each repository has two tokens, UP and DOWN. Their prices add up to about one.
          </p>
          <ol className="list-inside list-decimal space-y-1.5 marker:font-medium marker:text-ink-3">
            <li>Turn your sUSDS into complete sets: one token of every repository.</li>
            <li>Sell the side priced above your number, never for less than your number says it is worth.</li>
            <li>
              For each repository, use its token to buy the side priced below your number. Or turn it into UP and
              DOWN, sell the side priced too high and buy the one priced too low.
            </li>
          </ol>
        </>
      }
    />
  );
};
