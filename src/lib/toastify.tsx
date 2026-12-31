import { TradeExecutorAbi } from "@/abis/TradeExecutorAbi";
import { config as wagmiConfig } from "@/config/wagmi";
import { Execution } from "@/hooks/useCheck7702Support";
import { BatchTxResult, CallBatchesInput, TxProgress, TxStateChange } from "@/types";
import { useOwnTradeStore } from "@/stores/ownTradeStore";
import { setTxState, type TxOf } from "@/stores/sentTxStore";
import { CHAIN_ID, OPTIMISM_MAX_TX_GAS } from "@/utils/constants";
import { describeError, errorKind, TradeError, unconfirmedBatch, UnconfirmedError } from "@/utils/errors";
import { sendCalls, writeContract } from "@/utils/onOptimism";
import { forgetSent, rememberSent } from "@/utils/sentBefore";
import { safeInTradeWallet, withNote } from "@/utils/walletGuard";
import {
  Config,
  ConnectorNotConnectedError,
  estimateFeesPerGas,
  getBlockNumber,
  getCallsStatus,
  getTransactionCount,
  getTransactionReceipt,
  simulateContract,
  waitForCallsStatus,
  waitForTransactionReceipt,
} from "@wagmi/core";
import { Theme, ToastOptions, ToastPosition, toast } from "react-toastify";
import {
  Address,
  TransactionReceipt,
  encodeFunctionData,
  keccak256,
} from "viem";
import { InfoIcon } from "@/components/ui/icons";
import { Spinner } from "@/components/ui/Spinner";
import { TxLink } from "@/components/ui/TxLink";
import { CheckCircleIcon, CloseCircleIcon } from "./icons";
import { authorizeSessionKey, fundSessionKey, readOwner } from "./on-chain/sessionKey";
import { dataFee } from "./on-chain/runGas";
import { fateOf, forgetBatch, noteBatch, type SentBatch } from "./on-chain/sentOnce";
import { createSessionWallet } from "./on-chain/sessionWallet";

export const DEFAULT_TOAST_OPTIONS = {
  position: "bottom-right" as ToastPosition,
  autoClose: 5000,
  hideProgressBar: false,
  closeOnClick: true,
  pauseOnHover: true,
  draggable: true,
  progress: undefined,
  theme: "light" as Theme,
};

type ToastifyReturn<T> =
  | {
      status: true;
      data: T;
    }
  | {
      status: false;
      error: Error;
    };

type ToastifyTxReturn =
  | {
      status: true;
      receipt: TransactionReceipt;
    }
  | {
      status: false;
      error: Error;
      // Set when the transaction was broadcast but we lost track of it (e.g. receipt timeout).
      // Resending in that case would execute the same calls twice, so callers must not retry.
      hash?: `0x${string}`;
      /** The wallet took it. Without a hash even that hash never came */
      isSent?: boolean;
    };

type ToastifyConfig = {
  txSent?: {
    title: string;
    subtitle?: string;
  };
  txSuccess?: {
    title: string;
    /** What was paid and received, read from the receipt */
    subtitle?: string | ((receipt: TransactionReceipt) => string);
    /** A step on the way: gone soon, so that it does not stand beside the outcome */
    brief?: boolean;
  };
  /** For a dialog that says itself what to do next: its own title, then the reason alone */
  txError?: {
    title: string;
    subtitle?: string;
  };
  /** The open dialog shows the outcome itself: on a phone, where the toast would cover its title, only there */
  isInDialog?: boolean;
  /** In the background and not the reader's own: nothing on the page speaks of it */
  isQuiet?: boolean;
  options?: ToastOptions;
};

type ToastifyFn<T> = (
  execute: () => Promise<T>,
  config?: ToastifyConfig,
) => Promise<ToastifyReturn<T>>;

/** `of`: the action it belongs to, whose window alone shows it */
type TxConfig = ToastifyConfig & { of: TxOf };

type ToastifyTxFn = (
  contractWrite: () => Promise<`0x${string}` | Awaited<ReturnType<ReturnType<typeof sendCalls>>>>,
  config: TxConfig,
) => Promise<ToastifyTxReturn>;

type ToastifySendCalls = (
  account: Address,
  calls: Execution[],
  wagmiConfig: Config,
  config: TxConfig,
) => Promise<ToastifyTxReturn>;

interface ToastContentType {
  title: string;
  subtitle?: string;
  options?: ToastOptions;
}

function toastContent(title: string, subtitle: string, hash?: string) {
  return (
    <div>
      <div className="text-[16px] font-semibold">{title}</div>
      {subtitle && <div className="text-[14px] font-normal">{subtitle}</div>}
      {hash && (
        <div className="text-[14px]">
          <TxLink hash={hash} />
        </div>
      )}
    </div>
  );
}

/** At the top on a phone: at the bottom it would cover the buttons of the sheet it talks about. */
const isPhone = () => window.innerWidth < 768;
const position = (): ToastPosition => (isPhone() ? "top-center" : "bottom-right");

