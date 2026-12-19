// The Convert sUSDS dialog against a private copy of Optimism: the USDC/sUSDS pool is created there with
// pretend money, and the real page swaps in it. Nothing is signed with a real key or sent to a live chain.
//
//   npm run build && ANVIL=<path to anvil> node --test e2e/susds-pool.test.mjs
//   (PowerShell: $env:ANVIL="..."; node --test e2e/susds-pool.test.mjs)
//
// Skipped without ANVIL (foundry). SHOTS=<folder> keeps a screenshot of every state.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import {
  createPublicClient, createWalletClient, decodeFunctionData, encodeAbiParameters, encodePacked, formatUnits,
  http, keccak256, maxUint256, parseAbi, parseUnits,
} from 'viem';
import { optimism } from 'viem/chains';
import { TradeExecutorBytecode } from '../src/abis/TradeExecutorAbi.ts';

const { ANVIL, SHOTS } = process.env;
const SITE = 'https://deep.seer.pm';
const USDC = '0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85';
const SUSDS = '0xb5B2dc7fd34C249F4be7fB1fCea07950784229e0';
const ROUTER = '0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45';
const POSITIONS = '0xC36442b4a4522E871399CD717aBDD847Ab11FE88';
const PSM3 = '0xe0F9978b907853F354d79188A3dEfbD41978af62';
const USDS = '0x4F13a96EC5C4Cf34e442b46Bbd98a0791F20edC3';
const VAULT = '0xa3931d71877c0e7a3148cb7eb4463524fec27fbd';
const CREATE_CALL = '0x6F6537809831605f6920eF623B9dd8a6036bbc60';
const FEE = 500;

const abi = parseAbi([
  'function balanceOf(address) view returns (uint256)',
  'function allowance(address, address) view returns (uint256)',
  'function approve(address, uint256) returns (bool)',
  'function previewSwapExactIn(address, address, uint256) view returns (uint256)',
  'function createAndInitializePoolIfNecessary(address, address, uint24, uint160) payable returns (address)',
  'struct Mint { address token0; address token1; uint24 fee; int24 tickLower; int24 tickUpper; uint256 amount0Desired; uint256 amount1Desired; uint256 amount0Min; uint256 amount1Min; address recipient; uint256 deadline; }',
  'function mint(Mint) payable returns (uint256, uint128, uint256, uint256)',
  'struct Swap { address tokenIn; address tokenOut; uint24 fee; address recipient; uint256 amountIn; uint256 amountOutMinimum; uint160 sqrtPriceLimitX96; }',
  'function exactInputSingle(Swap) payable returns (uint256)',
  'function performCreate2(uint256, bytes, bytes32) returns (address)',
]);

const usdc = (n) => parseUnits(String(n), 6);
const susds = (n) => parseUnits(String(n), 18);
const BUY = { tab: 'Buy sUSDS', pay: USDC, get: SUSDS, paySymbol: 'USDC', getSymbol: 'sUSDS', payDecimals: 6, getDecimals: 18 };
const SELL = { tab: 'Sell sUSDS', pay: SUSDS, get: USDC, paySymbol: 'sUSDS', getSymbol: 'USDC', payDecimals: 18, getDecimals: 6 };

const VIEWS = [
  { name: 'desktop', options: { viewport: { width: 1440, height: 900 } } },
  { name: 'phone', options: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 } },
];

const freePort = () => new Promise((resolve, reject) => {
  const server = createServer().once('error', reject).listen(0, '127.0.0.1', () => {
    const { port } = server.address();
    server.close(() => resolve(port));
  });
});

