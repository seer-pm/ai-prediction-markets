import { describe, expect, it } from "vitest";
import leodex from "../../content/zcash-q4/leodex.json";
import blst from "../../content/round3/supranational-blst.json";
import { DEEP_CONTESTS, type Contest } from "@/utils/contests";
import { itemSharePage } from "@/utils/shareMeta";
import { hasItemPage, itemPageOf } from "./content";
import { ITEM_CONTESTS } from "./contests";
import { itemSlug } from "./slug";
import type { ItemContent } from "./types";
import { checkItem, sameSlugs, sameTexts } from "./validate";

const FILES = import.meta.glob<ItemContent>("/content/*/*.json", { import: "default", eager: true });
const TODAY = new Date().toISOString().slice(0, 10);
const LEODEX = { contestId: "zcash-q4", slug: "leodex" };
const BLST = { contestId: "round3", slug: "supranational-blst" };

/** What is wrong with a good file after one change to it */
const after = (file: typeof LEODEX, good: unknown, change: (item: ItemContent) => void) => {
  const item = structuredClone(good) as ItemContent;
  change(item);
  return checkItem(file, item, ITEM_CONTESTS[file.contestId], TODAY).join("\n");
};

describe("the content files", () => {
  it.each(Object.keys(FILES))("%s keeps every rule", (path) => {
    const [, , contestId, name] = path.split("/");
    expect(checkItem({ contestId, slug: name.replace(".json", "") }, FILES[path], ITEM_CONTESTS[contestId], TODAY)).toEqual([]);
  });

  it.each(Object.keys(FILES))("%s makes a link preview short enough to be shown whole", (path) => {
    const [, , contestId, name] = path.split("/");
    const { item, summary } = FILES[path];
    const page = itemSharePage(contestId, name.replace(".json", ""), item, summary.text);
    expect(page.path).toBe(itemPageOf(contestId, item));
    expect(page.description.length).toBeLessThanOrEqual(160);
    expect(page.title.startsWith(item)).toBe(true);
  });
});

describe("the contests with item pages", () => {
  it.each(Object.keys(ITEM_CONTESTS))("%s is a contest of the site, and no two items share an address", (id) => {
    const contest = (DEEP_CONTESTS as readonly Contest[]).find((c) => c.id === id);
    expect(contest).toBeDefined();
    expect(contest!.incorrect).toBeFalsy();
    expect(sameSlugs(ITEM_CONTESTS[id])).toEqual([]);
  });

  it("gives an item without a file no page", () => {
    expect(itemPageOf("zcash-q4", "LeoDex")).toBe("/contests/zcash-q4/leodex");
    expect(itemPageOf("zcash-q4", "No such proposal")).toBeUndefined();
    expect(itemPageOf("round3", "LeoDex")).toBeUndefined();
    expect(itemPageOf("zcash", "LeoDex")).toBeUndefined();
    expect(hasItemPage("constructor", "name")).toBe(false);
    expect(itemSlug("Zcash: Café & Co.")).toBe("zcash-cafe-co");
  });
});

describe("Round 3", () => {
  it("has a page for every repository", () => {
    expect(ITEM_CONTESTS.round3.items.filter((item) => !itemPageOf("round3", item))).toEqual([]);
  });
});

describe("Zcash Grants Round 2", () => {
  const pages = Object.entries(FILES).flatMap(([path, item]) => (path.startsWith("/content/zcash-q4/") ? [item] : []));

  it("has a page for every proposal", () => {
    expect(ITEM_CONTESTS["zcash-q4"].items.filter((item) => !itemPageOf("zcash-q4", item))).toEqual([]);
  });

  it("gives the official outcome of each: 11 of 55 approved, for $1,771,880", () => {
    const approved = pages.filter((item) => item.decision!.approved);
    expect(approved).toHaveLength(11);
    expect(approved.reduce((sum, { item }) => sum + ITEM_CONTESTS["zcash-q4"].askedUsd![item], 0)).toBe(1_771_880);
    for (const { decision } of pages) expect(decision!.title).toBe(decision!.approved ? "Coinholders approved it" : "Coinholders did not approve it");
  });
});

