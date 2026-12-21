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

/** The script plans and sends no trade from the closing time on */
export const isAgentClosed = (contest: AgentContest, now = Date.now()) => now >= Date.parse(contest.closes);

/** Whether an agent can join this contest today */
export const agentCanJoin = (id: string | null | undefined, now = Date.now()) => {
  const contest = agentContest(id);
  return !!contest && !isAgentClosed(contest, now);
};

const OPEN = (TAB_CONTESTS as readonly Contest[]).filter((contest) => !contest.finished);

/** The site's open contests that an agent can join, in the site's order */
export const agentOpenContests = (now = Date.now()) => OPEN.filter((contest) => agentCanJoin(contest.id, now));

/** The contest the Run page opens with when the address names none */
export const firstRunContest = (now = Date.now()): string | undefined => (agentOpenContests(now)[0] ?? OPEN[0])?.id;

/** Whether the script's contests are all of the kind with one probability per Yes/No question */
export const agentIsYesNoOnly = () => CONTESTS.every((contest) => contest.shape === "yes-no");

/** The two ways on the Run page: `?with=agent` or `?with=csv`, next to `?id=` */
export type RunWay = "agent" | "csv";

export const runWayIn = (search: string): RunWay | null => {
  const way = new URLSearchParams(search).get("with");
  return way === "agent" || way === "csv" ? way : null;
};

/** The way the page opens with: the one asked for, or the agent where it can take part */
export const runWayFor = (contestId: string | null | undefined, asked: RunWay | null, now = Date.now()): RunWay =>
  asked ?? (agentCanJoin(contestId, now) ? "agent" : "csv");

const REPO = "seer-pm/ai-prediction-markets";
export const SKILL_SOURCE_URL = `https://github.com/${REPO}/tree/main/skills/deep-contests`;
export const SKILL_INSTALL = `npx skills add ${REPO} --skill deep-contests`;
/** What an agent that runs the command itself adds: the installer can't ask it which agent it is */
export const SKILL_INSTALL_ALONE = "--agent claude-code --yes";

/**
 * What a person can paste to their agent. Everything in [brackets] is theirs to fill in: no number
 * and no amount is ever suggested here.
 */
export function agentRequest(contest: AgentContest, label: string): string {
  const number = contest.shape === "yes-no" ? "[probability from 0 to 1]" : "[your number]";
  const line = (title: string) => `${title}: ${number}`;
  return (
    `Use the deep-contests skill to join the Deep contest ${contest.id} (${label}) with my own numbers. ` +
    `My numbers: ${line("[title from the contest page]")}; ${line("[another title]")}. ` +
    `My limit: [the most it may use] ${contest.collateral.symbol} in all. ` +
    "Show me the plan and its costs first, and trade only after I say yes."
  );
}
