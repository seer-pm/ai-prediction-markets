// A private copy of Optimism (anvil) and the built page talking to it, for tests of the trade wallet.
// Nothing is signed with a real key or sent to a live chain.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import {
  concat, createPublicClient, createWalletClient, decodeAbiParameters, encodeAbiParameters, encodePacked, getCreate2Address, http,
  keccak256, maxUint256, parseAbi, parseUnits,
} from 'viem';
import { optimism } from 'viem/chains';
import { TradeExecutorBytecode } from '../src/abis/TradeExecutorAbi.ts';
import { keepContestsOpen } from './keep-contests-open.mjs';
import { OPEN_BLOCK, zcashAtOpen } from './zcash-at-open.mjs';

export const SITE = 'https://deep.seer.pm';
export const SUSDS = '0xb5B2dc7fd34C249F4be7fB1fCea07950784229e0';
export const V3_ROUTER = '0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45';
export const V3_FACTORY = '0x1F98431c8aD98523631AE4a59f267346ea31F984';
/** Uniswap's Universal Router, which the app trades through */
export const V4_ROUTER = '0x851116d9223fabed8e56c0e6b8ad0c31d98b3507';
/** The one "someone else" trades through: another router, so a fault in the app's calls can't hide in both */
const OTHER_V4_ROUTER = '0x00000000000044a361ae3cac094c9d1b14eece97';
export const HOOK = '0x1f78e79c20d1e77526ac21e3651fabfc22035040';
const POOL_MANAGER = '0x9a13f98cb987694c9f086b1f5eb990eea8264ec3';
const POSITIONS = '0x3c3ea4b57a46241e54610e5f022e5c45859a1017';
const PERMIT2 = '0x000000000022d473030f116ddee9f6b43ac78ba3';
const SEER_ROUTER = '0x179d8F8c811B8C759c33809dbc6c5ceDc62D05DD';
const CREATE_CALL = '0x6F6537809831605f6920eF623B9dd8a6036bbc60';

export const abi = parseAbi([
  'struct PoolKey { address currency0; address currency1; uint24 fee; int24 tickSpacing; address hooks; }',
  'struct Call { address to; bytes data; }',
  'struct Swap { address tokenIn; address tokenOut; uint24 fee; address recipient; uint256 amountIn; uint256 amountOutMinimum; uint160 sqrtPriceLimitX96; }',
  'function balanceOf(address) view returns (uint256)',
  'function allowance(address, address) view returns (uint256)',
  'function approve(address, uint256) returns (bool)',
  'function transfer(address, uint256) returns (bool)',
  'function wrappedOutcome(uint256) view returns (address, bytes)',
  'function getPool(address, address, uint24) view returns (address)',
  'function tickBitmap(int16) view returns (uint256)',
  'function getOrderId(PoolKey key, int24 tickLower, bool zeroForOne) view returns (uint232)',
  'function getOrderLiquidity(uint232 orderId, address owner) view returns (uint256)',
  'function slot0() view returns (uint160, int24, uint16, uint16, uint16, uint8, bool)',
  'function exactInputSingle(Swap) payable returns (uint256)',
  'function performCreate2(uint256, bytes, bytes32) returns (address)',
  'function batchExecute(Call[] calls) payable',
  'function swapExactTokensForTokens(uint256 amountIn, uint256 amountOutMin, bool zeroForOne, PoolKey poolKey, bytes hookData, address receiver, uint256 deadline) payable returns (int256)',
  'function execute(bytes commands, bytes[] inputs, uint256 deadline) payable',
  'function splitPosition(address, address, uint256)',
  'function initialize(PoolKey, uint160) returns (int24)',
  'function modifyLiquidities(bytes, uint256) payable',
  'function placeOrder(PoolKey key, int24 tick, bool zeroForOne, uint128 liquidity)',
  'function cancelOrder(PoolKey key, int24 tickLower, bool zeroForOne, address to)',
  'function withdraw(uint232 orderId, address to) returns (uint256, uint256)',
]);
const permit2Abi = parseAbi(['function approve(address, address, uint160, uint48)']);

