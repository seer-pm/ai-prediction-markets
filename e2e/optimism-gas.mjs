// What Optimism's own nodes do with a transaction's gas money and anvil does not, laid over a chain copy.
import { parseAbi, parseTransaction, recoverTransactionAddress } from 'viem';

const ORACLE = '0x420000000000000000000000000000000000000F';
const oracle = parseAbi(['function getL1Fee(bytes) view returns (uint256)']);

/**
 * - A transaction is refused unless its sender holds the whole gas limit at the fee cap AND the data fee.
 * - The node that takes transactions sees new ETH `lagMs` late, as one of several behind an address does.
 * - The suggested tip is Optimism's (0.001 gwei), not anvil's 1 gwei.
 * `rules.refused` lists what was refused, `rules.beforeRaw(n)` runs before the nth one is judged.
 */
export async function optimismGas(context, chain, { lagMs = 2500 } = {}) {
  const rules = { refused: [], taken: 0, seen: 0, beforeRaw: undefined };
  const seenEth = new Map(); // address -> [[time, balance], …]
  const balanceSeen = async (address) => {
    const now = await chain.client.getBalance({ address });
    const log = seenEth.get(address) ?? [[0, 0n]];
    if (log.at(-1)[1] !== now) log.push([Date.now(), now]);
    seenEth.set(address, log);
    return log.filter(([at], i) => i === 0 || Date.now() - at >= lagMs || now < log[i - 1][1]).at(-1)[1];
  };
  await context.route('**/*', async (route) => {
    const req = route.request();
    if (req.method() !== 'POST') return route.fallback();
    let body;
    try { body = req.postDataJSON(); } catch { return route.fallback(); }
    if (body?.method === 'eth_maxPriorityFeePerGas') return route.fulfill({ json: { jsonrpc: '2.0', id: body.id, result: '0xf4240' } });
    if (body?.method !== 'eth_sendRawTransaction') return route.fallback();
    const [raw] = body.params;
    await rules.beforeRaw?.(++rules.seen);
    const [tx, from, fee] = await Promise.all([
      parseTransaction(raw), recoverTransactionAddress({ serializedTransaction: raw }),
      chain.client.readContract({ address: ORACLE, abi: oracle, functionName: 'getL1Fee', args: [raw] }),
    ]);
    const cost = tx.gas * tx.maxFeePerGas + (tx.value ?? 0n) + fee;
    const held = await balanceSeen(from);
    if (held < cost) {
      rules.refused.push({ from, held, cost, short: cost - held });
      return route.fulfill({ json: { jsonrpc: '2.0', id: body.id, error: { code: -32000, message: `insufficient funds for gas * price + value: balance ${held}, tx cost ${cost}, overshot ${cost - held}` } } });
    }
    rules.taken++;
    return route.fallback();
  });
  return rules;
}
