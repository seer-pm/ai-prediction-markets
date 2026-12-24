import { UniswapRouterAbi } from "@/abis/UniswapRouterAbi";
import { erc20Abi } from "@/abis/erc20Abi";
import { fetchTokensBalances } from "@/hooks/useTokensBalances";
import {
  L2QuoteProps,
  L2TableData,
  OriginalityQuoteProps,
  OriginalityTableData,
  QuoteProps,
  QuoteTradeFn,
  TableData,
  Token,
  TxStateChange,
  UniswapQuoteTradeResult,
} from "@/types";
import { isTwoStringsEqual, minBigIntArray } from "@/utils/common";
import {
  CHAIN_ID,
  collateral,
  DECIMALS,
  OTHER_TOKEN_ID,
  UNISWAP_ROUTER_ADDRESSES,
  VOLUME_MIN,
} from "@/utils/constants";
import { l2MarketOutcomes, l2OutcomeTokens } from "@/utils/l2MarketOutcomes";
import pLimit from "p-limit";
import { Address, encodeFunctionData, formatUnits, parseUnits, zeroAddress } from "viem";
import { getUniswapQuoteFast } from "./getQuoteFast";
import * as planner from "./planOriginalityQuotes";
import type { OutcomeQuoter } from "./planOriginalityQuotes";
import { wholeSale } from "./wholeSale";

export const getUniswapQuote: QuoteTradeFn = getUniswapQuoteFast;

export const getUniswapTradeData = (
  _chainId: number,
  account: Address | undefined,
  amount: string,
  outcomeToken: Token,
  collateralToken: Token,
  swapType: "buy" | "sell",
) => {
  const [tokenIn, tokenOut] =
    swapType === "buy"
      ? [collateralToken.address, outcomeToken.address]
      : [outcomeToken.address, collateralToken.address];
  return [
    {
      to: tokenIn,
      value: 0n,
      data: encodeFunctionData({
        abi: erc20Abi,
        functionName: "approve",
        args: [UNISWAP_ROUTER_ADDRESSES[CHAIN_ID], parseUnits(amount, DECIMALS)],
      }),
    },
    {
      to: UNISWAP_ROUTER_ADDRESSES[CHAIN_ID],
      value: 0n,
      data: encodeFunctionData({
        abi: UniswapRouterAbi,
        functionName: "exactInputSingle",
        args: [
          {
            tokenIn,
            tokenOut,
            fee: 10000,
            recipient: account || zeroAddress,
            amountIn: parseUnits(amount, DECIMALS),
            amountOutMinimum: 0n,
            sqrtPriceLimitX96: 0n,
          },
        ],
      }),
    },
  ];
};

type ProgressCallback = (current: number) => void;
export const getL1SellQuotes = async ({
  account,
  amount,
  tableData,
  onProgress,
}: QuoteProps & { onProgress?: ProgressCallback }) => {
  const chainId = CHAIN_ID;
  let currentProgress = 0;
  const marketsWithData = tableData.filter((row) => row.hasPrediction && row.difference);

  const sellMarkets = marketsWithData.filter((row) => row.difference! < 0);

  const sellPromises = sellMarkets.reduce((promises, row) => {
    if (isTwoStringsEqual(row.outcomeId, OTHER_TOKEN_ID)) {
      return promises;
    }
    const availableSellVolume = parseUnits(amount, DECIMALS) + (row.balance ?? 0n);
    const volume =
      parseUnits(row.volumeUntilPrice.toFixed(15), DECIMALS) > availableSellVolume
        ? formatUnits(availableSellVolume, DECIMALS)
        : row.volumeUntilPrice.toFixed(15);
    if (Number(volume) < VOLUME_MIN) {
      return promises;
    }
    // get quote
    promises.push(
      getUniswapQuote(
        chainId,
        account,
        volume,
        { address: row.outcomeId as Address, symbol: row.repo, decimals: DECIMALS },
        collateral,
        "sell",
      )
        .then((result) => {
          currentProgress++;
          onProgress?.(currentProgress);
          return result;
        })
        .catch((e) => {
          currentProgress++;
          onProgress?.(currentProgress);
          throw e;
        }),
    );
    return promises;
  }, [] as Promise<UniswapQuoteTradeResult>[]);

  if (!sellPromises.length) {
    throw new Error("There is nothing to sell: no price is far enough above your number, or the amount is too small.");
  }
  const sellTokenMapping: { [key: string]: bigint } = {};
  const sellQuoteResults = await Promise.allSettled(sellPromises);
  const sellQuotes = sellQuoteResults.reduce((quotes, result) => {
    if (result.status === "fulfilled") {
      quotes.push(result.value);
      sellTokenMapping[result.value.sellToken.toLowerCase()] = BigInt(result.value.sellAmount);
    }
    return quotes;
  }, [] as UniswapQuoteTradeResult[]);
  if (!sellQuotes.length) {
    throw new Error("No price could be found for these trades. Try again in a minute, or try a larger amount.");
  }
  return {
    quotes: sellQuotes,
    mergeAmount: 0n,
    otherTokensFromMergeOther: 0n,
  };
};

