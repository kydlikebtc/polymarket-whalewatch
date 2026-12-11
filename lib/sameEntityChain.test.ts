import { describe, expect, it } from "vitest";
import {
  addressTopic,
  createChainRpc,
  TRANSFER_TOPIC,
  ZERO_ADDRESS,
} from "./chainFunding";
import { openDb } from "./db";
import { readEntityClusters } from "./sameEntity";
import {
  ENTITY_RUN_KEY,
  entityCandidates,
  entityChainLogLine,
  entityRpcUrls,
  readEntityChainRun,
  runEntityChainPass,
} from "./sameEntityChain";

const NOW = 1_765_400_000;
const DAY = 86_400;
const HEAD = 5_000_000;
/** 块 n 的时刻:最新块 HEAD 在 NOW,两秒一块。 */
const tsOf = (n: number) => NOW - (HEAD - n) * 2;
const blockOf = (ts: number) => HEAD - Math.round((NOW - ts) / 2);
const hex = (n: number) => `0x${n.toString(16)}`;
const W = (n: number) => `0x${n.toString(16).padStart(40, "0")}`;
const A = (n: number) =>
  `0x${"b".repeat(30)}${n.toString(16).padStart(10, "0")}`;
const TX = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;
const PUSD = "0xc011a7e12a19f7b1f670d46f03b03f3342e82dfb";
const USDCE = "0x2791bca1f2de4661ed88a30c99a7a9449aa84174";
const ONRAMP = A(90);

interface Log {
  token: string;
  from: string;
  to: string;
  usd: number;
  tx: number;
  block: number;
}
const rpcLog = (l: Log) => ({
  address: l.token,
  topics: [TRANSFER_TOPIC, addressTopic(l.from), addressTopic(l.to)],
  data: hex(Math.round(l.usd * 1e6)),
  transactionHash: TX(l.tx),
  blockNumber: hex(l.block),
  logIndex: "0x0",
});

function fakeChain(opts: {
  logs: Log[];
  receipts: Record<number, Log[]>;
  senders: Record<number, string>;
  code: Set<string>;
  sent: Record<string, number>;
}) {
  const methods: string[] = [];
  const f = (async (_url: string, init?: RequestInit) => {
    const { method, params } = JSON.parse(String(init?.body)) as {
      method: string;
      params: unknown[];
    };
    methods.push(method);
    const ok = (result: unknown) =>
      new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result }), {
        status: 200,
      });
    switch (method) {
      case "eth_getBlockByNumber": {
        const tag = params[0] as string;
        const n = tag === "latest" ? HEAD : Number.parseInt(tag, 16);
        return ok({ number: hex(n), timestamp: hex(tsOf(n)) });
      }
      case "eth_getLogs": {
        const q = params[0] as {
          fromBlock: string;
          toBlock: string;
          topics: (string | null)[];
        };
        const a = Number.parseInt(q.fromBlock, 16);
        const b = Number.parseInt(q.toBlock, 16);
        return ok(
          opts.logs
            .filter((l) => l.block >= a && l.block <= b)
            .filter(
              (l) => q.topics[2] == null || q.topics[2] === addressTopic(l.to),
            )
            .map(rpcLog),
        );
      }
      case "eth_getCode":
        return ok(opts.code.has(params[0] as string) ? "0x6080" : "0x");
      case "eth_getTransactionCount":
        return ok(hex(opts.sent[params[0] as string] ?? 0));
      case "eth_getTransactionByHash": {
        const n = Number.parseInt(params[0] as string, 16);
        return ok({ from: opts.senders[n], to: ONRAMP });
      }
      case "eth_getTransactionReceipt": {
        const n = Number.parseInt(params[0] as string, 16);
        return ok({ logs: (opts.receipts[n] ?? []).map(rpcLog) });
      }
    }
    return new Response("{}", { status: 400 });
  }) as unknown as typeof fetch;
  return { fetchImpl: f, methods };
}

