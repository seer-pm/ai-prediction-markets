import { erc20Abi } from "@/abis/erc20Abi";
import { QuoterV2Abi } from "@/abis/QuoterV2Abi";
import { queryClient } from "@/config/queryClient";
import { config } from "@/config/wagmi";
import { getUniswapSwapExecution } from "@/lib/trade/executeUniswapTrade";
import { fetchFullSusdsRate } from "@/lib/on-chain/susdsRate";
import { toastifyTx } from "@/lib/toastify";
import {
  CHAIN_ID,
  collateral,
  QUOTER_V2_ADDRESSES,
  UNISWAP_FACTORY_ADDRESSES,
  UNISWAP_ROUTER_ADDRESSES,
} from "@/utils/constants";
import { TradeError, UnconfirmedError, withDone } from "@/utils/errors";
import { netMoves } from "@/utils/txReceipt";
import { sendTransaction, writeContract } from "@/utils/onOptimism";
import {
  atFullRate,
  findLargest,
  fitsPool,
  formatCut,
  gapToFullRate,
  minReceived,
  neverFits,
  readableLimit,
  runsOut,
  SUSDS_POOL_FEE,
  tokensFor,
  USDC,
  type PoolAnswer,
  type PoolState,
  type SwapDirection,
} from "@/utils/susdsPool";
import { withNote } from "@/utils/walletGuard";
import { useMutation, useQuery } from "@tanstack/react-query";
import { readContract } from "@wagmi/core";
import { parseAbi, zeroAddress, type Address, type TransactionReceipt } from "viem";

// Anyone can trade in the pool while the dialog is open.
const REFRESH = 15_000;

/** Kept for ten minutes: it moves about 0.01% a day, and a quote is asked every few seconds. */
const fullRate = () =>
  queryClient.fetchQuery({
    queryKey: ["susdsFullRate"],
    queryFn: fetchFullSusdsRate,
    staleTime: 10 * 60_000,
  });

const factoryAbi = parseAbi(["function getPool(address, address, uint24) view returns (address)"]);

const holds = async (token: Address, pool: Address) =>
  (await readContract(config, {
    address: token,
    chainId: CHAIN_ID,
    abi: erc20Abi,
    functionName: "balanceOf",
    args: [pool],
  })) as bigint;

const fetchPoolState = async (): Promise<PoolState> => {
  const pool = await readContract(config, {
    address: UNISWAP_FACTORY_ADDRESSES[CHAIN_ID],
    chainId: CHAIN_ID,
    abi: factoryAbi,
    functionName: "getPool",
    args: [USDC.address, collateral.address, SUSDS_POOL_FEE],
  });
  if (pool === zeroAddress) return { pool: null, usdc: 0n, susds: 0n, rate: 0n };
  const [usdc, susds, rate] = await Promise.all([
    holds(USDC.address, pool),
    holds(collateral.address, pool),
    fullRate(),
  ]);
  return { pool, usdc, susds, rate };
};

export const useSusdsPool = (enabled: boolean) =>
  useQuery({
    enabled,
    queryKey: ["susdsPool", "state"],
    queryFn: fetchPoolState,
    staleTime: 0,
    refetchInterval: REFRESH,
  });

// Read as a view: simulateContract goes through the wallet and fails while it is on another network
const quoterAbi = [{ ...QuoterV2Abi[0], stateMutability: "view" }] as const;

const askPool = async (direction: SwapDirection, amountIn: bigint, rate: bigint): Promise<PoolAnswer> => {
  const { tokenIn, tokenOut } = tokensFor(direction);
  const [out, sqrtPriceAfter] = await readContract(config, {
    address: QUOTER_V2_ADDRESSES[CHAIN_ID],
    chainId: CHAIN_ID,
    abi: quoterAbi,
    functionName: "quoteExactInputSingle",
    args: [
      {
        tokenIn: tokenIn.address,
        tokenOut: tokenOut.address,
        amountIn,
        fee: SUSDS_POOL_FEE,
        sqrtPriceLimitX96: 0n,
      },
    ],
  });
  return {
    out,
    gap: gapToFullRate(out, atFullRate(direction, amountIn, rate)),
    isPartial: runsOut(sqrtPriceAfter),
  };
};

export interface SusdsQuote extends PoolAnswer {
  direction: SwapDirection;
  amountIn: bigint;
  minOut: bigint;
}

const fetchQuote = async (direction: SwapDirection, amountIn: bigint): Promise<SusdsQuote> => {
  const answer = await askPool(direction, amountIn, await fullRate());
  return { ...answer, direction, amountIn, minOut: minReceived(answer.out) };
};

export const useSusdsQuote = (direction: SwapDirection, amountIn: bigint, enabled: boolean) =>
  useQuery({
    enabled: enabled && amountIn > 0n,
    queryKey: ["susdsPool", "quote", direction, amountIn.toString()],
    queryFn: () => fetchQuote(direction, amountIn),
    staleTime: 0,
    refetchInterval: REFRESH,
    retry: 1,
  });