export function toastInfo({ title, subtitle = "", options }: ToastContentType) {
  toast.info(toastContent(title, subtitle), {
    ...{ ...DEFAULT_TOAST_OPTIONS, ...options },
    icon: <Spinner size={18} />,
  });
}

export function toastSuccess({ title, subtitle = "", options }: ToastContentType) {
  toast.success(toastContent(title, subtitle), {
    ...{ ...DEFAULT_TOAST_OPTIONS, ...options },
    icon: <CheckCircleIcon width={32} height={32} />,
  });
}

export function toastError({ title, subtitle = "", options }: ToastContentType) {
  toast.error(toastContent(title, subtitle), {
    ...{ ...DEFAULT_TOAST_OPTIONS, ...options },
    icon: <CloseCircleIcon />,
  });
}

/**
 * One toast for a whole multi-batch run, updated in place.
 *
 * The batch loops used to fire an info toast and a success toast per batch, so
 * a twelve-batch run stacked twenty-four notifications over the dialog that
 * was already reporting the same thing.
 */
export function createRunToast(title: string, subtitle = "") {
  const id = toast.info(toastContent(title, subtitle), {
    ...DEFAULT_TOAST_OPTIONS,
    position: position(),
    autoClose: false,
    closeOnClick: false,
    icon: <Spinner size={18} />,
  });

  return {
    update(nextTitle: string, nextSubtitle = "", hash?: string) {
      toast.update(id, { render: toastContent(nextTitle, nextSubtitle, hash) });
    },
    succeed(nextTitle: string, nextSubtitle = "", hash?: string, brief = false) {
      toast.update(id, {
        render: toastContent(nextTitle, nextSubtitle, hash),
        type: "success",
        icon: <CheckCircleIcon width={18} height={18} />,
        // With a link in it, long enough to read and press
        autoClose: brief ? 3000 : hash ? 12_000 : 5000,
        closeOnClick: true,
      });
    },
    fail(nextTitle: string, nextSubtitle = "", hash?: string) {
      toast.update(id, {
        render: toastContent(nextTitle, nextSubtitle, hash),
        type: "error",
        icon: <CloseCircleIcon width={18} height={18} />,
        autoClose: hash ? 20_000 : 8000,
        closeOnClick: true,
      });
    },
    /** A No in the wallet: nothing went wrong, and nothing happened */
    stop(nextTitle: string, nextSubtitle = "") {
      toast.update(id, {
        render: toastContent(nextTitle, nextSubtitle),
        type: "default",
        icon: <InfoIcon width={18} height={18} />,
        autoClose: 8000,
        closeOnClick: true,
      });
    },
    dismiss() {
      toast.dismiss(id);
    },
  };
}

// biome-ignore lint/suspicious/noExplicitAny:
export const toastify: ToastifyFn<any> = async (execute, config) => {
  toastInfo({
    title: config?.txSent?.title || "Sending transaction...",
    subtitle: config?.txSent?.subtitle,
  });

  try {
    const result = await execute();

    toastSuccess({
      title: config?.txSuccess?.title || "Transaction sent!",
      subtitle: config?.txSent?.subtitle,
    });

    return { status: true, data: result };
    // biome-ignore lint/suspicious/noExplicitAny:
  } catch (error: any) {
    toastError({ title: getErrorMessage(error) });

    return { status: false, error };
  }
};

/**
 * A mined transaction is not a successful one.
 *
 * `waitForTransactionReceipt` resolves for a *reverted* transaction exactly as it does for a
 * successful one — the outcome lives in `receipt.status`, and nothing here used to read it. Every
 * batch is simulated before it is sent, so a revert is rare; the window it comes through is the gap
 * between simulation and inclusion, where a price moves and a swap reverts. Such a run reported
 * "Strategy executed" and left the user looking for trades that never happened.
 *
 * A `batchExecute` is one transaction, so a revert undoes the whole batch: nothing was applied.
 */
const settleReceipt = (receipt: TransactionReceipt): ToastifyTxReturn =>
  receipt.status === "success"
    ? { status: true, receipt }
    : {
        status: false,
        error: new TradeError(
          "The transaction reverted on chain.",
          "It changed nothing. Close this window and open it again to get new prices, then try again.",
          receipt.transactionHash,
        ),
        hash: receipt.transactionHash,
      };

/** Waits for what `contractWrite` sends. The open dialog and a page loaded meanwhile can say where it stands. */
export const handleTx: ToastifyTxFn = async (contractWrite, config) => {
  const { of } = config;
  if (config.isQuiet) return followTx(contractWrite, () => {});
  let sent: string | undefined;
  try {
    const result = await followTx(contractWrite, (hash) => {
      setTxState(of, { isSent: true, hash });
      if (hash) rememberSent((sent = hash));
    });
    // Its outcome is known: nothing left to look up after a reload
    if (sent && (result.status || result.error instanceof TradeError)) forgetSent(sent);
    return result;
  } finally {
    setTxState(of, { isSent: false, hash: undefined });
  }
};

