# When the script stops

Every stop starts with `STOPPED:` and the exit code is 1. After `run`, "What happened" lists each step:

- `DONE`: it happened, with a link.
- `NOT DONE`: it was never sent.
- `FAILED`: the chain refused it. Nothing in that step happened; only its network fee was paid.
- `UNKNOWN`: it was prepared and perhaps sent, but is not confirmed yet.

| What you see | What to do |
|---|---|
| The run was cut off, or a step is `UNKNOWN` | Run the same command again. It looks up what happened and does only the rest. If the plan is too old by then, make a new plan. If an earlier deposit still arrives after that, the new plan stops before it adds a second one; make one more plan, which uses the money that is there. |
| "minutes old" or "Prices moved" | Make a new plan and show the person the new figures. |
| "over the limit" | Part of the limit is in use. Make a new plan: it only uses what is left. More needs a new limit from the person. |
| "more than when the plan was made" | Money arrived in the trade wallet after the plan was made, such as a deposit of an earlier run. Nothing was added to it. Make a new plan: it uses what is there first. |
| "Part of the limit may be used already" | This wallet did something in the contest that the script has no record of (trades on the website, another computer, a lost record). Show the person the suggested figure and ask how much of the limit to count as used. Then plan with `--already-spent <their figure>`. |
| "is not in the trade wallet or in the contest any more" | Money that went to the trade wallet for this contest was used for something else, or the node can't confirm an earlier deposit. Ask the person, and plan with `--already-spent <their figure>`. |
| "can still go out later" | A node gave a wrong transaction number, and an earlier transaction waits for its turn. Selling, redeeming and withdrawing still work. For new trades use another node, or wait. |
| "does not know", "while it was going on" or "while this was running" | The same wallet was used somewhere else at the same time. Make a new plan; it says what to do. |
| "worse price than your number" | A pool is nearly empty or its price was pushed. That market is left alone. Try again later. |
| "Another run for this wallet is going on" | Wait for it. |
| "did not give a usable answer" | The node is busy or down. Try again in a minute, or with the person's own RPC address in an environment variable: `--rpc-env <NAME>`. |
| "Wrong chain" | That RPC address is not for Optimism. |
| "holds ..., and this plan needs ..." | The person sends sUSDS or ETH on Optimism to the address shown, or takes a lower limit. |
| A note says network fees are unusually high | Tell the person and ask, even if they said not to ask about the trades. Waiting an hour often helps. |
| "Network fees are too high" | Wait, or ask the person about a higher `--max-fee` (in ETH) for a new plan. |
| "takes no new trades" | The contest is closed. Selling still works until the markets resolve, then redeem. |
| Your own app blocks the `run` command | That is a safety check on you, not on the script. Never look for a way around it. Check with `positions` that nothing was sent. Tell the person what was blocked and the reason your app gave, and show them the plan. If they still want it, they can run the exact command themselves in their own terminal. |
| "record of earlier runs cannot be read", or "could not be saved" | Do not delete it. Show the person the path; it holds what was spent. New trades wait until that is solved. Selling, redeeming and withdrawing work without it. |

The record is in `.deep-contests` in the person's home folder (or `DEEP_STATE_DIR`). It holds amounts and transaction hashes, never a key. Keep it: without it the script has to read the chain's history, and ask the person when that shows trades. It is kept on one computer, so a second computer asks too.

A limit needs a node that tells the truth. If a node gives a wrong transaction number or says nothing, the limit holds. Against one that invents results for finished transactions no script can hold it, though the money could still only move between the person's own two wallets. Use the standard node or one the person trusts.
