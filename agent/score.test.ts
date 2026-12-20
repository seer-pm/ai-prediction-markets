// @vitest-environment node
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { verifyMessage } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { ZCASH_Q4_MARKETS } from "@/utils/zcashQ4Markets";
import { CONTESTS } from "./contests";

/**
 * The script against the site's own endpoint, run here: only its storage and its node are stand-ins.
 * Nothing in this file can reach deep.seer.pm.
 */
const store = vi.hoisted(() => ({ written: [] as unknown[] }));
vi.mock("../netlify/functions/utils/pnl/config", () => ({ getPublicClientByChainId: () => ({ verifyMessage }) }));
vi.mock("../netlify/functions/utils/executorOwners", () => ({
  readOwnerMap: async () => new Map(),
  canonicalAddress: (address: string) => address,
}));
vi.mock("../netlify/functions/utils/predictionSubmissions", () => ({
  acceptsPredictions: () => true,
  fetchContestMarkets: async () =>
    new Map(ZCASH_Q4_MARKETS.map(({ address }) => [address.toLowerCase(), { outcomes: ["Yes", "No", "Invalid result"] }])),
  readSubmissions: async () => [],
  writeSubmission: async (submission: unknown) => void store.written.push(submission),
}));
import submitPredictions from "../netlify/functions/submit-predictions";
import { siteUrl, submitScore } from "./score";

let server: Server;
let bend = (body: string) => body;
beforeAll(async () => {
  server = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", async () => {
      const reply = await submitPredictions(new Request(`http://localhost${req.url}`, { method: "POST", body: bend(body) }));
      res.writeHead(reply.status).end(await reply.text());
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  process.env.DEEP_SITE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => {
  server.close();
  delete process.env.DEEP_SITE_URL;
});
beforeEach(() => {
  store.written = [];
  bend = (body) => body;
});

const [contest] = CONTESTS;
const rows = [
  { project: ZCASH_Q4_MARKETS[3].title, probability: 0.12345 },
  { project: ZCASH_Q4_MARKETS[0].title, probability: 1 },
];

it("hands the numbers in as the site takes them", async () => {
  const signer = privateKeyToAccount(generatePrivateKey());
  await expect(submitScore(contest, rows, signer)).resolves.toEqual({ accepted: 2, ignored: 0 });
  const [{ address, contest: id, legs }] = store.written as [{ address: string; contest: string; legs: object[] }];
  expect([address, id]).toEqual([signer.address.toLowerCase(), "zcash-q4"]);
  expect(legs).toHaveLength(2);
  expect(legs).toContainEqual(expect.objectContaining({ marketId: ZCASH_Q4_MARKETS[3].address.toLowerCase(), outcomeIndex: 0, prediction: 0.1235 }));
});

it("says why when the site refuses, and stores nothing", async () => {
  bend = (body) => body.replace('"prediction":1', '"prediction":0.5');
  await expect(submitScore(contest, rows, privateKeyToAccount(generatePrivateKey()))).rejects.toThrow(/401.*signature does not match/);
  expect(store.written).toEqual([]);
});

it("says what is wrong: an address it does not take, or a site that does not answer", async () => {
  const local = process.env.DEEP_SITE_URL;
  const signer = privateKeyToAccount(generatePrivateKey());
  process.env.DEEP_SITE_URL = "https://example.com";
  await expect(submitScore(contest, rows, signer)).rejects.toThrow(/DEEP_SITE_URL can only be an address on this computer/);
  process.env.DEEP_SITE_URL = "http://127.0.0.1:9";
  await expect(submitScore(contest, rows, signer)).rejects.toThrow(/^The address in DEEP_SITE_URL did not answer/);
  process.env.DEEP_SITE_URL = local;
  expect(store.written).toEqual([]);
});

it("sends numbers nowhere but to the site, or to this computer in a test", () => {
  const local = process.env.DEEP_SITE_URL;
  for (const other of ["https://example.com", "http://127.0.0.1.example.com", "http://localhost@example.com"]) {
    process.env.DEEP_SITE_URL = other;
    expect(siteUrl).toThrow(/only be an address on this computer/);
  }
  delete process.env.DEEP_SITE_URL;
  expect(siteUrl()).toBe("https://deep.seer.pm");
  process.env.DEEP_SITE_URL = local;
});
