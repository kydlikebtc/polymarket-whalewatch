import { describe, expect, it } from "vitest";
import { MINUTE_MARKS_SINCE_KEY } from "../alertOutcomes";
import { openDb } from "../db";
import {
  buildFollowReport,
  FOLLOW_LEDGER_SQL,
  FOLLOW_MIN_SAMPLE,
  FOLLOW_TIERS,
  FOLLOW_WINDOW_DAYS,
  followTier,
  loadFollowReport,
  marketCloseTs,
  readFollowRows,
  retention,
  retentionGroup,
  returnPerDollar,
  type FollowMarkKey,
  type FollowRow,
} from "./followReport";
import { fakeWallet } from "./fixtures/dec03";

// 可跟性离线报告（拆单聚合 P6）。纯函数用表格式用例；读库的用例用临时内存库，钱包是假的。

const NOW = 1_796_300_000;

const noMarks = (): Record<FollowMarkKey, number | null> => ({
  "1m": null,
  "5m": null,
  "10m": null,
  "15m": null,
  "1h": null,
  "24h": null,
});

const row = (
  over: Partial<Omit<FollowRow, "marks">> & {
    marks?: Partial<FollowRow["marks"]>;
  } = {},
): FollowRow => ({
  conditionId: "0xc1",
  price: 0.5,
  createdAt: NOW - 86_400,
  resolved: true,
  resolutionPrice: 1,
  ...over,
  marks: { ...noMarks(), ...over.marks },
});

const tier = (key: string) => {
  const def = FOLLOW_TIERS.find((t) => t.key === key);
  if (!def) throw new Error(key);
  return def;
};

describe("回报保留率和每 1 美元的回报（纯函数）", () => {
  it("保留率 = ((1 − 晚跟价)/晚跟价) ÷ ((1 − 鲸鱼价)/鲸鱼价)；规格的例子 57¢ → 59¢ 是 92%", () => {
    expect(retention(0.57, 0.59)).toBeCloseTo(0.921, 3);
    expect(retention(0.5, 0.5)).toBe(1);
    expect(retention(0.5, 0.4)).toBeCloseTo(1.5, 10); // 更便宜：不低于 1
    expect(retention(0.5, 1)).toBe(0); // 涨到 1 美元：若中也没得赚
    // 价格在边上：鲸鱼价要在 (0, 1) 里，晚跟价要在 (0, 1] 里
    for (const [w, l] of [
      [0, 0.5],
      [1, 0.5],
      [0.5, 0],
      [0.5, 1.01],
      [Number.NaN, 0.5],
    ]) {
      expect(retention(w, l)).toBeNull();
    }
  });

  it("四组的边界：下限含、上限不含（90% 进「不低于 90%」，50% 进「50% 到 70%」）", () => {
    const cases: [number, string][] = [
      [1.5, "ge90"],
      [0.9, "ge90"],
      [0.8999, "70to90"],
      [0.7, "70to90"],
      [0.6999, "50to70"],
      [0.5, "50to70"],
      [0.4999, "lt50"],
      [0, "lt50"],
    ];
    for (const [r, g] of cases) expect(retentionGroup(r)).toBe(g);
  });

  it("每 1 美元的回报 = 结算价 ÷ 买入价 − 1（不含手续费）", () => {
    expect(returnPerDollar(0.5, 1)).toBe(1);
    expect(returnPerDollar(0.25, 0)).toBe(-1);
    expect(returnPerDollar(0.4, 0.5)).toBeCloseTo(0.25, 10);
  });
});