function seed() {
  const db = openDb(":memory:");
  const alert = db.prepare(
    `INSERT INTO alerts (type, dedup_key, payload, created_at) VALUES ('large', ?, ?, ?)`,
  );
  // 按金额排:W1 > W2 > W5 > W3 > W4。
  [
    [W(1), 50_000],
    [W(2), 40_000],
    [W(5), 30_000],
    [W(3), 20_000],
    [W(4), 10_000],
  ].forEach(([w, usd], i) =>
    alert.run(
      `k${i}`,
      JSON.stringify({ proxyWallet: w, side: "BUY", size: usd, price: 1 }),
      NOW - DAY,
    ),
  );
  // 8 天前的不算候选。
  alert.run(
    "old",
    JSON.stringify({ proxyWallet: W(9), side: "BUY", size: 99_000, price: 1 }),
    NOW - 8 * DAY,
  );
  return db;
}

const FIRST: Record<string, number | null> = {
  [W(1)]: NOW - DAY,
  [W(2)]: NOW - DAY / 2,
  [W(5)]: NOW - DAY / 4,
  [W(3)]: NOW - 30 * DAY,
  [W(4)]: null,
};

function chain() {
  const F = A(1);
  const G = A(2);
  const R = A(3);
  const f1 = blockOf(NOW - DAY - 600);
  const f2 = blockOf(NOW - DAY / 2 - 600);
  const f5 = blockOf(NOW - DAY / 4 - 600);
  const f3 = blockOf(NOW - 30 * DAY - 600);
  return fakeChain({
    logs: [
      // W1:普通地址 F 直接转 USDC.e 进来。
      { token: USDCE, from: F, to: W(1), usd: 5_000, tx: 1, block: f1 },
      { token: USDCE, from: A(7), to: W(1), usd: 1, tx: 9, block: f1 + 10 },
      // W2:PUSD 铸出来的;同一笔交易里 G 把 USDC.e 打给入金合约。
      {
        token: PUSD,
        from: ZERO_ADDRESS,
        to: W(2),
        usd: 2_000,
        tx: 2,
        block: f2,
      },
      // W5:铸出来的,回执里只有合约;交易发起人是中继 R。
      { token: PUSD, from: ZERO_ADDRESS, to: W(5), usd: 900, tx: 5, block: f5 },
      // W3:30 天前,公共节点读不到(这里有,但默认不该去读)。
      { token: USDCE, from: F, to: W(3), usd: 700, tx: 3, block: f3 },
    ],
    receipts: {
      2: [
        { token: USDCE, from: G, to: ONRAMP, usd: 2_000, tx: 2, block: f2 },
        {
          token: PUSD,
          from: ZERO_ADDRESS,
          to: W(2),
          usd: 2_000,
          tx: 2,
          block: f2,
        },
      ],
      5: [
        { token: USDCE, from: ONRAMP, to: PUSD, usd: 900, tx: 5, block: f5 },
        {
          token: PUSD,
          from: ZERO_ADDRESS,
          to: W(5),
          usd: 900,
          tx: 5,
          block: f5,
        },
      ],
    },
    senders: { 1: F, 2: G, 5: R, 3: F },
    code: new Set([ONRAMP, PUSD]),
    sent: { [F]: 4, [G]: 12, [R]: 90_000 },
  });
}

const rowsOf = (db: ReturnType<typeof openDb>) =>
  db
    .prepare(
      `SELECT wallet, funding_status, funder, via, fund_usd FROM wallet_chain ORDER BY wallet`,
    )
    .all();

