import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { getAddress, isAddress, recoverMessageAddress, type Address, type Hex, type PrivateKeyAccount } from "viem";
import { ask, connect, erc20, latestBlock, oldTradeWalletOf, tradeWalletOf, type Block, type Chain } from "./chain";
import type { AgentContest } from "./contests";
import { loadBook, replaceFile, stateDir } from "./record";
import { Stop } from "./text";

/**
 * Where a wallet's money goes back to: an address of the person's own, set once. `send-back` sends
 * there and nowhere else, so nobody has to take a secret key out of a file.
 *
 * What the rules here are for: a wrong address, and an agent that was talked into another one by
 * something it read. So the address is never an option of the step that sends, a plan that names
 * another one is refused, and once the wallet has been used only a person at a terminal can set or
 * change it, also when the file is gone. What they are not for: a program that holds the key and does
 * as it likes. It does not need this script to send anything. And a program can open a terminal of its
 * own: `agentApp` refuses the known ones, which is a hurdle and no proof.
 */
export interface ReturnAddress {
  format: 1;
  chainId: number;
  owner: Address;
  to: Address;
  /** There was a contract at the address, and the person said that it is right. */
  contract: boolean;
  /** When it was set, and what it was before. */
  since: string;
  before: { to: Address; until: string }[];
  /** By the wallet's own key, over all of the above: a file changed by anything else is refused. */
  signature: Hex;
}

const pathOf = (chainId: number, owner: Address) => join(stateDir(), `${chainId}-${owner.toLowerCase()}.return.json`);
const textOf = ({ chainId, owner, to, contract, since, before }: Omit<ReturnAddress, "signature">) =>
  ["Deep: where the money of this wallet goes back to", `Wallet: ${owner}`, `Chain: ${chainId}`, `Return address: ${to}`, `Contract: ${contract ? "yes" : "no"}`, `Since: ${since}`, ...before.map((old) => `Before: ${old.to} until ${old.until}`)].join("\n");

/** Undefined: none is known. A file that is not exactly what the wallet's key signed gives "damaged". */
export async function readReturnAddress(chainId: number, owner: Address): Promise<ReturnAddress | "damaged" | undefined> {
  const path = pathOf(chainId, owner);
  if (!existsSync(path)) return undefined;
  try {
    const saved = JSON.parse(readFileSync(path, "utf8")) as ReturnAddress;
    const fits = saved.format === 1 && saved.chainId === chainId && saved.owner === getAddress(owner) && saved.to === getAddress(saved.to);
    const signer = await recoverMessageAddress({ message: textOf(saved), signature: saved.signature });
    return fits && signer === getAddress(owner) ? saved : "damaged";
  } catch {
    return "damaged";
  }
}

export async function saveReturnAddress(chainId: number, signer: PrivateKeyAccount, target: Target, old: ReturnAddress | undefined): Promise<ReturnAddress> {
  const since = new Date().toISOString();
  const bare = {
    format: 1 as const,
    chainId,
    owner: signer.address,
    to: target.to,
    contract: target.contract,
    since,
    before: old ? [...old.before, { to: old.to, until: since }] : [],
  };
  const saved = { ...bare, signature: await signer.signMessage({ message: textOf(bare) }) };
  replaceFile(pathOf(chainId, signer.address), JSON.stringify(saved, null, 1), "The return address");
  return saved;
}

export interface Target {
  to: Address;
  contract: boolean;
  /** Things the person should hear about it. */
  notes: string[];
}

/** Whether there is a contract at an address. A normal wallet can carry a short pointer to one (EIP-7702). */
export async function isContract(chain: Chain, address: Address) {
  const code = await ask("what is at the return address", () => chain.client.getCode({ address }));
  return !!code && code !== "0x" && !code.toLowerCase().startsWith("0xef0100");
}

