// A private copy of Optimism (anvil) for the skill's script, and a relay in front of it that can fail,
// wait or kill at an exact moment. No real money: the keys are made here and only hold pretend funds.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { appendFileSync, cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createServer as createTcpServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPublicClient, encodeAbiParameters, encodeFunctionData, http, keccak256, parseAbi, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { optimism } from 'viem/chains';

export const { ANVIL, SCRIPT = fileURLToPath(new URL('../../skills/deep-contests/scripts/deep.mjs', import.meta.url)) } = process.env;
export const skip = !ANVIL && 'set ANVIL to the path of anvil (foundry)';

export const SUSDS = '0xb5B2dc7fd34C249F4be7fB1fCea07950784229e0';
const abi = parseAbi([
  'function balanceOf(address) view returns (uint256)',
  'function transfer(address,uint256) returns (bool)',
  'function approve(address,uint256) returns (bool)',
  'function allowance(address,address) view returns (uint256)',
]);
export const units = (n) => BigInt(Math.round(n * 1e6)) * 10n ** 12n;
export const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const freePort = () =>
  new Promise((resolve, reject) => {
    const server = createTcpServer().once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });

/** Every copy starts at this block, so what one has read of the chain serves the next. */
const FORK_BLOCK = 161_077_000;
const CACHE = join(tmpdir(), `deep-agent-fork-${FORK_BLOCK}.jsonl`);

/** Answers anvil's reads of the real chain, from a file where it can. Read only: it sends nothing on. */
let source;
const startSource = () =>
  (source ??= (async () => {
    const known = new Map();
    let busy = 0;
    // The website's own node: the address in its source holds a key, so it is never printed
    const node = readFileSync(new URL('../../src/config/rpc.ts', import.meta.url), 'utf8').match(/`(https:[^`]+)`/)[1].replace('${chain}', 'optimism');
    if (existsSync(CACHE)) {
      for (const line of readFileSync(CACHE, 'utf8').split('\n')) {
        try {
          const [key, result] = JSON.parse(line);
          known.set(key, result);
        } catch {
          // the last line of a run that was stopped
        }
      }
    }
    const READS = /^(eth_(get|chainId|blockNumber|gasPrice|feeHistory|maxPriority)|net_|web3_)/;
    const answer = async ({ id, method, params = [] }) => {
      const key = JSON.stringify([method, params]);
      if (!known.has(key)) {
        if (!READS.test(method)) return { jsonrpc: '2.0', id, error: { code: -32601, message: `${method} is not passed on` } };
        // Nodes refuse bursts
        while (busy >= 40) await wait(10 + Math.random() * 20);
        busy++;
        for (let attempt = 0; !known.has(key); attempt++) {
          const reply = await fetch(node, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
            signal: AbortSignal.timeout(20_000),
          }).then((r) => r.json()).catch(() => undefined);
          if (reply && 'result' in reply) {
            known.set(key, reply.result);
            appendFileSync(CACHE, `${JSON.stringify([key, reply.result])}\n`);
          } else if (attempt > 12) {
            busy--;
            throw new Error('the node does not answer');
          } else await wait(500 * (attempt + 1));
        }
        busy--;
      }
      return { jsonrpc: '2.0', id, result: known.get(key) };
    };
    const server = createServer((req, res) => {
      let body = '';
      req.on('data', (chunk) => (body += chunk));
      req.on('end', async () => {
        try {
          const request = JSON.parse(body);
          res.end(JSON.stringify(await (Array.isArray(request) ? Promise.all(request.map(answer)) : answer(request))));
        } catch {
          req.socket.destroy();
        }
      });
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', 512, resolve));
    server.unref();
    return `http://127.0.0.1:${server.address().port}`;
  })());

