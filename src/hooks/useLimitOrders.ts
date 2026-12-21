import { config } from "@/config/wagmi";
import { queryClient } from "@/config/queryClient";
import { withRunLock } from "@/lib/on-chain/sessionKey";
import type { TradeChain } from "@/lib/outcomeTrade/chains";
import { holdsShares, isBetter, isWaiting, placeCalls, takeBackCalls, type LimitOrder, type LimitPlan } from "@/lib/outcomeTrade/limitOrders";
import { readLimitPool, readOrder } from "@/lib/outcomeTrade/orderBook";
import { readable, readBalances, sendBatch } from "@/lib/outcomeTrade/send";
import { TradeError } from "@/utils/errors";
import { formatWeight } from "@/utils/format";
import { formatCut } from "@/utils/susdsPool";
import { netMoves } from "@/utils/txReceipt";
import { useMutation } from "@tanstack/react-query";
import { readContract } from "@wagmi/core";
import { erc20Abi, type Address, type TransactionReceipt } from "viem";

interface Owner {
  /** The trade wallet's owner, who signs */
  account: Address;
  tradeExecutor: Address;
}

interface PlaceProps extends Owner {
  chain: TradeChain;
  plan: LimitPlan;
  /** The outcome's name, for the messages */
  name: string;
}

const pairOf = ({ key }: LimitPlan, { collateral: { address } }: TradeChain) =>
  [key.currency0.toLowerCase() === address.toLowerCase() ? key.currency1 : key.currency0, address] as const;

async function placeOrder({ account, tradeExecutor, chain, plan, name }: PlaceProps) {
  const { key, side, zeroForOne } = plan;
  const payToken = zeroForOne ? key.currency0 : key.currency1;
  const [pool, held] = await readable(
    "placed",
    Promise.all([
      readLimitPool(chain, ...pairOf(plan, chain)),
      readContract(config, {
        address: payToken,
        chainId: chain.id as never,
        abi: erc20Abi,
        functionName: "balanceOf",
        args: [tradeExecutor],
      }) as Promise<bigint>,
    ]),
  );
  if (held < plan.pay) {
    throw new TradeError(
      "Your trade wallet no longer holds that much, so no order was placed.",
      "Another run or trade probably moved it. Go back and enter a new amount.",
    );
  }
  if (!pool) {
    throw new TradeError("This outcome takes no limit orders right now, so no order was placed.", "Its pool has too little money in it. Try again later.");
  }
  if (!isWaiting(plan.tick, key.tickSpacing, zeroForOne, pool.tick) || !isBetter(side, plan.price, pool.price)) {
    throw new TradeError("The price has reached your limit already, so no order was placed.", "Go back and set a new price.");
  }
  const shares = side === "buy" ? plan.get : plan.pay;
  const what = `${side === "buy" ? "Buy" : "Sell"} ${formatCut(shares, 18)} ${name} at ${formatWeight(plan.price)} ${chain.collateral.symbol}`;
  const receipt = await sendBatch({
    account,
    tradeExecutor,
    calls: placeCalls(plan),
    sending: "Placing your limit order...",
    done: "Limit order placed!",
    subtitle: () => what,
    nothing: "No order was placed",
    refused: ["The order was refused, so nothing was placed.", "The price probably reached your limit. Go back and set a new price."],
  });
  return { hash: receipt.transactionHash };
}

export const usePlaceOrder = () =>
  useMutation<{ hash: string }, Error, PlaceProps>({
    mutationFn: withRunLock(placeOrder),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ["outcomeTrade", "limitPool"] });
      readBalances();
    },
  });

interface TakeBackProps extends Owner {
  chain: TradeChain;
  order: LimitOrder;
  name: string;
}

/** What came back to the trade wallet: an order cancelled part-way through holds some of both */
export interface TakenBack {
  hash: string;
  shares: bigint;
  collateral: bigint;
}

async function takeBack({ account, tradeExecutor, chain, order, name }: TakeBackProps): Promise<TakenBack> {
  const now = await readable(order.isFilled ? "withdrawn" : "cancelled", readOrder(order, tradeExecutor));
  if (!now) throw new TradeError("This order is closed already.", "What it held is back in your trade wallet.");
  if (now.isFilled !== order.isFilled) {
    throw new TradeError("This order has filled, so it was not cancelled.", "Close this and withdraw it instead.");
  }
  const moved = (receipt: TransactionReceipt) => {
    const net = netMoves([receipt], tradeExecutor);
    return {
      shares: net.get(order.token.toLowerCase()) ?? 0n,
      collateral: net.get(chain.collateral.address.toLowerCase()) ?? 0n,
    };
  };
  const receipt = await sendBatch({
    account,
    tradeExecutor,
    calls: takeBackCalls(order, tradeExecutor),
    sending: order.isFilled ? "Withdrawing your filled order..." : "Cancelling your limit order...",
    done: order.isFilled ? "Order withdrawn!" : "Limit order cancelled!",
    subtitle: (receipt) => {
      const { shares, collateral } = moved(receipt);
      return holdsShares(order) ? `${formatCut(shares, 18)} ${name} shares` : `${formatCut(collateral, 18)} ${chain.collateral.symbol}`;
    },
    nothing: order.isFilled ? "Nothing was withdrawn" : "The order was not cancelled",
    refused: order.isFilled
      ? ["The withdrawal was refused, so the order still holds everything.", "Close this and try again in a moment."]
      : ["The order could not be cancelled, so it is still there.", "It may have just filled. Close this and look at your orders again."],
  });
  return { hash: receipt.transactionHash, ...moved(receipt) };
}

export const useTakeBack = () =>
  useMutation<TakenBack, Error, TakeBackProps>({ mutationFn: withRunLock(takeBack), onSettled: readBalances });

