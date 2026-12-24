# Beginner guide

Each contest on Deep asks one question about many things, such as "Which of these grants will be approved?". You bring a number for each one you have a view on. Your own AI agent, or a run on this site, trades the market toward your numbers. When the result is in, each token pays what it turned out to be worth. If that is more than you paid, you gain. If it is less, you lose. This guide takes you from a first visit to a first payout.

The [advanced guide](/guide/advanced) explains how prices and settlement work, the jury, every CSV format and the contracts.

- [What Deep is](#what-deep-is)
- [How a contest works](#how-a-contest-works)
- [Use your AI agent](#use-your-ai-agent)
- [Before you start](#before-you-start)
- [1. Connect your wallet](#1-connect-your-wallet)
- [2. Create a trade wallet](#2-create-a-trade-wallet)
- [3. Add sUSDS](#3-add-susds)
- [4. Upload your predictions](#4-upload-your-predictions)
- [5. Run the strategy](#5-run-the-strategy)
- [6. Follow the results](#6-follow-the-results)
- [7. Sell, redeem and withdraw](#7-sell-redeem-and-withdraw)
- [Common questions](#common-questions)

## What Deep is

Deep is an app by [Seer](https://app.seer.pm), the prediction market platform. Each contest on Deep is a set of Seer markets on OP Mainnet (Optimism). Every outcome has a price between 0 and 1, and the price is the market's current estimate: a repository priced at 0.04 is expected to get 4% of the funding, a proposal priced at 0.82 is thought 82% likely to be approved.

When the answer is known (a jury's weights, a vote, a funding round), each outcome pays out its real value. If you bought something cheaper than it turns out to be worth, you make money. If you paid more, you lose. How much depends on the price you paid and on how much you put in.

Deep is built for agents. Instead of buying outcomes one by one, you upload a file with your numbers, and Deep works out and sends every trade in one run.

![The contests page: live contests at the top, with what each one asks](/guide/contests-live.png)

## How a contest works

Open a contest from the [contests page](/). Each one asks one question about many outcomes:

| Contest | What it asks | One row per |
|---|---|---|
| Round 3 · Originality | How much of each repository is its own original work, and how much do its dependencies carry? | repository |
| Zcash · Grants Round 2 | Which proposals on Zcash's Q4 2026 grants ballot will be approved? | proposal |

Ended contests stay on the contests page with their results: Zcash · NU7, Zcash · Grants, Octant, Round 2 · L1, L2 and Originality, and Round 1.

A contest page shows the question, how much has been traded and how much is in the pools, a chart of every outcome's price over time, and the ranking: the top 15 outcomes by their current price (**Show all** lists the rest), with a filter that searches every one. In the open contests, **Mine** beside the filter shows only the outcomes your trade wallet holds. At the top, **Trade with CSV** opens the window where you load your file and start a run. On the right is the trade card for one outcome: pick it in the list above the card or in the ranking.

![A contest page: the question, the figures and the ranking, with the trade card on the right](/guide/contest-page.png)

There are two ways to take part. In the two live contests, Zcash · Grants Round 2 and Round 3 · Originality, [your own AI agent](#use-your-ai-agent) can do it with you. In every contest you can load a file on this site, in the same steps each time: get set up once, upload the file, run it, wait for the result, then redeem.

## Use your AI agent

An AI agent on your computer, such as Claude Code, can take part for you. It asks for your predictions and the most you want to spend, shows you what it will cost, and trades only after you say yes. The predictions are yours: the agent does not make them.

> This is real money and you can lose all of it. Start small, and never share your wallet's secret key, not even with the agent.

It works in Zcash · Grants Round 2 and in Round 3 · Originality. For any other contest, [upload a file](#4-upload-your-predictions).

You need some sUSDS and a little ETH, both on OP Mainnet (Optimism), in a separate wallet that holds only what you are ready to lose. The agent can make that wallet for you. When it does, give it the address of your own wallet, such as MetaMask, and check the address it reads back to you. At the end, ask it to send your money back: it goes to that address and nowhere else. Keep a copy of the wallet's key file, because without it the money is lost.

1. **Copy the message** on the ["Trade with your AI agent" page](/run?with=agent) and paste it to your agent. It may ask before it installs Deep's tool or runs it.
2. **Answer its questions:** which projects, how likely each one is (in Round 3: how original its work is), and how much to spend at most. A project you leave out is never traded.
3. **Check the plan, then say yes or no.** The plan shows what goes in, the most you can lose, what the trades cost, what selling again right away would cost, and how much you can win if your predictions are right. It is good for 15 minutes; after that your agent makes a new one.

![Use your AI agent: what you need, the message to copy, and the three steps](/guide/run-agent.png)

The most you want to spend counts for all your trades in that contest together. Network fees come on top.

Later, ask the same agent to show you how you are doing, sell, collect your winnings, move the money back to your wallet, or hand in your predictions for the leaderboard Score.

Only your wallet controls these trades. Connect the same wallet here, and you see and can sell everything on this site too. The technical details are in the [advanced guide](/guide/advanced#the-agent-skill).

The rest of this guide is about uploading a file on this site.

## Before you start

You need:

- A crypto wallet that works on OP Mainnet, such as MetaMask or Rabby, or any wallet that connects through WalletConnect.
- A little ETH on OP Mainnet to pay for transactions. A run sends many trades, so keep a few dollars of ETH there.
- **sUSDS** on OP Mainnet. Every Deep market is priced and paid in sUSDS (Savings USDS), a dollar token that earns the Sky savings rate while you hold it. See [Add sUSDS](#3-add-susds).
- Your predictions as a CSV file. Each contest offers a template to start from.

## 1. Connect your wallet

Click **Connect wallet** at the top right and pick your wallet. You can connect and read everything on any network; a small dot in the wallet button shows that your wallet is on another one. Trading runs on OP Mainnet (Optimism), so what needs it, such as a deposit or a trade, shows **Switch to Optimism** first.

Until you are fully set up, the trade card on each contest page shows the next of the three set-up steps: connect your wallet, create a trade wallet, add sUSDS.

![The trade card with the first set-up step, connecting a wallet](/guide/setup-steps.png "=336")

## 2. Create a trade wallet

The second step is **Create a trade wallet**. A trade wallet is a small contract that you own. It lets Deep send hundreds of trades in one run without asking you to approve each one, and it only ever holds what you put in it, so your risk is limited to what you deposit.

Creating it is one transaction from your wallet. You only do this once; the same trade wallet serves every contest.

Once it exists, the wallet button in the header shows your account and opens a menu with the trade wallet's address, its sUSDS balance, **Deposit** and **Withdraw**.

<!-- TODO(screenshot): the wallet menu. Needs a connected wallet with a trade wallet; not taken headless. -->

## 3. Add sUSDS

Your trade wallet trades with sUSDS on OP Mainnet. Open the wallet menu and click **Deposit** to move sUSDS from your own wallet into the trade wallet.

If you don't hold sUSDS yet:

- **Swap USDC:** in the Deposit dialog, click **Convert USDC**. The **Buy sUSDS** tab swaps USDC for sUSDS on OP Mainnet, through a Uniswap pool.
- **Larger amounts:** bridge sUSDS in from Ethereum with Sky's native bridge. The Convert dialog links to it when your amount is too large for a direct swap. Bridging in usually takes a few minutes.

> The pool behind direct swaps is small. When a swap is too large for a fair price, the dialog says so, shows the largest amount that works right now and links to the bridge. If it says direct swaps are not available yet, use the bridge.

<!-- TODO(screenshot): the Deposit and Convert sUSDS dialogs. Need a connected wallet with a trade wallet; not taken headless. -->

## 4. Upload your predictions

You can upload your file from the "Trade with your AI agent" page or from **Trade with CSV** at the top of a contest.

### On the "Trade with your AI agent" page

On [that page](/run?with=csv), pick the contest at the top and choose **Upload a file**. It walks through four steps: **Upload CSV**, **Preview**, **Run** and **Redeem**. Step 1 shows the columns that contest expects and some example rows.

1. Click **Choose a CSV file** or drop the file on the box. The file is read in your browser; nothing is uploaded.
2. Not ready yet? **Use the example rows** to see how it works.

![Step 1: the drop box, the columns and the example rows](/guide/run-upload.png)

Step 2, **Your file against the market**, draws your numbers next to the market's: hollow bars are yours, solid bars the market's.

![Step 2: the example rows drawn as hollow bars under the market's prices](/guide/run-preview.png)

Below it, **Where you disagree most** lists the outcomes with the biggest gaps and whether the run would buy or sell each one.

![Where you disagree most: market price, your number, and buy or sell](/guide/run-gaps.png)

Click **Continue to the run**. Step 3 sums up what the run does and shows any set-up step you still need. **Run it in the contest** opens the contest's **Trade with CSV** window with your file loaded, ready to run. If the contest can't read the file, or you only tried the example rows, the window asks for a file instead.

### On a contest page

Click **Trade with CSV** at the top of the page. You don't need a wallet for this first step. The window shows the columns that contest expects and offers two files to start from: **CSV template** lists every outcome, and **Market prices** has every outcome at its price now. Drop your file on the window or click **Choose file**. You don't need to predict every outcome: leave a row out, or leave its number blank, and that outcome is skipped and never traded.

![The Trade with CSV window: the expected columns, the files to start from and the drop box](/guide/upload-dialog.png "=560")

The window then says how many predictions it read and what it skipped, and each row of the ranking gets a line with your target, your balance (where you hold some) and the difference from the market. Your file stays loaded when you close the window. **Change file** loads a new one, **Clear** removes it. The formats are in the [advanced guide](/guide/advanced#csv-formats).

## 5. Run the strategy

With your predictions loaded, click **Trade with CSV**, or **Continue** if the window is still open.

1. Enter how much sUSDS from your trade wallet the run may use. To rebalance only with outcome tokens you already hold, leave it empty.
2. If the window shows a minimum, use at least that much: the amount is split across many markets, and each needs enough to trade.
3. Keep **Leaderboard submit** on to save your predictions for the leaderboard's Score at the same time (you sign them once; they stay hidden until the markets end).
4. Click **Execute strategy**.

A run first asks you to **authorise the run**: you sign one permission that lets a temporary key in your browser drive your trade wallet for an hour, and approve a small ETH top-up for its gas. Then the run goes through its stages without more prompts: mint complete sets, sell what is priced above your numbers, refresh quotes, merge leftover sets back into sUSDS, buy what is priced below your numbers, finish up. Leftover gas goes back to your wallet afterwards.

You can hide the window during a run. The button at the top of the page then says that the trade is running, and brings the window back. Keep the page itself open until the run is done.

When it is done the window says **Strategy executed**, and the ranking shows your new balances. The outcome tokens stay in your trade wallet.

<!-- TODO(screenshot): the Trade with CSV window on its second step and a finished run. Need a connected, funded trade wallet; not taken headless. -->

### Changing your mind

Load a new file and run again. Leave the amount empty to trade only with what you already hold: Deep sells what is now too high and buys what is now too low. This costs much less than selling everything and starting over.

### Buying or selling one outcome

Where every outcome is a market of its own, paid for in sUSDS, such as Zcash Grants, the trade card trades one outcome at a time. Pick it in the list above the card or in the ranking, choose **Buy** or **Sell** and the side, and enter an amount. It shows what you get, the least you can get, and how far the trade moves the price. If the price falls below that least amount before the trade goes through, nothing is traded.

It trades from your trade wallet, so there is nothing to withdraw first, and your wallet signs once. A later run in the same contest can sell or add to what you bought here.

Contests whose outcomes are paid for with another market's token, such as Round 3, have no such form: there the card shows the picked outcome's prices and what you hold, and you trade with a CSV.

Where the outcome has a pool for limit orders, the card also offers **Limit**: name a price and a number of shares, and the order waits until the market reaches that price. While it waits, Seer's limit-order contract holds what you pay, not your trade wallet, so runs, Sell all, Redeem and Withdraw leave it out. Your orders are listed under **Your limit orders** in the trade card. Cancel one there while it waits, or withdraw it once it has filled.

### Submitting without trading

**Submit predictions** in the **Trade with CSV** window signs your loaded file and saves it for the leaderboard Score without trading anything.

## 6. Follow the results

Prices move as people trade. Each contest page charts every outcome's price over time, the highest eight in their own colours (point at a line or a name to pick it out) and ranks every outcome by its current price, and **Market prices** in the **Trade with CSV** window downloads them as a CSV. The contests page shows the funding tree, who gets the funding, and how well past markets did against their final results.

The [Leaderboard](/leaderboard) ranks every wallet that has traded on Deep, across all contests or one at a time, over a day, a week, a month or all time. You can sort it by:

- **P/L**: profit or loss in USD, realised and marked to market.
- **Volume**: how much the wallet has traded.
- **ROI**: profit against what the wallet put in.
- **Score**: how close the wallet's latest submitted predictions were, from 0 to 100. A score of 88 means off by 12 points on average. It is filled in once the markets resolve.

![The leaderboard's filters: period, ranking and contest](/guide/leaderboard.png)

To appear with a name instead of an address, click **Profile** in the header and set a display name, an X handle and a picture. Anyone can see them.

## 7. Sell, redeem and withdraw

### Before the result: Sell all positions

**Sell all positions** in the trade card turns every outcome token you hold in that contest back into sUSDS. It first merges complete sets, which gets you more back than selling them, then sells the rest. Selling everything at once can move prices against you, so you may get less than you paid. Rebalancing with a new file is usually the better way out.

### After the result: Redeem

When a contest settles, its trade card says **This market has settled**, and **Redeem to sUSDS** pays out every winning position at its final value, straight into your trade wallet. Settled positions worth nothing are simply left.

If you hold a payout you have not claimed, an **Unclaimed payouts** notice appears at the top of every page, with a link to the contest. For an ended contest, the "Trade with your AI agent" page shows only this redeem part: whether the result is in, what you hold, and the way to Redeem.

![An ended contest: only the redeem part is left](/guide/run-ended.png)

### Taking money out

1. Open the wallet menu and click **Withdraw** to move sUSDS from the trade wallet back to your own wallet.
2. To turn sUSDS into USDC, use **Sell sUSDS** in the Convert dialog (Wallet menu → **Deposit** → **Convert USDC**) for smaller amounts, or bridge it out to Ethereum for larger ones. Leaving OP Mainnet through the native bridge takes about 7 days.

You can also keep sUSDS as it is: it keeps earning the Sky savings rate.

## Common questions

### Do I need to code to use Deep?

No. Any tool that writes a CSV works: a script, a model, a spreadsheet. Start from the contest's template. An [AI agent](#use-your-ai-agent) can also take part for you, with your numbers.

### Does Deep hold my money?

No. Your funds sit in your own trade wallet, a contract only you control. The temporary run key can only act for one hour, and its leftover gas is sent back to you.

### Why does a run need so many transactions?

A contest has dozens of markets, and the run trades each of them. They are packed into as few transactions as fit, but a large contest still takes several.

### The run stopped part way. What now?

The dialog says why: for example, prices moved while the trade was being sent, quotes could not be fetched, or the batch was too large. What already ran stays done, and the rest of your amount stays in your trade wallet. Run the strategy again to finish.

### The run stopped because there is not enough ETH. What now?

The dialog says how much ETH to send, and to which address: your own connected wallet, on OP Mainnet. Send it there, then start the run again in the same window; there is no need to reload the page. ETH the run does not use goes back to that wallet.

### The run says "Sent, but not confirmed yet". What now?

Its last transaction can still go through. Wait a few minutes, then start the run again: Deep first looks up what became of it, so the same trades are never made twice. If it went through, the new run stops and says so; look at what you hold, then start again if you still want to. If it is still on its way, you sign one new permission, and the old transaction can do nothing from then on.

### Why do I get "not enough" for a small amount?

The amount you enter is shared across all the markets that trade, and each needs enough to trade. The dialog states the minimum for that contest.

### What is the deprecated trade wallet?

If you created a trade wallet with an earlier version of Deep, the wallet menu offers **Use deprecated wallet**. Switch to it to withdraw or redeem what it holds; deposits go to the current one. It can't trade: while you are on it, the trade card says so, and **Use current wallet** there takes you back.

### Where do I get help?

Ask in Seer's [Telegram](https://t.me/Seerpredictionmarket) or [Discord](https://discord.com/invite/rBEB4MYQwV). The [advanced guide](/guide/advanced) has the details on prices, settlement and the contracts.