/** Refuses what can't be the person's own wallet, before anything is written down. `owner`: missing for a wallet still to be made. */
export async function targetOf(chain: Chain, contest: AgentContest, text: string, { owner, contractOk }: { owner?: Address; contractOk: boolean }): Promise<Target> {
  if (!/^0x[0-9a-f]{40}$/i.test(text)) throw new Stop("The return address must be a wallet address: 0x and 40 characters. A name such as name.eth is not taken.");
  if (!isAddress(text)) throw new Stop("That address has a typing mistake in it: its capital and small letters do not fit together. Ask the person to copy it again from their wallet app.");
  const to = getAddress(text);
  if (BigInt(to) < 1n << 32n) throw new Stop("That is not anyone's wallet: money sent there is lost.");
  const money = contest.collateral;
  if (to === getAddress(money.address)) throw new Stop(`That is the address of the ${money.symbol} token itself, not of a wallet. Money sent there is lost.`);
  if (owner && to === getAddress(owner)) throw new Stop("That is this wallet itself. The return address is another wallet of the person's own.");
  if (owner && [tradeWalletOf(chain, owner).address, oldTradeWalletOf(chain, owner)].some((wallet) => getAddress(wallet) === to)) {
    throw new Stop("That is a trade wallet of this wallet. The return address is another wallet of the person's own.");
  }
  const contract = await isContract(chain, to);
  if (contract && !contractOk) {
    throw new Stop(`There is a contract at ${to}, not a normal wallet. That can be right, for a smart wallet such as a Safe on ${chain.info.name}, but most contracts can't give money back. Ask the person whether this is their own smart wallet on ${chain.info.name}. If they say yes, add --contract-ok.`);
  }
  const [sent, eth, held] = await ask("the return address", () =>
    Promise.all([
      chain.client.getTransactionCount({ address: to }),
      chain.client.getBalance({ address: to }),
      chain.client.readContract({ address: money.address, abi: erc20, functionName: "balanceOf", args: [to] }),
    ]),
  );
  const notes = [
    ...(text === text.toLowerCase() ? ["It was given without capital letters, so a typing mistake in it can't be noticed here. Compare every character with the wallet app."] : []),
    `If this is a deposit address of an exchange, the exchange must accept ${money.symbol} on ${chain.info.name}. A wallet that the person controls is best.`,
  ];
  if (!contract && !sent && !eth && !held) notes.unshift(`This address has never been used on ${chain.info.name}. Fine for a normal wallet; not for a Safe or an exchange unless they told you it works there.`);
  return { to, contract, notes };
}

/**
 * The agent app that started this, if it says so. Such an app can have a terminal of its own, and what
 * is typed there is not certain to come from the person. Only names that the app's own documentation or
 * source gives for the commands it runs (looked up on 2026-12-21).
 */
const AGENT_APPS: Record<string, string> = {
  CLAUDECODE: "Claude Code",
  CODEX_THREAD_ID: "Codex",
  CODEX_SANDBOX: "Codex",
  CURSOR_AGENT: "Cursor",
  GEMINI_CLI: "Gemini CLI",
};
export const agentApp = () => Object.entries(AGENT_APPS).find(([name]) => process.env[name])?.[1];

/** How long to wait for a block that is newer than the start of the command. */
const NEW_BLOCK_WAIT_MS = 20_000;

/** What the node's own HTTP answer says the time is, in whole seconds. */
function timeOf(chain: Chain): number {
  const time = chain.servedAt();
  if (time === undefined) throw new Stop("The node does not say what time it is.");
  return time;
}

/**
 * A block made after this moment: whatever reached the wallet before the command is in it. The moment
 * is the one in the node's answer to the connection just made, never this computer's: with a slow
 * clock an old block would look new, and with a fast one no block would ever do.
 */
async function newBlock(chain: Chain): Promise<Block> {
  const start = timeOf(chain);
  const since = performance.now();
  for (;;) {
    const block = await latestBlock(chain);
    if (Number(block.timestamp) > timeOf(chain) + 10) throw new Stop("The node's block is from the future, so the time it gives is wrong.");
    // The answer's time leaves off the part of a second
    if (Number(block.timestamp) > start) return block;
    if (performance.now() - since > NEW_BLOCK_WAIT_MS) throw new Stop("The node has no new block.");
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
}

async function looksUsed(chain: Chain, contest: AgentContest, owner: Address, { number: blockNumber }: Block): Promise<boolean> {
  const tradeWallet = tradeWalletOf(chain, owner).address;
  const balance = (who: Address) => chain.client.readContract({ address: contest.collateral.address, abi: erc20, functionName: "balanceOf", args: [who], blockNumber });
  const [sent, eth, own, traded, code] = await ask("whether the wallet was used", () =>
    Promise.all([chain.client.getTransactionCount({ address: owner, blockNumber }), chain.client.getBalance({ address: owner, blockNumber }), balance(owner), balance(tradeWallet), chain.client.getCode({ address: tradeWallet, blockNumber })]),
  );
  return !!sent || !!eth || !!own || !!traded || (!!code && code !== "0x");
}

/**
 * Whether anything ever happened with this wallet: money, a transaction, a record of one. Only where
 * nothing did may its return address be set without a person at a terminal.
 *
 * One node's word is not enough for that: it can be behind, or not be honest. So the built-in public
 * node is always asked, at a block from after the start of this command, and the person's own node as
 * well if they use another one. Whatever does not answer makes it "unknown", which is not "unused".
 */
export async function wasUsed(chain: Chain, contest: AgentContest, owner: Address): Promise<"used" | "unused" | "unknown"> {
  try {
    const book = loadBook(chain.info.id, owner);
    if (book.entries.length || Object.keys(book.contests).length) return "used";
  } catch {
    return "used"; // there is a record, though it can't be read
  }
  try {
    if (chain.rpc !== chain.info.rpc && (await looksUsed(chain, contest, owner, await latestBlock(chain)))) return "used";
    const standard = await connect(chain.info.id, undefined, { timeout: 8_000, retryCount: 1 });
    return (await looksUsed(standard, contest, owner, await newBlock(standard))) ? "used" : "unused";
  } catch {
    return "unknown";
  }
}
