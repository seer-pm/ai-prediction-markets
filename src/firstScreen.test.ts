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

it("fetches the Ended contests page only for a visit that opens it", async () => {
  const out = await build({
    entryPoints: ["src/FirstScreen.tsx"],
    bundle: true,
    write: false,
    splitting: true,
    outdir: "out",
    metafile: true,
    format: "esm",
    packages: "external",
    alias: { "@": path.resolve("src") },
    logLevel: "silent",
  });
  const entry = Object.values(out.metafile.outputs).find((o) => o.entryPoint === "src/FirstScreen.tsx")!;
  // What the front page waits for: the entry and what it imports outright
  const needed = [entry, ...entry.imports.filter((i) => i.kind === "import-statement" && !i.external).map((i) => out.metafile.outputs[i.path])];
  const files = needed.flatMap((o) => Object.keys(o.inputs));
  expect(files).toContain("src/infofi/DeepIndexPage.tsx");
  expect(files).not.toContain("src/infofi/DeepEndedPage.tsx");
});
