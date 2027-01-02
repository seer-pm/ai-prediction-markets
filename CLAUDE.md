# Working on Deep (ai-prediction-markets)

Read this before you start. Shared tools for every project (deploy script, test kit) are in `D:\Code\dev-kit`; its
README lists what they check. Browser checks live in `e2e/` and use that test kit (`npm run test:browser`).

## Rules from past work

- On Deep's InfoFi pages, never give new elements a class that the ported `deep.js` queries or styles (e.g.
  `.rn-panel`). Don't use `dp-page` as a page wrapper: it is also the pager chip and sets padding 0, so the page loses
  its side gutter on a phone. Copy the look under a new class instead.
- Test Deep page changes on round trips, not only fresh loads:
  - open the page, leave it, wait about 20 s for the pool data refresh, and come back;
  - also open a chart sheet, or leave before the pool figures land (about 40 s on a cold load), then come back.
- On kept-alive pages, redraw `deep.js` markup only while the page is visible, and close any open sheet before the
  markup is replaced.
- When a fix adds an app-wide mark or flag (such as "the user just traded"), test it:
  - with a second contest already opened in the same visit;
  - after a run type that sets the flag but never clears it.
- When you mark a contest ended, run the browser suite (`npm run test:browser`, with `ANVIL`) on that change: tests
  that trade on the contest must open it themselves (`e2e/keep-contests-open.mjs`). Once its money has left the pools, they need a copy from before that as well
  (`e2e/zcash-at-open.mjs`).
- Put Deep's Netlify function tests in `netlify/functions/utils/`, never at the top of `netlify/functions`.
- To confirm a Deep merge is live, compare the script file name in deep.seer.pm's page with the PR preview's (or a
  local build's), instead of waiting for a Netlify status on the main commit.
- Read the chain with `readContract`, also for a quoter's "nonpayable" function (give it a view ABI, as in
  `useSusdsPool`): wagmi's `simulateContract` goes through the wallet and fails while it is on another network.
- `e2e/susds-pool.test.mjs` runs the Convert dialog on a private copy of Optimism. It is skipped unless `ANVIL` names
  the anvil program; run it after any change to the swap.
- A loading animation must also turn with "reduce motion" on. The kit stops every animation after one turn there, from
  the base layer, so the exception goes in that same layer (`src/index.css`). Run `e2e/spinners.test.mjs` after a kit
  update or a new spinner.
- Every wait and its end is said with `StateBox` (`src/components/ui/StateBox.tsx`), beside the button that was pressed:
  working, asks (the wallet), needs, done, stopped (a No: nothing was sent), failed, unknown (sent, no answer yet), warn.
  A read that failed is never shown as "none" or 0: `fetchTokensBalances` returns `[]` then, so ask `useUnreadBalances`.
- Never shorten a toast's progress bar animation: react-toastify closes the toast when it ends.
- A new contest can have a page per entry, with the case for and against: one entry in `src/items/contests.ts` and a
  file per item in `content/<contest>/`. Follow `content/README.md`; never a price or a claim without its source.
- A new contest: give every row a `seer` (market, and the outcome's place in the market's on-chain list) in
  `src/infofi/live/build.ts`. That makes its direct Seer links; `src/infofi/seerLinks.test.tsx` fails for a contest in
  `DEEP_CONTESTS` without them. On another chain, also set the contest's `chainId`.
- `skills/deep-contests/scripts/deep.mjs` is built from `agent/` and the maths it shares with the site in `src/`. After
  changing either, or after a merge that touches them, run `npm run build:skill` and commit the result (never merge that
  file by hand); the build fails otherwise. A new contest also needs an entry in `agent/contests.ts`, whose
  `poolFee` is the tier in `src/utils/contestPools.ts`; it then shows on the Run page by itself. A closing date goes in
  its `closes`, and only there. Changes to what the script sends need `npm run test:agent` with `ANVIL` set: a private
  chain copy, never the real one.
- The script's public node takes about 250 requests in 30 seconds from one address, then refuses everything for 10 to
  30 seconds (measured 2026-12-23). After a change to what a plan reads, count its requests on that node (about 65 for
  all 98 repositories), and leave 35 seconds between two plans you compare.
