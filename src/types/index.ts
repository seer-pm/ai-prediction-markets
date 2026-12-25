import { SupportedChain } from "@/utils/constants";
import { MarketStatus } from "@seer-pm/sdk";
import { GetPoolHourDatasQuery } from "@seer-pm/sdk/subgraph/swapr";
import { Address, TransactionReceipt } from "viem";

export interface PredictionRow {
  repo: string;
  parent: string;
  weight: number;
}

export interface OriginalityRow {
  repo: string;
  originality: number;
}

export interface L2Row {
  repo: string;
  dependency: string;
  weight: number;
}

export interface OctantRow {
  project: string;
  weight: number;
}

export interface ZcashRow {
  project: string;
  /** The user's estimate, in [0, 1], that coinholders approve this grant. */
  probability: number;
}

export interface TableData {
  repo: string;
  parent: string | null;
  currentPrice: number | null;
  predictedWeight: number | null;
  difference: number | null;
  outcomeId: string;
  hasPrediction: boolean;
  volumeUntilPrice: number;
  balance?: bigint;
  payout?: number;
  isOther: boolean;
}
export interface OriginalityTableData {
  repo: string;
  upPrice: number | null;
  downPrice: number | null;
  predictedOriginality: number | null;
  upDifference: number | null;
  downDifference: number | null;
  marketId: string;
  hasPrediction: boolean;
  volumeUntilUpPrice: number;
  volumeUntilDownPrice: number;
  // Prediction-independent sell bounds used by the UP+DOWN>1 arbitrage:
  // volume to push each pool to its proportional share of 1.
  volumeUntilUpEqual: number;
  volumeUntilDownEqual: number;
  /**
   * No trade can be sized here that stays within the number: a pool could not be read in full
   * (`PoolInfo.partial`), or it moved since its price was read. A run names the market instead.
   */
  heldBack?: boolean;
  upBalance?: bigint;
  downBalance?: bigint;
  wrappedTokens: Address[];
  collateralToken: Address;
  amount?: string;
}

/**
 * One Zcash market's row. Unlike `OriginalityTableData` these markets are top-level and
 * collateralized in sUSDS, so `collateralToken` is always the primary collateral and the mint
 * budget has to be divided across rows rather than replicated into each.
 */
export interface ZcashTableData {
  /** Proposal title — the predictions CSV joins on this. */
  project: string;
  applicant: string;
  requestedUsd: number;
  tier: string;
  yesPrice: number | null;
  noPrice: number | null;
  /** The user's number from the CSV, in [0, 1]. Null means no view. */
  predictedProbability: number | null;
  yesDifference: number | null;
  noDifference: number | null;
  marketId: string;
  hasPrediction: boolean;
  volumeUntilYesPrice: number;
  volumeUntilNoPrice: number;
  // Prediction-independent sell bounds used by the YES+NO>1 arbitrage:
  // volume to push each pool to its proportional share of 1.
  volumeUntilYesEqual: number;
  volumeUntilNoEqual: number;
  /**
   * No trade can be sized here that stays within the number: a pool could not be read in full
   * (`PoolInfo.partial`), or it moved since its price was read. A run names the market instead.
   */
  heldBack?: boolean;
  yesBalance?: bigint;
  noBalance?: bigint;
  /** `[YES, NO, INVALID]` — see `YES_INDEX`/`NO_INDEX` in `utils/zcashMarkets`. */
  wrappedTokens: Address[];
  collateralToken: Address;
  /** sUSDS this row may spend: its slice of the mint budget plus its own sell proceeds. */
  amount?: string;
}

export type ZcashQuoteType = "arb-sell" | "paired" | "dual-buy" | "dual-sell";

export interface ZcashQuoteResult {
  quoteType: ZcashQuoteType;
  quotes: UniswapQuoteTradeResult[];
  row: ZcashTableData;
  /** Complete sets to mint for this row before its sell legs can settle. */
  mintAmount?: string;
}