describe("每一档的读数", () => {
  it("鲸鱼成交价那一档：有价格的行、命中率、平均回报；没有并排读数和保留率", () => {
    const rows = [
      ...Array.from({ length: 24 }, (_, i) =>
        row({ conditionId: `0xw${i % 6}`, price: 0.4, resolutionPrice: 1 }),
      ),
      ...Array.from({ length: 16 }, (_, i) =>
        row({ conditionId: `0xl${i % 4}`, price: 0.4, resolutionPrice: 0 }),
      ),
      row({ price: 0.4, resolved: false, resolutionPrice: null }), // 还在等
      row({ price: 0.4, resolutionPrice: 0.5 }), // 平局：不进命中率的分母，进平均回报
      row({ price: 1 }), // 鲸鱼价不在 (0, 1) 里：整行不算
    ];
    const t = followTier(tier("whale"), rows);
    expect(t.priced).toBe(42);
    expect(t.atTier.hit).toMatchObject({
      n: 40,
      hits: 24,
      pushes: 1,
      pending: 1,
      markets: 10,
    });
    expect(t.atTier.hit.rate).toBeCloseTo(0.6, 10);
    expect(t.atTier.hit.lo).not.toBeNull();
    // 41 行已结算：24 × (+1.5) + 16 × (−1) + 1 × (0.5/0.4 − 1 = +0.25)
    expect(t.atTier.ret.n).toBe(41);
    expect(t.atTier.ret.mean).toBeCloseTo((24 * 1.5 - 16 + 0.25) / 41, 10);
    expect(t.atWhale).toBeNull();
    expect(t.retention).toBeNull();
    expect(t.medianRetention).toBeNull();
  });

  it("验收 3：分出输赢的不到 30 个，这一档不给命中率和回报（报告里就是 null）", () => {
    const make = (n: number) =>
      Array.from({ length: n }, (_, i) =>
        row({
          conditionId: `0x${i}`,
          marks: { "10m": 0.55 },
          resolutionPrice: i % 2,
        }),
      );
    const thin = followTier(tier("10m"), make(FOLLOW_MIN_SAMPLE - 1));
    expect(thin.atTier.hit.n).toBe(29);
    expect(thin.atTier.hit.rate).toBeNull();
    expect(thin.atTier.hit.lo).toBeNull();
    expect(thin.atTier.ret.mean).toBeNull();
    expect(thin.atWhale?.hit.rate).toBeNull();
    const enough = followTier(tier("10m"), make(FOLLOW_MIN_SAMPLE));
    expect(enough.atTier.hit.n).toBe(30);
    expect(enough.atTier.hit.rate).toBe(0.5);
    expect(enough.atTier.ret.mean).toBeCloseTo(
      (15 * (1 / 0.55 - 1) - 15) / 30,
      10,
    );
  });

  it("晚跟那一档：同一批行按鲸鱼价并排；保留率分四组（分布算全部有价格的行），中位数", () => {
    // 鲸鱼价 50¢。晚跟价：50¢（保留 100%）、52¢（92%）、56¢（79%）、62¢（61%）、70¢（43%）、
    // 没有价格（不算进这一档）。每种 8 行，一半中一半不中；另有 2 行还在等。
    const prices = [0.5, 0.52, 0.56, 0.62, 0.7];
    const rows: FollowRow[] = [];
    prices.forEach((p, k) => {
      for (let i = 0; i < 8; i++) {
        rows.push(
          row({
            conditionId: `0x${k}-${i}`,
            marks: { "1h": p },
            resolutionPrice: i % 2,
          }),
        );
      }
    });
    for (let i = 0; i < 8; i++)
      rows.push(row({ conditionId: `0xn${i}`, resolutionPrice: 1 }));
    rows.push(
      row({
        conditionId: "0xp1",
        marks: { "1h": 0.7 },
        resolved: false,
        resolutionPrice: null,
      }),
    );
    rows.push(
      row({
        conditionId: "0xp2",
        marks: { "1h": 0.52 },
        resolved: false,
        resolutionPrice: null,
      }),
    );
    const t = followTier(tier("1h"), rows);
    expect(t.priced).toBe(42);
    expect(t.atTier.hit).toMatchObject({ n: 40, hits: 20, pending: 2 });
    // 同一批 40 行按 50¢ 买：中的 20 行各 +1，不中的各 −1 → 平均 0
    expect(t.atWhale?.hit).toMatchObject({ n: 40, hits: 20, pending: 2 });
    expect(t.atWhale?.ret.mean).toBeCloseTo(0, 10);
    // 按晚跟价买：每种价格 4 中 4 不中
    const expected =
      prices.reduce((acc, p) => acc + 4 * (1 / p - 1) - 4, 0) / 40;
    expect(t.atTier.ret.mean).toBeCloseTo(expected, 10);
    expect(t.atTier.ret.mean as number).toBeLessThan(
      t.atWhale?.ret.mean as number,
    );
    const g = Object.fromEntries((t.retention ?? []).map((x) => [x.key, x]));
    // 100%、92% 和还在等的 52¢ → 不低于 90%；79% → 70 到 90；61% → 50 到 70；43% 和还在等的 70¢ → 低于 50%
    expect(g.ge90.rows).toBe(17);
    expect(g["70to90"].rows).toBe(8);
    expect(g["50to70"].rows).toBe(8);
    expect(g.lt50.rows).toBe(9);
    expect(g.ge90.share).toBeCloseTo(17 / 42, 10);
    // 各组只有 8 到 16 个分出输赢的：样本不足，不给命中率和回报
    expect(g.ge90.atTier.hit).toMatchObject({ n: 16, rate: null });
    expect(g.lt50.atTier.ret.mean).toBeNull();
    // 中位数：42 个保留率从小到大是 43% 9 个、61% 8 个、79% 8 个（第 18 到 25 个）、92% 9 个、100% 8 个，
    // 第 21、22 个都是 79%
    expect(t.medianRetention).toBeCloseTo(retention(0.5, 0.56) as number, 10);
  });

  it("到那一刻市场已经停止交易的行，这一档不算，计进 afterClose；收盘不晚于成交的不当收盘", () => {
    const fill = NOW - 86_400; // row() 的 createdAt，大额提醒入库时记的就是成交时间
    const rows = [
      // 收盘在成交后 3 分钟：1 分钟档算，5 分钟及以后不算
      row({
        conditionId: "0xa",
        closeTs: fill + 180,
        marks: { "1m": 0.55, "5m": 0.6, "10m": 0.62, "1h": 0.9 },
      }),
      // 收盘正好在 5 分钟那一刻：那一刻已经买不到，5 分钟档也不算
      row({
        conditionId: "0xb",
        closeTs: fill + 300,
        marks: { "1m": 0.55, "5m": 0.6 },
      }),
      // 收盘在成交之前（endDate 写早了）：不当收盘，各档照算
      row({
        conditionId: "0xc",
        closeTs: fill - 60,
        marks: { "1m": 0.55, "5m": 0.6, "1h": 0.7 },
      }),
      // 不知道收盘时间：照算
      row({ conditionId: "0xd", marks: { "5m": 0.6 } }),
    ];
    const at = (key: string) => {
      const t = followTier(tier(key), rows);
      return { priced: t.priced, afterClose: t.afterClose };
    };
    expect(at("whale")).toEqual({ priced: 4, afterClose: 0 });
    expect(at("1m")).toEqual({ priced: 3, afterClose: 0 });
    expect(at("5m")).toEqual({ priced: 2, afterClose: 2 });
    expect(at("10m")).toEqual({ priced: 0, afterClose: 1 });
    expect(at("1h")).toEqual({ priced: 1, afterClose: 1 });
    // 没有这一档价格的行不计进 afterClose（本来就不算）
    expect(at("24h")).toEqual({ priced: 0, afterClose: 0 });
    // 同一批按鲸鱼价也只算留下的行
    expect(followTier(tier("5m"), rows).atWhale?.hit.n).toBe(2);
  });

  it("这一档的价格不在 (0, 1] 里（0、大于 1、不是有限数）的行不算进这一档", () => {
    const rows = [
      row({ marks: { "5m": 0 } }),
      row({ marks: { "5m": 1.2 } }),
      row({ marks: { "5m": Number.NaN } }),
      row({ marks: { "5m": 1 } }), // 1 美元可以：保留率 0，结算 1 算平局
    ];
    const t = followTier(tier("5m"), rows);
    expect(t.priced).toBe(1);
    expect(t.atTier.hit).toMatchObject({ n: 0, pushes: 1 });
    expect(t.retention?.find((x) => x.key === "lt50")?.rows).toBe(1);
  });
});

