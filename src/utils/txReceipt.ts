import { erc20Abi, parseEventLogs, type Address, type TransactionReceipt } from "viem";

/** Where anyone can look the transaction up. */
export const txUrl = (hash: string) => `https://optimistic.etherscan.io/tx/${hash}`;

/**
 * What `holder` gave and got in these transactions, per token (lowercase address), from the transfers
 * on chain: below zero is paid, above zero received. A token that only passed through is left out.
 */
export function netMoves(receipts: TransactionReceipt[], holder: Address) {
  const net = new Map<string, bigint>();
  const me = holder.toLowerCase();
  for (const { logs } of receipts) {
    for (const { address, args } of parseEventLogs({ abi: erc20Abi, eventName: "Transfer", logs: logs ?? [] })) {
      const moved =
        (args.to.toLowerCase() === me ? args.value : 0n) - (args.from.toLowerCase() === me ? args.value : 0n);
      const token = address.toLowerCase();
      net.set(token, (net.get(token) ?? 0n) + moved);
    }
  }
  return new Map([...net].filter(([, amount]) => amount !== 0n));
}
