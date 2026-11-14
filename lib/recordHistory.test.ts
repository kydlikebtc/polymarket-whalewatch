import { describe, expect, it } from "vitest";
import { openDb } from "./db";
import {
  buildRecordHistory,
  equalStakePnl,
  HISTORY_MONTHS,
  HISTORY_STAKE_USD,
  readRecordHistory,
} from "./recordHistory";
import { recordStrategySignal } from "./strategySignals";

// /record 战绩曲线(V28)的数据层:只算已发布、已结算的信号;按档位分开,等额 $100 一条。

const DAY = 86_400;
// 2026-11-10 00:00 UTC
const T0 = Date.UTC(2026, 10, 10) / 1000;

type DB = ReturnType<typeof openDb>;

const idOf = (db: DB, name: string): number =>
  (
    db.prepare("SELECT id FROM follow_strategies WHERE name = ?").get(name) as {
      id: number;
    }
  ).id;

let seq = 0;
function seed(
  db: DB,
  o: {
    strategy: string;
    settledAt?: number;
    pnl?: number | null;
    size?: number;
    entry?: number;
    delivered?: boolean;
  },
): number {
  seq += 1;
  const id = recordStrategySignal(db, {
    strategyId: idOf(db, o.strategy),
    positionId: null,
    conditionId: `c${seq}`,
    outcome: "Yes",
    outcomeIndex: 0,
    asset: "tok",
    title: `T${seq}`,
    slug: "s",
    eventSlug: "e",
    formationTs: T0 - 30 * DAY,
    referencePrice: 0.5,
    walletCount: 1,
    totalNetUsd: 10_000,
    entryPrice: o.entry ?? 0.5,
    sizeUsd: o.size ?? 500,
    emittedAt: T0 - 30 * DAY,
  });
  if (id == null) throw new Error("seed 冲突");
  if (o.delivered !== false) {
    db.prepare(
      "INSERT INTO signal_deliveries (signal_id, event, channel, delivered_at, status) VALUES (?, 'entry', 'tg_paid', ?, 'sent')",
    ).run(id, T0 - 30 * DAY);
  }
  if (o.settledAt != null) {
    const pnl = o.pnl ?? null;
    db.prepare(
      "UPDATE strategy_signals SET settled=1, settled_ts=?, exit_price=?, won=?, realized_pnl=? WHERE id=?",
    ).run(
      o.settledAt,
      pnl == null ? null : pnl > 0 ? 1 : 0,
      pnl == null ? null : pnl > 0 ? 1 : pnl < 0 ? 0 : null,
      pnl,
      id,
    );
  }
  return id;
}

describe("equalStakePnl", () => {
  it("按开仓金额换成 $100 一条;缺数或金额不是正数是 null", () => {
    expect(equalStakePnl(250, 500)).toBe(50);
    expect(equalStakePnl(-500, 500)).toBe(-HISTORY_STAKE_USD);
    expect(equalStakePnl(0, 500)).toBe(0);
    expect(equalStakePnl(null, 500)).toBeNull();
    expect(equalStakePnl(10, 0)).toBeNull();
    expect(equalStakePnl(10, null)).toBeNull();
  });
});

describe("readRecordHistory", () => {
  it("按档位、按结算那天(UTC)合计;未发布、未结算的不算;条数多的档在前", () => {
    const db = openDb(":memory:");
    // 巨鲸:两天,第一天两条
    seed(db, { strategy: "巨鲸", settledAt: T0 + 3600, pnl: 500, size: 500 });
    seed(db, { strategy: "巨鲸", settledAt: T0 + 7200, pnl: -250, size: 500 });
    seed(db, {
      strategy: "巨鲸",
      settledAt: T0 + DAY + 60,
      pnl: 100,
      size: 1000,
    });
    // 首发共识:一条已结算,一条没发布,一条没结算
    seed(db, {
      strategy: "首发共识",
      settledAt: T0 + 60,
      pnl: -400,
      size: 400,
    });
    seed(db, {
      strategy: "首发共识",
      settledAt: T0 + 60,
      pnl: 400,
      size: 400,
      delivered: false,
    });
    seed(db, { strategy: "首发共识" });
    const h = readRecordHistory(db, { nowSec: T0 + 2 * DAY });
    expect(h.stakeUsd).toBe(100);
    expect(h.skipped).toBe(0);
    expect(h.lines.map((l) => l.name)).toEqual(["巨鲸", "首发共识"]);
    const whale = h.lines[0];
    expect(whale.signals).toBe(3);
    expect(whale.pnl).toBeCloseTo(100 - 50 + 10);
    expect(whale.days).toEqual([
      { t: T0, n: 2, pnl: 50 },
      { t: T0 + DAY, n: 1, pnl: 10 },
    ]);
    expect(h.lines[1].days).toEqual([{ t: T0, n: 1, pnl: -100 }]);
  });

  it("缺 realized_pnl 或开仓金额的进不了曲线,数在 skipped;平局贡献 0", () => {
    const db = openDb(":memory:");
    seed(db, { strategy: "巨鲸", settledAt: T0, pnl: null });
    seed(db, { strategy: "巨鲸", settledAt: T0, pnl: 50, size: 0 });
    seed(db, { strategy: "巨鲸", settledAt: T0, pnl: 0, size: 500 });
    const h = readRecordHistory(db, { nowSec: T0 + DAY });
    expect(h.skipped).toBe(2);
    expect(h.lines[0].signals).toBe(1);
    expect(h.lines[0].days).toEqual([{ t: T0, n: 1, pnl: 0 }]);
    // 平局(won null)不进月度命中率
    expect(h.lines[0].months[0].settled).toBe(1);
  });

  it("月度命中率走 gradeRows:按结算月(UTC),市场预期 = 入场价之和", () => {
    const db = openDb(":memory:");
    const oct = Date.UTC(2026, 9, 31, 23) / 1000;
    seed(db, { strategy: "巨鲸", settledAt: oct, pnl: 100, entry: 0.4 });
    seed(db, { strategy: "巨鲸", settledAt: T0, pnl: 100, entry: 0.6 });
    seed(db, { strategy: "巨鲸", settledAt: T0, pnl: -100, entry: 0.7 });
    const [line] = readRecordHistory(db, { nowSec: T0 + DAY }).lines;
    expect(line.months.map((m) => m.month)).toEqual(["2026-10", "2026-11"]);
    const nov = line.months[1];
    expect(nov).toMatchObject({
      from: Date.UTC(2026, 10, 1) / 1000,
      to: Date.UTC(2026, 11, 1) / 1000,
      settled: 2,
      wins: 1,
    });
    expect(nov.implied).toBeCloseTo(1.3);
    expect(nov.sd).toBeCloseTo(Math.sqrt(0.6 * 0.4 + 0.7 * 0.3));
  });
});

describe("buildRecordHistory", () => {
  it("月度只留最近 HISTORY_MONTHS 个月", () => {
    const rows = Array.from({ length: HISTORY_MONTHS + 3 }, (_, i) => ({
      strategy_id: 1,
      name: "x",
      params_json: null,
      settled_ts: Date.UTC(2025, i, 15) / 1000,
      size_usd: 100,
      realized_pnl: 10,
      entry_price: 0.5,
      won: 1,
    }));
    const [line] = buildRecordHistory(rows, 0).lines;
    expect(line.months).toHaveLength(HISTORY_MONTHS);
    expect(line.months[0].month).toBe("2025-04");
    expect(line.days).toHaveLength(HISTORY_MONTHS + 3);
  });
});