export const getL1BuyQuotes = async ({
  account,
  amount: _,
  tableData,
  collateralFromSell,
  onProgress,
}: QuoteProps & { onProgress?: ProgressCallback; collateralFromSell: bigint }) => {
  const chainId = CHAIN_ID;
  let currentProgress = 0;
  const marketsWithData = tableData.filter((row) => row.hasPrediction && row.difference);
  const buyMarkets = marketsWithData.filter((row) => row.difference! > 0);

  //get collateral from merge: we merge other tokens first, then we merge the rest
  const otherBalances = await fetchTokensBalances(
    account,
    tableData.filter((row) => row.isOther).map((row) => row.outcomeId as Address),
  );

  const otherTokensFromMergeOther = minBigIntArray(otherBalances);

  const newBalances = await fetchTokensBalances(
    account,
    tableData.filter((row) => !row.isOther).map((row) => row.outcomeId as Address),
  );
  const collateralFromMerge = minBigIntArray([...newBalances, otherTokensFromMergeOther]);

  const totalCollateral = collateralFromSell + collateralFromMerge;

  if (!totalCollateral) {
    throw new Error(`There is no ${collateral.symbol} to buy with.`);
  }

  // get buy quotes
  const sumBuyDifference = buyMarkets.reduce((acc, curr) => acc + curr.difference!, 0);
  const buyPromises = buyMarkets.reduce((promises, row) => {
    const availableBuyVolume =
      (parseUnits(row.difference!.toFixed(15), DECIMALS) * totalCollateral) /
      parseUnits(sumBuyDifference!.toFixed(15), DECIMALS);
    const volume =
      parseUnits(row.volumeUntilPrice.toFixed(15), DECIMALS) > availableBuyVolume
        ? formatUnits(availableBuyVolume, DECIMALS)
        : row.volumeUntilPrice.toFixed(15);
    if (Number(volume) < VOLUME_MIN) {
      return promises;
    }
    // get quote
    promises.push(
      getUniswapQuote(
        chainId,
        account,
        volume.toString(),
        { address: row.outcomeId as Address, symbol: row.repo, decimals: DECIMALS },
        collateral,
        row.difference! > 0 ? "buy" : "sell",
      )
        .then((result) => {
          currentProgress++;
          onProgress?.(currentProgress);
          return result;
        })
        .catch((e) => {
          currentProgress++;
          onProgress?.(currentProgress);
          throw e;
        }),
    );
    return promises;
  }, [] as Promise<UniswapQuoteTradeResult>[]);

  if (!buyPromises.length) {
    throw new Error("The sales went through, but there is nothing to buy: no price is far enough below your number, or the amount left is too small.");
  }
  const buyQuoteResult = await Promise.allSettled(buyPromises);
  const buyQuotes = buyQuoteResult.reduce((quotes, result) => {
    if (result.status === "fulfilled") {
      quotes.push(result.value);
    }
    return quotes;
  }, [] as UniswapQuoteTradeResult[]);

  if (!buyQuotes) {
    throw new Error(`Quote Error: Cannot buy from ${collateral.symbol}`);
  }
  // sell first, then buy
  return {
    quotes: buyQuotes,
    mergeAmount: collateralFromMerge,
    otherTokensFromMergeOther,
  };
};

