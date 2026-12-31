import { queryClient } from "@/config/queryClient";
import { useCallback, useSyncExternalStore } from "react";
import type { Address } from "viem";

const readsOf = (holder: Address | undefined) =>
  holder
    ? queryClient.getQueryCache().findAll({ queryKey: ["useTokensBalances", holder], type: "active" })
    : [];

/** A failed read of token balances comes back as an empty list (`fetchTokensBalances`), which looks like "holds nothing" */
const isUnread = ({ queryKey, state }: ReturnType<typeof readsOf>[number]) =>
  state.fetchStatus === "idle" &&
  ((state.status === "error" && !state.data) ||
    (Array.isArray(state.data) && Array.isArray(queryKey[2]) && state.data.length < queryKey[2].length));

const subscribe = (onChange: () => void) => queryClient.getQueryCache().subscribe(onChange);

/** Whether some of what `holder` holds could not be read, for the windows that would say it holds nothing */
export function useUnreadBalances(holder: Address | undefined) {
  const unread = useSyncExternalStore(subscribe, () => readsOf(holder).some(isUnread));
  const readAgain = useCallback(
    () => Promise.all(readsOf(holder).filter(isUnread).map((query) => queryClient.refetchQueries({ queryKey: query.queryKey }))),
    [holder],
  );
  return { isUnread: unread, readAgain };
}
