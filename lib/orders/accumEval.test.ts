import { describe, expect, it } from "vitest";
import { openDb } from "../db";
import {
  ACCUM_EVAL_MIN_SAMPLE,
  accumEvalGroup,
  buildAccumEvalReport,
  currentTotal,
  DEFAULT_ACCUM_EVAL_RULES,
  excessReading,
  loadAccumEvalReport,
  readAccumEvalRows,
  type AccumEvalRow,
} from "./accumEval";
import { fakeWallet } from "./fixtures/dec03";

// 拆单累计的 30 天评估（拆单聚合 P7）：纯函数用例 + 读库。

const NOW = 1_764_700_000;
let seq = 0;

function mk(over: Partial<AccumEvalRow> = {}): AccumEvalRow {
  seq++;
  return {
    id: seq,
    conditionId: `0xm${seq}`,
    outcomeIndex: 0,
    tierUsd: 25_000,
    ruleVersion: 1,
    avgBuyPrice: 0.5,
    priceAt: 0.5,
    createdAt: NOW - 10 * 86_400,
    resolved: false,
    resolutionPrice: null,
    won: null,
    checkedAt: NOW - 600,
    ...over,
  };
}

/** 已结算的一行：中了结算价 1，没中 0。 */
const settled = (won: boolean, over: Partial<AccumEvalRow> = {}) =>
  mk({ resolved: true, resolutionPrice: won ? 1 : 0, won, ...over });

const many = (n: number, f: (i: number) => AccumEvalRow) =>
  Array.from({ length: n }, (_, i) => f(i));

describe("excessReading", () => {
  it("一条分出输赢的都没有是 none；不到 30 条是样本不足，不给预期和超额", () => {
    expect(excessReading([mk(), mk()]).verdict).toBe("none");
    const thin = excessReading(
      many(ACCUM_EVAL_MIN_SAMPLE - 1, (i) => settled(i % 2 === 0)),
    );
    expect(thin).toMatchObject({
      n: 29,
      hits: 15,
      expected: null,
      expectedRate: null,
      excess: null,
      excessRate: null,
      sd: null,
      z: null,
      verdict: "insufficient",
    });
  });

  it("市场预期 = Σ 提醒时价格；超额 = 中的 − 预期；不到 2 个标准差在运气范围内", () => {
    // 30 条各在一个市场，提醒时都是 50¢，中了 20 条：预期 15，多中 5，sd = √(30 × 0.25)
    const e = excessReading(many(30, (i) => settled(i < 20)));
    expect(e.n).toBe(30);
    expect(e.hits).toBe(20);
    expect(e.expected).toBeCloseTo(15, 10);
    expect(e.expectedRate).toBeCloseTo(0.5, 10);
    expect(e.excess).toBeCloseTo(5, 10);
    expect(e.excessRate).toBeCloseTo(5 / 30, 10);
    expect(e.sd).toBeCloseTo(Math.sqrt(7.5), 10);
    expect(e.z).toBeCloseTo(5 / Math.sqrt(7.5), 10);
    expect(e.verdict).toBe("within");
    // 中了 23 条：多中 8，2.9 个标准差，超出运气范围
    const beyond = excessReading(many(30, (i) => settled(i < 23)));
    expect(beyond.z).toBeCloseTo(8 / Math.sqrt(7.5), 10);
    expect(beyond.verdict).toBe("beyond");
    // 少中也一样判
    const worse = excessReading(many(30, (i) => settled(i < 7)));
    expect(worse.excess).toBeCloseTo(-8, 10);
    expect(worse.verdict).toBe("beyond");
  });

  it("预期按每条自己的提醒时价格算，不按买入均价", () => {
    const e = excessReading(
      many(30, (i) => settled(i < 24, { priceAt: 0.8, avgBuyPrice: 0.3 })),
    );
    expect(e.expected).toBeCloseTo(24, 10);
    expect(e.excess).toBeCloseTo(0, 10);
    expect(e.verdict).toBe("within");
  });

  it("同一市场同一结果的提醒算一份：标准差按 √Σ k² p̄(1 − p̄)，同一个市场的两个结果分开算", () => {
    // 10 条押同一个市场的同一个结果（升档、几个钱包），另 20 条各在一个市场
    const same = many(10, () =>
      settled(true, { conditionId: "0xsame", priceAt: 0.5 }),
    );
    const rest = many(20, (i) => settled(i < 10));
    const e = excessReading([...same, ...rest]);
    // 当成 30 次独立的结果会是 √7.5 = 2.7；同一个结果的 10 条一起涨落：√(100 × 0.25 + 20 × 0.25)
    expect(e.sd).toBeCloseTo(Math.sqrt(30), 10);
    expect(e.excess).toBeCloseTo(5, 10);
    expect(e.verdict).toBe("within");
    // 同一个市场、两个结果：各算一份
    const two = excessReading([
      ...many(15, () =>
        settled(true, { conditionId: "0xpair", outcomeIndex: 0 }),
      ),
      ...many(15, () =>
        settled(false, { conditionId: "0xpair", outcomeIndex: 1 }),
      ),
    ]);
    expect(two.sd).toBeCloseTo(Math.sqrt(2 * 225 * 0.25), 10);
    // 同一个结果里价格不一样时，用它们的平均价
    const mixed = excessReading([
      ...many(2, (i) =>
        settled(true, { conditionId: "0xmix", priceAt: i === 0 ? 0.2 : 0.4 }),
      ),
      ...many(28, (i) => settled(i < 14)),
    ]);
    expect(mixed.sd).toBeCloseTo(Math.sqrt(4 * 0.3 * 0.7 + 28 * 0.25), 10);
  });

  it("平局和还在等的不进预期；没有可用提醒时价格的行不进", () => {
    const e = excessReading([
      ...many(30, (i) => settled(i < 15)),
      mk({ resolved: true, resolutionPrice: 0.5, won: null }), // 平局
      mk(), // 还在等
      settled(true, { priceAt: null }),
    ]);
    expect(e.n).toBe(30);
    expect(e.hits).toBe(15);
  });
});

