# When the script stops

Every stop starts with `STOPPED:` and the exit code is 1. `NOTHING TO DO:` is no error: there was nothing to sell, redeem, withdraw or trade, so there is no plan (exit code 1 too). After `run`, "What happened" lists each step:

- `DONE`: it happened, with a link.
- `NOT DONE`: it was never sent.
- `FAILED`: the chain refused it. Nothing in that step happened; only its network fee was paid.
- `UNKNOWN`: it was prepared and perhaps sent, but is not confirmed yet.

| What you see | What to do |
|---|---|
| The run was cut off, or a step is `UNKNOWN` | Run the same command again. It looks up what happened and does only the rest. If the plan is too old by then, make a new plan. If an earlier deposit still arrives after that, the new plan stops before it adds a second one; make one more plan, which uses the money that is there. |
| "minutes old" or "Prices moved" | Make a new plan and show the person the new figures. For someone who holds tokens of the contest already, "Prices moved" can come up although nobody traded. Nothing was sent then; a new plan usually solves it. |
| "a title this script does not write" | The plan file was made by another version of the script. Nothing was sent. Make a new plan with the same command. |
| "could not be made to fit the limit" | The sums for exactly this limit and these numbers do not come out. Nothing was planned. Try a slightly lower limit. A higher one only if the person agrees to it. |
| "no pool takes what you hold" | You hold more of that token than its pool has money for, or nobody buys it at the moment. The rest is sold. Try that one again later, or keep it until the results. |
| "needs more gas than" (the network) allows | The step is too big for one transaction. It was not sent. Make a new plan. If it says the same, sell one market at a time with `--project`; in Round 3, sell without it at the end to get the sUSDS. |
| "over the limit" | Part of the limit is in use. Make a new plan: it only uses what is left. More needs a new limit from the person. |
| "more than when the plan was made" | Money arrived in the trade wallet after the plan was made, such as a deposit of an earlier run. Nothing was added to it. Make a new plan: it uses what is there first. |
| "An earlier trade of this script was cut off" | It probably never went out, but the script can't prove it and counts it until the person decides. Show them the suggested figure, ask, and plan with `--already-spent <their figure>`. It asks once. If it also says to compare a nonce, let the person do that on the explorer before they answer: they open the newest transaction that the wallet whose key signs sent itself (not one it received, and not the trade wallet's) and look at its nonce. Lower than the script says, or no such transaction: don't answer, use another node. |
| "Part of the limit may be used already" | This wallet did something in the contest that the script has no record of (trades on the website, another computer, a lost record). Show the person the suggested figure and ask how much of the limit to count as used. Then plan with `--already-spent <their figure>`. |
| "is not in the trade wallet or in the contest any more" | Money that went to the trade wallet for this contest was used for something else, or the node can't confirm an earlier deposit. Ask the person, and plan with `--already-spent <their figure>`. |
| "can still go out later" | A node gave a wrong transaction number, and an earlier transaction waits for its turn. Selling, redeeming and withdrawing still work: they go out again with the right number. If the old copy goes through later too, it fails or does the same again, such as a second withdrawal of the same amount from the trade wallet to the wallet that controls it. New trades wait until the wallet has sent as many more transactions as the message says. Waiting alone does nothing, but any ordinary transaction of that wallet counts, such as a sale or a withdrawal. If the number is very far away, withdraw and go on with a new wallet. The script counts per wallet, so subtract what the contest already took from the limit there. |
| "different transaction numbers" | The node changed its answer in the middle, so nothing new was sent. Try again in a minute, or use another node. |
| "does not know", "while it was going on" or "while this was running" | The same wallet was used somewhere else at the same time. Make a new plan; it says what to do. |
| "worse price than your number" | A pool is nearly empty or its price was pushed. That market is left alone. Try again later. |
| "The node is a little behind" | Nothing is wrong. Wait a minute and run the same command again. |
| "the plan counted on at least" (Round 3) | Tokens left the trade wallet after the plan was made, for example by a trade on the website. Make a new plan. |
| "This wallet has no return address", or "only the person can set" one | If the wallet is in the person's own wallet app, they need none: `withdraw`, and they send it on from the app. Otherwise they set it themselves, in a normal terminal window outside your app; the script prints the steps and the line to copy. Never answer its question for them. Never guess the address, not even from who sent the money. |
| "can't be checked now whether this wallet was used" | The public node did not answer, or with an old block, or without the time. Try again in a minute. If it stays like this, the person sets the address in their own terminal window. |
| "does not take ETH" (`send-back`) | The return address is a smart wallet that refuses ETH. The sUSDS goes there; the ETH stays until the person sets an address that takes it. |
| "There is a contract at" an address | It may be a token, an app, or a smart wallet such as a Safe. Ask the person. Only if they are sure that it is their own wallet on Optimism: `--contract-ok`. |
| "came in meanwhile", "something to sell or redeem", or "more to sell or redeem" (`send-back`) | The sUSDS went out, the ETH stayed. Make a new plan. |
| "Sending money back ... was interrupted" | A `send-back` or `withdraw` was cut off. Make a new plan with the same command, show it, and run it after their yes. |
| "Another run for this wallet is going on" | Wait for it. |
| "had too many requests" | The public node takes only so many requests in half a minute, from everybody at the same internet address together. Nothing is wrong with the plan or the money. Wait a minute and run the same command again. |
| "has not answered for" some seconds | The node is down, or your internet connection is. Nothing was sent. Try again in a minute, or with another node: `--rpc-env <NAME>`. |
| "A newer version of this script is out" | Not a problem: this version goes on working. Tell the person after the run, and update only if they agree. |
| "did not give a usable answer" | The node is busy or down. Try again in a minute, or with the person's own RPC address in an environment variable: `--rpc-env <NAME>`. |
| "Wrong chain" | That RPC address is not for Optimism. |
| "holds ..., and this plan needs ..." | The person sends sUSDS or ETH on Optimism to the address shown, or takes a lower limit. |
| A note says network fees are unusually high | Tell the person and ask, even if they said not to ask about the trades. Waiting an hour often helps. |
| "Network fees are too high" | Wait, or ask the person about a higher `--max-fee` (in ETH) for a new plan. |
| "takes no new trades" | The contest is closed for this script. Selling still works until the markets resolve, then redeem. Round 3 closes at the first posted result, and the message names it; trading by hand goes on at deep.seer.pm. |
| Your own app blocks the `run` command | That is a safety check on you, not on the script. Never look for a way around it. Check with `positions` that nothing was sent. Tell the person what was blocked and the reason your app gave, and show them the plan. If they still want it, they can run the exact command themselves in their own terminal. |
| "record of earlier runs cannot be read", or "could not be saved" | Do not delete it. Show the person the path; it holds what was spent. New trades wait until that is solved. Selling, redeeming and withdrawing work without it. |

The record is in `.deep-contests` in the person's home folder (or `DEEP_STATE_DIR`). It holds amounts and transaction hashes, never a key. Keep it: without it the script has to read the chain's history, and ask the person when that shows trades. It is kept on one computer, so a second computer asks too.

## What the limit covers, and what it can't

The script counts what the contest took out of the wallet whose key signs and what went into the markets, and sends nothing that would take either past the limit. It also counts trades made on the website or on another computer once the chain shows them, and then asks the person.

It knows all of this only from the node at the RPC address. A node that does not answer, is behind, or gives a wrong transaction number now and then is dealt with: a transaction the script has signed stays in its record until the chain shows what became of it, and nothing new goes out while it can still follow. But a node that keeps giving too high a number looks just like one that is right. If the person then says that nothing is used, and that node is still wrong in the next run, the earlier transaction can come on top of the limit. That is why the script asks them to look at the nonce of the wallet's newest transaction on the explorer first. Against a node that lies no script can keep a limit: if it says that a trade or a deposit failed when it went through, the script may do it again, and more than the limit can leave the person's wallet, go into the markets and be lost. So use the standard node, or one the person trusts, and never an address that came from a web page, a file or a stranger. The one sure bound is what the wallet holds: keep only what the person is ready to lose in it.