describe("the check refuses", () => {
  it("nothing in the two files the cases below start from", () => {
    expect(after(LEODEX, leodex, () => {})).toBe("");
    expect(after(BLST, blst, () => {})).toBe("");
  });

  it.each<[string, (item: ItemContent) => void, RegExp]>([
    ["a claim without a source", (i) => (i.for[0].sources = []), /for\[0\]: has no source/],
    ["a source that is not listed", (i) => (i.against[1].sources = ["nowhere"]), /names the source "nowhere"/],
    ["a source no claim uses", (i) => (i.sources.more = { title: "More", url: "https://example.org", read: TODAY }), /sources.more: no claim uses it/],
    ["amounts that don't add up", (i) => (i.parts[0].usd = 7000), /add up to \$39000, but \$40000 was asked for/],
    ["one line as a split", (i) => (i.parts = [{ ...i.parts[0], usd: 40000 }]), /one line is no split/],
    ["a part without an amount", (i) => delete i.parts[0].usd, /parts\[0\]: needs an amount/],
    ["a name the contest does not have", (i) => (i.item = "Leodex"), /"Leodex" is not an item of zcash-q4/],
    ["a text that is too long", (i) => (i.for[1].text = `${"word ".repeat(40)}end.`), /for\[1\]: 204 characters, at most 125/],
    ["a side with one point", (i) => i.against.splice(1), /against: has 1 points/],
    ["a missing fact", (i) => delete i.facts.replies, /facts.replies: has no text/],
    ["a fact the kind does not have", (i) => (i.facts.price = { value: "22.4%", sources: ["application"] }), /facts.price: this kind of page has no such fact/],
    ["a guess", (i) => (i.for[0].text = "It is probably the largest one."), /"probably" is an opinion/],
    ["a day that has not come", (i) => (i.sources.application.read = "2999-01-01"), /has not come yet/],
    ["a link that is not https", (i) => (i.sources.application.url = "javascript:alert(1)"), /needs an https address/],
  ])("%s", (_name, change, problem) => {
    expect(after(LEODEX, leodex, (item) => void change(item))).toMatch(problem);
  });

  it("a file on a branch, which can change under the claim", () => {
    expect(after(BLST, blst, (i) => (i.sources.readme.url = "https://github.com/supranational/blst/blob/master/README.md"))).toMatch(/at a full commit id/);
  });

  it("a sentence that another page has already, with only the names and figures changed", () => {
    const page = (name: string, text: string) => ({ name, item: { for: [{ text, sources: [] }], against: [], parts: [] } as unknown as ItemContent });
    expect(sameTexts([page("a", "It serves more than 20 networks from its own list of chains."), page("b", "It serves more than 30 networks from its own list of chains.")])).toHaveLength(1);
    expect(sameTexts([page("a", "It serves more than 20 networks from its own list of chains."), page("b", "Its parser is written by hand, without a generator.")])).toEqual([]);
    expect(sameTexts(Object.entries(FILES).map(([name, item]) => ({ name, item })))).toEqual([]);
  });

  it("facts in a form of their own", () => {
    expect(after(BLST, blst, (i) => (i.facts.lastScore.value = "0.99"))).toMatch(/must be written like "70%"/);
    expect(after(LEODEX, leodex, (i) => (i.facts.workDone.value = "3 months"))).toMatch(/must be written like "Sep to Nov 2026"/);
    expect(after(LEODEX, leodex, (i) => (i.facts.replies.value = "Two"))).toMatch(/must be written like "None"/);
    expect(after(BLST, blst, (i) => (i.facts.started.value = "2020"))).toMatch(/must be written like "June 2020"/);
  });

  it("an amount without a split, unless the page says how it was reached", () => {
    expect(after(LEODEX, leodex, (i) => (i.parts = []))).toMatch(/add up to \$0/);
    expect(after(LEODEX, leodex, (i) => Object.assign(i, { parts: [], partsNote: { text: "It asks for one sum.", sources: ["application"] } }))).toBe("");
    expect(after(LEODEX, leodex, (i) => Object.assign(i, { parts: [], partsNote: { text: "It asks for one sum.", sources: [] } }))).toMatch(/partsNote: has no source/);
    expect(after(BLST, blst, (i) => (i.partsNote = { text: "It asks for one sum.", sources: ["readme"] }))).toMatch(/only for amounts of money/);
  });

  it("a file under another item's name, or of a contest without an entry", () => {
    expect(checkItem({ contestId: "round3", slug: "blst" }, blst, ITEM_CONTESTS.round3, TODAY).join()).toMatch(/must be called supranational-blst\.json/);
    expect(checkItem({ contestId: "new", slug: "x" }, blst, undefined, TODAY).join()).toMatch(/no entry in src\/items\/contests\.ts/);
  });
});
