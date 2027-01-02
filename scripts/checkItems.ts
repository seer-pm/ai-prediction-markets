/**
 * Checks the item pages' content files (content/README.md says how to write one).
 *
 *   npm run check:items                       every file, and every source link
 *   npm run check:items -- round3/foundry     only the files whose path has this in it
 *   npm run check:items -- --offline          without the links
 *
 * Exits with 1 when a file breaks a rule of src/items/validate.ts or a link is dead. A site that refuses
 * the question (a login, a limit, no answer) is listed as "open it yourself": that is no dead link.
 */
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { ITEM_CONTESTS } from "../src/items/contests";
import type { ItemContent } from "../src/items/types";
import { checkItem, sameSlugs, sameTexts } from "../src/items/validate";

const args = process.argv.slice(2);
const isOffline = args.includes("--offline");
const only = args.filter((arg) => !arg.startsWith("--")).map((arg) => arg.replaceAll("\\", "/").toLowerCase());

const today = new Date().toISOString().slice(0, 10);
const files = readdirSync("content", { recursive: true, encoding: "utf8" })
  .map((file) => file.replaceAll("\\", "/"))
  .filter((file) => file.endsWith(".json") && (!only.length || only.some((part) => file.toLowerCase().includes(part))));

const problems: string[] = [];
const links = new Map<string, string[]>();
const read: { name: string; item: ItemContent }[] = [];
for (const [id, contest] of Object.entries(ITEM_CONTESTS)) problems.push(...sameSlugs(contest).map((text) => `${id}: ${text}`));
for (const file of files) {
  let item: ItemContent;
  try {
    item = JSON.parse(readFileSync(join("content", file), "utf8"));
  } catch (error) {
    problems.push(`${file}: cannot be read (${(error as Error).message})`);
    continue;
  }
  read.push({ name: file, item });
  const contestId = dirname(file);
  problems.push(
    ...checkItem({ contestId, slug: basename(file, ".json") }, item, ITEM_CONTESTS[contestId], today).map((text) => `${file}: ${text}`),
  );
  for (const { url } of Object.values(item.sources ?? {})) links.set(url, [...(links.get(url) ?? []), file]);
}
problems.push(...sameTexts(read));
const short = read.filter(({ item }) => item.for?.length === 2 || item.against?.length === 2).map(({ name }) => name);
if (short.length) console.log(`Two points on a side, is there honestly no third? ${short.join(", ")}`);
if (!files.length) problems.push(only.length ? `no content file has "${only.join('" or "')}" in its path` : "no content files");

/** "ok", "dead", or why it could not be told */
async function ask(url: string): Promise<string> {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(15_000), headers: { "user-agent": "Mozilla/5.0 (link check)" } });
    await response.body?.cancel();
    if (response.ok) return "ok";
    return response.status === 404 || response.status === 410 ? "dead" : `answered ${response.status}`;
  } catch (error) {
    return (error as Error).name === "TimeoutError" ? "no answer in 15 s" : `no answer (${((error as Error).cause as Error)?.message ?? (error as Error).message})`;
  }
}

/**
 * Files, folders and commits on GitHub, a hundred in one question to its API. Its pages refuse a long row of questions.
 * Needs the "gh" program, signed in. Without it the links stay in the list and are asked one by one.
 */
function askGitHub(urls: string[]): Map<string, "ok" | "dead"> {
  const answers = new Map<string, "ok" | "dead">();
  const files = urls.flatMap((url) => {
    const [, owner, name, , commit, path] = /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/(blob|tree|commit)\/([0-9a-f]{40})(?:\/([^#?]+))?/.exec(url) ?? [];
    return commit ? [{ url, repo: `${owner}/${name}`, at: path ? `${commit}:${decodeURIComponent(path).replace(/\/$/, "")}` : commit }] : [];
  });
  files.sort((a, b) => a.repo.localeCompare(b.repo));
  for (let i = 0; i < files.length; i += 100) {
    const repos = [...Map.groupBy(files.slice(i, i + 100), ({ repo }) => repo)];
    const query = repos.map(([repo, its], r) => {
      const [owner, name] = repo.split("/");
      return `r${r}: repository(owner: "${owner}", name: "${name}") { ${its.map(({ at }, f) => `f${f}: object(expression: ${JSON.stringify(at)}) { __typename }`).join(" ")} }`;
    });
    const { stdout } = spawnSync("gh", ["api", "graphql", "--input", "-"], { input: JSON.stringify({ query: `{ ${query.join("\n")} }` }), encoding: "utf8", timeout: 60_000 });
    let data: Record<string, Record<string, object | null> | null> | undefined;
    try {
      data = JSON.parse(stdout).data;
    } catch {
      // No answer: these links are asked one by one
    }
    if (!data) break;
    for (const [r, [, its]] of repos.entries()) for (const [f, { url }] of its.entries()) answers.set(url, data[`r${r}`]?.[`f${f}`] ? "ok" : "dead");
  }
  return answers;
}

const unsure: string[] = [];
if (!isOffline) {
  const known = askGitHub([...links.keys()]);
  for (const [url, answer] of known) if (answer === "dead") problems.push(`${links.get(url)!.join(", ")}: dead link ${url}`);
  // One site at a time gets one question at a time, and none after it refused
  const asked = [...links.keys()].filter((url) => !known.has(url));
  const bySite = Map.groupBy(asked, (url) => {
    try {
      return new URL(url).host;
    } catch {
      return "";
    }
  });
  await Promise.all(
    [...bySite].map(async ([site, urls]) => {
      let refused = "";
      for (const url of site ? urls : []) {
        const answer = refused || (await ask(url));
        if (answer === "dead") problems.push(`${links.get(url)!.join(", ")}: dead link ${url}`);
        else if (answer !== "ok") unsure.push(`${url} (${answer})`);
        if (/ (403|429)$/.test(answer)) refused = `not asked: ${site} ${answer.replace("answered", "refused with")}`;
        if (!refused) await new Promise((resolve) => setTimeout(resolve, 400));
      }
    }),
  );
}

if (unsure.length) console.log(`Could not be checked, open them yourself:\n  ${unsure.join("\n  ")}`);
if (problems.length) {
  console.error(`${problems.length} to fix:\n  ${problems.join("\n  ")}`);
  process.exitCode = 1;
} else console.log(`${files.length} files right${isOffline ? "" : `, ${links.size - unsure.length} of ${links.size} links answer`}.`);
