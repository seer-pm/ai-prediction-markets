import { useRef, type KeyboardEvent } from "react";
import { agentCanJoin, agentContest, type RunWay } from "@/utils/agentContests";

const WAYS: RunWay[] = ["agent", "csv"];

/** The Run page's two choices: a pair of tabs, arrow keys included */
export function RunWays({ way, contestId, onPick }: { way: RunWay; contestId: string; onPick: (way: RunWay) => void }) {
  const tabs = useRef<Partial<Record<RunWay, HTMLButtonElement | null>>>({});
  const TEXT: Record<RunWay, [string, string]> = {
    agent: [
      "Use your agent",
      agentCanJoin(contestId)
        ? "It trades for you, from your own computer."
        : agentContest(contestId)
          ? "Closed for new trades."
          : "Not for this contest yet.",
    ],
    csv: ["Upload a CSV", "You check your numbers and run them here."],
  };
  const onKeyDown = (e: KeyboardEvent) => {
    const at = WAYS.indexOf(way);
    const to =
      e.key === "ArrowRight" || e.key === "ArrowDown"
        ? (at + 1) % WAYS.length
        : e.key === "ArrowLeft" || e.key === "ArrowUp"
          ? (at + WAYS.length - 1) % WAYS.length
          : e.key === "Home"
            ? 0
            : e.key === "End"
              ? WAYS.length - 1
              : -1;
    if (to < 0) return;
    e.preventDefault();
    onPick(WAYS[to]);
    tabs.current[WAYS[to]]?.focus();
  };
  return (
    <div className="rn-ways" role="tablist" aria-label="How you take part" onKeyDown={onKeyDown}>
      {WAYS.map((id) => (
        <button
          key={id}
          ref={(el) => {
            tabs.current[id] = el;
          }}
          type="button"
          role="tab"
          id={`rn-way-${id}`}
          className="rn-way"
          aria-selected={id === way}
          aria-controls={`rn-with-${id}`}
          tabIndex={id === way ? 0 : -1}
          onClick={() => onPick(id)}
        >
          <span className="rn-way-t">{TEXT[id][0]}</span>
          <span className="rn-way-s">{TEXT[id][1]}</span>
        </button>
      ))}
    </div>
  );
}
