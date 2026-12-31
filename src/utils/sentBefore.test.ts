// What is remembered of a sent transaction, and what the page makes of it after a reload.
// @vitest-environment node
import assert from "node:assert/strict";
import { it } from "vitest";

import {
  forgetSent,
  lookUpSent,
  rememberSent,
  sentBefore,
} from "./sentBefore";

const HASH = `0x${"ab".repeat(32)}`;
const NEWER = `0x${"cd".repeat(32)}`;
const storage = (start: Record<string, string> = {}) => {
  const kept = new Map<string, string>(Object.entries(start));
  return {
    kept,
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => kept.set(key, value),
    removeItem: (key: string) => kept.delete(key),
  };
};
const refused = {
  getItem: () => {
    throw new Error("SecurityError");
  },
  setItem: () => {
    throw new Error("QuotaExceededError");
  },
  removeItem: () => {
    throw new Error("SecurityError");
  },
};

it("keeps the number and the time, and nothing else", () => {
  const store = storage();
  rememberSent(HASH, store, 1000);
  assert.deepEqual([...store.kept.values()].map((kept) => JSON.parse(kept)), [
    { hash: HASH, at: 1000 },
  ]);
  assert.equal(sentBefore(store, 2000), HASH);
  // a day later nobody is waiting for it
  assert.equal(sentBefore(store, 1000 + 25 * 60 * 60_000), undefined);
});

it("forgets only the one whose outcome is known", () => {
  const store = storage();
  rememberSent(NEWER, store);
  forgetSent(HASH, store);
  assert.equal(sentBefore(store), NEWER);
  forgetSent(NEWER, store);
  assert.equal(store.kept.size, 0);
});

it("a browser that keeps nothing, or something odd, does not stop the page or the trade", () => {
  rememberSent(HASH, refused);
  forgetSent(HASH, refused);
  assert.equal(sentBefore(refused), undefined);
  for (const odd of ["", "null", "{", '{"hash":"0x12","at":1}', "[]"])
    assert.equal(sentBefore(storage({ "deep:sent": odd })), undefined, odd);
});

it("says done or failed only when a node says so", async () => {
  const node =
    (answers: Record<string, unknown>) =>
    async (url: unknown, init?: RequestInit) => {
      const body = String(init?.body);
      assert.deepEqual(JSON.parse(body).params, [HASH]);
      assert.equal(JSON.parse(body).method, "eth_getTransactionReceipt");
      const answer = answers[String(url)];
      if (answer instanceof Error) throw answer;
      return { json: async () => answer } as Response;
    };
  const look = (answers: Record<string, unknown>) =>
    lookUpSent(HASH, Object.keys(answers), node(answers));
  const down = new TypeError("Failed to fetch");
  assert.equal(await look({ a: { result: { status: "0x1" } } }), "done");
  assert.equal(await look({ a: { result: { status: "0x0" } } }), "failed");
  assert.equal(await look({ a: { result: null } }), "waiting");
  // one that is behind or down does not decide
  assert.equal(
    await look({ a: { result: null }, b: { result: { status: "0x1" } } }),
    "done",
  );
  assert.equal(await look({ a: down, b: { result: null } }), "waiting");
  // no answer is "not known", never "failed"
  assert.equal(await look({ a: down, b: { error: { code: 429 } } }), undefined);
  assert.equal(await look({ a: { result: { status: "odd" } } }), "waiting");
});
