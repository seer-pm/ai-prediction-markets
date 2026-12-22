import type { ZcashRow } from "@/types";
import { canonicalLegs, isSubmissionContest, submissionSignatureMessage } from "@/utils/predictionSubmission";
import { ORIGINALITY_UP_INDEX } from "@/utils/originalitySubmission";
import { YES_INDEX } from "@/utils/zcashMarkets";
import type { PrivateKeyAccount } from "viem";
import { BALLOTS } from "./ballot";
import type { AgentContest } from "./contests";
import { clean, Stop } from "./text";

const SITE = "https://deep.seer.pm";

/** Where submissions go. Only a test on this computer may point it elsewhere. */
export function siteUrl() {
  const other = process.env.DEEP_SITE_URL;
  if (!other) return SITE;
  if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(other)) throw new Stop("DEEP_SITE_URL can only be an address on this computer, for tests.");
  return other;
}

export const legsOf = (contest: AgentContest, rows: ZcashRow[]) =>
  canonicalLegs(
    rows.map((row) => ({
      marketId: BALLOTS[contest.round].find(row.project)!.address,
      outcomeIndex: contest.shape === "nested-up-down" ? ORIGINALITY_UP_INDEX : YES_INDEX,
      prediction: row.probability,
    })),
  );

/** Signs the numbers as the website does and hands them in for the prediction score. Moves no money. */
export async function submitScore(contest: AgentContest, rows: ZcashRow[], signer: PrivateKeyAccount) {
  const site = siteUrl();
  if (!isSubmissionContest(contest.id)) throw new Stop(`${contest.title} takes no predictions for a score.`);
  const legs = legsOf(contest, rows);
  const issuedAt = new Date().toISOString();
  const signature = await signer.signMessage({
    message: submissionSignatureMessage({ address: signer.address, contest: contest.id, legs, issuedAt }),
  });
  let response: Response;
  try {
    response = await fetch(`${site}/.netlify/functions/submit-predictions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ address: signer.address, contest: contest.id, legs, issuedAt, signature }),
      signal: AbortSignal.timeout(60_000),
      redirect: "error",
    });
  } catch {
    throw new Stop(`${site === SITE ? "deep.seer.pm" : "The address in DEEP_SITE_URL"} did not answer. It is not known whether the numbers were saved; sending them again is safe, the last ones count.`);
  }
  const body = (await response.json().catch(() => ({}))) as { error?: string; accepted?: number; ignored?: number };
  if (!response.ok) throw new Stop(`deep.seer.pm did not take the numbers (${response.status}): ${clean(String(body.error ?? "no reason given"), 200)}`);
  return { accepted: Number(body.accepted ?? 0), ignored: Number(body.ignored ?? 0) };
}
