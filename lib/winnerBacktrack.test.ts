import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { ALERT_MARKET_EXPR, openDb, type DB } from "./db";
import type { MarketMeta } from "./gamma";
import {
  alertHit,
  holdingsArchiveFrom,
  judgeBacktrack,
  loadBacktracks,
  winningIndex,
  type BacktrackWin,
  type SideHit,
} from "./winnerBacktrack";

const DAY = 86_400;
const RESOLVED = 1_800_000_000;
const W = "0xaa00000000000000000000000000000000000001";
const OTHER = "0xaa00000000000000000000000000000000000002";
const cid = (n: number) => `0x${String(n).padStart(64, "0")}`;

const meta = (over: Partial<MarketMeta> = {}): MarketMeta =>
  ({
    conditionId: cid(1),
    closed: true,
    umaDisputed: false,
    outcomePrices: [0, 1],
    ...over,
  }) as MarketMeta;

describe("winningIndex", () => {
  it("已结算、只有一边 ≈1 才算;没结算、争议中、五五开、缺 meta 都是 null", () => {
    expect(winningIndex(meta())).toBe(1);
    expect(winningIndex(meta({ outcomePrices: [1, 0] }))).toBe(0);
    expect(winningIndex(meta({ outcomePrices: [0.996, 0.004] }))).toBe(0);
    expect(winningIndex(meta({ closed: false }))).toBeNull();
    expect(winningIndex(meta({ umaDisputed: true }))).toBeNull();
    expect(winningIndex(meta({ outcomePrices: [0.5, 0.5] }))).toBeNull();
    expect(winningIndex(meta({ outcomePrices: [] }))).toBeNull();
    expect(winningIndex(null)).toBeNull();
    // 缓存里是 JSON 读回来的:字符串数字照认。
    expect(
      winningIndex(meta({ outcomePrices: ["0", "1"] as unknown as number[] })),
    ).toBe(1);
  });
});

describe("alertHit", () => {
  const row = (type: string, payload: unknown, at = 100) => ({
    type,
    payload: typeof payload === "string" ? payload : JSON.stringify(payload),
    created_at: at,
  });
  const trade = (over: Record<string, unknown> = {}) => ({
    proxyWallet: W,
    side: "BUY",
    conditionId: cid(1),
    outcomeIndex: 1,
    price: 0.41,
    ...over,
  });

  it("成交告警只认这个钱包的买入;地址大小写不敏感", () => {
    expect(alertHit(row("large", trade()), W)).toEqual({
      source: "alert",
      outcomeIndex: 1,
      at: 100,
      price: 0.41,
    });
    expect(
      alertHit(row("smart", trade({ proxyWallet: W.toUpperCase() })), W),
    ).toMatchObject({ source: "alert" });
    expect(alertHit(row("large", trade({ side: "SELL" })), W)).toBeNull();
    expect(alertHit(row("large", trade({ proxyWallet: OTHER })), W)).toBeNull();
  });

  it("组告警认成员,价格取这个成员自己的均价;共识归共识,同批出生归告警", () => {
    const group = {
      conditionId: cid(1),
      outcomeIndex: 0,
      avgBuyPrice: 0.5,
      wallets: [
        { wallet: OTHER, avgBuyPrice: 0.6 },
        { wallet: W, avgBuyPrice: 0.33 },
      ],
    };
    expect(alertHit(row("consensus", group), W)).toEqual({
      source: "consensus",
      outcomeIndex: 0,
      at: 100,
      price: 0.33,
    });
    expect(alertHit(row("cohort", group), W)).toMatchObject({
      source: "alert",
      price: 0.33,
    });
    // 成员没有自己的均价:退回组的均价。
    expect(
      alertHit(row("consensus", { ...group, wallets: [{ wallet: W }] }), W)
        ?.price,
    ).toBe(0.5);
    expect(
      alertHit(row("consensus", { ...group, wallets: [{ wallet: OTHER }] }), W),
    ).toBeNull();
  });

  it("老格式没有 outcomeIndex、坏 JSON、不认识的类型:null", () => {
    expect(
      alertHit(row("large", trade({ outcomeIndex: undefined })), W),
    ).toBeNull();
    expect(alertHit(row("large", "not json"), W)).toBeNull();
    expect(alertHit(row("pulse", trade()), W)).toBeNull();
    expect(
      alertHit({ type: "large", payload: null, created_at: 1 }, W),
    ).toBeNull();
  });
});