- A new version of the script: raise `agent/version.ts` and `public/agent-version.txt` together (a unit test compares
  them). A trade plan reads that file from the site and names a newer version. Keep it that way: never waited for, only a
  number taken from it, nothing about the person in the request, and not asked by a sale, a withdrawal or a run.
- A command that only reads ends once its node gave nothing for 40 seconds (`READING` in `agent/chain.ts`): some agents'
  tools give up after 60. `run` never ends that way. After a change to the waiting rules, time a node that starts to
  refuse, and one that starts to hang, at 80% of a plan, and look at when the process ends, not only at its message.
  Do the same with a node that cuts every request for one single price and answers all else: the plan must still come,
  with only that market left out. Its tries (25 seconds a round) and the rounds after them must stay under the limit.
  (A price that hangs, instead of being cut or refused with an error, still ends the plan after 40 seconds.)
- A request of the script that nobody waits for must not keep the process alive. An aborted `fetch` can: test it with an
  answer that sends its headers and no more, with garbage collection forced, and look at when the process ends.
- The script sends money away only to the return address that the wallet's own key signed (`agent/returnAddress.ts`).
  Never add another way to name a receiver, nor a way to change that address without a person at a terminal once the
  wallet has been used. Whether it was used is never only the word of the person's own node (`wasUsed`), and what does not answer is not
  "unused". An agent app is refused by the mark it sets (`agentApp`): add a name only from the app's own docs or source.
- The Buy/Sell form in an open contest's trade card (`src/lib/outcomeTrade`, `components/trade/OutcomeTrade*`) works from
  that same `seer` and reads the rest from the chain, so never add contest ids or lists to it. It shows only where each
  outcome on the page is a market of its own (`areOwnMarkets`), paid for in the chain's own collateral and not paid out:
  the manager wants it, and limit orders, for that kind of contest only. Nested ones (Round 3) were left out on
  22 December 2026, because one item moves cents there and one full stake locks the whole budget. Their card shows the
  picked item's prices and what the wallet holds (`OutcomeFacts`), and says that they are traded with the CSV. Limit orders also need a Seer v4 pool with some money in it for the outcome,
  which the app looks up itself. The contest's own v3 pool sets the price and must take the whole amount; without it
  nothing trades here. A new chain needs an entry in `chains.ts`. After any change, run `e2e/outcome-trade.test.mjs`
  (needs `ANVIL`).
