import { cleanup, render, screen } from "@testing-library/react";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { contestIdFromPath, guideSlugFromPath, SETTLEMENT_GUIDE_PATH, viewFromPath } from "@/utils/views";
import { DEEP_CONTESTS } from "@/utils/contests";
import { GuidePage } from "./GuidePage";
import { GUIDES, isGuideSlug, renderGuide, type GuideSlug } from "./guides";

const SLUGS = Object.keys(GUIDES) as GuideSlug[];
const PUBLIC = path.resolve(__dirname, "../../../public");

/** Every href / src in a guide's HTML, read through the DOM so entities are decoded */
function attrs(slug: GuideSlug) {
  const doc = new DOMParser().parseFromString(renderGuide(slug), "text/html");
  return {
    doc,
    links: [...doc.querySelectorAll("a")].map((a) => ({ href: a.getAttribute("href")!, target: a.getAttribute("target") })),
    images: [...doc.querySelectorAll("img")].map((i) => i.getAttribute("src")!),
  };
}

/** The ids a guide's headings get */
const anchorsOf = (slug: GuideSlug) => new Set([...attrs(slug).doc.querySelectorAll("[id]")].map((e) => e.id));

/** Whether an in-app path (no origin) leads to a real page, and its #section exists */
function checkInApp(href: string, from: GuideSlug): string | null {
  const [pathAndQuery, hash] = href.split("#");
  const pathname = pathAndQuery.split("?")[0] || null;
  let target: GuideSlug | null = from;
  if (pathname) {
    const view = viewFromPath(pathname);
    if (view === "contests" && pathname !== "/") return `${href}: no such page`;
    if (view === "markets") {
      const id = contestIdFromPath(pathname);
      if (id && !DEEP_CONTESTS.some((c) => c.id === id)) return `${href}: no contest "${id}"`;
    }
    if (view === "guide") {
      const slug = guideSlugFromPath(pathname);
      if (!isGuideSlug(slug)) return `${href}: no guide "${slug}"`;
      target = slug;
    } else target = null;
  }
  if (hash && (!target || !anchorsOf(target).has(hash))) return `${href}: no section "#${hash}"`;
  return null;
}

afterEach(cleanup);

describe("user guides", () => {
  it.each(SLUGS)("%s renders with its title", (slug) => {
    render(<GuidePage slug={slug} active={false} />);
    expect(screen.getByRole("heading", { level: 1, name: GUIDES[slug].title })).toBeTruthy();
    expect(screen.getByRole("navigation", { name: "Guides" })).toBeTruthy();
  });

  it("an unknown guide says so instead of drawing nothing", () => {
    render(<GuidePage slug="nope" active={false} />);
    expect(screen.getByRole("heading", { level: 1, name: "No guide here" })).toBeTruthy();
  });

  it.each(SLUGS)("%s: every in-app link and #section exists", (slug) => {
    const broken = attrs(slug)
      .links.filter((l) => !/^https?:\/\//.test(l.href))
      .map((l) => checkInApp(l.href, slug))
      .filter(Boolean);
    expect(broken).toEqual([]);
  });

  it.each(SLUGS)("%s: links that leave Deep open in a new tab, in-app links do not", (slug) => {
    for (const l of attrs(slug).links) {
      expect([l.href, l.target]).toEqual([l.href, /^https?:\/\//.test(l.href) ? "_blank" : null]);
    }
  });

  it.each(SLUGS)("%s: every picture is in public/", (slug) => {
    const missing = attrs(slug).images.filter((src) => !src.startsWith("/") || !fs.existsSync(path.join(PUBLIC, src)));
    expect(missing).toEqual([]);
  });

  it("deep.js's guide link points at a section that exists, and no GitBook link is left", () => {
    expect(checkInApp(SETTLEMENT_GUIDE_PATH, "beginner")).toBeNull();
    for (const slug of SLUGS) expect(GUIDES[slug].source).not.toMatch(/gitbook/i);
  });

  it("/guide paths route to the guide view", () => {
    expect(viewFromPath("/guide/advanced")).toBe("guide");
    expect(viewFromPath("/Guide/Beginner/")).toBe("guide");
    expect(guideSlugFromPath("/guide")).toBe("beginner");
    expect(guideSlugFromPath("/guide/advanced")).toBe("advanced");
    expect(viewFromPath("/guide/a/b")).toBe("contests");
  });
});