/** The private chain copy, and the accounts on it. Every account may send: there are no keys. */
async function startChain([user, lp, other]) {
  const port = await freePort();
  // The address in the source holds a key: it is never printed
  const rpc = readFileSync(new URL('../src/config/rpc.ts', import.meta.url), 'utf8')
    .match(/`(https:[^`]+)`/)[1].replace('${chain}', 'optimism');
  const anvil = spawn(ANVIL, ['--fork-url', rpc, '--port', String(port), '--chain-id', '10', '--auto-impersonate', '--no-rate-limit', '--silent'], { stdio: 'ignore' });
  const url = `http://127.0.0.1:${port}`;
  const transport = http(url, { timeout: 180_000, retryCount: 0 });
  const chain = createPublicClient({ chain: optimism, transport });
  const rpcCall = (method, params = []) => chain.request({ method, params });
  for (let i = 0; ; i++) {
    // Another chain copy on this PC must never be taken for this one
    if (await rpcCall('web3_clientVersion').then((v) => /anvil/i.test(v), () => false)) break;
    if (i > 120 || anvil.exitCode !== null) { anvil.kill(); throw new Error('anvil did not start'); }
    await new Promise((r) => setTimeout(r, 500));
  }
  const read = (address, functionName, args = []) => chain.readContract({ address, abi, functionName, args });
  const send = async (account, address, functionName, args) => {
    const hash = await createWalletClient({ account, chain: optimism, transport })
      .writeContract({ address, abi, functionName, args, gas: 12_000_000n });
    const receipt = await chain.waitForTransactionReceipt({ hash, pollingInterval: 100 });
    assert.equal(receipt.status, 'success', functionName);
  };
  await rpcCall('evm_mine');
  for (const account of [user, lp, other]) {
    await rpcCall('anvil_setBalance', [account, '0x8ac7230489e80000']);
    for (const [token, amount] of [[USDC, usdc(50_000)], [SUSDS, susds(50_000)]]) {
      await rpcCall('anvil_dealERC20', [account, token, `0x${amount.toString(16)}`]);
      assert.equal(await read(token, 'balanceOf', [account]), amount);
    }
  }
  // The trade wallet, as the app deploys it: the dialog is reached through it
  await send(user, CREATE_CALL, 'performCreate2', [
    0n,
    `0x${TradeExecutorBytecode.trim().replace(/^0x/, '')}${encodeAbiParameters([{ type: 'address' }], [user]).slice(2)}`,
    keccak256(encodePacked(['string', 'address'], ['TradeExecutorV1', user])),
  ]);
  for (const account of [lp, other]) for (const token of [USDC, SUSDS]) for (const spender of [POSITIONS, ROUTER]) {
    await send(account, token, 'approve', [spender, maxUint256]);
  }

  const rate = await read(PSM3, 'previewSwapExactIn', [SUSDS, USDS, 10n ** 18n]);
  // sUSDS units per USDC unit
  const price = (1e36 / Number(rate)) / 1e6;
  const tick = Math.log(price) / Math.log(1.0001);
  const grid = (t) => Math.round(t / 10) * 10;
  return {
    url, rate, read, rpcCall, send,
    stop: () => anvil.kill(),
    createPool: () => send(lp, POSITIONS, 'createAndInitializePoolIfNecessary', [USDC, SUSDS, FEE, BigInt(Math.sqrt(price) * 2 ** 48) * 2n ** 48n]),
    /** One position, 0.5% either side of the full rate, as the real pool is planned */
    fund: (dollars) => send(lp, POSITIONS, 'mint', [{
      token0: USDC, token1: SUSDS, fee: FEE, tickLower: grid(tick - 50), tickUpper: grid(tick + 50),
      amount0Desired: usdc(dollars), amount1Desired: (susds(dollars) * 10n ** 18n) / rate,
      amount0Min: 0n, amount1Min: 0n, recipient: lp, deadline: 99_999_999_999n,
    }]),
    trade: (side, amountIn) => send(other, ROUTER, 'exactInputSingle', [{
      tokenIn: side.pay, tokenOut: side.get, fee: FEE, recipient: other, amountIn, amountOutMinimum: 0n, sqrtPriceLimitX96: 0n,
    }]),
  };
}

