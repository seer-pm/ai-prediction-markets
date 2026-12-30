import { TAB_CONTESTS } from "./contests";

/** The contests that have closed, in the list's order: what the Ended contests page shows */
export const ENDED_CONTESTS = TAB_CONTESTS.filter((c) => c.finished);

export const isEndedContest = (id?: string | null): boolean => ENDED_CONTESTS.some((c) => c.id === id);

/** False when every contest on offer has closed */
export const hasLiveContest = (): boolean => TAB_CONTESTS.some((c) => !c.finished);
