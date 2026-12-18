import { useMemo, type ReactNode } from "react";
import type { MineRows } from "./contestMine";
import { ContestContext } from "./contestState";

export function ContestProvider({
  finished,
  contestId,
  rail,
  publishMine,
  refreshSlot,
  chartSlot,
  children,
}: {
  finished: boolean;
  contestId?: string;
  rail?: HTMLElement | null;
  publishMine?: (rows: MineRows | null) => void;
  refreshSlot?: HTMLElement | null;
  chartSlot?: HTMLElement | null;
  children: ReactNode;
}) {
  const value = useMemo(
    () => ({ finished, contestId, rail, publishMine, refreshSlot, chartSlot }),
    [finished, contestId, rail, publishMine, refreshSlot, chartSlot],
  );
  return <ContestContext.Provider value={value}>{children}</ContestContext.Provider>;
}
