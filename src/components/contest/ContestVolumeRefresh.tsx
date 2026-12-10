import { createPortal } from "react-dom";
import { useContest } from "./contestState";
import { RefreshVolumeButton } from "./RefreshVolumeButton";

/**
 * The volume refresh (RefreshVolumeButton) beside the contest page's "traded" figure. It used to sit
 * in the contest's over-time chart card, which the contest page no longer shows.
 */
export function ContestVolumeRefresh({ marketIds }: { marketIds: string[] }) {
  const { refreshSlot } = useContest();
  if (!refreshSlot || !marketIds.length) return null;
  return createPortal(<RefreshVolumeButton marketIds={marketIds} />, refreshSlot);
}
