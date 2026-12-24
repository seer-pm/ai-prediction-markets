import { CHAIN_ID } from "@/utils/constants";
import type { Address } from "viem";
import { getUniswapQuote } from "./getQuote";
import * as plan from "./planZcashQuotes";
import { wholeSale } from "./wholeSale";

/**
 * The Zcash quotes as the website asks for them: the planning is in `planZcashQuotes.ts`, which the
 * command-line script (`agent/`) shares, and this hands it the website's own quoter.
 */
export { ZCASH_QUOTE_ATTEMPTS, type ZcashQuoteFailure } from "./planZcashQuotes";

const quoterFor =
  (account: Address): plan.ZcashLegQuoter =>
  (amount, outcomeToken, collateralToken, action, ownPrice) =>
    getUniswapQuote(CHAIN_ID, account, amount, outcomeToken, collateralToken, action, ownPrice);

type From<T extends (props: never) => unknown> = Omit<Parameters<T>[0], "quote"> & {
  account: Address;
};

export const getSellFromBalanceZcashQuotes = ({
  account,
  ...props
}: From<typeof plan.getSellFromBalanceZcashQuotes>) =>
  plan.getSellFromBalanceZcashQuotes({ quote: quoterFor(account), ...props });

export const getSellAllZcashQuotes = ({
  account,
  ...props
}: From<typeof plan.getSellAllZcashQuotes>) =>
  plan.getSellAllZcashQuotes({ quote: wholeSale(quoterFor(account)), ...props });

export const getZcashQuotes = ({ account, ...props }: From<typeof plan.getZcashQuotes>) =>
  plan.getZcashQuotes({ quote: quoterFor(account), ...props });