export interface ZcashTradeProps {
  tradeExecutor: Address;
  amount: string;
  /** Reads the prices as they are now and works each row out from them; throws if it cannot. */
  readRows: () => Promise<ZcashTableData[]>;
}

export interface OriginalityQuoteResult {
  quoteType: string;
  quotes: UniswapQuoteTradeResult[];
  row: OriginalityTableData;
  // Complete sets to mint for the arb-sell branch (mint exactly what we sell).
  mintAmount?: string;
}

export interface L2TableData {
  marketId: string;
  repo: string;
  dependency: string;
  currentPrice: number | null;
  predictedWeight: number | null;
  difference: number | null;
  outcomeId: string;
  hasPrediction: boolean;
  volumeUntilPrice: number;
  collateralToken: Address;
  wrappedTokens: Address[];
  balance?: bigint;
  payout?: number;
}

export interface TradeRequest {
  marketId: string;
  amount: number;
  side: "buy" | "sell";
}

export interface PoolInfo {
  liquidity: string;
  tick: string;
  token0: Address;
  token1: Address;
  ticks: { liquidityNet: string; tickIdx: string }[];
  feeTier?: string;
  /** Its list of ticks was too long to read in full, so nothing may be sized from it. */
  partial?: true;
}

export interface Token {
  address: Address;
  symbol: string;
  decimals: number;
  wrapped?: Token;
}

export type QuoteTradeFn = (
  chainId: number,
  account: Address | undefined,
  amount: string,
  outcomeToken: Token,
  collateralToken: Token,
  swapType: "buy" | "sell",
  /** The person's own price for this outcome, which the trade may not carry the pool past. */
  ownPrice?: number,
) => Promise<UniswapQuoteTradeResult>;

export interface UniswapQuoteTradeResult {
  value: bigint;
  decimals: number;
  buyToken: Address;
  sellToken: Address;
  sellAmount: string;
  swapType: "buy" | "sell";
  fee: number; // Uniswap V3 fee tier (100, 500, 3000, 10000)
  /** With the person's number: the pool price the swap may not go past */
  sqrtPriceLimitX96?: bigint;
  gasEstimate?: bigint;
  /** The pool's money ends before the whole amount is traded: `value` is for a part of it. */
  isPoolEmptied?: boolean;
}

export interface QuoteProps {
  account: Address;
  amount: string;
  tableData: TableData[];
}

export interface L2QuoteProps {
  account: Address;
  amount: string;
  tableData: L2TableData[];
}

export interface OriginalityQuoteProps {
  account: Address;
  tableData: OriginalityTableData[];
}

export interface TradeProps {
  tradeExecutor: Address;
  amount: string;
  getQuotesResult:
    | { quotes: UniswapQuoteTradeResult[]; mergeAmount: bigint; otherTokensFromMergeOther: bigint }
    | undefined;
  tableData: TableData[];
}

export interface OriginalityTradeProps {
  tradeExecutor: Address;
  amount: string;
  /** Reads the prices as they are now and works each row out from them; throws if it cannot. */
  readRows: () => Promise<OriginalityTableData[]>;
  /** The parent market the sUSDS is split on — round 2's or round 3's. */
  parentMarketId: Address;
  /** The parent's Invalid outcome token — the last leg of the merge that undoes a mint. */
  parentInvalidToken: Address;
  /**
   * Markets between the parent and the repo markets. A mint is split on each of them in turn, so
   * the parent's outcome tokens become the repo tokens the rows actually spend.
   */
  middleMarkets?: readonly {
    marketId: Address;
    collateralToken: Address;
    wrappedTokens: readonly Address[];
  }[];
}

export interface L2TradeProps {
  tradeExecutor: Address;
  amount: string;
  tableData: L2TableData[];
  getQuotesResults: { quotes: UniswapQuoteTradeResult[]; mergeAmount: bigint }[];
}

