// @vitest-environment node
/** The Run page's list of agent contests is the script's own, and brings none of the script along */
import { build } from "esbuild";
import path from "path";
import { describe, expect, it } from "vitest";
import { CONTESTS } from "../../agent/contests";
import {
  agentCanJoin,
  agentOpenContests,
  agentRequest,
  firstRunContest,
  runWayFor,
  runWayIn,
  SKILL_INSTALL,
  SKILL_INSTALL_ALONE,
  SKILL_SOURCE_URL,
} from "./agentContests";
import readme from "../../README.md?raw";
import skill from "../../skills/deep-contests/SKILL.md?raw";

const OPEN = Date.parse("2026-12-21T12:00:00Z");
const [zcash] = CONTESTS;

describe("which contests an agent can join", () => {
  it("opens the agent's way for a contest of the script, the upload for any other", () => {
    expect(runWayFor("zcash-q4", null, OPEN)).toBe("agent");
    expect(runWayFor("round3", null, OPEN)).toBe("csv");
    expect(runWayFor(undefined, null, OPEN)).toBe("csv");
    // What the address asks for wins
    expect(runWayFor("zcash-q4", "csv", OPEN)).toBe("csv");
    expect(runWayFor("round3", "agent", OPEN)).toBe("agent");
  });

  it("stops at the closing time, to the second, as the script does", () => {
    const closes = Date.parse(zcash.closes);
    expect(agentCanJoin(zcash.id, closes - 1000)).toBe(true);
    expect(agentCanJoin(zcash.id, closes)).toBe(false);
    expect(runWayFor(zcash.id, null, closes)).toBe("csv");
    expect(agentOpenContests(closes)).toEqual([]);
  });

  it("a bare /run opens a contest the agent can join, or the first open one when there is none", () => {
    expect(firstRunContest(OPEN)).toBe("zcash-q4");
    expect(firstRunContest(Date.parse(zcash.closes))).toBe("round3");
  });

  it("reads only the two ways from an address", () => {
    expect(runWayIn("?id=zcash-q4&with=csv")).toBe("csv");
    expect(runWayIn("?with=agent")).toBe("agent");
    expect(runWayIn("?with=claude")).toBeNull();
    expect(runWayIn("")).toBeNull();
  });
});

describe("the texts to copy", () => {
  it("the install command is the README's, word for word", () => {
    expect(readme.split(/\r?\n/)).toContain(SKILL_INSTALL);
    expect(readme.replace(/\s+/g, " ")).toContain(SKILL_INSTALL_ALONE);
    expect(SKILL_SOURCE_URL.endsWith("/skills/deep-contests")).toBe(true);
    expect(skill).toMatch(/^name: deep-contests$/m);
  });

  it("the request names the contest and leaves every number to the person", () => {
    const text = agentRequest(zcash, "Zcash · Grants Round 2");
    expect(text).toContain("deep-contests skill");
    expect(text).toContain("contest zcash-q4 (Zcash · Grants Round 2)");
    expect(text).toMatch(/only after I say yes/);
    // No number outside the contest's own name and the [brackets]
    const own = text.replace("zcash-q4 (Zcash · Grants Round 2)", "").replace(/\[[^\]]*\]/g, "");
    expect(own).not.toMatch(/\d/);
    expect(text).not.toMatch(/key/i);
    // Another kind of contest does not ask for a probability
    expect(agentRequest({ ...zcash, shape: "nested" }, "X")).not.toMatch(/probability/);
  });
});

it("brings only data into the site: no agent code, no package, no Node module", async () => {
  const root = path.resolve(__dirname, "../..");
  const filesOf = async (entry: string) => {
    const { metafile } = await build({
      absWorkingDir: root,
      entryPoints: [entry],
      bundle: true,
      write: false,
      metafile: true,
      platform: "browser",
      format: "esm",
      alias: { "@": "./src" },
      external: ["node:*"],
      logLevel: "silent",
    });
    expect(Object.values(metafile.inputs).flatMap((file) => file.imports).filter((i) => i.path.startsWith("node:"))).toEqual([]);
    return Object.keys(metafile.inputs);
  };
  // Beside the site's own list of contests, which it had already
  const before = new Set(await filesOf("src/utils/contests.ts"));
  const added = (await filesOf("src/utils/agentContests.ts")).filter((file) => !before.has(file));
  expect(added.sort()).toEqual(["agent/contests.ts", "src/utils/agentContests.ts", "src/utils/contestPools.ts"]);
}, 30_000);
