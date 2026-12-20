/**
 * The question handed to Claude or ChatGPT, and the pages an AI reads, for every contest. The
 * outcomes come from a trimmed read of the live endpoints (10 Dec 2026); the lengths of the live
 * contests are checked on full-size ones.
 */
import { describe, expect, it } from "vitest";
import raw from "@/infofi/live/__fixtures__/deep-raw-2026-12-10.json";
import { fileOutcomes, liveFileOutcomes } from "@/infofi/live/fileOutcomes";
import type { DeepRaw } from "@/infofi/live/sources";
import { CONTEST_COPY } from "./contestCopy";
import { ASSISTANTS, assistantLink, contestPrompt, contestTextPath, promptContest, PROMPT_START } from "./contestPrompt";
import { TAB_CONTESTS, type Contest } from "./contests";
import { contestCsvFormat } from "./csvFormats";
import { llmsContests, llmsText } from "./llmsText";
import { ORIGINALITY_R3_V3_MARKETS } from "./originalityR3V3Markets";
import { SITE } from "./shareMeta";
import { ZCASH_ROUNDS } from "./zcashRounds";

const RAW = raw as unknown as DeepRaw;
const AT = "2026-12-20T10:05:00Z";
const tabs = TAB_CONTESTS as readonly Contest[];
const withFile = tabs.filter((c) => contestCsvFormat(c.id)).map((c) => c.id);
const live = tabs.filter((c) => !c.finished).map((c) => c.id);
const asked = (id: string) => promptContest(id, fileOutcomes(RAW, id), AT)!;
const textIn = (href: string) => new URL(href).searchParams.get("q") ?? new URL(href).searchParams.get("prompt");

describe.each(withFile)("%s", (id) => {
  const contest = asked(id);
  const prompt = contestPrompt(contest);

  it("says what it asks, the columns, the range and every outcome with its price", () => {
    expect(prompt.startsWith(PROMPT_START)).toBe(true);
    expect(prompt).toContain(CONTEST_COPY[id].question);
    expect(prompt).toContain(`the header ${contest.csv.headers}`);
    expect(prompt).toContain(`from 0 to ${contest.csv.max}`);
    expect(prompt).toContain(`each of the ${contest.rows.length} `);
    expect(prompt).toContain("do not copy them");
    expect(prompt).toContain("20 Dec 2026");
    const list = prompt.split("\n").slice(-contest.rows.length);
    contest.rows.forEach((o, i) => {
      for (const c of contest.csv.keyColumns) expect(list[i].replaceAll('""', '"')).toContain(o.cells[c]);
      expect(list[i]).toMatch(/,(\d+(\.\d+)?|no price)(,|$)/);
    });
  });

  it("holds no wallet and no market address", () => {
    expect(prompt).not.toMatch(/0x[0-9a-f]{6,}/i);
  });

  it("opens each assistant with text that fits its link, whole or pointing at the page", () => {
    for (const a of ASSISTANTS) {
      const { href, whole } = assistantLink(a, contest, SITE);
      expect(href.length).toBeLessThanOrEqual(a.maxUrl);
      expect(textIn(href)).toEqual(whole ? prompt : expect.stringContaining(`${SITE}${contestTextPath(id)}`));
    }
  });
});

describe("the live contests", () => {
  it("each have their outcomes, and what settles them", () => {
    expect(Object.keys(liveFileOutcomes(RAW)).sort()).toEqual([...live].sort());
    for (const id of live) expect(CONTEST_COPY[id].settles, id).toBeTruthy();
  });

  it("are asked in full by both links, at their real size", () => {
    const full: Record<string, string[]> = {
      round3: ORIGINALITY_R3_V3_MARKETS.map((m) => m.repo),
      "zcash-q4": ZCASH_ROUNDS["zcash-q4"].markets.map((m) => m.title),
    };
    for (const [id, names] of Object.entries(full)) {
      const [key] = contestCsvFormat(id)!.keyColumns;
      const contest = promptContest(id, names.map((n) => ({ cells: { [key]: n }, market: 0.123 })), AT)!;
      for (const a of ASSISTANTS) {
        const { href, whole } = assistantLink(a, contest, SITE);
        expect({ id, to: a.id, whole, length: href.length }).toMatchObject({ whole: true });
      }
    }
  });
});

it("sends a long contest to its page instead of cutting it", () => {
  const rows = Array.from({ length: 900 }, (_, i) => ({ cells: { repo: `organisation/repository-${i}` }, market: null }));
  const contest = promptContest("round3", rows, AT)!;
  for (const a of ASSISTANTS) {
    const { href, whole } = assistantLink(a, contest, SITE);
    expect(whole).toBe(false);
    expect(textIn(href)).toContain("https://deep.seer.pm/ai/round3.txt");
    expect(textIn(href)).toContain("the 900 repositories");
    expect(textIn(href)).toContain("If you cannot open it, say so and stop");
  }
});

it("ChatGPT's link only fills the box: ?q= would send by itself", () => {
  expect(ASSISTANTS.find((a) => a.id === "chatgpt")!.base).toBe("https://chatgpt.com/?prompt=");
});

describe("llms.txt", () => {
  it("lists every contest once, the open ones with their text page, and the guides", () => {
    const text = llmsText();
    expect(llmsContests().map((c) => c.id)).toEqual(tabs.map((c) => c.id));
    for (const c of tabs) {
      expect(text.includes(`${SITE}/ai/${c.id}.txt`), c.id).toBe(live.includes(c.id));
      expect(text).toContain(`[${c.label}]`);
    }
    expect(text).toContain(`${SITE}/guide/beginner.md`);
    expect(text).toContain(`${SITE}/guide/advanced.md`);
    expect(text).not.toMatch(/incorrect|withdraw|recover-positions/i);
  });
});
