import { readFileSync } from "node:fs";
import Database from "better-sqlite3";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { openDb, type DB } from "./db";
import {
  FLOW_FLOOR_USD,
  FLOW_HOUR_BUY_LINES,
  FLOW_HOUR_LINES,
  FLOW_ORDER_COLUMNS,
  FLOW_SETTLE_SEC,
  flowLogLine,
  orderHourFlows,
  runFlowBuckets,
  type FlowRunDeps,
} from "./flowBuckets";
import { DEFAULT_ORDER_ENGINE, setOrderEngineConfig } from "./orders/config";
import { runFlowFixture } from "./orders/fixtures/flowRun";
import { FLOW_HOUR_ORDER_COLUMNS } from "./seriesSchema";
import { HOUR_SEC } from "./seriesRollup";
import type { SmartTag } from "./smartWallets";
import type { Trade } from "./types";

// 资金流分档按合单(拆单聚合 S24,P22):series_flow_hour 的 ord_* 几列。

// 2026-11-10 03:00:00 UTC。
const H3 = Date.UTC(2026, 10, 10, 3, 0, 0) / 1000;
const H2 = H3 - HOUR_SEC;
const H1 = H3 - 2 * HOUR_SEC;
const RULE = { gapSec: 120, maxSpanSec: 600 };

const W1 = "0x1111111111111111111111111111111111111111";
const W2 = "0x2222222222222222222222222222222222222222";

let seq = 0;
/** 一笔成交:usd = size × price,price 固定 0.5。 */
function trade(o: {
  ts: number;
  usd: number;
  side?: "BUY" | "SELL";
  outcome?: number;
  market?: number;
  wallet?: string;
}): Trade {
  const market = o.market ?? 1;
  return {
    proxyWallet: o.wallet ?? W1,
    side: o.side ?? "BUY",
    asset: `asset-${market}-${o.outcome ?? 0}`,
    conditionId: `0x${market.toString(16).padStart(64, "0")}`,
    size: o.usd * 2,
    price: 0.5,
    timestamp: o.ts,
    title: `market ${market}`,
    slug: `market-${market}`,
    eventSlug: `event-${market}`,
    outcome: (o.outcome ?? 0) === 0 ? "Yes" : "No",
    outcomeIndex: o.outcome ?? 0,
    transactionHash: `0xtx${++seq}`,
  };
}

function run(
  db: DB,
  trades: Trade[],
  windowAtSec: number,
  over: Partial<FlowRunDeps> = {},
) {
  return runFlowBuckets({
    db,
    trades,
    effectiveSinceSec: windowAtSec - 6 * HOUR_SEC,
    sideFailed: false,
    floorUsd: FLOW_FLOOR_USD,
    windowAtSec,
    smart: new Map<string, SmartTag>(),
    pause: async () => {},
    ...over,
  });
}

type Row = Record<string, number | null>;
const orderRow = (db: DB, ts: number): Row =>
  db
    .prepare(
      `SELECT ${FLOW_ORDER_COLUMNS.join(", ")} FROM series_flow_hour WHERE ts = ?`,
    )
    .get(ts) as Row;
const fillRow = (db: DB, ts: number): Row =>
  db
    .prepare(
      `SELECT through, fills, usd, updated_at, fills_50k, usd_50k, buy FROM series_flow_hour WHERE ts = ?`,
    )
    .get(ts) as Row;
const allNull = (r: Row): boolean => Object.values(r).every((v) => v == null);

