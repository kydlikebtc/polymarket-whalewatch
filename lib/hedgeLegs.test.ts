import { describe, expect, it } from "vitest";
import { openDb, type DB } from "./db";
import { formatLargeTradeAlert } from "./alert";
import { hedgeNoteFor } from "./alertEngine";
import type { Trade } from "./types";
import {
  HEDGE_LOOKBACK_SEC,
  detectHedgeLeg,
  getHedgeTagPush,
  hedgeNoteLine,
  negRiskSiblings,
  sampleHedgeTags,
  setHedgeTagPush,
} from "./hedgeLegs";

const W = "0x" + "a1".repeat(20);
const OTHER = "0x" + "b2".repeat(20);
// 互斥事件「谁赢大选」的三个选项,加一个不是负风险盘的市场。
const X = "0x" + "1".repeat(64);
const Y = "0x" + "2".repeat(64);
const Z = "0x" + "3".repeat(64);
const PLAIN = "0x" + "4".repeat(64);
const T = 1_800_000_000;

function market(
  db: DB,
  cid: string,
  title: string,
  eventSlug: string,
  negRisk: number,
  rank: number,
) {
  db.prepare(
    "INSERT INTO market_latest (condition_id, rank, seen_at, title, event_slug, neg_risk) VALUES (?, ?, ?, ?, ?, ?)",
  ).run(cid, rank, T, title, eventSlug, negRisk);
}

function seedMarkets(db: DB) {
  market(db, X, "Candidate X wins", "election", 1, 1);
  market(db, Y, "Candidate Y wins", "election", 1, 2);
  market(db, Z, "Candidate Z wins", "election", 1, 3);
  market(db, PLAIN, "BTC above 120k", "btc-ladder", 0, 4);
}

let seq = 0;
function buy(
  db: DB,
  wallet: string,
  cid: string,
  outcomeIndex: number,
  at: number,
  usd = 20_000,
  over: Record<string, unknown> = {},
): number {
  seq += 1;
  return Number(
    db
      .prepare(
        "INSERT INTO alerts (type, dedup_key, payload, created_at) VALUES ('large', ?, ?, ?)",
      )
      .run(
        `k${seq}`,
        JSON.stringify({
          proxyWallet: wallet,
          conditionId: cid,
          side: "BUY",
          outcome: outcomeIndex === 0 ? "Yes" : "No",
          outcomeIndex,
          size: usd / 0.5,
          price: 0.5,
          title: `title of ${cid.slice(2, 4)}`,
          timestamp: at,
          ...over,
        }),
        at + 30,
      ).lastInsertRowid,
  );
}

function holding(
  db: DB,
  wallet: string,
  cid: string,
  outcomeIndex: number,
  cost: number,
  firstEntry: number | null,
) {
  db.prepare(
    `INSERT INTO smart_positions (wallet, condition_id, outcome_index, outcome, title, size, cost_usd, value_usd, first_entry_at, fetched_at)
     VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?)`,
  ).run(
    wallet,
    cid,
    outcomeIndex,
    outcomeIndex === 0 ? "Yes" : "No",
    `held ${cid.slice(2, 4)}`,
    cost,
    cost,
    firstEntry,
    T,
  );
}

describe("negRiskSiblings", () => {
  it("同一负风险事件里的别的选项;不是负风险盘、没进过快照的是空", () => {
    const db = openDb(":memory:");
    seedMarkets(db);
    expect(negRiskSiblings(db, X).map((s) => s.conditionId)).toEqual([Y, Z]);
    expect(negRiskSiblings(db, PLAIN)).toEqual([]);
    expect(negRiskSiblings(db, "0x" + "9".repeat(64))).toEqual([]);
    db.close();
  });
});

