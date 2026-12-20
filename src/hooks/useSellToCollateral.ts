import { queryClient, TRADE_RUN_MUTATION_KEY } from "@/config/queryClient";
import { withdrawFundSessionKey, withRunLock } from "@/lib/on-chain/sessionKey";
import { toastifyBatchTxSessionKey, waitForSentBlock } from "@/lib/toastify";
import { getSellAllQuotes } from "@/lib/trade/getQuote";
import { skippedNames } from "@/lib/trade/settleWithRetry";
import { CallBatchesInput, OriginalityTableData, TxStateChange } from "@/types";
import { minBigIntArray } from "@/utils/common";
import { CHAIN_ID, ROUTER_ADDRESSES } from "@/utils/constants";
import { refreshAfterOwnTrade } from "@/utils/freshData";
import { useMutation } from "@tanstack/react-query";
import { useTxProgress } from "./useTxProgress";
import { Address } from "viem";
import { mergeFromRouter } from "./useExecuteL2Strategy";
import { fetchTokensBalancesOrThrow } from "./useTokensBalances";
import { TradeError } from "@/utils/errors";
import { getQuoteTradeCalls, ORIGINALITY_SIDES, saleNames } from "@/utils/trade";
import { CompleteSetMerge, planCompleteSetMerges } from "@/utils/completeSets";
import { OriginalityMiddleMarket } from "@/utils/originalityRounds";

interface SellAllProps {
  tradeExecutor: Address;
  tableData: OriginalityTableData[];
  parentMarketId: Address;
  /** The parent's Invalid outcome token — a complete set includes it. */
  parentInvalidToken: Address;
  /**
   * Markets between the parent and the repo markets. Selling returns each repo's own token, which
   * only becomes a parent outcome token again by merging its middle market.
   */
  middleMarkets?: readonly OriginalityMiddleMarket[];
}

// A merge unwraps each of a market's three outcome tokens; the redeem path keeps a batch to
// 30 outcomes for Optimism's per-transaction gas cap, and this is the same budget.
const SET_MERGES_PER_BATCH = 10;

/** The batches that merge each market's complete sets, before a sell-all sells what is left. */
export function completeSetMergeBatches(merges: CompleteSetMerge[], message: string): CallBatchesInput {
  const router = ROUTER_ADDRESSES[CHAIN_ID];
  const input: CallBatchesInput = [];
  for (let i = 0; i < merges.length; i += SET_MERGES_PER_BATCH) {
    input.push({
      calls: merges
        .slice(i, i + SET_MERGES_PER_BATCH)
        .flatMap(({ marketId, tokens, amount }) => mergeFromRouter(router, amount, marketId, tokens)),
      message,
      phase: "unwind",
      step: i / SET_MERGES_PER_BATCH + 1,
      of: Math.ceil(merges.length / SET_MERGES_PER_BATCH),
      skipFailCalls: false,
    });
  }
  return input;
}

/**
 * Balances for the merges after the sells. The plain read returns [] on an RPC error, which merges
 * 0 and reports success with the position still in tokens; this stops instead, and says how to
 * finish — a second Sell all picks up exactly the sets this one left.
 */
async function readForMerge(tradeExecutor: Address, tokens: Address[]) {
  try {
    return await fetchTokensBalancesOrThrow(tradeExecutor, tokens);
  } catch {
    await withdrawFundSessionKey();
    throw new TradeError(
      "Your positions were sold, but the last step — merging them back to sUSDS — could not read your balances.",
      "Nothing is lost. Run \"Sell all positions\" again to finish the merge.",
    );
  }
}

