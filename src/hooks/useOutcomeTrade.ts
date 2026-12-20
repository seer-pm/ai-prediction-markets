import { erc20Abi } from "@/abis/erc20Abi";
import { queryClient, TRADE_RUN_MUTATION_KEY } from "@/config/queryClient";
import { config } from "@/config/wagmi";
import { withRunLock } from "@/lib/on-chain/sessionKey";
import { swapCalls } from "@/lib/outcomeTrade/pools";
import { isQuote, quoteOrder, tokensOf, type Order, type Quote, type QuoteAnswer } from "@/lib/outcomeTrade/quote";
import { readable, readBalances, sendBatch } from "@/lib/outcomeTrade/send";
import { TradeError } from "@/utils/errors";
import { refreshAfterOwnTrade } from "@/utils/freshData";
import { formatCut } from "@/utils/susdsPool";
import { netMoves } from "@/utils/txReceipt";
import { useMutation, useQuery } from "@tanstack/react-query";
import { readContract } from "@wagmi/core";
import type { Address, TransactionReceipt } from "viem";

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
    "traded",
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
  const receipt = await sendBatch({
    account,
    tradeExecutor,
    // In whichever pool pays most at this moment, for no less than was shown
    calls: swapCalls({ chain, pool: now.pool, tokenIn, tokenOut, amountIn, minOut, holder: tradeExecutor }),
    sending: side === "buy" ? `Buying ${name}...` : `Selling ${name}...`,
    done: side === "buy" ? `${name} bought!` : `${name} sold!`,
    subtitle: (receipt) => {
      const { paid, got } = moved(receipt);
      return `${formatCut(paid, 18)} ${symbols[0]} → ${formatCut(got, 18)} ${symbols[1]}`;
    },
    nothing: "Nothing was traded",
    // Most likely for the minimum, and the reason is often lost
    refused: [
      "The trade was refused, so nothing was traded.",
      "The price probably moved. Check the new amounts below and try again.",
    ],
  });
  return { hash: receipt.transactionHash, ...moved(receipt) };
}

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
    },
  });