export const getOctantSellQuotes = async ({
  account,
  amount,
  tableData,
  onProgress,
}: QuoteProps & { onProgress?: ProgressCallback }) => {
  const chainId = CHAIN_ID;
  let currentProgress = 0;
  const marketsWithData = tableData.filter((row) => row.hasPrediction && row.difference);

  const sellMarkets = marketsWithData.filter((row) => row.difference! < 0);

  const sellPromises = sellMarkets.reduce((promises, row) => {
    const availableSellVolume = parseUnits(amount, DECIMALS) + (row.balance ?? 0n);
    const volume =
      parseUnits(row.volumeUntilPrice.toFixed(15), DECIMALS) > availableSellVolume
        ? formatUnits(availableSellVolume, DECIMALS)
        : row.volumeUntilPrice.toFixed(15);
    if (Number(volume) < VOLUME_MIN) {
      return promises;
    }
    // get quote
    promises.push(
      getUniswapQuote(
        chainId,
        account,
        volume,
        { address: row.outcomeId as Address, symbol: row.repo, decimals: DECIMALS },
        collateral,
        "sell",
      )
        .then((result) => {
          currentProgress++;
          onProgress?.(currentProgress);
          return result;
        })
        .catch((e) => {
          currentProgress++;
          onProgress?.(currentProgress);
          throw e;
        }),
    );
    return promises;
  }, [] as Promise<UniswapQuoteTradeResult>[]);

  if (!sellPromises.length) {
    throw new Error("There is nothing to sell: no price is far enough above your number, or the amount is too small.");
  }
  const sellQuoteResults = await Promise.allSettled(sellPromises);
  const sellQuotes = sellQuoteResults.reduce((quotes, result) => {
    if (result.status === "fulfilled") {
      quotes.push(result.value);
    }
    return quotes;
  }, [] as UniswapQuoteTradeResult[]);
  if (!sellQuotes.length) {
    throw new Error("No price could be found for these trades. Try again in a minute, or try a larger amount.");
  }
  return {
    quotes: sellQuotes,
    mergeAmount: 0n,
  };
};

export const getOctantBuyQuotes = async ({
  account,
  amount: _,
  tableData,
  collateralFromSell,
  onProgress,
}: QuoteProps & { onProgress?: ProgressCallback; collateralFromSell: bigint }) => {
  const chainId = CHAIN_ID;
  let currentProgress = 0;
  const marketsWithData = tableData.filter((row) => row.hasPrediction && row.difference);
  const buyMarkets = marketsWithData.filter((row) => row.difference! > 0);

  // single market: collateral from merge = min balance across all outcome tokens
  const balances = await fetchTokensBalances(
    account,
    tableData.map((row) => row.outcomeId as Address),
  );
  const collateralFromMerge = minBigIntArray(balances);

  const totalCollateral = collateralFromSell + collateralFromMerge;

  if (!totalCollateral) {
    throw new Error(`There is no ${collateral.symbol} to buy with.`);
  }

  // get buy quotes
  const sumBuyDifference = buyMarkets.reduce((acc, curr) => acc + curr.difference!, 0);
  const buyPromises = buyMarkets.reduce((promises, row) => {
    const availableBuyVolume =
      (parseUnits(row.difference!.toFixed(15), DECIMALS) * totalCollateral) /
      parseUnits(sumBuyDifference!.toFixed(15), DECIMALS);
    const volume =
      parseUnits(row.volumeUntilPrice.toFixed(15), DECIMALS) > availableBuyVolume
        ? formatUnits(availableBuyVolume, DECIMALS)
        : row.volumeUntilPrice.toFixed(15);
    if (Number(volume) < VOLUME_MIN) {
      return promises;
    }
    // get quote
    promises.push(
      getUniswapQuote(
        chainId,
        account,
        volume.toString(),
        { address: row.outcomeId as Address, symbol: row.repo, decimals: DECIMALS },
        collateral,
        row.difference! > 0 ? "buy" : "sell",
      )
        .then((result) => {
          currentProgress++;
          onProgress?.(currentProgress);
          return result;
        })
        .catch((e) => {
          currentProgress++;
          onProgress?.(currentProgress);
          throw e;
        }),
    );
    return promises;
  }, [] as Promise<UniswapQuoteTradeResult>[]);

  if (!buyPromises.length) {
    throw new Error("The sales went through, but there is nothing to buy: no price is far enough below your number, or the amount left is too small.");
  }
  const buyQuoteResult = await Promise.allSettled(buyPromises);
  const buyQuotes = buyQuoteResult.reduce((quotes, result) => {
    if (result.status === "fulfilled") {
      quotes.push(result.value);
    }
    return quotes;
  }, [] as UniswapQuoteTradeResult[]);

  if (!buyQuotes) {
    throw new Error(`Quote Error: Cannot buy from ${collateral.symbol}`);
  }
  // sell first, then buy
  return {
    quotes: buyQuotes,
    mergeAmount: collateralFromMerge,
  };
};

