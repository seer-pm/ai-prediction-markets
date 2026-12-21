import { vi } from "vitest";
import { encodeAbiParameters, type Address, type Hash } from "viem";

/**
 * For tests: a small chain with the transactions of one key, and two providers of it, each of which can be
 * behind, slow, silent or down. The test names them in `OPTIMISM_RPCS` with `RPCS`.
 */
export const RPCS = ["https://first.test/", "https://second.test/"];
export const KEY: Address = "0x00000000000000000000000000000000000000aa";
export const OLD_KEY: Address = "0x0000000000000000000000000000000000000099";
export const NEW_KEY: Address = "0x00000000000000000000000000000000000000bb";
export const hash = (n: number): Hash => `0x${n.toString(16).padStart(64, "0")}`;

interface Provider {
  height: number;
  /** "silent" takes the request and never answers */
  state?: "silent" | "down";
  hidesReceipts?: boolean;
  slow?: boolean;
}

export const played = {
  key: KEY,
  txs: [] as Array<{ nonce: number; hash: Hash; block: number; status?: "0x0" | "0x1" }>,
  /** Whom the trade wallet permits, from which block on */
  permitted: [] as Array<{ key: Address; from: number }>,
  first: { height: 5000 } as Provider,
  second: { height: 5000 } as Provider,
  asked: [] as string[],
};

const hex = (n: number) => `0x${n.toString(16)}`;

const answer = (provider: Provider, method: string, params: unknown[]): unknown => {
  const upTo = (tag: unknown) => {
    const block = Number(tag);
    if (Number.isNaN(block) || block > provider.height) throw new Error("header not found");
    return block;
  };
  switch (method) {
    case "eth_blockNumber":
      return hex(provider.height);
    case "eth_getTransactionCount": {
      const block = upTo(params[1]);
      return hex(played.txs.filter((tx) => tx.block <= block).length);
    }
    case "eth_getTransactionReceipt": {
      const tx = played.txs.find((one) => one.hash === params[0] && one.block <= provider.height);
      return tx && !provider.hidesReceipts
        ? { transactionHash: tx.hash, blockNumber: hex(tx.block), status: tx.status ?? "0x1", logs: [], type: "0x2" }
        : null;
    }
    case "eth_getBlockByNumber": {
      const block = upTo(params[0]);
      const mine = played.txs.filter((tx) => tx.block === block);
      return {
        number: hex(block),
        transactions: [
          { from: NEW_KEY, nonce: "0x2", hash: hash(0x0de4), type: "0x2" },
          ...mine.map((tx) => ({ from: played.key, nonce: hex(tx.nonce), hash: tx.hash, type: "0x2" })),
        ],
      };
    }
    case "eth_call": {
      const block = upTo(params[1]);
      const { key } = played.permitted.filter(({ from }) => from <= block).at(-1)!;
      return encodeAbiParameters([{ type: "address" }], [key]);
    }
    default:
      throw new Error(`not played: ${method}`);
  }
};

/** Both providers in good order. Undo it with `vi.unstubAllGlobals()`. */
export const playProviders = () => {
  Object.assign(played, { key: KEY, txs: [], permitted: [{ key: KEY, from: 0 }], asked: [] });
  played.first = { height: 5000 };
  played.second = { height: 5000 };
  vi.stubGlobal("fetch", async (url: string | URL, init: RequestInit) => {
    const provider = String(url) === RPCS[0] ? played.first : played.second;
    const { id, method, params } = JSON.parse(init.body as string);
    played.asked.push(method);
    if (provider.state === "down") throw new TypeError("Failed to fetch");
    if (provider.state === "silent") {
      return new Promise((_, reject) =>
        init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))),
      );
    }
    if (provider.slow) await new Promise((resolve) => setTimeout(resolve, 20));
    let body: object;
    try {
      body = { result: answer(provider, method, params) };
    } catch (error) {
      body = { error: { code: -32000, message: (error as Error).message } };
    }
    return new Response(JSON.stringify({ jsonrpc: "2.0", id, ...body }), {
      headers: { "content-type": "application/json" },
    });
  });
};
