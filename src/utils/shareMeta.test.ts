import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { GUIDES } from "@/components/pages/guides";
import { CONTEST_COPY } from "./contestCopy";
import { TAB_CONTESTS } from "./contests";
import { HOME, PAGES, PICTURE, SHARE_TAGS_SLOT, shareTags } from "./shareMeta";
import { viewFromPath } from "./views";

const page = (path: string) => PAGES.find((p) => p.path === path);

describe("share previews", () => {
  it("name every contest as the app does", () => {
    const listed = PAGES.filter((p) => p.path.startsWith("/contests/")).map((p) => p.path.slice("/contests/".length));
    expect(listed.sort()).toEqual(TAB_CONTESTS.map((c) => c.id as string).sort());
    for (const { id, label } of TAB_CONTESTS) {
      expect(page(`/contests/${id}`)?.title).toBe(`${label} · Deep by Seer`);
      expect(page(`/contests/${id}`)?.description).toContain(CONTEST_COPY[id].question);
    }
  });

  it("cover every guide, and only pages the app has", () => {
    for (const [slug, { title }] of Object.entries(GUIDES)) {
      expect(page(`/guide/${slug}`)?.title).toBe(`${title} · Deep by Seer`);
    }
    for (const { path } of PAGES) expect(viewFromPath(path)).not.toBe("contests"); // the fallback
  });

  it("stay within what the apps show, and never name the unlisted pages", () => {
    for (const p of [HOME, ...PAGES]) expect(p.description.length).toBeLessThanOrEqual(160);
    expect(JSON.stringify(PAGES)).not.toMatch(/round3-withdraw|recover|incorrect/i);
  });

  it("use a 1200x630 picture that exists, and escape the text", () => {
    const file = `public${PICTURE}`;
    expect(existsSync(file)).toBe(true);
    const png = readFileSync(file);
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 630]);
    expect(shareTags({ path: "/", title: 'a "b" <c>', description: "d & e" })).toContain("a &quot;b&quot; &lt;c>");
    expect(readFileSync("index.html", "utf8")).toContain(SHARE_TAGS_SLOT);
  });
});
