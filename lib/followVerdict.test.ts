import { describe, expect, it } from "vitest";
import { openDb, type DB } from "./db";
import {
  askOf,
  chaseCentsOf,
  clusteredMean,
  deriveThresholds,
  ensureThresholds,
  FollowVerdictPass,
  judgeVerdict,
  pruneFollowVerdicts,
  readAlertVerdicts,
  readCohortRows,
  readThresholds,
  readVerdictRecord,
  REASON_LABEL,
  settleFollowVerdicts,
  THRESHOLDS_KEY,
  VERDICT_MAX_ASK,
  VERDICT_MIN_MARKETS,
  type CohortRow,
  type CohortStat,
} from "./followVerdict";
import { OrderQuoteReader } from "./orders/quotes";
import { REASON_LABEL as LABELS_REASON } from "./followVerdictLabels";

const NOW = 1_766_000_000;
const thresholds = { lower: 1, upper: 3 };
const cohort = (ret: number, markets = 40): CohortStat => ({
  n: markets * 2,
  markets,
  ret,
  lo: null,
  hi: null,
});

describe("judgeVerdict（规则 v1）", () => {
  const base = {
    ask: 0.6,
    vwap: 0.6,
    wallet: "followable" as const,
    cohort: cohort(0.02),
    risk: null,
    thresholds,
  };

  it("可跟：追价不超过下限、钱包跟得上", () => {
    const r = judgeVerdict({ ...base, ask: 0.61 });
    expect(r).toEqual({
      verdict: "follow",
      reasons: ["wallet_followable"],
      chaseCents: 1,
    });
  });

  it("可跟：钱包样本不足但同类回报为正；不为正是不评", () => {
    expect(judgeVerdict({ ...base, wallet: "thin" }).reasons).toEqual([
      "cohort_positive",
    ]);
    expect(judgeVerdict({ ...base, wallet: null }).verdict).toBe("follow");
    const neg = judgeVerdict({ ...base, wallet: null, cohort: cohort(-0.01) });
    expect(neg.verdict).toBe("none");
    expect(neg.reasons).toEqual(["cohort_not_positive"]);
  });

  it("贵了：追价超过下限、不超过上限", () => {
    const r = judgeVerdict({ ...base, ask: 0.62 });
    expect(r.verdict).toBe("pricey");
    expect(r.chaseCents).toBe(2);
    expect(judgeVerdict({ ...base, ask: 0.63 }).verdict).toBe("pricey");
  });

  it("别追：追价超过上限、现价 ≥ 97¢、钱包跑得快或不赚钱、结算风险高，理由都列出来", () => {
    expect(judgeVerdict({ ...base, ask: 0.631 }).reasons).toEqual([
      "chase_over_upper",
    ]);
    expect(
      judgeVerdict({ ...base, ask: VERDICT_MAX_ASK, vwap: 0.965 }).reasons,
    ).toEqual(["ask_high"]);
    expect(judgeVerdict({ ...base, wallet: "runsAway" }).reasons).toEqual([
      "wallet_runs_away",
    ]);
    expect(judgeVerdict({ ...base, wallet: "unprofitable" }).verdict).toBe(
      "avoid",
    );
    expect(judgeVerdict({ ...base, risk: "high" }).reasons).toEqual([
      "risk_high",
    ]);
    expect(
      judgeVerdict({ ...base, ask: 0.98, vwap: 0.9, wallet: "runsAway" })
        .reasons,
    ).toEqual(["chase_over_upper", "ask_high", "wallet_runs_away"]);
    // 结算风险中、低不影响。
    expect(judgeVerdict({ ...base, risk: "mid" }).verdict).toBe("follow");
  });

  it("不评：读不到盘口、门槛没定、同类不到 30 个市场", () => {
    expect(judgeVerdict({ ...base, ask: null })).toEqual({
      verdict: "none",
      reasons: ["no_book"],
      chaseCents: null,
    });
    expect(judgeVerdict({ ...base, thresholds: null }).reasons).toEqual([
      "no_thresholds",
    ]);
    expect(
      judgeVerdict({ ...base, cohort: cohort(0.1, VERDICT_MIN_MARKETS - 1) })
        .reasons,
    ).toEqual(["cohort_thin"]);
    expect(judgeVerdict({ ...base, cohort: null }).verdict).toBe("none");
  });

  it("便宜的也是可跟；追价按 0.1¢ 取整", () => {
    expect(judgeVerdict({ ...base, ask: 0.55 }).chaseCents).toBe(-5);
    expect(chaseCentsOf(0.6123, 0.6)).toBe(1.2);
    expect(judgeVerdict({ ...base, ask: 0.6104 }).verdict).toBe("follow");
  });

  it("理由文字和标签文件同一份", () => {
    expect(REASON_LABEL).toBe(LABELS_REASON);
  });
});

