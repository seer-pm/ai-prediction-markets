/**
 * Links to one market, or one outcome of it, on Seer.
 *
 * No list of contests here: each row of a contest page carries a `SeerRef` made from the market data
 * it was drawn from (src/infofi/live/build.ts), so a new contest has its links as soon as it has rows.
 */
export interface SeerRef {
  chainId: number;
  /** The market's own address */
  id: string;
  /**
   * The outcome's position in the market's own on-chain list, "Invalid" counted: never its place on
   * screen, which is sorted and leaves outcomes out.
   */
  outcome?: number;
}

/** Whether each of a page's outcomes is a market of its own, as in Zcash Grants, and no two belong to one market */
export const areOwnMarkets = (rows: { seer: SeerRef }[]) =>
  new Set(rows.map(({ seer }) => `${seer.chainId}-${seer.id.toLowerCase()}`)).size === rows.length;

/** Seer takes a market by its address; the readable name it has for some is not needed. */
export const seerMarketUrl = ({ chainId, id, outcome }: SeerRef) =>
  `https://app.seer.pm/markets/${chainId}/${id}${outcome === undefined ? "" : `?outcome=${outcome}`}`;