describe("detectHedgeLeg", () => {
  it("同一市场之前押了另一边", () => {
    const db = openDb(":memory:");
    seedMarkets(db);
    buy(db, W, PLAIN, 0, T - 3600, 30_000);
    const leg = detectHedgeLeg(db, {
      wallet: W,
      conditionId: PLAIN,
      outcomeIndex: 1,
      ts: T,
    });
    expect(leg).toMatchObject({
      kind: "same_market",
      source: "alert",
      conditionId: PLAIN,
      outcome: "Yes",
      at: T - 3600,
    });
    expect(leg?.usd).toBeCloseTo(30_000, 6);
    // 同一边不是对冲。
    expect(
      detectHedgeLeg(db, {
        wallet: W,
        conditionId: PLAIN,
        outcomeIndex: 0,
        ts: T,
      }),
    ).toBeNull();
    db.close();
  });

  it("互斥事件里另一个选项的 Yes 算;No 不算;不是负风险盘的事件不判", () => {
    const db = openDb(":memory:");
    seedMarkets(db);
    buy(db, W, Y, 0, T - 86_400, 50_000);
    buy(db, W, Z, 1, T - 7200, 90_000); // Z 的 No:和 X 的 Yes 同方向
    const leg = detectHedgeLeg(db, {
      wallet: W,
      conditionId: X,
      outcomeIndex: 0,
      ts: T,
    });
    expect(leg).toMatchObject({
      kind: "neg_risk",
      conditionId: Y,
      outcome: "Yes",
    });
    // 押 X 的 No:Y 的 Yes 不是它的反向腿。
    expect(
      detectHedgeLeg(db, { wallet: W, conditionId: X, outcomeIndex: 1, ts: T }),
    ).toBeNull();
    db.close();
  });

  it("只看这之前 7 天、这个钱包自己的买入,至少 $1,000,取最大的", () => {
    const db = openDb(":memory:");
    seedMarkets(db);
    buy(db, W, Y, 0, T - HEDGE_LOOKBACK_SEC - 60, 99_000); // 太早
    buy(db, W, Y, 0, T + 60, 99_000); // 在这笔之后
    buy(db, OTHER, Y, 0, T - 600, 99_000); // 别的钱包
    buy(db, W, Y, 0, T - 600, 500); // 太小
    buy(db, W, Y, 0, T - 900, 99_000, { side: "SELL" }); // 卖出
    buy(db, W, Z, 0, T - 900, 99_000, { outcomeIndex: undefined }); // 老格式分不出哪一边
    expect(
      detectHedgeLeg(db, { wallet: W, conditionId: X, outcomeIndex: 0, ts: T }),
    ).toBeNull();
    buy(db, W, Y, 0, T - 1200, 8_000);
    buy(db, W, Z, 0, T - 1800, 12_000);
    expect(
      detectHedgeLeg(db, { wallet: W, conditionId: X, outcomeIndex: 0, ts: T })
        ?.conditionId,
    ).toBe(Z);
    db.close();
  });

  it("读已有提醒时不拿它自己当反向腿", () => {
    const db = openDb(":memory:");
    seedMarkets(db);
    const id = buy(db, W, PLAIN, 1, T - 60);
    expect(
      detectHedgeLeg(db, {
        wallet: W,
        conditionId: PLAIN,
        outcomeIndex: 0,
        ts: T,
        alertId: id + 1,
      }),
    ).toMatchObject({
      kind: "same_market",
    });
    expect(
      detectHedgeLeg(db, {
        wallet: W,
        conditionId: PLAIN,
        outcomeIndex: 1,
        ts: T - 60,
        alertId: id,
      }),
    ).toBeNull();
    db.close();
  });

  it("聪明钱池的持仓:还拿着、第一次进场在这笔之前的才算", () => {
    const db = openDb(":memory:");
    seedMarkets(db);
    holding(db, W, Y, 0, 70_000, T - 30 * 86_400);
    holding(db, W, Z, 0, 200_000, T + 3600); // 这笔之后才进场
    holding(db, W, PLAIN, 0, 300_000, null); // 不知道什么时候进的
    const leg = detectHedgeLeg(db, {
      wallet: W,
      conditionId: X,
      outcomeIndex: 0,
      ts: T,
    });
    expect(leg).toMatchObject({
      kind: "neg_risk",
      source: "holding",
      conditionId: Y,
      usd: 70_000,
      title: "held 22",
    });
    expect(
      detectHedgeLeg(db, {
        wallet: W,
        conditionId: PLAIN,
        outcomeIndex: 1,
        ts: T,
      }),
    ).toBeNull();
    db.close();
  });
});

