import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChainRpc, RpcLog, RpcResult } from "./chainFunding";
import {
  CHAIN_FILLS,
  EXCHANGE_CONTRACTS,
  dataWords,
  decodeFillAmounts,
  dueChainFillHour,
  maybeChainFillCheck,
  parseFillLog,
  readChainFillSummary,
  resetChainFillsForTest,
  runChainFillCheck,
  sampleWindow,
  scanFills,
  seenLocally,
  takerFills,
  writeChainFillRow,
  type ChainFillRow,
} from "./chainFills";
import { openDb } from "./db";

const EX = EXCHANGE_CONTRACTS[0];
const SIG = `0xd543adfd${"0".repeat(56)}`;
const word = (n: bigint | number) => BigInt(n).toString(16).padStart(64, "0");
const addrTopic = (a: string) => `0x${a.replace(/^0x/, "").padStart(64, "0")}`;
const TOKEN = 10n ** 76n + 12345n;
const W1 = "0x1111111111111111111111111111111111111111";
const W2 = "0x2222222222222222222222222222222222222222";
const tx = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;
const hash = (n: number) =>
  `0x${(n + 0xabc000).toString(16).padStart(64, "f")}`;

/** CTF 交易所 OrderFilled:[挂单方代币, 吃单方代币, 挂单方数量, 吃单方数量, 手续费]。 */
function fillLog(o: {
  tx: string;
  maker: string;
  taker: string;
  makerAsset: bigint;
  takerAsset: bigint;
  makerAmt: number;
  takerAmt: number;
  block?: number;
  idx?: number;
}): RpcLog {
  return {
    address: EX,
    topics: [SIG, hash(o.idx ?? 1), addrTopic(o.maker), addrTopic(o.taker)],
    data: `0x${word(o.makerAsset)}${word(o.takerAsset)}${word(o.makerAmt)}${word(o.takerAmt)}${word(0)}`,
    transactionHash: o.tx,
    blockNumber: `0x${(o.block ?? 100).toString(16)}`,
    logIndex: `0x${(o.idx ?? 1).toString(16)}`,
  };
}

describe("decode", () => {
  it("dataWords 切 32 字节;长度不是整字给空", () => {
    expect(dataWords(`0x${word(1)}${word(2)}`)).toEqual([1n, 2n]);
    expect(dataWords("0x1234")).toEqual([]);
  });

  it("decodeFillAmounts:买(挂单方给抵押币)取挂单方数量,卖取吃单方数量;两个都不是 0 或数量像代币编号给 null", () => {
    expect(
      decodeFillAmounts([0n, TOKEN, 12_500_000_000n, 25_000_000_000n, 0n]),
    ).toEqual({ usd: 12_500, asset: TOKEN.toString() });
    expect(
      decodeFillAmounts([TOKEN, 0n, 25_000_000_000n, 11_000_000_000n]),
    ).toEqual({ usd: 11_000, asset: TOKEN.toString() });
    expect(decodeFillAmounts([TOKEN, TOKEN, 1n, 1n])).toBeNull();
    expect(decodeFillAmounts([0n, 1n, 1n, 1n])).toBeNull();
    expect(decodeFillAmounts([0n, TOKEN, TOKEN, 1n])).toBeNull();
    expect(decodeFillAmounts([0n, TOKEN])).toBeNull();
  });

  it("parseFillLog:四个 topic、第二个是订单哈希;ERC-1155 TransferSingle(第二个是地址)不算", () => {
    const e = parseFillLog(
      fillLog({
        tx: tx(1),
        maker: W1,
        taker: EX,
        makerAsset: 0n,
        takerAsset: TOKEN,
        makerAmt: 15_000_000_000,
        takerAmt: 1,
      }),
    );
    expect(e).toMatchObject({
      tx: tx(1),
      maker: W1,
      taker: EX,
      usd: 15_000,
      contract: EX,
      block: 100,
    });
    expect(
      parseFillLog({
        ...fillLog({
          tx: tx(1),
          maker: W1,
          taker: W2,
          makerAsset: 0n,
          takerAsset: TOKEN,
          makerAmt: 1,
          takerAmt: 1,
        }),
        topics: [SIG, addrTopic(W1), addrTopic(W1), addrTopic(W2)],
      }),
    ).toBeNull();
    expect(parseFillLog({ address: EX, topics: [SIG], data: "0x" })).toBeNull();
  });

  it("takerFills:吃单方那一格是交易所合约的才是吃单那张订单;同一交易同一钱包加总;挂单成交和认不出金额的不计", () => {
    const events = [
      fillLog({
        tx: tx(1),
        maker: W1,
        taker: EX,
        makerAsset: 0n,
        takerAsset: TOKEN,
        makerAmt: 6_000_000_000,
        takerAmt: 1,
        idx: 1,
      }),
      fillLog({
        tx: tx(1),
        maker: W1,
        taker: EX,
        makerAsset: 0n,
        takerAsset: TOKEN,
        makerAmt: 5_000_000_000,
        takerAmt: 1,
        idx: 2,
      }),
      fillLog({
        tx: tx(1),
        maker: W2,
        taker: W1,
        makerAsset: TOKEN,
        takerAsset: 0n,
        makerAmt: 1,
        takerAmt: 11_000_000_000,
        idx: 3,
      }),
      fillLog({
        tx: tx(2),
        maker: W2,
        taker: EX,
        makerAsset: TOKEN,
        takerAsset: TOKEN,
        makerAmt: 1,
        takerAmt: 1,
        idx: 4,
      }),
    ].map((l) => parseFillLog(l)!);
    expect(takerFills(events)).toEqual([
      {
        tx: tx(1),
        wallet: W1,
        usd: 11_000,
        asset: TOKEN.toString(),
        block: 100,
        rule: "own",
      },
    ]);
  });
});