describe("judgeBacktrack", () => {
  const win: BacktrackWin = {
    kind: "market",
    wallet: W,
    conditionId: cid(1),
    resolvedAt: RESOLVED,
  };
  const hit = (
    source: SideHit["source"],
    outcomeIndex: number,
    daysBefore: number,
    price: number | null = 0.4,
  ): SideHit => ({
    source,
    outcomeIndex,
    at: RESOLVED - daysBefore * DAY,
    price,
  });

  it("组合单和没有真市场 id 的行不判", () => {
    expect(judgeBacktrack({ ...win, kind: "combo" }, 1, [])).toBeNull();
    expect(judgeBacktrack({ ...win, conditionId: null }, 1, [])).toBeNull();
  });

  it("赢的那一边最早一次、提前多久、每种来源几次;输的那一边和结算后的不算", () => {
    const out = judgeBacktrack(win, 1, [
      hit("holdings", 1, 2, 0.7),
      hit("alert", 1, 3, 0.41),
      hit("consensus", 1, 1, 0.55),
      hit("alert", 0, 9), // 输的那一边
      hit("alert", 1, -1), // 结算之后
      hit("holdings", 1, 1, 0.8),
    ]);
    expect(out).toEqual({
      status: "flagged",
      outcomeIndex: 1,
      first: { source: "alert", at: RESOLVED - 3 * DAY, price: 0.41 },
      leadSec: 3 * DAY,
      counts: { alert: 1, consensus: 1, holdings: 2 },
    });
  });

  it("同一刻:告警排在共识前,共识排在持仓榜前", () => {
    const out = judgeBacktrack(win, 1, [
      hit("holdings", 1, 2),
      hit("consensus", 1, 2),
    ]);
    expect(out?.first?.source).toBe("consensus");
  });

  it("只有输的那一边有记录:missed,次数全 0", () => {
    expect(judgeBacktrack(win, 1, [hit("alert", 0, 3)])).toEqual({
      status: "missed",
      outcomeIndex: 1,
      first: null,
      leadSec: null,
      counts: { alert: 0, consensus: 0, holdings: 0 },
    });
  });

  it("还不知道哪边赢:有记录是 unconfirmed(两边都数),没有记录照样是 missed", () => {
    expect(
      judgeBacktrack(win, null, [hit("alert", 0, 3), hit("holdings", 1, 2)]),
    ).toEqual({
      status: "unconfirmed",
      outcomeIndex: null,
      first: null,
      leadSec: null,
      counts: { alert: 1, consensus: 0, holdings: 1 },
    });
    expect(judgeBacktrack(win, null, [hit("alert", 0, -1)])).toMatchObject({
      status: "missed",
      outcomeIndex: null,
    });
  });
});