describe("accumEvalGroup", () => {
  it("验收 2：分出输赢的不到 30 条，命中率、回报都不给；30 条起给", () => {
    const rows = [...many(29, (i) => settled(i < 20)), mk()];
    const g = accumEvalGroup(1, null, rows);
    expect(g.rows).toBe(30);
    expect(g.settled).toBe(29);
    expect(g.hit.n).toBe(29);
    expect(g.hit.hits).toBe(20);
    expect(g.hit.rate).toBeNull();
    expect(g.hit.lo).toBeNull();
    expect(g.hit.pending).toBe(1);
    expect(g.excess.verdict).toBe("insufficient");
    expect(g.retAvg).toEqual({ n: 29, mean: null });
    expect(g.retAt).toEqual({ n: 29, mean: null });
    const full = accumEvalGroup(1, null, [...rows, settled(true)]);
    expect(full.hit.rate).toBeCloseTo(21 / 30, 10);
    expect(full.hit.lo).not.toBeNull();
    expect(full.excess.verdict).not.toBe("insufficient");
    expect(full.retAvg.mean).not.toBeNull();
  });

  it("两种入场的每 1 美元回报：按买入均价、按提醒时价格；平局也算进平均", () => {
    const rows = [
      ...many(30, (i) => settled(i < 15, { avgBuyPrice: 0.4, priceAt: 0.5 })),
      mk({
        resolved: true,
        resolutionPrice: 0.5,
        won: null,
        avgBuyPrice: 0.4,
        priceAt: 0.5,
      }),
    ];
    const g = accumEvalGroup(1, 25_000, rows);
    // 15 条中：1/0.4 − 1 = 1.5；15 条没中：−1；平局：0.5/0.4 − 1 = 0.25
    expect(g.retAvg.n).toBe(31);
    expect(g.retAvg.mean).toBeCloseTo((15 * 1.5 - 15 + 0.25) / 31, 10);
    // 按 50¢：中的 +1，没中的 −1，平局 0
    expect(g.retAt.mean).toBeCloseTo(0, 10);
    expect(g.markets).toBe(31);
  });
});

