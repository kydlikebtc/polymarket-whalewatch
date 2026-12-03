import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { describe, expect, it } from "vitest";
import { DEFAULT_CONDITIONS } from "../alertConditions";
import { openDb, type DB } from "../db";
import type { Trade } from "../types";
import { fakeTxHash, fakeWallet } from "./fixtures/dec03";
import {
  buildGapStatsReport,
  commitGapRound,
  countRound,
  eligibleFills,
  FULL_DAY_SLACK_SEC,
  GAP_BUCKETS,
  GAP_CANDIDATES_SEC,
  GAP_KEEP_DAYS,
  GAP_LAG_SEC,
  GAP_LOOKBACK_SEC,
  GAP_THROUGH_KEY,
  gapBucket,
  gapDeclarations,
  loadGapStatsReport,
  NO_PREV_BUCKET,
  pickGapWindow,
  planGapRound,
  prepareGapRound,
  readGapThrough,
  runGapStats,
  utcDay,
  type GapCount,
} from "./gapStats";

// S7 成交间隔的七天实测（拆单聚合 P5）。成交是造出来的（假钱包、假交易哈希）；库是内存库。

const DAY = 86_400;
const HOUR = 3_600;
const WINDOW_SEC = 6 * HOUR;
const COND = {
  side: DEFAULT_CONDITIONS.side,
  minPrice: DEFAULT_CONDITIONS.minPrice,
  maxPrice: DEFAULT_CONDITIONS.maxPrice,
  minUsd: DEFAULT_CONDITIONS.minUsd,
};

let txn = 0;
const W1 = fakeWallet(1);
const W2 = fakeWallet(2);
/** 一笔成交：默认钱包 W1、代币 tokA、买入、价格 0.5，金额直接给。 */
const tr = (ts: number, usd: number, over: Partial<Trade> = {}): Trade => {
  const price = over.price ?? 0.5;
  return {
    proxyWallet: W1,
    side: "BUY",
    asset: "tokA",
    conditionId: "0xc1",
    size: usd / price,
    price,
    timestamp: ts,
    title: "t",
    slug: "",
    eventSlug: "",
    outcome: "Yes",
    outcomeIndex: 0,
    transactionHash: fakeTxHash(++txn),
    ...over,
  };
};

/** 上游给窗口的样子：近 6 小时、新的在前。 */
const windowOf = (all: readonly Trade[], windowAtSec: number): Trade[] =>
  all
    .filter(
      (t) =>
        t.timestamp >= windowAtSec - WINDOW_SEC && t.timestamp < windowAtSec,
    )
    .sort((a, b) => b.timestamp - a.timestamp);

const round = (
  db: DB,
  all: readonly Trade[],
  windowAtSec: number,
  over: {
    effectiveSinceSec?: number;
    truncated?: boolean;
    sideFailed?: boolean;
  } = {},
) =>
  runGapStats({
    db,
    trades: windowOf(all, windowAtSec).filter(
      (t) => t.timestamp >= (over.effectiveSinceSec ?? -Infinity),
    ),
    windowAtSec,
    effectiveSinceSec: over.effectiveSinceSec ?? windowAtSec - WINDOW_SEC,
    truncated: over.truncated ?? false,
    sideFailed: over.sideFailed ?? false,
    conditions: COND,
  });

interface Row {
  day: string;
  kind: string;
  bucket: string;
  n: number;
  usd: number;
}
const rowsOf = (db: DB): Row[] =>
  db
    .prepare(
      "SELECT day, kind, bucket, n, usd FROM order_gap_stats ORDER BY day, kind, bucket",
    )
    .all() as Row[];
/** 某一类、某个桶跨天的合计。 */
const tally = (
  rows: readonly (Row | GapCount)[],
  kind: string,
  bucket: string,
) =>
  rows
    .filter((r) => r.kind === kind && r.bucket === bucket)
    .reduce((s, r) => ({ n: s.n + r.n, usd: s.usd + r.usd }), { n: 0, usd: 0 });
/** 按 (天, 类, 桶) 摊平成可比的字典；金额取到分，免得加法次序带来的尾差。 */
const flat = (rows: readonly (Row | GapCount)[]) =>
  Object.fromEntries(
    rows
      .filter((r) => r.kind !== "cover" && r.n !== 0)
      .map((r) => [
        `${r.day}|${r.kind}|${r.bucket}`,
        [r.n, Math.round(r.usd * 100)],
      ])
      .sort(([a], [b]) => String(a).localeCompare(String(b))),
  );

// 2026-12-03 00:00 UTC
const D3 = Date.UTC(2026, 11, 3) / 1000;