/** The built page with a pretend wallet whose requests, and the page's own reads, go to the chain copy. */
async function openPage(browser, kit, chain, view, user) {
  const context = await browser.newContext(view.options);
  await kit.blockNetlifyToolbar(context);
  await kit.serveDir(context, 'dist', { origin: SITE });
  // The site's own data is read from the live site, never written
  await context.route(`${SITE}/.netlify/functions/**`, (route) => (route.request().method() === 'GET' ? route.continue() : route.abort()));
  const ask = async (body) => (await fetch(chain.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json();
  // Ethereum and Base answer for real (they give the full sUSDS rate), unless a step says otherwise
  const net = { down: false, ethereum: undefined, base: undefined, asked: [] };
  await context.route('**/*', async (route) => {
    const req = route.request();
    if (req.method() !== 'POST') return route.fallback();
    let body;
    try { body = req.postDataJSON(); } catch { return route.fallback(); }
    const first = Array.isArray(body) ? body[0] : body;
    if (first?.jsonrpc !== '2.0') return route.fallback();
    if (net.down) return route.abort();
    const other = { 1: 'ethereum', 8453: 'base' }[kit.chainFromUrl(req.url())];
    if (other) {
      if (first.method === 'eth_call') net.asked.push(other);
      if (net[other] === 'down') return route.abort();
      if (net[other] !== undefined && first.params[0].to.toLowerCase() === VAULT)
        return route.fulfill({ json: { jsonrpc: '2.0', id: first.id, result: `0x${net[other].toString(16).padStart(64, '0')}` } });
      return route.fallback();
    }
    try { await route.fulfill({ json: await ask(body) }); } catch { /* the page closed */ }
  });

  const sent = [];
  const onChain = async ({ method, params }) => {
    const answer = await ask({ jsonrpc: '2.0', id: 1, method, params });
    if (answer.error) throw kit.rpcError(answer.error.code, answer.error.message);
    return answer.result;
  };
  const steps = { before: undefined };
  const hooks = Object.fromEntries(['eth_call', 'eth_estimateGas', 'eth_getBalance', 'eth_blockNumber', 'eth_gasPrice',
    'eth_getTransactionCount', 'eth_getTransactionByHash', 'eth_getTransactionReceipt', 'eth_getCode'].map((m) => [m, onChain]));
  hooks.eth_sendTransaction = async (request) => {
    const tx = request.params[0];
    const { functionName, args } = decodeFunctionData({ abi, data: tx.data });
    await steps.before?.(functionName);
    const hash = await onChain({ method: 'eth_sendTransaction', params: [{ from: tx.from, to: tx.to, data: tx.data }] });
    sent.push({ to: tx.to, functionName, args, hash });
    return hash;
  };
  const wallet = await kit.installPretendWallet(context, { chainId: 10, accounts: [user], hooks });

  const page = await context.newPage();
  page.setDefaultTimeout(30_000);
  const errors = kit.watchPageErrors(page);
  const phone = view.name === 'phone';
  await page.goto(`${SITE}/guide/beginner`, { waitUntil: 'domcontentloaded' });
  const dialog = page.getByRole('dialog', { name: 'Convert sUSDS' });

  const burger = page.locator('header button[aria-label*="menu" i]:visible').first();
  const deposit = page.getByRole('button', { name: 'Deposit', exact: true });
  const openDeposit = async () => {
    const pill = page.locator('.ef-pill-btn:visible').first();
    await page.locator('.ef-pill-btn').first().waitFor({ state: 'attached' });
    const shown = (locator) => locator.waitFor({ timeout: 1500 }).then(() => true, () => false);
    // The header redraws as the wallet connects again after a reload, which closes the menu. On a phone
    // a menu opened before that keeps showing "Connect wallet" until it is closed and opened again.
    for (let i = 0; i < 10; i++) {
      if (phone && !(await pill.isVisible())) {
        await burger.click();
        if (!(await shown(pill))) {
          // It may close by itself just now
          await page.getByRole('button', { name: 'Close menu' }).click({ timeout: 1500 }).catch(() => {});
          await burger.waitFor();
          continue;
        }
      }
      await pill.click();
      // Seen is not enough: the redraw can come between that and the press
      if (await deposit.click({ timeout: 1500 }).then(() => true, () => false)) return;
    }
  };
  const connect = async () => {
    await page.waitForLoadState('load');
    if (phone && !(await page.locator('button:visible', { hasText: /^\s*Connect wallet\s*$/ }).count()))
      await burger.click();
    await page.locator('button:visible', { hasText: /^\s*Connect wallet\s*$/ }).first().click();
    await page.locator('w3m-modal').getByText('Pretend Wallet').first().click();
    await page.locator('.ef-pill-btn').first().waitFor({ state: 'attached' });
    await page.waitForFunction(() => !document.querySelector('w3m-modal.open'));
  };
  const openConvert = async () => {
    await openDeposit();
    await page.getByRole('button', { name: 'Convert USDC' }).click();
    await dialog.waitFor();
  };
  const amount = dialog.getByLabel('Amount');
  return {
    context, page, dialog, amount, wallet, sent, net, steps, errors, connect, openConvert,
    pick: (side) => dialog.getByRole('tab', { name: side.tab }).click(),
    submit: (side) => dialog.locator('button[type=submit]', { hasText: side.tab }),
    figure: async (label) => (await dialog.locator('dl > div', { hasText: label }).locator('dd').innerText()).trim(),
    limit: dialog.locator('[role=alert] button'),
    shot: async (name) => {
      if (!SHOTS) return;
      mkdirSync(SHOTS, { recursive: true });
      await page.waitForTimeout(400); // the sheet slides in
      await page.screenshot({ path: `${SHOTS}/${view.name}-${name}.png` });
    },
  };
}

const number = (text) => Number(text.replace(/[^0-9.]/g, ''));

for (const view of VIEWS) {
  test(`Convert sUSDS on a ${view.name}`, { skip: !ANVIL && 'set ANVIL to the path of anvil (foundry)', timeout: 20 * 60_000 }, async (t) => {
    const { kit, chromium } = await import('./dev-kit.mjs');
    const [user, lp, other] = kit.PRETEND_ADDRESSES;
    const chain = await startChain([user, lp, other]);
    const browser = await chromium.launch({ headless: true });
    let ui;
    // Each step starts from the chain it needs, and puts it back: a failed step leaves nothing behind
    const step = (name, run) => t.test(name, async () => {
      const snapshot = await chain.rpcCall('evm_snapshot');
      ui.sent.length = 0;
      try { await run(); } catch (error) {
        await ui.shot(`FAILED-${name.replace(/\W+/g, '-').slice(0, 60)}`);
        throw error;
      } finally {
        ui.steps.before = undefined;
        Object.assign(ui.net, { down: false, ethereum: undefined, base: undefined, asked: [] });
        ui.wallet.state.chainId = 10;
        await chain.rpcCall('evm_revert', [snapshot]);
        await ui.page.reload({ waitUntil: 'domcontentloaded' });
        await ui.page.locator('header').waitFor();
      }
    });
    const balances = async () => ({ [USDC]: await chain.read(USDC, 'balanceOf', [user]), [SUSDS]: await chain.read(SUSDS, 'balanceOf', [user]) });

    /** Types the amount, checks what is promised, swaps, and checks the chain paid it. */
    const swap = async (side, text, shot) => {
      await ui.amount.fill(text);
      await ui.dialog.locator('dl').waitFor();
      const [receive, least, impact] = await Promise.all(['You receive', 'At least', 'Price impact'].map(ui.figure));
      if (shot) await ui.shot(shot);
      const before = await balances();
      await ui.submit(side).click();
      // Done empties the field; the toast could be an earlier swap's
      await ui.page.waitForFunction((input) => input.value === '', await ui.amount.elementHandle());
      const after = await balances();
      const amountIn = parseUnits(text, side.payDecimals);
      const got = after[side.get] - before[side.get];
      assert.equal(before[side.pay] - after[side.pay], amountIn, 'the whole amount was taken');
      const gotNumber = Number(formatUnits(got, side.getDecimals));
      assert.ok(Math.abs(gotNumber - number(receive)) < 0.011, `received ${gotNumber}, shown ${receive}`);
      assert.deepEqual(ui.sent.map((s) => s.functionName), ['approve', 'exactInputSingle']);
      const [approve, trade] = ui.sent;
      assert.equal(approve.to.toLowerCase(), side.pay.toLowerCase());
      assert.deepEqual(approve.args, [ROUTER, amountIn], 'approved the exact amount');
      const order = trade.args[0];
      const under = 1 - Number(order.amountOutMinimum) / Number(got);
      assert.ok(under >= 0.001 && under <= 0.003, `the minimum is ${(under * 100).toFixed(3)}% under what came`);
      assert.equal(order.recipient, user);
      assert.equal(await chain.read(side.pay, 'allowance', [user, ROUTER]), 0n, 'no approval is left');
      ui.sent.length = 0;
      t.diagnostic(`${view.name} ${side.tab}: ${text} ${side.paySymbol} -> ${gotNumber.toFixed(4)} ${side.getSymbol}; at least ${least}; price impact ${impact}`);
      return impact;
    };

    try {
      ui = await openPage(browser, kit, chain, view, user);
      await ui.connect();

      await step('no pool: not available yet', async () => {
        await ui.openConvert();
        await ui.dialog.getByText('Direct swaps are not available yet').waitFor();
        assert.equal(await ui.dialog.getByRole('alert').count(), 0, 'it is no error');
        assert.equal(await ui.submit(BUY).count(), 0);
        assert.match(await ui.dialog.getByRole('link', { name: /Bridge sUSDS in/ }).getAttribute('href'), /toChainId=10/);
        await ui.shot('1-no-pool');
        await ui.pick(SELL);
        assert.match(await ui.dialog.getByRole('link', { name: /Bridge sUSDS out/ }).getAttribute('href'), /toChainId=1&/);
        await ui.dialog.getByText('Direct swaps are not available yet').waitFor();
        assert.equal(await kit.sidewaysOverflow(ui.page), 0);
      });

      await chain.createPool();
      await step('a pool with no money: not available yet; opens by itself once funded', async () => {
        await ui.openConvert();
        await ui.dialog.getByText('Direct swaps are not available yet').waitFor();
        await ui.shot('2-empty-pool');
        await chain.fund(5000);
        await ui.amount.waitFor({ timeout: 45_000 });
      });

      await chain.fund(5000);
      for (const side of [BUY, SELL]) for (const text of ['100', '1000', '3000']) {
        await step(`${side.tab}: ${text} ${side.paySymbol}`, async () => {
          await ui.openConvert();
          await ui.pick(side);
          await swap(side, text, `3-${side.tab.split(' ')[0].toLowerCase()}-${text}`);
        });
      }

      for (const side of [BUY, SELL]) {
        await step(`${side.tab}: too large, then the largest that works`, async () => {
          await ui.openConvert();
          await ui.pick(side);
          await ui.amount.fill('20000');
          await ui.limit.waitFor();
          assert.ok(await ui.submit(side).isDisabled());
          await ui.amount.press('Enter');
          await ui.page.waitForTimeout(1000);
          assert.equal(ui.sent.length, 0, 'Enter sends nothing');
          await ui.shot(`4-too-large-${side.tab.split(' ')[0].toLowerCase()}`);
          // Seen without scrolling, clear of the buttons, in short windows as well
          const { width, height } = ui.page.viewportSize();
          for (const h of [650, 730, height]) {
            await ui.page.setViewportSize({ width, height: h });
            await ui.page.waitForTimeout(300);
            const outside = await kit.overflowOutside(ui.dialog.getByRole('alert'), ui.dialog.locator('.dp-dialog-body'));
            assert.ok(outside.top < 1 && outside.bottom < 1, `the refusal is in view at ${h}px: ${JSON.stringify(outside)}`);
          }
          assert.equal(await kit.sidewaysOverflow(ui.page), 0);
          const limit = number(await ui.limit.innerText());
          // A little over the limit is refused as well: it really is the largest
          await ui.amount.fill(String(Math.ceil(limit * 1.012)));
          await ui.dialog.getByRole('alert').waitFor();
          await ui.limit.click();
          assert.equal(Number(await ui.amount.inputValue()), limit);
          const impact = await swap(side, String(limit));
          assert.ok(number(impact) <= 1);
        });
      }

      await step('one side sold out: the other still works', async () => {
        await chain.trade(BUY, usdc(20_000));
        await ui.openConvert();
        await ui.dialog.getByText('The pool has no sUSDS left right now').waitFor();
        await ui.shot('5-sold-out');
        await ui.pick(SELL);
        await swap(SELL, '100');
      });

      await step('the price moves during the approval: no swap is sent', async () => {
        await ui.openConvert();
        ui.steps.before = (fn) => (fn === 'approve' ? chain.trade(BUY, usdc(4000)) : undefined);
        await ui.amount.fill('900');
        await ui.submit(BUY).click();
        await ui.dialog.getByText("The pool's price moved, so nothing was converted.").waitFor();
        assert.deepEqual(ui.sent.map((s) => s.functionName), ['approve']);
        await ui.shot('6-price-moved');
      });

      await step('the price moves as the swap is sent: the minimum stops it', async () => {
        await ui.openConvert();
        ui.steps.before = (fn) => (fn === 'exactInputSingle' ? chain.trade(BUY, usdc(4000)) : undefined);
        const before = await balances();
        await ui.amount.fill('900');
        await ui.submit(BUY).click();
        await ui.dialog.getByText('The swap was refused, so nothing was converted.').waitFor();
        await ui.shot('7-minimum-held');
        assert.deepEqual(await balances(), before, 'nothing left the wallet');
      });

      await step('two quick presses send one approval and one swap', async () => {
        await ui.openConvert();
        await ui.amount.fill('100');
        await ui.dialog.locator('dl').waitFor();
        await kit.doubleClickAt(ui.page, ui.submit(BUY));
        await ui.page.getByText('Tokens converted!').first().waitFor();
        await ui.page.waitForTimeout(1500);
        assert.deepEqual(ui.sent.map((s) => s.functionName), ['approve', 'exactInputSingle']);
      });

      await step('a refused approval says so and sends nothing', async () => {
        await ui.openConvert();
        ui.steps.before = () => { throw kit.rpcError(4001, 'User rejected the request.'); };
        await ui.amount.fill('100');
        await ui.submit(BUY).click();
        await ui.dialog.getByText('You cancelled the request in your wallet.').waitFor();
        assert.equal(ui.sent.length, 0);
      });

      await step('a wallet on another network switches first, then swaps', async () => {
        await ui.wallet.switchChain(8453);
        await ui.openConvert();
        await ui.amount.fill('100');
        await ui.dialog.locator('dl').waitFor();
        assert.equal(await ui.submit(BUY).count(), 0);
        await ui.dialog.getByRole('button', { name: /Switch to Optimism/ }).click();
        await ui.submit(BUY).waitFor();
        await ui.page.waitForTimeout(1000); // presses are held for a moment after the switch
        await swap(BUY, '100');
      });

      await step('amounts at the edges', async () => {
        await ui.openConvert();
        await ui.amount.fill('0.005');
        await ui.dialog.getByText('The smallest swap is 0.01 USDC.').waitFor();
        await ui.amount.fill('90000.000001');
        await ui.dialog.getByText(/That is more than your .* USDC balance\./).waitFor();
        assert.ok(await ui.submit(BUY).isDisabled());
        await swap(BUY, '0.01');
        await ui.pick(SELL);
        await swap(SELL, '0.01');
      });

      await step('the full rate is the one on Ethereum: 3% higher there, selling is refused', async () => {
        ui.net.ethereum = (chain.rate * 103n) / 100n;
        await ui.openConvert();
        await ui.pick(SELL);
        await ui.amount.fill('100');
        await ui.dialog.getByText('No fair price right now').waitFor();
        assert.ok(await ui.submit(SELL).isDisabled());
        await ui.shot('9-no-fair-price');
      });

      await step('Ethereum does not answer: the rate comes from Base', async () => {
        ui.net.ethereum = 'down';
        await ui.openConvert();
        await swap(BUY, '1000');
        assert.ok(ui.net.asked.includes('base'));
      });

      await step('no rate at all: no swap', async () => {
        ui.net.ethereum = ui.net.base = 'down';
        await ui.openConvert();
        await ui.dialog.getByText('The pool could not be read').waitFor({ timeout: 60_000 });
        assert.equal(await ui.submit(BUY).count(), 0);
      });

      await step('no connection: says so, and goes on once it is back', async () => {
        ui.net.down = true;
        await ui.openConvert();
        await ui.dialog.getByText('The pool could not be read').waitFor({ timeout: 60_000 });
        await ui.shot('8-no-connection');
        ui.net.down = false;
        await ui.amount.waitFor({ timeout: 45_000 });
      });

      ui.errors.check();
    } finally {
      await browser.close();
      chain.stop();
    }
  });
}
