import { ApolloClient, InMemoryCache, HttpLink } from "@apollo/client";
import { UNISWAP_GRAPHQL_URL } from "../../codegen";

export const UniswapGraphQLClient = new ApolloClient({
  link: new HttpLink({ uri: UNISWAP_GRAPHQL_URL }),
  cache: new InMemoryCache(),
  // Only the Netlify functions use this client, and one function instance answers many requests.
  // With Apollo's default (cache-first) every answer after the first repeated the prices read when
  // the instance started, for as long as it stayed warm. The CDN is the cache here.
  defaultOptions: { query: { fetchPolicy: "no-cache" } },
});