describe("市场的收盘时间", () => {
  it("5、15 分钟涨跌盘按 slug 里的窗口；别的看缓存的 endDate，比赛盘和旧形状的缓存不用", () => {
    const start = 1_796_299_200; // 900 的整数倍
    expect(marketCloseTs({ slug: `btc-updown-5m-${start}` })).toBe(start + 300);
    expect(
      marketCloseTs({
        slug: "some-market",
        eventSlug: `eth-updown-15m-${start}`,
      }),
    ).toBe(start + 900);
    // 窗口起点没对齐：不是涨跌盘的 slug，退到缓存（这里没有）
    expect(marketCloseTs({ slug: `btc-updown-15m-${start + 300}` })).toBeNull();
    const meta = (
      over: Partial<{
        endDate: string | null;
        gameStartTime: string | null;
        v: number | null;
      }>,
    ) => ({
      meta: {
        endDate: "2026-12-03T17:00:00Z",
        gameStartTime: null,
        v: 4,
        ...over,
      },
    });
    expect(marketCloseTs(meta({}))).toBe(Date.UTC(2026, 11, 3, 17) / 1000);
    // 比赛盘：endDate 是开赛时刻，比赛中还在交易
    expect(
      marketCloseTs(meta({ gameStartTime: "2026-12-03 17:00:00+00" })),
    ).toBeNull();
    // 旧形状的缓存（v < 4）分不出是不是比赛盘
    expect(marketCloseTs(meta({ v: 3 }))).toBeNull();
    expect(marketCloseTs(meta({ v: null }))).toBeNull();
    expect(marketCloseTs(meta({ endDate: null }))).toBeNull();
    expect(marketCloseTs(meta({ endDate: "not a date" }))).toBeNull();
    // 涨跌盘的 slug 优先于缓存
    expect(marketCloseTs({ slug: `btc-updown-5m-${start}`, ...meta({}) })).toBe(
      start + 300,
    );
    expect(marketCloseTs({})).toBeNull();
  });
});

