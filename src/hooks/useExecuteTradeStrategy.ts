import { queryClient, TRADE_RUN_MUTATION_KEY } from "@/config/queryClient";
import { withdrawFundSessionKey, withRunLock } from "@/lib/on-chain/sessionKey";
import { toastifyBatchTxSessionKey, toastSuccess, UNWIND_MIN_PERMISSION_SECONDS } from "@/lib/toastify";
import { getL1BuyQuotes } from "@/lib/trade/getQuote";
import { CallBatchesInput, TradeProps, TxStateChange } from "@/types";
import {
  CHAIN_ID,
  COLLATERAL_TOKENS,
  L1_MARKET_ID,
  OTHER_MARKET_ID,
  OTHER_TOKEN_ID,
  ROUTER_ADDRESSES,
  VOLUME_MIN,
} from "@/utils/constants";
import { describeSellFailure, getQuoteTradeCalls } from "@/utils/trade";
import { useMutation } from "@tanstack/react-query";
import { useTxProgress } from "./useTxProgress";
import { Address, parseUnits } from "viem";
import { Execution } from "./useCheck7702Support";
import { getUnwindMintCalls, mergeFromRouter, splitFromRouter } from "./useExecuteL2Strategy";
import { fetchTokensBalancesOrThrow } from "./useTokensBalances";
import { noTradeError, TradeError, UnconfirmedError } from "@/utils/errors";

const collateral = COLLATERAL_TOKENS[CHAIN_ID].primary;

const getSellTradeExecutorCalls = async ({
  amount: _,
  getQuotesResult,
  tradeExecutor,
}: TradeProps) => {
  const input: CallBatchesInput = [];
  // push sell trade transactions
  const sellCalls = getQuoteTradeCalls(
    tradeExecutor,
    getQuotesResult!.quotes.filter((quote) => quote.swapType === "sell"),
  );

  for (let i = 0; i < sellCalls.length; i += 100) {
    input.push({
      calls: sellCalls.slice(i, i + 100),
      message: "Selling outcomes priced above your prediction",
      phase: "sell",
      step: i / 100 + 1,
      of: Math.ceil(sellCalls.length / 100),
      skipFailCalls: true,
    });
  }
  return input;
};

const getBuyTradeExecutorCalls = async ({
  getQuotesResult,
  tradeExecutor,
  tableData,
}: TradeProps) => {
  const { mergeAmount, otherTokensFromMergeOther } = getQuotesResult!;
  const router = ROUTER_ADDRESSES[CHAIN_ID];
  const input: CallBatchesInput = [];

  // push merge
  if (otherTokensFromMergeOther > 0n) {
    input.push({
      calls: mergeFromRouter(
        router,
        otherTokensFromMergeOther,
        OTHER_MARKET_ID,
        tableData.filter((row) => row.isOther).map((row) => row.outcomeId as Address),
      ),
      message: "Merging complete sets back to collateral",
      phase: "merge",
    });
  }
  if (mergeAmount > 0n) {
    input.push({
      calls: mergeFromRouter(
        router,
        mergeAmount,
        L1_MARKET_ID,
        tableData.filter((row) => !row.isOther).map((row) => row.outcomeId as Address),
      ),
      message: "Merging complete sets back to collateral",
      phase: "merge",
    });
  }

  // push buy trade transactions
  const buyCalls = getQuoteTradeCalls(
    tradeExecutor,
    getQuotesResult!.quotes.filter((quote) => quote.swapType === "buy"),
  );
  for (let i = 0; i < buyCalls.length; i += 100) {
    input.push({
      calls: buyCalls.slice(i, i + 100),
      message: "Buying outcomes priced below your prediction",
      phase: "buy",
      step: i / 100 + 1,
      of: Math.ceil(buyCalls.length / 100),
      skipFailCalls: true,
    });
  }
  return input;
};