export interface ApprovalRequest {
  tokensAddresses: Address[];
  account: Address | undefined;
  spender: Address;
  amounts: bigint | bigint[];
  chainId: SupportedChain;
}

/**
 * Named stages of a batched run. A strategy is 5–20 sequential transactions,
 * so progress is reported as a phase plus a batch counter rather than a single
 * string that gets overwritten — see `RunLedger`.
 */
export type TxPhase =
  | "prices"
  | "authorize"
  | "mint"
  | "sell"
  | "requote"
  | "merge"
  | "buy"
  | "redeem"
  | "unwind"
  | "settle"
  | "work";

export type TxProgress = {
  phase: TxPhase;
  /** Human-readable detail for the current phase. */
  label: string;
  /** Batch counter within the phase, when there is more than one. */
  step?: number;
  of?: number;
  /**
   * This stage had nothing to do and was passed over. Reported explicitly so the ledger can say
   * so at the moment it happens — a silent skip left the row unchecked until the run ended and
   * then ticked it along with everything else, which reads as though nothing was happening.
   */
  skipped?: boolean;
  /** This stage's transaction just landed. Changes no row: it is what the run's receipt is made of. */
  receipt?: TransactionReceipt;
};

export type TxStateChange = (progress: TxProgress) => void;

export type CallBatchesInput = {
  calls: {
    to: `0x${string}`;
    value?: bigint;
    data: `0x${string}`;
    /** The position this call sells. Left out of its batch, it is named in the result. */
    sale?: string;
  }[];
  message: string;
  /** Which stage of the run this batch belongs to. Defaults to "work". */
  phase?: TxPhase;
  step?: number;
  of?: number;
  skipFailCalls?: boolean;
}[];

/** viem/wagmi errors carry a `shortMessage` that reads better than the full `message`. */
export type BatchTxError = Error & { shortMessage?: string };

/**
 * Outcome of a multi-batch submission. `executedCalls` counts the calls that actually made it
 * on-chain, so callers can tell "every call was pruned during simulation" apart from "the batch
 * simulated fine but nothing was ever broadcast".
 */
export type BatchTxResult =
  | {
      status: true;
      receipt?: TransactionReceipt;
      executedCalls: number;
      prunedCalls: number;
      skippedBatches: number;
      /** Positions whose sale was among the pruned calls, by name. */
      notSold?: string[];
    }
  | {
      status: false;
      error: BatchTxError;
      /**
       * Batches that landed before the failure. A run that mints in its first batches and trades
       * in later ones needs this to tell "nothing happened" from "the mint landed, then it stopped".
       */
      completedBatches: number;
    };

export type PoolHourData = {
  token0Price: string;
  token1Price: string;
  periodStartUnix: number;
  sqrtPrice: string;
  liquidity: string;
  pool: {
    id: string;
    /**
     * The pool's liquidity *right now*, not during the hour the candle covers: `pool` is a subgraph
     * relation, so it resolves to the entity's current state on every row. That is what separates a
     * pool whose LP withdrew from one that simply has not been traded in a while — the sibling
     * `liquidity` field above cannot, since a candle only exists for hours the pool was touched.
     * Optional because blobs written before it was carried through do not have it.
     */
    liquidity?: string;
    token0: { id: string; name: string };
    token1: { id: string; name: string };
  };
};

export type PoolHourDatasSets = GetPoolHourDatasQuery["poolHourDatas"][];

/** One trade in an outcome's pool: unix seconds, log index in its block, the price it left */
export type ChartTrade = [time: number, logIndex: number, price: number];

export type ChartWithMarketData = {
  poolHourDatas: PoolHourData[];
  /** Every trade, oldest first. Absent on a row stored before single trades were kept. */
  trades?: ChartTrade[];
  marketId: string;
  outcomeName: string;
  outcomeId: Address;
  collateral: Address;
}[];

/**
 * A chart line, ready to draw.
 *
 * Built once by the background job (`netlify/functions/utils/buildChartSeries.ts`) rather than in the
 * browser: a contest runs 40-100 outcomes at a time, and working raw `PoolHourData` out per outcome is
 * what made the charts slow to appear.
 */
