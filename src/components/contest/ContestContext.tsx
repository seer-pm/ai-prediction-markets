import { useMemo, type ReactNode } from "react";
import { ContestContext } from "./contestState";

export function ContestProvider({
  finished,
  contestId,
  rail,
  children,
}: {
  finished: boolean;
  contestId?: string;
  rail?: HTMLElement | null;
  children: ReactNode;
}) {
  const value = useMemo(() => ({ finished, contestId, rail }), [finished, contestId, rail]);
  return <ContestContext.Provider value={value}>{children}</ContestContext.Provider>;
}