/** 假节点:latest 块 10_000(时间 T),每块 2 秒;getLogs 按 logs 返回,块数超过 maxRange 报 range 错。 */
function fakeRpc(
  o: {
    logs?: RpcLog[];
    maxRange?: number;
    down?: boolean;
    headTs?: number;
  } = {},
): ChainRpc & { ranges: [number, number][] } {
  let calls = 0;
  const ranges: [number, number][] = [];
  const headTs = o.headTs ?? 1_800_010_000;
  return {
    ranges,
    logRange: new Map(),
    get calls() {
      return calls;
    },
    async call<T>(method: string, params: unknown[]): Promise<RpcResult<T>> {
      calls++;
      if (o.down) return { error: "fake HTTP 503" };
      if (method === "eth_getBlockByNumber") {
        const tag = params[0] as string;
        const n = tag === "latest" ? 10_000 : Number.parseInt(tag, 16);
        return {
          result: {
            number: `0x${n.toString(16)}`,
            timestamp: `0x${(headTs - (10_000 - n) * 2).toString(16)}`,
          } as T,
          rpc: "https://fake.node",
        };
      }
      if (method === "eth_getLogs") {
        const q = params[0] as { fromBlock: string; toBlock: string };
        const a = Number.parseInt(q.fromBlock, 16);
        const b = Number.parseInt(q.toBlock, 16);
        if (o.maxRange != null && b - a + 1 > o.maxRange)
          return { error: "fake: query returned more than 10000 results" };
        ranges.push([a, b]);
        const logs = (o.logs ?? []).filter((l) => {
          const n = Number.parseInt(String(l.blockNumber), 16);
          return n >= a && n <= b;
        });
        return { result: logs as T, rpc: "https://fake.node" };
      }
      return { error: "unknown" };
    },
  };
}

describe("sampleWindow / sum 认法", () => {
  it("抽样窗口按小时轮换起点,8 段轮一圈,不出这一小时;不到一段长的整段读", () => {
    const H = 3600 * 800; // 第 0 段
    expect(sampleWindow(1, 2400, H)).toEqual({ from: 1, to: 300 });
    expect(sampleWindow(1, 2400, H + 3600)).toEqual({ from: 301, to: 600 });
    expect(sampleWindow(1, 2400, H + 7 * 3600)).toEqual({
      from: 2101,
      to: 2400,
    });
    expect(sampleWindow(1, 2400, H + 8 * 3600)).toEqual({ from: 1, to: 300 });
    expect(sampleWindow(5, 200, H)).toEqual({ from: 5, to: 200 });
  });

  it("没有吃单那张订单的事件时,把吃单方那一格是这个钱包的挂单成交加起来(rule sum)", () => {
    const events = [
      fillLog({
        tx: tx(5),
        maker: W2,
        taker: W1,
        makerAsset: TOKEN,
        takerAsset: 0n,
        makerAmt: 1,
        takerAmt: 7_000_000_000,
        idx: 1,
      }),
      fillLog({
        tx: tx(5),
        maker: W2,
        taker: W1,
        makerAsset: 0n,
        takerAsset: TOKEN,
        makerAmt: 4_000_000_000,
        takerAmt: 1,
        idx: 2,
      }),
    ].map((l) => parseFillLog(l)!);
    expect(takerFills(events)).toEqual([
      {
        tx: tx(5),
        wallet: W1,
        usd: 11_000,
        asset: TOKEN.toString(),
        block: 100,
        rule: "sum",
      },
    ]);
  });
});