- An open contest page has one button at its top, "Trade with CSV", and one window behind it (`useCsvTrade`,
  `StrategyDialog`'s `csv`): the file with its downloads and check, submitting, the run and its result. Nothing of the
  file goes in the trade card, and never a dialog on top of that window. The agent's button is the header's "Use your
  agent". The window can be hidden during a run, so whatever takes
  money out of the trade wallet goes through `withRunLock`. What only adds to it (a deposit, a claim) may run beside it: a
  run spends the amount typed and its own sales, never "what the wallet has". Keep it so.
- Whether a file's row belongs to the contest is decided once, for the counts, the skipped rows and the trade
  (`matchRepos` in `utils/repoNames.ts`): a message with its own comparison said "0 read" of a file that was traded.
- The CSV window trades the file and the amount it names at the press. A file can come in at any time (the Run page,
  another tab), so whatever waits between the press and the trade checks the file again after the wait. Whatever holds
  `withRunLock` while the wallet decides lets go when the wallet drops out with nothing sent.
- New data redraws a contest page's markup. What the reader picked or typed must outlive that: the picked row is kept in
  `env.picked` (`DeepContestPage`), and the card's own parts are React portals in hosts that move to the new markup.
- A limit order's tokens sit in Seer's limit-order contract, not in the trade wallet. Whatever empties or counts a trade
  wallet must say so (`LimitOrdersNotice`), also when the orders could not be read (`isUnread`): never show none then.
- Optimism takes a data fee on top of a transaction's gas, and refuses one whose sender can't pay both; anvil does not.
  Anything that funds a key or reads "not enough ETH" is tested with `e2e/optimism-gas.mjs` over the chain copy. After a
  change to the Run page's hand-over, the trade card's steps, the "Trade with CSV" window, a run's gas or the ranking's "Mine", run
  `e2e/trading-usability.test.mjs` (needs `ANVIL`).
- A run key's batch is signed anew only when `fateOf` (`src/lib/on-chain/sentOnce.ts`) proves that the first can't land.
  What a provider answers to a send is no proof, "nonce too low" included, and no answer means "open": the run stops and
  the next one looks first. After a change to how a run sends, run `e2e/run-sent-once.test.mjs` (needs `ANVIL`).
- A run works its sizes out in plain numbers, and a wallet counts to the last unit: pass every amount a run sells, mints or
  spends through `exactAmount` (`src/lib/trade/exactAmount.ts`) with what the wallet has at that moment. `fullSale.test.ts`
  plays every contest type on an exact ledger; add a new contest type there.
- To test a trade that is checked by a quote, move the pool twice: after the price is read, and again between the quote
  and the trade. The price limit has to be in the trade itself, not only in the quote.
- When a program drops a signed or pending item because an outside service says it is finished, set it aside instead of
  deleting it. Test with that service wrong during planning, during the person's answer, and from the middle of a run.
- A price question for a trade larger than its pool gets a far limit, never none (`getQuoteFast.ts`): without one it walks
  through all empty prices, takes about 26M gas, and fails the questions that share its call (the site's provider gives a
  call 50M in all). A refusal counts only once the price was asked alone. Test a change there with a position far larger
  than the pools, on a chain copy behind a relay that caps a call's gas like the provider.
- viem calls a node's "Internal error" (code -32603) a contract revert. Before code says "the pool refused", look at the
  revert's data or words, as `isRefusal` in `getQuoteFast.ts` does; else a faulty node reads as a full pool.
- Which pool is a contest's own is said in one place, `src/utils/contestPools.ts`; prices, sizes and quotes all go by it.
  Never pick a pool by how much is in it, and never work from a list the index may have cut off (it gives 100 items
  unless asked, 1,000 at most). A run passes the person's number to every quote (`ownPrice`), so that no trade goes past
  it, and never trades a market without one. `contestRuns.test.ts` plays whole runs; add a new contest type there too.
- The index can leave pools out of a list without an error, and give them again minutes later. Before treating a read of
  a market's history as complete, compare its event count with the stored `poolTxCount`; if it is lower, keep what is stored
  and read again later. `npm run rebuild:charts` stops before writing in that case: run it again.
- The Run page (`/run`, titled "Trade with your AI agent."), its "Use your AI agent" side, and the header's coloured
  button "Use your agent" go by `agent/contests.ts` (through
  `src/utils/agentContests.ts`): a contest added there needs no second edit in the site. Every sentence in
  `src/infofi/RunAgentView.tsx` and the guides' agent sections is what `SKILL.md` and the script do, so change them
  together. After a change there, run `e2e/run-page.test.mjs`.
- The Run page's agent part is for people who have never opened a terminal: no command, key or other technical word
  outside the message they copy (a unit test checks the words). Those go in the advanced guide. After changing the
  message, hand it as copied to a fresh agent on a chain copy (`DEEP_RPC_URL`) and play the person, up to the yes.
- While a page loads (`aria-busy`), `deep-app.css` hides every part of it that is not on a short list. A new part that
  must show without the prices goes on that list; only a browser test with every read failing sees it, jsdom does not.
- A floating box moved with `transform` (the chart's tooltip) goes back to its corner before it is filled and measured,
  and is reset when its plot changes width: a phone's page stays as wide as the box once reached, even for a moment.
- When a fault is fixed in maths shared by the site and the script, reproduce it on the old and the new built site in the
  exact pool state that triggers it, and give the page that state: its prices come from the live service, not from the
  chain copy.
- Ending a contest is `finished: true` in `src/utils/contests.ts`, plus: take it out of `LIVE_SOURCES`
  (`livePrices.ts`) and `WARM_PATHS`, run `npm run build:skill`, and keep tests of the open state on
  `src/test/grantsRoundOpen.ts` or a like stand-in. Ended does not mean resolved: a text says "settled" only when the
  data's `settlement` is `all`.