describe("gapBucket", () => {
  it.each([
    [0, "0"],
    [1, "1-5"],
    [5, "1-5"],
    [6, "6-15"],
    [30, "16-30"],
    [60, "31-60"],
    [61, "61-90"],
    [60.5, "61-90"],
    [90, "61-90"],
    [120, "91-120"],
    [121, "121-180"],
    [180, "121-180"],
    [181, "181-240"],
    [240, "181-240"],
    [241, "241-300"],
    [300, "241-300"],
    [301, "301-360"],
    [360, "301-360"],
    [361, "361-600"],
    [600, "361-600"],
    [601, "601-1800"],
    [1800, "601-1800"],
    [1801, "1801-3600"],
    [3600, "1801-3600"],
    [3601, "3601+"],
    [50 * DAY, "3601+"],
    [-3, "0"],
  ])("%s 秒落进 %s", (gap, key) => {
    expect(gapBucket(gap)).toBe(key);
  });

  it("桶首尾相接、不重叠，最后一个没有上界", () => {
    for (let i = 1; i < GAP_BUCKETS.length; i++) {
      expect(GAP_BUCKETS[i].lo).toBe((GAP_BUCKETS[i - 1].hi as number) + 1);
    }
    expect(GAP_BUCKETS[0].lo).toBe(0);
    expect(GAP_BUCKETS[GAP_BUCKETS.length - 1].hi).toBeNull();
  });

  it("每个候选间隔 g 和 2g 都正好是桶的边界，第 1 条按桶算得准", () => {
    const edges = new Set(GAP_BUCKETS.map((b) => b.hi));
    for (const g of GAP_CANDIDATES_SEC) {
      expect(edges.has(g), `${g}`).toBe(true);
      expect(edges.has(2 * g), `${2 * g}`).toBe(true);
    }
  });
});

describe("eligibleFills", () => {
  it("按提醒条件筛方向和价格区间（95¢ 本身算，高于它不算），成交时间不是有限数的丢掉", () => {
    const fills = eligibleFills(
      [
        tr(100, 3000, { price: 0.95 }),
        tr(101, 3000, { price: 0.951 }),
        tr(102, 3000, { side: "SELL" }),
        tr(Number.NaN, 3000),
      ],
      COND,
    );
    expect(fills.map((f) => [f.ts, f.side])).toEqual([
      [100, "BUY"],
      [102, "SELL"],
    ]);
    expect(fills[0].usd).toBeCloseTo(3000, 6);
    const buyOnly = eligibleFills(
      [tr(100, 3000), tr(102, 3000, { side: "SELL" })],
      { ...COND, side: "BUY", minPrice: 0.4 },
    );
    expect(buyOnly.map((f) => f.ts)).toEqual([100]);
    expect(
      eligibleFills([tr(100, 3000, { price: 0.3 })], {
        ...COND,
        minPrice: 0.4,
      }),
    ).toEqual([]);
  });
});

describe("countRound", () => {
  it("gap：每笔和同键上一笔的间隔，只记成交时间在段内的；段外更早的成交只当「上一笔」", () => {
    const t0 = D3 + 1000;
    const trades = [
      tr(t0, 3000), // 段外，只当上一笔
      tr(t0 + 30, 4000), // 30 秒 → 16-30
      tr(t0 + 30, 5000), // 同一秒 → 0
      tr(t0 + 230, 6000), // 200 秒 → 181-240
      tr(t0 + 240, 7000, { proxyWallet: W2 }), // 别的钱包：没有上一笔
      tr(t0 + 250, 8000, { asset: "tokB" }), // 别的代币：没有上一笔
      tr(t0 + 260, 9000, { side: "SELL" }), // 别的方向：没有上一笔
      tr(t0 + 270, 9500, { proxyWallet: W1.toUpperCase().replace("0X", "0x") }), // 大小写不同算同一个钱包：40 秒
      tr(t0 + 280, 1, { price: 0.99 }), // 不能进合单
    ];
    const rows = countRound(trades, { from: t0 + 1, to: t0 + 300 }, COND);
    expect(tally(rows, "gap", "16-30")).toEqual({ n: 1, usd: 4000 });
    expect(tally(rows, "gap", "0")).toEqual({ n: 1, usd: 5000 });
    expect(tally(rows, "gap", "181-240")).toEqual({ n: 1, usd: 6000 });
    expect(tally(rows, "gap", "31-60")).toEqual({ n: 1, usd: 9500 });
    expect(tally(rows, "gap", NO_PREV_BUCKET)).toEqual({ n: 3, usd: 24000 });
    const gapN = rows
      .filter((r) => r.kind === "gap")
      .reduce((s, r) => s + r.n, 0);
    expect(gapN).toBe(7);
    // 段是左闭右开：t0 那笔不在段内，t0 + 300 也不算。
    const edge = countRound(
      [tr(t0, 3000), tr(t0 + 300, 3000)],
      { from: t0, to: t0 + 300 },
      COND,
    );
    expect(tally(edge, "gap", NO_PREV_BUCKET).n).toBe(1);
    expect(tally(edge, "gap", "241-300").n).toBe(0);
  });

  it("合单在收单时刻落在段内的那一轮计一次：收单时刻 = min(末笔 + g, 首笔 + 600)", () => {
    const t0 = D3 + 10_000;
    // 三笔小单（4k、4k、4k）间隔 50 秒：g ≥ 60 时是一张 1.2 万的全小单合单。
    const small = [tr(t0, 4000), tr(t0 + 50, 4000), tr(t0 + 100, 4000)];
    // 收单：g=60 → t0+160，g=90 → t0+190，g=120 → t0+220，g=180 → t0+280。
    const rows = countRound(small, { from: t0 + 150, to: t0 + 200 }, COND);
    expect(tally(rows, "sess60", "all")).toEqual({ n: 1, usd: 12000 });
    expect(tally(rows, "sess60", "qualified")).toEqual({ n: 1, usd: 12000 });
    expect(tally(rows, "sess60", "small_only")).toEqual({ n: 1, usd: 12000 });
    expect(tally(rows, "sess60", "anchored").n).toBe(0);
    expect(tally(rows, "sess60", "alertable_fills").n).toBe(0);
    expect(tally(rows, "sess90", "all").n).toBe(1);
    expect(tally(rows, "sess120", "all").n).toBe(0); // t0+220 在段外
    expect(tally(rows, "sess180", "all").n).toBe(0);

    // 一笔过门槛的大单带一笔小单：含过门槛单笔；合计不过门槛的只进 all。
    const t1 = t0 + 5_000;
    const mixed = [
      tr(t1, 15_000),
      tr(t1 + 30, 3000),
      tr(t1 + 2_000, 3000), // 单独一张 3k，合计不过门槛
    ];
    const r2 = countRound(mixed, { from: t1, to: t1 + 3_000 }, COND);
    expect(tally(r2, "sess120", "all")).toEqual({ n: 2, usd: 21_000 });
    expect(tally(r2, "sess120", "qualified")).toEqual({ n: 1, usd: 18_000 });
    expect(tally(r2, "sess120", "anchored")).toEqual({ n: 1, usd: 18_000 });
    expect(tally(r2, "sess120", "small_only").n).toBe(0);
    expect(tally(r2, "sess120", "alertable_fills")).toEqual({
      n: 1,
      usd: 15_000,
    });
  });

  it("最长 600 秒：每 100 秒一笔、连着 15 分钟，按首笔起 600 秒切开", () => {
    const t0 = D3 + 20_000;
    const chain = Array.from({ length: 10 }, (_, i) => tr(t0 + i * 100, 3000));
    const rows = countRound(chain, { from: t0, to: t0 + 2_000 }, COND);
    // g=120：[t0, t0+600] 7 笔 → 收单 t0+600；[t0+700, t0+900] 3 笔 → 收单 t0+1020。
    expect(tally(rows, "sess120", "all")).toEqual({ n: 2, usd: 30_000 });
    // g=60：每笔隔 100 秒，一笔一张。
    expect(tally(rows, "sess60", "all").n).toBe(10);
  });

  it("记在哪天：gap 按成交时间，合单按收单时刻（跨零点的合单记在第二天）", () => {
    const t0 = D3 - 100; // 12 月 2 日 23:58:20
    const rows = countRound(
      [tr(t0, 6000), tr(t0 + 40, 6000)],
      { from: t0, to: t0 + 1_000 },
      COND,
    );
    const gap = rows.filter((r) => r.kind === "gap");
    expect(gap.every((r) => r.day === "2026-12-02")).toBe(true);
    const sess = rows.filter((r) => r.kind === "sess120");
    expect(sess.length).toBeGreaterThan(0);
    expect(sess.every((r) => r.day === "2026-12-03")).toBe(true);
  });
});

