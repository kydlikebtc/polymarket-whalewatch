import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDb, type DB } from "./db";
import type { ParsedBook } from "./marketBook";
import type { RawHolderGroup } from "./marketHolders";
import {
  categoryRatio,
  exitDepthRatio,
  outsideValue,
  getSettleRiskPublic,
  pruneSettleRisk,
  readCategoryRates,
  readPublicSettleRisk,
  readSettleRisk,
  readSettleRiskBacktest,
  runSettleRisk,
  scoreSettleRisk,
  setSettleRiskPublic,
  settleRiskLogLine,
  settleRiskPublicGate,
  SETTLE_RISK_RULES,
  type SettleRiskInput,
} from "./settleRisk";

// 结算风险分(Y24,T12):五个因素各一条,正在被质疑一定是高,回看在种子库上有数,开关关着时公开读不到。

const H = 3600;
const NOW = 1_900_000_000;
const cid = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;

const base: SettleRiskInput = {
  clarifications: 0,
  disputed: false,
  categoryRatio: null,
  categoryName: null,
  categoryMarkets: 0,
  secsToEnd: null,
  exitRatio: null,
};

describe("打分规则 v1", () => {
  it("什么都没有 → 低,0 分,没有原因", () => {
    const r = scoreSettleRisk(base);
    expect(r).toMatchObject({ tier: "low", score: 0, reasons: [] });
  });

  it("规则澄清:1 次 1 分,2 次及以上 2 分", () => {
    expect(
      scoreSettleRisk({ ...base, clarifications: 1 }).factors.clarify,
    ).toBe(1);
    expect(
      scoreSettleRisk({ ...base, clarifications: 2 }).factors.clarify,
    ).toBe(2);
    const r = scoreSettleRisk({ ...base, clarifications: 5 });
    expect(r.factors.clarify).toBe(2);
    expect(r.reasons[0]).toMatchObject({ factor: "clarify", points: 2 });
    expect(r.reasons[0].text).toContain("5 次");
  });

  it("正在被质疑 → 直接高,别的都是 0 也一样", () => {
    const r = scoreSettleRisk({ ...base, disputed: true });
    expect(r.tier).toBe("high");
    expect(r.score).toBe(0);
    expect(r.reasons.map((x) => x.factor)).toEqual(["dispute"]);
  });

  it("品类比例:1.25 倍 1 分,2 倍 2 分,样本不够(null)0 分", () => {
    const at = (ratio: number | null) =>
      scoreSettleRisk({
        ...base,
        categoryRatio: ratio,
        categoryName: "Politics",
        categoryMarkets: 40,
      }).factors.category;
    expect(at(null)).toBe(0);
    expect(at(1.2)).toBe(0);
    expect(at(1.25)).toBe(1);
    expect(at(1.99)).toBe(1);
    expect(at(2)).toBe(2);
  });

  it("离结束时间:24 小时内(或已过)2 分,72 小时内 1 分,没写 0 分", () => {
    const at = (s: number | null) =>
      scoreSettleRisk({ ...base, secsToEnd: s }).factors.time;
    expect(at(null)).toBe(0);
    expect(at(-60)).toBe(2);
    expect(at(24 * H)).toBe(2);
    expect(at(24 * H + 1)).toBe(1);
    expect(at(72 * H)).toBe(1);
    expect(at(72 * H + 1)).toBe(0);
  });

  it("退出深度:不到 1 倍 2 分,不到 5 倍 1 分,读不到 0 分", () => {
    const at = (x: number | null) =>
      scoreSettleRisk({ ...base, exitRatio: x }).factors.exit;
    expect(at(null)).toBe(0);
    expect(at(0.5)).toBe(2);
    expect(at(1)).toBe(1);
    expect(at(4.9)).toBe(1);
    expect(at(5)).toBe(0);
  });

  it("合计 2–3 中,4 以上高", () => {
    expect(
      scoreSettleRisk({ ...base, clarifications: 1, secsToEnd: 48 * H }).tier,
    ).toBe("mid");
    expect(
      scoreSettleRisk({ ...base, clarifications: 2, secsToEnd: 3600 }).tier,
    ).toBe("high");
  });
});

