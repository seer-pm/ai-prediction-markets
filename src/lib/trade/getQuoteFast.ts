import { QuoterV2Abi } from "@/abis/QuoterV2Abi";
import { config } from "@/config/wagmi";
import { Token, QuoteTradeFn } from "@/types";
import { QUOTER_V2_ADDRESSES, SupportedChain } from "@/utils/constants";
import { CONTEST_FEE_TIER } from "@/utils/contestPools";
import { Address, BaseError, ContractFunctionRevertedError, parseUnits } from "viem";
import { readContract } from "@wagmi/core";
import { numberLimit, OutOfBoundsError } from "./ownNumber";

// Read as a view: simulateContract goes through the wallet and fails while it is on another network
const quoterAbi = [{ ...QuoterV2Abi[0], stateMutability: "view" }] as const;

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

  const ask = (sqrtPriceLimitX96: bigint) =>
    readContract(config, {
      address: quoterAddress,
      abi: quoterAbi,
      functionName: "quoteExactInputSingle",
      args: [{ tokenIn, tokenOut, amountIn: sellAmount, fee: CONTEST_FEE_TIER, sqrtPriceLimitX96 }],
      chainId,
    });

  const [amountOut, sqrtPriceAfter, , gasEstimate] = await ask(0n);
  if (amountOut === 0n) {
    throw new Error("No route found");
  }

  // The last check: the size came from a price read some seconds earlier, the quote is what the pool
  // does now. A pool's price runs on to the far end once its money is used up (a contest pool has
  // none above 0.98), so what counts is whether anything is traded past the limit.
  const outcomeIsToken0 = outcomeToken.address.toLowerCase() < collateralToken.address.toLowerCase();
  const limit = ownPrice === undefined ? undefined : numberLimit(swapType, ownPrice, outcomeIsToken0);
  if (limit?.isPast(sqrtPriceAfter)) {
    const [upToLimit] = await ask(limit.sqrtPriceX96).catch((error) => {
      // The pool refuses a limit it is already past. Anything else is a failed read.
      if (error instanceof BaseError && error.walk((e) => e instanceof ContractFunctionRevertedError)) return [0n];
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
    sqrtPriceLimitX96: ownPrice === undefined ? undefined : (limit?.sqrtPriceX96 ?? 0n),
    gasEstimate,
  };
};
