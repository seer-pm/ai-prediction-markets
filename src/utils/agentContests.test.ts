// @vitest-environment node
/** The Run page's list of agent contests is the script's own, and brings none of the script along */
import { build } from "esbuild";
import path from "path";
import { describe, expect, it, vi } from "vitest";
import { CONTESTS } from "../../agent/contests";
import {
  agentCanJoin,
  agentMessage,
  agentOpenContests,
  firstRunContest,
  runWayFor,
  runWayIn,
  SKILL_INSTALL,
} from "./agentContests";
import readme from "../../README.md?raw";
import advanced from "@/content/guides/advanced.md?raw";
import skill from "../../skills/deep-contests/SKILL.md?raw";

vi.mock("@/utils/contests", async (original) => (await import("@/test/grantsRoundOpen")).grantsRoundOpen(await original()));

const OPEN = Date.parse("2026-12-21T12:00:00Z");
const [zcash, round3] = CONTESTS;
const CLOSES = Date.parse(zcash.closes!);

describe("which contests an agent can join", () => {
  it("opens the agent's way for a contest of the script, the upload for any other", () => {
    expect(runWayFor("zcash-q4", null, OPEN)).toBe("agent");
    expect(runWayFor("round3", null, OPEN)).toBe("agent");
    expect(runWayFor("octant", null, OPEN)).toBe("csv");
    expect(runWayFor(undefined, null, OPEN)).toBe("csv");
    // What the address asks for wins
    expect(runWayFor("zcash-q4", "csv", OPEN)).toBe("csv");
    expect(runWayFor("round3", "csv", OPEN)).toBe("csv");
    expect(runWayFor("octant", "agent", OPEN)).toBe("agent");
  });

  it("stops at the closing time, to the second, as the script does", () => {
    expect(agentCanJoin(zcash.id, CLOSES - 1000)).toBe(true);
    expect(agentCanJoin(zcash.id, CLOSES)).toBe(false);
    expect(runWayFor(zcash.id, null, CLOSES)).toBe("csv");
    // Round 3 has no known date: the site takes it off when it marks the contest finished
    expect(round3.closes).toBeUndefined();
    expect(agentOpenContests(CLOSES).map(({ id }) => id)).toEqual(["round3"]);
  });

  it("a bare /run opens a contest the agent can join, or the first open one when there is none", () => {
    expect(firstRunContest(OPEN)).toBe("zcash-q4");
    expect(firstRunContest(CLOSES)).toBe("round3");
  });

  it("reads only the two ways from an address", () => {
    expect(runWayIn("?id=zcash-q4&with=csv")).toBe("csv");
    expect(runWayIn("?with=agent")).toBe("agent");
    expect(runWayIn("?with=claude")).toBeNull();
    expect(runWayIn("")).toBeNull();
  });
});

describe("the message to copy", () => {
  it("installs with the README's command, word for word, and never stops to ask", () => {
    expect(readme.split(/\r?\n/)).toContain(SKILL_INSTALL);
    expect(advanced.split(/\r?\n/)).toContain(SKILL_INSTALL);
    expect(agentMessage(zcash, "X")).toContain(`\`${SKILL_INSTALL} --yes\``);
    expect(skill).toMatch(/^name: deep-contests$/m);
  });

  it("names the contest, leaves every number to the person, and waits for a yes", () => {
    const text = agentMessage(zcash, "Zcash · Grants Round 2");
    expect(text).toContain('the contest "Zcash · Grants Round 2" (deep.seer.pm/contests/zcash-q4)');
    expect(text).toMatch(/Trade only after I say yes\.$/);
    expect(text).toMatch(/Before I send money, tell me how I get it out again/);
    expect(text).toMatch(/Never show me its secret key or ask me for it/);
    // No number outside the contest's own name, and nothing left to fill in
    expect(text.replace("Zcash · Grants Round 2", "").replace("zcash-q4", "")).not.toMatch(/\d|\[/);
    // Where the money goes back to is asked before there is any
    expect(text).toMatch(/ask me for the address of my own wallet.*read it back to me/);
    // Another kind of contest does not ask how likely
    expect(agentMessage(round3, "X")).toMatch(/- How original is each one's work, in percent\?/);
    expect(agentMessage(round3, "X")).not.toMatch(/likely/);
    expect(agentMessage({ ...zcash, shape: "another" }, "X")).not.toMatch(/likely|percent/);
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
