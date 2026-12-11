import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_CONDITIONS } from "./alertConditions";
import { openDb, type DB } from "./db";
import {
  computeHealth,
  HEALTH_ROWS_SQL,
  HEALTH_RULES,
  judgeHealth,
  loadSignalHealth,
  markoutOf,
  maybeRunSignalHealth,
  planHealthAlerts,
  readHealthState,
  suggestThresholds,
  windowOf,
  type HealthRow,
  type HealthWindow,
  type TypeHealth,
} from "./signalHealth";

// 信号健康度和阈值建议(下一轮脑暴 W8)。纯函数用构造的行;读库的用临时内存库。

const NOW = 1_796_300_000;
const DAY = 86_400;
const dbs: DB[] = [];
afterEach(() => dbs.splice(0).forEach((db) => db.close()));

let seq = 0;
const row = (over: Partial<HealthRow> = {}): HealthRow => ({
  type: "large",
  createdAt: NOW - DAY,
  price: 0.5,
  side: "BUY",
  foldKey: null,
  won: 1,
  price1h: 0.52,
  usd: 20_000,
  ...over,
});

/** n 条行:前 wins 条赢,其余输;markout 都是 m(概率点)。 */
const batch = (
  n: number,
  wins: number,
  over: Partial<HealthRow> = {},
  m = 0.02,
): HealthRow[] =>
  Array.from({ length: n }, (_, i) =>
    row({
      won: i < wins ? 1 : 0,
      price1h: (over.price ?? 0.5) + m + (i % 2 === 0 ? 0.005 : -0.005),
      foldKey: over.foldKey ?? null,
      ...over,
      createdAt: (over.createdAt ?? NOW - DAY) - (seq++ % 1000),
    }),
  );

const win = (over: Partial<HealthWindow> = {}): HealthWindow => ({
  settled: 100,
  wins: 50,
  implied: 50,
  excess: 0,
  sd: 5,
  markoutN: 100,
  markout: 0.01,
  markoutSd: 0.05,
  ...over,
});

describe("读数(纯函数)", () => {
  it("markout 按方向:买入看涨,卖出看跌;价格不全、不在范围里是 null", () => {
    expect(markoutOf(row({ price: 0.5, price1h: 0.53 }))).toBeCloseTo(0.03, 10);
    expect(
      markoutOf(row({ side: "SELL", price: 0.5, price1h: 0.53 })),
    ).toBeCloseTo(-0.03, 10);
    expect(markoutOf(row({ price1h: null }))).toBeNull();
    expect(markoutOf(row({ price: 1 }))).toBeNull();
  });

  it("一段的读数:按成交价调整的命中和平均 markout;共识的升级提醒只算最早那一条", () => {
    const w = windowOf([
      row({ won: 1, price: 0.4, price1h: 0.45 }),
      row({ won: 0, price: 0.6, price1h: 0.58 }),
      row({ won: null, price1h: 0.6 }), // 没结算:只进 markout
      row({
        type: "consensus",
        foldKey: "c|Yes",
        createdAt: NOW - 3 * DAY,
        won: 1,
        price: 0.3,
        price1h: 0.4,
      }),
      row({
        type: "consensus",
        foldKey: "c|Yes",
        createdAt: NOW - 2 * DAY,
        won: 1,
        price: 0.5,
        price1h: 0.4,
      }),
    ]);
    expect(w.settled).toBe(3);
    expect(w.wins).toBe(2);
    expect(w.implied).toBeCloseTo(0.4 + 0.6 + 0.3, 10);
    expect(w.markoutN).toBe(4);
    expect(w.markout).toBeCloseTo((0.05 - 0.02 + 0.1 + 0.1) / 4, 10);
  });
});

