import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDb, type DB } from "./db";
import {
  allSettled,
  buildRecap,
  freezeRecaps,
  getRecap,
  listRecaps,
  parseRecapSlug,
  recapCandidates,
  recapHeadline,
  RECAP_MIN_VOLUME_USD,
} from "./eventRecap";

// 事件复盘（Y28 / T18）。

const DAY = 86_400;
const NOW = Date.UTC(2026, 11, 17, 12) / 1000;
const CLOSE = NOW - 2 * DAY; // 最后一个市场两天前结算
let db: DB;
beforeEach(() => {
  db = openDb(":memory:");
});
afterEach(() => db.close());

let wipeId = 0;
function wipe(o: {
  cid: string;
  event?: string;
  closedAt?: number;
  vol?: number;
  loser?: number;
  winner?: string;
  loserName?: string;
  negRisk?: number;
  marketId?: number | null;
  title?: string;
}) {
  wipeId++;
  db.prepare(
    `INSERT INTO settle_wipeout (id, condition_id, closed_at, read_at, market_id, slug, title, event_slug,
       event_title, loser, loser_name, winner_name, neg_risk, vol, holders, capped, cost)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 40, 0, 250000)`,
  ).run(
    wipeId,
    o.cid,
    o.closedAt ?? CLOSE,
    (o.closedAt ?? CLOSE) + 600,
    o.marketId ?? null,
    `${o.cid}-slug`,
    o.title ?? `Market ${o.cid}`,
    o.event ?? "big-event",
    "Big Event",
    o.loser ?? 1,
    o.loserName ?? "No",
    o.winner ?? "Yes",
    o.negRisk ?? 0,
    o.vol ?? 3_000_000,
  );
  return wipeId;
}

function loser(
  id: number,
  closedAt: number,
  rank: number,
  wallet: string,
  cost: number,
) {
  db.prepare(
    `INSERT INTO settle_wipeout_loser (closed_at, wipeout_id, rank, wallet, shares, cost, both_sides)
     VALUES (?, ?, ?, ?, ?, ?, 0)`,
  ).run(closedAt, id, rank, wallet, cost * 2, cost);
}

