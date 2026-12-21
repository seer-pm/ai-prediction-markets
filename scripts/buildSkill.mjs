// Builds the skill's script: agent/cli.ts and everything it imports, as one file that needs only Node.
//
//   npm run build:skill            write skills/deep-contests/scripts/deep.mjs
//   npm run build:skill -- --check fail if that file is not what this source gives
//
// People run that file with a private key at hand, so it is not minified, and the same source with the
// same package-lock.json gives the same bytes on every computer: no dates, no absolute paths, LF only.
// The website's build runs the check, so the script can never lag behind the maths it shares with it.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const target = "skills/deep-contests/scripts/deep.mjs";

const result = await build({
  absWorkingDir: root,
  entryPoints: ["agent/cli.ts"],
  bundle: true,
  write: false,
  metafile: true,
  platform: "node",
  format: "esm",
  // The packages' modern builds where they have one: smaller, and unused parts drop out
  mainFields: ["module", "main"],
  target: "node20",
  charset: "utf8",
  legalComments: "inline",
  alias: { "@": "./src" },
  tsconfig: "tsconfig.agent.json",
  logLevel: "warning",
  outfile: target,
});

// The packages inside, with the exact versions the lock file pins
const packages = new Map();
for (const input of Object.keys(result.metafile.inputs)) {
  const match = /^(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//.exec(input);
  if (!match || packages.has(match[1])) continue;
  const { name, version } = JSON.parse(readFileSync(join(root, match[1], "package.json"), "utf8"));
  packages.set(match[1], `${name}@${version}`);
}
const header = `#!/usr/bin/env node
// Built from agent/ in github.com/seer-pm/ai-prediction-markets by "npm run build:skill". Do not edit.
// Contains: ${[...new Set(packages.values())].sort().join(", ")}
import { createRequire as __createRequire } from "node:module";
const require = __createRequire(import.meta.url); // for older packages that ask for Node's own modules
`;
const text = header + result.outputFiles[0].text.replace(/\r\n?/g, "\n");
const hash = createHash("sha256").update(text).digest("hex");

if (process.argv.includes("--check")) {
  let current = "";
  try {
    current = readFileSync(join(root, target), "utf8");
  } catch {
    // missing: reported below
  }
  if (current !== text) {
    console.error(`${target} is not what agent/ and src/ give now. Run "npm run build:skill" and commit the result.`);
    process.exit(1);
  }
  console.log(`build:skill: ${target} is up to date (sha256 ${hash})`);
} else {
  mkdirSync(join(root, dirname(target)), { recursive: true });
  writeFileSync(join(root, target), text);
  console.log(`build:skill: wrote ${target}, ${(text.length / 1024).toFixed(0)} KB, sha256 ${hash}`);
}
