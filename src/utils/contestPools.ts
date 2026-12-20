/**
 * Which pool is a contest's own. This is the one place that says so: the prices a page shows, the
 * sizes a run works out and the quotes it trades on all go by it, so they are always about the same
 * pool. Uniswap has at most one pool per pair and fee tier.
 *
 * A new kind of pool, such as Seer's v4 one, is added here: it is known by its whole key (its hook,
 * fee and spacing), never by how much money is in it.
 *
 * The Buy/Sell box goes by it too (`mainPool` in lib/outcomeTrade/pools).
 *
 * To do with the first contest funded on v4: its entry says which kind of pool is its own, and this rule
 * and `mainPool` go by that. Today both take the 0.01% v3 pool wherever there is one.
 */
export const CONTEST_FEE_TIER = 100; // 0.01%

export const isContestPool = (pool: { feeTier?: string | number | null }) =>
  Number(pool.feeTier) === CONTEST_FEE_TIER;