describe("退出深度倍数", () => {
  const book: Pick<ParsedBook, "bids" | "asks"> = {
    // 第一个结果现价 0.60:下方 5¢ 内的买盘 0.60×100 + 0.56×100 = 116;0.50 那档不算。
    bids: [
      { price: 0.6, size: 100 },
      { price: 0.56, size: 100 },
      { price: 0.5, size: 1000 },
    ],
    // 第二个结果的买盘 = 第一个结果的卖盘:0.62 → 出价 0.38,×200 = 76;0.70 那档不算。
    asks: [
      { price: 0.62, size: 200 },
      { price: 0.7, size: 1000 },
    ],
  };
  const holders = (token: string, values: number[]): RawHolderGroup => ({
    tokenId: token,
    served: values.length,
    holders: values.map((v, i) => ({
      wallet: `0x${i}`,
      name: null,
      shares: v,
      outcomeIndex: null,
      entryCostUsd: null,
      valueUsd: v,
      unrealizedPnlUsd: null,
    })),
  });

  it("两边各除自己的持有人中位数,取小的", () => {
    // 第一边 116 / 中位 100 = 1.16;第二边 76 / 中位 20 = 3.8 → 1.16
    const r = exitDepthRatio(
      book,
      [holders("t0", [50, 100, 300]), holders("t1", [10, 20, 30])],
      "t0",
      0.6,
    );
    expect(r).toBe(1.16);
  });

  it("没有持有人 → null", () => {
    expect(exitDepthRatio(book, [], "t0", 0.6)).toBeNull();
  });

  it("池外持有人两边市值:池子里的钱包不算,地址大小写不论", () => {
    const g0 = holders("t0", [50, 100, 300]);
    g0.holders[2].wallet = "0xPOOL";
    expect(
      outsideValue([g0, holders("t1", [10, 20])], "t0", new Set(["0xpool"])),
    ).toEqual([150, 30]);
  });
});

let db: DB;
beforeEach(() => {
  db = openDb(":memory:");
});
afterEach(() => db.close());

function latest(n: number, over: Record<string, unknown> = {}) {
  const row = {
    condition_id: cid(n),
    rank: n,
    seen_at: NOW - 60,
    price: 0.6,
    oi: 1_000_000 - n,
    end_ts: NOW + 30 * 86_400,
    token0: `tok${n}`,
    category: "Sports",
    ...over,
  };
  const cols = Object.keys(row);
  db.prepare(
    `INSERT INTO market_latest (${cols.join(",")}) VALUES (${cols.map(() => "?").join(",")})`,
  ).run(...Object.values(row));
}

function settled(
  n: number,
  opts: { verdict?: string; contested?: boolean; resolvedAt?: number } = {},
) {
  db.prepare(
    `INSERT INTO settlement_watch (condition_id, phase, verdict, contested, resolved_at, phase_since, checked_at)
     VALUES (?, 'resolved', ?, ?, ?, ?, ?)`,
  ).run(
    cid(n),
    opts.verdict ?? "0",
    opts.contested ? 1 : 0,
    opts.resolvedAt ?? NOW,
    NOW,
    NOW,
  );
}

function clarification(n: number, visibleAt: number, id = n * 10) {
  db.prepare(
    `INSERT INTO market_clarifications (id, condition_id, content, first_seen_at, visible_at, updated_at)
     VALUES (?, ?, 'x', ?, ?, ?)`,
  ).run(id, cid(n), visibleAt, visibleAt, visibleAt);
}

const noUpstream = {
  fetchBook: async () => {
    throw new Error("no upstream in tests");
  },
  fetchHolders: async () => {
    throw new Error("no upstream in tests");
  },
};

