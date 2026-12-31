/*
  The number of the last transaction that was sent and not yet confirmed, kept in this browser alone. After a reload
  the page looks it up and says what became of it (components/SentBefore). It is only ever read: nothing is sent,
  or offered to be sent again, because of it. Runs have a record of their own that also decides (lib/on-chain/sentOnce).
*/

const KEY = "deep:sent";
const DAY = 24 * 60 * 60_000;

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;
/** Private browsing can refuse it: then a reload forgets, as it did before */
const browser = (): Store | undefined => {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
};

export const rememberSent = (
  hash: string,
  store = browser(),
  now = Date.now(),
) => {
  try {
    store?.setItem(KEY, JSON.stringify({ hash, at: now }));
  } catch {
    // full or refused
  }
};

/** Its outcome is known, or the reader has seen what there is to know */
export const forgetSent = (hash: string, store = browser()) => {
  try {
    // another tab may have sent a newer one since
    if (sentBefore(store) === hash) store?.removeItem(KEY);
  } catch {
    // refused
  }
};

export const sentBefore = (
  store = browser(),
  now = Date.now(),
): string | undefined => {
  try {
    const { hash, at } = JSON.parse(store?.getItem(KEY) ?? "{}");
    if (!/^0x[0-9a-f]{64}$/i.test(hash)) return undefined;
    return now - at < DAY ? hash : undefined;
  } catch {
    return undefined;
  }
};

export type SentState = "waiting" | "done" | "failed";

/**
 * What the network says about it. "waiting" for no receipt; undefined when no node answered. A plain request, so that
 * the pages that only show numbers need no wallet code for it.
 */
export const lookUpSent = async (
  hash: string,
  nodes: string[],
  ask: typeof fetch = fetch,
): Promise<SentState | undefined> => {
  let answer: SentState | undefined;
  for (const node of nodes) {
    try {
      const res = await ask(node, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "eth_getTransactionReceipt",
          params: [hash],
        }),
        signal:
          "timeout" in AbortSignal ? AbortSignal.timeout(10_000) : undefined,
      });
      const { result, error } = await res.json();
      if (error || result === undefined) continue;
      if (result?.status === "0x1") return "done";
      if (result?.status === "0x0") return "failed";
      // one node can be behind: the next one is asked as well
      answer = "waiting";
    } catch {
      // the next one
    }
  }
  return answer;
};