describe("planGapRound", () => {
  const at = D3 + 12 * HOUR;
  const full = at - WINDOW_SEC;
  it("第一次（没有标记）：从窗口最早的一端往后 13 分钟起，到抓窗口的时刻减 10 分钟", () => {
    expect(GAP_LOOKBACK_SEC).toBe(780);
    expect(GAP_LAG_SEC).toBe(600);
    expect(
      planGapRound({
        through: null,
        windowAtSec: at,
        effectiveSinceSec: full,
        sideFailed: false,
      }),
    ).toEqual({
      process: { from: full + 780, to: at - 600 },
      missing: null,
      to: at - 600,
    });
  });

  it("第一次碰上一边方向没抓到：不处理，也不立标记", () => {
    expect(
      planGapRound({
        through: null,
        windowAtSec: at,
        effectiveSinceSec: at - 100,
        sideFailed: true,
      }),
    ).toBeNull();
  });

  it("第一次碰上很短的窗口：什么都不处理，但立下标记", () => {
    expect(
      planGapRound({
        through: null,
        windowAtSec: at,
        effectiveSinceSec: at - 900,
        sideFailed: false,
      }),
    ).toEqual({ process: null, missing: null, to: at - 600 });
  });

  it("有标记：接着处理到段尾；段尾不比标记新就什么都不做", () => {
    const through = at - 900;
    expect(
      planGapRound({
        through,
        windowAtSec: at,
        effectiveSinceSec: full,
        sideFailed: false,
      }),
    ).toEqual({
      process: { from: through, to: at - 600 },
      missing: null,
      to: at - 600,
    });
    for (const windowAtSec of [at - 300, at - 3_600]) {
      expect(
        planGapRound({
          through,
          windowAtSec,
          effectiveSinceSec: windowAtSec - WINDOW_SEC,
          sideFailed: false,
        }),
      ).toBeNull();
    }
  });

  it("有标记时一边方向没抓到：整轮跳过，标记不动（这一段留给下一轮的窗口）", () => {
    for (const effectiveSinceSec of [at - 200, full]) {
      expect(
        planGapRound({
          through: at - 900,
          windowAtSec: at,
          effectiveSinceSec,
          sideFailed: true,
        }),
      ).toBeNull();
    }
  });

  it("窗口截断、够不着标记：够不着的那段记缺口，剩下的照常处理", () => {
    // 窗口只回看到 50 分钟前：50 − 13 = 37 分钟前以后的才算，标记在 2 小时前。
    const through = at - 2 * HOUR;
    const since = at - 50 * 60;
    expect(
      planGapRound({
        through,
        windowAtSec: at,
        effectiveSinceSec: since,
        sideFailed: false,
      }),
    ).toEqual({
      process: { from: since + 780, to: at - 600 },
      missing: { from: through, to: since + 780 },
      to: at - 600,
    });
    // 只回看到 15 分钟前：整段都是缺口。
    expect(
      planGapRound({
        through: at - 900,
        windowAtSec: at,
        effectiveSinceSec: at - 900,
        sideFailed: false,
      }),
    ).toEqual({
      process: null,
      missing: { from: at - 900, to: at - 600 },
      to: at - 600,
    });
  });

  it("停机 8 小时后回来：标记在窗口外，中间那段记缺口", () => {
    const through = at - 8 * HOUR;
    const plan = planGapRound({
      through,
      windowAtSec: at,
      effectiveSinceSec: full,
      sideFailed: false,
    });
    expect(plan).toEqual({
      process: { from: full + 780, to: at - 600 },
      missing: { from: through, to: full + 780 },
      to: at - 600,
    });
  });
});