export const getSellAllOctantQuotes = async ({
  account,
  tableData,
}: {
  account: Address;
  tableData: TableData[];
}) => {
  const chainId = CHAIN_ID;
  const sellPromises = tableData.reduce((promises, row) => {
    // sell from token to collateral
    if (row.balance) {
      promises.push(
        getUniswapQuote(
          chainId,
          account,
          formatUnits(row.balance, DECIMALS),
          { address: row.outcomeId as Address, symbol: row.repo, decimals: DECIMALS },
          collateral,
          "sell",
        ),
      );
    }

    return promises;
  }, [] as Promise<UniswapQuoteTradeResult>[]);

  const sellQuoteResults = await Promise.allSettled(sellPromises);
  const sellQuotes = sellQuoteResults.reduce((quotes, result) => {
    if (result.status === "fulfilled") {
      quotes.push(result.value);
    }
    return quotes;
  }, [] as UniswapQuoteTradeResult[]);

  return sellQuotes;
};

export const getL2MarketSellQuotes = async ({
  account,
  amount,
  tableData,
  marketId,
}: L2QuoteProps & { marketId: string }) => {
  const chainId = CHAIN_ID;
  const rowsWithData = tableData.filter(
    (row) => row.hasPrediction && row.difference && isTwoStringsEqual(row.marketId, marketId),
  );
  const sellRows = rowsWithData.filter((row) => row.difference! < 0);
  const sellPromises = sellRows.reduce((promises, row) => {
    const availableSellVolume = parseUnits(amount, DECIMALS) + (row.balance ?? 0n);
    const volume =
      parseUnits(row.volumeUntilPrice.toFixed(15), DECIMALS) > availableSellVolume
        ? formatUnits(availableSellVolume, DECIMALS)
        : row.volumeUntilPrice.toFixed(15);
    if (Number(volume) < VOLUME_MIN) {
      return promises;
    }
    // get quote
    promises.push(
      getUniswapQuote(
        chainId,
        account,
        volume,
        { address: row.outcomeId as Address, symbol: row.dependency, decimals: DECIMALS },
        { address: row.collateralToken, symbol: row.repo, decimals: DECIMALS },
        "sell",
      ),
    );
    return promises;
  }, [] as Promise<UniswapQuoteTradeResult>[]);
  if (!sellPromises.length) {
    return null;
  }
  const sellQuoteResults = await Promise.allSettled(sellPromises);
  const sellQuotes = sellQuoteResults.reduce((quotes, result) => {
    if (result.status === "fulfilled") {
      quotes.push(result.value);
    }
    return quotes;
  }, [] as UniswapQuoteTradeResult[]);
  return {
    quotes: [...sellQuotes],
    mergeAmount: 0n,
  };
};