describe("列", () => {
  it("合单列的单子:写入端和补列的一份,13 列,名字照规格", () => {
    expect(FLOW_ORDER_COLUMNS).toEqual([...FLOW_HOUR_ORDER_COLUMNS]);
    expect(FLOW_ORDER_COLUMNS).toEqual([
      "ord_n",
      "ord_usd",
      "ord_n_10k",
      "ord_usd_10k",
      "ord_n_50k",
      "ord_usd_50k",
      "ord_n_100k",
      "ord_usd_100k",
      "ord_n_1m",
      "ord_usd_1m",
      "ord_buy",
      "ord_buy_10k",
      "ord_buy_50k",
    ]);
    expect(FLOW_HOUR_LINES.map((l) => l.key)).toEqual([
      "10k",
      "50k",
      "100k",
      "1m",
    ]);
    expect([...FLOW_HOUR_BUY_LINES]).toEqual(["10k", "50k"]);
  });

  it("新库:建表语句里就有合单列", () => {
    const db = openDb(":memory:");
    try {
      const cols = (
        db.prepare("PRAGMA table_info(series_flow_hour)").all() as {
          name: string;
        }[]
      ).map((c) => c.name);
      for (const c of FLOW_ORDER_COLUMNS) expect(cols).toContain(c);
    } finally {
      db.close();
    }
  });

  it("验收 2:老库补上合单列,已经存下的小时是 NULL(没按合单分过,不是 0);逐笔的列不动", () => {
    const path = join(
      tmpdir(),
      `flow-order-${process.pid}-${Date.now()}.sqlite`,
    );
    const old = new Database(path);
    old.exec(`
      CREATE TABLE series_flow_hour (
        ts INTEGER PRIMARY KEY,
        through INTEGER NOT NULL,
        fills INTEGER NOT NULL,
        usd INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        fills_10k INTEGER, usd_10k INTEGER, fills_50k INTEGER, usd_50k INTEGER,
        fills_100k INTEGER, usd_100k INTEGER, fills_1m INTEGER, usd_1m INTEGER,
        buy INTEGER, buy_10k INTEGER, buy_50k INTEGER,
        smart_fills INTEGER, smart_usd INTEGER, smart_buy INTEGER,
        fresh_fills INTEGER, fresh_usd INTEGER, fresh_buy INTEGER
      );
      INSERT INTO series_flow_hour VALUES
        (3600, 7200, 4, 120000, 7800, 4, 120000, 0, 0, 0, 0, 0, 0, 120000, 120000, 0, 0, 0, 0, 0, 0, 0);
    `);
    old.close();
    const db = openDb(path);
    try {
      expect(allNull(orderRow(db, 3600))).toBe(true);
      expect(fillRow(db, 3600)).toEqual({
        through: 7200,
        fills: 4,
        usd: 120000,
        updated_at: 7800,
        fills_50k: 0,
        usd_50k: 0,
        buy: 120000,
      });
    } finally {
      db.close();
    }
  });
});

describe("orderHourFlows", () => {
  it("同一钱包、同一结果、同一方向,相邻间隔不超过 120 秒并成一张;合计按首笔归到它开始的小时", () => {
    const m = orderHourFlows(
      [
        trade({ ts: H2 + 3_570, usd: 30_000 }),
        trade({ ts: H2 + 3_630, usd: 30_000 }),
        trade({ ts: H2 + 3_700, usd: 30_000 }),
        // 另一个钱包、另一个结果、卖出:各是各的。
        trade({ ts: H2 + 3_580, usd: 5_000, wallet: W2 }),
        trade({ ts: H2 + 3_590, usd: 6_000, outcome: 1 }),
        trade({ ts: H3 + 10, usd: 7_000, side: "SELL" }),
      ],
      RULE,
      H3 + 600,
    );
    expect(m.get(H2)?.all).toEqual({ n: 3, usd: 101_000, buy: 101_000 });
    expect(m.get(H2)?.lines.map((l) => l.n)).toEqual([1, 1, 0, 0]);
    expect(m.get(H3)?.all).toEqual({ n: 1, usd: 7_000, buy: 0 });
  });

  it("间隔超过 120 秒、从首笔起超过 600 秒开下一张", () => {
    const gap = orderHourFlows(
      [trade({ ts: H2, usd: 9_000 }), trade({ ts: H2 + 121, usd: 9_000 })],
      RULE,
      H3,
    );
    expect(gap.get(H2)?.all.n).toBe(2);
    const span = orderHourFlows(
      Array.from({ length: 7 }, (_, i) =>
        trade({ ts: H2 + i * 100, usd: 9_000 }),
      ),
      RULE,
      H3,
    );
    // 0、100 … 600 秒并成一张(正好 600 秒也算),没有第八笔;再加一笔 700 秒的开下一张。
    expect(span.get(H2)?.all).toEqual({ n: 1, usd: 63_000, buy: 63_000 });
    const over = orderHourFlows(
      Array.from({ length: 8 }, (_, i) =>
        trade({ ts: H2 + i * 100, usd: 9_000 }),
      ),
      RULE,
      H3,
    );
    expect(over.get(H2)?.all.n).toBe(2);
  });

  it("窗口开始抓之后的成交、结果序号不对、金额不是正数的成交不进合单", () => {
    const bad = trade({ ts: H2 + 60, usd: 50_000 });
    bad.price = 0;
    const m = orderHourFlows(
      [
        trade({ ts: H2, usd: 20_000 }),
        trade({ ts: H2 + 30, usd: 40_000, outcome: 2 }),
        bad,
        trade({ ts: H2 + 90, usd: 40_000 }),
      ],
      RULE,
      H2 + 90,
    );
    expect(m.get(H2)?.all).toEqual({ n: 1, usd: 20_000, buy: 20_000 });
  });

  it("线是合计不小于它(正好压线也算)", () => {
    const m = orderHourFlows(
      [
        trade({ ts: H2, usd: 6_000 }),
        trade({ ts: H2 + 10, usd: 4_000 }),
        trade({ ts: H2 + 20, usd: 1_000_000, wallet: W2, side: "SELL" }),
      ],
      RULE,
      H3,
    );
    const h = m.get(H2);
    expect(h?.lines).toEqual([
      { n: 2, usd: 1_010_000, buy: 10_000 },
      { n: 1, usd: 1_000_000, buy: 0 },
      { n: 1, usd: 1_000_000, buy: 0 },
      { n: 1, usd: 1_000_000, buy: 0 },
    ]);
  });
});

