// Zcash Grants Round 2 closed on 29 Dec 2026 and the money left its pools that day. The tests that trade
// on it run the chain copy as it was before that, and hand the page that day's figures, read from the
// copy itself: the site's data function only knows the pools as they are now. Until another yes/no
// contest opens, this is what keeps the trade box and the CSV run on such a contest tested.
import { parseAbi } from 'viem';

/** Optimism block of 29 Dec 2026, 00:00 UTC: every pool still held its money */
export const OPEN_BLOCK = 161451811;

const V3_FACTORY = '0x1F98431c8aD98523631AE4a59f267346ea31F984';
const SUSDS = '0xb5b2dc7fd34c249f4be7fb1fcea07950784229e0';
const abi = parseAbi([
  'function getPool(address, address, uint24) view returns (address)',
  'function slot0() view returns (uint160, int24, uint16, uint16, uint16, uint8, bool)',
  'function liquidity() view returns (uint128)',
  'function ticks(int24) view returns (uint128, int128, uint256, uint256, int56, uint160, uint32, bool)',
]);

/**
 * The answer of get-zcash-markets-data?round=zcash-q4 as it would have read on the copy: the live answer's
 * markets and lists of ticks, with every pool's price and money read from the copy, and no result yet.
 */
export async function zcashAtOpen(chain, site) {
  const answer = await (await fetch(`${site}/.netlify/functions/get-zcash-markets-data?round=zcash-q4&fresh=1`)).json();
  const read = (contracts) => chain.client.multicall({ contracts, allowFailure: false, batchSize: 2 ** 14 });
  const sides = Object.values(answer.marketsData).flatMap((row) => ['yes', 'no'].filter((side) => row[`${side}Pool`]).map((side) => ({ row, side })));
  const pools = await read(sides.map(({ row, side }) => {
    const { token0, token1, feeTier } = row[`${side}Pool`];
    return { address: V3_FACTORY, abi, functionName: 'getPool', args: [token0, token1, Number(feeTier ?? 100)] };
  }));
  const state = await read(pools.flatMap((address) => ['slot0', 'liquidity'].map((functionName) => ({ address, abi, functionName }))));
  const ticks = await read(sides.flatMap(({ row, side }, i) =>
    row[`${side}Pool`].ticks.map(({ tickIdx }) => ({ address: pools[i], abi, functionName: 'ticks', args: [Number(tickIdx)] }))));
  let next = 0;
  sides.forEach(({ row, side }, i) => {
    const pool = row[`${side}Pool`];
    const tick = state[2 * i][1];
    const isToken0 = pool.token0.toLowerCase() !== SUSDS;
    Object.assign(pool, { tick: String(tick), liquidity: String(state[2 * i + 1]), price: 1.0001 ** (isToken0 ? tick : -tick) });
    pool.ticks = pool.ticks.map(({ tickIdx }) => ({ tickIdx, liquidityNet: String(ticks[next++][1]) }));
    row[`${side}Price`] = pool.price;
  });
  for (const market of answer.markets) Object.assign(market, { marketStatus: 'open', payoutReported: false, payoutNumerators: market.payoutNumerators.map(() => '0') });
  answer.pricesBehindMs = 0;
  if (!sides.some(({ row, side }) => BigInt(row[`${side}Pool`].liquidity) > 0n)) throw new Error('the copy holds no money in any Round 2 pool: was it started at OPEN_BLOCK?');
  return answer;
}
