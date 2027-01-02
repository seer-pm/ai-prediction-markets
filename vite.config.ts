import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "path";
import { nodePolyfills } from "vite-plugin-node-polyfills";
import { HOME, itemSharePage, PAGES, SHARE_TAGS_SLOT, shareTags, type SharedPage } from "./src/utils/shareMeta";

/** The items' own pages: one per file in `content/<contest>/` */
function itemPages(root: string): SharedPage[] {
  const content = path.join(root, "content");
  return readdirSync(content, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .flatMap(({ name: contestId }) =>
      readdirSync(path.join(content, contestId)).map((file) => {
        const { item, summary } = JSON.parse(readFileSync(path.join(content, contestId, file), "utf8"));
        return itemSharePage(contestId, path.basename(file, ".json"), item, summary.text);
      }),
    );
}

/**
 * Puts the share tags into index.html, and writes one copy per page with that page's own
 * (`contests/round3.html`). Netlify serves a file that exists before the redirect to index.html.
 */
function sharePages(): Plugin {
  const END = "<!-- /share-tags -->";
  let outDir = "dist";
  let root = ".";
  return {
    name: "share-pages",
    configResolved: (config) => {
      root = config.root;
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
      for (const page of [...PAGES, ...itemPages(root)]) {
        const file = path.join(outDir, `${page.path}.html`);
        mkdirSync(path.dirname(file), { recursive: true });
        writeFileSync(file, `${html.slice(0, start)}${shareTags(page)}\n    ${html.slice(end + END.length).trimStart()}`);
      }
    },
  };
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss(), nodePolyfills(), sharePages()],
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
