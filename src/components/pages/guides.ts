import { Marked, Renderer } from "marked";
import advanced from "@/content/guides/advanced.md?raw";
import beginner from "@/content/guides/beginner.md?raw";

/*
  The user guides: Markdown in src/content/guides, rendered to HTML here and drawn by GuidePage in
  the InfoFi prose style (`.dp-guide` in src/infofi/deep-app.css). To change a guide, edit its .md
  file; screenshots live in public/guide/. See src/content/guides/README.md for the authoring rules.
*/
export const GUIDES = {
  beginner: { title: "Beginner guide", source: beginner },
  advanced: { title: "Advanced guide", source: advanced },
} as const;

export type GuideSlug = keyof typeof GUIDES;

export const isGuideSlug = (slug: string | null): slug is GuideSlug =>
  !!slug && Object.prototype.hasOwnProperty.call(GUIDES, slug);

/** The id a heading gets: `## Common questions` is `#common-questions`. */
export const slugify = (text: string) =>
  text
    .toLowerCase()
    .replace(/<[^>]+>/g, "")
    .replace(/&[a-z]+;|&#\d+;/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

const escapeAttr = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

const renderer = new Renderer();
// Headings get ids, so a section can be linked (/guide/beginner#common-questions)
renderer.heading = (text, depth, raw) => `<h${depth} id="${slugify(raw)}">${text}</h${depth}>\n`;
// Links that leave Deep open in a new tab, with ↗; in-app links (/run, /guide/advanced#…) stay in the tab
renderer.link = (href, title, text) => {
  const external = /^https?:\/\//.test(href);
  return `<a href="${escapeAttr(href)}"${title ? ` title="${escapeAttr(title)}"` : ""}${
    external ? ' target="_blank" rel="noopener noreferrer"' : ""
  }>${text}${external ? " ↗" : ""}</a>`;
};
// ![alt](/guide/x.png "=440") draws the picture at most 440px wide (for small dialogs); any other title is a tooltip
renderer.image = (href, title, text) => {
  const width = title?.match(/^=(\d+)$/)?.[1];
  const tip = title && !width ? ` title="${escapeAttr(title)}"` : "";
  const size = width ? ` style="width:${width}px"` : "";
  return `<img src="${escapeAttr(href)}" alt="${escapeAttr(text)}"${tip}${size} loading="lazy">`;
};
// Tables scroll sideways on a phone instead of widening the page
renderer.table = (header, body) =>
  `<div class="ef-table-wrap"><table class="ef-table"><thead>${header}</thead><tbody>${body}</tbody></table></div>\n`;

const markdown = new Marked({ renderer, gfm: true });

/** A guide as HTML. Exported for the test that checks every link and picture. */
export const renderGuide = (slug: GuideSlug) => markdown.parse(GUIDES[slug].source, { async: false }) as string;

