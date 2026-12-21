import { createContext, useContext } from "react";
import type { HoldingsState, MineRows } from "./contestMine";

export interface ContestState {
  /** True once the contest has ended and its markets are no longer traded. */
  finished: boolean;
  /** The contest's registry id (`@/utils/contests`), when it renders inside the workspace. */
  contestId?: string;
  /**
   * Where the run actions render: the workspace's right-hand rail. Null until the rail has
   * mounted, and absent outside the workspace (the withdraw page), where they stay inline.
   */
  rail?: HTMLElement | null;
  /**
   * The contest page's ranking: the reader's own figures per row (balance, target, difference),
   * drawn as a line under each row. Absent outside the contest page.
   */
  publishMine?: (rows: MineRows | null, holdings?: HoldingsState) => void;
  /** Brings the trade card into view: on a phone it is in a sheet that starts closed. */
  showCard?: () => void;
  /** Beside the page's "traded" figure: where the volume refresh button renders. */
  refreshSlot?: HTMLElement | null;
  /** Above the page's ranking: where the contest's prices-over-time chart renders (ContestChart). */
  chartSlot?: HTMLElement | null;
}

export const ContestContext = createContext<ContestState>({ finished: false });

/**
 * Whether the surrounding contest is still running.
 *
 * Authored once in the registry (`@/utils/contests`) and read here, so a contest can't drift
 * out of step with the label it is filed under.
 */
export const useContest = () => useContext(ContestContext);
