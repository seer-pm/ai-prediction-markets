import { erc20Abi } from "@/abis/erc20Abi";
import { RouterAbi } from "@/abis/RouterAbi";
import { queryClient, TRADE_RUN_MUTATION_KEY } from "@/config/queryClient";
import { withdrawFundSessionKey, withRunLock } from "@/lib/on-chain/sessionKey";
import { toastifyBatchTxSessionKey, toastSuccess, UNWIND_MIN_PERMISSION_SECONDS } from "@/lib/toastify";
import { getOriginalityQuotes, getSellFromBalanceQuotes } from "@/lib/trade/getQuote";
import { budgetOriginalityRows } from "@/lib/trade/originalityRows";
import { leftOut, nothingPricedError } from "@/lib/trade/settleWithRetry";
import { BatchTxError, CallBatchesInput, OriginalityQuoteResult, OriginalityTradeProps, TxStateChange } from "@/types";
import { TradeError, UnconfirmedError } from "@/utils/errors";
import { refreshAfterOwnTrade } from "@/utils/freshData";
import { getUnwindMintCalls } from "./useExecuteL2Strategy";
import { CHAIN_ID, COLLATERAL_TOKENS, DECIMALS, ROUTER_ADDRESSES, VOLUME_MIN } from "@/utils/constants";
import { getQuoteTradeCalls, getQuoteTrades, inBatches, NOT_SOLD_SEE_DIALOG, ORIGINALITY_SIDES, saleNames, salesOnlySeeDialog, type RunReceipt } from "@/utils/trade";
import { useMutation } from "@tanstack/react-query";
import { useTxProgress } from "./useTxProgress";
import { Address, encodeFunctionData, parseUnits } from "viem";

const getSplitCalls = ({
  collateral,
  mainCollateral,
  amount,
  market,
}: {
  collateral: Address;
  mainCollateral: Address;
  amount: string;
  market: Address;
}) => {
  const parsedAmount = parseUnits(amount, DECIMALS);
  const router = ROUTER_ADDRESSES[CHAIN_ID];
  return [
    {
      to: collateral,
      value: 0n,
      data: encodeFunctionData({
        abi: erc20Abi,
        functionName: "approve",
        args: [router, parsedAmount],
      }),
    },
    {
      to: router,
      value: 0n,
      data: encodeFunctionData({
        abi: RouterAbi,
        functionName: "splitPosition",
        args: [mainCollateral, market, parsedAmount],
      }),
    },
  ];
};

const mainCollateral = COLLATERAL_TOKENS[CHAIN_ID].primary.address;

const getTradeExecutorCalls = ({
  quoteResults,
  tradeExecutor,
}: {
  tradeExecutor: Address;
  quoteResults: OriginalityQuoteResult[];
}) => {
  return quoteResults.map(({ quotes, quoteType, row, mintAmount }) => {
    const tradeCalls = getQuoteTradeCalls(tradeExecutor, quotes, saleNames([row], ORIGINALITY_SIDES, ({ repo }) => repo));
    if (quoteType === "simple" || quoteType === "dual-buy") {
      return tradeCalls;
    }
    // The arb mints exactly what it sells; skip the split when nothing to mint
    // (pure balance-sell) so we don't emit a wasted splitPosition(0).
    const splitAmount = quoteType === "arb-sell" ? mintAmount! : row.amount!;
    if (Number(splitAmount) <= 0) {
      return tradeCalls;
    }
    const splitCalls = getSplitCalls({
      amount: splitAmount,
      collateral: row.collateralToken,
      mainCollateral,
      market: row.marketId as Address,
    });
    return [...splitCalls, ...tradeCalls];
  });
};

const noTradeMade = () =>
  new TradeError(
    "None of your predictions produced a trade.",
    `If you entered an amount, it may be too small: it is shared across the repositories, and each needs at least ${VOLUME_MIN} of its own token to trade. Try a larger amount. If that does not help, the pools may not hold enough money to trade at your numbers.`,
  );

