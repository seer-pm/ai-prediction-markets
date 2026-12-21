import {
  agentContest,
  agentIsYesNoOnly,
  agentOpenContests,
  agentRequest,
  isAgentClosed,
  SKILL_INSTALL,
  SKILL_INSTALL_ALONE,
  SKILL_SOURCE_URL,
} from "@/utils/agentContests";
import { AGENT_GUIDE_PATH } from "@/utils/views";
import { CopyText } from "./CopyText";

const closingTime = (iso: string) =>
  `${new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "UTC" })} UTC`;

const Icon = ({ path }: { path: string }) => (
  <svg className="ef-icon" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={path} />
  </svg>
);
const INFO = "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM12 11v5M12 8h.01";
const ALERT = "M12 4 2.8 20h18.4L12 4ZM12 10v4M12 17h.01";

const Links = () => (
  <p className="rn-ag-links">
    <a className="sa-link" href={AGENT_GUIDE_PATH}>
      How it works, in the guide →
    </a>
    <a className="sa-link" href={SKILL_SOURCE_URL} target="_blank" rel="noopener noreferrer">
      The skill&apos;s source on GitHub ↗
    </a>
  </p>
);

interface Props {
  contest: { id: string; label: string };
  onPickContest: (id: string) => void;
  onUpload: () => void;
}

/**
 * The Run page's "Use your agent": how a person's own AI agent joins the contest with the
 * deep-contests skill (skills/deep-contests). Every sentence here is what SKILL.md and its script
 * do; change them together. The page itself sends nothing and opens no assistant.
 */
export function RunAgentView({ contest, onPickContest, onUpload }: Props) {
  const known = agentContest(contest.id);
  if (!known) return <NotYet contest={contest} onPickContest={onPickContest} onUpload={onUpload} />;

  if (isAgentClosed(known)) {
    return (
      <section className="rn-ag" aria-labelledby="rn-ag-h">
        <h2 className="sa-h2" id="rn-ag-h">
          Closed for new trades
        </h2>
        <p>
          The agent takes no new trades in {contest.label} since {closingTime(known.closes)}. If yours took part, ask it to show your
          positions, sell or redeem them, or withdraw your {known.collateral.symbol}.
        </p>
        <Links />
      </section>
    );
  }

  return (
    <section className="rn-ag" aria-labelledby="rn-ag-h">
      <h2 className="sa-h2" id="rn-ag-h">
        Let your agent take part
      </h2>
      <p>
        Your own AI agent checks your numbers, shows you a plan with its costs, and trades once you say yes. The predictions come from
        you: the agent does not make them.
      </p>
      <p className="rn-ag-closes">
        {contest.label} closes on {closingTime(known.closes)}, or earlier if a first result is posted.
      </p>
      <div className="rn-ag-warn" role="note">
        <Icon path={ALERT} />
        <p>
          <b>This is real money, and all of it can be lost.</b> Use a separate wallet that holds only what you are ready to lose. Never
          paste a private key into a chat.
        </p>
      </div>
      <div className="rn-ag-grid">
        <div className="rn-ag-needs">
          <h3 className="rn-ag-h3">What you need</h3>
          <ul>
            <li>An agent that can run commands on your own computer, such as Claude Code, and Node 20 or newer.</li>
            <li>
              A wallet with {known.collateral.symbol} and a little ETH for network fees, both on Optimism. Your agent can make a new
              wallet for you; sending money to it is up to you.
            </li>
            <li>That wallet&apos;s private key in an environment variable or a file on your computer. Your agent only needs the name.</li>
          </ul>
        </div>
        <ol className="rn-ag-steps">
          <li>
            <h3 className="rn-ag-h3">Give your agent the skill</h3>
            <p>In a terminal, in the folder where your agent works, run:</p>
            <CopyText text={SKILL_INSTALL} what="Copy the command" code />
            <p className="rn-ag-hint">
              It asks which agent you use. If your agent runs the command itself, have it add <code>{SKILL_INSTALL_ALONE}</code> (for
              Claude Code).
            </p>
          </li>
          <li>
            <h3 className="rn-ag-h3">Tell it what you want</h3>
            <p>Paste this to your agent and fill in what is in [brackets]:</p>
            <CopyText text={agentRequest(known, contest.label)} what="Copy the request" blanks />
            <p className="rn-ag-hint">
              The titles and prices are on the <a href={`/contests/${encodeURIComponent(contest.id)}`}>contest page</a>. A title you leave
              out is never traded. The limit covers all your runs in this contest together.
            </p>
          </li>
          <li>
            <h3 className="rn-ag-h3">Read the plan, then say yes or no</h3>
            <p>
              Your agent asks for the name of the variable or file with your key. Then it shows what goes in, the most it can take, the
              trading cost and the network fees. The skill tells it to trade only after your yes.
            </p>
            <p className="rn-ag-hint">
              Later, ask the same agent to show your positions, sell, redeem, withdraw, or hand in your numbers for the score.
            </p>
          </li>
        </ol>
      </div>
      <Links />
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
      <div className="rn-ag-info">
        <Icon path={INFO} />
        <p>
          Your agent can&apos;t take part in {contest.label} yet.{" "}
          {agentIsYesNoOnly()
            ? `For now it works only for yes/no contests${other ? `, such as ${other.label}` : ""}.`
            : other
              ? `For now it works for ${agentOpenContests().map((c) => c.label).join(", ")}.`
              : ""}{" "}
          You can still upload a CSV with your predictions and run it here.
        </p>
      </div>
      <div className="rn-ag-acts">
        <button type="button" className="ef-btn ef-btn--primary ef-btn--pill" onClick={onUpload}>
          Upload a CSV
        </button>
        {other && (
          <button type="button" className="ef-btn ef-btn--secondary ef-btn--pill" onClick={() => onPickContest(other.id)}>
            Use your agent in {other.label}
          </button>
        )}
      </div>
      <Links />
    </section>
  );
}