export const executeTradeStrategyContract = async ({
  amount,
  getQuotesResult,
  tradeExecutor,
  tableData,
  onStateChange,
}: TradeProps & { onStateChange: TxStateChange }) => {
  if (!getQuotesResult?.quotes || !getQuotesResult.quotes.length) {
    throw noTradeError({ amount, minShare: VOLUME_MIN, symbol: collateral.symbol });
  }
  if (!tableData.length) {
    throw new Error("There is no prediction to trade on. Add your predictions and try again.");
  }
  const router = ROUTER_ADDRESSES[CHAIN_ID];
  const parsedSplitAmount = parseUnits(amount, collateral.decimals);
  const didMint = Number(amount) > 0;

  // Merges the freshly minted complete sets back to collateral so an aborted run doesn't leave
  // the wallet holding tokens it never asked for. Child market first: merging it yields the
  // parent's "Other" outcome token, which the parent merge then converts back to collateral.
  const abortAfterMint = async (reason: string): Promise<Error> => {
    if (!didMint) {
      await withdrawFundSessionKey();
      return new Error(reason);
    }
    let unwindNote = "Your money is still in your trade wallet, as tokens of this contest. To trade with them, run again and leave the amount empty.";
    try {
      onStateChange({ phase: "unwind", label: "Returning your minted tokens to collateral" });
      const unwindInput = await getUnwindMintCalls(tradeExecutor, router, [
        {
          marketId: OTHER_MARKET_ID,
          tokens: tableData.filter((row) => row.isOther).map((row) => row.outcomeId as Address),
          producesToken: OTHER_TOKEN_ID,
        },
        {
          marketId: L1_MARKET_ID,
          tokens: tableData.filter((row) => !row.isOther).map((row) => row.outcomeId as Address),
        },
      ]);
      const unwindResult = await toastifyBatchTxSessionKey(
        tradeExecutor,
        unwindInput,
        onStateChange,
        30_000_000n,
        { minPermissionSeconds: UNWIND_MIN_PERMISSION_SECONDS },
      );
      if (unwindResult.status) {
        unwindNote = `Your ${amount} ${collateral.symbol} was merged back into your trade wallet.`;
      }
    } catch (e) {
      console.log("Cannot unwind mint ", e);
    }
    await withdrawFundSessionKey();
    // A TradeError, so that it is shown whole: a long plain error is cut to a general sentence
    return new TradeError(`${reason} No trades were made. ${unwindNote}`);
  };

  const calls: Execution[] = [];
  if (didMint) {
    calls.push(...splitFromRouter(router, parsedSplitAmount, L1_MARKET_ID, collateral.address));
    calls.push(...splitFromRouter(router, parsedSplitAmount, OTHER_MARKET_ID, OTHER_TOKEN_ID));
  }
  const mintInput: CallBatchesInput = [];
  if (calls.length) {
    mintInput.push({
      calls,
      message: "Minting complete sets",
      phase: "mint",
    });
  }
  const mintResult = await toastifyBatchTxSessionKey(
    tradeExecutor,
    mintInput,
    onStateChange,
    50_000_000n,
  );
  if (!mintResult.status) {
    await withdrawFundSessionKey();
    throw mintResult.error;
  }
  // A stage with nothing to do says so, at the moment it is passed over. Staying silent left its
  // row unchecked until the run finished and then ticked it along with every other silent stage,
  // which reads as a ledger that was never running at all.
  if (!didMint) {
    onStateChange({
      phase: "mint",
      skipped: true,
      label: "No sUSDS added — trading with the tokens you already hold.",
    });
  }
  const [balanceBefore] = await fetchTokensBalancesOrThrow(tradeExecutor, [collateral.address]);
  const sellInput = await getSellTradeExecutorCalls({
    amount,
    getQuotesResult,
    tradeExecutor,
    tableData,
  });
  if (!sellInput.length) {
    onStateChange({
      phase: "sell",
      skipped: true,
      label: "Nothing is priced above your weights.",
    });
  }
  const sellResult = await toastifyBatchTxSessionKey(
    tradeExecutor,
    sellInput,
    onStateChange,
    30_000_000n,
  );
  if (!sellResult.status) {
    // The sells can still go through: nothing is merged back on a guess
    if (sellResult.error instanceof UnconfirmedError) throw sellResult.error;
    throw await abortAfterMint(
      `The sales did not go through: ${sellResult.error?.shortMessage ?? sellResult.error?.message ?? "unknown error"}.`,
    );
  }
  onStateChange({ phase: "requote", label: "Re-reading balances and refreshing quotes" });
  const [balanceAfter] = await fetchTokensBalancesOrThrow(tradeExecutor, [collateral.address]);
  if (balanceAfter - balanceBefore === 0n) {
    throw await abortAfterMint(describeSellFailure(sellResult, collateral.symbol));
  }
  console.log({ balanceAfter, balanceBefore });
  const getBuyQuotesResults = await getL1BuyQuotes({
    account: tradeExecutor,
    amount,
    tableData,
    collateralFromSell: balanceAfter - balanceBefore,
  });
  const buyInput = await getBuyTradeExecutorCalls({
    amount,
    getQuotesResult: getBuyQuotesResults,
    tradeExecutor,
    tableData,
  });
  // `buyInput` interleaves both stages, so which of them has work is known before it runs.
  if (!buyInput.some((batch) => batch.phase === "merge")) {
    onStateChange({
      phase: "merge",
      skipped: true,
      label: "No complete sets left over to merge.",
    });
  }
  const buyResult = await toastifyBatchTxSessionKey(
    tradeExecutor,
    buyInput,
    onStateChange,
    15_000_000n,
  );
  if (!buyResult.status) {
    await withdrawFundSessionKey();
    throw buyResult.error;
  }
  if (!buyInput.some((batch) => batch.phase === "buy")) {
    onStateChange({
      phase: "buy",
      skipped: true,
      label: "Nothing is priced below your weights.",
    });
  }
  // The refund is the last thing the run does and it takes a few seconds. Reporting it is what
  // makes the ledger finish one row at a time instead of flipping the tail of the list at once.
  onStateChange({ phase: "settle", label: "Returning the network fee that was not used" });
  await withdrawFundSessionKey();
  toastSuccess({ title: "Strategy executed" });
  return buyResult;
};