describe("一轮", () => {
  it("范围内的市场各一行,掉出范围的删掉;正在被质疑的是高", async () => {
    latest(1);
    latest(2, { end_ts: NOW + 3600 });
    latest(3);
    clarification(2, NOW - 86_400);
    clarification(2, NOW - 3600, 21);
    db.prepare(
      `INSERT INTO settlement_watch (condition_id, phase, contested, phase_since, checked_at)
       VALUES (?, 'disputed', 1, ?, ?)`,
    ).run(cid(3), NOW, NOW);
    // 不在范围:上一轮留下的旧行
    db.prepare(
      `INSERT INTO settle_risk (condition_id, version, tier, score, f_clarify, f_dispute, f_category,
         f_time, f_exit, reasons, computed_at) VALUES (?, 1, 'high', 4, 2, 0, 0, 2, 0, '[]', ?)`,
    ).run(cid(99), NOW - 1800);

    const run = await runSettleRisk(db, { ...noUpstream, nowSec: NOW });
    expect(run).toMatchObject({ markets: 3, high: 2, mid: 0, low: 1 });
    expect(run.exitFailed).toBe(3);
    expect(readSettleRisk(db, cid(1))?.tier).toBe("low");
    const two = readSettleRisk(db, cid(2));
    expect(two?.tier).toBe("high");
    expect(two?.reasons.map((r) => r.factor)).toEqual(["clarify", "time"]);
    expect(readSettleRisk(db, cid(3))?.tier).toBe("high");
    expect(readSettleRisk(db, cid(99))).toBeNull();
    const days = db
      .prepare("SELECT COUNT(*) AS n FROM settle_risk_day")
      .get() as { n: number };
    expect(days.n).toBe(3);
    expect(settleRiskLogLine(run)).toContain(
      "3 markets (high 2, mid 0, low 1)",
    );
  });

  it("退出深度读到了就算分,6 小时内沿用不再读", async () => {
    latest(1);
    let reads = 0;
    const deps = {
      nowSec: NOW,
      pool: new Set<string>(),
      fetchBook: async () => {
        reads += 1;
        return {
          bids: [{ price: 0.6, size: 10 }],
          asks: [],
          tickSize: 0.01,
          lastTradePrice: null,
        } satisfies ParsedBook;
      },
      fetchHolders: async (): Promise<RawHolderGroup[]> => [
        {
          tokenId: "tok1",
          served: 1,
          holders: [
            {
              wallet: "0xa",
              name: null,
              shares: 1000,
              outcomeIndex: 0,
              entryCostUsd: null,
              valueUsd: 1000,
              unrealizedPnlUsd: null,
            },
          ],
        },
      ],
    };
    await runSettleRisk(db, deps);
    const r = readSettleRisk(db, cid(1));
    expect(r?.reasons.map((x) => x.factor)).toEqual(["exit"]);
    // 读退出深度时顺手记下池外持有人两边的市值(机会榜读);沿用的那几轮不丢。
    const out = () =>
      db
        .prepare(
          "SELECT out_usd0, out_usd1 FROM settle_risk WHERE condition_id = ?",
        )
        .get(cid(1));
    expect(out()).toEqual({ out_usd0: 1000, out_usd1: 0 });
    expect(r?.score).toBe(2);
    await runSettleRisk(db, { ...deps, nowSec: NOW + 1800 });
    expect(reads).toBe(1);
    expect(out()).toEqual({ out_usd0: 1000, out_usd1: 0 });
    await runSettleRisk(db, {
      ...deps,
      nowSec: NOW + SETTLE_RISK_RULES.exit.freshSec,
    });
    expect(reads).toBe(2);
  });

  it("没有行情快照 → 什么都不写", async () => {
    const run = await runSettleRisk(db, { ...noUpstream, nowSec: NOW });
    expect(run.markets).toBe(0);
  });

  it("清 400 天以前的快照", () => {
    const old = new Date((NOW - 401 * 86_400) * 1000)
      .toISOString()
      .slice(0, 10);
    db.prepare(
      `INSERT INTO settle_risk_day (day, condition_id, version, tier, score, f_clarify, f_dispute,
         f_category, f_time, f_exit, computed_at) VALUES (?, ?, 1, 'low', 0, 0, 0, 0, 0, 0, ?)`,
    ).run(old, cid(1), NOW);
    expect(pruneSettleRisk(db, NOW)).toBe(1);
  });
});

describe("品类比例", () => {
  it("样本不到 20 个市场不算;够了按全体比", () => {
    // 全体 40 个:Politics 20 个里 10 个被质疑,Sports 20 个里 0 个 → 全体 25%,Politics 2 倍
    for (let i = 1; i <= 40; i++) {
      latest(i, { category: i <= 20 ? "Politics" : "Sports" });
      settled(i, { contested: i <= 10 });
    }
    const rates = readCategoryRates(db);
    expect(rates.overall.rate).toBe(0.25);
    expect(categoryRatio(rates, "Politics")).toEqual({ ratio: 2, markets: 20 });
    expect(categoryRatio(rates, "Sports")).toEqual({ ratio: 0, markets: 20 });
    expect(categoryRatio(rates, "Crypto")).toEqual({ ratio: null, markets: 0 });
  });
});

