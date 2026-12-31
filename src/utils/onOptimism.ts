import {
  getAccount,
  sendCalls as batch,
  sendTransaction as send,
  signMessage as sign,
  switchChain,
  watchAccount,
  writeContract as write,
} from "@wagmi/core";
import type { Account, Address } from "viem";
import { config } from "@/config/wagmi";
import { whileAsking, type TxOf } from "@/stores/sentTxStore";
import { CHAIN_ID } from "./constants";
import { createWalletGuard } from "./walletGuard";

const { switchToOptimism, readyFor } = createWalletGuard({
  optimism: CHAIN_ID,
  getAccount: () => getAccount(config),
  switchChain: () => switchChain(config, { chainId: CHAIN_ID }),
  watchAccount: (onChange) => watchAccount(config, { onChange }),
});

export { switchToOptimism };

const readyWith = async (account?: Address | Account | null) => {
  if (!account) throw new Error("No account was given to send from.");
  await readyFor(typeof account === "string" ? account : account.address);
};

/*
  Every transaction and signature asked of the person's wallet goes through these four, never straight through
  wagmi (eslint.config.js): the network and the account are checked at the moment of sending, since a wallet can
  change both at any time. On another network they ask for the switch and go on after it. `account` is the one
  this was started with: without it wagmi takes whichever the wallet is on now. `of` is the action it belongs to,
  whose window alone shows it.

  Session keys are not part of this: they sign by themselves, on Optimism (lib/on-chain/sessionWallet).
*/

export const writeContract = (of: TxOf) =>
  (async (c, parameters) => {
    await readyWith(parameters.account);
    return whileAsking(of, "send", () => write(c, { ...parameters, chainId: CHAIN_ID } as typeof parameters));
  }) as typeof write;

export const sendTransaction = (of: TxOf) =>
  (async (c, parameters) => {
    await readyWith(parameters.account);
    return whileAsking(of, "send", () => send(c, { ...parameters, chainId: CHAIN_ID } as typeof parameters));
  }) as typeof send;

export const sendCalls = (of: TxOf) =>
  (async (c, parameters) => {
    await readyWith(parameters.account);
    return whileAsking(of, "send", () => batch(c, { ...parameters, chainId: CHAIN_ID } as typeof parameters));
  }) as typeof batch;

export const signMessage =
  (of: TxOf): typeof sign =>
  async (c, parameters) => {
    await readyWith(parameters.account);
    return whileAsking(of, "sign", () => sign(c, parameters));
  };