const swapType = { type: 'tuple', components: [
  { name: 'poolKey', type: 'tuple', components: ['address', 'address', 'uint24', 'int24', 'address'].map((type, i) => ({ type, name: `k${i}` })) },
  { name: 'zeroForOne', type: 'bool' }, { name: 'amountIn', type: 'uint128' }, { name: 'amountOutMinimum', type: 'uint128' }, { name: 'hookData', type: 'bytes' },
] };
/** The least a Universal Router call accepts */
export const minimumOf = ({ args: [, [input]] }) => {
  const [, [swap]] = decodeAbiParameters([{ type: 'bytes' }, { type: 'bytes[]' }], input);
  return decodeAbiParameters([swapType], swap)[0].amountOutMinimum;
};

export const shares = (n) => parseUnits(String(n), 18);
export const same = (a, b) => a.toLowerCase() === b.toLowerCase();

const freePort = () => new Promise((resolve, reject) => {
  const server = createServer().once('error', reject).listen(0, '127.0.0.1', () => {
    const { port } = server.address();
    server.close(() => resolve(port));
  });
});

/** Starts the copy, of now or of an earlier `block`. Every account may send there: there are no keys. */
/** A copy from before Zcash Grants Round 2 closed, with that day's figures for it: see zcash-at-open.mjs */
export async function startZcashChain(anvilPath) {
  const chain = await startChain(anvilPath, OPEN_BLOCK);
  try {
    return Object.assign(chain, { zcash: await zcashAtOpen(chain, SITE) });
  } catch (error) {
    chain.stop();
    throw error;
  }
}