describe("loadBacktracks(真库)", () => {
  let dir: string;
  let db: DB;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "winner-backtrack-"));
    db = openDb(join(dir, "t.sqlite"));
  });
  afterEach(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const putMeta = (c: string, m: Partial<MarketMeta>) =>
    db
      .prepare(
        "INSERT INTO market_meta (condition_id, meta_json, fetched_at) VALUES (?, ?, ?)",
      )
      .run(c, JSON.stringify(meta({ conditionId: c, ...m })), RESOLVED);
  const putAlert = (type: string, payload: unknown, at: number) =>
    db
      .prepare(
        "INSERT INTO alerts (type, dedup_key, payload, created_at) VALUES (?, ?, ?, ?)",
      )
      .run(
        type,
        `k${Math.random()}`,
        typeof payload === "string" ? payload : JSON.stringify(payload),
        at,
      );
  const trade = (c: string, wallet: string, idx: number, price: number) => ({
    proxyWallet: wallet,
    side: "BUY",
    conditionId: c,
    outcomeIndex: idx,
    price,
    size: 20_000,
  });
  const putDaily = (day: string, c: string, idx: number, ts: number) =>
    db
      .prepare(
        `INSERT INTO smart_positions_daily (day, condition_id, outcome_index, outcome, title, wallets, value_usd, cost_usd, size, cur_price, hedged, snapshot_ts)
         VALUES (?, ?, ?, 'Yes', 't', 2, 5000, 4000, 9000, 0.7, 0, ?)`,
      )
      .run(day, c, idx, ts);

  it("三种结果与组合单;只读赢的那一边、结算之前、这个钱包", () => {
    // M1:第 1 边赢。W 在第 1 边 3 天前有大额买入、1 天前进了共识;持仓存档里
    // 第 1 边 2 天前在榜上。下面这些都不该算:W 在第 0 边更早的买入、结算后的
    // 买入、别的钱包的买入、一条坏 JSON。
    const M1 = cid(1);
    putMeta(M1, { outcomePrices: [0, 1] });
    putAlert("large", trade(M1, W, 1, 0.41), RESOLVED - 3 * DAY);
    putAlert(
      "consensus",
      {
        conditionId: M1,
        outcomeIndex: 1,
        avgBuyPrice: 0.5,
        wallets: [{ wallet: W, avgBuyPrice: 0.52 }],
      },
      RESOLVED - DAY,
    );
    putAlert("large", trade(M1, W, 0, 0.6), RESOLVED - 5 * DAY);
    putAlert("large", trade(M1, W, 1, 0.99), RESOLVED + 60);
    putAlert("large", trade(M1, OTHER, 1, 0.3), RESOLVED - 9 * DAY);
    putAlert("large", "not json", RESOLVED - 2 * DAY);
    putDaily("2027-01-13", M1, 1, RESOLVED - 2 * DAY);
    putDaily("2027-01-11", M1, 0, RESOLVED - 4 * DAY);
    // M2:还没读到结算,W 有一条买入 → unconfirmed。告警里的市场 id 是大写的,
    // 照样按小写查得到。
    const M2 = `0x${"ab".repeat(32)}`;
    putAlert("smart", trade(`0x${"AB".repeat(32)}`, W, 0, 0.2), RESOLVED - DAY);
    // M3:已结算,什么都没有 → missed。
    const M3 = cid(3);
    putMeta(M3, { outcomePrices: [1, 0] });

    const wins: BacktrackWin[] = [
      { kind: "market", wallet: W, conditionId: M1, resolvedAt: RESOLVED },
      { kind: "market", wallet: W, conditionId: M2, resolvedAt: RESOLVED },
      { kind: "market", wallet: W, conditionId: M3, resolvedAt: RESOLVED },
      { kind: "combo", wallet: W, conditionId: null, resolvedAt: RESOLVED },
    ];
    const out = loadBacktracks(db, wins);
    expect(out[0]).toEqual({
      status: "flagged",
      outcomeIndex: 1,
      first: { source: "alert", at: RESOLVED - 3 * DAY, price: 0.41 },
      leadSec: 3 * DAY,
      counts: { alert: 1, consensus: 1, holdings: 1 },
    });
    expect(out[1]).toMatchObject({
      status: "unconfirmed",
      outcomeIndex: null,
      counts: { alert: 1, consensus: 0, holdings: 0 },
    });
    expect(out[2]).toMatchObject({ status: "missed", outcomeIndex: 0 });
    expect(out[3]).toBeNull();
  });

  it("按市场查告警走的是 idx_alerts_market,不是扫表", () => {
    const plan = db
      .prepare(
        `EXPLAIN QUERY PLAN SELECT type, payload, created_at FROM alerts
          WHERE ${ALERT_MARKET_EXPR} = ? AND created_at < ? AND payload LIKE ?`,
      )
      .all(cid(1), RESOLVED, `%${W}%`) as { detail: string }[];
    expect(plan.map((p) => p.detail).join(" ")).toContain("idx_alerts_market");
  });

  it("没有真市场的行全是 null,不碰库;持仓存档最早的一天", () => {
    expect(
      loadBacktracks(db, [
        { kind: "combo", wallet: W, conditionId: null, resolvedAt: RESOLVED },
      ]),
    ).toEqual([null]);
    expect(holdingsArchiveFrom(db)).toBeNull();
    putDaily("2026-11-05", cid(1), 0, RESOLVED);
    putDaily("2026-11-03", cid(2), 1, RESOLVED);
    expect(holdingsArchiveFrom(db)).toBe("2026-11-03");
  });
});
