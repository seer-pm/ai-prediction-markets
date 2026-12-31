// The Convert sUSDS dialog against a private copy of Optimism, with the USDC/sUSDS pool as it is there now and
// pretend money in the wallet. Nothing is signed with a real key or sent to a live chain.
// The browser asks for reduced motion, as Windows does with "Animation effects" off: there the spinner froze
// and every message closed the moment it appeared.
//
//   npm run build && ANVIL=<path to anvil> node --test e2e/susds-pool.test.mjs
//   (PowerShell: $env:ANVIL="..."; node --test e2e/susds-pool.test.mjs)
//
// Skipped without ANVIL (foundry). SHOTS=<folder> keeps a screenshot of every state, DIST=<folder> is another
// build, ONLY=<words in a step's name> runs those steps alone (a regular expression).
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

const { ANVIL, SHOTS, ONLY, DIST = 'dist' } = process.env;
const SITE = 'https://deep.seer.pm';
const USDC = '0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85';
const SUSDS = '0xb5B2dc7fd34C249F4be7fB1fCea07950784229e0';
const ROUTER = '0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45';
const FACTORY = '0x1F98431c8aD98523631AE4a59f267346ea31F984';
const POOL = '0xF8D503a342336cca3b1eC826433935f1bFddB5fD';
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
  'function getPool(address, address, uint24) view returns (address)',
  'struct Swap { address tokenIn; address tokenOut; uint24 fee; address recipient; uint256 amountIn; uint256 amountOutMinimum; uint160 sqrtPriceLimitX96; }',
  'function exactInputSingle(Swap) payable returns (uint256)',
  'function performCreate2(uint256, bytes, bytes32) returns (address)',
]);

const usdc = (n) => parseUnits(String(n), 6);
const susds = (n) => parseUnits(String(n), 18);
const BUY = { tab: 'Buy sUSDS', pay: USDC, get: SUSDS, paySymbol: 'USDC', getSymbol: 'sUSDS', payDecimals: 6, getDecimals: 18 };
const SELL = { tab: 'Sell sUSDS', pay: SUSDS, get: USDC, paySymbol: 'sUSDS', getSymbol: 'USDC', payDecimals: 18, getDecimals: 6 };

const VIEWS = [
  { name: 'desktop', options: { reducedMotion: 'reduce', viewport: { width: 1440, height: 900 } } },
  { name: 'phone', options: { reducedMotion: 'reduce', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 } },
];

const freePort = () => new Promise((resolve, reject) => {
  const server = createServer().once('error', reject).listen(0, '127.0.0.1', () => {
    const { port } = server.address();
    server.close(() => resolve(port));
  });
});

/** The private chain copy, and the accounts on it. Every account may send: there are no keys. */
async function startChain([user, other]) {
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
    // Not viem's own wait: see `receiptOf` in chain-copy.mjs
    let receipt;
    for (const until = Date.now() + 180_000; !receipt && Date.now() < until; await new Promise((r) => setTimeout(r, 100))) {
      receipt = await chain.getTransactionReceipt({ hash }).catch(() => undefined);
    }
    assert.ok(receipt, `${functionName} has no receipt after 3 minutes`);
    assert.equal(receipt.status, 'success', functionName);
  };
  await rpcCall('evm_mine');
  for (const account of [user, other]) {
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
  for (const token of [USDC, SUSDS]) await send(other, token, 'approve', [ROUTER, maxUint256]);

  const rate = await read(PSM3, 'previewSwapExactIn', [SUSDS, USDS, 10n ** 18n]);
  const pool = await read(FACTORY, 'getPool', [USDC, SUSDS, FEE]);
  assert.equal(pool, POOL);
  const held = { [USDC]: await read(USDC, 'balanceOf', [pool]), [SUSDS]: await read(SUSDS, 'balanceOf', [pool]) };
  const setHeld = async (amounts) => {
    for (const token of [USDC, SUSDS]) await rpcCall('anvil_dealERC20', [pool, token, `0x${amounts[token].toString(16)}`]);
  };
  // Where the factory keeps this pool's address: getPool[USDC][sUSDS][500], at slot 5
  const under = (key, slot) => keccak256(encodeAbiParameters([{ type: 'uint256' }, { type: 'bytes32' }], [BigInt(key), slot]));
  const poolSlot = under(FEE, under(SUSDS, under(USDC, `0x${'5'.padStart(64, '0')}`)));
  return {
    url, rate, read, rpcCall, send,
    stop: () => anvil.kill(),
    held,
    removePool: async () => {
      await rpcCall('anvil_setStorageAt', [FACTORY, poolSlot, `0x${'0'.repeat(64)}`]);
      await rpcCall('evm_mine');
      assert.equal(BigInt(await read(FACTORY, 'getPool', [USDC, SUSDS, FEE])), 0n);
    },
    drainPool: () => setHeld({ [USDC]: 0n, [SUSDS]: 0n }),
    refillPool: () => setHeld(held),
    trade: (side, amountIn) => send(other, ROUTER, 'exactInputSingle', [{
      tokenIn: side.pay, tokenOut: side.get, fee: FEE, recipient: other, amountIn, amountOutMinimum: 0n, sqrtPriceLimitX96: 0n,
    }]),
  };
}