describe("整份报告", () => {
  it("七档按延迟排；账本概况；口径写出一分钟三档从哪天起", () => {
    const rows = [
      row({ conditionId: "0xA", marks: { "10m": 0.55 } }),
      row({ conditionId: "0xa", resolved: false, resolutionPrice: null }),
      row({ conditionId: "0xB", resolutionPrice: 0 }),
    ];
    const r = buildFollowReport({
      rows,
      skipped: 2,
      nowSec: NOW,
      minuteSince: Date.UTC(2026, 11, 3, 9, 5) / 1000,
    });
    expect(r.tiers.map((t) => t.key)).toEqual([
      "whale",
      "1m",
      "5m",
      "10m",
      "15m",
      "1h",
      "24h",
    ]);
    expect(r.tiers.map((t) => t.delaySec)).toEqual([
      0, 60, 300, 600, 900, 3_600, 86_400,
    ]);
    expect(r.ledger).toEqual({ rows: 3, skipped: 2, settled: 2, markets: 2 });
    expect(r.window).toEqual({
      fromSec: NOW - FOLLOW_WINDOW_DAYS * 86_400,
      toSec: NOW,
      days: FOLLOW_WINDOW_DAYS,
    });
    expect(r.declarations).toHaveLength(12);
    expect(r.declarations[2]).toContain("2026-12-03 09:05 UTC");
    expect(r.declarations[3]).toContain("已收盘");
    const none = buildFollowReport({
      rows: [],
      skipped: 0,
      nowSec: NOW,
      minuteSince: null,
    });
    expect(none.declarations[2]).toContain("还没有加列的记录");
    expect(
      none.tiers.every(
        (t) =>
          t.priced === 0 &&
          t.atTier.hit.rate == null &&
          t.atTier.ret.mean == null,
      ),
    ).toBe(true);
  });
});