export const getL2MarketBuyQuotes = async ({
  account,
  amount: _,
  tableData,
  marketId,
  tokensBalancesMapping,
  collateralsBalancesMapping,
}: L2QuoteProps & {
  marketId: string;
  tokensBalancesMapping: { [key: Address]: bigint };
  collateralsBalancesMapping: { [key: Address]: bigint };
}) => {
  const chainId = CHAIN_ID;
  const rowsWithData = tableData.filter(
    (row) => row.hasPrediction && row.difference && isTwoStringsEqual(row.marketId, marketId),
  );
  const buyRows = rowsWithData.filter((row) => row.difference! > 0);
  const marketRows = tableData.filter((row) => isTwoStringsEqual(row.marketId, marketId));
  if (!marketRows) return null;
  const collateralFromSell =
    collateralsBalancesMapping[marketRows[0].collateralToken.toLowerCase() as Address] ?? 0n;

  const collateralFromMerge = minBigIntArray(
    marketRows[0].wrappedTokens.map(
      (token) => tokensBalancesMapping[token.toLowerCase() as Address] ?? 0n,
    ),
  );
  const totalCollateral = collateralFromSell + collateralFromMerge;
  if (!totalCollateral) {
    return null;
  }
  // get buy quotes
  const sumBuyDifference = buyRows.reduce((acc, curr) => acc + curr.difference!, 0);
  const buyPromises = buyRows.reduce((promises, row) => {
    const availableBuyVolume =
      (parseUnits(row.difference!.toFixed(15), DECIMALS) * totalCollateral) /
      parseUnits(sumBuyDifference!.toFixed(15), DECIMALS);
    const volume =
      parseUnits(row.volumeUntilPrice.toFixed(15), DECIMALS) > availableBuyVolume
        ? formatUnits(availableBuyVolume, DECIMALS)
        : row.volumeUntilPrice.toFixed(15);
    if (Number(volume) < VOLUME_MIN) {
      return promises;
    }
    // get quote
    promises.push(
      getUniswapQuote(
        chainId,
        account,
        volume.toString(),
        { address: row.outcomeId as Address, symbol: row.dependency, decimals: DECIMALS },
        { address: row.collateralToken, symbol: row.repo, decimals: DECIMALS },
        "buy",
      ),
    );
    return promises;
  }, [] as Promise<UniswapQuoteTradeResult>[]);

  if (!buyPromises.length) {
    return null;
  }
  const buyQuoteResult = await Promise.allSettled(buyPromises);
  const buyQuotes = buyQuoteResult.reduce((quotes, result) => {
    if (result.status === "fulfilled") {
      quotes.push(result.value);
    }
    return quotes;
  }, [] as UniswapQuoteTradeResult[]);
  if (!buyQuotes) {
    return null;
  }
  return {
    quotes: [...buyQuotes],
    mergeAmount: collateralFromMerge,
  };
};

export const getL2BuyQuotes = async ({
  account,
  amount,
  tableData,
  onProgress,
}: L2QuoteProps & { onProgress?: ProgressCallback }) => {
  let currentProgress = 0;
  const l2MarketsWithData = Array.from(
    new Set(
      tableData.filter((row) => row.hasPrediction && row.difference).map((row) => row.marketId),
    ),
  );
  const balances = await fetchTokensBalances(account, l2OutcomeTokens);
  const tokensBalancesMapping = l2OutcomeTokens.reduce(
    (acc, curr, index) => {
      acc[curr.toLowerCase() as Address] = balances[index] ?? 0n;
      return acc;
    },
    {} as { [key: Address]: bigint },
  );
  const collateralBalances = await fetchTokensBalances(account, l2MarketOutcomes);
  const collateralsBalancesMapping = l2MarketOutcomes.reduce(
    (acc, curr, index) => {
      acc[curr.toLowerCase() as Address] = collateralBalances[index] ?? 0n;
      return acc;
    },
    {} as { [key: Address]: bigint },
  );
  const promises = [];
  const limit = pLimit(2);
  for (const marketId of l2MarketsWithData) {
    promises.push(
      limit(() => {
        currentProgress++;
        onProgress?.(currentProgress);
        return getL2MarketBuyQuotes({
          account,
          amount,
          tableData,
          marketId,
          tokensBalancesMapping,
          collateralsBalancesMapping,
        });
      }),
    );
  }
  const marketsExecution = (await Promise.all(promises)).filter((x) => x) as {
    quotes: UniswapQuoteTradeResult[];
    mergeAmount: bigint;
  }[];
  return marketsExecution;
};

export const getL2SellQuotes = async ({
  account,
  amount,
  tableData,
  onProgress,
}: L2QuoteProps & { onProgress?: ProgressCallback }) => {
  let currentProgress = 0;
  const l2MarketsWithData = Array.from(
    new Set(
      tableData.filter((row) => row.hasPrediction && row.difference).map((row) => row.marketId),
    ),
  );

  const promises = [];
  const limit = pLimit(2);
  for (const marketId of l2MarketsWithData) {
    promises.push(
      limit(() => {
        currentProgress++;
        onProgress?.(currentProgress);
        return getL2MarketSellQuotes({ account, amount, tableData, marketId });
      }),
    );
  }
  const marketsExecution = (await Promise.all(promises)).filter((x) => x) as {
    quotes: UniswapQuoteTradeResult[];
    mergeAmount: bigint;
  }[];
  if (!marketsExecution.length) {
    throw new Error("No price could be found for these trades. Try again in a minute, or try a larger amount.");
  }
  return marketsExecution;
};