export async function startChain({ chainId = 10, fork = true, contest = 'zcash-q4' } = {}) {
  const port = await freePort();
  const anvil = spawn(
    ANVIL,
    ['--port', String(port), '--chain-id', String(chainId), '--silent', '--disable-min-priority-fee', ...(fork ? ['--no-rate-limit', '--fork-url', await startSource(), '--fork-block-number', String(FORK_BLOCK), '--no-storage-caching', '--timeout', '120000'] : [])],
    { stdio: 'ignore' },
  );
  const url = `http://127.0.0.1:${port}`;
  const transport = http(url, { timeout: 180_000, retryCount: 0 });
  const client = createPublicClient({ chain: { ...optimism, id: chainId }, transport });
  const rpc = (method, params = []) => client.request({ method, params });
  for (let i = 0; ; i++) {
    // Never take another chain copy, or a real node, for this one
    if (await rpc('web3_clientVersion').then((v) => /anvil/i.test(v), () => false)) break;
    if (i > 240 || anvil.exitCode !== null) {
      anvil.kill();
      throw new Error('anvil did not start');
    }
    await wait(250);
  }
  const balance = (token, who) => client.readContract({ address: token, abi, functionName: 'balanceOf', args: [who] });
  if (fork) {
    // A first read brings hundreds of storage slots over one by one; the script would not wait that long
    const list = readFileSync(new URL(`../../src/utils/${contest === 'round3' ? 'originalityR3V3Markets' : 'zcashQ4Markets'}.ts`, import.meta.url), 'utf8');
    const view = parseAbi(['function getMarket(address,address)']);
    await Promise.all(
      [...list.matchAll(/address: "(0x[0-9a-fA-F]{40})"/g)].map(([, market]) =>
        rpc('eth_call', [{ to: '0x336695ec9efbafd6322fb82eaadbcda02e38f348', data: encodeFunctionData({ abi: view, args: ['0x886Ef0A78faBbAE942F1dA1791A8ed02a5aF8BC6', market] }) }, 'latest']),
      ),
    );
  }
  // anvil always suggests a tip of 1 gwei; Optimism's nodes say 0.001, and the fees in a plan follow from it
  const front = await startRelay(url);
  front.always.eth_maxPriorityFeePerGas = async (_, forward) => ({ ...(await forward()), result: '0xf4240' });
  if (fork) {
    // The same for the pools' prices, the bundles and the wallets: the script itself, once, against this very copy
    const first = person(front.url);
    const { code, out } = await first.deep(['positions', contest, '--key-env', 'MY_KEY']);
    assert.equal(code, 0, out);
    first.clean();
  }
  return {
    url: front.url,
    client,
    rpc,
    balance,
    allowance: (token, owner, spender) => client.readContract({ address: token, abi, functionName: 'allowance', args: [owner, spender] }),
    fund: async (who, { susds = 0n, eth = 10n ** 16n } = {}) => {
      await rpc('anvil_setBalance', [who, toHex(eth)]);
      await rpc('anvil_dealERC20', [who, SUSDS, toHex(susds)]);
      assert.equal(await balance(SUSDS, who), susds);
    },
    /** Sends as any address. Only a private copy allows this. */
    as: async (from, to, data, value = 0n) => {
      await rpc('anvil_impersonateAccount', [from]);
      const hash = await rpc('eth_sendTransaction', [{ from, to, data, value: toHex(value), gas: toHex(15_000_000) }]);
      const receipt = await client.waitForTransactionReceipt({ hash, pollingInterval: 50 });
      await rpc('anvil_stopImpersonatingAccount', [from]);
      return receipt;
    },
    /** Fetches a pool's map of price steps on one side of 1. A swap that runs on over empty prices reads it word by word. */
    warm: async (pool, isUp) => {
      const words = Array.from({ length: 900 }, (_, i) => (isUp ? i : -i - 1));
      const slot = (n) => keccak256(encodeAbiParameters([{ type: 'int16' }, { type: 'uint256' }], [n, 6n]));
      const next = async () => {
        for (let n = words.pop(); n !== undefined; n = words.pop()) await rpc('eth_getStorageAt', [pool, slot(n), 'latest']);
      };
      await Promise.all(Array.from({ length: 40 }, next));
    },
    /** Every transaction a wallet sent on this copy, oldest first. */
    sentBy: async (who, fromBlock) => {
      const found = [];
      for (let n = fromBlock + 1n, last = await client.getBlockNumber({ cacheTime: 0 }); n <= last; n++) {
        const block = await client.getBlock({ blockNumber: n, includeTransactions: true });
        found.push(...block.transactions.filter((tx) => tx.from.toLowerCase() === who.toLowerCase()));
      }
      return found;
    },
    stop: () => (front.stop(), anvil.kill()),
  };
}

/**
 * Sits between the script and the chain. `on[method]` is called with the request's params and
 * `forward()`; what it returns is the answer. Throw `drop` to cut the connection.
 */