export const useExecuteTradeStrategy = (onSuccess?: () => unknown) => {
  const progress = useTxProgress();
  const mutation = useMutation({
    mutationKey: TRADE_RUN_MUTATION_KEY,
    mutationFn: withRunLock((tradeProps: TradeProps) =>
      executeTradeStrategyContract({
        ...tradeProps,
        onStateChange: progress.onStateChange,
      })),
    onSuccess() {
      onSuccess?.();
      setTimeout(() => {
        queryClient.refetchQueries({ queryKey: ["useL1MarketsData"] });
        queryClient.refetchQueries({ queryKey: ["useTokenBalance"] });
        queryClient.refetchQueries({ queryKey: ["useTokensBalances"] });
        queryClient.invalidateQueries({ queryKey: ["useGetQuotes"] });
      }, 3000);
    },
    // Await the balance refetches rather than firing them on a timer: a failed run leaves the
    // modal showing pre-run balances, and resubmitting against those is what makes the retry
    // revert on-chain instead of being caught by the "Not enough balance" validator.
    async onError() {
      await Promise.all([
        queryClient.refetchQueries({ queryKey: ["useTokenBalance"] }),
        queryClient.refetchQueries({ queryKey: ["useTokensBalances"] }),
      ]);
      queryClient.refetchQueries({ queryKey: ["useL1MarketsData"] });
      queryClient.invalidateQueries({ queryKey: ["useGetQuotes"] });
    },
  });
  return {
    ...mutation,
    progress,
  };
};