describe("runEntityChainPass", () => {
  it("候选按金额;新钱包读第一笔入金,老钱包记 old 不花调用,读不到年龄记 noage", async () => {
    const db = seed();
    expect(entityCandidates(db, NOW)).toEqual([W(1), W(2), W(5), W(3), W(4)]);
    const c = chain();
    const rpc = createChainRpc({
      rpcs: ["https://node.test"],
      fetchImpl: c.fetchImpl,
    });
    const run = await runEntityChainPass(db, {
      rpc,
      archive: false,
      nowSec: NOW,
      ageOf: async (w) => FIRST[w] ?? null,
    });
    expect(rowsOf(db)).toEqual([
      {
        wallet: W(1),
        funding_status: "ok",
        funder: A(1),
        via: "transfer",
        fund_usd: 5_000,
      },
      {
        wallet: W(2),
        funding_status: "ok",
        funder: A(2),
        via: "receipt",
        fund_usd: 2_000,
      },
      {
        wallet: W(3),
        funding_status: "old",
        funder: null,
        via: null,
        fund_usd: null,
      },
      {
        wallet: W(4),
        funding_status: "noage",
        funder: null,
        via: null,
        fund_usd: null,
      },
      {
        wallet: W(5),
        funding_status: "ok",
        funder: A(3),
        via: "sender",
        fund_usd: 900,
      },
    ]);
    expect(run).toMatchObject({
      funding: 5,
      funded: 3,
      old: 1,
      archive: false,
      errors: 0,
      stopped: false,
      fundingLeft: 0,
    });
    expect(run.calls).toBe(rpc.calls);
    // 中继 R 发过 9 万笔:存着,但读的时候不算线索。
    const r = db
      .prepare(`SELECT contract, sent FROM chain_addresses WHERE address = ?`)
      .get(A(3));
    expect(r).toEqual({ contract: 0, sent: 90_000 });
    expect(readEntityChainRun(db)).toEqual(run);
    expect(
      db.prepare(`SELECT key FROM config WHERE key = ?`).get(ENTITY_RUN_KEY),
    ).toBeTruthy();
    expect(entityChainLogLine(run)).toContain(
      "入金 5 个（找到 3，太老没读 1）",
    );

    // 第二轮:都读过了,一次节点调用都不花。
    const c2 = chain();
    const rpc2 = createChainRpc({
      rpcs: ["https://node.test"],
      fetchImpl: c2.fetchImpl,
    });
    const again = await runEntityChainPass(db, {
      rpc: rpc2,
      archive: false,
      nowSec: NOW + 600,
      ageOf: async (w) => FIRST[w] ?? null,
    });
    expect(again.funding).toBe(0);
    expect(c2.methods).toEqual([]);
  });

  it("换成能读老日志的节点:以前记 old 的重读", async () => {
    const db = seed();
    const ageOf = async (w: string) => FIRST[w] ?? null;
    await runEntityChainPass(db, {
      rpc: createChainRpc({
        rpcs: ["https://node.test"],
        fetchImpl: chain().fetchImpl,
      }),
      archive: false,
      nowSec: NOW,
      ageOf,
    });
    const run = await runEntityChainPass(db, {
      rpc: createChainRpc({
        rpcs: ["https://archive.test"],
        fetchImpl: chain().fetchImpl,
      }),
      archive: true,
      nowSec: NOW + 600,
      ageOf,
    });
    expect(run.funding).toBe(1);
    expect(
      db
        .prepare(
          `SELECT funding_status, funder FROM wallet_chain WHERE wallet = ?`,
        )
        .get(W(3)),
    ).toEqual({ funding_status: "ok", funder: A(1) });
    // W1 和 W3 的第一笔入金都来自 F:聚成一组。
    expect(
      readEntityClusters(db, NOW + 600).clusters.map((x) => x.wallets),
    ).toEqual([[W(1), W(3)]]);
  });

  it("预算用完就停,还排着的下一轮接着", async () => {
    const db = seed();
    const c = chain();
    const rpc = createChainRpc({
      rpcs: ["https://node.test"],
      fetchImpl: c.fetchImpl,
    });
    // 先用掉 59 次:只剩一次,读完第一个钱包就超了。
    for (let i = 0; i < 59; i++)
      await rpc.call("eth_getBlockByNumber", ["latest", false]);
    const run = await runEntityChainPass(db, {
      rpc,
      archive: false,
      nowSec: NOW,
      ageOf: async (w) => FIRST[w] ?? null,
    });
    expect(run.stopped).toBe(true);
    expect(run.funding).toBe(0);
    expect(run.fundingLeft).toBe(5);
  });

  it("ENTITY_RPC_URLS 只认 https", () => {
    expect(entityRpcUrls({})).toBeNull();
    expect(
      entityRpcUrls({
        ENTITY_RPC_URLS: " https://a.test/k , http://b.test ,, https://c.test",
      }),
    ).toEqual(["https://a.test/k", "https://c.test"]);
  });
});
