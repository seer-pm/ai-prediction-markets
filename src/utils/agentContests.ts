import { CONTESTS, type AgentContest } from "../../agent/contests";
import { TAB_CONTESTS, type Contest } from "./contests";

/**
 * Which contests a person's own agent can take part in, as the Run page and its links say it.
 *
 * The list is the agent script's own (`agent/contests.ts`), so a contest added there shows up here
 * without a second edit. That file holds only data: importing it brings none of the script's code
 * and no Node module into the site (agentContests.test.ts checks what it pulls in).
 */
export const agentContest = (id: string | null | undefined): AgentContest | undefined =>
  CONTESTS.find((contest) => contest.id === id);

/** The script plans and sends no trade from the closing time on. Without one, the first posted result closes it. */
export const isAgentClosed = (contest: AgentContest, now = Date.now()) => !!contest.closes && now >= Date.parse(contest.closes);

/** Whether an agent can join this contest today */
export const agentCanJoin = (id: string | null | undefined, now = Date.now()) => {
  const contest = agentContest(id);
  return !!contest && !isAgentClosed(contest, now);
};

const OPEN = (TAB_CONTESTS as readonly Contest[]).filter((contest) => !contest.finished);

/** The site's open contests that an agent can join, in the site's order */
export const agentOpenContests = (now = Date.now()) => OPEN.filter((contest) => agentCanJoin(contest.id, now));

const closing = (contest: Contest) => Date.parse(agentContest(contest.id)?.closes ?? "") || Infinity;

/** The contest the Run page opens with when the address names none: the agent's one that closes first */
export const firstRunContest = (now = Date.now()): string | undefined =>
  (agentOpenContests(now).sort((a, b) => (closing(a) < closing(b) ? -1 : 0))[0] ?? OPEN[0])?.id;

/** What the person gives for each project, in the words SKILL.md asks for it */
const SHAPES: Record<string, { question: string; asks: string }> = {
  "yes-no": { question: "How likely is each one, in percent?", asks: "how likely each one is" },
  "nested-up-down": { question: "How original is each one's work, in percent?", asks: "how original each one's work is" },
};
export const agentQuestion = (contest: AgentContest) =>
  SHAPES[contest.shape] ?? { question: "What is my prediction for each one?", asks: "your prediction for each one" };

/** The two ways on the Run page: `?with=agent` or `?with=csv`, next to `?id=` */
export type RunWay = "agent" | "csv";

export const runWayIn = (search: string): RunWay | null => {
  const way = new URLSearchParams(search).get("with");
  return way === "agent" || way === "csv" ? way : null;
};

/** The Run page's agent side, on this contest where an agent can take part in it */
export const runAgentPath = (contestId?: string | null) =>
  agentCanJoin(contestId) ? `/run?id=${contestId}&with=agent` : "/run?with=agent";

/** The way the page opens with: the one asked for, or the agent where it can take part */
export const runWayFor = (contestId: string | null | undefined, asked: RunWay | null, now = Date.now()): RunWay =>
  asked ?? (agentCanJoin(contestId, now) ? "agent" : "csv");

/** The README's install line */
export const SKILL_INSTALL = "npx skills add seer-pm/ai-prediction-markets --skill deep-contests";

/**
 * The one message a person copies to their agent. The person may never have opened a terminal, so
 * the agent sets itself up and asks for everything else; no number is ever suggested here. The
 * installer asks its own questions without `--yes`, and an agent can't answer them.
 */
export function agentMessage(contest: AgentContest, label: string): string {
  return `Help me take part in the contest "${label}" (deep.seer.pm/contests/${contest.id}) with my own predictions.

First set yourself up: run \`${SKILL_INSTALL} --yes\`, read the SKILL.md file it adds, and follow it.

I am not technical. Use plain words and ask me one question at a time:
- Which projects do I have a view on?
- ${agentQuestion(contest).question}
- How much do I want to spend at most?

If I have no separate wallet for this, set one up for me in a folder I will keep. Never show me its secret key or ask me for it. When you make it, ask me for the address of my own wallet, where the money goes back to in the end, and read it back to me. Before I send money, tell me how I get it out again.

Then show me the plan and what it costs. Trade only after I say yes.`;
}