describe("判定", () => {
  it("比市场差:近 30 天够 30 条,超额 ≤ −2 倍运气尺度", () => {
    const r = judgeHealth(
      win({ excess: -10, sd: 5 }),
      win({ settled: 0, markoutN: 0, markout: null }),
    );
    expect(r).toEqual({ verdict: "below", reasons: ["vsMarket"] });
    expect(
      judgeHealth(
        win({ excess: -9.9, sd: 5 }),
        win({ settled: 0, markoutN: 0, markout: null }),
      ).verdict,
    ).toBe("noBaseline");
  });

  it("比基线差:每条超额低出 2 倍标准误;markout 同理", () => {
    // 当前每条 −0.05,基线每条 +0.05;标准误 √((5/100)² + (5/100)²) ≈ 0.0707,差 −0.1 > 1.41 倍,不够 2 倍
    expect(judgeHealth(win({ excess: -5 }), win({ excess: 5 })).verdict).toBe(
      "ok",
    );
    // 差 −0.2:超过 2 倍
    const r = judgeHealth(
      win({ excess: -8 }),
      win({ excess: 12, settled: 100 }),
    );
    expect(r.reasons).toEqual(["excess"]);
    const m = judgeHealth(
      win({ markout: -0.01, markoutSd: 0.03 }),
      win({ markout: 0.02, markoutSd: 0.03 }),
    );
    expect(m).toEqual({ verdict: "below", reasons: ["markout"] });
  });

  it("样本不够不判;没有基线写出来", () => {
    expect(judgeHealth(win({ settled: 29, markoutN: 29 }), win()).verdict).toBe(
      "thin",
    );
    expect(judgeHealth(win(), win({ settled: 10, markoutN: 10 })).verdict).toBe(
      "noBaseline",
    );
  });

  it("computeHealth 按类、按时段分:近 30 天和再往前 90 天", () => {
    const rows = [
      ...batch(40, 10, { createdAt: NOW - 5 * DAY }), // 近 30 天:40 条中 10(预期 20)
      ...batch(40, 20, { createdAt: NOW - 60 * DAY }), // 基线:40 条中 20
      ...batch(5, 5, { createdAt: NOW - 200 * DAY }), // 太早:不读
      ...batch(40, 20, { type: "smart", createdAt: NOW - 5 * DAY }),
    ];
    const h = computeHealth(rows, NOW);
    expect(h.map((x) => x.type)).toEqual([
      "large",
      "smart",
      "consensus",
      "cohort",
    ]);
    const large = h[0];
    expect(large.current.settled).toBe(40);
    expect(large.baseline.settled).toBe(40);
    expect(large.verdict).toBe("below");
    expect(large.reasons).toContain("vsMarket");
    expect(large.reasons).toContain("excess");
    expect(h[1].verdict).toBe("noBaseline");
    expect(h[2].verdict).toBe("thin");
  });
});

describe("阈值建议", () => {
  it("最低几档显著为负:建议提最小金额到第一档不负的下限;价格最低一段显著为负:建议设价格下限", () => {
    const rows = [
      ...batch(40, 8, { usd: 12_000, price: 0.5 }), // $10k–25k:显著为负
      ...batch(40, 22, { usd: 30_000, price: 0.5 }), // $25k–50k:正常
      ...batch(40, 0, { usd: 60_000, price: 0.1 }), // <20¢,预期 4 中 0:显著为负(z ≈ −2.1)
      ...batch(10, 2, { type: "smart", usd: 12_000 }), // 别的类型不算
    ];
    const s = suggestThresholds(rows, DEFAULT_CONDITIONS);
    expect(s.settled).toBe(120);
    expect(s.size.map((b) => [b.lo, b.n, b.weak])).toEqual([
      [10_000, 40, true],
      [25_000, 40, false],
      [50_000, 40, true],
    ]);
    expect(s.minUsd).toBe(25_000);
    expect(s.price.map((b) => [b.lo, b.weak])).toEqual([
      [0, true],
      [0.5, true],
    ]);
    expect(s.minPrice).toBe(0.2);
    expect(s.maxPrice).toBeNull();
    // 0.5–0.8 那一段(中间)显著为负:只提一句。
    expect(s.weakMiddle).toEqual([{ lo: 0.5, hi: 0.8 }]);
  });

  it("没有显著为负的档:不用动;已经设得比建议还严的,不再建议", () => {
    const s = suggestThresholds(
      batch(60, 33, { usd: 12_000 }),
      DEFAULT_CONDITIONS,
    );
    expect(s.minUsd).toBeNull();
    expect(s.minPrice).toBeNull();
    const strict = suggestThresholds(
      batch(40, 0, { usd: 12_000, price: 0.1 }),
      {
        ...DEFAULT_CONDITIONS,
        minUsd: 50_000,
        minPrice: 0.3,
      },
    );
    expect(strict.minUsd).toBeNull();
    expect(strict.minPrice).toBeNull();
  });
});

