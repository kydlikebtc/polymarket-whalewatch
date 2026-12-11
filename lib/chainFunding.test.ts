import { describe, expect, it } from "vitest";
import {
  addressTopic,
  blockAt,
  createChainRpc,
  isContract,
  parseTransfer,
  sentCount,
  transferLogs,
  TRANSFER_TOPIC,
  txEnds,
  ZERO_ADDRESS,
} from "./chainFunding";

const PUSD = "0xc011a7e12a19f7b1f670d46f03b03f3342e82dfb";
const W = "0x00000000000000000000000000000000000000aa";
const F = "0x00000000000000000000000000000000000000f1";
const TX = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;
const hex = (n: number) => `0x${n.toString(16)}`;

/** 假链:块 n 的时刻 = 1_000_000 + 2n;eth_getLogs 超过 maxRange 块报错。 */
function fakeChain(opts: {
  maxRange: number;
  logs: { block: number; from: string; to: string; usd: number; tx: number }[];
  head?: number;
  code?: Record<string, string>;
  nonce?: Record<string, number>;
}) {
  const head = opts.head ?? 1_000_000;
  const seen: { method: string; params: unknown[] }[] = [];
  const f = (async (_url: string, init?: RequestInit) => {
    const { method, params } = JSON.parse(String(init?.body)) as {
      method: string;
      params: unknown[];
    };
    seen.push({ method, params });
    const ok = (result: unknown) =>
      new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result }), {
        status: 200,
      });
    const err = (message: string) =>
      new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          error: { code: -32000, message },
        }),
        {
          status: 200,
        },
      );
    switch (method) {
      case "eth_getBlockByNumber": {
        const tag = params[0] as string;
        const n = tag === "latest" ? head : Number.parseInt(tag, 16);
        return ok({ number: hex(n), timestamp: hex(1_000_000 + 2 * n) });
      }
      case "eth_getLogs": {
        const q = params[0] as {
          fromBlock: string;
          toBlock: string;
          topics: (string | null)[];
        };
        const a = Number.parseInt(q.fromBlock, 16);
        const b = Number.parseInt(q.toBlock, 16);
        if (b - a + 1 > opts.maxRange)
          return err(`exceed maximum block range: ${opts.maxRange}`);
        return ok(
          opts.logs
            .filter((l) => l.block >= a && l.block <= b)
            .filter(
              (l) =>
                q.topics[1] == null || q.topics[1] === addressTopic(l.from),
            )
            .filter(
              (l) => q.topics[2] == null || q.topics[2] === addressTopic(l.to),
            )
            .map((l) => ({
              address: PUSD,
              topics: [
                TRANSFER_TOPIC,
                addressTopic(l.from),
                addressTopic(l.to),
              ],
              data: hex(Math.round(l.usd * 1e6)),
              transactionHash: TX(l.tx),
              blockNumber: hex(l.block),
              logIndex: "0x0",
            })),
        );
      }
      case "eth_getCode":
        return ok(opts.code?.[params[0] as string] ?? "0x");
      case "eth_getTransactionCount":
        return ok(hex(opts.nonce?.[params[0] as string] ?? 0));
      case "eth_getTransactionByHash":
        return ok({ from: F.toUpperCase().replace("0X", "0x"), to: PUSD });
    }
    return err("unknown method");
  }) as unknown as typeof fetch;
  return { fetchImpl: f, seen };
}

describe("parseTransfer", () => {
  it("只认抵押币的 Transfer;金额 6 位小数", () => {
    const log = {
      address: PUSD.toUpperCase().replace("0X", "0x"),
      topics: [TRANSFER_TOPIC, addressTopic(ZERO_ADDRESS), addressTopic(W)],
      data: hex(2_500_000_000),
      transactionHash: TX(7),
      blockNumber: hex(42),
      logIndex: "0x3",
    };
    expect(parseTransfer(log)).toEqual({
      token: PUSD,
      symbol: "PUSD",
      from: ZERO_ADDRESS,
      to: W,
      usd: 2500,
      tx: TX(7),
      block: 42,
      logIndex: 3,
    });
    expect(
      parseTransfer({ ...log, address: "0x" + "1".repeat(40) }),
    ).toBeNull();
    expect(
      parseTransfer({ ...log, topics: log.topics.slice(0, 2) }),
    ).toBeNull();
    expect(parseTransfer({ ...log, data: "0x" })).toBeNull();
  });
});

describe("chain reader", () => {
  it("eth_getLogs 嫌块多就减半,记住节点认的大小;按块排", async () => {
    const chain = fakeChain({
      maxRange: 10_000,
      logs: [
        { block: 30_500, from: F, to: W, usd: 50, tx: 2 },
        { block: 20_100, from: ZERO_ADDRESS, to: W, usd: 1000, tx: 1 },
        { block: 25_000, from: W, to: F, usd: 9, tx: 3 },
      ],
    });
    const rpc = createChainRpc({
      rpcs: ["https://node.test"],
      fetchImpl: chain.fetchImpl,
    });
    const r = await transferLogs(rpc, { to: W }, 20_000, 60_000, 40);
    expect(r.complete).toBe(true);
    expect(r.logs.map((l) => l.usd)).toEqual([1000, 50]);
    // 50,000 → 25,000 → 12,500 → 6,250 才过:3 次报错,再 7 次扫完 40,001 块。
    expect(rpc.logRange.get("node.test")).toBe(6_250);
    expect(r.calls).toBe(3 + 7);
    // 第二次扫直接用认过的大小,不再从 50,000 试。
    const again = await transferLogs(rpc, { from: W }, 20_000, 30_000, 40);
    expect(again.logs.map((l) => l.to)).toEqual([F]);
    expect(again.calls).toBe(2);
  });

  it("预算用完就停,complete=false", async () => {
    const chain = fakeChain({ maxRange: 1_000, logs: [] });
    const rpc = createChainRpc({
      rpcs: ["https://node.test"],
      fetchImpl: chain.fetchImpl,
    });
    const r = await transferLogs(rpc, { to: W }, 0, 100_000, 8);
    expect(r.complete).toBe(false);
    expect(r.calls).toBe(8);
  });

  it("blockAt 按读数修正到 10 分钟以内;合约、发过几笔、交易发起人", async () => {
    const chain = fakeChain({
      maxRange: 10_000,
      logs: [],
      code: { [W]: "0x6080" },
      nonce: { [F]: 12 },
    });
    const rpc = createChainRpc({
      rpcs: ["https://node.test"],
      fetchImpl: chain.fetchImpl,
    });
    const b = await blockAt(rpc, 1_000_000 + 2 * 400_000);
    expect(b).not.toBeNull();
    expect(Math.abs(b! - 400_000)).toBeLessThanOrEqual(300);
    expect(await isContract(rpc, W)).toBe(true);
    expect(await isContract(rpc, F)).toBe(false);
    expect(await sentCount(rpc, F)).toBe(12);
    expect(await txEnds(rpc, TX(1))).toEqual({ from: F, to: PUSD });
  });

  it("第一个节点报错换下一个;都不行给 error", async () => {
    const dead = (async () =>
      new Response("nope", { status: 503 })) as unknown as typeof fetch;
    const rpc = createChainRpc({
      rpcs: ["https://a.test", "https://b.test"],
      fetchImpl: dead,
    });
    const r = await rpc.call("eth_blockNumber", []);
    expect(r).toEqual({ error: "b.test HTTP 503" });
    expect(rpc.calls).toBe(2);
  });
});
