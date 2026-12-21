import { config } from "@/config/wagmi";
import { CONTEST_FEE_TIER } from "@/utils/contestPools";
import type { SeerRef } from "@/utils/seerLinks";
import { getBlockNumber, readContracts } from "@wagmi/core";
import { BaseError, ContractFunctionZeroDataError, parseAbi, zeroAddress, type Address } from "viem";
import { tradeChain, type TradeChain } from "./chains";
import { isToken0, sharePrice, v4PoolId, v4PoolKey, type Pool } from "./pools";

const marketAbi = parseAbi([
  "function numOutcomes() view returns (uint256)",
  "function parentMarket() view returns (address)",
  "function conditionId() view returns (bytes32)",
  "function outcomes(uint256) view returns (string)",
  "function wrappedOutcome(uint256) view returns (address, bytes)",
]);
const payoutAbi = parseAbi(["function payoutDenominator(bytes32) view returns (uint256)"]);
const factoryAbi = parseAbi(["function getPool(address, address, uint24) view returns (address)"]);
const poolAbi = parseAbi([
  "function slot0() view returns (uint160, int24, uint16, uint16, uint16, uint8, bool)",
  "function liquidity() view returns (uint128)",
]);
const stateViewAbi = parseAbi([
  "function getSlot0(bytes32) view returns (uint160, int24, uint24, uint24)",
  "function getLiquidity(bytes32) view returns (uint128)",
]);

export interface Outcome {
  /** Its place in the market's on-chain list */
  index: number;
  name: string;
  token: Address;
}

export interface TradeMarket {
  /** Paid for with another market's outcome token, not with the chain's collateral */
  isConditional: boolean;
  /** It has paid out: its shares are worth what they redeem for, whatever its pools say */
  isSettled: boolean;
  /** The outcomes to choose between here, "Invalid" left out: all of a small market, else the picked one */
  outcomes: Outcome[];
}

/** More than these and the contest's own ranking is the place to choose */
const MAX_CHOICES = 4;

/** What the market itself says, whichever contest it is in. `null` on a chain the box cannot trade on. */
export async function readMarket({ chainId: on, id, outcome = 0 }: SeerRef): Promise<TradeMarket | null> {
  const chain = tradeChain(on);
  if (!chain) return null;
  const chainId = on as never;
  const market = { address: id as Address, abi: marketAbi } as const;
  const [count, parent, condition] = await readContracts(config, {
    allowFailure: false,
    contracts: [
      { ...market, chainId, functionName: "numOutcomes" },
      { ...market, chainId, functionName: "parentMarket" },
      { ...market, chainId, functionName: "conditionId" },
    ],
  });
  // numOutcomes leaves "Invalid" out, which the market lists last
  const indexes = Number(count) <= MAX_CHOICES ? Array.from({ length: Number(count) }, (_, i) => i) : [outcome];
  const [names, tokens, [denominator]] = await Promise.all([
    readContracts(config, {
      allowFailure: false,
      contracts: indexes.map((i) => ({ ...market, chainId, functionName: "outcomes" as const, args: [BigInt(i)] as const })),
    }),
    readContracts(config, {
      allowFailure: false,
      contracts: indexes.map((i) => ({ ...market, chainId, functionName: "wrappedOutcome" as const, args: [BigInt(i)] as const })),
    }),
    readContracts(config, {
      allowFailure: false,
      contracts: [
        {
          address: chain.conditionalTokens,
          abi: payoutAbi,
          chainId,
          functionName: "payoutDenominator",
          args: [condition],
        },
      ],
    }),
  ]);
  return {
    isConditional: parent !== zeroAddress,
    isSettled: denominator > 0n,
    outcomes: indexes.map((index, i) => ({ index, name: names[i], token: tokens[i][0] })),
  };
}

/** How far back an earlier price is looked up, in seconds: half an hour and six hours */
const EARLIER = [1800, 21_600];

/** Nothing at that address in that block, as opposed to a read that failed */
const isNotThereYet = (error: unknown) => error instanceof BaseError && !!error.walk((e) => e instanceof ContractFunctionZeroDataError);

/**
 * Collateral per share in the contest's own pool at those moments, for a person to hold the price now
 * against. One the pool did not exist at yet is left out; one that could not be read is an error, for the
 * other alone would pass for both.
 */
export async function readEarlierPrices(chain: TradeChain, token: Address, collateral: Address): Promise<number[]> {
  const chainId = chain.id as never;
  const [[address], latest] = await Promise.all([
    readContracts(config, {
      allowFailure: false,
      contracts: [{ address: chain.v3.factory, abi: factoryAbi, chainId, functionName: "getPool", args: [token, collateral, CONTEST_FEE_TIER] }],
    }),
    getBlockNumber(config, { chainId }),
  ]);
  const slots = await Promise.allSettled(
    EARLIER.map((seconds) =>
      readContracts(config, {
        allowFailure: false,
        blockNumber: latest - BigInt(Math.floor(seconds / chain.blockSeconds)),
        contracts: [{ address, abi: poolAbi, chainId, functionName: "slot0" }],
      }),
    ),
  );
  const failed = slots.find((slot) => slot.status === "rejected" && !isNotThereYet(slot.reason));
  if (failed) throw new Error("The earlier prices could not be read.", { cause: failed });
  const prices = slots.flatMap((slot) =>
    slot.status === "fulfilled" && slot.value[0][0] > 0n ? [sharePrice(slot.value[0][0], isToken0(token, collateral))] : [],
  );
  if (!prices.length) throw new Error("There are no earlier prices.");
  return prices;
}

/** The contest's own v3 pool of this pair and Seer's v4 one, as they are now: those that have a price */
export async function readPools(chain: TradeChain, token: Address, collateral: Address): Promise<Pool[]> {
  const chainId = chain.id as never;
  const key = v4PoolKey(chain, token, collateral);
  const id = v4PoolId(key);
  const [[address], slot, liquidity] = await Promise.all([
    readContracts(config, {
      allowFailure: false,
      contracts: [
        {
          address: chain.v3.factory,
          abi: factoryAbi,
          chainId,
          functionName: "getPool",
          args: [token, collateral, CONTEST_FEE_TIER],
        },
      ],
    }),
    readContracts(config, {
      allowFailure: false,
      contracts: [{ address: chain.v4.stateView, abi: stateViewAbi, chainId, functionName: "getSlot0", args: [id] }],
    }),
    readContracts(config, {
      allowFailure: false,
      contracts: [{ address: chain.v4.stateView, abi: stateViewAbi, chainId, functionName: "getLiquidity", args: [id] }],
    }),
  ]);
  const pools: Pool[] = [];
  if (address !== zeroAddress) {
    const [[v3Slot], [v3Liquidity]] = await Promise.all([
      readContracts(config, { allowFailure: false, contracts: [{ address, abi: poolAbi, chainId, functionName: "slot0" }] }),
      readContracts(config, { allowFailure: false, contracts: [{ address, abi: poolAbi, chainId, functionName: "liquidity" }] }),
    ]);
    pools.push({ kind: "v3", fee: CONTEST_FEE_TIER, sqrtPriceX96: v3Slot[0], liquidity: v3Liquidity });
  }
  // The manager answers zero for a pool nobody has opened
  pools.push({ kind: "v4", key, sqrtPriceX96: slot[0][0], liquidity: liquidity[0] });
  return pools.filter((pool) => pool.sqrtPriceX96 > 0n);
}
