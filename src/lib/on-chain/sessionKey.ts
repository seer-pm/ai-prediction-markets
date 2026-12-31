import { TradeExecutorAbi } from "@/abis/TradeExecutorAbi";
import { config } from "@/config/wagmi";
import { useOwnTradeStore } from "@/stores/ownTradeStore";
import type { TxStateChange } from "@/types";
import { isTwoStringsEqual } from "@/utils/common";
import {
  estimateFeesPerGas,
  getBalance,
  readContract,
} from "@wagmi/core";
import { Address } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { handleTx, nextNonce, noteNonce, noteSentBlock, waitForSentBlock } from "../toastify";
import { CHAIN_ID, OPTIMISM_MAX_TX_GAS } from "@/utils/constants";
import { TradeError, unconfirmedBatch, UnconfirmedError } from "@/utils/errors";
import { sendTransaction, writeContract } from "@/utils/onOptimism";
import { WalletStopError } from "@/utils/walletGuard";
import { shortOfEth } from "./runGas";
import { fateOf, forgetBatch, hasOpenBatch, notedBatch, type SentBatch } from "./sentOnce";
import { createSessionWallet } from "./sessionWallet";

type SessionKeyData = {
  privateKey: `0x${string}`;
  address: `0x${string}`;
  createdAt: number;
  /**
   * Whether a permission was ever granted to this key. Only a key that held one is rotated: one
   * that never did (fresh, or its grant was rejected) has had no power to leak. Keys stored before
   * this field existed have all been granted, so a missing value counts as granted.
   */
  granted?: boolean;
  /**
   * The wallet that put gas on it, and so the one its leftover gas goes back to. Missing on a key
   * that was never funded, and on keys stored before this field existed.
   */
  owner?: Address;
};

/** A key rotated out, kept until the gas it holds has been swept back to its owner. */
type RetiredSessionKey = {
  privateKey: `0x${string}`;
  address: `0x${string}`;
  /**
   * The wallet that funded it, and so the one its leftover gas goes back to. Missing when that is
   * not known: the key then keeps its gas until a trade wallet that still permits it is opened.
   */
  owner?: Address;
  retiredAt: number;
};

/**
 * The session key, in localStorage so a run survives a reload.
 *
 * A key holding a permission can make the trade wallet execute any call, so it is rotated: each new
 * permission goes to a fresh key (see `authorizeSessionKey`) and a copy of an old one is useless once
 * its hour ends. It used to be meant to clear on reopen, but the clear pointed at sessionStorage
 * after the key moved to localStorage (a602fa1), and it waited on every tab firing beforeunload — so
 * one key was reused for months.
 */
export class SessionKeyManager {
  private static STORAGE_KEY = "trade_executor_session_key";
  private static RETIRED_KEY = "trade_executor_retired_session_keys";

  static create(): `0x${string}` {
    const privateKey = `0x${Array.from(crypto.getRandomValues(new Uint8Array(32)))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("")}` as `0x${string}`;

    const account = privateKeyToAccount(privateKey);

    const data: SessionKeyData = {
      privateKey,
      address: account.address,
      createdAt: Date.now(),
      granted: false,
    };

    localStorage.setItem(this.STORAGE_KEY, JSON.stringify(data));
    return data.privateKey;
  }

  static get(): `0x${string}` | null {
    return this.getData()?.privateKey ?? null;
  }

