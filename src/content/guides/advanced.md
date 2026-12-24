# Advanced guide

How Deep's markets price and settle, what the jury decides, the file each contest takes, what a run does step by step, and the contracts behind it. New to Deep? Start with the [beginner guide](/guide/beginner).

- [Outcome tokens and prices](#outcome-tokens-and-prices)
- [The kinds of market](#the-kinds-of-market)
- [How a contest settles](#how-a-contest-settles)
- [The jury](#the-jury)
- [CSV formats](#csv-formats)
- [What a run does](#what-a-run-does)
- [Worked example](#worked-example)
- [Sell all, rebalance and redeem](#sell-all-rebalance-and-redeem)
- [The trade wallet and the run key](#the-trade-wallet-and-the-run-key)
- [The agent skill](#the-agent-skill)
- [Contracts and links](#contracts-and-links)

## Outcome tokens and prices

Every Deep contest is a set of [Seer](https://app.seer.pm) markets on OP Mainnet, built on Gnosis's Conditional Tokens. Each outcome of a market is a token.

- **Mint:** 1 sUSDS splits into a *complete set*: one token of every outcome, Invalid included.
- **Merge:** a complete set turns back into 1 sUSDS at any time.
- **Redeem:** after settlement, each token pays its share of the result.

Each outcome token trades against sUSDS (or against its parent token, in nested markets) in a Uniswap v3 pool. The pool price is the market's estimate of what the token will pay. Because a complete set is always worth exactly 1 sUSDS, the prices of all outcomes in a market add up to about 1; when they don't, minting and selling (or buying and merging) earns the difference, which pulls them back.

Each trade pays the pool fee, which is 0.01%. It also moves the price, and a run costs network fees, so a very small gap between your number and the market is often not worth trading.

## The kinds of market

| Kind | Contests | What one token pays |
|---|---|---|
| Weight market | Round 1, Round 2 · L1, Octant | Its share of the final weights. All the shares add up to 1. |
| Originality (conditional, UP/DOWN) | Round 2 · Originality, Round 3 · Originality | UP pays the repository's originality score as a share of 1; DOWN pays the rest. Only if the repository is evaluated (see below). |
| Dependency weights (conditional) | Round 2 · L2 | A dependency's share within its repository, if that repository's dependencies are evaluated. |
| Yes/No | Zcash · Grants, Zcash · Grants Round 2 | Yes pays 1 if the proposal is approved, No pays 1 if not. |
| Ballot questions | Zcash · NU7 | Each answer pays according to how coinholders answered its question. |

### Weight markets

Round 2 · L1 asks for each repository's weight in the Ethereum ecosystem; the repositories outside the top list are bundled in an **Other repositories** outcome, which is itself a second market over those repositories. Octant asks for each project's share of the funding in Octant's epoch 12. A token priced at 0.046 is the market saying "4.6% of the total".

### Originality markets

Originality is measured on a set of repositories, but only some of them are evaluated by the jury. So each round has two layers:

1. A **parent** market asks which repositories will be evaluated. A repository's token pays an equal share if it is evaluated and nothing if it is not.
2. Under each repository, a **scalar** market asks for its average originality score, from 0 to 100. It is collateralised in that repository's token, not in sUSDS. Its **UP** token pays the score as a share (a score of 87 pays 0.87 of a repository token), and **DOWN** pays the rest (0.13).

That is why Deep shows UP and DOWN as separate prices that sum to about 1, and why a CSV row asks for one number per repository: the share of original work. Round 3 adds a middle level, three bundles of about 33 repositories each, only because OP Mainnet caps the gas a single transaction can use; Deep lists the 98 repositories flat and walks both levels for you when it mints or merges.

### Dependency markets

Round 2 · L2 nests the same way: a parent asks which repositories will have their dependencies evaluated, and under each one a weight market asks for each dependency's share of that repository.

### Yes/No and ballot markets

The Zcash grants contests have one independent Yes/No market per proposal on the Coinholder-Directed Retroactive Grants ballot. Yes and No together cost about 1. Where they cost more than 1.02, a run mints sets and sells both sides, in the markets you gave a number for: the two together then sell for more than a set costs.

## How a contest settles

Each Seer market is a question on [Reality.eth](https://reality.eth.limo). When the result is public, someone posts the answer there with a bond. Anyone who thinks it is wrong can answer again with a higher bond, and either side can ask [Kleros](https://kleros.io) to arbitrate; the arbitrator's ruling is final. Once the answer is final, the market is resolved and its tokens can be redeemed.

Where the answers come from:

| Contests | Source of the answer |
|---|---|
| Round 1, Round 2 · L1, L2 and Originality, Round 3 · Originality | The Deep Funding jury's results for that round |
| Zcash · Grants, Zcash · Grants Round 2 | The coinholder poll on that quarter's grants ballot (Q3 and Q4 2026) |
| Zcash · NU7 | The coinholder answers to the NU7 ballot questions |
| Octant | Octant's published funding breakdown for epoch 12 |

If a question cannot be answered as asked, it resolves as **Invalid**, and the Invalid token pays instead.

For an ended contest, the ["Trade with your AI agent" page](/run) says how far its result is in: not yet, part of it (the settled markets already redeem), or all of it.

## The jury

The Deep Funding contests (Rounds 1 to 3) are settled by a panel of expert jurors. Jurors compare repositories against each other, and their answers are turned into weights. For Round 2 · L1, for example, the market asks for "the juror weight (computed through Huber loss minimization in the log domain with δ = 1.345σ)" of each repository. For originality, jurors score how much of each evaluated repository is its own work, and the market settles on the average score.

On the [contests page](/), **Who gets the funding** shows Round 2 · L1's jury weight next to its last market price for every repository, and **How well the market did** compares an ended contest's last prices with its final result, project by project.

## CSV formats

Every file is plain CSV with a header row, one row per outcome. Rows that match no outcome are ignored, and the page tells you how many matched. A file must be under 1 MB; a prediction file is a few kilobytes. **CSV template** in a contest's **Trade with CSV** window gives a file with every outcome already listed.

| Contest | Columns | Value |
|---|---|---|
| Round 3 · Originality, Round 2 · Originality | `repo,originality` | The share of original work, 0 to 1: 0.6 means 60% original, 40% carried by dependencies. |
| Zcash · Grants, Zcash · Grants Round 2 | `project,probability` | How likely the proposal is to be approved, 0 to 1. `project` is the proposal's title as listed in the contest. |
| Zcash · NU7 | `question,outcome,prediction` | The probability of that answer, 0 to 1, by question number and outcome number. |
| Octant | `project,percent` | The project's share of the round, 0 to 100. |
| Round 2 · L2 | `dependency,repo,weight` | The dependency's weight within the repository that depends on it. |
| Round 2 · L1 | `repo,parent,weight` | The repository's weight; `parent` is its ecosystem (`ethereum`). |

Repositories are written as their GitHub URL. Examples:

```csv
repo,originality
https://github.com/status-im/nimbus-eth2,0.9900
https://github.com/flashbots/mev-boost,0.6501
```

```csv
project,probability
Zebra 6.2.0 High Severity Remote DoS (CVE-2026-104423),0.82
```

```csv
dependency,repo,weight
https://github.com/rust-lang/cc-rs,https://github.com/supranational/blst,0.01363775945
```

Round 1 is settled and takes no file.

## What a run does

A run turns the gap between your file and the market into trades. The stages, as the run's progress list names them:

1. **Authorise the run.** One signature for the run key and a small ETH top-up for its gas (see [below](#the-trade-wallet-and-the-run-key)).
2. **Mint complete sets** with the sUSDS amount you entered. In nested markets this goes through every level: sUSDS to parent tokens, parent tokens to each child market's tokens.
3. **Sell overvalued outcomes:** every outcome priced above your number is sold down to your number, or until your balance runs out. A sell never goes below the fair value your prediction implies.
4. **Get quotes** again, since the sells moved the pools.
5. **Merge complete sets** that are left back into sUSDS (or into the parent token).
6. **Buy undervalued outcomes:** the proceeds are split across the outcomes priced below your number, in proportion to the gap, and each is bought up to your number.
7. **Finish up:** leftover gas goes back to your wallet.

Some contests differ in the detail:

- **Originality:** each repository is a pair. Deep either buys the undervalued side outright, or mints the UP/DOWN pair, sells the overvalued side and buys the undervalued one.
- **Zcash grants:** the amount is split equally across the proposals that are still at least half a point off. Where Yes and No together cost more than 1.02, Deep mints and sells both sides. Otherwise it moves both pools toward your number; when a market's share is not enough for the full move, both sides move the same fraction of the way.
- **Zcash NU7:** the amount is split evenly across the questions you predicted, and each answer is traded toward your number.

If a price moved while the run was being prepared, so that a trade would carry it more than 0.02 past your number, Deep leaves that market out and names it when the run ends.

Trades are packed into as few transactions as fit. If a quote changes before a batch lands, the batch stops instead of trading at a worse price; whatever ran stays done, and running again picks up the rest.

What can stop a run:

- **The batch was too large to fit in one transaction.**
- **Prices moved while the trade was being submitted.**
- **Quotes could not be fetched.** The prices could not be read. Close the window and open it again.
- **A transaction was sent, but not confirmed yet.** Start again after a few minutes: the run looks that transaction up before it sends anything, so the same trades are never made twice.

## Worked example

A weight market with three outcomes, A, B and C, and 100 sUSDS to run with. Fees are left out and the fills are rounded, to keep the numbers readable.

| Outcome | Market price | Your number | Action |
|---|---|---|---|
| A | 0.50 | 0.40 | sell |
| B | 0.30 | 0.40 | buy |
| C | 0.20 | 0.20 | nothing |

1. **Mint** 100 complete sets: 100 A, 100 B, 100 C.
2. **Sell** A until its price reaches 0.40. Say that takes 60 A, at an average of 0.45: 27 sUSDS.
3. **Merge** the complete sets left: 40 A, 40 B and 40 C make 40 sUSDS. You now hold 60 B, 60 C and 67 sUSDS.
4. **Buy** B until its price reaches 0.40. Say 67 sUSDS buys 190 B at an average of 0.35.

You end with 250 B and 60 C. If the result matches your numbers, they pay 250 × 0.40 + 60 × 0.20 = 112 sUSDS for the 100 you put in. If B ends below what you paid, you lose on it. Deep never buys anything you think is overpriced, and you keep none of A because you think it is worth less than the market does.

## Sell all, rebalance and redeem

**Rebalance.** To change your view, upload a new file and run with the amount left empty. Deep trades only the outcome tokens you hold: it sells what is now above your number and buys what is now below. This is cheaper than selling everything: fewer trades, less slippage, less gas.

**Sell all positions.** Gets quotes for every position first, then asks for the signature, merges every complete set it can (a set merges for a full 1 sUSDS, more than its tokens would fetch one by one) and sells the rest. In nested markets the merge walks back up every level. Thin pools may not take everything; whatever could not be sold stays in your trade wallet, and running Sell all again finishes it.

**Redeem.** Once a market has resolved, **Redeem to sUSDS** pays each winning token its final value. In nested markets Deep redeems the child markets into their parent tokens and then the parent into sUSDS, in one run. Tokens that settled at zero pay nothing.

## The trade wallet and the run key

The **trade wallet** is a small contract deployed for your address at a fixed, predictable address (CREATE2). Only you, its owner, can move funds in and out. It holds your sUSDS and outcome tokens, so the trades a run makes never touch your main wallet.

A run is driven by a **run key**, a temporary key kept in your browser:

- Before each run you sign one permission that lets this key make your trade wallet execute calls for **one hour**. Each new permission goes to a fresh key.
- You approve a small ETH top-up so the key can pay gas.
- When the run ends, or the next time you open Deep, leftover gas on old keys is sent back to the wallet that funded them.
- Only one run at a time: a second run in another tab is refused rather than queued, since its quotes would be out of date.

If you created a trade wallet with an older version of Deep, it shows as **Deprecated** in the wallet menu. You can still withdraw and redeem from it with **Use deprecated wallet**; new deposits go to the current one. It can't trade: the trade card has **Use current wallet** to switch back.

## The agent skill

`deep-contests` is a skill that lets a person's own AI agent take part in a contest without this site. The [beginner guide](/guide/beginner#use-your-ai-agent) shows how to start: the message on the "Trade with your AI agent" page asks the agent to do all of this by itself. Everything goes through one script, which needs only Node 20 or newer and runs on your computer.

To set it up by hand, run this in a terminal, in the folder where your agent works:

```
npx skills add seer-pm/ai-prediction-markets --skill deep-contests
```

It asks which agent you use. With `--yes` it asks nothing and installs for the agents it knows.

- **Contests:** Zcash · Grants Round 2 and Round 3 · Originality. It refuses the others by name.
- **Your numbers:** the same file this site takes, `project,probability` or, for Round 3, `repo,originality`. A market without a number is never touched.
- **Your limit:** the most sUSDS the contest may take, over all runs together. A sale makes room again, up to what went in; a profit does not add to it. Network fees come on top, with their own cap.
- **The plan:** it shows every trade, the trading cost in sUSDS, what buying and selling again right away would cost, and what the trades can win on your numbers. If selling again would cost more than you can win, it says so. It sends nothing. It is good for 15 minutes. If prices moved too far, the run stops and you need a new plan.
- **Round 3:** its markets are nested, so sUSDS is turned into tokens of every repository and back in several steps. A sale brings back as many whole sets as it can; what is left stays until the results are in. A run that stopped half-way is finished, or undone, by the next one.
- **Sending money back:** a wallet that the script makes gets a return address, which is an address of yours. `send-back` sends the unused sUSDS there, then the ETH that is left, and nowhere else. The ETH stays while something in a contest can still pay 1 sUSDS or more, because getting that out costs a fee; you can also have it home at once, and the plan then names what you leave behind. Once the wallet has been used, another return address is for you alone to set, in a terminal window of your own. This guards against mistakes, and against an agent that was talked into another address. It is not a lock: the script refuses that step inside the known agent apps, but it can't be certain who is typing, and it can't hold back a program that reads the key itself. So read the address in every plan before you say yes.
- **Your key:** it stays in an environment variable or a file on your computer, and you give your agent only the name. For a new wallet, the script writes the key to a file and shows only the address: keep a copy of that file, because the money is lost without it. The script reads it to sign; the skill tells your agent never to open, print or ask for it.
- **Its connections:** a node on OP Mainnet, and deep.seer.pm only when you hand in your numbers for the Score.

The limit is only as good as the node the script reads the chain from, so keep to the standard one or one you trust. The one sure bound is what the wallet holds.

The installer, `npx skills`, is an open tool made by others ([its source](https://github.com/vercel-labs/skills)). It reports which skill was installed unless `DISABLE_TELEMETRY=1` is set. The skill itself is [on GitHub](https://github.com/seer-pm/ai-prediction-markets/tree/main/skills/deep-contests).

## Contracts and links

All on OP Mainnet (chain id 10).

| Contract | Address |
|---|---|
| sUSDS (collateral) | [0xb5b2dc7fd34c249f4be7fb1fcea07950784229e0](https://optimistic.etherscan.io/address/0xb5b2dc7fd34c249f4be7fb1fcea07950784229e0) |
| Conditional Tokens | [0x8bdC504dC3A05310059c1c67E0A2667309D27B93](https://optimistic.etherscan.io/address/0x8bdC504dC3A05310059c1c67E0A2667309D27B93) |
| Seer router (split, merge, redeem) | [0x179d8F8c811B8C759c33809dbc6c5ceDc62D05DD](https://optimistic.etherscan.io/address/0x179d8F8c811B8C759c33809dbc6c5ceDc62D05DD) |
| Uniswap v3 swap router | [0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45](https://optimistic.etherscan.io/address/0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45) |
| Trade wallet deployer | [0x6F6537809831605f6920eF623B9dd8a6036bbc60](https://optimistic.etherscan.io/address/0x6F6537809831605f6920eF623B9dd8a6036bbc60) |

The main markets on Seer:

| Contest | Market |
|---|---|
| Round 3 · Originality | [Which repositories will be evaluated (parent)](https://app.seer.pm/markets/10/0x37ab5cbeee3a32289430e5d38b914ec7f580fd87) |
| Round 2 · Originality | [Which repositories will be evaluated (parent)](https://app.seer.pm/markets/10/0xdb3aae8d1c964767eeaa17805be25cded7a17210) |
| Round 2 · L1 | [Juror weight of each repository](https://app.seer.pm/markets/10/0x3220a208aaf4d2ceecde5a2e21ec0c9145f40ba6) |
| Round 2 · L2 | [Which repositories will have their dependencies evaluated (parent)](https://app.seer.pm/markets/10/0x2d05454c1b4387b5d8be84bee20d58390a01ca64) |
| Octant | [Funding share in epoch 12](https://app.seer.pm/markets/10/0xe85ada7cd6d33cb41ac596fb4749e3f94d836ece) |

Most contests have many markets: one per repository, proposal or question. On a contest page, the arrow at the end of each ranking row opens that row's own market on Seer, and so does the link at the bottom of the trade card for the row you picked.

More:

- [sUSDS bridge between Ethereum and OP Mainnet](https://superbridge.app/?fromChainId=1&toChainId=10&fromTokenAddress=0xa3931d71877C0E7a3148CB7Eb4463524FEc27fbD&toTokenAddress=0xb5b2dc7fd34c249f4be7fb1fcea07950784229e0) (Sky's native bridge; about 7 days on the way out)
- [Zcash Q4 2026 grants review thread](https://forum.zcashcommunity.com/t/q4-2026-coinholder-directed-retroactive-grant-program-cdrgp-review-period/59298)
- [Seer](https://app.seer.pm), and Seer on [GitHub](https://github.com/seer-pm)