export const drop = Symbol('drop');
let coldAt = 0; // when a chain copy last kept a question for 10 seconds, because it had to fetch the answer first
export async function startRelay(target) {
  // `date`: what its HTTP answers give as the time. Undefined: the real one, as every server does; "": none
  const relay = { on: {}, always: {}, seen: [], status: undefined, date: undefined };
  const answer = async (request) => {
    relay.seen.push(request.method);
    const forward = async () => {
      const cold = setInterval(() => (coldAt = Date.now()), 10_000);
      try {
        const response = await fetch(target, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(request) });
        return await response.json();
      } finally {
        clearInterval(cold);
      }
    };
    const hook = relay.on[request.method] ?? relay.on['*'] ?? relay.always[request.method];
    return hook ? hook(request.params, forward, request) : forward();
  };
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', async () => {
      try {
        if (relay.status) return res.writeHead(relay.status).end('no');
        const request = JSON.parse(body);
        const result = await (Array.isArray(request) ? Promise.all(request.map(answer)) : answer(request));
        const date = relay.date?.(request);
        if (date === '') res.sendDate = false;
        else if (date) res.setHeader('date', date);
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(result));
      } catch {
        req.socket.destroy();
      }
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', 128, resolve));
  relay.url = `http://127.0.0.1:${server.address().port}`;
  relay.reset = () => {
    relay.on = {};
    relay.seen = [];
    relay.status = undefined;
    relay.date = undefined;
  };
  relay.stop = () => {
    server.closeAllConnections();
    server.close();
  };
  return relay;
}

/**
 * The script with its built-in public node replaced by one here, so that no test asks the real one.
 * `stop` removes the copy.
 */
export function withPublicNode(url) {
  const folder = mkdtempSync(join(tmpdir(), 'deep-agent-script-'));
  const parts = readFileSync(SCRIPT, 'utf8').split('https://mainnet.optimism.io');
  assert.ok(parts.length > 1, 'the address of the public node is where it was');
  const script = join(folder, 'deep.mjs');
  writeFileSync(script, parts.join(url));
  return { script, stop: () => rmSync(folder, { recursive: true, force: true }) };
}

/** One person: a throwaway key, a folder for files, and a folder for the script's record. */
export function person(rpcUrl, usual = SCRIPT) {
  const key = `0x${randomBytes(32).toString('hex')}`;
  const { address } = privateKeyToAccount(key);
  const folder = mkdtempSync(join(tmpdir(), 'deep-agent-'));
  const state = join(folder, 'state');
  /** Starts the script, with no website to ask; `.done` gives { code, out, files }. Its output must never hold the key. */
  const start = (args, { env = {}, rpc = rpcUrl, withKey = true, script = usual } = {}) => {
    const child = spawn(process.execPath, [script, ...args], {
      cwd: folder,
      env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP, DEEP_STATE_DIR: state, DEEP_SITE_URL: 'http://127.0.0.1:9', DEEP_RPC_URL: rpc, ...(withKey ? { MY_KEY: key } : {}), ...env },
    });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (out += d));
    const done = new Promise((resolve) =>
      child.on('close', (code, signal) => {
        const bare = key.slice(2);
        for (const text of [out, ...files(folder)]) {
          assert.ok(!text.toLowerCase().includes(bare), 'the key was written somewhere');
          if (rpc) assert.ok(!text.includes(rpc), 'the RPC address was written somewhere');
        }
        resolve({ code, signal, out });
      }),
    );
    return { child, done, get out() { return out; } };
  };
  /** Runs it to its end. Where the chain copy itself was too slow for the script, it does what the script says: the same again. */
  const deep = async (args, options) => {
    for (let i = 0; ; i++) {
      const from = Date.now();
      const result = await start(args, options).done;
      if (i === 8 || coldAt < from || !/^STOPPED: The node has not answered for/m.test(result.out)) return result;
      console.log(`the chain copy was slow: ${args[0]} once more`);
    }
  };
  let plans = 0;
  return {
    key,
    address,
    folder,
    state,
    start,
    deep,
    file: (name, text) => {
      writeFileSync(join(folder, name), text);
      return name;
    },
    read: (name) => readFileSync(join(folder, name), 'utf8'),
    book: () => JSON.parse(readFileSync(join(state, readdirSync(state).find((f) => f.endsWith('.json'))), 'utf8')),
    /** Makes a plan that must succeed; returns its file name, content and text. */
    plan: async (args, options) => {
      const file = `plan${++plans}.json`;
      const { code, out } = await deep([...args, '--key-env', 'MY_KEY', '--out', file], options);
      assert.equal(code, 0, out);
      return { file, out, plan: JSON.parse(readFileSync(join(folder, file), 'utf8')) };
    },
    run: (file, limit, options) => deep(['run', file, '--confirm', ...(limit === undefined ? [] : ['--limit', String(limit)]), '--key-env', 'MY_KEY'], options),
    startRun: (file, limit, options) => start(['run', file, '--confirm', '--limit', String(limit), '--key-env', 'MY_KEY'], options),
    /** Keeps the script's record as it is now; what it gives puts that back. */
    keep: () => {
      const kept = `${folder}-kept${++plans}`;
      if (existsSync(state)) cpSync(state, kept, { recursive: true });
      return () => {
        rmSync(state, { recursive: true, force: true });
        if (existsSync(kept)) cpSync(kept, state, { recursive: true });
        rmSync(kept, { recursive: true, force: true });
      };
    },
    clean: () => rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }),
  };
}

