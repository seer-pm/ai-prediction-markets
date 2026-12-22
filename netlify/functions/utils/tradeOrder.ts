/**
 * Swaps in the order they happened on the chain.
 *
 * The index sorts by timestamp and breaks a tie by the swap's id, which is TEXT ("…-102" sorts before
 * "…-82"). Two trades of one transaction share their second, so the earlier of the two could come
 * last, be kept as the price of that second, and stay on the chart as the market's latest price until
 * somebody traded it again. OP Mainnet makes one block every two seconds, so a shared second is a
 * shared block, and within a block the log index is the order.
 */
export type OrderedTrade = { timestamp: string | number; logIndex?: string | number | null };

export function byChainOrder(a: OrderedTrade, b: OrderedTrade): number {
  return Number(a.timestamp) - Number(b.timestamp) || Number(a.logIndex ?? 0) - Number(b.logIndex ?? 0);
}