describe("hedgeNoteLine / 开关", () => {
  it("推送里的那一行", () => {
    expect(
      hedgeNoteLine(
        {
          kind: "same_market",
          source: "alert",
          conditionId: X,
          title: "t",
          outcome: "Yes",
          usd: 30_000,
          at: T - 7200,
        },
        T,
      ),
    ).toBe(
      "⚖️ 可能是对冲腿：这个钱包 2 小时前买过同一市场的另一边「Yes」 $30K",
    );
    expect(
      hedgeNoteLine(
        {
          kind: "neg_risk",
          source: "holding",
          conditionId: Y,
          title: "Y <wins>",
          outcome: "Yes",
          usd: 70_000,
          at: null,
        },
        T,
      ),
    ).toBe(
      "⚖️ 可能是对冲腿：这个钱包还持有同一互斥事件的「Y &lt;wins&gt;」Yes（成本 $70K）",
    );
  });

  it("默认关", () => {
    const db = openDb(":memory:");
    expect(getHedgeTagPush(db)).toBe(false);
    setHedgeTagPush(db, true);
    expect(getHedgeTagPush(db)).toBe(true);
    setHedgeTagPush(db, false);
    expect(getHedgeTagPush(db)).toBe(false);
    db.close();
  });
});

describe("大额推送里的那一行(hedgeNoteFor + formatLargeTradeAlert)", () => {
  const trade = (side: "BUY" | "SELL"): Trade => ({
    proxyWallet: W,
    side,
    asset: "1",
    conditionId: X,
    size: 40_000,
    price: 0.5,
    timestamp: T,
    title: "Candidate X wins",
    slug: "x",
    eventSlug: "election",
    outcome: "Yes",
    outcomeIndex: 0,
    transactionHash: "0xfeed",
  });

  it("开关关着不查;打开以后买入带一行,卖出不带", () => {
    const db = openDb(":memory:");
    seedMarkets(db);
    buy(db, W, Y, 0, T - 7200, 50_000);
    expect(hedgeNoteFor(db, trade("BUY"))).toBeUndefined();
    setHedgeTagPush(db, true);
    const note = hedgeNoteFor(db, trade("BUY"));
    expect(note).toBe(
      "⚖️ 可能是对冲腿：这个钱包 2 小时前买过同一互斥事件的「title of 22」Yes $50K",
    );
    expect(hedgeNoteFor(db, trade("SELL"))).toBeUndefined();
    const text = formatLargeTradeAlert(trade("BUY"), null, null, {
      hedgeNote: note,
    });
    expect(text).toContain(note!);
    expect(formatLargeTradeAlert(trade("BUY"), null, null, {})).not.toContain(
      "对冲腿",
    );
    db.close();
  });
});

describe("sampleHedgeTags(/manage 抽查)", () => {
  it("最近 7 天最新几笔买入里多少会被标,分类计数,样例从新到旧", () => {
    const db = openDb(":memory:");
    seedMarkets(db);
    // 很久以前的一笔:不在 7 天窗口里,不抽。
    buy(db, W, X, 0, T - 10 * 86_400);
    // 同一市场先 Yes 后 No → 标 same_market。
    buy(db, W, X, 0, T - 3_600);
    const sameMarket = buy(db, W, X, 1, T - 1_800, 30_000);
    // 互斥事件 X 的 Yes 之后再买 Y 的 Yes → 标 neg_risk。
    const negRisk = buy(db, W, Y, 0, T - 600, 40_000);
    // 别的钱包一笔普通买入:不标。
    buy(db, OTHER, PLAIN, 0, T - 300);
    // 卖出不抽。
    buy(db, OTHER, PLAIN, 0, T - 200, 5_000, { side: "SELL" });
    const s = sampleHedgeTags(db, T, 300);
    expect(s.since).toBe(T - HEDGE_LOOKBACK_SEC);
    expect(s.checked).toBe(4);
    expect(s.tagged).toBe(2);
    expect(s.byKind).toEqual({ same_market: 1, neg_risk: 1 });
    expect(s.bySource).toEqual({ alert: 2, holding: 0 });
    expect(s.examples.map((x) => x.alertId)).toEqual([negRisk, sameMarket]);
    expect(s.examples[0]).toMatchObject({
      wallet: W,
      usd: 40_000,
      leg: { kind: "neg_risk", conditionId: X },
    });
    // limit 只看最新的那几笔(卖出不占名额)。
    expect(sampleHedgeTags(db, T, 1)).toMatchObject({ checked: 1, tagged: 0 });
    expect(sampleHedgeTags(db, T, 2)).toMatchObject({ checked: 2, tagged: 1 });
    db.close();
  });
});