describe("scanFills", () => {
  it("块数被节点嫌大就减半;预算用完停,through 是扫完的最后一块", async () => {
    const rpc = fakeRpc({ maxRange: 600 });
    const s = await scanFills(rpc, 1, 1800, 4);
    expect(rpc.ranges).toEqual([
      [1, 450],
      [451, 900],
    ]);
    expect(s.through).toBe(900);
    expect(s.calls).toBe(4);
  });

  it("一次最多 2,000 块", async () => {
    const rpc = fakeRpc();
    await scanFills(rpc, 1, 5000, 10);
    expect(rpc.ranges[0]).toEqual([1, 2000]);
  });
});

describe("runChainFillCheck", () => {
  const HOUR = 1_800_000_000 - (1_800_000_000 % 3600);
  beforeEach(() => resetChainFillsForTest());
  afterEach(() => vi.restoreAllMocks());

  const seed = (db: ReturnType<typeof openDb>) => {
    db.prepare(
      "INSERT INTO token_map (token_id, condition_id) VALUES (?, ?)",
    ).run(TOKEN.toString(), "0xcond");
    db.prepare("INSERT INTO seen_trades (dedup_key, ts) VALUES (?, ?)").run(
      `${tx(1)}:${TOKEN}:${W1}:BUY:100`,
      HOUR,
    );
  };
  // 头块时间 = 小时结束后 10 分钟;小时里的块大约在 8,200–9,999 之间。
  const headTs = HOUR + 3600 + 600;
  // 小时里的块:头块 10,000 对应 headTs,2 秒一块 → 这一小时是 7,900–9,699;生产只抽其中一段。
  const win = sampleWindow(7_900, 9_699, HOUR);
  const inHour = win.from + 10;
  const logs = [
    fillLog({
      tx: tx(1),
      maker: W1,
      taker: EX,
      makerAsset: 0n,
      takerAsset: TOKEN,
      makerAmt: 20_000_000_000,
      takerAmt: 1,
      block: inHour,
      idx: 1,
    }),
    fillLog({
      tx: tx(2),
      maker: W2,
      taker: EX,
      makerAsset: 0n,
      takerAsset: TOKEN,
      makerAmt: 30_000_000_000,
      takerAmt: 1,
      block: inHour,
      idx: 2,
    }),
    fillLog({
      tx: tx(3),
      maker: W2,
      taker: EX,
      makerAsset: TOKEN,
      takerAsset: 0n,
      makerAmt: 1,
      takerAmt: 50_000_000_000,
      block: inHour,
      idx: 3,
    }),
    fillLog({
      tx: tx(4),
      maker: W1,
      taker: EX,
      makerAsset: 0n,
      takerAsset: TOKEN,
      makerAmt: 9_000_000_000,
      takerAmt: 1,
      block: inHour,
      idx: 4,
    }),
  ];

  it("本地对上的计 matched;本地没有的按市场确认:找到计 apiOnly,找不到计 missing 并留样本;$10k 以下不看", async () => {
    const db = openDb(":memory:");
    seed(db);
    const confirm = vi.fn(async (_c: string, t: string) => t === tx(2));
    const r = await runChainFillCheck(db, HOUR, HOUR + 4200, {
      rpc: fakeRpc({ logs, headTs }),
      confirm,
    });
    expect(r).toMatchObject({
      status: "ok",
      chainCount: 3,
      chainUsd: 100_000,
      matched: 1,
      apiOnly: 1,
      missing: 1,
      missingUsd: 50_000,
      unchecked: 0,
      sample: [tx(3)],
    });
    expect(r.calls).toBeLessThanOrEqual(CHAIN_FILLS.callBudget);
    expect(confirm).toHaveBeenCalledWith("0xcond", tx(2), W2, HOUR);
    expect(
      db
        .prepare(
          "SELECT status, missing, sample FROM chain_fill_check WHERE hour = ?",
        )
        .get(HOUR),
    ).toEqual({ status: "ok", missing: 1, sample: JSON.stringify([tx(3)]) });
    expect(seenLocally(db, tx(1), W1)).toBe(true);
    expect(seenLocally(db, tx(1), W2)).toBe(false);
    db.close();
  });

  it("代币不认识的不确认,计 unchecked", async () => {
    const db = openDb(":memory:");
    const r = await runChainFillCheck(db, HOUR, HOUR + 4200, {
      rpc: fakeRpc({ logs, headTs }),
      confirm: async () => true,
    });
    expect(r).toMatchObject({ matched: 0, unchecked: 3, missing: 0 });
    db.close();
  });

  it("节点全挂:不抛,这一小时记 na,下一小时不补", async () => {
    const db = openDb(":memory:");
    const r = await runChainFillCheck(db, HOUR, HOUR + 4200, {
      rpc: fakeRpc({ down: true }),
    });
    expect(r.status).toBe("na");
    expect(r.error).toContain("503");
    expect(dueChainFillHour(db, HOUR + 4200)).toBeNull();
    db.close();
  });

  it("dueChainFillHour:整点过后 10 分钟才读上一个小时;已经有行的不读", () => {
    const db = openDb(":memory:");
    expect(dueChainFillHour(db, HOUR + 3600 + 599)).toBe(HOUR - 3600);
    expect(dueChainFillHour(db, HOUR + 3600 + 600)).toBe(HOUR);
    db.close();
  });

  it("maybeChainFillCheck:同一时刻只一个在飞;跑完清 90 天前的行", async () => {
    const db = openDb(":memory:");
    vi.spyOn(console, "log").mockImplementation(() => {});
    const old = { ...row(HOUR - 100 * 86_400) };
    writeChainFillRow(db, old);
    const p = maybeChainFillCheck(db, HOUR + 4200, {
      rpc: fakeRpc({ down: true }),
    });
    expect(
      maybeChainFillCheck(db, HOUR + 4200, { rpc: fakeRpc({ down: true }) }),
    ).toBeNull();
    await p;
    expect(
      db.prepare("SELECT hour FROM chain_fill_check ORDER BY hour").all(),
    ).toEqual([{ hour: HOUR }]);
    db.close();
  });
});

