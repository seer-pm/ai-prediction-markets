# Reading a plan

For each market the plan shows the person's number and the trades, in order:

- "turn 1 sUSDS into 1 Yes + No + Invalid": a full set always costs 1. The side they think is too expensive is then sold.
- "buy" and "sell": the amount, what it costs or gives, and the price before and after.

Then the totals:

- **Goes in**: sUSDS that stays in the contest, and the most that can be in use on the way. The second figure is what the limit is held against.
- **Trading cost**: pool fees and the price the trades themselves move. It is part of "Goes in".
- **Network fees**: paid in ETH, outside the limit, with their own cap.

The money is split evenly over the markets where the person's number differs from the market by at least half a point, as on deep.seer.pm. If the limit is small, some markets get too little to trade; the plan says how many.

## Options

- `--slippage 0.5`: the most a price may get worse before a trade is refused, in percent (at most 5).
- `--max-fee 0.001`: the most ETH the run may pay in network fees.
- `--out plan.json`: where to write the plan. Nothing is ever overwritten.

## The plan file

JSON. `steps[].tx` holds each unsigned transaction: `{chainId, from, to, value, data}`. They can be read or simulated with any tool. `run` builds them again from the rest of the file and refuses if one differs.

Approvals inside are always for the exact amount of the next call, never unlimited. Every step that trades is all or nothing: if one price in it is worse than allowed, the whole step does not happen.

## Checking the script itself

`deep version` prints the version and the SHA-256 of the file. The file is built from `agent/` in github.com/seer-pm/ai-prediction-markets, is not minified, and comes out the same on every computer: `npm ci`, then `npm run build:skill`.

Its only connections are to the RPC address, and to deep.seer.pm for `submit-score`.