const followTx = async (
  contractWrite: Parameters<ToastifyTxFn>[0],
  onSent: (hash?: `0x${string}`) => void,
): Promise<ToastifyTxReturn> => {
  let hash: `0x${string}` | undefined = undefined;
  // Set as soon as the wallet accepts an EIP-5792 batch, and the reason the recovery below can work
  // without a hash: once there is an id the calls are on their way, whatever the wait then threw.
  let callsId: string | undefined = undefined;
  const TIMEOUT = 30000;
  try {
    const result = await contractWrite();

    if (typeof result === "string") {
      hash = result;
      onSent(hash);
    } else {
      callsId = result.id;
      onSent();
      const { receipts = [] } = await waitForCallsStatus(wagmiConfig, {
        id: result.id,
        timeout: TIMEOUT, //x seconds timeout, then we poll manually
      });

      hash = receipts[0]?.transactionHash;
      if (!hash) {
        throw new Error("No transaction hash found in call results");
      }
      onSent(hash);
    }

    let isCancelled = false;
    const receipt = await waitForTransactionReceipt(wagmiConfig, {
      hash,
      chainId: CHAIN_ID,
      confirmations: 0,
      timeout: TIMEOUT, //x seconds timeout, then we poll manually
      // "Cancel" in the wallet sends another transaction in its place, and that one succeeds
      onReplaced: ({ reason }) => {
        isCancelled = reason !== "repriced";
      },
    });
    if (isCancelled) {
      return {
        status: false,
        error: new TradeError("The transaction was cancelled in your wallet.", "Nothing was applied."),
      };
    }

    return settleReceipt(receipt);
    // biome-ignore lint/suspicious/noExplicitAny:
  } catch (error: any) {
    // The batch reached the wallet but no answer came back at the bundle level — a slow
    // `wallet_getCallsStatus`, or a wallet that acknowledges the bundle before it has receipts for
    // it. The calls are in flight either way, so ask again for the hash instead of calling this a
    // failure: a failure reported here is what makes a user re-run a strategy that already executed.
    if (!hash && callsId) {
      hash = await pollForCallsHash(callsId);
      if (hash) onSent(hash);
    }

    // With a hash it was sent, whatever the wait then threw: a timeout, a node that did not answer, or a
    // revert (wagmi throws its guess at the reason). Only the receipt says what became of it.
    if (hash) {
      const newReceipt = await pollForTransactionReceipt(hash);
      if (newReceipt) {
        return settleReceipt(newReceipt);
      }
    }

    return { status: false, error, hash, isSent: !!(hash || callsId) };
  }
};

/** Sent, and no receipt in all that time: not a failure, and above all not one to repeat */
const errorOf = (result: Extract<ToastifyTxReturn, { status: false }>) =>
  result.isSent && !(result.error instanceof TradeError) ? new UnconfirmedError(result.hash ?? "") : result.error;

/** One toast from the wallet request to the outcome: it stays as long as the transaction takes. */
export const toastifyTx: ToastifyTxFn = async (contractWrite, config) => {
  const title = config?.txSent?.title || "Sending transaction...";
  const subtitle = config?.txSent?.subtitle;
  const about = (text: string) => [subtitle, text].filter(Boolean).join(" · ");
  const runToast = createRunToast(title, about("Confirm in your wallet."));
  setTxState(config.of, { about: title.replace(/(\.\.\.|…)$/, "") });
  const result = await handleTx(async () => {
    const sent = await contractWrite();
    runToast.update(
      title,
      about("Sent. Waiting for Optimism to confirm it."),
      typeof sent === "string" ? sent : undefined,
    );
    return sent;
  }, config).finally(() => setTxState(config.of, { about: undefined }));
  const isSaid = config?.isInDialog && isPhone();
  if (isSaid) runToast.dismiss();
  if (result.status) {
    if (isSaid) return result;
    const got = config?.txSuccess?.subtitle;
    runToast.succeed(
      config?.txSuccess?.title || "Transaction sent!",
      (typeof got === "function" ? got(result.receipt) : got) ?? subtitle,
      result.receipt.transactionHash,
      config?.txSuccess?.brief,
    );
    return result;
  }
  const error = errorOf(result);
  if (isSaid) return { ...result, error };
  const { headline, recovery, hash } = describeError(error);
  const reason = getErrorMessage(error) || headline;
  if (errorKind(error) === "stopped") {
    runToast.stop(headline, "Nothing was sent for it.");
    return { ...result, error };
  }
  if (config?.txError && !(error instanceof UnconfirmedError)) {
    runToast.fail(config.txError.title, reason, hash);
  } else {
    runToast.fail(reason, [subtitle, recovery].filter(Boolean).join(" · "), hash);
  }
  return { ...result, error };
};