/** The largest order the pool takes within the gap now, rounded down to a readable amount. */
export const useLargestSwap = (direction: SwapDirection, state: PoolState | undefined, enabled: boolean) =>
  useQuery({
    enabled: enabled && !!state?.pool,
    queryKey: ["susdsPool", "largest", direction, state?.usdc.toString(), state?.susds.toString()],
    queryFn: async () => {
      const { rate } = state!;
      const largest = await findLargest(neverFits(state!, direction), async (amount) =>
        fitsPool(await askPool(direction, amount, rate)),
      );
      return readableLimit(largest, tokensFor(direction).tokenIn.decimals);
    },
    staleTime: REFRESH,
    retry: 1,
  });

/** Nothing was sent yet, and the reader should know that. */
const readable = <T,>(read: Promise<T>) =>
  read.catch(() => {
    throw new TradeError(
      "The network did not answer, so nothing was converted.",
      "Check your connection and try again in a moment.",
    );
  });

/** The pool has to still pay what the person was shown, or nothing is sent. */
const recheck = async (shown: SusdsQuote) => {
  const now = await readable(fetchQuote(shown.direction, shown.amountIn));
  if (now.out < shown.minOut || !fitsPool(now)) {
    throw new TradeError(
      "The pool's price moved, so nothing was converted.",
      "Check the new amount and try again.",
    );
  }
};

/** What the swap did, as the chain has it. */
export interface SwapReceipt {
  direction: SwapDirection;
  hash: string;
  paid: bigint;
  got: bigint;
}

export async function swapSusds({ account, quote }: { account: Address; quote: SusdsQuote }): Promise<SwapReceipt> {
  const { tokenIn, tokenOut } = tokensFor(quote.direction);
  const router = UNISWAP_ROUTER_ADDRESSES[CHAIN_ID];
  let isApproved = false;
  const approval = () => (isApproved ? " The approval before it went through, and its network fee is paid." : "");
  const nothingConverted = (owner: string) =>
    `Nothing was converted: your tokens are still in the wallet ${owner}.${approval()}`;

  await recheck(quote);

  const allowance = (await readable(
    readContract(config, {
      address: tokenIn.address,
      chainId: CHAIN_ID,
      abi: erc20Abi,
      functionName: "allowance",
      args: [account, router],
    }),
  )) as bigint;
  if (allowance < quote.amountIn) {
    const approved = await toastifyTx(
      () =>
        writeContract("convert")(config, {
          account,
          address: tokenIn.address,
          abi: erc20Abi,
          functionName: "approve",
          args: [router, quote.amountIn],
        }),
      {
        of: "convert",
        isInDialog: true,
        txSent: { title: `Approving ${tokenIn.symbol}...` },
        txSuccess: { title: `${tokenIn.symbol} approved!`, brief: true },
        txError: { title: `${tokenIn.symbol} was not approved` },
      },
    );
    if (!approved.status) throw withNote(approved.error, account, nothingConverted);
    isApproved = true;
    // The wallet can take minutes over an approval
    await recheck(quote);
  }

  const call = getUniswapSwapExecution({
    tokenIn: tokenIn.address,
    tokenOut: tokenOut.address,
    fee: SUSDS_POOL_FEE,
    recipient: account,
    amountIn: quote.amountIn,
    amountOutMinimum: quote.minOut,
  });
  const moved = (receipt: TransactionReceipt) => {
    const net = netMoves([receipt], account);
    return {
      paid: -(net.get(tokenIn.address.toLowerCase()) ?? 0n),
      got: net.get(tokenOut.address.toLowerCase()) ?? 0n,
    };
  };
  const swapped = await toastifyTx(
    () => sendTransaction("convert")(config, { account, to: call.to, data: call.data, value: call.value }),
    {
      of: "convert",
      isInDialog: true,
      txSent: { title: `Converting to ${tokenOut.symbol}...` },
      txSuccess: {
        title: "Tokens converted!",
        subtitle: (receipt) => {
          const { paid, got } = moved(receipt);
          return `${formatCut(paid, tokenIn.decimals)} ${tokenIn.symbol} → ${formatCut(got, tokenOut.decimals)} ${tokenOut.symbol}`;
        },
      },
      txError: { title: "Nothing was converted" },
    },
  );
  if (!swapped.status) {
    if (swapped.error instanceof UnconfirmedError) throw swapped.error;
    // Refused before it was sent or after: most likely for the minimum, and the reason is often lost
    if (/revert|too little received/i.test(swapped.error.message)) {
      throw new TradeError(
        "The swap was refused, so nothing was converted.",
        "The pool's price probably moved. Check the new amount and try again.",
        swapped.hash,
      );
    }
    throw withDone(
      withNote(swapped.error, account, nothingConverted),
      isApproved ? `Nothing was converted, and your ${tokenIn.symbol} is still in your wallet.${approval()}` : undefined,
    );
  }
  return { direction: quote.direction, hash: swapped.receipt.transactionHash, ...moved(swapped.receipt) };
}

export const useSwapSusds = (onSuccess?: () => unknown) =>
  useMutation({
    mutationFn: swapSusds,
    onSuccess: () => {
      onSuccess?.();
      queryClient.refetchQueries({ queryKey: ["useTokenBalance"] });
      queryClient.invalidateQueries({ queryKey: ["useTokensBalances"] });
    },
    // Done or refused, the figures on screen are old
    onSettled: () => void queryClient.invalidateQueries({ queryKey: ["susdsPool"] }),
  });