describe("runGapStats", () => {
  it("验收 1：同一份窗口连续喂两轮，计数不重复；进度标记只前进不后退", () => {
    const db = openDb(":memory:");
    try {
      const t0 = D3 + 3 * HOUR;
      const all = [tr(t0, 3000), tr(t0 + 40, 4000), tr(t0 + 100, 12_000)];
      const at = t0 + 3_000;
      const first = round(db, all, at);
      expect(first.through).toBe(at - 600);
      expect(first.fills).toBe(3);
      const after1 = rowsOf(db);
      expect(readGapThrough(db)).toBe(at - 600);

      // 同一份窗口再喂一次：什么都不写，标记不动。
      const again = round(db, all, at);
      expect(again).toEqual({
        processed: null,
        missingSec: 0,
        fills: 0,
        through: null,
        claimedElsewhere: false,
      });
      expect(rowsOf(db)).toEqual(after1);
      // 更早的窗口：标记不往回走。
      expect(round(db, all, at - 300).through).toBeNull();
      expect(readGapThrough(db)).toBe(at - 600);
      // 下一轮往前走 300 秒。
      expect(round(db, all, at + 300).through).toBe(at - 300);
      expect(readGapThrough(db)).toBe(at - 300);
      expect(tally(rowsOf(db), "gap", NO_PREV_BUCKET).n).toBe(1);
      expect(
        rowsOf(db)
          .filter((r) => r.kind === "gap")
          .reduce((s, r) => s + r.n, 0),
      ).toBe(3);
      expect(tally(rowsOf(db), "cover", "rounds").n).toBe(2);
    } finally {
      db.close();
    }
  });

  it("验收 2：跨轮的合单只在收单那一轮计一次", () => {
    const db = openDb(":memory:");
    try {
      // 第一轮段尾 X。合单的四笔两笔在 X 之前、两笔在 X 之后，g=120 下收单在 X + 210。
      const X = D3 + 5 * HOUR;
      const all = [
        tr(X - 100, 3000),
        tr(X - 40, 3000),
        tr(X + 30, 3000),
        tr(X + 90, 3000),
      ];
      // 先立标记：上一轮处理到 X − 300。
      db.prepare("INSERT INTO config (key, value) VALUES (?, ?)").run(
        GAP_THROUGH_KEY,
        String(X - 300),
      );
      round(db, all, X + 600); // 处理 [X − 300, X)：窗口里看得到后两笔，收单在段外
      expect(tally(rowsOf(db), "sess120", "all").n).toBe(0);
      expect(tally(rowsOf(db), "gap", NO_PREV_BUCKET).n).toBe(1);
      expect(tally(rowsOf(db), "gap", "31-60").n).toBe(1);

      round(db, all, X + 900); // 处理 [X, X + 300)：收单 X + 210 在段内
      expect(tally(rowsOf(db), "sess120", "all")).toEqual({
        n: 1,
        usd: 12_000,
      });
      expect(tally(rowsOf(db), "sess120", "small_only").n).toBe(1);
      // g=60：60 秒一段、70 秒断开，[X−100, X−40] 收单 X + 20 和 [X+30, X+90] 收单 X + 150，都在第二轮。
      expect(tally(rowsOf(db), "sess60", "all").n).toBe(2);

      round(db, all, X + 1_200); // 同一张合单还在窗口里，收单不在段内，不再计
      expect(tally(rowsOf(db), "sess120", "all").n).toBe(1);
      expect(tally(rowsOf(db), "sess60", "all").n).toBe(2);
      // 每笔的间隔也只记一次。
      const gaps = rowsOf(db).filter((r) => r.kind === "gap");
      expect(gaps.reduce((s, r) => s + r.n, 0)).toBe(4);
    } finally {
      db.close();
    }
  });

  it("验收 3：窗口截断的一轮产生缺口行，报告写出缺口在哪天", () => {
    const db = openDb(":memory:");
    try {
      const at = D3 + 8 * HOUR;
      const all = [tr(at - 2 * HOUR, 3000), tr(at - 700, 3000)];
      round(db, all, at); // 第一次：立标记 at − 600
      // 下一轮窗口只回看到 15 分钟前（截断）：段 [at − 600, at − 300) 往前看不够，记成缺口。
      const r = round(db, all, at + 300, {
        effectiveSinceSec: at + 300 - 900,
        truncated: true,
      });
      expect(r).toMatchObject({ processed: null, missingSec: 300 });
      expect(readGapThrough(db)).toBe(at - 300);
      const rows = rowsOf(db);
      expect(tally(rows, "cover", "missing").n).toBe(300);
      expect(tally(rows, "cover", "truncated_rounds").n).toBe(1);
      expect(tally(rows, "cover", "rounds").n).toBe(2);

      const report = loadGapStatsReport(db, at + 400);
      expect(report.coverage.missingSec).toBe(300);
      expect(report.coverage.missingDays).toEqual([
        { day: "2026-12-03", sec: 300 },
      ]);
      expect(report.coverage.truncatedRounds).toBe(1);
      expect(report.gateA.sufficient).toBe(false);
    } finally {
      db.close();
    }
  });

  it("一边方向没抓到的一轮什么都不写、标记不动；下一轮从原处接着算，没有缺口", () => {
    const db = openDb(":memory:");
    try {
      const at = D3 + 9 * HOUR;
      const all = [tr(at - HOUR, 3000), tr(at - 500, 4000), tr(at - 250, 5000)];
      // 第一次就碰上：不立标记。
      const none = round(db, all, at, { sideFailed: true, truncated: true });
      expect(none.through).toBeNull();
      expect(rowsOf(db)).toEqual([]);
      expect(readGapThrough(db)).toBeNull();
      round(db, all, at);
      expect(readGapThrough(db)).toBe(at - 600);
      const before = rowsOf(db);
      // 有标记以后碰上两轮：库和标记都不动。
      for (const next of [at + 300, at + 600]) {
        const r = round(db, all, next, { sideFailed: true, truncated: true });
        expect(r).toMatchObject({ processed: null, missingSec: 0, fills: 0 });
        expect(r.through).toBeNull();
      }
      expect(rowsOf(db)).toEqual(before);
      expect(readGapThrough(db)).toBe(at - 600);
      // 恢复后的一轮把这 15 分钟一次算完：两笔都记上，没有缺口。
      const back = round(db, all, at + 900);
      expect(back).toMatchObject({
        processed: { from: at - 600, to: at + 300 },
        missingSec: 0,
        fills: 2,
      });
      const rows = rowsOf(db);
      expect(tally(rows, "cover", "missing").n).toBe(0);
      expect(tally(rows, "cover", "rounds").n).toBe(2);
      expect(
        rows.filter((r) => r.kind === "gap").reduce((s, r) => s + r.n, 0),
      ).toBe(3);
    } finally {
      db.close();
    }
  });

  it("一边方向连着失败、比窗口能回看的还久：恢复后够不着的那段记缺口", () => {
    const db = openDb(":memory:");
    try {
      const at = D3 + 2 * HOUR;
      round(db, [], at);
      // 7 个小时里每轮都只抓到一边。
      for (let next = at + 300; next < at + 7 * HOUR; next += 300) {
        round(db, [], next, { sideFailed: true, truncated: true });
      }
      expect(readGapThrough(db)).toBe(at - 600);
      const back = at + 7 * HOUR;
      const r = round(db, [], back);
      const edge = back - WINDOW_SEC + GAP_LOOKBACK_SEC;
      expect(r).toMatchObject({
        processed: { from: edge, to: back - 600 },
        missingSec: edge - (at - 600),
      });
      expect(tally(rowsOf(db), "cover", "missing").n).toBe(edge - (at - 600));
    } finally {
      db.close();
    }
  });

  it("两个引擎进程同库：读到同一个标记的两轮只有先写的那轮算数，后写的什么都不写", () => {
    const dir = mkdtempSync(join(tmpdir(), "gap-claim-"));
    const path = join(dir, "db.sqlite");
    const a = openDb(path);
    const b = openDb(path);
    try {
      const t0 = D3 + 3 * HOUR;
      const all = [tr(t0, 3000), tr(t0 + 40, 4000), tr(t0 + 100, 12_000)];
      const input = (db: DB, at: number) => ({
        db,
        trades: windowOf(all, at),
        windowAtSec: at,
        effectiveSinceSec: at - WINDOW_SEC,
        truncated: false,
        sideFailed: false,
        conditions: COND,
      });
      const gapTotal = () =>
        rowsOf(a)
          .filter((r) => r.kind === "gap")
          .reduce((s, r) => s + r.n, 0);

      // 第一次：两个进程都还没看到标记。b 先写完，a 后写认领不到。
      const at = t0 + 3_000;
      const pendingA = prepareGapRound(input(a, at));
      expect(pendingA?.seen).toBeUndefined();
      expect(runGapStats(input(b, at + 20))).toMatchObject({
        through: at + 20 - 600,
        fills: 3,
        claimedElsewhere: false,
      });
      expect(commitGapRound(a, pendingA!)).toBe(false);
      expect(gapTotal()).toBe(3);
      expect(readGapThrough(a)).toBe(at + 20 - 600);

      // 有标记以后同样：a 读完标记，b 先推了标记，a 写不进去。
      const next = at + 300;
      const pendingA2 = prepareGapRound(input(a, next));
      expect(pendingA2?.seen).toBe(String(at + 20 - 600));
      runGapStats(input(b, next + 10));
      expect(commitGapRound(a, pendingA2!)).toBe(false);
      expect(readGapThrough(a)).toBe(next + 10 - 600);
      // a 的下一轮从 b 推到的地方接着算。
      expect(runGapStats(input(a, next + 300))).toMatchObject({
        processed: { from: next + 10 - 600, to: next + 300 - 600 },
        claimedElsewhere: false,
      });
      expect(gapTotal()).toBe(3);
      expect(tally(rowsOf(a), "cover", "rounds").n).toBe(3);
      // 反过来也一样：b 读完标记，a 先推了标记，b 写不进去。
      const pendingB = prepareGapRound(input(b, next + 600));
      runGapStats(input(a, next + 610));
      expect(commitGapRound(b, pendingB!)).toBe(false);
    } finally {
      a.close();
      b.close();
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);

  it("标记的原文是空串或不是正数：当没有标记，从窗口开头起算，并改写成正常的标记", () => {
    for (const bad of ["", "0", "-5", "abc"]) {
      const db = openDb(":memory:");
      try {
        db.prepare("INSERT INTO config (key, value) VALUES (?, ?)").run(
          GAP_THROUGH_KEY,
          bad,
        );
        expect(readGapThrough(db)).toBeNull();
        const at = D3 + 7 * HOUR;
        const r = round(db, [tr(at - HOUR, 3000)], at);
        expect(r).toMatchObject({
          processed: { from: at - WINDOW_SEC + GAP_LOOKBACK_SEC, to: at - 600 },
          missingSec: 0,
          claimedElsewhere: false,
        });
        expect(readGapThrough(db)).toBe(at - 600);
      } finally {
        db.close();
      }
    }
  });

  it("滑动窗口一轮轮地算，和整段成交一次算完的计数一模一样（跨零点，6 小时窗口，每 5 分钟一轮）", () => {
    // 8 个归并键，每个键一阵一阵地下单：一阵 1 到 8 笔，笔间 0 到 200 秒；阵间停 500 到 5,000 秒。
    let seed = 7;
    const rnd = () => {
      seed = (seed * 1_664_525 + 1_013_904_223) >>> 0;
      return seed / 2 ** 32;
    };
    const T0 = D3 - 6 * HOUR; // 12 月 2 日 18:00
    const T1 = T0 + 12 * HOUR; // 12 月 3 日 06:00
    const all: Trade[] = [];
    const keys = [
      { proxyWallet: W1, asset: "tokA", side: "BUY" as const },
      { proxyWallet: W1, asset: "tokA", side: "SELL" as const },
      { proxyWallet: W1, asset: "tokB", side: "BUY" as const },
      { proxyWallet: W2, asset: "tokA", side: "BUY" as const },
      { proxyWallet: fakeWallet(3), asset: "tokC", side: "BUY" as const },
      { proxyWallet: fakeWallet(4), asset: "tokC", side: "SELL" as const },
      { proxyWallet: fakeWallet(5), asset: "tokD", side: "BUY" as const },
      { proxyWallet: fakeWallet(6), asset: "tokE", side: "BUY" as const },
    ];
    for (const key of keys) {
      let t = T0 + Math.floor(rnd() * 3_000);
      while (t < T1) {
        const burst = 1 + Math.floor(rnd() * 8);
        for (let i = 0; i < burst && t < T1; i++) {
          const usd = 2_000 + Math.floor(rnd() * 28_000);
          const price = rnd() < 0.1 ? 0.99 : 0.5;
          all.push(tr(t, usd, { ...key, price }));
          t += rnd() < 0.15 ? 0 : 1 + Math.floor(rnd() * 200);
        }
        t += 500 + Math.floor(rnd() * 4_500);
      }
    }

    const db = openDb(":memory:");
    try {
      let firstFrom: number | null = null;
      let lastTo = 0;
      let rounds = 0;
      for (let at = T0 + WINDOW_SEC + 300; at <= T1 + 900; at += 300) {
        const r = round(db, all, at);
        if (r.processed) {
          firstFrom ??= r.processed.from;
          lastTo = r.processed.to;
        }
        rounds++;
      }
      expect(firstFrom).toBe(T0 + 300 + GAP_LOOKBACK_SEC);
      const once = countRound(all, { from: firstFrom!, to: lastTo }, COND);
      const stored = rowsOf(db);
      expect(flat(stored)).toEqual(flat(once));
      // 两天都有数；处理的秒数正好是整段，没有缺口。
      expect(new Set(stored.map((r) => r.day))).toEqual(
        new Set(["2026-12-02", "2026-12-03"]),
      );
      expect(tally(stored, "cover", "processed").n).toBe(lastTo - firstFrom!);
      expect(tally(stored, "cover", "missing").n).toBe(0);
      expect(tally(stored, "cover", "rounds").n).toBe(rounds);
      // 合单确实有跨轮的（不然这条测不出东西）：g=180 下比一轮的段（300 秒）长的合单有好几张。
      expect(tally(once, "sess180", "all").n).toBeGreaterThan(20);
      expect(tally(once, "sess120", "small_only").n).toBeGreaterThan(0);
      expect(tally(once, "sess120", "anchored").n).toBeGreaterThan(0);
    } finally {
      db.close();
    }
  });

  it(`清掉 ${GAP_KEEP_DAYS} 天以前的行，留下保留期内的`, () => {
    const db = openDb(":memory:");
    try {
      const at = D3 + 10 * HOUR;
      const ins = db.prepare(
        "INSERT INTO order_gap_stats (day, kind, bucket, n, usd) VALUES (?, 'gap', '0', 1, 0)",
      );
      const old = utcDay(at - 600 - (GAP_KEEP_DAYS + 1) * DAY);
      const kept = utcDay(at - 600 - (GAP_KEEP_DAYS - 1) * DAY);
      ins.run(old);
      ins.run(kept);
      round(db, [tr(at - HOUR, 3000)], at);
      const days = new Set(rowsOf(db).map((r) => r.day));
      expect(days.has(old)).toBe(false);
      expect(days.has(kept)).toBe(true);
    } finally {
      db.close();
    }
  });

  it("读库按天走主键，不扫全表", () => {
    const db = openDb(":memory:");
    try {
      const plan = db
        .prepare(
          "EXPLAIN QUERY PLAN SELECT day, kind, bucket, n, usd FROM order_gap_stats WHERE day >= ? ORDER BY day",
        )
        .all("2026-12-01") as { detail: string }[];
      expect(plan.map((p) => p.detail).join(" ")).toMatch(
        /SEARCH order_gap_stats USING (INDEX|PRIMARY KEY|COVERING INDEX)/,
      );
    } finally {
      db.close();
    }
  });
});

// ------------------------------------------------------------------ 读数

/** 一天的覆盖行：处理了几秒、缺了几秒。 */
const cover = (day: string, processed: number, missing = 0): Row[] => [
  { day, kind: "cover", bucket: "processed", n: processed, usd: 0 },
  ...(missing > 0
    ? [{ day, kind: "cover", bucket: "missing", n: missing, usd: 0 }]
    : []),
  { day, kind: "cover", bucket: "rounds", n: 288, usd: 0 },
];
const gapRow = (day: string, bucket: string, n: number, usd: number): Row => ({
  day,
  kind: "gap",
  bucket,
  n,
  usd,
});
const sessRow = (
  day: string,
  g: number,
  bucket: string,
  n: number,
  usd = 0,
): Row => ({ day, kind: `sess${g}`, bucket, n, usd });

const NOW = D3 + 6 * HOUR; // 今天是 12 月 3 日
const shift = (n: number) => utcDay(D3 + n * DAY);
const SEVEN = [-7, -6, -5, -4, -3, -2, -1].map(shift);

/**
 * 七天记全了，分布按笔数在 60 秒就过、按金额要到 90 秒：
 * 1-5 50 笔 10 万，31-60 40 笔 4 万，61-90 3 笔 1.2 万，91-120 1 笔 2 千，没有上一笔 6 笔 4.6 万。
 */
const fullWeek = (): Row[] => [
  ...SEVEN.flatMap((d) => cover(d, DAY)),
  gapRow(SEVEN[0], "1-5", 30, 60_000),
  gapRow(SEVEN[3], "1-5", 20, 40_000),
  gapRow(SEVEN[2], "31-60", 40, 40_000),
  gapRow(SEVEN[5], "61-90", 3, 12_000),
  gapRow(SEVEN[6], "91-120", 1, 2_000),
  gapRow(SEVEN[1], NO_PREV_BUCKET, 6, 46_000),
  sessRow(SEVEN[1], 90, "anchored", 10),
  sessRow(SEVEN[1], 90, "small_only", 2),
  sessRow(SEVEN[1], 120, "anchored", 10),
  sessRow(SEVEN[1], 120, "small_only", 9),
];

describe("pickGapWindow", () => {
  it("今天之前 7 天都记全了（处理加缺口不少于一天减半小时）就读这 7 天，今天不算", () => {
    const rows = [...fullWeek(), gapRow(shift(0), "1-5", 999, 1)];
    expect(pickGapWindow(rows, shift(0))).toEqual({
      kind: "full",
      days: SEVEN,
    });
    // 缺口也算记了：一天里 2 小时处理、22 小时缺口，照样算这一天记全了。
    const gappy = [
      ...SEVEN.slice(1).flatMap((d) => cover(d, DAY)),
      ...cover(SEVEN[0], 2 * HOUR, 22 * HOUR),
    ];
    expect(pickGapWindow(gappy, shift(0)).kind).toBe("full");
  });

  it("有一天差了半小时多一秒，就不满 7 天：读已有的几天连同今天", () => {
    const rows = [
      ...SEVEN.slice(1).flatMap((d) => cover(d, DAY)),
      ...cover(SEVEN[0], DAY - FULL_DAY_SLACK_SEC - 1),
      ...cover(shift(0), 6 * HOUR),
    ];
    expect(pickGapWindow(rows, shift(0))).toEqual({
      kind: "partial",
      days: [...SEVEN, shift(0)],
    });
    expect(
      pickGapWindow(
        [...cover(SEVEN[5], 3 * HOUR), ...cover(shift(0), HOUR)],
        shift(0),
      ),
    ).toEqual({ kind: "partial", days: [SEVEN[5], shift(0)] });
    expect(pickGapWindow([], shift(0))).toEqual({ kind: "empty", days: [] });
  });
});

describe("buildGapStatsReport", () => {
  it("验收 4：四个候选间隔的累计占比，第 1 条按笔数、按金额各找最小的 g，取较大的", () => {
    const r = buildGapStatsReport({ rows: fullWeek(), nowSec: NOW });
    expect(r.window.kind).toBe("full");
    expect(r.gaps.total).toEqual({ n: 100, usd: 200_000 });
    expect(r.gaps.none).toEqual({ n: 6, usd: 46_000 });
    expect(r.candidates.map((c) => c.gapSec)).toEqual([60, 90, 120, 180]);
    // 累计占比（间隔不超过 g）：笔数 90、93、94、94 笔；分母连「没有上一笔」的也算。
    expect(r.candidates.map((c) => c.within.shareN)).toEqual([
      0.9, 0.93, 0.94, 0.94,
    ]);
    expect(r.candidates.map((c) => c.within.shareUsd)).toEqual([
      0.7, 0.76, 0.77, 0.77,
    ]);
    // g 到 2g：60 秒按笔数 4%（过）、按金额 7%（不过）；90 秒两样都是 1%。
    expect(r.candidates[0].between).toMatchObject({
      n: 4,
      usd: 14_000,
      shareN: 0.04,
      shareUsd: 0.07,
    });
    expect(r.candidates[1].between).toMatchObject({
      shareN: 0.01,
      shareUsd: 0.01,
    });
    expect(r.gateA).toMatchObject({
      sufficient: true,
      reason: "ok",
      c1: { byCount: 60, byUsd: 90, gapSec: 90, verdict: "pass" },
      c2: { verdict: "pending" },
      // 第 3 条按第 1 条的 90 秒算：2 / 10。
      c3: {
        gapSec: 90,
        smallOnly: 2,
        anchored: 10,
        ratio: 0.2,
        verdict: "pass",
      },
    });
  });

  it("四个都不满足：第 1 条不过，第 3 条按默认的 120 秒算", () => {
    const rows = [
      ...SEVEN.flatMap((d) => cover(d, DAY)),
      // 每一档的 g 到 2g 都有一成以上：60 → 61-90，90 → 121-180，120 → 121-240，180 → 181-360。
      gapRow(SEVEN[0], "1-5", 40, 40_000),
      gapRow(SEVEN[0], "61-90", 10, 10_000),
      gapRow(SEVEN[0], "121-180", 10, 10_000),
      gapRow(SEVEN[0], "181-240", 10, 10_000),
      gapRow(SEVEN[0], "301-360", 10, 10_000),
      gapRow(SEVEN[0], "361-600", 20, 20_000),
      sessRow(SEVEN[0], 120, "anchored", 10),
      sessRow(SEVEN[0], 120, "small_only", 4),
    ];
    const r = buildGapStatsReport({ rows, nowSec: NOW });
    expect(r.candidates.map((c) => c.between.shareN)).toEqual([
      0.1, 0.1, 0.2, 0.2,
    ]);
    expect(r.gateA.c1).toEqual({
      byCount: null,
      byUsd: null,
      gapSec: null,
      verdict: "fail",
    });
    expect(r.gateA.c3).toMatchObject({
      gapSec: 120,
      ratio: 0.4,
      verdict: "fail",
    });
  });

  it("缺口超过一成：第 1、3 条都写数据不足，读数照给", () => {
    const rows = [
      ...SEVEN.slice(1).flatMap((d) => cover(d, DAY)),
      ...cover(SEVEN[0], 0, DAY), // 一整天的缺口：1/7 > 10%
      ...fullWeek().filter((r) => r.kind !== "cover"),
    ];
    const r = buildGapStatsReport({ rows, nowSec: NOW });
    expect(r.window.kind).toBe("full");
    expect(r.coverage.missingShare).toBeCloseTo(1 / 7, 6);
    expect(r.coverage.missingDays).toEqual([{ day: SEVEN[0], sec: DAY }]);
    expect(r.gateA).toMatchObject({
      sufficient: false,
      reason: "too-many-gaps",
      c1: { verdict: "insufficient", byCount: 60, byUsd: 90 },
      c3: { verdict: "insufficient" },
    });
  });

  it("不满 7 天：读已有的几天，判定写数据不足", () => {
    const rows = [
      ...cover(SEVEN[5], 10 * HOUR),
      ...cover(SEVEN[6], DAY),
      gapRow(SEVEN[6], "1-5", 10, 20_000),
      gapRow(shift(0), "1-5", 5, 10_000),
    ];
    const r = buildGapStatsReport({ rows, nowSec: NOW });
    expect(r.window).toEqual({
      kind: "partial",
      days: [SEVEN[5], SEVEN[6], shift(0)],
    });
    expect(r.gaps.total).toEqual({ n: 15, usd: 30_000 });
    expect(r.coverage.fullDays).toBe(1);
    expect(r.coverage.firstDay).toBe(SEVEN[5]);
    expect(r.gateA).toMatchObject({
      sufficient: false,
      reason: "under-7-days",
      c1: { verdict: "insufficient" },
      c3: { verdict: "insufficient" },
    });
  });

  it("空表：读数是 null 不是 0", () => {
    const r = buildGapStatsReport({ rows: [], nowSec: NOW });
    expect(r.window).toEqual({ kind: "empty", days: [] });
    expect(r.coverage.missingShare).toBeNull();
    expect(r.coverage.firstDay).toBeNull();
    expect(r.candidates[0].within.shareN).toBeNull();
    expect(r.candidates[0].smallOnlyRatio).toBeNull();
    expect(r.gateA.reason).toBe("empty");
    expect(r.gateA.c3.ratio).toBeNull();
  });

  it("口径说明按规则填数，没有漏填的", () => {
    const r = buildGapStatsReport({ rows: [], nowSec: NOW });
    expect(r.declarations).toEqual(gapDeclarations(r.rules));
    expect(r.declarations).toHaveLength(10);
    for (const d of r.declarations) {
      expect(d).not.toMatch(/undefined|NaN|null/);
    }
    expect(r.declarations.join("")).toContain("13 分钟");
    expect(r.declarations.join("")).toContain("60、90、120、180 秒");
  });
});
