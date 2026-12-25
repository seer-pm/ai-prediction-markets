import { QuoterV2Abi } from "@/abis/QuoterV2Abi";
import { config } from "@/config/wagmi";
import { Token, QuoteTradeFn } from "@/types";
import { OPTIMISM_MAX_TX_GAS, QUOTER_V2_ADDRESSES, SupportedChain } from "@/utils/constants";
import { CONTEST_FEE_TIER } from "@/utils/contestPools";
import { Address, BaseError, ContractFunctionRevertedError, parseUnits } from "viem";
import { readContract } from "@wagmi/core";
import { numberLimit, OutOfBoundsError } from "./ownNumber";

// Read as a view: simulateContract goes through the wallet and fails while it is on another network
const quoterAbi = [{ ...QuoterV2Abi[0], stateMutability: "view" }] as const;

/**
 * Prices no pool here gets to while it has money. Without a limit, a trade larger than its pool walks on
 * through all the empty prices: about 26M gas, more than a transaction may have. Quotes share one call and
 * its gas, so two of those took the good quotes beside them along.
 */
const farthest = (isRising: boolean) => BigInt(Math.floor(Math.sqrt(isRising ? 1e9 : 1e-9) * 2 ** 48)) * 2n ** 48n;

/**
 * The pool said no. Anything else is a failed read. viem also calls it a revert when a node says "Internal
 * error": that one brings no data, only the node's own words.
 */
export const isRefusal = (error: unknown) => {
  const revert = error instanceof BaseError && error.walk((e) => e instanceof ContractFunctionRevertedError);
  if (!(revert instanceof ContractFunctionRevertedError)) return false;
  return (revert.raw !== undefined && revert.raw !== "0x") || !revert.reason || /revert/i.test(revert.reason);
};
const isShortOfGas = (error: unknown) =>
  error instanceof BaseError && /out of gas|gas limit|gas cap/i.test(`${error.details ?? ""} ${error.message}`);

/** Nobody in the pool buys, at any price */
export class NothingOfferedError extends Error {
  constructor() {
    super("The pool offers nothing for this trade.");
  }
}

/**
 * Quotes the contest's own pool with QuoterV2 directly, instead of AlphaRouter. With `ownPrice`, the
 * person's number for this outcome, a trade that goes past it (`MAX_PAST_NUMBER`) throws.
 */
export const getUniswapQuoteFast: QuoteTradeFn = async (
  chainId: number,
  _account: Address | undefined,
  amount: string,
  outcomeToken: Token,
  collateralToken: Token,
  swapType: "buy" | "sell",
  ownPrice?: number,
) => {
  // Validate that QuoterV2 is configured for this chain
  const quoterAddress = QUOTER_V2_ADDRESSES[chainId as SupportedChain];
  if (!quoterAddress) {
    throw new Error(`QuoterV2 not configured for chain ${chainId}`);
  }

  const [buyToken, sellToken] =
    swapType === "buy"
      ? [outcomeToken, collateralToken]
      : [collateralToken, outcomeToken];

  const sellAmount = parseUnits(String(amount), sellToken.decimals);
  const tokenIn = sellToken.address;
  const tokenOut = buyToken.address;

  const read = (sqrtPriceLimitX96: bigint, own: { gas?: bigint } = {}) =>
    readContract(config, {
      ...own,
      address: quoterAddress,
      abi: quoterAbi,
      functionName: "quoteExactInputSingle",
      args: [{ tokenIn, tokenOut, amountIn: sellAmount, fee: CONTEST_FEE_TIER, sqrtPriceLimitX96 }],
      chainId,
    });
  // Where the shared gas ran out, it looks as if the pool had refused. So a refusal only counts once it
  // was asked alone: a read with a gas amount of its own does not go out with others.
  const ask = (sqrtPriceLimitX96: bigint) =>
    read(sqrtPriceLimitX96).catch((error) => {
      if (isRefusal(error) || isShortOfGas(error)) return read(sqrtPriceLimitX96, { gas: OPTIMISM_MAX_TX_GAS });
      throw error;
    });

  const outcomeIsToken0 = outcomeToken.address.toLowerCase() < collateralToken.address.toLowerCase();
  const end = farthest((swapType === "buy") === outcomeIsToken0);
  const [amountOut, sqrtPriceAfter, , gasEstimate] = await ask(end);
  if (amountOut === 0n) throw new NothingOfferedError();

  // The last check: the size came from a price read some seconds earlier, the quote is what the pool
  // does now. A pool's price runs on to the far end once its money is used up (a contest pool has
  // none above 0.98), so what counts is whether anything is traded past the limit.
  const limit = ownPrice === undefined ? undefined : numberLimit(swapType, ownPrice, outcomeIsToken0);
  if (limit?.isPast(sqrtPriceAfter)) {
    const [upToLimit] = await ask(limit.sqrtPriceX96).catch((error) => {
      // The pool refuses a limit it is already past. Anything else is a failed read.
      if (isRefusal(error)) return [0n];
      throw error;
    });
    if (upToLimit < amountOut) throw new OutOfBoundsError();
  }

  return {
    value: amountOut,
    decimals: buyToken.decimals,
    buyToken: buyToken.address,
    sellToken: sellToken.address,
    sellAmount: sellAmount.toString(),
    swapType,
    fee: CONTEST_FEE_TIER,
    sqrtPriceLimitX96: limit?.sqrtPriceX96,
    gasEstimate,
    isPoolEmptied: sqrtPriceAfter === end,
  };
};
