import { decodeEventLog, type Address, type Hex } from "viem";
import { erc20, type Block, type Chain, type Market } from "./chain";
import type { AgentContest } from "./contests";

/**
 * Net collateral a trade wallet put into a contest, worked out from the chain alone: every collateral
 * transfer in or out of it, kept when the same transaction also moved one of the contest's tokens.
 * Deposits and withdrawals move none, so they do not count. Undefined when a node will not answer.
 *
 * About two questions per 10,000 blocks, so it only runs when the script has no record to go by.
 */
export async function usedOnChain(
  chain: Chain,
  contest: AgentContest,
  markets: Market[],
  tradeWallet: Address,
  block: Block,
): Promise<bigint | undefined> {
  const transfer = erc20.find((item) => item.type === "event")!;
  const tokens = new Set(markets.flatMap((market) => market.tokens as string[]));
  const ranges: { fromBlock: bigint; toBlock: bigint }[] = [];
  for (let from = BigInt(contest.fromBlock); from <= block.number; from += BigInt(chain.info.logsRange)) {
    const to = from + BigInt(chain.info.logsRange) - 1n;
    ranges.push({ fromBlock: from, toBlock: to < block.number ? to : block.number });
  }
  const questions = ranges.flatMap((range) => [
    { ...range, args: { from: tradeWallet } },
    { ...range, args: { to: tradeWallet } },
  ]);
  const hashes = new Set<Hex>();
  try {
    const ask = async () => {
      for (let question = questions.pop(); question; question = questions.pop()) {
        const logs = await chain.client.getLogs({ address: contest.collateral.address, event: transfer, ...question } as never);
        for (const log of logs) if (log.transactionHash) hashes.add(log.transactionHash);
      }
    };
    await Promise.all([ask(), ask(), ask()]); // public nodes refuse more at once
    let used = 0n;
    const wallet = tradeWallet.toLowerCase();
    for (const hash of hashes) {
      const receipt = await chain.client.getTransactionReceipt({ hash });
      if (!receipt.logs.some((log) => tokens.has(log.address.toLowerCase()))) continue;
      for (const log of receipt.logs) {
        if (log.address.toLowerCase() !== contest.collateral.address.toLowerCase()) continue;
        try {
          const { args } = decodeEventLog({ abi: erc20, eventName: "Transfer", data: log.data, topics: log.topics });
          if (args.from.toLowerCase() === wallet) used += args.value;
          if (args.to.toLowerCase() === wallet) used -= args.value;
        } catch {
          // another event of the same contract
        }
      }
    }
    return used;
  } catch {
    return undefined;
  }
}