/** The built page with a pretend wallet whose requests, and the page's own reads, go to the chain copy. */
async function openPage(browser, kit, chain, view, user) {
  const context = await browser.newContext(view.options);
  await kit.blockNetlifyToolbar(context);
  await kit.serveDir(context, DIST, { origin: SITE });
  // The site's own data is read from the live site, never written
  await context.route(`${SITE}/.netlify/functions/**`, (route) => (route.request().method() === 'GET' ? route.continue() : route.abort()));
  const ask = async (body) => (await fetch(chain.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json();
  // Ethereum and Base answer for real (they give the full sUSDS rate), unless a step says otherwise
  const net = { down: false, ethereum: undefined, base: undefined, asked: [], receipts: undefined };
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
    // 'hidden': the node has no receipt for it. 'down': asking for one fails.
    const asks = (method) => [body].flat().some((call) => call.method === method);
    if (net.receipts === 'down' && asks('eth_getTransactionReceipt')) return route.abort();
    try {
      const answer = await ask(body);
      if (net.receipts === 'hidden') {
        const held = new Set([body].flat().filter((call) => call.method === 'eth_getTransactionReceipt').map((call) => call.id));
        for (const one of [answer].flat()) if (held.has(one.id)) one.result = null;
      }
      await route.fulfill({ json: answer });
    } catch { /* the page closed */ }
  });

  const sent = [];
  const onChain = async ({ method, params }) => {
    const answer = await ask({ jsonrpc: '2.0', id: 1, method, params });
    if (answer.error) throw kit.rpcError(answer.error.code, answer.error.message);
    return answer.result;
  };
  const steps = { before: undefined, gas: undefined };
  const hooks = Object.fromEntries(['eth_call', 'eth_estimateGas', 'eth_getBalance', 'eth_blockNumber', 'eth_gasPrice',
    'eth_getTransactionCount', 'eth_getTransactionByHash', 'eth_getTransactionReceipt', 'eth_getCode'].map((m) => [m, onChain]));
  hooks.eth_sendTransaction = async (request) => {
    const tx = request.params[0];
    const { functionName, args } = decodeFunctionData({ abi, data: tx.data });
    await steps.before?.(functionName);
    const hash = await onChain({ method: 'eth_sendTransaction', params: [{ from: tx.from, to: tx.to, data: tx.data, ...(steps.gas ? { gas: steps.gas(functionName) } : {}) }] });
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
  const convertUsdc = page.getByRole('button', { name: 'Convert USDC' });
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
      // Seen is not enough: the redraw can come between that and the press, or close what it opened
      if (await deposit.click({ timeout: 1500 }).then(() => shown(convertUsdc), () => false)) return;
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
    // On a phone the redraw can also close the Deposit dialog that was just opened
    for (let i = 0; i < 4; i++) {
      await openDeposit();
      // The Deposit dialog only sends people here; the bridge is named where it is needed
      assert.equal(await page.getByRole('dialog').getByRole('link', { name: /bridge sUSDS/i }).count(), 0);
      await convertUsdc.click({ timeout: 2000 }).catch(() => {});
      if (await dialog.waitFor({ timeout: 2000 }).then(() => true, () => false)) return;
    }
    await dialog.waitFor();
  };
  const amount = dialog.getByLabel('Amount');
  return {
    context, page, dialog, amount, wallet, sent, net, steps, errors, connect, openConvert,
    toast: page.locator('.Toastify__toast'),
    bridge: dialog.getByRole('link', { name: /Bridge sUSDS/ }),
    done: dialog.locator('[role=status]', { hasText: 'You received' }),
    /** The button's ring: its animation, and how far it stands turned after each of four half seconds */
    spinner: () => dialog.locator('.ef-btn.is-loading').evaluate(async (button) => {
      const style = getComputedStyle(button, '::before');
      const ring = button.getAnimations({ subtree: true }).find((a) => a.animationName === style.animationName);
      const angles = [];
      for (let i = 0; i < 4; i++) {
        await new Promise((r) => setTimeout(r, 530));
        const [a, b] = style.transform.match(/-?[\d.e-]+/g)?.map(Number) ?? [1, 0];
        angles.push(Math.round((Math.atan2(b, a) * 180) / Math.PI));
      }
      return { name: style.animationName, count: style.animationIterationCount, state: ring?.playState, angles };
    }),
    pick: (side) => dialog.getByRole('tab', { name: side.tab }).click(),
    submit: (side) => dialog.locator('button[type=submit]', { hasText: new RegExp(`${side.tab}|Try again`) }),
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
    const [user, other] = kit.PRETEND_ADDRESSES;
    const chain = await startChain([user, other]);
    t.diagnostic(`the pool holds ${formatUnits(chain.held[USDC], 6)} USDC and ${formatUnits(chain.held[SUSDS], 18)} sUSDS`);
    const browser = await chromium.launch({ headless: true });
    let ui;
    // Each step starts from the chain it needs, and puts it back: a failed step leaves nothing behind
    const step = (name, run) => t.test(name, { skip: !!ONLY && !new RegExp(ONLY, 'i').test(name) }, async () => {
      const snapshot = await chain.rpcCall('evm_snapshot');
      ui.sent.length = 0;
      try { await run(); } catch (error) {
        await ui.shot(`FAILED-${name.replace(/\W+/g, '-').slice(0, 60)}`);
        throw error;
      } finally {
        ui.steps.before = ui.steps.gas = undefined;
        delete ui.wallet.state.hooks.wallet_switchEthereumChain;
        Object.assign(ui.net, { down: false, ethereum: undefined, base: undefined, asked: [], receipts: undefined });
        ui.wallet.state.chainId = 10;
        await chain.rpcCall('evm_setAutomine', [true]);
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
      const amountNumber = Number(text);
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
      // Said in the dialog, to the amounts the chain moved, with the transaction's own link
      await ui.done.waitFor();
      const said = async (label) => number((await ui.done.locator('dl > div', { hasText: label }).locator('dd').innerText()));
      assert.equal(await said('You paid'), amountNumber);
      assert.ok(Math.abs((await said('You received')) - gotNumber) < 0.01, `${await said('You received')} for ${gotNumber}`);
      assert.equal(await ui.done.getByRole('link', { name: 'View transaction' }).getAttribute('href'),
        `https://optimistic.etherscan.io/tx/${trade.hash}`);
      assert.equal(await ui.dialog.locator('.is-loading').count(), 0, 'the spinner is gone');
      ui.sent.length = 0;
      t.diagnostic(`${view.name} ${side.tab}: ${text} ${side.paySymbol} -> ${gotNumber.toFixed(4)} ${side.getSymbol}; at least ${least}; price impact ${impact}`);
      return impact;
    };

    /** Presses the button with `text` typed. */
    const order = async (side, text) => {
      await ui.amount.fill(text);
      await ui.dialog.locator('dl').waitFor();
      await ui.submit(side).click();
    };
    /** A failure is said in the dialog, clear of the buttons and for as long as it is open; then one can try again. */
    const failed = async (side, title, shot, { timeout = 30_000 } = {}) => {
      const alert = ui.dialog.locator('.st-box').filter({ hasText: title });
      await alert.waitFor({ timeout });
      await ui.dialog.locator('.is-loading').waitFor({ state: 'detached' });
      await ui.shot(shot);
      const { width, height } = ui.page.viewportSize();
      for (const h of [650, 730, height]) {
        await ui.page.setViewportSize({ width, height: h });
        await ui.page.waitForTimeout(300);
        const outside = await kit.overflowOutside(alert, ui.dialog); // it stands above the buttons, below what scrolls
        assert.ok(outside.top < 1 && outside.bottom < 1, `the message is in view at ${h}px: ${JSON.stringify(outside)}`);
      }
      assert.equal(await ui.done.count(), 0, 'no success is claimed');
      assert.ok(await ui.dialog.getByRole('button', { name: 'Close' }).last().isEnabled());
      await ui.amount.fill('50');
      await ui.dialog.locator('dl').waitFor();
      assert.ok(await ui.submit(side).isEnabled(), 'one can try again');
      return (await alert.innerText()).replace(/\s+/g, ' ');
    };

    try {
      ui = await openPage(browser, kit, chain, view, user);
      await ui.connect();

      await step('no pool: not available yet', async () => {
        await chain.removePool();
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

      await step('a pool with no money: not available yet; opens by itself once funded', async () => {
        await chain.drainPool();
        await ui.openConvert();
        await ui.dialog.getByText('Direct swaps are not available yet').waitFor();
        await ui.shot('2-empty-pool');
        await chain.refillPool();
        await ui.amount.waitFor({ timeout: 45_000 });
      });

      await step('while it runs the spinner turns; then what was paid and received, and it stays', async () => {
        await ui.openConvert();
        let answer;
        ui.steps.before = () => new Promise((resolve) => { answer = resolve; });
        await order(BUY, '1000');
        const spin = await ui.spinner();
        t.diagnostic(`${view.name} spinner: ${JSON.stringify(spin)}`);
        await ui.shot('3-spinner');
        await ui.shot('3-spinner-later'); // the ring stands elsewhere
        assert.equal(spin.name, 'ef-spin');
        assert.equal(spin.count, 'infinite');
        assert.equal(spin.state, 'running');
        assert.ok(new Set(spin.angles).size >= 3, `it turns: ${spin.angles}`);
        assert.equal(await ui.toast.count(), 1);
        assert.match(await ui.toast.innerText(), /Approving USDC[^]*Confirm in your wallet/);
        ui.steps.before = undefined;
        answer();
        await ui.done.waitFor();
        await ui.shot('3-done');
        // Longer than it took to miss it, and the link can be pressed over the open dialog
        await ui.page.waitForTimeout(4000);
        assert.ok(await ui.done.isVisible());
        // On a phone a message would cover the dialog's title, which says the same
        const toast = view.name === 'phone' ? ui.done : ui.toast.filter({ hasText: 'Tokens converted!' });
        if (view.name === 'phone') assert.equal(await ui.toast.count(), 0);
        else assert.match(await toast.innerText(), /1,000\.00 USDC → 89\d\.\d\d sUSDS/);
        const opened = ui.context.waitForEvent('page');
        await toast.getByRole('link', { name: 'View transaction' }).click();
        const tab = await opened;
        assert.match(tab.url() === 'about:blank' ? await tab.waitForURL(/etherscan/, { waitUntil: 'commit' }).then(() => tab.url()) : tab.url(), new RegExp(ui.sent[1].hash));
        await tab.close();
        assert.ok(await ui.dialog.isVisible(), 'a press on the message leaves the dialog open');
        // Not shown again the next time
        await ui.dialog.getByRole('button', { name: 'Close' }).last().click();
        await ui.dialog.waitFor({ state: 'detached' });
        await ui.page.getByRole('button', { name: 'Convert USDC' }).click();
        await ui.amount.waitFor();
        assert.equal(await ui.done.count(), 0);
      });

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
          // The bridge is for what the pool can't take: never there before, not even for a moment while one types
          assert.equal(await ui.bridge.count(), 0, 'an empty field');
          await ui.dialog.evaluate((dialog) => {
            window.__bridgeSeen = 0;
            window.__bridgeWatch = new MutationObserver(() => { if (/Bridge sUSDS/.test(dialog.textContent)) window.__bridgeSeen += 1; });
            window.__bridgeWatch.observe(dialog, { childList: true, subtree: true, characterData: true });
          });
          await ui.amount.pressSequentially('1000', { delay: 400 });
          await ui.dialog.locator('dl').waitFor();
          assert.equal(await ui.page.evaluate(() => window.__bridgeSeen), 0, 'a small amount');
          await ui.amount.fill('20000');
          // The copy fetches the pool's prices one by one from a free node: 33 to 64 s measured
          await ui.limit.waitFor({ timeout: 120_000 });
          assert.ok(await ui.page.evaluate(() => { window.__bridgeWatch.disconnect(); return window.__bridgeSeen; }) > 0, 'the watch works');
          assert.match((await ui.dialog.innerText()).replace(/\s+/g, ' '), new RegExp(`The largest amount that works now is .*For larger amounts: Bridge sUSDS ${side === BUY ? 'in from' : 'out to'} Ethereum`));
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
            const link = await kit.overflowOutside(ui.bridge, ui.dialog.locator('.dp-dialog-body'));
            assert.ok(link.top < 1 && link.bottom < 1, `the bridge link is in view at ${h}px: ${JSON.stringify(link)}`);
          }
          assert.equal(await kit.sidewaysOverflow(ui.page), 0);
          const limit = number(await ui.limit.innerText());
          // A little over the limit is refused as well: it really is the largest
          await ui.amount.fill(String(Math.ceil(limit * 1.012)));
          await ui.dialog.getByRole('alert').waitFor({ timeout: 120_000 });
          assert.equal(await ui.bridge.count(), 1, 'just over the limit');
          await ui.limit.click({ timeout: 120_000 });
          assert.equal(Number(await ui.amount.inputValue()), limit);
          await ui.dialog.locator('dl').waitFor();
          assert.equal(await ui.bridge.count(), 0, 'gone again at the limit');
          const impact = await swap(side, String(limit));
          assert.ok(number(impact) <= 1);
        });
      }

      await step('one side sold out: the other still works', async () => {
        await chain.trade(BUY, usdc(30_000));
        await ui.openConvert();
        await ui.dialog.getByText('The pool has no sUSDS left right now').waitFor();
        assert.equal(await ui.bridge.count(), 1);
        await ui.shot('5-sold-out');
        await ui.pick(SELL);
        await swap(SELL, '100');
      });

      await step('the price moves during the approval: no swap is sent', async () => {
        await ui.openConvert();
        ui.steps.before = (fn) => (fn === 'approve' ? chain.trade(BUY, usdc(6000)) : undefined);
        await ui.amount.fill('900');
        await ui.submit(BUY).click();
        await failed(BUY, "The pool's price moved, so nothing was converted.", '6-price-moved');
        assert.deepEqual(ui.sent.map((s) => s.functionName), ['approve']);
      });

      await step('the price moves as the swap is sent: the minimum stops it', async () => {
        await ui.openConvert();
        ui.steps.before = (fn) => (fn === 'exactInputSingle' ? chain.trade(BUY, usdc(6000)) : undefined);
        const before = await balances();
        await ui.amount.fill('900');
        await ui.submit(BUY).click();
        await failed(BUY, 'The swap was refused, so nothing was converted.', '7-minimum-held');
        assert.deepEqual(await balances(), before, 'nothing left the wallet');
      });

      await step('two quick presses send one approval and one swap', async () => {
        await ui.openConvert();
        await ui.amount.fill('100');
        await ui.dialog.locator('dl').waitFor();
        await kit.doubleClickAt(ui.page, ui.submit(BUY));
        await ui.done.waitFor();
        await ui.page.waitForTimeout(1500);
        assert.deepEqual(ui.sent.map((s) => s.functionName), ['approve', 'exactInputSingle']);
      });

      await step('a refused approval says so and sends nothing', async () => {
        await ui.openConvert();
        ui.steps.before = () => { throw kit.rpcError(4001, 'User rejected the request.'); };
        await ui.amount.fill('100');
        await ui.submit(BUY).click();
        await failed(BUY, 'You rejected the request in your wallet.', '10-approval-rejected');
        assert.equal(ui.sent.length, 0);
      });

      await step('fails: the swap is rejected in the wallet after the approval', async () => {
        await ui.openConvert();
        ui.steps.before = (fn) => { if (fn === 'exactInputSingle') throw kit.rpcError(4001, 'User rejected the request.'); };
        await order(BUY, '100');
        const said = ui.dialog.locator('.st-box').filter({ hasText: 'You rejected the request in your wallet.' });
        await said.waitFor();
        assert.match(await said.innerText(), /^Stopped here[^]*Nothing was converted[^]*The approval before it went through/);
        await failed(BUY, 'You rejected the request in your wallet.', '11-swap-rejected');
        assert.deepEqual(ui.sent.map((s) => s.functionName), ['approve']);
      });

      // Too little gas: they are mined and revert, as one that lost its race does
      await step('fails: the approval reverts on chain', async () => {
        await ui.openConvert();
        ui.steps.gas = () => '0x6000';
        await order(BUY, '100');
        await failed(BUY, 'The network refused the transaction.', '12-approval-reverted');
        assert.equal((await chain.rpcCall('eth_getTransactionReceipt', [ui.sent[0].hash])).status, '0x0');
        assert.deepEqual(ui.sent.map((s) => s.functionName), ['approve'], 'no swap after it');
      });

      await step('fails: the swap reverts on chain, with a link to it', async () => {
        await ui.openConvert();
        // Mined with the price already past the minimum: the estimate passed, the block did not
        ui.steps.gas = (fn) => (fn === 'exactInputSingle' ? '0x493e0' : '0x186a0');
        ui.steps.before = (fn) => (fn === 'exactInputSingle' ? chain.trade(BUY, usdc(6000)) : undefined);
        const before = await balances();
        await order(BUY, '900');
        await failed(BUY, 'The swap was refused, so nothing was converted.', '13-swap-reverted');
        const { hash } = ui.sent[1];
        assert.equal((await chain.rpcCall('eth_getTransactionReceipt', [hash])).status, '0x0');
        assert.match(await ui.dialog.locator('.st-box').getByRole('link').getAttribute('href'), new RegExp(hash));
        assert.deepEqual(await balances(), before);
      });

      await step('the receipt is slow: it waits, says so, and then confirms', async () => {
        await ui.openConvert();
        ui.steps.before = (fn) => (fn === 'exactInputSingle' ? chain.rpcCall('evm_setAutomine', [false]) : undefined);
        await order(BUY, '100');
        const waiting = ui.toast.filter({ hasText: 'Converting to sUSDS' });
        await waiting.getByText('Sent. Waiting for Optimism to confirm it.').waitFor();
        await ui.page.waitForTimeout(35_000); // past the first wait, into asking again
        assert.ok(await waiting.isVisible());
        assert.match(await waiting.getByRole('link').getAttribute('href'), new RegExp(ui.sent[1].hash));
        assert.equal((await ui.spinner()).state, 'running');
        await ui.shot('14-slow');
        await chain.rpcCall('evm_mine');
        await ui.done.waitFor({ timeout: 45_000 });
      });

      await step('a reload while it is on its way: the page says what became of it, and sends nothing', async () => {
        await ui.openConvert();
        ui.steps.before = (fn) => { if (fn === 'exactInputSingle') ui.net.receipts = 'hidden'; };
        await order(BUY, '100');
        await ui.toast.getByText('Sent. Waiting for Optimism to confirm it.').waitFor();
        await ui.page.waitForTimeout(500);
        const { length } = ui.sent;
        await ui.page.reload({ waitUntil: 'domcontentloaded' });
        const told = ui.page.locator('.dp-sent');
        await told.getByText('Your last transaction is on its way').waitFor();
        assert.match(await told.getByRole('link').getAttribute('href'), new RegExp(ui.sent.at(-1).hash));
        await ui.shot('14b-reload');
        ui.net.receipts = undefined;
        await told.getByText('Your last transaction went through').waitFor({ timeout: 20_000 });
        assert.equal(await told.getByRole('button', { name: /again|send/i }).count(), 0, 'it offers nothing to send');
        assert.equal(ui.sent.length, length, 'and sends nothing');
        await ui.page.reload({ waitUntil: 'domcontentloaded' });
        await ui.page.locator('header').waitFor();
        await ui.page.waitForTimeout(2000);
        assert.equal(await told.count(), 0, 'said once');
      });

      await step('fails: the receipt never comes', async () => {
        await ui.openConvert();
        ui.steps.before = (fn) => { if (fn === 'exactInputSingle') ui.net.receipts = 'hidden'; };
        await order(BUY, '100');
        const said = await failed(BUY, 'Sent, but not confirmed yet.', '15-no-receipt', { timeout: 130_000 });
        assert.doesNotMatch(said, /nothing was converted|failed/i, 'it can still go through');
        assert.match(await ui.dialog.locator('.st-box').getByRole('link').getAttribute('href'), new RegExp(ui.sent[1].hash));
      });

      await step('the network drops after the swap was sent: it keeps asking, and then confirms', async () => {
        await ui.openConvert();
        ui.steps.before = (fn) => { if (fn === 'exactInputSingle') ui.net.receipts = 'down'; };
        await order(BUY, '100');
        await ui.toast.getByText('Sent. Waiting for Optimism to confirm it.').waitFor();
        await ui.page.waitForTimeout(8000);
        assert.equal(await ui.dialog.getByRole('alert').count(), 0, 'not called a failure');
        ui.net.receipts = undefined;
        await ui.done.waitFor({ timeout: 60_000 });
      });

      await step('fails: the network is down when the button is pressed', async () => {
        await ui.openConvert();
        await ui.amount.fill('100');
        await ui.dialog.locator('dl').waitFor();
        ui.net.down = true;
        await ui.submit(BUY).click();
        const alert = ui.dialog.getByRole('alert').filter({ hasText: 'The network did not answer, so nothing was converted.' });
        await alert.waitFor({ timeout: 60_000 });
        await ui.shot('16-network-down');
        assert.equal(await ui.dialog.locator('.is-loading').count(), 0);
        assert.equal(ui.sent.length, 0);
        ui.net.down = false;
        await ui.amount.waitFor({ timeout: 45_000 });
        await ui.amount.fill('50');
        await ui.dialog.locator('dl').waitFor({ timeout: 45_000 });
        assert.ok(await ui.submit(BUY).isEnabled());
      });

      await step('fails: the wallet itself cannot reach the network', async () => {
        await ui.openConvert();
        ui.steps.before = () => { throw kit.rpcError(-32603, 'Internal JSON-RPC error.'); };
        await order(BUY, '100');
        await failed(BUY, 'Your wallet could not send it.', '17-wallet-network');
        assert.equal(ui.sent.length, 0);
      });

      await step('fails: the wallet is on another network by the time of the swap, and stays there', async () => {
        await ui.openConvert();
        ui.wallet.state.hooks.wallet_switchEthereumChain = kit.WALLET.reject;
        ui.steps.before = (fn) => { if (fn === 'approve') setTimeout(() => ui.wallet.switchChain(8453), 0); };
        await order(BUY, '100');
        await ui.dialog.locator('.st-box.is-needs').waitFor();
        await ui.dialog.getByRole('button', { name: /Switch to Optimism/ }).waitFor();
        await ui.shot('18-wrong-network');
        assert.match(await ui.dialog.locator('.st-box.is-needs').innerText(), /another network/);
        assert.ok(ui.sent.every((s) => s.functionName === 'approve'), 'no swap was sent');
        delete ui.wallet.state.hooks.wallet_switchEthereumChain;
        await ui.dialog.getByRole('button', { name: /Switch to Optimism/ }).click();
        await ui.submit(BUY).waitFor();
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
        assert.match(await ui.dialog.innerText(), /Try again later\.\s+Until then: Bridge sUSDS out to Ethereum/);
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
