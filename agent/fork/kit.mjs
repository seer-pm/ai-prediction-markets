// A private copy of Optimism (anvil) for the skill's script, and a relay in front of it that can fail,
// wait or kill at an exact moment. No real money: the keys are made here and only hold pretend funds.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { appendFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createServer as createTcpServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPublicClient, encodeFunctionData, http, parseAbi, toHex } from 'viem';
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

export async function startChain({ chainId = 10, fork = true } = {}) {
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
    const list = readFileSync(new URL('../../src/utils/zcashQ4Markets.ts', import.meta.url), 'utf8');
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
export async function startRelay(target) {
  const relay = { on: {}, always: {}, seen: [], status: undefined };
  const answer = async (request) => {
    relay.seen.push(request.method);
    const forward = async () => {
      const response = await fetch(target, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(request) });
      return response.json();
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
  };
  relay.stop = () => {
    server.closeAllConnections();
    server.close();
  };
  return relay;
}

/** One person: a throwaway key, a folder for files, and a folder for the script's record. */
export function person(rpcUrl) {
  const key = `0x${randomBytes(32).toString('hex')}`;
  const { address } = privateKeyToAccount(key);
  const folder = mkdtempSync(join(tmpdir(), 'deep-agent-'));
  const state = join(folder, 'state');
  /** Starts the script; `.done` gives { code, out, files }. Its output must never hold the key. */
  const start = (args, { env = {}, rpc = rpcUrl, withKey = true } = {}) => {
    const child = spawn(process.execPath, [SCRIPT, ...args], {
      cwd: folder,
      env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP, DEEP_STATE_DIR: state, DEEP_RPC_URL: rpc, ...(withKey ? { MY_KEY: key } : {}), ...env },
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
  const deep = (args, options) => start(args, options).done;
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
export async function numbersFrom(who, probability) {
  const { code, out } = await who.deep(['contest', 'zcash-q4', '--template', 'template.csv'], { withKey: false });
  assert.equal(code, 0, out);
  const lines = who.read('template.csv').trim().split('\n').slice(1);
  return `project,probability\n${lines.map((line, i) => `${line}${probability(i) ?? ''}`).join('\n')}\n`;
}
