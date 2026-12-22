import { decodeEventLog, type Address, type Hex } from "viem";
import { erc20, isReceiptOf, type Block, type Chain, type Market } from "./chain";
import type { AgentContest } from "./contests";
import { runningTotal } from "./record";

export interface Moves {
  /** Transactions in which the trade wallet traded in this contest, oldest first, with what went in (negative: came out). */
  trades: { hash: Hex; cost: bigint }[];
  /** Plain transfers from the trade wallet to its owner, less those the other way: what went back. */
  returned: bigint;
  /** Every transaction counted above. */
  hashes: Set<Hex>;
}

/**
 * What a trade wallet did with its collateral since `fromBlock`, from the chain alone: every transfer
 * in or out of it. A transaction that also moved one of the contest's tokens is a trade in it.
 * Undefined when a node will not answer.
 *
 * About two questions per 10,000 blocks, so it only runs when the script's record cannot explain
 * everything this wallet sent.
 */
export async function movesOnChain(
  chain: Chain,
  contest: AgentContest,
  markets: Market[],
  { tradeWallet, owner }: { tradeWallet: Address; owner: Address },
  fromBlock: bigint,
  block: Block,
): Promise<Moves | undefined> {
  const transfer = erc20.find((item) => item.type === "event")!;
  const tokens = new Set(markets.flatMap((market) => market.tokens as string[]));
  const ranges: { fromBlock: bigint; toBlock: bigint }[] = [];
  for (let from = fromBlock; from <= block.number; from += BigInt(chain.info.logsRange)) {
    const to = from + BigInt(chain.info.logsRange) - 1n;
    ranges.push({ fromBlock: from, toBlock: to < block.number ? to : block.number });
  }
  const questions = ranges.flatMap((range) => [
    { ...range, args: { from: tradeWallet } },
    { ...range, args: { to: tradeWallet } },
  ]);
  const hashes = new Set<Hex>();
  const wallet = tradeWallet.toLowerCase();
  const person = owner.toLowerCase();
  try {
    const ask = async () => {
      for (let question = questions.pop(); question; question = questions.pop()) {
        const logs = await chain.client.getLogs({ address: contest.collateral.address, event: transfer, ...question } as never);
        for (const log of logs) if (log.transactionHash) hashes.add(log.transactionHash);
      }
    };
    await Promise.all([ask(), ask(), ask()]); // public nodes refuse more at once
    const receipts = [];
    for (const hash of hashes) {
      const receipt = await chain.client.getTransactionReceipt({ hash });
      if (!isReceiptOf(receipt, hash)) return undefined;
      receipts.push(receipt);
    }
    // In the order they happened: the total may never go below zero on the way
    receipts.sort((a, b) => Number(a.blockNumber - b.blockNumber) || a.transactionIndex - b.transactionIndex);
    const moves: Moves = { trades: [], returned: 0n, hashes };
    for (const receipt of receipts) {
      let cost = 0n;
      let returned = 0n;
      for (const log of receipt.logs) {
        if (log.address.toLowerCase() !== contest.collateral.address.toLowerCase()) continue;
        try {
          const { args } = decodeEventLog({ abi: erc20, eventName: "Transfer", data: log.data, topics: log.topics });
          const [from, to] = [args.from.toLowerCase(), args.to.toLowerCase()];
          if (from === wallet) cost += args.value;
          if (to === wallet) cost -= args.value;
          if (from === wallet && to === person) returned += args.value;
          if (from === person && to === wallet) returned -= args.value;
        } catch {
          // another event of the same contract
        }
      }
      if (receipt.logs.some((log) => tokens.has(log.address.toLowerCase()))) moves.trades.push({ hash: receipt.transactionHash, cost });
      else moves.returned += returned;
    }
    return moves;
  } catch {
    return undefined;
  }
}

/** How long that takes: the public node answers about 330 questions in a minute. */
export function historyTime(chain: Chain, blocks: bigint): string {
  const minutes = Math.round((Number(blocks) / chain.info.logsRange) * 2 / 330);
  return minutes > 1 ? `about ${minutes} minutes` : "about a minute";
}

/** The part of a limit those trades used, counted as the script counts its own. */
export const usedBy = (moves: Moves) => runningTotal(0n, moves.trades.map(({ cost }) => cost));
