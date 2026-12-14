import { PredictionRow, TableData } from "@/types";
import { useWalletAccount } from "@/stores/walletHoldStore";
import { getVolumeUntilPrice } from "../lib/trade/getVolumeUntilPrice";
import { useCheckTradeExecutorCreated } from "./useCheckTradeExecutorCreated";
import { useMarketsData } from "./useMarketsData";
import { useTokensBalances } from "./useTokensBalances";
import { MIN_PRICE } from "@/utils/constants";

export const useProcessPredictions = (predictions: PredictionRow[]) => {
  const account = useWalletAccount();
  const { data: checkResult } = useCheckTradeExecutorCreated(account);
  const { data, isLoading, error } = useMarketsData();
  const payoutNumerators = data?.payoutNumerators;
  const { data: balances, isLoading: isLoadingBalances } = useTokensBalances(
    checkResult?.predictedAddress,
    data?.wrappedTokens,
  );
  const balanceMapping = balances?.reduce(
    (acc, curr, index) => {
      const token = data?.wrappedTokens?.[index];
      if (!token) {
        return acc;
      }
      acc[token] = curr;
      return acc;
    },
    {} as { [key: string]: bigint },
  );
  const sumPayout = payoutNumerators?.reduce((acc, curr) => acc + Number(curr), 0);
  const payoutMapping = data?.wrappedTokens?.reduce(
    (acc, curr, index) => {
      acc[curr] = sumPayout && payoutNumerators ? Number(payoutNumerators[index]) / sumPayout : 0;
      return acc;
    },
    {} as { [key: string]: number },
  );
  if (!data || !Object.keys(data.marketsData ?? {}).length) {
    return {
      data: undefined,
      isLoading,
      isLoadingBalances,
      error,
    };
  }

  const repoToPredictionMapping = predictions.reduce(
    (acc, curr) => {
      acc[curr.repo.replace("https://github.com/", "")] = curr;
      return acc;
    },
    {} as { [key: string]: PredictionRow },
  );

  const processedData: TableData[] = Object.entries(data.marketsData)
    .map(([outcomeRepo, outcome]) => {
      const prediction = repoToPredictionMapping[outcomeRepo];
      const { id: outcomeId, pool, price: currentPrice } = outcome;

      if (!prediction) {
        return {
          repo: outcomeRepo,
          parent: null,
          currentPrice,
          predictedWeight: null,
          difference: null,
          outcomeId,
          hasPrediction: false,
          volumeUntilPrice: 0,
          balance: balanceMapping?.[outcomeId],
          payout: payoutMapping?.[outcomeId],
          isOther: false,
        };
      }
      const difference = currentPrice ? prediction.weight - currentPrice : null;
      const volumeUntilPrice =
        pool && difference
          ? getVolumeUntilPrice(
              pool,
              Math.max(prediction.weight, MIN_PRICE), //cannot sell to 0 so we set a min price
              outcomeId,
              difference > 0 ? "buy" : "sell",
            )
          : 0;
      return {
        repo: outcomeRepo,
        parent: prediction.parent,
        currentPrice,
        predictedWeight: prediction.weight,
        difference,
        outcomeId,
        hasPrediction: true,
        volumeUntilPrice,
        balance: balanceMapping?.[outcomeId],
        payout: payoutMapping?.[outcomeId],
        isOther: false,
      };
    })
    .sort((a, b) => {
      if (!a.payout && !b.payout) return 0;
      if (!a.payout) return 1;
      if (!b.payout) return -1;
      return b.payout - a.payout;
    });

  return { data: processedData, isLoading, isLoadingBalances, error };
};
