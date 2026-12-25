# Reading a plan

For each market the plan shows the person's number and the trades, in order. The line with `=` sums them up.

- "turn 1 sUSDS into 1 Yes + No + Invalid": a full set always costs 1. The side they think is too expensive is then sold.
- "buy" and "sell": the amount, what it costs or gives, and the price before and after. That is the price the pool stands at. It can be just above 1 although a token pays 1 at the most: a purchase may push a pool to 0.02 past the person's number. What a trade pays on average is never past the number, apart from the pool's small fee.
- A number above the market's price gives Yes tokens, one below it gives No tokens. So 60% where the market says 75% is a bet that the answer is No.
- Yes and No are priced apart and need not add up to 1. If both cost less than the person's number makes them worth, the plan buys both. If both cost more, it sells both.
- No trade as a whole sells for less, or buys for more, than the person's number makes it worth (give or take 0.02% for the pool's fee and rounding), whatever `--slippage` says. If a pool can't offer that, the market is under "Left out". Each swap also carries a price limit: if the pool moves at the last moment, the swap stops where the price is 0.02 past the person's number, and what it did not use stays in the trade wallet. If that makes the whole trade worse than the number, it does not happen.
- A market without a number in the file is never touched, also if the person holds tokens there.

Then the totals:

- **Goes in**: sUSDS that stays in the contest, and the most that can be in use on the way, because a full set is paid before its unwanted side is sold. The second figure is what the limit is held against. What the contest takes out of the wallet whose key signs, less what came back, is held against the same limit. How far that can be relied on depends on the node: see "What the limit covers" in troubleshooting.md.
- **Trading cost**: pool fees and the price the trades themselves move, measured from the price just before each trade. It is part of "Goes in" or "Comes back". In Round 3 it is worked out as if all 98 repositories were judged.
- **Selling again**: what is lost if the person makes these trades and sells again right away, at today's prices and without the network fees. It covers this plan only, not what they hold already. It can be less than the trading cost, because a sale moves the prices back, and it can be more, because Invalid tokens and, in Round 3, tokens that don't make a whole set can't be sold. Those tokens stay, and may still pay after the results. If a price for it can't be read, or the plan isn't complete after 45 seconds, it says NOT KNOWN in its place, and then it can't have a line "Take care" either. The trades in it are still good. Make a new plan a minute later for the figure, or tell the person before they agree that this cost is not known.
- **On your numbers**: what these trades win or lose against not making them. Zcash: the average if the person's numbers are the right chances, and the best and worst case. Round 3: if every number is exactly right, and if every score ends at its wrong end, both against only spreading the same money over all repositories.
- **Take care**: only there if selling again would cost more than these trades can win on the person's own numbers. The plan is still valid; the person should hear it before they say yes, and be asked again if they gave their yes beforehand.
- **Network fees**: paid in ETH, outside the limit, with their own cap: three times what is expected and never under 0.0001 ETH, unless `--max-fee` says otherwise. The cap is fixed when the plan is made.

A sale makes room under the limit again, up to what went in. A profit does not add to it.

Zcash: the limit is split into equal shares over the markets where the person's number differs from the market by at least half a point, as on deep.seer.pm. A share is the most a market can take. Usually less goes in: selling the unwanted side gives money back, and buying stops once the price reaches the person's number. If the limit is small, some shares are too small to trade; the plan says how many.

## Round 3

Round 3 has 98 repositories in three bundles (A, B and C). sUSDS turns into one token of every bundle, a bundle's token into one token of each of its repositories, and a repository's token into its Up and Down. So:

- "Goes in" is put in once, and gives every repository in an opened bundle that same amount of its own token to trade with. A bundle in which the person has no number is not opened.
- The amounts of each repository are in its own token, not in dollars. If N repositories are judged in the end, one such token pays 1/N sUSDS, shared between Up and Down by the score. A repository that is not judged pays nothing.
- Only sUSDS counts towards the limit: what is turned in at the top, less what comes back there. Tokens in between are not counted a second time.
- "Up" is worth the person's number of the repository's token, "Down" the rest. The rules above hold for both, with Up in the place of Yes and Down in that of No.