export async function startChain(anvilPath, block) {
  const port = await freePort();
  // The address in the source holds a key: it is never printed
  const rpc = readFileSync(new URL('../src/config/rpc.ts', import.meta.url), 'utf8')
    .match(/`(https:[^`]+)`/)[1].replace('${chain}', 'optimism');
  const anvil = spawn(anvilPath, ['--fork-url', rpc, ...(block ? ['--fork-block-number', String(block)] : []), '--port', String(port), '--chain-id', '10', '--auto-impersonate', '--no-rate-limit', '--silent'], { stdio: 'ignore' });
  const url = `http://127.0.0.1:${port}`;
  const transport = http(url, { timeout: 180_000, retryCount: 0 });
  const client = createPublicClient({ chain: optimism, transport });
  const rpcCall = (method, params = []) => client.request({ method, params });
  for (let i = 0; ; i++) {
    // Another chain copy on this PC must never be taken for this one
    if (await rpcCall('web3_clientVersion').then((v) => /anvil/i.test(v), () => false)) break;
    if (i > 120 || anvil.exitCode !== null) { anvil.kill(); throw new Error('anvil did not start'); }
    await new Promise((r) => setTimeout(r, 500));
  }
  await rpcCall('evm_mine');
  const read = (address, functionName, args = []) => client.readContract({ address, abi, functionName, args });
  // Asked for again and again: viem's own wait looks once per new block, and here none comes after the one with
  // the transaction in it, so on a busy computer it could wait for ever
  const receiptOf = async (hash, what = 'transaction') => {
    for (const until = Date.now() + 180_000; Date.now() < until; await new Promise((r) => setTimeout(r, 100))) {
      const receipt = await client.getTransactionReceipt({ hash }).catch(() => null);
      if (receipt) return receipt;
    }
    throw new Error(`the test's own ${what} has no receipt after 3 minutes`);
  };
  const send = async (account, address, functionName, args, from = abi) => {
    const hash = await createWalletClient({ account, chain: optimism, transport })
      .writeContract({ address, abi: from, functionName, args, gas: 15_000_000n });
    const receipt = await receiptOf(hash, functionName);
    assert.equal(receipt.status, 'success', functionName);
    return receipt;
  };
  const deal = async (account, token, amount) => {
    await rpcCall('anvil_dealERC20', [account, token, `0x${amount.toString(16)}`]);
    assert.equal(await read(token, 'balanceOf', [account]), amount);
  };
  const initCode = (owner) => concat([
    `0x${TradeExecutorBytecode.trim().replace(/^0x/, '')}`, encodeAbiParameters([{ type: 'address' }], [owner]),
  ]);
  const salt = (owner) => keccak256(encodePacked(['string', 'address'], ['TradeExecutorV1', owner]));
  const under = (key, slot) => keccak256(encodeAbiParameters([{ type: 'uint256' }, { type: 'bytes32' }], [BigInt(key), slot]));

  return {
    url, client, rpcCall, read, send, receiptOf, deal,
    stop: () => anvil.kill(),
    gasFor: (account) => rpcCall('anvil_setBalance', [account, '0x8ac7230489e80000']),
    tradeWalletOf: (owner) => getCreate2Address({ from: CREATE_CALL, salt: salt(owner), bytecode: initCode(owner) }),
    /** The trade wallet, as the app deploys it */
    createTradeWallet: (owner) => send(owner, CREATE_CALL, 'performCreate2', [0n, initCode(owner), salt(owner)]),
    /** Full sets of a market, for `account`, who pays in sUSDS */
    mint: async (account, market, amount) => {
      await send(account, SUSDS, 'approve', [SEER_ROUTER, amount]);
      await send(account, SEER_ROUTER, 'splitPosition', [SUSDS, market, amount]);
    },
    /** Someone else's trade in the v3 pool */
    tradeV3: async (account, tokenIn, tokenOut, amountIn) => {
      await send(account, tokenIn, 'approve', [V3_ROUTER, maxUint256]);
      await send(account, V3_ROUTER, 'exactInputSingle', [{
        tokenIn, tokenOut, fee: 100, recipient: account, amountIn, amountOutMinimum: 0n, sqrtPriceLimitX96: 0n,
      }]);
    },
    /** Someone else's trade in the limit-order pool, which fills the orders its price passes */
    tradeV4: async (account, key, tokenIn, amountIn) => {
      await send(account, tokenIn, 'approve', [OTHER_V4_ROUTER, maxUint256]);
      await send(account, OTHER_V4_ROUTER, 'swapExactTokensForTokens', [amountIn, 0n, same(tokenIn, key.currency0), key, '0x', account, 2n ** 40n]);
    },
    /** Takes the pair's v3 pool out of the factory: getPool[token0][token1][100], at slot 5 */
    removeV3Pool: async (a, b) => {
      for (const [one, two] of [[a, b], [b, a]]) {
        await rpcCall('anvil_setStorageAt', [V3_FACTORY, under(100, under(two, under(one, `0x${'5'.padStart(64, '0')}`))), `0x${'0'.repeat(64)}`]);
      }
      await rpcCall('evm_mine');
      assert.equal(BigInt(await read(V3_FACTORY, 'getPool', [a, b, 100])), 0n);
    },
    /** Takes all liquidity out of the pair's v3 pool and leaves its price: liquidity at slot 4, the price steps in use at 6 */
    emptyV3Pool: async (a, b) => {
      const address = await read(V3_FACTORY, 'getPool', [a, b, 100]);
      const words = Array.from({ length: 6934 }, (_, i) => i - 3467);
      const used = await client.multicall({
        allowFailure: false, batchSize: 2 ** 16,
        contracts: words.map((word) => ({ address, abi, functionName: 'tickBitmap', args: [word] })),
      });
      const zero = `0x${'0'.repeat(64)}`;
      const slots = words.filter((_, i) => used[i] > 0n)
        .map((word) => keccak256(encodeAbiParameters([{ type: 'int16' }, { type: 'uint256' }], [word, 6n])));
      for (const slot of [`0x${'4'.padStart(64, '0')}`, ...slots]) await rpcCall('anvil_setStorageAt', [address, slot, zero]);
      await rpcCall('evm_mine');
    },
    /** The limit-order pool has no money at this price any more: pools[id].liquidity, at slot 6 + 3 */
    drainV4Pool: async (key) => {
      const id = keccak256(encodeAbiParameters(['address', 'address', 'uint24', 'int24', 'address'].map((type) => ({ type })), Object.values(key)));
      const state = BigInt(keccak256(encodeAbiParameters([{ type: 'bytes32' }, { type: 'uint256' }], [id, 6n])));
      await rpcCall('anvil_setStorageAt', [POOL_MANAGER, `0x${(state + 3n).toString(16).padStart(64, '0')}`, `0x${'0'.repeat(64)}`]);
      await rpcCall('evm_mine');
    },
    /** What the app asks of the hook to find `owner`'s orders by their numbers, fetched before: the copy gets each value one by one */
    fetchOrders: async (key, owner) => {
      const asks = [
        ...Array.from({ length: 1000 }, (_, i) => ['getOrderLiquidity', [BigInt(i + 1), owner]]),
        ...[true, false].flatMap((zeroForOne) => Array.from({ length: 3072 }, (_, i) => ['getOrderId', [key, -92_160 + i * 60, zeroForOne]])),
      ];
      for (let i = 0; i < asks.length; i += 100) await Promise.all(asks.slice(i, i + 100).map(([name, args]) => read(HOOK, name, args)));
    },
    /** Opens Seer's limit-order pool for the pair at `sqrtPriceX96` and puts liquidity around it */
    openV4Pool: async (account, a, b, sqrtPriceX96, liquidity, reach = 6000) => {
      const [currency0, currency1] = a.toLowerCase() < b.toLowerCase() ? [a, b] : [b, a];
      const key = { currency0, currency1, fee: 100, tickSpacing: 60, hooks: HOOK };
      await send(account, POOL_MANAGER, 'initialize', [key, sqrtPriceX96]);
      for (const token of [a, b]) {
        await send(account, token, 'approve', [PERMIT2, maxUint256]);
        await send(account, PERMIT2, 'approve', [token, POSITIONS, 2n ** 160n - 1n, 2 ** 47], permit2Abi);
      }
      const keyType = { type: 'tuple', components: ['address', 'address', 'uint24', 'int24', 'address'].map((type, i) => ({ type, name: `k${i}` })) };
      const price = (Number(sqrtPriceX96) / 2 ** 96) ** 2;
      const tick = Math.round(Math.log(price) / Math.log(1.0001) / 60) * 60;
      const mint = encodeAbiParameters(
        [keyType, ...['int24', 'int24', 'uint256', 'uint128', 'uint128', 'address', 'bytes'].map((type) => ({ type }))],
        [{ k0: currency0, k1: currency1, k2: 100, k3: 60, k4: HOOK }, tick - reach, tick + reach, liquidity, 2n ** 127n, 2n ** 127n, account, '0x'],
      );
      const settle = encodeAbiParameters([{ type: 'address' }, { type: 'address' }], [currency0, currency1]);
      // MINT_POSITION, SETTLE_PAIR
      const unlock = encodeAbiParameters([{ type: 'bytes' }, { type: 'bytes[]' }], ['0x020d', [mint, settle]]);
      await send(account, POSITIONS, 'modifyLiquidities', [unlock, 2n ** 40n]);
      return key;
    },
  };
}