describe("回看", () => {
  function scored(n: number, day: string, tier: string, leadPrice = 0.6) {
    db.prepare(
      `INSERT INTO settle_risk_day (day, condition_id, version, tier, score, f_clarify, f_dispute,
         f_category, f_time, f_exit, lead_side, lead_price, computed_at)
       VALUES (?, ?, 1, ?, 0, 0, 0, 0, 0, 0, 0, ?, ?)`,
    ).run(day, cid(n), tier, leadPrice, NOW - 2 * 86_400);
  }
  const DAY_BEFORE = new Date((NOW - 86_400) * 1000).toISOString().slice(0, 10);

  it("种子库:三档各自的出事比例和基准,出事不到 30 个写样本不足", () => {
    // 高档 4 个,3 个出事(被质疑 / 结算前贴说明 / ≥90¢ 一边输);低档 6 个,出事 0 个。
    for (let i = 1; i <= 4; i++)
      scored(i, DAY_BEFORE, "high", i === 3 ? 0.95 : 0.6);
    for (let i = 5; i <= 10; i++) scored(i, DAY_BEFORE, "low");
    for (let i = 1; i <= 10; i++) {
      settled(i, { contested: i === 1, verdict: i === 3 ? "1" : "0" });
    }
    clarification(2, NOW - 3600);
    // 没结算的不进回看
    scored(50, DAY_BEFORE, "high");

    const b = readSettleRiskBacktest(db);
    expect(b.markets).toBe(10);
    expect(b.troubled).toBe(3);
    expect(b.baseRate).toBeCloseTo(0.3);
    expect(b.tiers.map((t) => [t.tier, t.markets, t.troubled])).toEqual([
      ["high", 4, 3],
      ["mid", 0, 0],
      ["low", 6, 0],
    ]);
    expect(b.causes).toEqual({ contested: 1, lateClarify: 1, leadLost: 1 });
    expect(b.highLift).toBeCloseTo(2.5);
    expect(b.thin).toBe(true);
    expect(settleRiskPublicGate(b).verdict).toBe("thin");
  });

  it("样本够、高档至少两倍 → 可以开;不到两倍 → 再等", () => {
    const mk = (troubledHigh: number) => ({
      markets: 300,
      troubled: 60,
      baseRate: 0.2,
      tiers: [
        {
          tier: "high" as const,
          markets: 50,
          troubled: troubledHigh,
          rate: troubledHigh / 50,
        },
        { tier: "mid" as const, markets: 100, troubled: 20, rate: 0.2 },
        { tier: "low" as const, markets: 150, troubled: 10, rate: 0.07 },
      ],
      thin: false,
      highLift: troubledHigh / 50 / 0.2,
      causes: { contested: 30, lateClarify: 20, leadLost: 10 },
      current: { high: 10, mid: 50, low: 440 },
      run: null,
    });
    expect(settleRiskPublicGate(mk(25)).verdict).toBe("ready");
    expect(settleRiskPublicGate(mk(15)).verdict).toBe("wait");
  });
});

describe("公开开关", () => {
  it("默认关:公开读法读不到;打开以后读得到,改动记进 switch_log", async () => {
    latest(1, { end_ts: NOW + 3600 });
    await runSettleRisk(db, { ...noUpstream, nowSec: NOW });
    expect(getSettleRiskPublic(db)).toBe(false);
    expect(readSettleRisk(db, cid(1))).not.toBeNull();
    expect(readPublicSettleRisk(db, cid(1))).toBeNull();
    setSettleRiskPublic(db, true);
    expect(readPublicSettleRisk(db, cid(1))?.tier).toBe("mid");
    const log = db
      .prepare("SELECT key, from_value, to_value FROM switch_log")
      .all();
    expect(log).toEqual([
      { key: "settle_risk_public", from_value: "关", to_value: "开" },
    ]);
  });
});
