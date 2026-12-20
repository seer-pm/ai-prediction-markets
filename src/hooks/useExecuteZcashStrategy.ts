import { queryClient, TRADE_RUN_MUTATION_KEY } from "@/config/queryClient";
import { withdrawFundSessionKey, withRunLock } from "@/lib/on-chain/sessionKey";
import { toastifyBatchTxSessionKey, toastSuccess } from "@/lib/toastify";
import { getSellFromBalanceZcashQuotes, getZcashQuotes } from "@/lib/trade/getZcashQuote";
import { leftOut, nothingPricedError, wasHeldBack } from "@/lib/trade/settleWithRetry";
import { allocateZcashBudget, getZcashMinMint } from "@/utils/zcashBudget";
import {
  CallBatchesInput,
  TxStateChange,
  ZcashQuoteResult,
  ZcashTradeProps,
} from "@/types";
import { CHAIN_ID, collateral, DECIMALS, ROUTER_ADDRESSES, VOLUME_MIN } from "@/utils/constants";
import { noTradeError } from "@/utils/errors";
import { safeParseUnits } from "@/utils/format";
import { refreshAfterOwnTrade } from "@/utils/freshData";
import { getQuoteTradeCalls, getQuoteTrades, inBatches, NOT_SOLD_SEE_DIALOG, saleNames, salesOnlySeeDialog, type RunReceipt, ZCASH_SIDES } from "@/utils/trade";
import { NO_INDEX, YES_INDEX } from "@/utils/zcashMarkets";
import { useMutation } from "@tanstack/react-query";
import { Address, formatUnits } from "viem";
import { splitFromRouter } from "./useExecuteL2Strategy";
import { useTxProgress } from "./useTxProgress";


/**
 * Build the calls for one run.
 *
 * The split is emitted **per market**. There is no single global mint the way Round 1, L1 and
 * Octant do it: those contests have one market (or one parent) whose complete set covers every
 * outcome, whereas each Zcash market is its own top-level market collateralized in sUSDS. Minting
 * in one does nothing for the other 36.
 */
const getTradeExecutorCalls = ({
  quoteResults,
  tradeExecutor,
}: {
  tradeExecutor: Address;
  quoteResults: ZcashQuoteResult[];
}) => {
  const router = ROUTER_ADDRESSES[CHAIN_ID];

  return quoteResults.map(({ quotes, row, mintAmount }) => {
    const tradeCalls = getQuoteTradeCalls(tradeExecutor, quotes, saleNames([row], ZCASH_SIDES, ({ project }) => project));
    const mintValue = safeParseUnits(mintAmount ?? "0", DECIMALS);
    // Skip a wasted splitPosition(0) on branches that only buy, or that sell purely from balance.
    if (mintValue <= 0n) {
      return tradeCalls;
    }
    return [
      ...splitFromRouter(router, mintValue, row.marketId as Address, row.collateralToken),
      ...tradeCalls,
    ];
  });
};