  static getData(): SessionKeyData | null {
    const raw = localStorage.getItem(this.STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  }

  static setData(data: SessionKeyData) {
    localStorage.setItem(this.STORAGE_KEY, JSON.stringify(data));
  }

  static markGranted() {
    const data = this.getData();
    if (data) this.setData({ ...data, granted: true });
  }

  static markFunded(owner: Address) {
    const data = this.getData();
    if (data) this.setData({ ...data, owner });
  }

  /**
   * Replaces the current key with a fresh one. The old key is not deleted: it moves to the retired
   * list until its gas is swept back, so a failed sweep never strands it.
   *
   * `permittedBy` is the owner of a trade wallet that still names the old key: when the key does not
   * say who funded it, that is who did (a run asks the same wallet for the permission and the gas).
   */
  static rotate(permittedBy?: Address): `0x${string}` {
    const old = this.getData();
    if (old) {
      const owner = old.owner ?? permittedBy;
      this.setRetired([
        ...this.getRetired(),
        { privateKey: old.privateKey, address: old.address, owner, retiredAt: Date.now() },
      ]);
    }
    return this.create();
  }

  /** A retired key without an owner that this trade wallet still permits was funded by its owner. */
  static claimRetired(address: string, owner: Address) {
    this.setRetired(
      this.getRetired().map((key) =>
        !key.owner && isTwoStringsEqual(key.address, address) ? { ...key, owner } : key,
      ),
    );
  }

  static getRetired(): RetiredSessionKey[] {
    const raw = localStorage.getItem(this.RETIRED_KEY);
    return raw ? JSON.parse(raw) : [];
  }

  static dropRetired(address: string) {
    this.setRetired(this.getRetired().filter((key) => !isTwoStringsEqual(key.address, address)));
  }

  private static setRetired(keys: RetiredSessionKey[]) {
    localStorage.setItem(this.RETIRED_KEY, JSON.stringify(keys));
  }
}

export const getSessionAccount = (onStateChange: TxStateChange) => {
  let sessionPrivateKey = SessionKeyManager.get();
  let sessionAccount = sessionPrivateKey ? privateKeyToAccount(sessionPrivateKey) : null;

  // Create new session key if doesn't exist
  if (!sessionPrivateKey) {
    sessionPrivateKey = SessionKeyManager.create();
    sessionAccount = privateKeyToAccount(sessionPrivateKey);
    onStateChange({
      phase: "authorize",
      label: "Created a temporary signing key for this run.",
    });
  }

  return sessionAccount!;
};

const owners = new Map<Address, Address>();

/** The wallet a trade wallet belongs to, fixed when it was made: the only one that can sign for it. */
export const readOwner = async (tradeExecutor: Address): Promise<Address> => {
  const known = owners.get(tradeExecutor);
  if (known) return known;
  const owner = (await readContract(config, {
    address: tradeExecutor,
    abi: TradeExecutorAbi,
    functionName: "owner",
    chainId: CHAIN_ID,
  })) as Address;
  owners.set(tradeExecutor, owner);
  return owner;
};

const NO_ETH = /insufficient funds|exceeds the balance of the account/i;

/** More than either transaction the person's own wallet sends for a run uses: the permission, the top-up */
const OWNER_TX_GAS = 60_000n;

/**
 * Why the person's wallet did not send what a run asked of it. A wallet with too little ETH says so in
 * its own window, if at all, and here it looks like a refusal: so its ETH is looked at first.
 */
const notSent = async (error: Error, owner: Address, gasToCome: bigint, otherwise: string, value = 0n) => {
  if (error instanceof WalletStopError) return error;
  try {
    const [{ value: held }, { maxFeePerGas }] = await Promise.all([
      getBalance(config, { address: owner, chainId: CHAIN_ID }),
      estimateFeesPerGas(config, { chainId: CHAIN_ID }),
    ]);
    const needed = value + (OWNER_TX_GAS + (gasToCome * 3n) / 2n) * maxFeePerGas;
    if (held < needed) return shortOfEth(owner, needed - held);
    // The wallet reckons with a higher fee than the site does: as much again covers that
    if (NO_ETH.test(error.message)) return shortOfEth(owner, needed);
  } catch (e) {
    console.warn("The wallet's ETH could not be read:", e);
  }
  return new Error(otherwise, { cause: error });
};

/** Sent and not confirmed in time, by the person's own wallet: it says nothing about their ETH */
const notConfirmed = ({ error, hash }: { error: Error; hash?: string }, what: string) =>
  hash && !(error instanceof TradeError)
    ? new UnconfirmedError(
        hash,
        "It can still arrive. Wait a minute, then start again: what has arrived by then counts.",
        `${what} was sent, but is not confirmed yet.`,
      )
    : undefined;

export const fundSessionKey = async (
  owner: Address,
  gasCost: bigint,
  onStateChange: TxStateChange,
) => {
  const sessionAccount = getSessionAccount(onStateChange);
  // Check if session key exists and has sufficient balance
  SessionKeyManager.markFunded(owner);
  const data = await getBalance(config, {
    address: sessionAccount.address,
    chainId: CHAIN_ID,
  });
  const balance = data.value;
  if (balance >= gasCost) {
    return sessionAccount;
  }

  // Not asked for what the wallet cannot pay: it would only show a window that can't be confirmed
  const topUp = gasCost - balance;
  const [{ value: held }, { maxFeePerGas }] = await Promise.all([
    getBalance(config, { address: owner, chainId: CHAIN_ID }),
    estimateFeesPerGas(config, { chainId: CHAIN_ID }),
  ]);
  const needed = topUp + OWNER_TX_GAS * maxFeePerGas;
  if (held < needed) throw shortOfEth(owner, needed - held);

  // Prompt user to fund
  onStateChange({
    phase: "authorize",
    label: "Network fees: a little ETH for this run. What it does not use goes back to your wallet.",
  });
  const result = await handleTx(() =>
    sendTransaction("run")(config, {
      account: owner,
      to: sessionAccount!.address,
      value: topUp,
    }),
    { of: "run" },
  );

  // The key is kept: part of a top-up may have landed, and the next run tops up only the rest.
  if (!result.status) {
    throw (
      notConfirmed(result, "The gas top-up") ??
      (await notSent(result.error, owner, 0n, "The gas top-up was not sent.", topUp))
    );
  }
  // A node that has not seen the top-up refuses the next batch as unfunded.
  noteSentBlock(result.receipt);

  return sessionAccount!;
};

export const withdrawFundSessionKey = async () => {
  try {
    const sessionAccount = getSessionAccount(() => {});
    if (hasOpenBatch(sessionAccount.address)) return; // goes back once the next run has settled that one
    // Swept from a balance that predates the last batch, the transfer asks for more than is left.
    await waitForSentBlock();
    const data = await getBalance(config, {
      address: sessionAccount.address,
      chainId: CHAIN_ID,
    });
    const balance = data.value;
    const { maxFeePerGas } = await estimateFeesPerGas(config, { chainId: CHAIN_ID });
    const sendTxGasCost = 30_000n * maxFeePerGas;
    // Not the account connected by now: the wallet can have changed accounts, or be gone, while the
    // run went on. With nobody known to send it to, the gas stays on the key for the next run.
    const to = SessionKeyManager.getData()?.owner;
    if (to && balance > sendTxGasCost) {
      const sessionWallet = createSessionWallet(sessionAccount);
      // On the batches' nonce sequence: a nonce read from a lagging node could otherwise be the
      // one a still-pending batch holds.
      const nonce = await nextNonce(sessionAccount.address);
      const result = await handleTx(() =>
        sessionWallet.sendTransaction({
          to,
          value: balance - sendTxGasCost,
          nonce,
        }),
        { of: "run", isQuiet: true },
      );
      if (result.status) noteNonce(sessionAccount.address, nonce);
    }
  } catch (e) {
    console.log("Cannot refund session key ", e);
  }
};

/**
 * Sends the gas left on retired keys back to the wallets that funded them, then forgets each key
 * whose balance is down to what a transfer would cost. A key whose sweep fails stays listed and is
 * tried again next time. Signed by the retired key itself, so it never prompts the user.
 */
export const sweepRetiredSessionKeys = async () => {
  for (const retired of SessionKeyManager.getRetired()) {
    try {
      const account = privateKeyToAccount(retired.privateKey);
      const { value: balance } = await getBalance(config, {
        address: account.address,
        chainId: CHAIN_ID,
      });
      const { maxFeePerGas } = await estimateFeesPerGas(config, { chainId: CHAIN_ID });
      const sendTxGasCost = 30_000n * maxFeePerGas;
      if (balance > sendTxGasCost) {
        // Whose gas it is is not known: it stays on the key, which is kept (see `claimRetired`)
        if (!retired.owner) continue;
        const wallet = createSessionWallet(account);
        const nonce = await nextNonce(account.address);
        const result = await handleTx(() =>
          wallet.sendTransaction({ to: retired.owner, value: balance - sendTxGasCost, nonce }),
          { of: "run", isQuiet: true },
        );
        if (!result.status) continue;
        noteNonce(account.address, nonce);
      }
      SessionKeyManager.dropRetired(retired.address);
    } catch (e) {
      console.log("Cannot sweep retired session key ", e);
    }
  }
};

/**
 * The batch an earlier run of this trade wallet sent without learning what became of it, if that is still open.
 * One that went through stops the run here: it was sized without those trades, and would make them again.
 */
const openBatch = async (tradeExecutor: Address): Promise<SentBatch | undefined> => {
  const batch = notedBatch(tradeExecutor);
  if (!batch) return undefined;
  const fate = await fateOf(batch, 3);
  if (fate === "open") return batch;
  forgetBatch(tradeExecutor);
  if (fate === "void" || fate.status === "reverted") return undefined;
  useOwnTradeStore.getState().noteSent();
  throw new TradeError(
    "Your last transaction did go through.",
    "Nothing new was sent. Look at what you hold now, then start again if you still want to.",
    batch.hash,
  );
};

export const authorizeSessionKey = async (
  tradeExecutor: Address,
  onStateChange: TxStateChange,
  // How long the permission must still run to be reused; see `toastifyBatchTxSessionKey`.
  minPermissionSeconds = 60 * 30,
) => {
  const open = await openBatch(tradeExecutor);
  let sessionAccount = getSessionAccount(onStateChange);
  // Set session key in contract
  const [currentSessionKey, currentExpiry, owner] = await Promise.all([
    readContract(config, {
      address: tradeExecutor,
      abi: TradeExecutorAbi,
      functionName: "permitted",
      chainId: CHAIN_ID,
    }),
    readContract(config, {
      address: tradeExecutor,
      abi: TradeExecutorAbi,
      functionName: "expire",
      chainId: CHAIN_ID,
    }),
    readOwner(tradeExecutor),
  ]);
  SessionKeyManager.claimRetired(currentSessionKey as Address, owner);
  const atLeastFromNow =
    Number(currentExpiry) > Math.floor(new Date().getTime() / 1000) + minPermissionSeconds;
  // It has a permission, also when the site never saw that one confirmed
  if (isTwoStringsEqual(currentSessionKey as Address, sessionAccount.address)) SessionKeyManager.markGranted();
  // With a batch still open the key has to change: from then on the trade wallet refuses that batch. If it
  // has changed already, another permission would settle nothing more.
  if (open && !isTwoStringsEqual(currentSessionKey as Address, open.key)) throw unconfirmedBatch(open.hash);
  const isPermitted =
    !open && isTwoStringsEqual(currentSessionKey as Address, sessionAccount.address) && atLeastFromNow;
  if (!isPermitted) {
    // A new permission is about to be signed anyway, so it goes to a fresh key at no extra prompt:
    // a copy of the old key, wherever it ended up, stops working when its own hour does. A key that
    // never held a permission is kept — rotating it would only churn keys on a rejected prompt.
    if (SessionKeyManager.getData()?.granted !== false) {
      const isOwnKey = isTwoStringsEqual(currentSessionKey as Address, sessionAccount.address);
      SessionKeyManager.rotate(isOwnKey ? owner : undefined);
      sessionAccount = getSessionAccount(() => {});
      onStateChange({ phase: "authorize", label: "Created a fresh signing key for this run." });
      // The old key's gas goes back in the background; it signs that itself.
      void sweepRetiredSessionKeys();
    }
    const expiry = Math.floor(new Date().getTime() / 1000) + 60 * 60;
    onStateChange({
      phase: "authorize",
      label: "Signing permission: this run can trade from your trade wallet for one hour.",
    });
    const result = await handleTx(() =>
      writeContract("run")(config, {
        account: owner,
        address: tradeExecutor,
        abi: TradeExecutorAbi,
        functionName: "setTemporaryPermission",
        args: [sessionAccount.address, BigInt(expiry)],
      }),
      { of: "run" },
    );

    if (!result.status) {
      // The top-up comes next, for one batch at least: named here too, so one transfer covers both
      throw (
        notConfirmed(result, "The signing permission") ??
        (await notSent(result.error, owner, OPTIMISM_MAX_TX_GAS, "The signing permission was not given."))
      );
    }
    SessionKeyManager.markGranted();
    // The first batch is simulated as the session key; it must run on a node that has seen this.
    noteSentBlock(result.receipt);
    if (open && (await openBatch(tradeExecutor))) throw unconfirmedBatch(open.hash);
  }

  return sessionAccount;
};

const RUN_LOCK = "trade-executor-session-key-run";

/**
 * Wraps a run so it holds the one lock every session-key run takes, across every tab of the app.
 *
 * The session key lives in localStorage, so every tab signs with the same key and funds and sweeps
 * the same balance. Two runs at once share a nonce sequence each tab tracks on its own, and one
 * run's closing sweep drains the gas the other is still spending — either can stop the other
 * half-way, minted and not traded. Web Locks are held per origin and released when the holding tab
 * closes or crashes, so the lock cannot outlive its run. A second run is refused, not queued:
 * queued, it would execute quotes taken before the first one moved the pools.
 */
export const withRunLock =
  <Args extends unknown[], T>(run: (...args: Args) => Promise<T>) =>
  (...args: Args): Promise<T> => {
    const start = () => {
      // What an earlier run sent says nothing about this one (refreshAfterOwnTrade)
      useOwnTradeStore.setState({ sent: false });
      return run(...args);
    };
    // No Web Locks (an old browser, or an insecure origin): unguarded, as before.
    if (typeof navigator === "undefined" || !navigator.locks) return start();
    return navigator.locks.request(RUN_LOCK, { ifAvailable: true }, (lock) => {
      if (!lock) {
        throw new TradeError(
          "Another trade is already running in this browser, in this tab or another one.",
          "Wait for it to finish, then try again. If nothing happens there any more, reload the page where it was started.",
        );
      }
      return start();
    });
  };