export const toastifySendCallsTx: ToastifySendCalls = async (account, calls, wagmiConfig, config) => {
  const BATCH_SIZE = 10;
  const batches = [];

  // Split calls into batches of 10
  for (let i = 0; i < calls.length; i += BATCH_SIZE) {
    batches.push(calls.slice(i, i + BATCH_SIZE));
  }

  const runToast = createRunToast(
    config?.txSent?.title || "Sending transaction…",
    batches.length > 1
      ? `Your wallet signs ${batches.length} batches for this run.`
      : (config?.txSent?.subtitle ?? ""),
  );

  let lastReceipt: TransactionReceipt | undefined;

  // No batches means the loop below never runs; without this the spinner toast never resolves.
  if (!batches.length) {
    runToast.dismiss();
    return { status: true, receipt: lastReceipt! };
  }

  // Process each batch sequentially
  for (let i = 0; i < batches.length; i++) {
    const batch = batches[i];
    const isLastBatch = i === batches.length - 1;

    if (batches.length > 1) {
      runToast.update(
        config?.txSent?.title || "Sending transaction…",
        `Batch ${i + 1} of ${batches.length}`,
      );
    }

    const result = await handleTx(() => sendCalls(config.of)(wagmiConfig, { account, calls: batch }), config);

    if (!result.status) {
      const error = errorOf(result);
      const { headline, recovery, hash } = describeError(error);
      if (errorKind(error) === "stopped") runToast.stop(headline, "Nothing was sent for it.");
      else if (error instanceof UnconfirmedError) runToast.fail(headline, recovery ?? "", hash);
      else runToast.fail(config?.txError?.title || "Transaction failed", getErrorMessage(error));
      return { ...result, error };
    }

    if (isLastBatch) {
      const got = config?.txSuccess?.subtitle;
      runToast.succeed(
        config?.txSuccess?.title || "Transaction sent",
        typeof got === "function" ? got(result.receipt) : got,
        result.receipt.transactionHash,
      );
    }

    lastReceipt = result.receipt;
  }

  return { status: true, receipt: lastReceipt! };
};

async function buildExecutableBatch(
  calls: Execution[],
  simulateBatch: (calls: Execution[]) => Promise<any>,
): Promise<{ good: Execution[]; bad: Execution[] }> {
  const good: Execution[] = [];
  const bad: Execution[] = [];

  for (const call of calls) {
    try {
      await simulateBatch([...good, call]);
      good.push(call);
    } catch {
      bad.push(call);
    }
  }

  return { good, bad };
}

/**
 * The highest block holding a batch this tab sent. Simulations must see at least this state.
 *
 * The RPC is load-balanced, so the node answering the next simulation can be a block or two behind
 * the one that returned the receipt. Simulated there, a batch that spends what the previous batch
 * produced reverts — a run's middle-market split was refused this way two seconds after its parent
 * mint had landed (2026-11-01), stranding the mint as tokens.
 */
let lastSentBlock = 0n;

export const noteSentBlock = (receipt: TransactionReceipt | undefined) => {
  if (receipt && receipt.blockNumber > lastSentBlock) {
    lastSentBlock = receipt.blockNumber;
  }
};

/**
 * The block to simulate at: the latest, but never before `lastSentBlock`. Pinned rather than left
 * as "latest" so a lagging node fails the call outright instead of answering from stale state.
 */
const simulationBlock = async () => {
  const latest = await getBlockNumber(wagmiConfig, { chainId: CHAIN_ID, cacheTime: 0 });
  return latest > lastSentBlock ? latest : lastSentBlock;
};

/**
 * Waits until the RPC reports `lastSentBlock`, so balance reads that follow a batch see its effect.
 * Best effort: a load-balanced RPC can still route the next read to a node further behind.
 */
