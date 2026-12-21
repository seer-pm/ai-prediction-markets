import { TradeExecutorAbi } from "@/abis/TradeExecutorAbi";
import { OPTIMISM_RPCS } from "@/config/rpc";
import { createPublicClient, http, type Address, type Hash, type PublicClient, type TransactionReceipt } from "viem";
import { optimism } from "viem/chains";

/*
  A run key's batch is on the chain once or not at all.

  What came back from sending one does not say which: a provider can take it and answer too late, and the
  next one then refuses the very same bytes as "nonce too low". So another batch is signed in its place only
  on proof that it can no longer land:
  - another transaction of the key holds its nonce, or
  - the trade wallet has taken a new key while that nonce was still free: it refuses the old key from then on,
    and a key that was replaced is never given a permission again. Only a provider that is past the block in which
    the batch's own key was seen permitted can say so: one that is still before it shows the key from before.
  Anything else is "open": nothing is signed, and the batch stays noted here for the next run to look up.
*/

/** A batch that was offered to the network, before anything is known of it */
export interface SentBatch {
  tradeExecutor: Address;
  /** The run key that signed it */
  key: Address;
  nonce: number;
  hash: Hash;
  /**
   * A block from before it was signed, in which the trade wallet was seen to take this key. Without it a new key
   * is never proven. The search for the transaction that took the nonce starts there.
   */
  permittedAt?: number;
}

const STORAGE_KEY = "trade_executor_sent_batches";

const readAll = (): Record<string, SentBatch> => JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}");
const writeAll = (all: Record<string, SentBatch>) => localStorage.setItem(STORAGE_KEY, JSON.stringify(all));

/** Noted before the first send, so that a closed tab forgets nothing. One for each trade wallet: runs take turns. */
export const noteBatch = (batch: SentBatch) =>
  writeAll({ ...readAll(), [batch.tradeExecutor.toLowerCase()]: batch });

export const forgetBatch = (tradeExecutor: Address) => {
  const all = readAll();
  delete all[tradeExecutor.toLowerCase()];
  writeAll(all);
};

/** A sweep would only stand in line behind it, or take the gas it was sent with */
export const hasOpenBatch = (key: Address) =>
  Object.values(readAll()).some((batch) => batch.key.toLowerCase() === key.toLowerCase());

export const notedBatch = (tradeExecutor: Address): SentBatch | undefined => readAll()[tradeExecutor.toLowerCase()];

/** On the chain (done or reverted), never going to be, or not known */
export type Fate = TransactionReceipt | "void" | "open";

const PATIENCE = 30_000;

// Each provider by itself, not one in place of the other: a slow one must not hold up the one that knows
let clients: PublicClient[] | undefined;
const providers = () =>
  (clients ??= OPTIMISM_RPCS.map(
    (url) =>
      createPublicClient({ chain: optimism, transport: http(url, { timeout: 5_000, retryCount: 1 }) }) as PublicClient,
  ));

/** The transaction of `key` with this nonce, up to block `last`. Undefined when there was none by then. */
const holderOf = async (
  client: PublicClient,
  { key, nonce, permittedAt }: SentBatch,
  last: bigint,
): Promise<Hash | undefined> => {
  const isTakenAt = async (blockNumber: bigint) =>
    (await client.getTransactionCount({ address: key, blockNumber })) > nonce;
  if (!(await isTakenAt(last))) return undefined;
  // The batch was signed after the block noted with it, so its nonce was free there: however long ago that was,
  // the search has an end. Taken there already (a node was behind when it was signed): back in growing steps.
  let taken = last;
  let free = permittedAt !== undefined && permittedAt < last ? BigInt(permittedAt) : last - 1n;
  for (let step = 1n; await isTakenAt(free); step *= 2n) {
    taken = free;
    free -= step;
  }
  // Between a block where it was free and one where it was not: the first of those
  while (taken - free > 1n) {
    const middle = (taken + free) / 2n;
    if (await isTakenAt(middle)) taken = middle;
    else free = middle;
  }
  const { transactions } = await client.getBlock({ blockNumber: taken, includeTransactions: true });
  const holder = transactions.find((tx) => tx.from.toLowerCase() === key.toLowerCase() && tx.nonce === nonce);
  if (!holder) throw new Error("The block does not show it.");
  return holder.hash;
};

const askOne = async (client: PublicClient, batch: SentBatch): Promise<Fate> => {
  const receipt = await client.getTransactionReceipt({ hash: batch.hash }).catch(() => undefined);
  if (receipt) return receipt;
  const last = await client.getBlockNumber({ cacheTime: 0 });
  const holder = await holderOf(client, batch, last);
  if (holder && holder !== batch.hash) return "void";
  if (!holder && batch.permittedAt !== undefined && last >= batch.permittedAt) {
    const permitted = await client.readContract({
      address: batch.tradeExecutor,
      abi: TradeExecutorAbi,
      functionName: "permitted",
      blockNumber: last,
    });
    if ((permitted as Address).toLowerCase() !== batch.key.toLowerCase()) return "void";
  }
  throw new Error("Not settled yet, or without its receipt.");
};

/**
 * What became of a batch, from the first provider that can tell. "open" when none can: they did not answer, or
 * the chain has not settled it yet.
 */
export const fateOf = async (batch: SentBatch, tries = 1): Promise<Fate> => {
  const giveUpAt = Date.now() + PATIENCE;
  for (let i = 1; ; i++) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const fate = await Promise.race([
      Promise.any(providers().map((client) => askOne(client, batch))).catch(() => "open" as const),
      new Promise<"open">((resolve) => {
        timer = setTimeout(() => resolve("open"), giveUpAt - Date.now());
      }),
    ]);
    clearTimeout(timer);
    if (fate !== "open" || i >= tries || Date.now() >= giveUpAt) return fate;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
};