describe("读库", () => {
  let seq = 0;
  const insert = (
    db: ReturnType<typeof openDb>,
    opts: {
      type?: string;
      createdAt?: number;
      payload?: Record<string, unknown> | string;
      outcome?: Record<string, number | null>;
    },
  ) => {
    const payload =
      typeof opts.payload === "string"
        ? opts.payload
        : JSON.stringify({
            proxyWallet: fakeWallet(1),
            asset: "tok1",
            conditionId: "0xc1",
            price: 0.5,
            size: 20_000,
            timestamp: (opts.createdAt ?? NOW - 3_600) - 5,
            side: "BUY",
            outcomeIndex: 0,
            ...opts.payload,
          });
    const id = Number(
      db
        .prepare(
          "INSERT INTO alerts (type, dedup_key, payload, created_at) VALUES (?, ?, ?, ?)",
        )
        .run(
          opts.type ?? "large",
          `f${seq++}`,
          payload,
          opts.createdAt ?? NOW - 3_600,
        ).lastInsertRowid,
    );
    if (opts.outcome) {
      const cols = Object.keys(opts.outcome);
      db.prepare(
        `INSERT INTO alert_outcomes (alert_id, ${cols.join(", ")}) VALUES (?, ${cols.map(() => "?").join(", ")})`,
      ).run(id, ...Object.values(opts.outcome));
    }
    return id;
  };

  it("读提醒的查询走 created_at 的索引，只碰窗口里的行", () => {
    const db = openDb(":memory:");
    const plan = (
      db.prepare(`EXPLAIN QUERY PLAN ${FOLLOW_LEDGER_SQL}`).all(0, 1) as {
        detail: string;
      }[]
    )
      .map((r) => r.detail)
      .join(" | ");
    expect(plan).toContain("idx_alerts_created_at");
    expect(plan).not.toContain("idx_alerts_type_dedup");
    db.close();
  });

  it("只读窗口里买入的大额、聪明钱提醒；卖出的不算，坏行计入 skipped；各档价格和结算结果照列", () => {
    const db = openDb(":memory:");
    insert(db, {
      outcome: {
        price_1m: 0.51,
        price_5m: 0.52,
        price_10m: 0.53,
        price_15m: 0.54,
        price_1h: 0.6,
        price_24h: 0.7,
        resolved: 1,
        resolution_price: 1,
        won: 1,
      },
    });
    insert(db, { type: "smart", payload: { conditionId: "0xc2" } }); // 还没有结果行
    insert(db, { payload: { side: "SELL" } }); // 卖出：不算
    insert(db, { type: "consensus" }); // 别的类型：不读
    insert(db, { payload: "{bad json" }); // 坏 JSON
    insert(db, { payload: { price: "0.5" } }); // 价格不是数
    insert(db, { createdAt: NOW - FOLLOW_WINDOW_DAYS * 86_400 - 1 }); // 窗口之前
    insert(db, { createdAt: NOW + 1 }); // 窗口之后
    const { rows, skipped } = readFollowRows(db, NOW);
    expect(skipped).toBe(2);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toEqual({
      conditionId: "0xc1",
      price: 0.5,
      createdAt: NOW - 3_600,
      marks: {
        "1m": 0.51,
        "5m": 0.52,
        "10m": 0.53,
        "15m": 0.54,
        "1h": 0.6,
        "24h": 0.7,
      },
      resolved: true,
      resolutionPrice: 1,
      closeTs: null,
    });
    expect(rows[1]).toMatchObject({
      conditionId: "0xc2",
      marks: noMarks(),
      resolved: false,
      resolutionPrice: null,
    });
    db.close();
  });

  it("收盘时间：涨跌盘读 payload 里的 slug；别的读本地缓存的市场信息；没有缓存、坏缓存是 null", () => {
    const db = openDb(":memory:");
    const start = 1_796_299_200;
    insert(db, {
      payload: {
        conditionId: "0xu",
        slug: `btc-updown-5m-${start}`,
        eventSlug: `btc-updown-5m-${start}`,
      },
    });
    insert(db, { payload: { conditionId: "0xd", slug: "btc-above-100k" } });
    insert(db, { payload: { conditionId: "0xs", slug: "nba-lal-bos" } });
    insert(db, { payload: { conditionId: "0xo", slug: "old-shape" } });
    insert(db, { payload: { conditionId: "0xb", slug: "bad-cache" } });
    insert(db, { payload: { conditionId: "0xn", slug: "no-cache" } });
    const put = db.prepare(
      "INSERT INTO market_meta (condition_id, meta_json, fetched_at) VALUES (?, ?, ?)",
    );
    const metaJson = (o: Record<string, unknown>) =>
      JSON.stringify({ endDate: "2026-12-03T17:00:00Z", v: 4, ...o });
    put.run("0xd", metaJson({ gameStartTime: null }), NOW);
    put.run("0xs", metaJson({ gameStartTime: "2026-12-03 17:00:00+00" }), NOW);
    put.run("0xo", metaJson({ v: 3 }), NOW);
    put.run("0xb", "{bad json", NOW);
    put.run("0xu", metaJson({ endDate: "2027-01-01T00:00:00Z" }), NOW); // 涨跌盘看 slug，不看缓存
    const { rows } = readFollowRows(db, NOW);
    expect(
      Object.fromEntries(rows.map((r) => [r.conditionId, r.closeTs])),
    ).toEqual({
      "0xu": start + 300,
      "0xd": Date.UTC(2026, 11, 3, 17) / 1000,
      "0xs": null,
      "0xo": null,
      "0xb": null,
      "0xn": null,
    });
    db.close();
  });

  it("loadFollowReport：读到加列时刻，量了用时", () => {
    const db = openDb(":memory:");
    db.prepare("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)").run(
      MINUTE_MARKS_SINCE_KEY,
      String(NOW - 7_200),
    );
    for (let i = 0; i < 31; i++) {
      insert(db, {
        payload: { conditionId: `0xm${i}` },
        outcome: {
          price_1m: 0.55,
          price_10m: 0.6,
          resolved: 1,
          resolution_price: i < 20 ? 1 : 0,
          won: i < 20 ? 1 : 0,
        },
      });
    }
    const r = loadFollowReport(db, NOW);
    expect(r.minuteSince).toBe(NOW - 7_200);
    expect(r.ledger).toMatchObject({ rows: 31, settled: 31, markets: 31 });
    const m1 = r.tiers.find((t) => t.key === "1m");
    expect(m1?.priced).toBe(31);
    expect(m1?.atTier.hit.rate).toBeCloseTo(20 / 31, 10);
    expect(m1?.atWhale?.ret.mean).toBeCloseTo((20 * 1 - 11) / 31, 10);
    expect(r.tiers.find((t) => t.key === "5m")?.priced).toBe(0);
    expect(typeof r.elapsedMs).toBe("number");
    db.close();
  });
});
