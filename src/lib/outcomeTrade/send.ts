import { TradeExecutorAbi } from "@/abis/TradeExecutorAbi";
import { queryClient } from "@/config/queryClient";
import { config } from "@/config/wagmi";
import { spareGas } from "@/lib/on-chain/spareGas";
import { toastifyTx } from "@/lib/toastify";
import { useOwnTradeStore } from "@/stores/ownTradeStore";
import { TradeError, UnconfirmedError } from "@/utils/errors";
import { writeContract } from "@/utils/onOptimism";
import { withNote } from "@/utils/walletGuard";
import { encodeFunctionData, type Address, type Hex, type TransactionReceipt } from "viem";

/** A read before anything was sent, and the reader should know that nothing was. */
export const readable = <T,>(done: string, read: Promise<T>) =>
  read.catch(() => {
    throw new TradeError(
      `The network did not answer, so nothing was ${done}.`,
      "Check your connection and try again in a moment.",
    );
  });

/** The trade wallet makes these calls in one transaction, all or none, which its owner signs. */
export async function sendBatch({
  account,
  tradeExecutor,
  calls,
  sending,
  done,
  subtitle,
  nothing,
  refused: [message, hint],
}: {
  account: Address;
  tradeExecutor: Address;
  calls: { to: Address; data: Hex }[];
  sending: string;
  done: string;
  subtitle: (receipt: TransactionReceipt) => string;
  /** The toast's title when it fails */
  nothing: string;
  /** What to say when the chain refuses it, before it was sent or after */
  refused: [message: string, hint: string];
}): Promise<TransactionReceipt> {
  const result = await toastifyTx(
    async () => {
      const batch = { abi: TradeExecutorAbi, functionName: "batchExecute", args: [calls] } as const;
      const gas = await spareGas({ account, to: tradeExecutor, data: encodeFunctionData(batch) });
      const hash = await writeContract("trade")(config, { account, address: tradeExecutor, gas, ...batch });
      useOwnTradeStore.getState().noteSent();
      return hash;
    },
    { of: "trade", isInDialog: true, txSent: { title: sending }, txSuccess: { title: done, subtitle }, txError: { title: nothing } },
  );
  if (result.status) return result.receipt;
  if (result.error instanceof UnconfirmedError) throw result.error;
  if (/revert|too little received/i.test(result.error.message)) throw new TradeError(message, hint, result.hash);
  throw withNote(
    result.error,
    account,
    (owner) => `${nothing}: everything is still in the trade wallet of ${owner}.`,
  );
}

const invalidateBalances = () => {
  for (const queryKey of [["useTokenBalance"], ["useTokensBalances"], ["outcomeTrade", "orders"]])
    void queryClient.invalidateQueries({ queryKey });
};

/** Now, and once more: the node that answers now can be a block behind the one that gave the receipt */
export const readBalances = () => {
  invalidateBalances();
  setTimeout(invalidateBalances, 3000);
};

/** Sent and not confirmed can still go through, so it is over as well: never offered a second time */
export const isOver = (action: { isSuccess: boolean; error: unknown }) =>
  action.isSuccess || action.error instanceof UnconfirmedError;
