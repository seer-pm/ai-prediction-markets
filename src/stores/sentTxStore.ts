import { create } from "zustand";

/**
 * What a request belongs to. A run goes on with its window put away, and a deposit can be made beside it: each
 * window shows the requests of its own action alone, and never says "Sent" about another one's.
 */
export type TxOf =
  | "run"
  | "create"
  | "deposit"
  | "withdraw"
  | "convert"
  | "trade"
  | "redeem"
  | "recover"
  | "profile"
  | "predictions";

/**
 * Where the request that is under way stands, for the open dialog to say (TxStatus). Only shown, never decided on:
 * the wallet is asked to `send` or to `sign`; then it `isSent` and waited for, with its `hash` once that is known.
 */
export interface TxState {
  asking?: "send" | "sign";
  isSent?: boolean;
  hash?: string;
  /** Which one it is, where a window sends more than one: "Approving USDC" */
  about?: string;
}

const NONE: TxState = {};
const useSentTxStore = create<Partial<Record<TxOf, TxState>>>(() => ({}));

export const useSentTx = (of: TxOf): TxState => useSentTxStore((s) => s[of]) ?? NONE;

export const setTxState = (of: TxOf, state: TxState) =>
  useSentTxStore.setState((s) => ({ [of]: { ...s[of], ...state } }));

/** Marks the time in which the wallet itself has the request, and nothing else */
export const whileAsking = async <T>(of: TxOf, asking: "send" | "sign", request: () => Promise<T>): Promise<T> => {
  setTxState(of, { asking });
  try {
    return await request();
  } finally {
    setTxState(of, { asking: undefined });
  }
};