function files(folder) {
  return readdirSync(folder, { withFileTypes: true, recursive: true })
    .filter((f) => f.isFile())
    .map((f) => {
      try {
        return readFileSync(join(f.parentPath, f.name), 'utf8');
      } catch {
        return ''; // a lock file that was just removed
      }
    });
}

/** A numbers file for the first `count` proposals (or those given), from a template of the script. */
export async function numbersFrom(who, probability, contest = 'zcash-q4') {
  const { code, out } = await who.deep(['contest', contest, '--template', 'template.csv'], { withKey: false });
  assert.equal(code, 0, out);
  const [header, ...lines] = who.read('template.csv').trim().split('\n');
  return `${header}\n${lines.map((line, i) => `${line}${probability(i) ?? ''}`).join('\n')}\n`;
}

// --- other people on the chain ---------------------------------------------------------------------

export const ROUTER = '0x179d8F8c811B8C759c33809dbc6c5ceDc62D05DD';
export const SWAP = '0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45';
const REALITY = '0x0eF940F7f053a2eF5D6578841072488aF0c7d89A';
const POSITIONS = '0xC36442b4a4522E871399CD717aBDD847Ab11FE88';
const FACTORY = '0x1F98431c8aD98523631AE4a59f267346ea31F984';
const others = parseAbi([
  'function approve(address,uint256)',
  'function transfer(address,uint256)',
  'function splitPosition(address,address,uint256)',
  'function exactInputSingle((address tokenIn,address tokenOut,uint24 fee,address recipient,uint256 amountIn,uint256 amountOutMinimum,uint160 sqrtPriceLimitX96))',
  'function createAndInitializePoolIfNecessary(address,address,uint24,uint160) payable returns (address)',
  'function mint((address token0,address token1,uint24 fee,int24 tickLower,int24 tickUpper,uint256 amount0Desired,uint256 amount1Desired,uint256 amount0Min,uint256 amount1Min,address recipient,uint256 deadline)) payable',
  'function submitAnswer(bytes32,bytes32,uint256) payable',
  'function resolve(address)',
  'function batchExecute((address to, bytes data)[])',
  'function setTemporaryPermission(address,uint256)',
]);
export const call = (functionName, args) => encodeFunctionData({ abi: others, functionName, args });
const isToken0 = (token, money = SUSDS) => token.toLowerCase() < money.toLowerCase();
const sqrtX96 = (price) => BigInt(Math.floor(Math.sqrt(price) * 2 ** 48)) * 2n ** 48n;

/** The price of a token, and how deep the pool is, in each of its pools. */
export async function poolsOf(chain, token, money = SUSDS) {
  const found = [];
  for (const fee of [100, 500, 3000, 10000]) {
    const pool = await chain.client.readContract({ address: FACTORY, abi: parseAbi(['function getPool(address,address,uint24) view returns (address)']), functionName: 'getPool', args: [token, money, fee] });
    if (!BigInt(pool)) continue;
    const at = { address: pool, abi: parseAbi(['function liquidity() view returns (uint128)', 'function slot0() view returns (uint160,int24,uint16,uint16,uint16,uint8,bool)']) };
    const [sqrt] = await chain.client.readContract({ ...at, functionName: 'slot0' });
    const raw = (Number(sqrt) / 2 ** 96) ** 2;
    found.push({ fee, pool, liquidity: Number(await chain.client.readContract({ ...at, functionName: 'liquidity' })) / 1e18, price: isToken0(token, money) ? raw : 1 / raw });
  }
  return found;
}