export const executeZcashStrategy = async ({
  amount,
  readRows,
  tradeExecutor,
  onStateChange,
}: ZcashTradeProps & { onStateChange: TxStateChange }) => {
  // 0. The sizes below come from these prices, so they are read now, not taken from the page.
  onStateChange({ phase: "prices", label: "Reading the current prices" });
  const tableData = await readRows();
  if (!tableData?.length) {
    throw new Error("No prediction data");
  }

  // 1. Turn inventory already held on an overvalued side into sUSDS, so the main pass has more to
  //    spend than the mint amount alone. Executed on its own so the proceeds are real before the
  //    budget is divided.
  const { quotes: sellFromBalanceQuotes, failed: presaleFailed } =
    await getSellFromBalanceZcashQuotes({
      account: tradeExecutor,
      tableData,
    });
  let prunedCalls = 0;
  const notSold: string[] = [];
  /** The sale from balance, once at least one position of it was sold */
  let sale: RunReceipt | undefined;

  const sellTokenMapping = sellFromBalanceQuotes.reduce(
    (acc, result) => {
      acc[result.sellToken.toLowerCase()] = {
        sellAmount: BigInt(result.sellAmount),
        value: BigInt(result.value),
      };
      return acc;
    },
    {} as { [key: string]: { sellAmount: bigint; value: bigint } },
  );

  if (sellFromBalanceQuotes.length) {
    const sells = getQuoteTrades(
      tradeExecutor,
      sellFromBalanceQuotes,
      saleNames(tableData, ZCASH_SIDES, ({ project }) => project),
    );
    const sellInput: CallBatchesInput = inBatches(sells).map((calls, i, all) => ({
      calls,
      message: `Selling overvalued tokens from balance batch ${i + 1}/${all.length}`,
      phase: "sell",
      skipFailCalls: true,
    }));
    const sellResult = await toastifyBatchTxSessionKey(
      tradeExecutor,
      sellInput,
      onStateChange,
      sellInput.length === 1 ? 30_000_000n : 15_000_000n,
    );
    if (!sellResult.status) {
      await withdrawFundSessionKey();
      throw sellResult.error;
    }
    prunedCalls += sellResult.prunedCalls;
    notSold.push(...(sellResult.notSold ?? []));
    if (notSold.length < sellFromBalanceQuotes.length) sale = sellResult;
  }

  // 2. Fold the pre-sale into each row: the tokens are gone and the pools have already moved, so
  //    the remaining headroom shrinks by exactly what was sold.
  const proceedsByMarket: { [marketId: string]: bigint } = {};
  const settledTableData = tableData.map((initialRow) => {
    const row = { ...initialRow };
    if (wasHeldBack(initialRow, presaleFailed)) row.heldBack = true;
    for (const index of [YES_INDEX, NO_INDEX]) {
      const token = row.wrappedTokens[index]?.toLowerCase();
      const data = token ? sellTokenMapping[token] : undefined;
      if (!data) continue;

      const sold = Number(formatUnits(data.sellAmount, DECIMALS));
      if (index === YES_INDEX) {
        row.volumeUntilYesPrice = Math.max(0, row.volumeUntilYesPrice - sold);
        row.yesBalance = row.yesBalance ? row.yesBalance - data.sellAmount : row.yesBalance;
      } else {
        row.volumeUntilNoPrice = Math.max(0, row.volumeUntilNoPrice - sold);
        row.noBalance = row.noBalance ? row.noBalance - data.sellAmount : row.noBalance;
      }
      proceedsByMarket[row.marketId] = (proceedsByMarket[row.marketId] ?? 0n) + data.value;
    }
    return row;
  });

  // 3. Divide the mint amount equally across the markets the user predicted and that still have a
  //    move to make. Each row's own pre-sale proceeds are added on top of its slice.
  const newTableData = allocateZcashBudget({
    tableData: settledTableData,
    amount,
    proceedsByMarket,
  });

  const { results: zcashQuoteResults, failed } = await getZcashQuotes({
    account: tradeExecutor,
    tableData: newTableData,
  });
  const { skippedMarkets, heldBackMarkets } = leftOut([...presaleFailed, ...failed], (row) => row.project);
  const notTraded = skippedMarkets.length + heldBackMarkets.length;
  const finish = async (result: RunReceipt, salesOnly = false) => {
    onStateChange({ phase: "settle", label: "Returning unused gas" });
    await withdrawFundSessionKey();
    const left = notTraded ? `${notTraded} market${notTraded === 1 ? " was" : "s were"} not traded.` : "";
    toastSuccess({
      title: "Strategy executed",
      subtitle: salesOnly
        ? salesOnlySeeDialog(left)
        : left
          ? `${left} See the dialog.`
          : notSold.length
            ? NOT_SOLD_SEE_DIALOG
            : "",
    });
    return { ...result, prunedCalls, notSold, skippedMarkets, heldBackMarkets, salesOnly } satisfies ZcashRunResult;
  };
  // Nothing to trade: say whether the amount was too small to split, rather than "No quote found".
  const nothingToTrade = () =>
    noTradeError({
      amount,
      minAmount: getZcashMinMint(tableData),
      minShare: VOLUME_MIN,
      symbol: collateral.symbol,
    });
  if (!zcashQuoteResults.length) {
    if (sale) return finish(sale, true);
    if (failed.length) {
      throw nothingPricedError(failed, ["market", "markets"], "Nothing was traded in this step");
    }
    throw nothingToTrade();
  }

  const tradeExecutorCalls = getTradeExecutorCalls({
    quoteResults: zcashQuoteResults,
    tradeExecutor,
  });
  if (!tradeExecutorCalls.length) {
    throw nothingToTrade();
  }

  const input: CallBatchesInput = inBatches(tradeExecutorCalls).map((calls, i, all) => ({
    calls,
    message: `Executing trade batch ${i + 1}/${all.length}`,
    skipFailCalls: true,
  }));

  const result = await toastifyBatchTxSessionKey(tradeExecutor, input, onStateChange, 15_000_000n);
  if (!result.status) {
    await withdrawFundSessionKey();
    throw result.error;
  }

  prunedCalls += result.prunedCalls;
  notSold.push(...(result.notSold ?? []));

  return finish(result);
};

/** What the dialog reports after a run that went through. */
export type ZcashRunResult = RunReceipt & {
  /** Markets whose quotes failed every attempt, by proposal title, so were left out. */
  skippedMarkets: string[];
  /** Markets where no trade could be sized that stays within the person's number. */
  heldBackMarkets: string[];
  /** Positions were sold from the balance, and nothing after that had a trade to make. */
  salesOnly: boolean;
};

const refreshAfterRun = (error?: unknown) => {
  refreshAfterOwnTrade("fetchZcashMarketsData", error);
  setTimeout(() => {
    queryClient.refetchQueries({ queryKey: ["useTokenBalance"] });
    queryClient.refetchQueries({ queryKey: ["useTokensBalances"] });
  }, 3000);
};

export const useExecuteZcashStrategy = (onSuccess?: () => unknown) => {
  const progress = useTxProgress();
  const mutation = useMutation({
    mutationKey: TRADE_RUN_MUTATION_KEY,
    mutationFn: withRunLock((tradeProps: ZcashTradeProps) =>
      executeZcashStrategy({
        ...tradeProps,
        onStateChange: progress.onStateChange,
      })),
    onSuccess() {
      onSuccess?.();
      refreshAfterRun();
    },
    onError(error) {
      refreshAfterRun(error);
    },
  });
  return {
    ...mutation,
    progress,
  };
};

