// @vitest-environment node
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { readFileSync } from "node:fs";
import { afterEach, expect, it, vi } from "vitest";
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
