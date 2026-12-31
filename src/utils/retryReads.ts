import { queryClient } from "@/config/queryClient";

/** "Try again" of a page or a chart: asks again for everything on it that could not be read. Only reads. */
export const retryFailedReads = () =>
  queryClient.refetchQueries({ type: "active", predicate: ({ state }) => state.status === "error" });
