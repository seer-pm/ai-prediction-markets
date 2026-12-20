import { fileOutcomes } from "@/infofi/live/fileOutcomes";
import { SNAPSHOT_VERSION, type DeepSnapshot } from "@/infofi/live/sources";
import { contestPrompt, promptContest } from "@/utils/contestPrompt";
import { endedContestText, LLMS_PATH, llmsContests, llmsText } from "@/utils/llmsText";
import type { Config } from "@netlify/functions";

/**
 * One contest as plain text, for an AI to read: `/ai/zcash-q4.txt` is the same question the Run page
 * fills in, with every outcome, its price and the file's rules. /llms.txt, served here too, lists them.
 *
 * Read from the site's own prepared answer, which the CDN keeps, so this adds no chain reads.
 */
const text = (body: string, status: number, headers: Record<string, string>) =>
  new Response(`${body}\n`, {
    status,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Access-Control-Allow-Origin": "*",
      // One copy per contest, whatever is added to the address
      "Netlify-Vary": "query=none",
      ...headers,
    },
  });
const KEEP = { "Netlify-CDN-Cache-Control": "public, durable, max-age=300, stale-while-revalidate=600" };
const NEVER = { "Cache-Control": "no-store" };

export default async (req: Request) => {
  const { pathname, origin } = new URL(req.url);
  if (pathname === LLMS_PATH) return text(llmsText(), 200, KEEP);
  const id = /\/ai\/([a-z0-9-]+)\.txt$/.exec(pathname)?.[1];
  const contest = llmsContests().find((c) => c.id === id);
  if (!contest) return text(`No such contest. ${origin}${LLMS_PATH} lists them.`, 404, NEVER);
  if (!contest.open) return text(endedContestText(contest, origin), 200, KEEP);

  try {
    const response = await fetch(`${origin}/.netlify/functions/get-deep-snapshot?v=${SNAPSHOT_VERSION}`, {
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) throw new Error(`get-deep-snapshot: status ${response.status}`);
    const { raw } = (await response.json()) as DeepSnapshot;
    const asked = promptContest(contest.id, fileOutcomes(raw, contest.id), raw.readAt);
    if (!asked?.rows.length) throw new Error(`no outcomes for ${contest.id}`);
    return text(contestPrompt(asked), 200, KEEP);
  } catch (e) {
    console.log(e);
    return text("This contest's prices could not be read just now. Try again in a minute.", 503, NEVER);
  }
};

export const config: Config = { path: ["/llms.txt", "/ai/:file"] };