describe("状态和通知", () => {
  const h = (
    type: TypeHealth["type"],
    verdict: TypeHealth["verdict"],
  ): TypeHealth => ({
    type,
    current: win(),
    baseline: win(),
    verdict,
    reasons: verdict === "below" ? ["excess"] : [],
  });

  it("掉下去推一条;没恢复的 7 天后再提醒;恢复推一条;样本不够不改状态", () => {
    const p1 = planHealthAlerts(
      [h("large", "below"), h("smart", "ok")],
      {},
      NOW,
      true,
    );
    expect(p1.failing).toEqual(["large"]);
    expect(p1.next.large).toEqual({
      since: NOW,
      notifiedAt: NOW,
      reasons: ["excess"],
    });
    const p2 = planHealthAlerts(
      [h("large", "below")],
      p1.next,
      NOW + DAY,
      true,
    );
    expect(p2.failing).toEqual([]);
    const p3 = planHealthAlerts(
      [h("large", "below")],
      p1.next,
      NOW + 7 * DAY,
      true,
    );
    expect(p3.failing).toEqual(["large"]);
    expect(p3.next.large?.since).toBe(NOW);
    const p4 = planHealthAlerts(
      [h("large", "thin")],
      p3.next,
      NOW + 8 * DAY,
      true,
    );
    expect(p4.next.large).toBeDefined();
    const p5 = planHealthAlerts(
      [h("large", "ok")],
      p3.next,
      NOW + 8 * DAY,
      true,
    );
    expect(p5.recovered).toEqual(["large"]);
    expect(p5.next.large).toBeUndefined();
  });

  it("没有运维出口:照样记状态,通知过留空;配上出口以后补推", () => {
    const p1 = planHealthAlerts([h("smart", "below")], {}, NOW, false);
    expect(p1.failing).toEqual([]);
    expect(p1.next.smart?.notifiedAt).toBeNull();
    const p2 = planHealthAlerts(
      [h("smart", "below")],
      p1.next,
      NOW + 600,
      true,
    );
    expect(p2.failing).toEqual(["smart"]);
  });
});

describe("读库", () => {
  const memDb = () => {
    const db = openDb(":memory:");
    dbs.push(db);
    return db;
  };
  const insert = (db: DB, r: HealthRow) => {
    const id = Number(
      db
        .prepare(
          "INSERT INTO alerts (type, dedup_key, payload, created_at) VALUES (?, ?, ?, ?)",
        )
        .run(
          r.type,
          `sh${seq++}`,
          JSON.stringify(
            r.type === "consensus"
              ? { conditionId: "0xc", outcome: "Yes", avgBuyPrice: r.price }
              : {
                  price: r.price,
                  side: r.side,
                  size: (r.usd ?? 0) / (r.price ?? 1),
                },
          ),
          r.createdAt,
        ).lastInsertRowid,
    );
    db.prepare(
      "INSERT INTO alert_outcomes (alert_id, price_1h, resolved, won) VALUES (?, ?, 1, ?)",
    ).run(id, r.price1h, r.won);
  };

  it("读提醒的查询走 created_at 的索引", () => {
    const db = memDb();
    const plan = (
      db.prepare(`EXPLAIN QUERY PLAN ${HEALTH_ROWS_SQL}`).all(0, 1) as {
        detail: string;
      }[]
    )
      .map((r) => r.detail)
      .join(" | ");
    expect(plan).toContain("idx_alerts_created_at");
  });

  it("引擎一遍:判定、推通知、记状态;6 小时内不重判;接口那一份和它一致", async () => {
    const db = memDb();
    for (const r of [
      ...batch(40, 8, { createdAt: NOW - 5 * DAY }),
      ...batch(40, 20, { createdAt: NOW - 60 * DAY }),
    ]) {
      insert(db, r);
    }
    const send = vi.fn(async () => undefined);
    const run = await maybeRunSignalHealth(db, send, NOW);
    expect(run?.below).toEqual(["large"]);
    expect(run?.sent).toBe(1);
    expect(send).toHaveBeenCalledTimes(1);
    expect(String((send.mock.calls[0] as unknown[])[0])).toContain("大额");
    expect(readHealthState(db).large?.notifiedAt).toBe(NOW);
    expect(await maybeRunSignalHealth(db, send, NOW + 3600)).toBeNull();
    const report = loadSignalHealth(db, NOW);
    expect(report.health[0]).toMatchObject({ type: "large", verdict: "below" });
    expect(report.state.large?.since).toBe(NOW);
    expect(report.run?.at).toBe(NOW);
    expect(report.suggestion.settled).toBe(80);
    expect(report.rules).toBe(HEALTH_RULES);
  });

  it("推送失败:通知过退回上一轮,下一轮再推", async () => {
    const db = memDb();
    for (const r of [
      ...batch(40, 8, { createdAt: NOW - 5 * DAY }),
      ...batch(40, 20, { createdAt: NOW - 60 * DAY }),
    ]) {
      insert(db, r);
    }
    const bad = vi.fn(async () => {
      throw new Error("down");
    });
    const run = await maybeRunSignalHealth(db, bad, NOW);
    expect(run?.sent).toBe(0);
    expect(readHealthState(db).large?.notifiedAt).toBeNull();
    const ok = vi.fn(async () => undefined);
    await maybeRunSignalHealth(db, ok, NOW + HEALTH_RULES.everySec);
    expect(ok).toHaveBeenCalledTimes(1);
  });
});