function market(
  cid: string,
  event: string,
  updatedAt: number,
  endTs: number | null,
  id?: number,
) {
  db.prepare(
    `INSERT INTO series_market (id, condition_id, event_slug, title, end_ts, first_seen, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id ?? null,
    cid,
    event,
    `Market ${cid}`,
    endTs,
    NOW - 30 * DAY,
    updatedAt,
  );
}

function alert(
  id: number,
  type: string,
  at: number,
  p: Record<string, unknown>,
  won?: number,
) {
  db.prepare(
    "INSERT INTO alerts (id, type, dedup_key, payload, created_at) VALUES (?, ?, ?, ?, ?)",
  ).run(id, type, `k${id}`, JSON.stringify(p), at);
  if (won != null)
    db.prepare(
      "INSERT INTO alert_outcomes (alert_id, resolved, won) VALUES (?, 1, ?)",
    ).run(id, won);
}

/** 两个市场、合计 $600 万的事件，带全部五块的数。 */
function seedBigEvent() {
  const a = wipe({
    cid: "0xaa",
    vol: 4_000_000,
    marketId: 7,
    closedAt: CLOSE - DAY,
  });
  const b = wipe({
    cid: "0xbb",
    vol: 2_000_000,
    loser: 0,
    winner: "No",
    loserName: "Yes",
  });
  market("0xaa", "big-event", CLOSE - DAY, CLOSE - DAY, 7);
  market("0xbb", "big-event", CLOSE, CLOSE);
  loser(a, CLOSE - DAY, 1, "0xL1", 90_000);
  loser(a, CLOSE - DAY, 2, "0xL2", 30_000);
  loser(b, CLOSE, 1, "0xL2", 50_000);
  db.prepare(
    `INSERT INTO big_win_sightings (win_key, wallet, kind, condition_id, event_slug, title, name, pnl_usd,
       cost_usd, payout_usd, resolved_at, first_seen_at, board, rank)
     VALUES (?, ?, 'market', ?, ?, 't', ?, ?, ?, ?, ?, ?, 'week', 1)`,
  ).run(
    "w1",
    "0xW1",
    "0xaa",
    "big-event",
    "whale-one",
    120_000,
    80_000,
    200_000,
    CLOSE,
    CLOSE,
  );
  db.prepare(
    `INSERT INTO big_win_sightings (win_key, wallet, kind, condition_id, event_slug, title, name, pnl_usd,
       cost_usd, payout_usd, resolved_at, first_seen_at, board, rank)
     VALUES (?, ?, 'market', ?, NULL, 't', NULL, ?, ?, ?, ?, ?, 'week', 2)`,
  ).run("w2", "0xW2", "0xbb", 40_000, 10_000, 50_000, CLOSE, CLOSE);
  // 聪明钱持仓存档：0xaa 赢的一侧（0）成本 $30k、输的一侧 $10k
  const day = new Date((CLOSE - DAY - 3600) * 1000).toISOString().slice(0, 10);
  const ins = db.prepare(
    `INSERT INTO smart_positions_daily (day, condition_id, outcome_index, wallets, value_usd, cost_usd, size, snapshot_ts)
     VALUES (?, ?, ?, ?, 0, ?, 0, ?)`,
  );
  ins.run(day, "0xaa", 0, 3, 30_000, CLOSE - DAY - 3600);
  ins.run(day, "0xaa", 1, 1, 10_000, CLOSE - DAY - 3600);
  // 提醒：一条提前 3 天买赢的一侧（早），一条提前 1 小时（不早），一条买输的一侧
  alert(
    1,
    "large",
    CLOSE - DAY - 3 * DAY,
    {
      conditionId: "0xAA",
      proxyWallet: "0xE1",
      side: "BUY",
      outcome: "Yes",
      outcomeIndex: 0,
      price: 0.4,
      size: 50_000,
      title: "Market 0xaa",
    },
    1,
  );
  alert(2, "smart", CLOSE - DAY - 3600, {
    conditionId: "0xaa",
    proxyWallet: "0xE2",
    side: "BUY",
    outcome: "Yes",
    outcomeIndex: 0,
    price: 0.9,
    size: 20_000,
  });
  alert(
    3,
    "large",
    CLOSE - 5 * DAY,
    {
      conditionId: "0xbb",
      proxyWallet: "0xE3",
      side: "BUY",
      outcome: "Yes",
      outcomeIndex: 0,
      price: 0.6,
      size: 30_000,
    },
    0,
  );
  db.prepare(
    "INSERT INTO wallet_age (wallet, first_ts, fetched_at) VALUES (?, ?, ?)",
  ).run("0xe1", CLOSE - 30 * DAY, NOW);
  // 日线：赢的一侧（0）从 30¢ 涨到 99¢
  const d = db.prepare(
    "INSERT INTO series_market_1d (market_id, ts, c, n) VALUES (7, ?, ?, 288)",
  );
  [3000, 2500, 4000, 6000, 9900].forEach((c, i) =>
    d.run(CLOSE - DAY - (5 - i) * DAY, c),
  );
}

describe("候选和都结算了", () => {
  it("够门槛、结算满 24 小时的事件才是候选", () => {
    seedBigEvent();
    wipe({ cid: "0xs1", event: "small-event", vol: 1_000_000 });
    wipe({
      cid: "0xr1",
      event: "recent-event",
      vol: 9_000_000,
      closedAt: NOW - 3600,
    });
    expect(recapCandidates(db, NOW).map((c) => c.eventSlug)).toEqual([
      "big-event",
    ]);
    expect(recapCandidates(db, NOW)[0].volumeUsd).toBe(6_000_000);
    expect(RECAP_MIN_VOLUME_USD).toBe(5_000_000);
  });

  it("快照里还开着的市场挡住定稿", () => {
    seedBigEvent();
    expect(allSettled(db, "big-event", NOW)).toBe(true);
    market("0xcc", "big-event", NOW - 600, NOW + 5 * DAY);
    expect(allSettled(db, "big-event", NOW)).toBe(false);
    expect(freezeRecaps(db, NOW)).toEqual({ frozen: [], waiting: 1 });
  });

  it("48 小时没出现、截止已过的市场当它结束了；有结算时刻的也算", () => {
    seedBigEvent();
    market("0xdd", "big-event", NOW - 3 * DAY, NOW - 4 * DAY);
    market("0xee", "big-event", NOW - 600, NOW + DAY);
    expect(allSettled(db, "big-event", NOW)).toBe(false);
    db.prepare(
      "INSERT INTO settlement_watch (condition_id, phase, phase_since, checked_at, resolved_at) VALUES ('0xee', 'resolved', 0, 0, ?)",
    ).run(NOW - DAY);
    expect(allSettled(db, "big-event", NOW)).toBe(true);
  });
});

describe("复盘内容", () => {
  it("五块都从本地读数算出来", () => {
    seedBigEvent();
    const b = buildRecap(db, "big-event")!;
    expect(b.title).toBe("Big Event");
    expect(b.marketCount).toBe(2);
    expect(b.settledAt).toBe(CLOSE);
    expect(b.firstClosedAt).toBe(CLOSE - DAY);
    expect(b.markets[0]).toMatchObject({
      conditionId: "0xaa",
      winner: "Yes",
      winnerIndex: 0,
    });
    expect(b.markets[1]).toMatchObject({
      conditionId: "0xbb",
      winner: "No",
      winnerIndex: 1,
    });
    // 亏：同一钱包两个市场合起来
    expect(b.losers.map((l) => [l.wallet, l.costUsd, l.markets])).toEqual([
      ["0xl1", 90_000, 1],
      ["0xl2", 80_000, 2],
    ]);
    // 赚：按事件或按市场 id 找到的大赢家
    expect(b.winners.map((w) => [w.wallet, w.name, w.pnlUsd])).toEqual([
      ["0xw1", "whale-one", 120_000],
      ["0xw2", null, 40_000],
    ]);
    expect(b.smart).toMatchObject({
      winCostUsd: 30_000,
      totalCostUsd: 40_000,
      share: 0.75,
      markets: 1,
    });
    // 早：只有提前 3 天、买赢的一侧那条；钱包年龄 30 − 4 = 26 天
    expect(b.early.map((e) => [e.id, e.walletAgeDays, e.hoursBefore])).toEqual([
      [1, 26, 72],
    ]);
    expect(b.alertsTotal).toBe(3);
    expect(b.alerts.map((a) => [a.id, a.won, a.usd])).toEqual([
      [3, 0, 18_000],
      [1, 1, 20_000],
      [2, null, 18_000],
    ]);
    // 价：赢的一侧（0）日线、关键时点
    expect(b.price?.points.map((p) => p.price)).toEqual([
      0.3, 0.25, 0.4, 0.6, 0.99,
    ]);
    expect(b.price?.moments.map((m) => m.kind)).toEqual([
      "low",
      "first_alert",
      "cross_50",
      "last",
    ]);
    expect(recapHeadline(b)).toEqual({
      winnerUsd: 120_000,
      loserUsd: 90_000,
      smartPct: 75,
    });
  });

  it("输的一侧是 0 时，价格翻成赢的一侧", () => {
    wipe({
      cid: "0xff",
      event: "flip",
      vol: 6_000_000,
      loser: 0,
      winner: "No",
      marketId: 9,
    });
    db.prepare(
      "INSERT INTO series_market_1d (market_id, ts, c, n) VALUES (9, ?, 8000, 288)",
    ).run(CLOSE - DAY);
    expect(buildRecap(db, "flip")?.price?.points).toEqual([
      { ts: CLOSE - DAY, price: 0.2 },
    ]);
  });

  it("负风险事件取结算为「是」的市场画价格", () => {
    wipe({
      cid: "0x01",
      event: "nr",
      vol: 5_000_000,
      negRisk: 1,
      loser: 0,
      winner: "No",
      marketId: 1,
    });
    wipe({ cid: "0x02", event: "nr", vol: 1_000_000, negRisk: 1, marketId: 2 });
    db.prepare(
      "INSERT INTO series_market_1d (market_id, ts, c, n) VALUES (2, ?, 7000, 1)",
    ).run(CLOSE - DAY);
    expect(buildRecap(db, "nr")?.price?.conditionId).toBe("0x02");
  });

  it("只列对外推送的策略信号，带当天存证摘要", () => {
    seedBigEvent();
    db.prepare(
      "INSERT INTO follow_strategies (id, name, enabled, params_json, push_enabled) VALUES (101, 'pub', 1, '{}', 1), (102, 'shadow', 1, '{\"shadow\":true}', 1), (103, 'off', 1, '{}', 0)",
    ).run();
    const ins = db.prepare(
      `INSERT INTO strategy_signals (strategy_id, condition_id, outcome, formation_ts, entry_price, emitted_at, won)
       VALUES (?, '0xaa', 'Yes', 0, 0.42, ?, 1)`,
    );
    ins.run(101, CLOSE - 4 * DAY);
    ins.run(102, CLOSE - 4 * DAY);
    ins.run(103, CLOSE - 4 * DAY);
    const day = new Date((CLOSE - 4 * DAY) * 1000).toISOString().slice(0, 10);
    db.prepare(
      "INSERT INTO signal_digests (day, digest, prev, count, created_at) VALUES (?, ?, 'genesis', 1, 0)",
    ).run(day, "abcdef0123456789abcdef");
    const s = buildRecap(db, "big-event")!.signals;
    expect(s).toEqual([
      expect.objectContaining({
        strategy: "pub",
        day,
        digest: "abcdef0123456789",
        won: 1,
        entryPrice: 0.42,
      }),
    ]);
  });
});

describe("定稿", () => {
  it("定稿一次，之后读数变了也不改写", () => {
    seedBigEvent();
    expect(freezeRecaps(db, NOW).frozen).toEqual(["big-event"]);
    const first = getRecap(db, "big-event")!;
    loser(1, CLOSE - DAY, 3, "0xL9", 999_999);
    expect(freezeRecaps(db, NOW + 600).frozen).toEqual([]);
    expect(getRecap(db, "big-event")).toEqual(first);
    expect(first.frozenAt).toBe(NOW);
    expect(listRecaps(db)).toEqual([
      expect.objectContaining({
        eventSlug: "big-event",
        volumeUsd: 6_000_000,
        smartShare: 0.75,
        topWinner: expect.objectContaining({ wallet: "0xw1" }),
      }),
    ]);
  });

  it("一轮最多定稿几个", () => {
    for (let i = 0; i < 4; i++)
      wipe({ cid: `0xm${i}`, event: `e${i}`, vol: 6_000_000 });
    expect(freezeRecaps(db, NOW, { max: 3 }).frozen).toEqual([
      "e0",
      "e1",
      "e2",
    ]);
    expect(freezeRecaps(db, NOW, { max: 3 }).frozen).toEqual(["e3"]);
  });

  it("30 天前结算的事件不回填", () => {
    wipe({
      cid: "0xold",
      event: "old",
      vol: 9_000_000,
      closedAt: NOW - 40 * DAY,
    });
    expect(recapCandidates(db, NOW)).toEqual([]);
  });
});

describe("parseRecapSlug", () => {
  it("只认事件短名", () => {
    expect(parseRecapSlug("Fed-Decision-December")).toBe(
      "fed-decision-december",
    );
    expect(parseRecapSlug("a/b")).toBeNull();
    expect(parseRecapSlug("")).toBeNull();
  });
});
