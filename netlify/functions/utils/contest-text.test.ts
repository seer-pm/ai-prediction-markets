/** The pages an AI reads: /llms.txt and /ai/<contest>.txt, with the prepared answer faked */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import raw from "@/infofi/live/__fixtures__/deep-raw-2026-12-10.json";
import { PROMPT_START } from "@/utils/contestPrompt";
import { TAB_CONTESTS, type Contest } from "@/utils/contests";
import contestText, { config } from "../contest-text";

const ORIGIN = "https://deep.example";
const get = async (path: string) => {
  const response = await contestText(new Request(ORIGIN + path));
  return { status: response.status, headers: response.headers, body: await response.text() };
};
const snapshot = vi.fn();

beforeEach(() => {
  snapshot.mockImplementation(async () => Response.json({ raw }));
  vi.stubGlobal("fetch", snapshot);
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  snapshot.mockReset();
});

describe("contest-text", () => {
  it("answers at the addresses the links use", () => {
    expect(config.path).toEqual(["/llms.txt", "/ai/:file"]);
  });

  it("gives every open contest as plain text, and says so for an ended one", async () => {
    for (const { id, finished } of TAB_CONTESTS as readonly Contest[]) {
      const { status, headers, body } = await get(`/ai/${id}.txt`);
      expect(status, id).toBe(200);
      expect(headers.get("content-type")).toBe("text/plain; charset=utf-8");
      expect(headers.get("netlify-cdn-cache-control")).toContain("max-age=300");
      if (finished) expect(body).toContain("This contest has ended");
      else expect(body.startsWith(PROMPT_START)).toBe(true);
    }
  });

  it("reads this site's own prepared answer, and only for an open contest", async () => {
    await get("/llms.txt");
    await get("/ai/octant.txt");
    expect(snapshot).not.toHaveBeenCalled();
    await get("/ai/zcash-q4.txt?anything=1");
    expect(snapshot.mock.calls.map(([url]) => url)).toEqual([expect.stringMatching(`^${ORIGIN}/.netlify/functions/get-deep-snapshot\\?v=\\d+$`)]);
  });

  it.each(["/ai/nope.txt", "/ai/round3", "/ai/round3-incorrect.txt", "/ai/..%2fround3.txt"])("%s is not found", async (path) => {
    const { status, headers } = await get(path);
    expect(status).toBe(404);
    expect(headers.get("cache-control")).toBe("no-store");
  });

  it.each([
    ["answers 500", async () => new Response("", { status: 500 })],
    ["cannot be reached", async () => Promise.reject(new Error("down"))],
    ["holds nothing", async () => Response.json({ raw: {} })],
  ])("says to try again, and keeps no copy, when the prepared answer %s", async (_, answer) => {
    snapshot.mockImplementation(answer);
    const { status, headers, body } = await get("/ai/zcash-q4.txt");
    expect(status).toBe(503);
    expect(headers.get("cache-control")).toBe("no-store");
    expect(headers.get("netlify-cdn-cache-control")).toBeNull();
    expect(body).toContain("Try again");
  });
});
