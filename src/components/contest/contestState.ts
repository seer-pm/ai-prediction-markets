import { createContext, useContext } from "react";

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
}

export const ContestContext = createContext<ContestState>({ finished: false });

/**
 * Whether the surrounding contest is still running.
 *
 * Authored once in the registry (`@/utils/contests`) and read here, so a contest can't drift
 * out of step with the label it is filed under.
 */
export const useContest = () => useContext(ContestContext);