/** The planning lives in `planOriginalityQuotes.ts`, shared with the command-line script. */
const quoterFor =
  (account: Address): OutcomeQuoter =>
  (...args) =>
    getUniswapQuote(CHAIN_ID, account, ...args);

export const getSellFromBalanceQuotes = ({ account, tableData }: { account: Address; tableData: OriginalityTableData[] }) =>
  planner.getSellFromBalanceQuotes({ quote: quoterFor(account), tableData });

export const getSellAllQuotes = ({ account, tableData }: { account: Address; tableData: OriginalityTableData[] }) =>
  planner.getSellAllQuotes({ quote: wholeSale(quoterFor(account)), tableData });

export const getOriginalityQuotes = ({
  account,
  ...props
}: OriginalityQuoteProps & { onProgress?: ProgressCallback }) =>
  planner.getOriginalityQuotes({ quote: quoterFor(account), ...props });

export const getSellAllL1Quotes = async ({
  account,
  tableData,
}: {
  account: Address;
  tableData: TableData[];
}) => {
  const chainId = CHAIN_ID;
  const sellPromises = tableData.reduce((promises, row) => {
    if (isTwoStringsEqual(row.outcomeId, OTHER_TOKEN_ID)) {
      return promises;
    }
    // sell from token to collateral
    if (row.balance) {
      promises.push(
        getUniswapQuote(
          chainId,
          account,
          formatUnits(row.balance, DECIMALS),
          { address: row.outcomeId as Address, symbol: row.repo, decimals: DECIMALS },
          collateral,
          "sell",
        ),
      );
    }

    return promises;
  }, [] as Promise<UniswapQuoteTradeResult>[]);

  const sellQuoteResults = await Promise.allSettled(sellPromises);
  const sellQuotes = sellQuoteResults.reduce((quotes, result) => {
    if (result.status === "fulfilled") {
      quotes.push(result.value);
    }
    return quotes;
  }, [] as UniswapQuoteTradeResult[]);

  return sellQuotes;
};

export const getSellAllL2Quotes = async ({
  account,
  tableData,
  onStateChange,
}: {
  account: Address;
  tableData: L2TableData[];
  onStateChange: TxStateChange;
}) => {
  const chainId = CHAIN_ID;
  const limit = pLimit(50);
  let currentQuote = 0;
  const totalQuotes = tableData.filter((x) => x.balance).length;
  onStateChange({
    phase: "requote",
    label: "Pricing your positions",
    step: currentQuote,
    of: totalQuotes,
  });
  const sellPromises = tableData.reduce((promises, row) => {
    // sell from token to collateral
    if (row.balance) {
      promises.push(
        limit(() =>
          getUniswapQuote(
            chainId,
            account,
            formatUnits(row.balance!, DECIMALS),
            { address: row.outcomeId as Address, symbol: row.dependency, decimals: DECIMALS },
            { address: row.collateralToken, symbol: row.repo, decimals: DECIMALS },
            "sell",
          )
            .then((result) => {
              currentQuote++;
              onStateChange({
                phase: "requote",
                label: "Pricing your positions",
                step: currentQuote,
                of: totalQuotes,
              });
              return result;
            })
            .catch((e) => {
              currentQuote++;
              onStateChange({
                phase: "requote",
                label: "Pricing your positions",
                step: currentQuote,
                of: totalQuotes,
              });
              throw e;
            }),
        ),
      );
    }

    return promises;
  }, [] as Promise<UniswapQuoteTradeResult>[]);

  const sellQuoteResults = await Promise.allSettled(sellPromises);
  const sellQuotes = sellQuoteResults.reduce((quotes, result) => {
    if (result.status === "fulfilled") {
      quotes.push(result.value);
    }
    return quotes;
  }, [] as UniswapQuoteTradeResult[]);

  return sellQuotes;
};
