import { create } from "zustand";

/**
 * Where the request that is under way stands, for the open dialog to say (TxStatus). Only shown, never decided on:
 * the wallet is asked to `send` or to `sign`; then it `isSent` and waited for, with its `hash` once that is known.
 */
export const useSentTxStore = create<{
  asking?: "send" | "sign";
  isSent?: boolean;
  hash?: string;
  /** Which one it is, where a window sends more than one: "Approving USDC" */
  about?: string;
}>(() => ({}));

export const setSentTx = (isSent: boolean, hash?: string) => useSentTxStore.setState({ isSent, hash });

export const setTxAbout = (about?: string) => useSentTxStore.setState({ about });

/** Marks the time in which the wallet itself has the request, and nothing else */
export const whileAsking = async <T>(asking: "send" | "sign", request: () => Promise<T>): Promise<T> => {
  useSentTxStore.setState({ asking });
  try {
    return await request();
  } finally {
    useSentTxStore.setState({ asking: undefined });
  }
};
