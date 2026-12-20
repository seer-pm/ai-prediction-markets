import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "path";
import { nodePolyfills } from "vite-plugin-node-polyfills";
import { HOME, PAGES, SHARE_TAGS_SLOT, shareTags } from "./src/utils/shareMeta";

/**
 * Puts the share tags into index.html, and writes one copy per page with that page's own
 * (`contests/round3.html`). Netlify serves a file that exists before the redirect to index.html.
 */
function sharePages(): Plugin {
  const END = "<!-- /share-tags -->";
  let outDir = "dist";
  return {
    name: "share-pages",
    configResolved: (config) => {
      outDir = path.resolve(config.root, config.build.outDir);
    },
    transformIndexHtml: (html) => {
      if (!html.includes(SHARE_TAGS_SLOT)) throw new Error(`index.html has no ${SHARE_TAGS_SLOT}`);
      return html.replace(SHARE_TAGS_SLOT, () => `${SHARE_TAGS_SLOT}\n    ${shareTags(HOME)}\n    ${END}`);
    },
    writeBundle: () => {
      const html = readFileSync(path.join(outDir, "index.html"), "utf8");
      const start = html.indexOf(SHARE_TAGS_SLOT);
      const end = html.indexOf(END);
      if (start < 0 || end < 0) throw new Error("the built index.html lost its share tags");
      for (const page of PAGES) {
        const file = path.join(outDir, `${page.path}.html`);
        mkdirSync(path.dirname(file), { recursive: true });
        writeFileSync(file, `${html.slice(0, start)}${shareTags(page)}\n    ${html.slice(end + END.length).trimStart()}`);
      }
    },
  };
}

/**
 * The guides as the Markdown they are written in (/guide/beginner.md), for an AI or an agent: the
 * pages themselves are empty until their scripts run. /llms.txt links to them; it and each contest's
 * text come from netlify/functions/contest-text.ts.
 */
function guideMarkdown(): Plugin {
  let outDir = "dist";
  return {
    name: "guide-markdown",
    configResolved: (config) => {
      outDir = path.resolve(config.root, config.build.outDir);
    },
    writeBundle: () => {
      mkdirSync(path.join(outDir, "guide"), { recursive: true });
      for (const guide of ["beginner", "advanced"])
        writeFileSync(
          path.join(outDir, "guide", `${guide}.md`),
          readFileSync(path.resolve(__dirname, `src/content/guides/${guide}.md`), "utf8"),
        );
    },
  };
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss(), nodePolyfills(), sharePages(), guideMarkdown()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
      jsbi: path.resolve(__dirname, "./node_modules/jsbi/dist/jsbi-cjs.js"),
    },
  },

  preview: {
    port: 5173,
  },
});