describe("runFlowBuckets 的合单列", () => {
  it("验收 3:四笔各 3 万的合单,逐笔口径不进 5 万线,合单口径进 5 万线", async () => {
    const db = openDb(":memory:");
    await run(
      db,
      [0, 40, 80, 120].map((d) => trade({ ts: H2 + 600 + d, usd: 30_000 })),
      H3 + 5 * 60,
    );
    const f = fillRow(db, H2);
    expect([f.fills, f.fills_50k, f.usd_50k]).toEqual([4, 0, 0]);
    expect(orderRow(db, H2)).toEqual({
      ord_n: 1,
      ord_usd: 120_000,
      ord_n_10k: 1,
      ord_usd_10k: 120_000,
      ord_n_50k: 1,
      ord_usd_50k: 120_000,
      ord_n_100k: 1,
      ord_usd_100k: 120_000,
      ord_n_1m: 0,
      ord_usd_1m: 0,
      ord_buy: 120_000,
      ord_buy_10k: 120_000,
      ord_buy_50k: 120_000,
    });
    db.close();
  });

  it("验收 4:59 分 30 秒开始、跨进下一个小时的合单,金额全记在开始的那个小时,定稿之后不再变", async () => {
    const db = openDb(":memory:");
    const fills = [0, 60, 120, 180].map((d) =>
      trade({ ts: H2 + 3_570 + d, usd: 20_000, side: "SELL" }),
    );
    // 03:05:一张合单的四笔都看到了,首笔在 02:59:30。
    await run(db, fills, H3 + 5 * 60);
    expect(orderRow(db, H2)).toMatchObject({
      ord_n: 1,
      ord_usd: 80_000,
      ord_buy: 0,
    });
    expect(orderRow(db, H3)).toMatchObject({ ord_n: 0, ord_usd: 0 });
    // 逐笔:前一笔在 02 点,后三笔在 03 点。
    expect([fillRow(db, H2).fills, fillRow(db, H3).fills]).toEqual([1, 3]);
    // 03:10 定稿;之后窗口里多了一笔(晚到的、也是同一张合单的)也不再改。
    const settle = H3 + FLOW_SETTLE_SEC;
    const r = await run(db, fills, settle);
    expect(r.settled).toEqual([H2]);
    const frozen = orderRow(db, H2);
    await run(
      db,
      [...fills, trade({ ts: H2 + 3_570 + 200, usd: 20_000, side: "SELL" })],
      settle + 300,
    );
    expect(orderRow(db, H2)).toEqual(frozen);
    expect(frozen).toMatchObject({ ord_n: 1, ord_usd: 80_000 });
    db.close();
  });

  it("没有合单开始的小时是 0,不是 NULL", async () => {
    const db = openDb(":memory:");
    await run(db, [], H3 + 5 * 60);
    expect(orderRow(db, H2)).toMatchObject({
      ord_n: 0,
      ord_usd: 0,
      ord_n_1m: 0,
      ord_buy_50k: 0,
    });
    db.close();
  });

  it("验收 2:窗口起点之后 600 秒以内开始的小时,合单列写 NULL,逐笔列照常写", async () => {
    const db = openDb(":memory:");
    // 窗口只盖到 01:52:窗口完整覆盖的第一个小时是 02:00,它比 01:52 + 600 秒早,合单列 NULL。
    await run(db, [trade({ ts: H2 + 100, usd: 30_000 })], H3 + 5 * 60, {
      effectiveSinceSec: H2 - 8 * 60,
    });
    expect(fillRow(db, H2)).toMatchObject({ fills: 1, usd: 30_000 });
    expect(allNull(orderRow(db, H2))).toBe(true);
    // 03:00 那个小时不受影响。
    expect(orderRow(db, H3)).toMatchObject({ ord_n: 0 });
    // 起点在 01:50:02:00 正好是起点 + 600 秒,算盖住了。
    const db2 = openDb(":memory:");
    await run(db2, [trade({ ts: H2 + 100, usd: 30_000 })], H3 + 5 * 60, {
      effectiveSinceSec: H2 - 10 * 60,
    });
    expect(orderRow(db2, H2)).toMatchObject({ ord_n: 1, ord_usd: 30_000 });
    db.close();
    db2.close();
  });

  it("截断的余量跟着合单引擎的最长时长;间隔也读配置", async () => {
    const db = openDb(":memory:");
    setOrderEngineConfig(db, {
      ...DEFAULT_ORDER_ENGINE,
      gapSec: 60,
      maxSpanSec: 900,
    });
    const fills = [0, 90].map((d) =>
      trade({ ts: H2 + 1_000 + d, usd: 30_000 }),
    );
    // 窗口起点 01:46,加 900 秒是 02:01;02:00 那个小时开始得比它早,NULL。
    await run(db, fills, H3 + 5 * 60, { effectiveSinceSec: H2 - 14 * 60 });
    expect(allNull(orderRow(db, H2))).toBe(true);
    // 窗口完整:相邻 90 秒 > 60 秒,切成两张。
    await run(db, fills, H3 + 6 * 60);
    expect(orderRow(db, H2)).toMatchObject({ ord_n: 2, ord_n_50k: 0 });
    db.close();
  });

  it("老数据:上线后第一轮把窗口完整覆盖、已经定稿的小时补上合单列,只动这几列;更早的、截断的留 NULL", async () => {
    const db = openDb(":memory:");
    const now = H3 + 20 * 60;
    // 改动前写下的三个小时:00:00(窗口外)、01:00、02:00,都已经定稿;合单列是 NULL。
    const mark = db.prepare(
      "INSERT INTO series_flow_hour (ts, through, fills, usd, updated_at) VALUES (?, ?, ?, ?, ?)",
    );
    const H0 = H1 - HOUR_SEC;
    for (const h of [H0, H1, H2])
      mark.run(h, h + HOUR_SEC, 9, 99_999, h + HOUR_SEC + 700);
    const fills = [
      ...[0, 50].map((d) => trade({ ts: H1 + 2_000 + d, usd: 40_000 })),
      trade({ ts: H2 + 10, usd: 3_000, side: "SELL" }),
    ];
    // 窗口从 00:30 起:00:00 那个小时窗口没盖住;01:00 比 00:30 + 600 秒晚,补得上。
    const r = await run(db, fills, now, { effectiveSinceSec: H0 + 30 * 60 });
    expect(r.orderFilled).toEqual([H1, H2]);
    expect(orderRow(db, H1)).toMatchObject({
      ord_n: 1,
      ord_usd: 80_000,
      ord_n_50k: 1,
      ord_buy: 80_000,
    });
    expect(orderRow(db, H2)).toMatchObject({
      ord_n: 1,
      ord_usd: 3_000,
      ord_buy: 0,
    });
    expect(allNull(orderRow(db, H0))).toBe(true);
    // 逐笔的列和 updated_at 不动。
    for (const h of [H1, H2]) {
      expect(fillRow(db, h)).toMatchObject({
        fills: 9,
        usd: 99_999,
        updated_at: h + HOUR_SEC + 700,
      });
    }
    expect(flowLogLine(r)).toBe(
      "[flow] order columns filled 2026-11-10T01h … 2026-11-10T02h",
    );
    // 下一轮不再补(已经有了),日志也不出。
    const again = await run(db, fills, now + 300, {
      effectiveSinceSec: H0 + 35 * 60,
    });
    expect(again.orderFilled).toBeUndefined();
    expect(flowLogLine(again)).toBeNull();
    db.close();
  });

  it("老数据:截断余量以内的定稿小时不补", async () => {
    const db = openDb(":memory:");
    db.prepare(
      "INSERT INTO series_flow_hour (ts, through, fills, usd, updated_at) VALUES (?, ?, 1, 2000, ?)",
    ).run(H1, H2, H2 + 700);
    // 窗口从 00:55 起:01:00 比 00:55 + 600 秒早。
    const r = await run(db, [], H3 + 20 * 60, {
      effectiveSinceSec: H1 - 5 * 60,
    });
    expect(r.orderFilled).toBeUndefined();
    expect(allNull(orderRow(db, H1))).toBe(true);
    db.close();
  });

  it("日志:定稿的那一轮顺带写补了哪几个小时", () => {
    expect(
      flowLogLine({
        hours: [H2, H3],
        settled: [H2],
        rows: 3,
        fills: 4,
        pruned: 0,
        skipped: false,
        orderFilled: [H1],
      }),
    ).toBe(
      "[flow] settled 2026-11-10T02h · 2 hour(s) recomputed · 3 rows · 4 fills · order columns filled 2026-11-10T01h",
    );
  });
});

