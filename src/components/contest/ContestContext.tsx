import { useMemo, type ReactNode } from "react";
import { ContestContext, type ContestState } from "./contestState";

export function ContestProvider({
  finished,
  contestId,
  rail,
  publishMine,
  csv,
  refreshSlot,
  chartSlot,
  children,
}: ContestState & { children: ReactNode }) {
  const value = useMemo(
    () => ({ finished, contestId, rail, publishMine, csv, refreshSlot, chartSlot }),
    [finished, contestId, rail, publishMine, csv, refreshSlot, chartSlot],
  );
  return <ContestContext.Provider value={value}>{children}</ContestContext.Provider>;
}
