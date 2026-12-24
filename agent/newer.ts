import { SKILL_INSTALL } from "@/utils/agentContests";
import { siteUrl } from "./score";
import { say } from "./text";
import { VERSION } from "./version";

const LONGEST_MS = 3_000;
const numbersOf = (version: string) => /^(\d{1,4})\.(\d{1,4})\.(\d{1,4})\s*$/.exec(version)?.slice(1).map(Number);

/** `text` as a version, if it is nothing but one and comes after `own`. */
export function newerIn(text: string, own = VERSION): string | undefined {
  const [there, here] = [numbersOf(text), numbersOf(own)!];
  const i = there?.findIndex((n, at) => n !== here[at]) ?? -1;
  return i >= 0 && there![i] > here[i] ? there!.join(".") : undefined;
}

let isLooking = false;
/**
 * Whether that reading is still open. The command must then end by itself: a connection that gave the start of
 * an answer and no more can stay open after it was told to stop, and would keep the process alive.
 */
export const stillLooking = () => isLooking;

/**
 * Starts to read which version is out: one small file on the website, asked for without a word about the
 * person. Gives a look at what has arrived so far, which ends the reading: a plan never waits for it, and
 * whatever goes wrong is silent. Only a number is taken from the file, so it can't tell an agent anything.
 */
export function lookForNewer(): () => string | undefined {
  let newer: string | undefined;
  const over = new AbortController();
  const read = async () => {
    const answer = await fetch(`${siteUrl()}/agent-version.txt`, { redirect: "error", signal: AbortSignal.any([over.signal, AbortSignal.timeout(LONGEST_MS)]) });
    const { value } = answer.ok && answer.body ? await answer.body.getReader().read() : {};
    if (value && value.length < 20) newer = newerIn(new TextDecoder().decode(value));
    over.abort(); // whatever else the answer holds is not wanted
  };
  isLooking = true;
  read().catch(() => undefined).finally(() => (isLooking = false));
  return () => {
    over.abort();
    return newer;
  };
}

export const sayNewer = (version: string | undefined) => {
  if (version) say(`\nA newer version of this script is out: ${version}, and this is ${VERSION}. This plan is good as it is. To update later, if the person agrees: ${SKILL_INSTALL} --yes`);
};
