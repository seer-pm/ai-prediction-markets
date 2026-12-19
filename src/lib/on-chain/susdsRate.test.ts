// @vitest-environment node
import { encodeAbiParameters } from "viem";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fetchFullSusdsRate } from "./susdsRate";

const VAULT = "0xa3931d71877c0e7a3148cb7eb4463524fec27fbd";
const BASE_PSM3 = "0x1601843c5e9bc251a3272907010afa41fa18347e";
const RATE = 1_120318329985985109n;

/** What each contract answers; a missing one is a network that is down */
let answers: Record<string, bigint>;
let asked: string[];

beforeEach(() => {
  asked = [];
  vi.stubGlobal("fetch", async (_: unknown, init: { body: string }) => {
    const { id, params } = JSON.parse(init.body);
    const to = params[0].to.toLowerCase();
    asked.push(to);
    if (answers[to] === undefined) throw new TypeError("Failed to fetch");
    const result = encodeAbiParameters([{ type: "uint256" }], [answers[to]]);
    return new Response(JSON.stringify({ jsonrpc: "2.0", id, result }), {
      headers: { "Content-Type": "application/json" },
    });
  });
});

describe("fetchFullSusdsRate", () => {
  it("reads the vault on Ethereum, and nothing else", async () => {
    answers = { [VAULT]: RATE, [BASE_PSM3]: RATE + 1n };
    expect(await fetchFullSusdsRate()).toBe(RATE);
    expect(new Set(asked)).toEqual(new Set([VAULT]));
  });

  it("reads Base when Ethereum does not answer", async () => {
    answers = { [BASE_PSM3]: RATE };
    expect(await fetchFullSusdsRate()).toBe(RATE);
  });

  it("reads Base when Ethereum answers under a dollar", async () => {
    answers = { [VAULT]: 0n, [BASE_PSM3]: RATE };
    expect(await fetchFullSusdsRate()).toBe(RATE);
  });

  it("fails rather than go without a sound rate", async () => {
    answers = {};
    await expect(fetchFullSusdsRate()).rejects.toThrow();
    answers = { [VAULT]: 0n, [BASE_PSM3]: 10n ** 18n - 1n };
    await expect(fetchFullSusdsRate()).rejects.toThrow("Unexpected sUSDS rate");
  });
});
