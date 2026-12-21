# Reading a plan

For each market the plan shows the person's number and the trades, in order. The line with `=` sums them up.

- "turn 1 sUSDS into 1 Yes + No + Invalid": a full set always costs 1. The side they think is too expensive is then sold.
- "buy" and "sell": the amount, what it costs or gives, and the price before and after.
- A number above the market's price gives Yes tokens, one below it gives No tokens. So 60% where the market says 75% is a bet that the answer is No.
- Yes and No are priced apart and need not add up to 1. If both cost less than the person's number makes them worth, the plan buys both. If both cost more, it sells both.
- No trade as a whole sells for less, or buys for more, than the person's number makes it worth (give or take 0.02% for the pool's fee and rounding), whatever `--slippage` says. If a pool can't offer that, the market is under "Left out". Each swap also carries a price limit: if the pool moves at the last moment, the swap stops where the price is 0.02 past the person's number, and what it did not use stays in the trade wallet. If that makes the whole trade worse than the number, it does not happen.
- A market without a number in the file is never touched, also if the person holds tokens there.

Then the totals:

- **Goes in**: sUSDS that stays in the contest, and the most that can be in use on the way, because a full set is paid before its unwanted side is sold. The second figure is what the limit is held against. What leaves the person's own wallet for the contest, less what came back, is held against the same limit. How far that can be relied on depends on the node: see "What the limit covers" in troubleshooting.md.
- **Trading cost**: pool fees and the price the trades themselves move, measured from the price just before each trade. It is part of "Goes in" or "Comes back".
- **Network fees**: paid in ETH, outside the limit, with their own cap: three times what is expected, unless `--max-fee` says otherwise. The cap is fixed when the plan is made.

A sale makes room under the limit again, up to what went in. A profit does not add to it.

The limit is split into equal shares over the markets where the person's number differs from the market by at least half a point, as on deep.seer.pm. A share is the most a market can take. Usually less goes in: selling the unwanted side gives money back, and buying stops once the price reaches the person's number. If the limit is small, some shares are too small to trade; the plan says how many.

## Options

- `--slippage 0.5`: the most a price may get worse before a trade is refused, in percent (at most 5).
- `--max-fee <ETH>`: the most ETH the run may pay in network fees.
- `--out plan.json`: where to write the plan. Nothing is ever overwritten.

## The plan file

JSON. Once it was run or is too old it can be deleted. `steps[].tx` holds each unsigned transaction: `{chainId, from, to, value, data}`. They can be read or simulated with any tool. `run` builds them again from the rest of the file and refuses if one differs.

Approvals inside are always for the exact amount of the next call, never unlimited, and after every swap the approval is set back to 0. Every step that trades is all or nothing: if one price in it is worse than allowed, the whole step does not happen.

## Checking the script itself

`deep version` prints the version and the SHA-256 of the file. The file is built from `agent/` in github.com/seer-pm/ai-prediction-markets, is not minified, and comes out the same on every computer: `npm ci`, then `npm run build:skill`.

Its only connections are to the RPC address, and to deep.seer.pm for `submit-score`. It follows no redirects, and no request of a node to look something up elsewhere.