export const executeOriginalityStrategy = async ({
  amount,
  readRows,
  tradeExecutor,
  parentMarketId,
  parentInvalidToken,
  middleMarkets,
  onStateChange,
}: OriginalityTradeProps & { onStateChange: TxStateChange }) => {
  // The sizes below come from these prices, so they are read now, not taken from the page
  onStateChange({ phase: "prices", label: "Reading the current prices" });
  const tableData = await readRows();
  if (!tableData?.length) {
    throw new Error("There is no prediction to trade on. Add your predictions and try again.");
  }

  const { quotes: sellFromBalanceQuotes, failed: presaleFailed } = await getSellFromBalanceQuotes({
    account: tradeExecutor,
    tableData,
  });
  let prunedCalls = 0;
  const notSold: string[] = [];
  /** The sale from balance, once at least one position of it was sold */
  let sale: RunReceipt | undefined;

  // we execute sellFromBalance trades first to update main quotes
  if (sellFromBalanceQuotes.length) {
    const sells = getQuoteTrades(
      tradeExecutor,
      sellFromBalanceQuotes,
      saleNames(tableData, ORIGINALITY_SIDES, ({ repo }) => repo),
    );
    const sellInput: CallBatchesInput = inBatches(sells).map((calls, i, all) => ({
      calls,
      message: `Selling overvalued tokens from balance batch ${i + 1}/${all.length}`,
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
  const didMint = Number(amount) > 0;
  const newTableData = budgetOriginalityRows({
    tableData,
    amount,
    sellFromBalanceQuotes,
    presaleFailed,
  });
  const { results: originalityQuoteResults, failed } = await getOriginalityQuotes({
    account: tradeExecutor,
    tableData: newTableData,
  });
  const { skippedMarkets, heldBackMarkets } = leftOut([...presaleFailed, ...failed], (row) => row.repo);
  const notTraded = skippedMarkets.length + heldBackMarkets.length;
  const finish = async (result: RunReceipt, salesOnly = false) => {
    onStateChange({ phase: "settle", label: "Returning the network fee that was not used" });
    await withdrawFundSessionKey();
    const left = notTraded ? `${notTraded} repositor${notTraded === 1 ? "y was" : "ies were"} not traded.` : "";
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
    return { ...result, prunedCalls, notSold, skippedMarkets, heldBackMarkets, salesOnly };
  };
  // A dual sell whose sides both came back unquoted still carries a result, and on its own would
  // only split the row's budget into pairs it never sells.
  const tradeableQuoteResults = originalityQuoteResults.filter(({ quotes }) => quotes.length > 0);
  if (!tradeableQuoteResults.length) {
    if (sale) return finish(sale, true);
    if (failed.length) {
      throw nothingPricedError(failed, ["repository", "repositories"], "Nothing was minted");
    }
    throw noTradeMade();
  }
  const tradeExecutorCalls = getTradeExecutorCalls({
    quoteResults: tradeableQuoteResults,
    tradeExecutor,
  });
  const router = ROUTER_ADDRESSES[CHAIN_ID];

  // Merges the run's complete sets back to sUSDS when it stops after minting, so a failed run never
  // leaves the user's sUSDS as tokens they did not ask for. Middle markets first: merging one yields
  // the bundle token the parent merge then needs. Amounts come from live balances, so whatever the
  // trades did not spend is what comes back. Tried twice; if both fail, the error says where the
  // money is and which button returns it.
  const abortAfterMint = async (reason: string, tradesRan: boolean): Promise<Error> => {
    const parentOutcomeTokens = middleMarkets?.length
      ? middleMarkets.map((middle) => middle.collateralToken)
      : [...new Map(tableData.map((x) => [x.collateralToken.toLowerCase(), x.collateralToken])).values()];
    const levels = [
      ...(middleMarkets ?? []).map((middle) => ({
        marketId: middle.marketId,
        tokens: [...middle.wrappedTokens],
        producesToken: middle.collateralToken,
      })),
      { marketId: parentMarketId, tokens: [...parentOutcomeTokens, parentInvalidToken] },
    ];

    let mergedBack = false;
    for (let attempt = 0; attempt < 2 && !mergedBack; attempt++) {
      try {
        onStateChange({ phase: "unwind", label: "Returning your minted tokens to sUSDS" });
        const unwindInput = await getUnwindMintCalls(tradeExecutor, router, levels);
        if (!unwindInput.length) {
          // The mint landed, so with no trades there must be sets to merge: an empty read is a
          // lagging node, not an empty wallet. After trades, empty can be real — they spent it.
          if (tradesRan) {
            mergedBack = true;
          } else {
            await new Promise((resolve) => setTimeout(resolve, 2000));
          }
          continue;
        }
        const unwindResult = await toastifyBatchTxSessionKey(
          tradeExecutor,
          unwindInput,
          onStateChange,
          15_000_000n,
          { minPermissionSeconds: UNWIND_MIN_PERMISSION_SECONDS },
        );
        mergedBack = unwindResult.status;
      } catch (e) {
        console.log("Cannot unwind mint ", e);
      }
    }
    await withdrawFundSessionKey();

    const traded = tradesRan ? "Some trades may have gone through. " : "No trades were made. ";
    if (mergedBack) {
      return new TradeError(
        `${reason} ${traded}Your sUSDS was not lost: everything minted for this run and not traded was merged back to sUSDS in your trade wallet.`,
      );
    }
    return new TradeError(
      `${reason} ${traded}Your ${amount} sUSDS is safe in your trade wallet, held as this contest's tokens.`,
      'Use "Sell all positions" to merge them back to sUSDS.',
    );
  };

  const reasonOf = (error: BatchTxError) =>
    `The run stopped: ${error?.shortMessage ?? error?.message ?? "unknown error"}.`;

  const input: CallBatchesInput = [];
  if (didMint) {
    input.push({
      calls: getSplitCalls({
        collateral: mainCollateral,
        mainCollateral,
        amount,
        market: parentMarketId,
      }),
      message: "Minting complete sets",
      phase: "mint",
      skipFailCalls: false,
    });
    // One batch per middle market, not one for all of them: a split wraps every outcome token,
    // and a ~34-outcome middle market measured ~5.5M gas (2026-10-01), so three in a transaction
    // would pass Optimism's 2^24 cap. If one fails the run stops with the parent's tokens still
    // whole, and "Sell all positions" merges them back.
    (middleMarkets ?? []).forEach(({ marketId, collateralToken }, index, all) => {
      input.push({
        calls: getSplitCalls({ collateral: collateralToken, mainCollateral, amount, market: marketId }),
        message: "Minting repository tokens",
        phase: "mint",
        step: index + 1,
        of: all.length,
        skipFailCalls: false,
      });
    });
  }
  inBatches(tradeExecutorCalls).forEach((calls, i, all) => {
    input.push({ calls, message: `Executing trade batch ${i + 1}/${all.length}`, skipFailCalls: true });
  });
  // One submission for mint and trades, so the session key is funded once — a second funding is a
  // second wallet prompt. The mint batches lead and are all-or-nothing, so `completedBatches` says
  // whether any of the mint landed.
  const mintBatches = didMint ? 1 + (middleMarkets?.length ?? 0) : 0;
  const tradeCalls = tradeExecutorCalls.length;
  const result = await toastifyBatchTxSessionKey(tradeExecutor, input, onStateChange, 15_000_000n);
  if (!result.status) {
    // The batch can still go through: nothing is merged back on a guess
    if (result.error instanceof UnconfirmedError) throw result.error;
    if (result.completedBatches > 0 && didMint) {
      throw await abortAfterMint(reasonOf(result.error), result.completedBatches > mintBatches);
    }
    await withdrawFundSessionKey();
    throw result.error;
  }
  // Every trade pruned in simulation: the run "succeeded" having only minted.
  if (didMint && tradeCalls > 0 && result.executedCalls <= mintBatches * 2) {
    throw await abortAfterMint(
      "None of the trades went through: every one failed its check, usually because prices had moved.",
      false,
    );
  }

  prunedCalls += result.prunedCalls;
  notSold.push(...(result.notSold ?? []));

  return finish(result);
};

export const useExecuteOriginalityStrategy = (onSuccess?: () => unknown) => {
  const progress = useTxProgress();
  const mutation = useMutation({
    mutationKey: TRADE_RUN_MUTATION_KEY,
    mutationFn: withRunLock((tradeProps: OriginalityTradeProps) =>
      executeOriginalityStrategy({
        ...tradeProps,
        onStateChange: progress.onStateChange,
      })),
    onSuccess() {
      onSuccess?.();
      refreshAfterOwnTrade("fetchOriginalityMarketsData");
      setTimeout(() => {
        queryClient.refetchQueries({ queryKey: ["useTokenBalance"] });
        queryClient.refetchQueries({ queryKey: ["useTokensBalances"] });
        queryClient.invalidateQueries({ queryKey: ["useGetOriginalityQuotes"] });
      }, 3000);
    },
    onError(error) {
      refreshAfterOwnTrade("fetchOriginalityMarketsData", error);
      setTimeout(() => {
        queryClient.refetchQueries({ queryKey: ["useTokenBalance"] });
        queryClient.refetchQueries({ queryKey: ["useTokensBalances"] });
        queryClient.invalidateQueries({ queryKey: ["useGetOriginalityQuotes"] });
      }, 3000);
    },
  });
  return {
    ...mutation,
    progress,
  };
};
