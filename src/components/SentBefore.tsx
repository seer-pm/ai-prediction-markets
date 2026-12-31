import { Button, StateBox, TxLink } from "@/components/ui";
import type { StateKind } from "@/components/ui/StateBox";
import { OPTIMISM_RPCS } from "@/config/rpc";
import { forgetSent, lookUpSent, sentBefore, type SentState } from "@/utils/sentBefore";
import { useEffect, useState } from "react";

const ASK_AGAIN_MS = 5000;
/** Optimism has a block every 2 seconds: one that is not in by now needs a look by the reader */
const GIVE_UP_MS = 120_000;

const TEXTS: Record<SentState | "reading" | "unknown", { kind: StateKind; title: string; text: string }> = {
  reading: {
    kind: "working",
    title: "Looking up your last transaction",
    text: "It was sent from this browser.",
  },
  waiting: {
    kind: "working",
    title: "Your last transaction is on its way",
    text: "It is sent, and Optimism has not confirmed it yet. Do not send it again.",
  },
  done: {
    kind: "done",
    title: "Your last transaction went through",
    text: "If it was one part of a run, this page does not know if the parts after it were sent. If the run is open in another tab, look there, or else in your wallet. What the run holds is in your trade wallet.",
  },
  failed: {
    kind: "failed",
    title: "Your last transaction did not go through",
    text: "It changed nothing, only the network fee was paid.",
  },
  unknown: {
    kind: "unknown",
    title: "Not known yet",
    text: "This page could not find out what became of your last transaction. It can still go through. Look it up before you send anything again.",
  },
};

/**
 * After a reload or a closed tab: what became of the transaction that was still on its way. It only looks, and
 * never sends or offers to send.
 */
export function SentBefore() {
  const [hash, setHash] = useState(() => sentBefore());
  const [state, setState] = useState<keyof typeof TEXTS>("reading");
  const [round, setRound] = useState(0);

  useEffect(() => {
    if (!hash) return;
    let live = true;
    let id: ReturnType<typeof setTimeout>;
    const until = Date.now() + GIVE_UP_MS;
    const look = async () => {
      const found = await lookUpSent(hash, OPTIMISM_RPCS);
      if (!live) return;
      if (found === "done" || found === "failed") {
        forgetSent(hash);
        setState(found);
        return;
      }
      if (Date.now() > until) return setState("unknown");
      if (found) setState(found);
      id = setTimeout(look, ASK_AGAIN_MS);
    };
    void look();
    return () => {
      live = false;
      clearTimeout(id);
    };
  }, [hash, round]);

  if (!hash) return null;
  const { kind, title, text } = TEXTS[state];
  return (
    <div className="dp-sent">
      <StateBox
        kind={kind}
        title={title}
        actions={
          <>
            {state === "unknown" && (
              <Button
                size="sm"
                variant="primary"
                onClick={() => {
                  setState("reading");
                  setRound((n) => n + 1);
                }}
              >
                Check again
              </Button>
            )}
            <Button size="sm" onClick={() => setHash(undefined)}>
              Close
            </Button>
          </>
        }
      >
        {text} <TxLink hash={hash} />
      </StateBox>
    </div>
  );
}
