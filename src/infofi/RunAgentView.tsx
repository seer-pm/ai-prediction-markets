import { agentContest, agentIsYesNoOnly, agentMessage, agentOpenContests, isAgentClosed } from "@/utils/agentContests";
import { AGENT_GUIDE_PATH } from "@/utils/views";
import { CopyText } from "./CopyText";

const closingTime = (iso: string) =>
  `${new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "UTC" })} UTC`;

const HowItWorks = () => (
  <p className="rn-ag-more">
    <a className="sa-link" href={AGENT_GUIDE_PATH}>
      How it works →
    </a>
  </p>
);

interface Props {
  contest: { id: string; label: string };
  onPickContest: (id: string) => void;
  onUpload: () => void;
}

/**
 * The Run page's "Use your AI agent", for someone who has never opened a terminal: one message to
 * copy, and the agent does the rest with the deep-contests skill (skills/deep-contests). Commands,
 * keys and other technical words belong in the guide, not here. Every sentence is what SKILL.md and
 * its script do; change them together. The page itself sends nothing and opens no assistant.
 */
export function RunAgentView({ contest, onPickContest, onUpload }: Props) {
  const known = agentContest(contest.id);
  if (!known) return <NotYet contest={contest} onPickContest={onPickContest} onUpload={onUpload} />;

  if (isAgentClosed(known)) {
    return (
      <section className="rn-ag" aria-labelledby="rn-ag-h">
        <h2 className="sa-h2" id="rn-ag-h">
          This contest is closed
        </h2>
        <p>
          {contest.label} closed on {closingTime(known.closes)}. If your agent took part, it can still show you how you are doing, sell,
          or collect your winnings.
        </p>
        <HowItWorks />
      </section>
    );
  }

  return (
    <section className="rn-ag" aria-labelledby="rn-ag-h">
      <h2 className="sa-h2" id="rn-ag-h">
        Let your AI agent take part
      </h2>
      <p>It checks your predictions, shows you what it will cost, and trades only after you say yes.</p>
      {known.closes && <p className="rn-ag-small">Closes on {closingTime(known.closes)}, or earlier if a result comes in.</p>}
      <div className="rn-ag-grid">
        <div className="rn-ag-side">
          <h3 className="rn-ag-h3">What you need</h3>
          <ul>
            <li>An AI agent on your computer, such as Claude Code.</li>
            <li>Some {known.collateral.symbol} and a little ETH on Optimism. The agent can set up a wallet for them.</li>
          </ul>
          <p className="rn-ag-warn" role="note">
            This is real money and you can lose all of it. Start small, and never share your wallet&apos;s secret key, not even with the
            agent.
          </p>
        </div>
        <ol className="rn-ag-steps">
          <li>
            <h3 className="rn-ag-h3">Copy this message to your agent</h3>
            <CopyText text={agentMessage(known, contest.label)} button="Copy message" />
            <p className="rn-ag-small">It asks your agent to add Deep&apos;s free tool, then to ask you a few questions.</p>
          </li>
          <li>
            <h3 className="rn-ag-h3">Answer its questions</h3>
            <p>Which projects, how likely each one is, and how much to spend at most.</p>
          </li>
          <li>
            <h3 className="rn-ag-h3">Check the plan, then say yes or no</h3>
            <p>Later, the same agent can show you how you are doing, sell, or collect your winnings.</p>
          </li>
        </ol>
      </div>
      <HowItWorks />
    </section>
  );
}

/** A contest the script refuses: said plainly, with both ways on */
function NotYet({ contest, onPickContest, onUpload }: Props) {
  const [other] = agentOpenContests();
  return (
    <section className="rn-ag" aria-labelledby="rn-ag-h">
      <h2 className="sa-h2" id="rn-ag-h">
        Not for this contest yet
      </h2>
      <p>
        Your agent can&apos;t take part in {contest.label} yet.{" "}
        {agentIsYesNoOnly()
          ? `For now it works only in yes/no contests${other ? `, such as ${other.label}` : ""}.`
          : other
            ? `For now it works in ${agentOpenContests().map((c) => c.label).join(", ")}.`
            : ""}{" "}
        You can still upload a file with your predictions.
      </p>
      <div className="rn-ag-acts">
        <button type="button" className="ef-btn ef-btn--primary ef-btn--pill" onClick={onUpload}>
          Upload a file
        </button>
        {other && (
          <button type="button" className="ef-btn ef-btn--secondary ef-btn--pill" onClick={() => onPickContest(other.id)}>
            Use your AI agent in {other.label}
          </button>
        )}
      </div>
      <HowItWorks />
    </section>
  );
}
