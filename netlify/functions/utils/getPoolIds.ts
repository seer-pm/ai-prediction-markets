import { UniswapGraphQLClient } from "@/config/apollo";
import { GetPoolsQueryVariables, OrderDirection, Pool_OrderBy } from "@/gql/graphql";
import { gql } from "@apollo/client";
import { Address } from "viem";

const GetPoolIdsDocument = gql(`
  query GetPoolIds(
    $first: Int!
    $where: Pool_filter
    $orderBy: Pool_orderBy!
    $orderDirection: OrderDirection!
  ) {
    pools(
      first: $first
      where: $where
      orderBy: $orderBy
      orderDirection: $orderDirection
    ) {
      id
    }
  }
`);
export async function getPoolIds(tokenPairs: { token0: Address; token1: Address }[]) {
  const maxAttempts = 10;
  let attempt = 0;
  let lastId: string | undefined;

  const ids: string[] = [];

  while (attempt < maxAttempts) {
    const { data } = await UniswapGraphQLClient.query<
      { pools: { id: string }[] },
      GetPoolsQueryVariables
    >({
      query: GetPoolIdsDocument,
      variables: {
        first: 1000,
        where: {
          and: [{ or: tokenPairs }, ...(lastId ? [{ id_lt: lastId }] : [])],
        },
        orderBy: Pool_OrderBy.Id,
        orderDirection: OrderDirection.Desc,
      },
    });

    if (!data) throw new Error("No pools found");

    const pools = data.pools;

    ids.push(...pools.map((p) => p.id));

    if (pools.length < 1000) break;

    lastId = pools[pools.length - 1].id;
    attempt++;
  }

  return ids;
}
