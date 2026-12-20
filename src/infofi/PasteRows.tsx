import { readAnswer, type AnswerReport } from "@/utils/answerRows";
import type { PromptContest } from "@/utils/contestPrompt";
import { useId, useState } from "react";

/** Names past this many are folded away, all of them still there */
const SHOWN = 6;

function Names({ title, names }: { title: string; names: string[] }) {
  if (!names.length) return null;
  const rest = names.slice(SHOWN);
  return (
    <li>
      <b>
        {title} ({names.length}):
      </b>{" "}
      {names.slice(0, SHOWN).join("; ")}
      {rest.length > 0 && (
        <details>
          <summary data-always>and {rest.length} more</summary>
          {rest.join("; ")}
        </details>
      )}
    </li>
  );
}

const isClean = (r: AnswerReport) =>
  !r.error && ![r.missing, r.unknown, r.outOfRange, r.unreadable, r.twice, r.sums].some((list) => list.length);

interface Props {
  contest: PromptContest;
  /** The usable rows, as the contest's file: from here on they are treated like one */
  onRows: (name: string, csv: string) => void;
}

/**
 * Beside the file upload: an AI's answer, pasted whole. A clean one goes straight to the preview. In
 * any other case the rows that can't be used are named first, and the person decides.
 */
export function PasteRows({ contest, onRows }: Props) {
  const [text, setText] = useState("");
  const [report, setReport] = useState<AnswerReport | null>(null);
  const id = useId();
  const preview = (r: AnswerReport) => onRows("Pasted answer", r.csv);

  const check = () => {
    const r = readAnswer(text, contest.csv, contest.rows);
    setReport(r);
    if (isClean(r)) preview(r);
  };

  return (
    <div className="rn-paste">
      <label className="ef-field-label" htmlFor={id}>
        Or paste the rows
      </label>
      <textarea
        id={id}
        className="ef-input rn-text"
        rows={5}
        value={text}
        spellCheck={false}
        placeholder="Paste the AI's whole answer. Text around the rows is fine."
        onChange={(e) => {
          setText(e.target.value);
          setReport(null);
        }}
      />
      <button type="button" className="ef-btn ef-btn--neutral ef-btn--pill ef-btn--sm" data-always aria-disabled={!text.trim() || undefined} onClick={() => text.trim() && check()}>
        Check the rows
      </button>
      <div role="status">
        {report && isClean(report) && <p className="rn-paste-ok">All {report.total.toLocaleString("en-US")} rows read.</p>}
        {report && !isClean(report) && (
          <div className="rn-paste-report">
            <p>
              {report.error ?? (
                <b>
                  {report.used.toLocaleString("en-US")} of {report.total.toLocaleString("en-US")} rows can be used.
                </b>
              )}
            </p>
            {(report.used > 0 || report.outOfRange.length + report.unreadable.length + report.twice.length + report.unknown.length > 0) && (
              <ul>
                <Names title="Missing" names={report.missing} />
                <Names title="Not in this contest" names={report.unknown} />
                <Names title={`Not between 0 and ${contest.csv.max}`} names={report.outOfRange} />
                <Names title="No single number" names={report.unreadable} />
                <Names title="Given twice with different numbers" names={report.twice} />
                <Names title="Numbers add up to" names={report.sums} />
              </ul>
            )}
            {report.used > 0 && (
              <>
                {report.used < report.total && <p>Outcomes left out get no prediction, and a run does not aim at any number for them.</p>}
                <button type="button" className="ef-btn ef-btn--secondary ef-btn--pill ef-btn--sm" data-always onClick={() => preview(report)}>
                  Preview {report.used === report.total ? "them anyway" : `the ${report.used.toLocaleString("en-US")} good ${report.used === 1 ? "row" : "rows"}`}
                </button>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