function row(hour: number, o: Partial<ChainFillRow> = {}): ChainFillRow {
  return {
    hour,
    status: "ok",
    chainCount: 0,
    chainUsd: 0,
    matched: 0,
    apiOnly: 0,
    missing: 0,
    missingUsd: 0,
    unchecked: 0,
    undecoded: 0,
    blocksScanned: 1800,
    blocksTotal: 1800,
    calls: 4,
    sample: [],
    error: null,
    computedAt: hour + 4200,
    ...o,
  };
}

describe("readChainFillSummary", () => {
  const NOW = 1_800_000_000;
  it("不到 24 个整小时或不到 20 笔:样本不足;按金额算漏掉比例,过 1% 判漏", () => {
    const db = openDb(":memory:");
    writeChainFillRow(
      db,
      row(NOW - 3600, {
        chainCount: 30,
        chainUsd: 1_000_000,
        matched: 29,
        missing: 1,
        missingUsd: 50_000,
        sample: ["0xa"],
      }),
    );
    expect(readChainFillSummary(db, NOW)).toMatchObject({
      hours: 1,
      verdict: "thin",
      missRate: 0.05,
      sample: ["0xa"],
    });
    for (let i = 2; i <= 25; i++)
      writeChainFillRow(
        db,
        row(NOW - i * 3600, { chainCount: 1, chainUsd: 100_000, matched: 1 }),
      );
    writeChainFillRow(db, row(NOW - 30 * 3600, { status: "na" }));
    const s = readChainFillSummary(db, NOW);
    expect(s).toMatchObject({
      hours: 26,
      okHours: 25,
      naHours: 1,
      chainCount: 54,
      verdict: "missing",
    });
    expect(s.missRate).toBeCloseTo(50_000 / 3_400_000);
    db.close();
  });

  it("漏掉比例 ≤ 1%:没有发现漏", () => {
    const db = openDb(":memory:");
    for (let i = 1; i <= 24; i++)
      writeChainFillRow(
        db,
        row(NOW - i * 3600, { chainCount: 1, chainUsd: 100_000, matched: 1 }),
      );
    expect(readChainFillSummary(db, NOW)).toMatchObject({
      verdict: "clean",
      missRate: 0,
    });
    db.close();
  });
});