describe("clusteredMean", () => {
  it("没有样本、一个市场没有区间；多个市场按市场聚簇", () => {
    expect(clusteredMean([]).ret).toBeNull();
    const one = clusteredMean([
      { cluster: "a", v: 1 },
      { cluster: "A", v: 3 },
    ]);
    expect(one).toMatchObject({ n: 2, markets: 1, ret: 2, lo: null });
    const two = clusteredMean([
      { cluster: "a", v: 1 },
      { cluster: "a", v: 1 },
      { cluster: "b", v: -1 },
      { cluster: "b", v: -1 },
    ]);
    expect(two.ret).toBe(0);
    // 残差和 2、−2，var = 2/1 · 8 / 16 = 1，se = 1。
    expect(two.lo).toBeCloseTo(-1.96);
    expect(two.hi).toBeCloseTo(1.96);
  });
});

/** n 个市场、每个市场一行，追价 chase 分、5 分钟后买入价 entry、结算 res。 */
function rowsOf(
  n: number,
  chase: number,
  res: (i: number) => number,
  prefix: string,
  entry = 0.5,
): CohortRow[] {
  return Array.from({ length: n }, (_, i) => ({
    type: "large" as const,
    conditionId: `${prefix}${i}`,
    price: entry - chase / 100,
    entry,
    resolution: res(i),
    feeRate: 0,
  }));
}

