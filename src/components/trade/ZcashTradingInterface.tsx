import { useExecuteZcashStrategy } from "@/hooks/useExecuteZcashStrategy";
import { useTokenBalance } from "@/hooks/useTokenBalance";
import { getZcashMinMint, isZcashRowFundable, zcashShareOf } from "@/utils/zcashBudget";
import type { LeaderboardSubmission } from "@/hooks/useSubmitPredictions";
import { ZcashTableData } from "@/types";
import { collateral } from "@/utils/constants";
import { formatAmount } from "@/utils/format";
import React, { type ComponentProps, useMemo, useState } from "react";
import { Address } from "viem";
import { OldPricesNotice, type PricesState } from "@/components/contest/OldPricesNotice";
import { LIVE_STRATEGY_PHASES } from "@/utils/txPhases";
import { SkippedMarketsNotice } from "./SkippedMarketsNotice";
import { StrategyDialog } from "./StrategyDialog";

interface TradingInterfaceProps {
  csv: ComponentProps<typeof StrategyDialog>["csv"];
  /** Why there is nothing to trade, if there isn't */
  blockedReason?: string;
  /** Built by the tab, so this dialog and its "Submit predictions" button send the same legs. */
  leaderboardSubmission: LeaderboardSubmission;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  markets: ZcashTableData[];
  /** Absent until there is a trade wallet: the file can be checked without one */
  tradeExecutor?: Address;
  isLoadingBalances: boolean;
  prices: PricesState;
  /** The same rows from prices read when it is called: what a run sizes its trades on. */
  readRows: () => Promise<ZcashTableData[]>;
}

export const ZcashTradingInterface: React.FC<TradingInterfaceProps> = ({
  csv,
  blockedReason,
  leaderboardSubmission,
  open,
  onOpenChange,
  tradeExecutor,
  markets,
  isLoadingBalances,
  prices,
  readRows,
}) => {
  const { data: balanceData, isLoading: isBalanceLoading } = useTokenBalance({
    address: tradeExecutor,
    token: collateral.address,
  });

  const executeTradeMutation = useExecuteZcashStrategy();

  // Mirrored from the dialog so the "per market" stat updates as the user types. The dialog owns
  // the input; this is only ever read.
  const [amount, setAmount] = useState("");

  // Nothing held and nothing minted means the run has no input at all: the
  // budget allocates zero to every row and the pass dies on "No quote found".
  const hasPositions = useMemo(
    () => markets.some((m) => (m.yesBalance ?? 0n) > 0n || (m.noBalance ?? 0n) > 0n),
    [markets],
  );

  // Counted over fundable rows only. Unlike the old yes/no counts these do not have to sum to
  // `fundableCount`: a row whose YES price already sits on the user's number, but whose NO side is
  // rich enough to trade, is fundable and belongs to neither bucket.
  const { fundableCount, aboveCount, belowCount } = useMemo(() => {
    const fundable = markets.filter(isZcashRowFundable);
    return {
      fundableCount: fundable.length,
      aboveCount: fundable.filter((market) => (market.yesDifference ?? 0) > 0).length,
      belowCount: fundable.filter((market) => (market.yesDifference ?? 0) < 0).length,
    };
  }, [markets]);

  const perMarket = zcashShareOf(amount, fundableCount);

  // Below this the budget, split equally, leaves some markets a share too small to quote, and well
  // below it none: the dialog refuses the amount as not enough instead of running into nothing.
  const minMint = useMemo(() => getZcashMinMint(markets), [markets]);

  // Every market given a number, traded or not — the prediction is what gets scored. The CSV's
  // probability is the YES price, so it is submitted against the YES outcome.
  return (
    <StrategyDialog
      open={open}
      onOpenChange={onOpenChange}
      csv={csv}
      title="Trade with CSV"
      leaderboardSubmission={leaderboardSubmission}
      stats={[
        { label: "Markets", value: String(fundableCount) },
        { label: "Above market", value: String(aboveCount), tone: "long" },
        { label: "Below market", value: String(belowCount), tone: "short" },
        {
          label: "Per market",
          value: Number(perMarket) > 0 ? `${formatAmount(perMarket)} ${collateral.symbol}` : "—",
        },
      ]}
      balance={balanceData}
      balanceLoading={isBalanceLoading}
      balancesLoading={isLoadingBalances}
      hasPositions={hasPositions}
      mutation={executeTradeMutation}
      phases={LIVE_STRATEGY_PHASES}
      priceNotice={<OldPricesNotice {...prices} />}
      onAmountChange={setAmount}
      runNotice={
        executeTradeMutation.data && (
          <SkippedMarketsNotice
            markets={executeTradeMutation.data.skippedMarkets}
            heldBack={executeTradeMutation.data.heldBackMarkets}
            prunedCalls={executeTradeMutation.data.prunedCalls}
            notSold={executeTradeMutation.data.notSold}
            salesOnly={executeTradeMutation.data.salesOnly}
            retry="Run the strategy again to retry them. The amount is split again across every market still away from your number."
          />
        )
      }
      minAmount={
        minMint === undefined
          ? undefined
          : {
              value: String(minMint),
              reason: `it is split across ${fundableCount} ${fundableCount === 1 ? "market" : "markets"}, and each market's share has to be big enough for its pool to quote.`,
            }
      }
      blockedReason={blockedReason}
      onSubmit={(value) =>
        tradeExecutor &&
        executeTradeMutation.mutate({
          amount: value,
          readRows,
          tradeExecutor,
        })
      }
      howItWorks={
        <ol className="list-inside list-decimal space-y-1.5 marker:font-medium marker:text-ink-3">
          <li>
            Sell the tokens you already hold on a side priced above your number, until the price is down
            to your number.
          </li>
          <li>
            Split the sUSDS you entered equally across the markets you predicted that are still half a
            point or more away from your number. What a market&apos;s sales in step 1 brought in is added
            to its share.
          </li>
          <li>
            Where Yes and No together cost more than 1.02 in one of those markets, turn sUSDS into
            complete sets (one Yes and one No) and sell both sides until the two prices add up to 1. This
            step does not touch what you already hold.
          </li>
          <li>
            In the others, move both prices to your number: buy a side priced below it, sell a side
            priced above it. If you hold too few tokens to sell, a complete set is made first.
          </li>
          <li>
            If a market&apos;s share is too small for the full move, both sides move the same part of the
            way, never one side alone. Anything left over stays as sUSDS.
          </li>
        </ol>
      }
    />
  );
};