/** Somebody with money who trades. */
export async function otherPerson(chain, susds = 5000) {
  const who = person(chain.url);
  await chain.fund(who.address, { susds: units(susds), eth: 10n ** 18n });
  const send = async (to, data, value) => assert.equal((await chain.as(who.address, to, data, value)).status, 'success', 'the other person could do it');
  const swap = async (tokenIn, tokenOut, amountIn, limit = 0n) => {
    await send(tokenIn, call('approve', [SWAP, amountIn]));
    await send(SWAP, call('exactInputSingle', [{ tokenIn, tokenOut, fee: 100, recipient: who.address, amountIn, amountOutMinimum: 0n, sqrtPriceLimitX96: limit }]));
  };
  return {
    address: who.address,
    clean: who.clean,
    send,
    sell: (token, amount, money = SUSDS) => swap(token, money, amount),
    /** Buys until the token costs `price`. */
    buyTo: (token, price, most = 2000, money = SUSDS) => swap(money, token, units(most), sqrtX96(isToken0(token, money) ? price : 1 / price)),
    /** Full sets of a market, one sUSDS each, or one of the token the market is paid in. */
    mint: async (market, amount, money = SUSDS) => {
      await send(money, call('approve', [ROUTER, units(amount)]));
      await send(ROUTER, call('splitPosition', [SUSDS, market, units(amount)]));
    },
    /**
     * A pool in an unused tier, at any price, deep in one narrow spot. `parked`:
     * money on one side far from the price, which the pool then "holds" and they can take out again.
     */
    newPool: async (token, price, liquidity, parked = 0, money = SUSDS) => {
      const [fee, spacing] = [500, 10];
      const [token0, token1] = isToken0(token, money) ? [token, money] : [money, token];
      const tick = Math.floor(Math.log(isToken0(token, money) ? price : 1 / price) / Math.log(1.0001) / spacing) * spacing;
      const at = (t) => 1.0001 ** (t / 2);
      const middle = at(tick + spacing / 2);
      await send(POSITIONS, call('createAndInitializePoolIfNecessary', [token0, token1, fee, sqrtX96(middle ** 2)]));
      for (const t of [token0, token1]) await send(t, call('approve', [POSITIONS, 2n ** 255n]));
      const { timestamp } = await chain.client.getBlock();
      const add = (tickLower, tickUpper, amount0Desired, amount1Desired) =>
        send(POSITIONS, call('mint', [{ token0, token1, fee, tickLower, tickUpper, amount0Desired, amount1Desired, amount0Min: 0n, amount1Min: 0n, recipient: who.address, deadline: timestamp + 10_000n }]));
      const near = (n) => units(n * 1.001 + 0.00001);
      await add(tick, tick + spacing, near(liquidity * (1 / middle - 1 / at(tick + spacing))), near(liquidity * (middle - at(tick))));
      if (parked) {
        const far = token0 === SUSDS ? tick + 100 * spacing : tick - 100 * spacing;
        await add(far, far + spacing, token0 === SUSDS ? units(parked) : 0n, token0 === SUSDS ? 0n : units(parked));
      }
    },
  };
}

/** Somebody answers a market's question on Reality (0 is Yes), or all of them, given a list. */
export async function answer(chain, market, result = 0n) {
  const other = await otherPerson(chain, 1);
  const questions = await chain.client.readContract({ address: market, abi: parseAbi(['function questionsIds() view returns (bytes32[])']), functionName: 'questionsIds' });
  for (const [i, one] of [result].flat().entries()) {
    await other.send(REALITY, call('submitAnswer', [questions[i], `0x${one.toString(16).padStart(64, '0')}`, 0n]), 10n ** 16n);
  }
  other.clean();
}

/** Makes answered markets final. */
export async function resolve(chain, markets) {
  await chain.rpc('evm_increaseTime', [5 * 24 * 3600]);
  await chain.rpc('evm_mine');
  const other = await otherPerson(chain, 1);
  for (const market of markets) {
    const proxy = await chain.client.readContract({ address: market, abi: parseAbi(['function realityProxy() view returns (address)']), functionName: 'realityProxy' });
    await other.send(proxy, call('resolve', [market]));
  }
  other.clean();
}
