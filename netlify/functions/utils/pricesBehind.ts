import type { GetPoolsQuery } from "@/gql/graphql";

/**
 * How far behind now the block is that these pools were read at, in ms. Sent with the prices,
 * because the time of the answer says nothing about them: just after a trade an indexer that has not
 * caught up still gives the prices from before it, and the app must not take those for new ones
 * (src/utils/freshData.ts).
 */
export function pricesBehindMs(data: Pick<GetPoolsQuery, "_meta">, now = Date.now()): number {
  const timestamp = data._meta?.block.timestamp;
  return timestamp ? Math.max(0, now - timestamp * 1000) : 0;
}
