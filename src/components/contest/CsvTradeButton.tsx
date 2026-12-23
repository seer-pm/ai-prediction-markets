import { Button } from "@/components/ui";
import type { CsvTrade } from "./contestState";

/** What the page's one trade button says: a run that was put away is still going, or has ended */
const LABELS = {
  idle: "Trade with CSV",
  running: "CSV trade running…",
  done: "CSV trade done: see the result",
  stopped: "CSV trade stopped: see why",
} as const;

/** At the top of a contest: opens the window that loads a predictions file, submits it and trades it */
export function CsvTradeButton({ csv, finished }: { csv: CsvTrade; finished: boolean }) {
  const { state, setOpen } = csv;
  // An ended contest takes no new trades; one still under way when it ended is shown to its end
  if (!state || (finished && state.run === "idle")) return null;
  return (
    <>
      <Button variant="primary" onClick={() => setOpen(true)}>
        {LABELS[state.run]}
        {state.run === "idle" && state.loaded > 0 && <span className="dp-csv-n">{state.loaded} loaded</span>}
      </Button>
      <span className="sr-only" role="status">
        {state.run === "idle" ? "" : LABELS[state.run]}
      </span>
    </>
  );
}

/** The same, said in the trade card: on a phone the button at the top is out of sight */
export function CsvTradeLine({ csv }: { csv?: CsvTrade }) {
  if (!csv?.state || csv.state.run === "idle") return null;
  return (
    <div className="dp-file-row">
      <p>{{ running: "Your CSV trade is running.", done: "Your CSV trade is done.", stopped: "Your CSV trade stopped." }[csv.state.run]}</p>
      <Button size="sm" onClick={() => csv.setOpen(true)}>
        Show it
      </Button>
    </div>
  );
}