describe("buildAccumEvalReport", () => {
  it("按版本、档位分组：当前版本的四档都在（没有行也在），最后是全部档；概况数全部行", () => {
    const rows = [
      settled(true, { tierUsd: 25_000, createdAt: NOW - 20 * 86_400 }),
      settled(false, { tierUsd: 50_000 }),
      mk({ tierUsd: 50_000, checkedAt: null }),
      mk({ tierUsd: 250_000, priceAt: null, createdAt: NOW - 3_600 }), // 没有提醒时价格
    ];
    const r = buildAccumEvalReport({ rows, nowSec: NOW });
    expect(r.versions).toEqual([1]);
    expect(r.groups.map((g) => [g.ruleVersion, g.tierUsd, g.rows])).toEqual([
      [1, 25_000, 1],
      [1, 50_000, 2],
      [1, 100_000, 0],
      [1, 250_000, 0],
      [1, null, 3],
    ]);
    expect(r.ledger).toEqual({
      rows: 4,
      unpriced: 1,
      settled: 2,
      markets: 4,
      unchecked: 1,
      firstTs: NOW - 20 * 86_400,
      lastTs: NOW - 3_600,
    });
    expect(currentTotal(r)).toMatchObject({
      rows: 3,
      settled: 2,
      unchecked: 1,
    });
    expect(r.rules).toEqual(DEFAULT_ACCUM_EVAL_RULES);
    expect(r.declarations).toHaveLength(10);
    expect(r.declarations[1]).toContain("一轮最多查 200 个市场");
    expect(r.declarations[9]).toContain("有超额才并进拆单累计");
  });

  it("规则改过版本：新版本在前，旧版本只列有行的档；结论那一组是当前版本的全部档", () => {
    const rules = { ...DEFAULT_ACCUM_EVAL_RULES, currentVersion: 2 };
    const rows = [
      settled(true, { ruleVersion: 1, tierUsd: 100_000 }),
      settled(true, { ruleVersion: 2, tierUsd: 25_000 }),
    ];
    const r = buildAccumEvalReport({ rows, nowSec: NOW, rules });
    expect(r.versions).toEqual([2, 1]);
    expect(r.groups.map((g) => [g.ruleVersion, g.tierUsd])).toEqual([
      [2, 25_000],
      [2, 50_000],
      [2, 100_000],
      [2, 250_000],
      [2, null],
      [1, 100_000],
      [1, null],
    ]);
    expect(currentTotal(r)).toMatchObject({ ruleVersion: 2, rows: 1 });
  });

  it("空表：只有当前版本的空组，概况全是 0，时刻是 null", () => {
    const r = buildAccumEvalReport({ rows: [], nowSec: NOW });
    expect(r.ledger).toMatchObject({ rows: 0, firstTs: null, lastTs: null });
    expect(r.groups).toHaveLength(5);
    expect(r.groups.every((g) => g.rows === 0 && g.hit.rate == null)).toBe(
      true,
    );
  });
});

describe("readAccumEvalRows / loadAccumEvalReport", () => {
  it("从 accum_alerts 读出各列：输赢 1/0/空值，结算价、查的时刻、提醒时价格可以是空值", () => {
    const db = openDb(":memory:");
    try {
      const ins = db.prepare(
        `INSERT INTO accum_alerts (wallet, condition_id, outcome_index, outcome, tier_usd, exposure_usd,
           buy_usd, sell_usd, buy_count, max_buy_usd, avg_buy_price, price_at, first_ts, last_ts,
           window_sec, floor_usd, rule_version, created_at, resolved, resolution_price, won, checked_at)
         VALUES (?, ?, ?, 'Yes', ?, 30000, 30000, 0, 4, 9000, ?, ?, 0, 0, 21600, 2000, 1, ?, ?, ?, ?, ?)`,
      );
      ins.run(
        fakeWallet(1),
        "0xc1",
        0,
        25_000,
        0.4,
        0.45,
        NOW - 300,
        1,
        1,
        1,
        NOW,
      );
      ins.run(
        fakeWallet(2),
        "0xC2",
        1,
        50_000,
        0.6,
        null,
        NOW - 200,
        1,
        0.5,
        null,
        NOW,
      );
      ins.run(
        fakeWallet(3),
        "0xc3",
        0,
        25_000,
        0.3,
        0.35,
        NOW - 100,
        0,
        null,
        null,
        null,
      );
      const rows = readAccumEvalRows(db);
      expect(rows.map(({ id: _id, ...r }) => r)).toEqual([
        {
          conditionId: "0xc1",
          outcomeIndex: 0,
          tierUsd: 25_000,
          ruleVersion: 1,
          avgBuyPrice: 0.4,
          priceAt: 0.45,
          createdAt: NOW - 300,
          resolved: true,
          resolutionPrice: 1,
          won: true,
          checkedAt: NOW,
        },
        {
          conditionId: "0xc2",
          outcomeIndex: 1,
          tierUsd: 50_000,
          ruleVersion: 1,
          avgBuyPrice: 0.6,
          priceAt: null,
          createdAt: NOW - 200,
          resolved: true,
          resolutionPrice: 0.5,
          won: null,
          checkedAt: NOW,
        },
        {
          conditionId: "0xc3",
          outcomeIndex: 0,
          tierUsd: 25_000,
          ruleVersion: 1,
          avgBuyPrice: 0.3,
          priceAt: 0.35,
          createdAt: NOW - 100,
          resolved: false,
          resolutionPrice: null,
          won: null,
          checkedAt: null,
        },
      ]);
      const report = loadAccumEvalReport(db, NOW);
      expect(report.ledger).toMatchObject({
        rows: 3,
        unpriced: 1,
        settled: 2,
        unchecked: 1,
      });
      expect(report.elapsedMs).toEqual(expect.any(Number));
    } finally {
      db.close();
    }
  });
});
