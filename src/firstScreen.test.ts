// @vitest-environment node
import path from "node:path";
import { build } from "esbuild";
import { expect, it } from "vitest";

/**
 * The first screen is up before the app (src/Root.tsx), and stays quick only while nothing it
 * imports brings the wallet code or a contest panel along. One stray import would put them back in
 * the first file without anything looking wrong.
 */
it("the first screen imports no wallet or trading code", async () => {
  const out = await build({
    entryPoints: ["src/FirstScreen.tsx"],
    bundle: true,
    write: false,
    metafile: true,
    format: "esm",
    packages: "external",
    alias: { "@": path.resolve("src") },
    logLevel: "silent",
  });
  const files = Object.keys(out.metafile.inputs);
  const packages = new Set(
    Object.values(out.metafile.inputs).flatMap((i) => i.imports.filter((x) => x.external).map((x) => x.path)),
  );
  expect(files.filter((f) => /config\/wagmi|\/hooks\/|components\/(tabs|trade)|l2MarketOutcomes/.test(f))).toEqual([]);
  expect([...packages].filter((p) => /wagmi|@reown|@uniswap|@seer-pm\/(react|sdk)|^marked|lightweight/.test(p))).toEqual([]);
  expect(files).toContain("src/infofi/DeepIndexPage.tsx"); // it does draw the contests
});