async function sellToCollateral({
  tradeExecutor,
  tableData,
  parentMarketId,
  parentInvalidToken,
  middleMarkets,
  onStateChange,
}: SellAllProps & { onStateChange: TxStateChange }) {
  const router = ROUTER_ADDRESSES[CHAIN_ID];
  // Each repo market's complete sets (DOWN + UP + Invalid) are merged back into its collateral
  // token before anything is sold, and only what is left unmatched is sold — see
  // `planCompleteSetMerges`.
  //
  // No progress event for this read: it runs before the session key is authorised. A failed
  // read must stop the run — read as empty, every pair would be sold instead of merged.
  await waitForSentBlock();
  const heldBalances = await fetchTokensBalancesOrThrow(
    tradeExecutor,
    tableData.flatMap((row) => row.wrappedTokens),
  );
  // `rows` is what is left to sell, from balances read just now rather than the table's.
  const { merges, rows } = planCompleteSetMerges(tableData, heldBalances);
  if (merges.length) {
    const result = await toastifyBatchTxSessionKey(
      tradeExecutor,
      completeSetMergeBatches(merges, "Merging matched UP and DOWN tokens back at full value"),
      onStateChange,
    );
    if (!result.status) {
      await withdrawFundSessionKey();
      throw result.error;
    }
  } else {
    onStateChange({ phase: "unwind", label: "No matched UP and DOWN tokens to merge", skipped: true });
  }
  onStateChange({ phase: "requote", label: "Pricing your positions" });
  const { quotes: sellAllQuotes, failed } = await getSellAllQuotes({
    account: tradeExecutor,
    tableData: rows,
  });
  const skippedMarkets = skippedNames(failed, (row) => row.repo);
  const swapCalls = getQuoteTradeCalls(
    tradeExecutor,
    sellAllQuotes,
    saleNames(rows, ORIGINALITY_SIDES, ({ repo }) => repo),
  );
  const BATCH_SIZE = 100;
  // An approve and a swap per sell. A large sell costs up to ~490k gas for the pair (60 calls
  // measured 14.1M on a fork, 2026-10-02), so a 100-call batch lost its tail to the 2^24 cap —
  // and a repo market left unsold leaves its whole bundle with nothing to merge. 40 stays under
  // 10M.
  const SELL_CALLS_PER_BATCH = 40;
  const sellInput: CallBatchesInput = [];
  for (let i = 0; i < swapCalls.length; i += SELL_CALLS_PER_BATCH) {
    sellInput.push({
      calls: swapCalls.slice(i, i + SELL_CALLS_PER_BATCH),
      message: "Swapping outcome tokens back to collateral",
      phase: "sell",
      step: i / SELL_CALLS_PER_BATCH + 1,
      of: Math.ceil(swapCalls.length / SELL_CALLS_PER_BATCH),
      skipFailCalls: true,
    });
  }
  if (!sellInput.length) {
    onStateChange({
      phase: "sell",
      label: failed.length
        ? "No position could be priced to sell"
        : "Nothing left to sell after merging",
      skipped: true,
    });
  }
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
  onStateChange({ phase: "merge", label: "Reading collateral balances" });
  // The merges below are sized from balances the sells just changed; read on a lagging node they
  // come back short and part of the position is left unmerged.
  await waitForSentBlock();
  // With a middle level the sells came back as repo tokens. Merge each middle market first — a
  // complete set of its outcome tokens, Invalid included — to get the parent's outcome tokens
  // back; the parent merge below then reads balances that include what these produced.
  if (middleMarkets?.length) {
    const middleInput: CallBatchesInput = [];
    for (const [index, middle] of middleMarkets.entries()) {
      const tokens = [...middle.wrappedTokens];
      const amount = minBigIntArray(await readForMerge(tradeExecutor, tokens));
      if (amount <= 0n) continue;
      middleInput.push({
        // One market per batch: a merge unwraps every outcome token, ~34 of them here.
        calls: mergeFromRouter(router, amount, middle.marketId, tokens),
        message: "Merging repository tokens back to bundle tokens",
        phase: "merge",
        step: index + 1,
        of: middleMarkets.length,
        skipFailCalls: false,
      });
    }
    if (middleInput.length) {
      const result = await toastifyBatchTxSessionKey(tradeExecutor, middleInput, onStateChange);
      if (!result.status) {
        await withdrawFundSessionKey();
        throw result.error;
      }
    }
  }
  // One entry per parent outcome token. With a middle level those are the middle markets'
  // collateral. Without one they are the rows' own collateral: round 2 has one per repo already,
  // and in the incorrect round-3 set ~33 repos share each bundle token — listing it 33 times
  // would only repeat its approve.
  const parentOutcomeTokens = middleMarkets?.length
    ? middleMarkets.map((middle) => middle.collateralToken)
    : [...new Map(tableData.map((x) => [x.collateralToken.toLowerCase(), x.collateralToken])).values()];
  await waitForSentBlock();
  // The Invalid leg is never traded, so it only holds what was minted; once every outcome token has
  // grown past that through profitable sells, merging the outcome-token minimum would revert.
  const balances = await readForMerge(tradeExecutor, [
    ...parentOutcomeTokens,
    parentInvalidToken,
  ]);

  const mergeAmount = minBigIntArray(balances);
  if (mergeAmount > 0n) {
    const mergeCalls = [
      ...mergeFromRouter(router, mergeAmount, parentMarketId, [
        ...parentOutcomeTokens,
        parentInvalidToken,
      ]),
    ];
    const mergeInput: CallBatchesInput = [];
    for (let i = 0; i < mergeCalls.length; i += BATCH_SIZE) {
      mergeInput.push({
        calls: mergeCalls.slice(i, i + BATCH_SIZE),
        message: "Merging complete sets back to sUSDS",
        phase: "merge",
        step: i / BATCH_SIZE + 1,
        of: Math.ceil(mergeCalls.length / BATCH_SIZE),
        skipFailCalls: false,
      });
    }
    const result = await toastifyBatchTxSessionKey(tradeExecutor, mergeInput, onStateChange);
    if (!result.status) {
      await withdrawFundSessionKey();
      throw result.error;
    }
  }
  await withdrawFundSessionKey();
  return { ...sellResult, skippedMarkets };
}

export const useSellToCollateral = (onSuccess?: () => unknown) => {
  const progress = useTxProgress();
  const mutation = useMutation({
    mutationKey: TRADE_RUN_MUTATION_KEY,
    mutationFn: withRunLock((props: SellAllProps) => sellToCollateral({ ...props, onStateChange: progress.onStateChange })),
    onSuccess() {
      onSuccess?.();
      queryClient.refetchQueries({ queryKey: ["useTokenBalance"] });
      queryClient.invalidateQueries({ queryKey: ["useTokensBalances"] });
      refreshAfterOwnTrade("fetchOriginalityMarketsData");
    },
    // It may have stopped part-way, with some of the sells done
    onError: (error) => refreshAfterOwnTrade("fetchOriginalityMarketsData", error),
  });
  return {
    ...mutation,
    progress,
  };
};
