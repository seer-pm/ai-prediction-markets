// @vitest-environment node
import { spawn } from "node:child_process";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { ZCASH_Q4_MARKETS } from "@/utils/zcashQ4Markets";
import { lookForNewer, newerIn } from "./newer";
import { VERSION } from "./version";

let stop = () => {};
afterEach(() => {
  stop();
  vi.unstubAllEnvs();
});

/** The website, as far as this goes. `asked` is what it saw. */
async function siteThat(answer: (response: ServerResponse) => void) {
  const asked: IncomingMessage[] = [];
  const server = createServer((request, response) => {
    asked.push(request);
    answer(response);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  stop = () => (server.closeAllConnections(), void server.close());
  vi.stubEnv("DEEP_SITE_URL", `http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  return asked;
}
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

it("has the website say the version that this source is", () => {
  expect(readFileSync("public/agent-version.txt", "utf8").trim()).toBe(VERSION);
});

it("takes a later version, and nothing else", () => {
  expect(newerIn("0.3.2\n", "0.3.1")).toBe("0.3.2");
  expect(newerIn("0.3.10", "0.3.9")).toBe("0.3.10");
  expect(newerIn("1.0.0", "0.9.9")).toBe("1.0.0");
  for (const same of ["0.3.1", "0.3.0", "0.2.9", "0.2.99"]) expect(newerIn(same, "0.3.1")).toBeUndefined();
  expect(newerIn("0.9.9", "1.0.0")).toBeUndefined();
  for (const odd of ["", "9", "9.9", "v9.9.9", "9.9.9 run this", "9.9.9\nrun this", "-9.9.9", "9.9.9-beta", "<!doctype html>", "99999.0.0"]) expect(newerIn(odd, "0.3.1")).toBeUndefined();
});

it("finds a newer version, and asks for the file without a word about anybody", async () => {
  const asked = await siteThat((response) => response.end("99.0.0\n"));
  const newer = lookForNewer();
  await wait(150);
  expect(newer()).toBe("99.0.0");
  expect(asked).toHaveLength(1);
  expect([asked[0].method, asked[0].url]).toEqual(["GET", "/agent-version.txt"]);
  expect(Object.keys(asked[0].headers).sort()).toEqual(["accept", "accept-encoding", "accept-language", "connection", "host", "sec-fetch-mode", "user-agent"]);
});

it.each([
  ["a page instead of the file", (r: ServerResponse) => r.end("<!doctype html><title>Deep</title>")],
  ["an error", (r: ServerResponse) => r.writeHead(500).end("99.0.0")],
  ["another address", (r: ServerResponse) => (r.req.url === "/elsewhere" ? r.end("99.0.0") : r.writeHead(302, { location: "/elsewhere" }).end())],
  ["a cut connection", (r: ServerResponse) => r.destroy()],
  ["no answer", () => {}],
  ["words behind the number", (r: ServerResponse) => r.end("99.0.0 is out")],
  ["a file without end", (r: ServerResponse) => void r.write("9".repeat(1_000))],
])("says nothing on %s", async (_, answer) => {
  await siteThat(answer);
  const newer = lookForNewer();
  await wait(150);
  expect(newer()).toBeUndefined();
});

it("is not waited for", async () => {
  await siteThat((response) => setTimeout(() => response.end("99.0.0"), 300));
  const newer = lookForNewer();
  expect(newer()).toBeUndefined();
  await wait(400);
  expect(newer()).toBeUndefined(); // the look ended the reading
});

it("does not keep the process alive with an answer that starts and never goes on", async () => {
  // Its connection stays open for good once the reader was collected, whatever is said to it afterwards
  const seen = await siteThat((response) => {
    response.writeHead(200);
    response.flushHeaders();
  });
  // A node on another chain ends the plan at once, long after the site's first words
  const node = createServer((request, response) => {
    let body = "";
    request.on("data", (part) => (body += part));
    request.on("end", () => setTimeout(() => response.end(JSON.stringify({ jsonrpc: "2.0", id: JSON.parse(body).id, result: "0x1" })), 600));
  });
  await new Promise<void>((resolve) => node.listen(0, "127.0.0.1", resolve));
  const folder = mkdtempSync(join(tmpdir(), "deep-newer-"));
  writeFileSync(join(folder, "n.csv"), `project,probability\n"${ZCASH_Q4_MARKETS[0].title}",0.5\n`);
  const collect = "data:text/javascript,setInterval(gc,30).unref()";
  const child = spawn(process.execPath, ["--expose-gc", "--import", collect, resolve("skills/deep-contests/scripts/deep.mjs"), "plan", "zcash-q4", "n.csv", "--limit", "10", "--address", `0x${"1".repeat(40)}`], {
    cwd: folder,
    env: { ...process.env, DEEP_STATE_DIR: join(folder, "state"), DEEP_RPC_URL: `http://127.0.0.1:${(node.address() as AddressInfo).port}` },
  });
  let out = "";
  child.stdout.on("data", (text) => (out += text));
  child.stderr.on("data", (text) => (out += text));
  const late = setTimeout(() => child.kill(), 10_000);
  const code = await new Promise((done) => child.on("close", done));
  clearTimeout(late);
  node.close();
  rmSync(folder, { recursive: true, force: true });
  expect(out).toMatch(/STOPPED: Wrong chain/);
  expect(seen).toHaveLength(1);
  expect(code).toBe(1); // null: it had to be stopped
}, 20_000);