export type ChartSeries = {
  marketId: string;
  outcomeName: string;
  outcomeId: Address;
  /** [unix seconds, price]: when a price began. It holds until the next point, so draw it as steps. */
  points: [number, number][];
  /** Latest resolvable price. Drives the legend readout and its sort order. */
  lastPrice: number | null;
  /**
   * When the outcome's pools were emptied: where a finished contest's line ends. Null while they hold
   * money; absent from rows stored before this was.
   */
  drainedAt?: number | null;
};

/**
 * One row of a Zcash NU7 predictions CSV: `question,outcome,prediction`.
 *
 * The only contest whose markets are categorical, so a row has to name both the ballot question and
 * which outcome within it. Both identifiers already exist and are stable — see
 * `@/utils/zcashNu7Markets` for the question numbering and `parseZcashNu7CSV` for the outcome one.
 */
export interface ZcashNu7Row {
  /** 1-based ballot number — matches `ZcashNu7Market.id`. */
  question: number;
  /**
   * 1-based over this market's *substantive* outcomes. Invalid is never numbered: it is always the
   * last on-chain outcome (`invalidIndexOf`), has no pool, and its price is always null, so it can
   * be neither predicted nor traded.
   */
  outcome: number;
  /**
   * The absolute pool price this one outcome should trade at, in [0, 1]. Not a share of the
   * question and not normalised — every NU7 outcome has its own pool, so a target on outcome 2 is
   * executable whatever was said (or left unsaid) about outcome 3. Targets within a question
   * therefore need not sum to 1.
   */
  prediction: number;
}

/** One substantive outcome of one NU7 market, diffed against the user's number. */
export interface ZcashNu7OutcomeRow {
  /**
   * Index into `outcomes` / `wrappedTokens` / `prices` / `pools`. The only index the router and the
   * pool lookups may ever be given — see `substantiveIndexes` in `useProcessZcashNu7Predictions`.
   */
  outcomeIndex: number;
  /** The 1-based number the CSV uses, and the badge printed on the card. */
  outcomeNumber: number;
  /** Outcome label, verbatim from chain. */
  outcome: string;
  token: Address;
  /** Null when this outcome has no pool. */
  price: number | null;
  /** The user's target, clamped to [MIN_PRICE, 1 - MIN_PRICE]. Null means no view. */
  target: number | null;
  /** `target - price`. Null when either is null. */
  difference: number | null;
  /** Swap input to move this pool to `target`: collateral for a buy, outcome tokens for a sell. */
  volumeUntilPrice: number;
  balance?: bigint;
  hasPrediction: boolean;
}

export interface ZcashNu7TableData {
  marketId: Address;
  /** 1-based ballot number. */
  question: number;
  shortName: string;
  marketName: string;
  collateralToken: Address;
  /** EVERY outcome token in on-chain order, Invalid included — `splitPosition` needs the whole set. */
  wrappedTokens: Address[];
  /** Substantive outcomes only, in on-chain order. */
  outcomes: ZcashNu7OutcomeRow[];
  marketStatus: MarketStatus;
  /** sUSDS this market may spend — its slice of the mint budget. Set by the allocator. */
  amount?: string;
}

/** Informative only, for debugging a run — nothing branches on it. */
export type ZcashNu7QuoteType = "sell" | "buy" | "mixed";

export interface ZcashNu7QuoteResult {
  quoteType: ZcashNu7QuoteType;
  /** Sells first, then buys. The order is load-bearing — see `getZcashNu7Quote`. */
  quotes: UniswapQuoteTradeResult[];
  row: ZcashNu7TableData;
  /** Complete sets to mint for this market before its sell legs can settle. */
  mintAmount?: string;
}

export interface ZcashNu7TradeProps {
  tradeExecutor: Address;
  amount: string;
  tableData: ZcashNu7TableData[];
}
