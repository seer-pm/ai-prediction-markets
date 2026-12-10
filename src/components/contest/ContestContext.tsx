import { useMemo, type ReactNode } from "react";
import type { MineRows } from "./contestMine";
import { ContestContext } from "./contestState";

export function ContestProvider({
  finished,
  contestId,
  rail,
  publishMine,
  refreshSlot,
  children,
}: {
  finished: boolean;
  contestId?: string;
  rail?: HTMLElement | null;
  publishMine?: (rows: MineRows | null) => void;
  refreshSlot?: HTMLElement | null;
  children: ReactNode;
}) {
  const value = useMemo(
    () => ({ finished, contestId, rail, publishMine, refreshSlot }),
    [finished, contestId, rail, publishMine, refreshSlot],
  );
  return <ContestContext.Provider value={value}>{children}</ContestContext.Provider>;
}