export const waitForSentBlock = async (maxAttempts = 10) => {
  for (let i = 0; i < maxAttempts; i++) {
    const latest = await getBlockNumber(wagmiConfig, { chainId: CHAIN_ID, cacheTime: 0 });
    if (latest >= lastSentBlock) return;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
};

const SIMULATE_ATTEMPTS = 3;

/**
 * A whole-batch simulation, retried before it is believed. A failure here is either a real revert
 * or a node that has not caught up; telling them apart from the error text is unreliable across
 * providers, and the cost of retrying a real revert is a few seconds.
 */
async function simulateWithRetry<T>(simulate: (blockNumber: bigint) => Promise<T>): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt < SIMULATE_ATTEMPTS; attempt++) {
    if (attempt > 0) {
      await new Promise((resolve) => setTimeout(resolve, 1000 * attempt));
    }
    try {
      return await simulate(await simulationBlock());
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError;
}

/**
 * An unwind runs right after a failure and needs only a few transactions. Asking for a fresh
 * permission there is a wallet prompt the user is likely to reject, leaving the mint stranded.
 */
export const UNWIND_MIN_PERMISSION_SECONDS = 5 * 60;

const SEND_ATTEMPTS = 3;
/** How often a batch may be refused for want of gas, and which refusal has the key topped up again */
const FUNDS_REFUSALS = 7;
const REFUSALS_BEFORE_TOP_UP = 4;
/** What signing adds to a transaction, in bytes, and some */
const ENVELOPE_BYTES = 200;
// Providers word this differently; the old exact-string match missed every one but drpc's.
const INSUFFICIENT_GAS_FUNDS = /insufficient funds|exceeds the balance of the account/i;
// The node already holds this exact transaction, or its nonce is spent — by it, if we sent it before.
const ALREADY_SENT = /already known|known transaction|nonce too low|nonce has already been used/i;
const NONCE_TOO_LOW = /nonce too low|nonce has already been used/i;

/** Another transaction holds the batch's nonce, so the batch can never land */
class NonceTakenError extends Error {
  message = "The network kept refusing the transaction.";
}

/** The provider answered, and said no. Without an answer the transaction can have been taken. */
const isAnswer = (err: unknown) => {
  const code = (err as { code?: unknown } | undefined)?.code;
  return typeof code === "number" && code !== -1; // -1 is viem's own, for what it can't place
};

const errorText = (err: unknown) => {
  const e = err as { shortMessage?: string; message?: string; details?: string } | undefined;
  return `${e?.shortMessage ?? ""} ${e?.message ?? ""} ${e?.details ?? ""}`;
};

/**
 * The next nonce per session key that this tab has handed out. A lagging node can report a pending
 * count that does not include our last batch yet; signing with that count would reuse its nonce.
 */
const usedNonces = new Map<string, number>();

export const nextNonce = async (address: Address) => {
  const pending = await getTransactionCount(wagmiConfig, {
    address,
    blockTag: "pending",
    chainId: CHAIN_ID,
  });
  const afterLast = (usedNonces.get(address.toLowerCase()) ?? -1) + 1;
  return pending > afterLast ? pending : afterLast;
};

export const noteNonce = (address: Address, nonce: number) => {
  const key = address.toLowerCase();
  if (nonce > (usedNonces.get(key) ?? -1)) usedNonces.set(key, nonce);
};

export const toastifyBatchTxSessionKey = async (
  tradeExecutor: Address,
  input: CallBatchesInput,
  onStateChange: TxStateChange,
  gasPerBatch = 10_000_000n,
  {
    minPermissionSeconds,
  }: {
    /**
     * How long the session key's permission must still run for it to be reused without a new
     * signature. Defaults to 30 minutes for a fresh run; an unwind after a failure only needs its
     * own few transactions, and a wallet prompt there is one the user may well reject.
     */
    minPermissionSeconds?: number;
  } = {},
): Promise<BatchTxResult> => {
  const owner = await readOwner(tradeExecutor);
  // The only two things this asks of the person's own wallet. A later stage of a run can need them
  // again, when an earlier one has already moved money: a stop here says where it is.
  const stopped = (error: unknown) => {
    throw withNote(error, owner, safeInTradeWallet);
  };
  const sessionAccount = await authorizeSessionKey(
    tradeExecutor,
    onStateChange,
    minPermissionSeconds,
  ).catch(stopped);
  const fund = (gasCost: bigint) => fundSessionKey(owner, gasCost, onStateChange).catch(stopped);

  const sessionWallet = createSessionWallet(sessionAccount);
  const buildBatchArgs = (calls: Execution[]) => calls.map(({ to, data }) => ({ to, data }));
  const encodeBatch = (calls: Execution[]) =>
    encodeFunctionData({ abi: TradeExecutorAbi, functionName: "batchExecute", args: [buildBatchArgs(calls)] });

  // Every batch is signed with the full 2^24 gas limit, and a node accepts it only if the key can
  // pay that limit at the signed fee cap — not what it will actually use. Funding per batch below
  // that (it used to be 10–15M) made the first send of a small run fail and prompt a top-up. The
  // cap is fixed for the run with headroom, so the funding and every signature agree; what is not
  // spent is swept back by `withdrawFundSessionKey`.
  const fees = await estimateFeesPerGas(wagmiConfig, { chainId: CHAIN_ID });
  const maxFeePerGas = (fees.maxFeePerGas * 3n) / 2n;
  const maxPriorityFeePerGas =
    fees.maxPriorityFeePerGas < maxFeePerGas ? fees.maxPriorityFeePerGas : maxFeePerGas;
  // No batch can use more than the cap, so `n` caps cover the spend of the first n−1 batches plus
  // the reservation of the last.
  const perBatch = gasPerBatch > OPTIMISM_MAX_TX_GAS ? gasPerBatch : OPTIMISM_MAX_TX_GAS;
  const gasCost = perBatch * BigInt(input.length) * maxFeePerGas;
  const sizes = input
    .filter(({ calls }) => calls.length)
    .map(({ calls }) => encodeBatch(calls as Execution[]).length / 2 + ENVELOPE_BYTES);
  const maxGasCost = gasCost + (await dataFee(sizes, gasCost));

  await fund(maxGasCost);

  let lastReceipt: TransactionReceipt | undefined;

  // A yes/no on the calls only. The send signs its own transaction, so nothing from the simulation
  // (its pinned block included) ever reaches the chain.
  const simulateBatchExecute = async (calls: Execution[], blockNumber: bigint) => {
    await simulateContract(wagmiConfig, {
      address: tradeExecutor,
      abi: TradeExecutorAbi,
      functionName: "batchExecute",
      args: [buildBatchArgs(calls)],
      account: sessionAccount,
      chainId: CHAIN_ID,
      gas: OPTIMISM_MAX_TX_GAS,
      blockNumber,
    });
    return { calls, block: blockNumber };
  };

  // Returns null when there is nothing executable left in the batch. Callers must not broadcast
  // in that case — simulating an empty call array would "succeed" and burn gas on a no-op tx that
  // reports success while having done nothing.
  const executeBatch = async (
    calls: Execution[],
    skipFailCalls?: boolean,
  ): Promise<{ calls: Execution[]; block: bigint; executed: number; pruned: number } | null> => {
    try {
      return {
        ...(await simulateWithRetry((block) => simulateBatchExecute(calls, block))),
        executed: calls.length,
        pruned: 0,
      };
    } catch (err: any) {
      if (!skipFailCalls) {
        console.log("not skip calls ", calls.length, err.message);
        throw err;
      }

      // The retry above already gave a lagging node time to catch up, so pruning runs against one
      // block, fetched once — not a node round trip per call.
      const block = await simulationBlock();
      const { good } = await buildExecutableBatch(calls, (goodCalls) =>
        simulateBatchExecute(goodCalls, block),
      );
      console.log("keep good calls ", good.length, "of", calls.length);
      if (!good.length) {
        return null;
      }
      try {
        return {
          ...(await simulateBatchExecute(good, block)),
          executed: good.length,
          pruned: calls.length - good.length,
        };
      } catch (err2: any) {
        console.log("final batch still failed", err2.message);
        return null;
      }
    }
  };

  const signBatch = async (calls: Execution[], nonce: number) => {
    const serializedTransaction = await sessionWallet.signTransaction(
      await sessionWallet.prepareTransactionRequest({
        to: tradeExecutor,
        data: encodeBatch(calls),
        value: 0n,
        gas: OPTIMISM_MAX_TX_GAS,
        nonce,
        maxFeePerGas,
        maxPriorityFeePerGas,
      }),
    );
    return { serializedTransaction, hash: keccak256(serializedTransaction) };
  };

  // A batch that simulated fine but failed to broadcast is a transport problem, not a bad call.
  // Retry it before giving up — and never swallow the failure, regardless of skipFailCalls.
  //
  // The batch is signed once and every attempt resends those exact bytes: one nonce, one hash. A
  // send that errors after the node took it (a timeout, a fallback node answering "already known")
  // used to be re-signed with a fresh nonce, and if the first copy was pending that was nonce+1 —
  // the same trades executed twice. Now a retry can only ever land the one transaction, and the
  // hash is known from the start, so a lost answer is waited out by hash instead of guessed at.
  //
  // It is signed anew only on proof that the first copy can never land (see `sentOnce`). "Nonce too
  // low" is no such proof, not even on the first send: one send asks a second provider when the first
  // does not answer in time, and that one says it of the very batch the first one took.
  //
  // `simulatedAt` is the block its simulation passed in: it ran as the key, so the key was permitted there.
  const sendBatch = async (calls: Execution[], simulatedAt: bigint, progress: TxProgress) => {
    const key = sessionAccount.address;
    let nonce = await nextNonce(key);
    let signed = await signBatch(calls, nonce);
    let sent: SentBatch = { tradeExecutor, key, nonce, hash: signed.hash, permittedAt: Number(simulatedAt) };
    noteBatch(sent);
    // One provider took it, or did not answer. What a send throws is only what the last one asked said.
    let mayHaveSent = false;
    sessionWallet.transport.onResponse(({ method, error }) => {
      if (method === "eth_sendRawTransaction" && !isAnswer(error)) mayHaveSent = true;
    });
    let lastError: unknown;
    let refusals = 0;

    for (let attempt = 0; attempt < SEND_ATTEMPTS; attempt++) {
      if (attempt > 0) {
        onStateChange({
          ...progress,
          label: `${progress.label}. The network did not take it, trying again (${attempt} of ${SEND_ATTEMPTS - 1})`,
        });
      }
      const result = await handleTx(async () => {
        useOwnTradeStore.getState().noteSent();
        try {
          await sessionWallet.sendRawTransaction({
            serializedTransaction: signed.serializedTransaction,
          });
        } catch (err) {
          const text = errorText(err);
          if (!ALREADY_SENT.test(text)) throw err;
          if (NONCE_TOO_LOW.test(text) && (await fateOf(sent, 3)) === "void") throw new NonceTakenError();
        }
        noteNonce(key, nonce);
        return signed.hash;
      }, { of: "run" });
      if (result.status) {
        forgetBatch(tradeExecutor);
        return result.receipt;
      }
      lastError = result.error;

      // Mined and reverted: final. Resending these bytes would only be refused as nonce too low.
      if (result.error instanceof TradeError) {
        forgetBatch(tradeExecutor);
        throw result.error;
      }

      if (result.hash) mayHaveSent = true; // a node knew it, or its nonce
      // This tab's earlier sweep holds the nonce, or a transaction that a lagging node had yet to count
      if (result.error instanceof NonceTakenError || (result.hash && (await fateOf(sent)) === "void")) {
        if (attempt === SEND_ATTEMPTS - 1) break;
        nonce = Math.max(nonce + 1, await nextNonce(key));
        signed = await signBatch(calls, nonce);
        sent = { ...sent, nonce, hash: signed.hash };
        noteBatch(sent);
        mayHaveSent = false;
        continue;
      }

      const text = errorText(result.error);
      if (INSUFFICIENT_GAS_FUNDS.test(text)) {
        // The run was funded for every batch at its cap, so this is first taken to be a node that
        // has not seen the top-up — resent, not refunded, because a refund is a wallet prompt. Only
        // after some seconds of that is it funded again. The same signed bytes stay valid either way.
        if (refusals++ === FUNDS_REFUSALS) {
          if (mayHaveSent) break;
          forgetBatch(tradeExecutor);
          throw new TradeError(
            "The network has not taken the gas top-up yet.",
            "The run stopped there, and its ETH goes back to your wallet. Try again in a minute.",
          );
        }
        if (refusals === REFUSALS_BEFORE_TOP_UP) await fund(maxGasCost * 2n);
        // After the top-up, not before it: sent straight after, the batch is refused by a node that has
        // yet to see the ETH, and a run stopped as "not enough ETH" that had just been given it.
        await waitForSentBlock();
        await new Promise((resolve) => setTimeout(resolve, 1000 * Math.min(refusals, 3)));
        onStateChange(progress);
        attempt--; // refused, never taken: not one of the tries at sending it
        continue;
      }
      if (attempt < SEND_ATTEMPTS - 1) {
        await new Promise((resolve) => setTimeout(resolve, 500 * 2 ** attempt));
      }
    }
    const fate = await fateOf(sent);
    if (fate === "open") throw mayHaveSent ? unconfirmedBatch(sent.hash) : lastError;
    forgetBatch(tradeExecutor);
    if (fate === "void") throw lastError;
    const settled = settleReceipt(fate);
    if (!settled.status) throw settled.error;
    return settled.receipt;
  };

  let executedCalls = 0;
  let prunedCalls = 0;
  let skippedBatches = 0;
  let completedBatches = 0;
  const notSold: string[] = [];

  try {
    for (let i = 0; i < input.length; i++) {
      completedBatches = i;
      const { calls, message, skipFailCalls, phase, step, of } = input[i];
      const progress: TxProgress = {
        phase: phase ?? "work",
        label: message ?? `Executing batch ${i + 1}`,
        step,
        of,
      };

      // Nothing to do — don't pay for an empty batchExecute([]).
      if (!calls.length) {
        continue;
      }

      onStateChange(progress);

      const batch = await executeBatch(calls as Execution[], skipFailCalls);
      const kept = new Set<unknown>(batch?.calls);
      for (const call of calls) if (call.sale && !kept.has(call)) notSold.push(call.sale);

      if (!batch) {
        // Every call in this batch reverted during simulation.
        prunedCalls += calls.length;
        skippedBatches++;
        continue;
      }

      lastReceipt = await sendBatch(batch.calls, batch.block, progress);
      noteSentBlock(lastReceipt);
      onStateChange({ ...progress, receipt: lastReceipt });
      executedCalls += batch.executed;
      prunedCalls += batch.pruned;
    }
  } catch (error: any) {
    return { status: false, error, completedBatches };
  }
  return { status: true, receipt: lastReceipt, executedCalls, prunedCalls, skippedBatches, notSold };
};

// Owner-signed counterpart to toastifyBatchTxSessionKey, for trade executors that don't
// support a session key (e.g. the deprecated OldTradeExecutor, which is onlyOwner-gated).
// Submits each pre-built batch as a separate owner-signed batchExecute call, so unlike the
// session key path the connected wallet is prompted once per batch.
export const toastifyBatchTxOwner = async (
  tradeExecutor: Address,
  input: CallBatchesInput,
  onStateChange: TxStateChange,
): Promise<BatchTxResult> => {
  let lastReceipt: TransactionReceipt | undefined;
  let executedCalls = 0;
  let prunedCalls = 0;
  let skippedBatches = 0;
  let completedBatches = 0;

  const buildBatchArgs = (calls: CallBatchesInput[number]["calls"]) =>
    calls.map(({ to, data }) => ({ to, data }));

  const owner = await readOwner(tradeExecutor);
  try {
    for (let i = 0; i < input.length; i++) {
      completedBatches = i;
      const { calls, message, skipFailCalls, phase, step, of } = input[i];

      // Nothing to do — don't pay for an empty batchExecute([]).
      if (!calls.length) {
        continue;
      }

      onStateChange({
        phase: phase ?? "work",
        label: message ?? `Executing batch ${i + 1}`,
        step,
        of,
      });

      const simulate = (simCalls: CallBatchesInput[number]["calls"], blockNumber: bigint) =>
        simulateContract(wagmiConfig, {
          address: tradeExecutor,
          abi: TradeExecutorAbi,
          functionName: "batchExecute",
          args: [buildBatchArgs(simCalls)],
          // Named, so that a wallet that has dropped out does not read as "every call reverts"
          account: owner,
          chainId: CHAIN_ID,
          gas: OPTIMISM_MAX_TX_GAS,
          blockNumber,
        });

      let executableCalls = calls;
      try {
        await simulateWithRetry((block) => simulate(calls, block));
      } catch (err) {
        if (!skipFailCalls) {
          throw err;
        }
        const block = await simulationBlock();
        const { good } = await buildExecutableBatch(calls as Execution[], (goodCalls) =>
          simulate(goodCalls, block),
        );
        executableCalls = good;
      }

      if (executableCalls.length === 0) {
        // Every call reverted during simulation.
        prunedCalls += calls.length;
        skippedBatches++;
        continue;
      }

      const writePromise = writeContract("run")(wagmiConfig, {
        account: owner,
        address: tradeExecutor,
        abi: TradeExecutorAbi,
        functionName: "batchExecute",
        args: [buildBatchArgs(executableCalls)],
        value: 0n,
        chainId: CHAIN_ID,
      });

      const result = await toastifyTx(() => writePromise, {
        of: "run",
        txSent: { title: message ?? `Sending batch ${i + 1}/${input.length}...` },
        txSuccess: {
          title: i === input.length - 1 ? "Done!" : `Batch ${i + 1}/${input.length} sent!`,
        },
      });
      if (result.status) {
        onStateChange({
          phase: phase ?? "work",
          label: message ?? `Executing batch ${i + 1}`,
          step,
          of,
          receipt: result.receipt,
        });
      }

      // A send that failed is never swallowed: skipFailCalls governs call pruning, not transport.
      if (!result.status) {
        throw result.error;
      }

      lastReceipt = result.receipt;
      noteSentBlock(lastReceipt);
      executedCalls += executableCalls.length;
      prunedCalls += calls.length - executableCalls.length;
    }
  } catch (error: any) {
    return { status: false, error: withNote(error, owner, safeInTradeWallet), completedBatches };
  }
  return { status: true, receipt: lastReceipt, executedCalls, prunedCalls, skippedBatches };
};

/** ~64s of backoff, jittered to prevent synchronized retries. */
const backoff = (attempt: number, initialInterval: number) =>
  new Promise((resolve) =>
    setTimeout(resolve, initialInterval * 2 ** attempt + Math.round(Math.random() * 1000)),
  );

/**
 * The transaction hash behind an EIP-5792 batch, asked for until the wallet has one.
 *
 * `waitForCallsStatus` gives up at its timeout, and a batch only just broadcast has no receipts to
 * report yet — MetaMask routes these through `redeemDelegations`, an ordinary transaction that
 * takes ordinary inclusion time. Without this the run is reported as failed while its trades land
 * anyway, and the natural response to that — run it again — executes the whole strategy twice.
 */
async function pollForCallsHash(id: string, maxAttempts = 7, initialInterval = 500) {
  for (let i = 0; i < maxAttempts; i++) {
    try {
      const { receipts } = await getCallsStatus(wagmiConfig, { id });
      const hash = receipts?.[0]?.transactionHash;
      if (hash) {
        return hash;
      }
    } catch (e) {
      console.warn(`Failed to get calls status for ${id}, attempt ${i + 1}:`, e);
    }
    await backoff(i, initialInterval);
  }

  return undefined;
}

/** How long a sent transaction is asked after, once the first wait for it has ended. */
const RECEIPT_WAIT_MS = 70_000;

async function pollForTransactionReceipt(hash: `0x${string}`) {
  let timer: ReturnType<typeof setTimeout>;
  const tooLong = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), RECEIPT_WAIT_MS);
  });
  // A node that answers nothing at all takes most of a minute to fail each time, hence the race
  return Promise.race([askForReceipt(hash, Date.now() + RECEIPT_WAIT_MS), tooLong]).finally(() =>
    clearTimeout(timer),
  );
}

/** Every few seconds, at an even pace: one that comes late must not fall into a long last pause. */
async function askForReceipt(hash: `0x${string}`, until: number) {
  while (Date.now() < until) {
    try {
      const txReceipt = await getTransactionReceipt(wagmiConfig, { hash, chainId: CHAIN_ID });
      if (txReceipt?.blockNumber) {
        return txReceipt;
      }
    } catch (e) {
      console.warn(`Failed to get transaction receipt for ${hash}:`, e);
    }
    await new Promise((resolve) => setTimeout(resolve, 2000 + Math.round(Math.random() * 1000)));
  }

  return null;
}

function getErrorMessage(error: unknown): string {
  if (error instanceof ConnectorNotConnectedError) {
    return "Connect your wallet to continue.";
  }

  return describeError(error).headline;
}
