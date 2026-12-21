import { TradeExecutorAbi } from "@/abis/TradeExecutorAbi";
import { erc20Abi } from "@/abis/erc20Abi";
import { queryClient, TRADE_RUN_MUTATION_KEY } from "@/config/queryClient";
import { config } from "@/config/wagmi";
import { withRunLock } from "@/lib/on-chain/sessionKey";
import { spareGas } from "@/lib/on-chain/spareGas";
import { swapCalls } from "@/lib/outcomeTrade/pools";
import { isQuote, quoteOrder, tokensOf, type Order, type Quote, type QuoteAnswer } from "@/lib/outcomeTrade/quote";
import { toastifyTx } from "@/lib/toastify";
import { useOwnTradeStore } from "@/stores/ownTradeStore";
import { TradeError, UnconfirmedError } from "@/utils/errors";
import { refreshAfterOwnTrade } from "@/utils/freshData";
import { writeContract } from "@/utils/onOptimism";
import { formatCut } from "@/utils/susdsPool";
import { netMoves } from "@/utils/txReceipt";
import { withNote } from "@/utils/walletGuard";
import { useMutation, useQuery } from "@tanstack/react-query";
import { readContract } from "@wagmi/core";
import { encodeFunctionData, type Address, type TransactionReceipt } from "viem";

// Anyone can trade in the pool meanwhile
const REFRESH = 15_000;

export const useOutcomeQuote = (order: Order | undefined) =>
  useQuery<QuoteAnswer>({
    enabled: !!order && order.amountIn > 0n,
    queryKey: ["outcomeTrade", "quote", order?.chain.id, order?.side, order?.token, order?.amountIn.toString()],
    queryFn: () => quoteOrder(order!),
    staleTime: 0,
    refetchInterval: REFRESH,
    retry: 1,
  });

/** Nothing was sent yet, and the reader should know that. */
const readable = <T,>(read: Promise<T>) =>
  read.catch(() => {
    throw new TradeError(
      "The network did not answer, so nothing was traded.",
      "Check your connection and try again in a moment.",
    );
  });

export interface TradeReceipt {
  hash: string;
  paid: bigint;
  got: bigint;
}

interface TradeProps {
  /** The trade wallet's owner, who signs */
  account: Address;
  tradeExecutor: Address;
  /** What the person was shown: its minimum is the one that counts */
  quote: Quote;
  /** The outcome's name, for the messages */
  name: string;
}

async function tradeOutcome({ account, tradeExecutor, quote: shown, name }: TradeProps): Promise<TradeReceipt> {
  const { chain, side, amountIn, minOut } = shown;
  const { tokenIn, tokenOut } = tokensOf(shown);

  const [now, held] = await readable(
    Promise.all([
      quoteOrder(shown),
      readContract(config, {
        address: tokenIn,
        chainId: chain.id as never,
        abi: erc20Abi,
        functionName: "balanceOf",
        args: [tradeExecutor],
      }) as Promise<bigint>,
    ]),
  );
  if (held < amountIn) {
    throw new TradeError(
      "Your trade wallet no longer holds that much, so nothing was traded.",
      "Another run or trade probably moved it. Go back and enter a new amount.",
    );
  }
  if (!isQuote(now) || now.out < minOut) {
    throw new TradeError(
      "The price moved, so nothing was traded.",
      "Check the new amounts below and try again.",
    );
  }

  const symbols = side === "buy" ? [chain.collateral.symbol, name] : [name, chain.collateral.symbol];
  const moved = (receipt: TransactionReceipt) => {
    const net = netMoves([receipt], tradeExecutor);
    return { paid: -(net.get(tokenIn.toLowerCase()) ?? 0n), got: net.get(tokenOut.toLowerCase()) ?? 0n };
  };
  const result = await toastifyTx(
    async () => {
      const batch = {
        abi: TradeExecutorAbi,
        functionName: "batchExecute",
        // In whichever pool pays most at this moment, for no less than was shown
        args: [swapCalls({ chain, pool: now.pool, tokenIn, tokenOut, amountIn, minOut, holder: tradeExecutor })],
      } as const;
      const gas = await spareGas({ account, to: tradeExecutor, data: encodeFunctionData(batch) });
      const hash = await writeContract(config, { account, address: tradeExecutor, gas, ...batch });
      useOwnTradeStore.getState().noteSent();
      return hash;
    },
    {
      isInDialog: true,
      txSent: { title: side === "buy" ? `Buying ${name}...` : `Selling ${name}...` },
      txSuccess: {
        title: side === "buy" ? `${name} bought!` : `${name} sold!`,
        subtitle: (receipt) => {
          const { paid, got } = moved(receipt);
          return `${formatCut(paid, 18)} ${symbols[0]} → ${formatCut(got, 18)} ${symbols[1]}`;
        },
      },
      txError: { title: "Nothing was traded" },
    },
  );
  if (!result.status) {
    if (result.error instanceof UnconfirmedError) throw result.error;
    // Refused before it was sent or after: most likely for the minimum, and the reason is often lost
    if (/revert|too little received/i.test(result.error.message)) {
      throw new TradeError(
        "The trade was refused, so nothing was traded.",
        "The price probably moved. Check the new amounts below and try again.",
        result.hash,
      );
    }
    throw withNote(
      result.error,
      account,
      (owner) => `Nothing was traded: everything is still in the trade wallet of ${owner}.`,
    );
  }
  return { hash: result.receipt.transactionHash, ...moved(result.receipt) };
}

const readBalances = () => {
  for (const queryKey of [["useTokenBalance"], ["useTokensBalances"]]) void queryClient.invalidateQueries({ queryKey });
};

export const useTradeOutcome = () =>
  useMutation<TradeReceipt, Error, TradeProps>({
    // A trade like any run's: the page's volume is read again after it, and never two at once
    mutationKey: TRADE_RUN_MUTATION_KEY,
    mutationFn: withRunLock(tradeOutcome),
    // Done or refused, the figures on screen are old
    onSettled: (_receipt, error) => {
      refreshAfterOwnTrade(undefined, error);
      void queryClient.invalidateQueries({ queryKey: ["outcomeTrade", "quote"] });
      readBalances();
      // Once more: the node that answers now can be a block behind the one that gave the receipt
      setTimeout(readBalances, 3000);
    },
  });