/**
 * The built site with a pretend wallet whose requests, and the page's own reads of Optimism, go to the
 * copy. `nameOf(tx)` names a transaction for `steps.before(name)`, which runs as the wallet is asked to
 * send it; `steps.gas(name)` sets its gas. Without that it gets what the page asks for, or else the bare estimate
 * as of the latest block, as from MetaMask on Optimism;
 * `steps.fees` its fees (the copy's own tip is 1 gwei, a thousand times Optimism's). `net` breaks the page's own reads.
 */
export async function openSite(browser, kit, chain, { view, user, dist = 'dist', shots, nameOf }) {
  const context = await browser.newContext(view.options);
  await kit.blockNetlifyToolbar(context);
  await kit.serveDir(context, dist, { origin: SITE });
  await keepContestsOpen(context, dist, SITE);
  // The site's own data is read from the live site, never written
  await context.route(`${SITE}/.netlify/functions/**`, (route) => (route.request().method() === 'GET' ? route.continue() : route.abort()));
  if (chain.zcash) {
    await context.route(/get-zcash-markets-data\?(.*&)?round=zcash-q4/, (route) =>
      route.fulfill({ json: chain.zcash, headers: { 'access-control-allow-origin': '*' } }));
  }
  const ask = async (body) => (await fetch(chain.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json();
  const net = { down: false, receipts: undefined, search: undefined, hook: undefined, earlier: undefined };
  await context.route('**/*', async (route) => {
    const req = route.request();
    if (req.method() !== 'POST') return route.fallback();
    let body;
    try { body = req.postDataJSON(); } catch { return route.fallback(); }
    const calls = [body].flat();
    if (calls[0]?.jsonrpc !== '2.0') return route.fallback();
    if (net.down) return route.abort();
    if ([1, 8453].includes(kit.chainFromUrl(req.url()))) return route.fallback();
    // As a provider that refuses the search for a wallet's orders, or every read of the limit-order contract
    const text = JSON.stringify(body).toLowerCase();
    const asksHook = calls.some((call) => call.method === 'eth_call') && text.includes(HOOK.slice(2));
    // As one that takes the question and never answers: those reads, or every one of an earlier block
    const asksEarlier = calls.some((call) => call.method === 'eth_call' && /^0x/.test(call.params[1]));
    if ((net.hook === 'silent' && asksHook) || (net.earlier === 'silent' && asksEarlier)) return;
    if ((net.search === 'refused' && calls[0].method === 'eth_getLogs') || (net.hook === 'down' && asksHook)) {
      return route.fulfill({ json: calls.map(({ id }) => ({ jsonrpc: '2.0', id, error: { code: -32614, message: 'eth_getLogs is limited to a 10,000 range' } })) });
    }
    try {
      const answer = await ask(body);
      if (net.receipts === 'hidden') {
        const held = new Set(calls.filter((call) => call.method === 'eth_getTransactionReceipt').map((call) => call.id));
        for (const one of [answer].flat()) if (held.has(one.id)) one.result = null;
      }
      await route.fulfill({ json: answer });
    } catch { /* the page closed */ }
  });

  const sent = [];
  const steps = { before: undefined, gas: undefined, fees: undefined };
  const onChain = async ({ method, params }) => {
    const answer = await ask({ jsonrpc: '2.0', id: 1, method, params });
    if (answer.error) throw kit.rpcError(answer.error.code, answer.error.message);
    return answer.result;
  };
  const hooks = Object.fromEntries(['eth_call', 'eth_estimateGas', 'eth_getBalance', 'eth_blockNumber', 'eth_gasPrice',
    'eth_getTransactionCount', 'eth_getTransactionByHash', 'eth_getTransactionReceipt', 'eth_getCode'].map((m) => [m, onChain]));
  hooks.eth_sendTransaction = async (request) => {
    const { from, to, data, value } = request.params[0];
    const name = nameOf({ to, data });
    await steps.before?.(name);
    const gas = steps.gas?.(name) ?? request.params[0].gas
      ?? await onChain({ method: 'eth_estimateGas', params: [{ from, to, data, ...(value && { value }) }, 'latest'] });
    const hash = await onChain({ method: 'eth_sendTransaction', params: [{ from, to, data, ...(value && { value }), gas, ...steps.fees }] });
    sent.push({ to, data, name, hash, gas: BigInt(gas) });
    return hash;
  };
  const wallet = await kit.installPretendWallet(context, { chainId: 10, accounts: [user], hooks });
  const page = await context.newPage();
  page.setDefaultTimeout(30_000);
  const errors = kit.watchPageErrors(page);
  return {
    context, page, wallet, sent, net, steps, errors,
    toast: page.locator('.Toastify__toast'),
    connect: async () => {
      await page.waitForLoadState('load');
      const button = page.locator('button:visible', { hasText: /^\s*Connect wallet\s*$/ });
      if (!(await button.count())) await page.locator('header button[aria-label*="menu" i]:visible').first().click();
      await button.first().click();
      await page.locator('w3m-modal').getByText('Pretend Wallet').first().click();
      await page.locator('.ef-pill-btn').first().waitFor({ state: 'attached' });
      await page.waitForFunction(() => !document.querySelector('w3m-modal.open'));
    },
    shot: async (name) => {
      if (!shots) return;
      mkdirSync(shots, { recursive: true });
      await page.waitForTimeout(400); // a sheet slides in
      await page.screenshot({ path: `${shots}/${view.name}-${name}.png` });
    },
  };
}