describe("deriveThresholds", () => {
  it("不到 30 个市场不推导", () => {
    const r = deriveThresholds(
      rowsOf(29, 0, () => 1, "m"),
      NOW,
    );
    expect(r).toEqual({ ok: false, reason: "thin", rows: 29, markets: 29 });
  });

  it("上限 = 第一个转负的桶的下沿；下限 = 连续高于整体的桶的上沿", () => {
    // 不贵（≤0）：赚得多；0–1¢：也高于整体；1–2¢：低于整体但为正；2–3¢：转负。
    const rows = [
      ...rowsOf(12, 0, (i) => (i % 4 === 0 ? 0 : 1), "a"), // 平均 +0.5
      ...rowsOf(12, 0.5, (i) => (i % 3 === 0 ? 0 : 1), "b"), // 平均 +0.333
      ...rowsOf(12, 1.5, (i) => (i % 2 === 0 ? 0 : 0.6), "c"), // 平均 −0.4
      ...rowsOf(12, 2.5, () => 0.4, "d"), // −0.2
    ];
    // 1–2¢ 桶平均是负的：上限落在它的下沿 1¢。
    const r = deriveThresholds(rows, NOW);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.thresholds.upper).toBe(1);
    expect(r.thresholds.lower).toBe(1);
    expect(r.thresholds.markets).toBe(48);
    expect(r.thresholds.buckets[0]).toMatchObject({ lo: null, hi: 0, n: 12 });
    expect(r.thresholds.buckets.at(-1)).toMatchObject({ lo: 15, hi: null });
  });

  it("都不转负：上限取 15¢；第一桶不高于整体：下限 0；样本不够的桶不拿来判", () => {
    const rows = [
      ...rowsOf(12, 0, () => 0.55, "a"), // +0.1
      ...rowsOf(12, 0.5, () => 0.7, "b"), // +0.4
      ...rowsOf(12, 4.5, () => 0.7, "c"), // +0.4
      ...rowsOf(5, 2.5, () => 0, "d"), // 样本不够（5 个市场）的负桶
    ];
    // 整体 (1.2 + 4.8 + 4.8 − 5) / 41 ≈ +0.14，第一桶 +0.1 不高于整体。
    const r = deriveThresholds(rows, NOW);
    expect(r.ok && r.thresholds.upper).toBe(15);
    expect(r.ok && r.thresholds.lower).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// 库上的整条路

function seedMeta(db: DB, cid: string, fees = false) {
  db.prepare(
    "INSERT OR REPLACE INTO market_meta (condition_id, meta_json, fetched_at) VALUES (?, ?, ?)",
  ).run(cid, JSON.stringify({ feesEnabled: fees }), NOW);
}

let nextAlert = 1;
function seedAlert(
  db: DB,
  o: {
    type?: string;
    cid: string;
    side?: string;
    price: number;
    at: number;
    wallet?: string;
    asset?: string;
  },
): number {
  const id = nextAlert++;
  db.prepare(
    "INSERT INTO alerts (id, type, dedup_key, payload, created_at) VALUES (?, ?, ?, ?, ?)",
  ).run(
    id,
    o.type ?? "large",
    `k${id}`,
    JSON.stringify({
      conditionId: o.cid,
      side: o.side ?? "BUY",
      price: o.price,
      asset: o.asset ?? `tok-${o.cid}`,
      proxyWallet: o.wallet ?? "0x" + "1".repeat(40),
      outcomeIndex: 0,
      timestamp: o.at,
      slug: "some-market",
    }),
    o.at,
  );
  return id;
}

function seedOutcome(db: DB, alertId: number, p5: number, res: number | null) {
  db.prepare(
    "INSERT INTO alert_outcomes (alert_id, price_5m, resolved, resolution_price) VALUES (?, ?, ?, ?)",
  ).run(alertId, p5, res == null ? 0 : 1, res);
}

/** 90 天里 40 个已结算的市场：鲸鱼 50¢，5 分钟后 50.5¢，60% 押中。 */
function seedHistory(db: DB) {
  for (let i = 0; i < 40; i++) {
    const cid = `0xhist${i}`;
    seedMeta(db, cid);
    const id = seedAlert(db, { cid, price: 0.5, at: NOW - 86_400 * 10 - i });
    seedOutcome(db, id, 0.505, i % 5 < 3 ? 1 : 0);
  }
}

const book = (asks: [number, number][]) => ({
  asks: asks.map(([price, size]) => ({ price, size })),
  bids: [],
});

describe("FollowVerdictPass", () => {
  it("门槛推导一次就冻结；新提醒读盘口下结论；卖出、读晚了的不评", async () => {
    const db = openDb(":memory:");
    seedHistory(db);
    expect(readCohortRows(db, NOW)).toHaveLength(40);
    const fresh = seedAlert(db, {
      cid: "0xnew",
      price: 0.6,
      at: NOW - 30,
      asset: "tokA",
    });
    seedMeta(db, "0xnew");
    const sell = seedAlert(db, {
      cid: "0xsell",
      side: "SELL",
      price: 0.6,
      at: NOW - 30,
    });
    const old = seedAlert(db, { cid: "0xold", price: 0.6, at: NOW - 3600 });
    const smart = seedAlert(db, {
      type: "smart",
      cid: "0xsm",
      price: 0.3,
      at: NOW - 20,
      asset: "tokB",
    });
    const reads: string[] = [];
    const reader = new OrderQuoteReader(async (asset) => {
      reads.push(asset);
      return asset === "tokA"
        ? book([
            [0.605, 100],
            [0.62, 1000],
          ])
        : book([]);
    });
    const pass = new FollowVerdictPass(db, reader, { waitMs: 200 });
    const r = await pass.run(NOW);
    expect(r.thresholds).toBe(true);
    expect(r.written).toBe(2);
    expect(reads.sort()).toEqual(["tokA", "tokB"]);
    const t = readThresholds(db)!;
    expect(t.markets).toBe(40);
    const v = readAlertVerdicts(db, [fresh, sell, old, smart]);
    expect(v.has(sell)).toBe(false);
    expect(v.has(old)).toBe(false);
    expect(v.get(fresh)).toMatchObject({ ask: 0.605, vwap: 0.6 });
    expect(v.get(fresh)!.chaseCents).toBe(0.5);
    // 聪明钱这一类没有历史：样本不足。卖盘是空的：读不到盘口。
    expect(v.get(smart)).toMatchObject({
      verdict: "none",
      reasons: ["no_book"],
    });
    // 再跑一轮什么都不写。
    expect((await pass.run(NOW + 15)).written).toBe(0);

    // 门槛冻结：改历史也不动它。
    const before = JSON.stringify(t);
    expect(JSON.stringify(ensureThresholds(db, NOW + 86_400 * 10))).toBe(
      before,
    );
  });

  it("门槛没定（样本不够）时都是不评，6 小时后才再试", async () => {
    const db = openDb(":memory:");
    const id = seedAlert(db, { cid: "0xa", price: 0.5, at: NOW - 10 });
    const pass = new FollowVerdictPass(
      db,
      new OrderQuoteReader(async () => book([[0.5, 1000]])),
      { waitMs: 200 },
    );
    const r = await pass.run(NOW);
    expect(r.thresholds).toBe(false);
    expect(readAlertVerdicts(db, [id]).get(id)?.reasons).toEqual([
      "no_thresholds",
    ]);
    seedHistory(db);
    expect(ensureThresholds(db, NOW + 60)).toBeNull();
    expect(ensureThresholds(db, NOW + 6 * 3600)).not.toBeNull();
    expect(
      db.prepare("SELECT value FROM config WHERE key = ?").get(THRESHOLDS_KEY),
    ).toBeTruthy();
  });

  it("预算用完的留到下一轮", async () => {
    const db = openDb(":memory:");
    seedHistory(db);
    const ids = Array.from({ length: 3 }, (_, i) =>
      seedAlert(db, {
        cid: `0xb${i}`,
        price: 0.5,
        at: NOW - 10,
        asset: `t${i}`,
      }),
    );
    const pass = new FollowVerdictPass(
      db,
      new OrderQuoteReader(async () => book([[0.5, 1000]]), {
        readsPerRound: 2,
      }),
      { waitMs: 200 },
    );
    const r1 = await pass.run(NOW);
    expect(r1.written).toBe(2);
    expect(r1.deferred).toBe(1);
    const r2 = await pass.run(NOW + 15);
    expect(r2.written).toBe(1);
    expect(readAlertVerdicts(db, ids).size).toBe(3);
  });

  it("钱包跑得快就别追", async () => {
    const db = openDb(":memory:");
    seedHistory(db);
    const w = "0x" + "2".repeat(40);
    db.prepare(
      "INSERT INTO wallet_follow_scores (wallet, verdict, basis, legs_json, fee_unknown, after_close, computed_at) VALUES (?, 'runsAway', '5m', '{}', 0, 0, ?)",
    ).run(w, NOW);
    const id = seedAlert(db, {
      cid: "0xc",
      price: 0.5,
      at: NOW - 10,
      wallet: w,
    });
    await new FollowVerdictPass(
      db,
      new OrderQuoteReader(async () => book([[0.5, 1000]])),
      { waitMs: 200 },
    ).run(NOW);
    expect(readAlertVerdicts(db, [id]).get(id)).toMatchObject({
      verdict: "avoid",
      reasons: ["wallet_runs_away"],
    });
  });
});

describe("结算记账、战绩卡、清理", () => {
  it("按记录的卖一价买入拿到结算算回报；四种都记；别追比可跟赚得多就标出来", () => {
    const db = openDb(":memory:");
    const ins = db.prepare(
      `INSERT INTO follow_verdicts (subject, version, kind, alert_id, condition_id, asset, verdict, reasons, ask, vwap, chase_cents, fee_rate, created_at)
       VALUES (?, 1, 'large', ?, ?, 'tok', ?, '[]', ?, 0.5, 0, ?, ?)`,
    );
    const a1 = seedAlert(db, { cid: "0x1", price: 0.5, at: NOW - 100 });
    const a2 = seedAlert(db, { cid: "0x2", price: 0.5, at: NOW - 100 });
    const a3 = seedAlert(db, { cid: "0x3", price: 0.5, at: NOW - 100 });
    ins.run(`alert:${a1}`, a1, "0x1", "follow", 0.5, null, NOW - 90);
    ins.run(`alert:${a2}`, a2, "0x2", "avoid", 0.4, 0.04, NOW - 90);
    ins.run(`alert:${a3}`, a3, "0x3", "none", null, null, NOW - 90);
    seedOutcome(db, a1, 0.5, 0);
    seedOutcome(db, a2, 0.5, 1);
    seedOutcome(db, a3, 0.5, null);
    expect(settleFollowVerdicts(db, NOW)).toBe(2);
    expect(settleFollowVerdicts(db, NOW)).toBe(0);
    const rows = db
      .prepare(
        "SELECT verdict, won, ret, settled_at FROM follow_verdicts ORDER BY id",
      )
      .all() as { verdict: string; won: number; ret: number }[];
    expect(rows[0]).toMatchObject({ won: 0, ret: -1 });
    // 0.4 买入拿到 1：+150%，扣 4% × (1 − 0.4) 的吃单费。
    expect(rows[1].won).toBe(1);
    expect(rows[1].ret).toBeCloseTo(1.5 - 0.024);
    expect(rows[2]).toMatchObject({ settled_at: null });
    const rec = readVerdictRecord(db, NOW);
    expect(rec.groups.map((g) => [g.verdict, g.total, g.settled])).toEqual([
      ["follow", 1, 1],
      ["pricey", 0, 0],
      ["avoid", 1, 1],
      ["none", 1, 0],
    ]);
    expect(rec.groups[0].thin).toBe(true);
    expect(rec.inverted).toBe(true);
    expect(rec.thresholds).toBeNull();

    expect(pruneFollowVerdicts(db, NOW + 401 * 86_400)).toBe(3);
  });

  it("askOf：卖一价和吃 100 美元的均价，卖盘不够是 null", () => {
    const reading = (asks: [number, number][]) => ({
      asset: "x",
      at: NOW,
      status: "ok" as const,
      asks: asks.map(([price, size]) => ({ price, size })),
      bids: [],
    });
    expect(askOf(null)).toEqual({ ask: null, ask100: null });
    expect(askOf(reading([[0.5, 10]]))).toEqual({ ask: 0.5, ask100: null });
    const r = askOf(
      reading([
        [0.5, 100],
        [0.6, 1000],
      ]),
    );
    expect(r.ask).toBe(0.5);
    // 50 美元在 0.5（100 份），50 美元在 0.6（83.33 份）。
    expect(r.ask100).toBeCloseTo(100 / (100 + 50 / 0.6));
  });
});