describe("验收 1:逐笔列和改动前逐字节相同", () => {
  it("同一段成交流、同样的 52 轮:每一轮之后的逐笔几列和最后的逐市场行,和改动前的代码跑出来的一样", async () => {
    const golden = readFileSync(
      join(__dirname, "orders", "fixtures", "flowRun.golden.json"),
      "utf8",
    );
    const { snapshot, db } = await runFlowFixture(true);
    try {
      expect(JSON.stringify(snapshot, null, 1) + "\n").toBe(golden);
      // 合单列确实写了(不是全空):读全的小时里有合单,而且张数不多于笔数。
      const rows = db!
        .prepare(
          "SELECT ts, through, fills, ord_n, ord_usd, usd FROM series_flow_hour WHERE ord_n IS NOT NULL AND fills > 0 ORDER BY ts",
        )
        .all() as {
        ts: number;
        through: number;
        fills: number;
        ord_n: number;
        ord_usd: number;
        usd: number;
      }[];
      const whole = rows.filter((r) => r.through === r.ts + 3600);
      expect(whole.length).toBeGreaterThan(3);
      for (const r of whole) {
        expect(r.ord_n).toBeGreaterThan(0);
        expect(r.ord_n).toBeLessThanOrEqual(r.fills);
      }
      expect(whole.some((r) => r.ord_n < r.fills)).toBe(true);
      // 每笔成交只进一张合单、每张合单只进一个小时:窗口开头没有被截断的合单,合计和逐笔一样;
      // 只是跨整点的合单整张记在开始的小时,单个小时的两个口径不一定相等。
      const sum = (k: "usd" | "ord_usd") => rows.reduce((s, r) => s + r[k], 0);
      expect(sum("ord_usd")).toBe(sum("usd"));
      expect(rows.some((r) => r.ord_usd !== r.usd)).toBe(true);
      // 最后那个没走完的小时只有 03:59 开始的那张合单的后两笔:逐笔记 2 笔,合单记 0 张。
      const last = rows[rows.length - 1];
      expect(last.through).toBeLessThan(last.ts + 3600);
      expect([last.fills, last.ord_n, last.ord_usd]).toEqual([2, 0, 0]);
    } finally {
      db?.close();
    }
  });
});