A sale runs the same way backwards. A bundle only turns back whole, with one token of every repository in it, so the repository with the fewest tokens decides:

- **Comes back now**: sUSDS, about and at least. At sending time the script turns back what is really in the trade wallet, and reports any difference. If that is less than "at least", the step stops, and a new plan takes the rest.
- **Stays**: what can't be turned back yet, why, and the most it can pay. After a whole sale these are crumbs, because the trades never come out equal. An Invalid token pays only if its question can't be answered, and in its repository's own token: nothing if that repository is not judged.

`sell --project` sells one repository's Up and Down for its own token. That gives no sUSDS until a whole sale takes it along.

`redeem` follows the results: a repository's Up and Down pay its own token, those pay the bundle's, and the bundles pay sUSDS. Redeem again as more results come in.

LFDT-web3j/web3j and hyperledger-web3j/web3j are one repository on GitHub, listed under two names with a market each. The script keeps them apart and never copies a number from one to the other; `check` says so.

## Sending the money back

`send-back` has up to three steps: the sUSDS of the trade wallet goes to the wallet, all sUSDS goes to the return address, and then the ETH that is left.

- **Return address**: where it goes, in full, and since when that has been the address. If it was changed, the plan says what it was before: tell the person. It is written down with a signature of the wallet's key, and a plan with another address is refused.
- **Stays**: what is still in a contest. The plan names the most it can still pay, which is the very best case and usually far more than a sale gives today; after a whole sale in Round 3 most of that has to wait for the results. The ETH stays too, because getting the rest out costs a network fee, unless everything left in a contest together can pay less than 1 sUSDS at the very most.
- **`--take-eth`**: the ETH goes home although something stays. Only if the person chose it. The plan names what they leave behind; collecting that later needs a little ETH in the wallet again. The run stops before the ETH if 1 sUSDS or more on top of that is there by then.
- If only such crumbs or Invalid tokens are left, the ETH goes as well. Invalid tokens pay only if their question is voided; getting that money would need a little ETH again.
- A smart wallet that takes no ETH gets the sUSDS only; the plan says so.
- A crumb of ETH always stays, because the exact fee is only known afterwards.

Another return address, once the wallet was used, is set by the person in a terminal window of their own. The script refuses it inside Claude Code, Codex, Cursor and Gemini CLI, which mark what they start; it does not know other apps, and it can't be certain who is typing. This guards against mistakes and against an agent that was talked into another address. It can't hold back a program that reads the key itself.

## Options

- `--slippage 0.5`: the most that a trade may give less than the plan says, in percent (0.5 if left out, at most 5). In a sale this is the only price protection, because there is no number: "at least" is worked out with it.
- `--max-fee <ETH>`: the most ETH the run may pay in network fees.
- `--out plan.json`: where to write the plan. Nothing is ever overwritten.

## The plan file

JSON. Once it was run or is too old it can be deleted. `steps[].tx` holds each unsigned transaction: `{chainId, from, to, value, data}`. They can be read or simulated with any tool. `run` builds them again from the rest of the file and refuses if one differs.

Approvals inside are always for the exact amount of the next call, never unlimited, and after every swap the approval is set back to 0. Every step that trades is all or nothing: if one trade in it would give less than the plan allows, the whole step does not happen and only its network fee is paid. The one exception is the price limit above: a swap that reaches it stops there, and the rest stays in the trade wallet.

## Checking the script itself

`deep version` prints the version and the SHA-256 of the file. The file is built from `agent/` in github.com/seer-pm/ai-prediction-markets, is not minified, and comes out the same on every computer: `npm ci`, then `npm run build:skill`.

Its only connections are to the RPC address and to deep.seer.pm: for `submit-score`, and when it makes a trade plan, to read one small public file (`agent-version.txt`) that says which version is the newest. Nothing about the person or the plan is in that second request, only a version number is taken from the answer, and a plan never waits for it. The script never updates itself. It follows no redirects, and no request of a node to look something up elsewhere.
