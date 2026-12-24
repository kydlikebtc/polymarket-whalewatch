import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDb, type DB } from "./db";
import { FLOW_BUCKET } from "./flowBuckets";
import { storeLadderRows } from "./ladderSweep";
import { readOpportunities, towardSides } from "./opportunities";
import { setSettleRiskPublic } from "./settleRisk";

// 机会榜(T13):四个预设在种子库上各有行,各自的门槛各钉一条。

const H = 3600;
const NOW = 1_900_000_000 - (1_900_000_000 % H) + 1200;
const END = NOW - 1200; // 最近一个读全了的整点小时的结束
const cid = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;

let db: DB;
// loadHoldingsAggregate 按「库名 + 最新快照时刻 + 行数」记一份,:memory: 库同名:每个测试用自己的快照时刻。
let snapAt = NOW - 600;
beforeEach(() => {
  db = openDb(":memory:");
  snapAt -= 7;
});
afterEach(() => db.close());

function market(n: number, over: Record<string, unknown> = {}) {
  const row = {
    condition_id: cid(n),
    market_id: n,
    rank: n,
    seen_at: NOW - 60,
    title: `Market ${n}?`,
    slug: `m-${n}`,
    category: "Politics",
    outcome0: "Yes",
    outcome1: "No",
    price: 0.5,
    price1: 0.5,
    ...over,
  };
  const cols = Object.keys(row);
  db.prepare(
    `INSERT INTO market_latest (${cols.join(",")}) VALUES (${cols.map(() => "?").join(",")})`,
  ).run(...Object.values(row));
  db.prepare(
    "INSERT INTO series_market (id, condition_id, title, first_seen, updated_at) VALUES (?, ?, ?, 0, 0)",
  ).run(n, cid(n), `Market ${n}?`);
}

function wholeHours() {
  for (let ts = END - 24 * H; ts < END; ts += H) {
    db.prepare(
      `INSERT INTO series_flow_hour (ts, through, fills, usd, updated_at, fills_10k, usd_10k,
         fills_50k, usd_50k, fills_100k, usd_100k, fills_1m, usd_1m)
       VALUES (?, ?, 0, 0, ?, 0, 0, 0, 0, 0, 0, 0, 0)`,
    ).run(ts, ts + H, ts + H);
  }
}

function smartFlow(n: number, amounts: [number, number, number, number]) {
  db.prepare(
    `INSERT INTO series_flow_1h (ts, market_id, bucket, buy0, sell0, buy1, sell1, n)
     VALUES (?, ?, ?, ?, ?, ?, ?, 3)`,
  ).run(END - 2 * H, n, FLOW_BUCKET.smart, ...amounts);
}

function position(
  wallet: string,
  n: number,
  side: 0 | 1,
  size: number,
  cost: number,
  value: number,
  at = snapAt,
) {
  db.prepare(
    `INSERT INTO smart_positions (wallet, condition_id, outcome_index, outcome, title, slug,
       size, cost_usd, cur_price, value_usd, fetched_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0.5, ?, ?)`,
  ).run(
    wallet,
    cid(n),
    side,
    side === 0 ? "Yes" : "No",
    `Market ${n}?`,
    `m-${n}`,
    size,
    cost,
    value,
    at,
  );
}

describe("流向两边", () => {
  it("买第一个 + 卖第二个算第一个", () => {
    expect(towardSides([10, 1, 2, 20, 4])).toEqual([30, 3]);
  });
});

describe("预设 1:聪明钱在买,价格还没走远", () => {
  it("现价低于均价 10¢ 以上的、现价不在 5¢ 到 95¢ 之间的不列", () => {
    wholeHours();
    market(1, { price: 0.42 }); // 均价 0.50 → 低 8¢,列
    market(2, { price: 0.35 }); // 低 15¢,不列
    market(3, { price: 0.04 }); // 均价 0.05 → 低 1¢,但现价不到 5¢,不列
    market(4, { price: 0.03 }); // 押第二个结果:现价 97¢,不列
    smartFlow(1, [40_000, 0, 0, 0]);
    smartFlow(2, [90_000, 0, 0, 0]);
    smartFlow(3, [50_000, 0, 0, 0]);
    smartFlow(4, [0, 0, 60_000, 0]);
    position("0xa", 1, 0, 10_000, 5_000, 4_200);
    position("0xb", 2, 0, 10_000, 5_000, 3_500);
    position("0xc", 3, 0, 10_000, 500, 400);
    position("0xd", 4, 1, 10_000, 9_600, 9_700);
    const b = readOpportunities(db, NOW);
    expect(b.smartBuying.map((r) => [r.conditionId, r.gapCents])).toEqual([
      [cid(1), -8],
    ]);
  });

  it("净买入为正、现价离均价不超过 3¢ 的才列;按净买入排", () => {
    wholeHours();
    market(1, { price: 0.52 }); // 均价 0.50 → 高 2¢,列
    market(2, { price: 0.6 }); // 均价 0.50 → 高 10¢,不列
    market(3, { price: 0.3 }); // 押第二个结果:现价 0.70,均价 0.69 → 列
    market(4, { price: 0.5 }); // 池内没人持有这一边 → 不列
    smartFlow(1, [40_000, 0, 5_000, 0]);
    smartFlow(2, [90_000, 0, 0, 0]);
    smartFlow(3, [0, 30_000, 60_000, 0]);
    smartFlow(4, [50_000, 0, 0, 0]);
    position("0xa", 1, 0, 10_000, 5_000, 5_200);
    position("0xb", 2, 0, 10_000, 5_000, 6_000);
    position("0xc", 3, 1, 10_000, 6_900, 7_000);
    position("0xd", 4, 1, 10_000, 5_000, 5_000);
    const b = readOpportunities(db, NOW);
    expect(b.flowEnd).toBe(END);
    expect(
      b.smartBuying.map((r) => [r.conditionId, r.side, r.netUsd, r.gapCents]),
    ).toEqual([
      [cid(3), 1, 90_000, 1],
      [cid(1), 0, 35_000, 2],
    ]);
    expect(b.smartBuying[1]).toMatchObject({
      avgPrice: 0.5,
      sidePrice: 0.52,
      wallets: 1,
    });
  });

  it("持仓快照旧过 3 小时 → 空", () => {
    wholeHours();
    market(1, { price: 0.5 });
    smartFlow(1, [40_000, 0, 0, 0]);
    position("0xa", 1, 0, 10_000, 5_000, 5_000, NOW - 4 * H);
    const b = readOpportunities(db, NOW);
    expect(b.smartAt).toBeNull();
    expect(b.smartBuying).toEqual([]);
  });
});

describe("预设 2:聪明钱和池外持有人方向相反", () => {
  function outside(n: number, o0: number, o1: number, at = NOW - H) {
    db.prepare(
      `INSERT INTO settle_risk (condition_id, version, tier, score, f_clarify, f_dispute, f_category,
         f_time, f_exit, reasons, exit_at, computed_at, out_usd0, out_usd1)
       VALUES (?, 1, 'low', 0, 0, 0, 0, 0, 0, '[]', ?, ?, ?, ?)`,
    ).run(cid(n), at, at, o0, o1);
  }

  it("两边净额都 ≥ $1,000、方向相反才列;读数太旧的不算", () => {
    for (const n of [1, 2, 3, 4]) market(n);
    market(5, { price: 0.97 }); // 现价走到头了 → 不列
    position("0xa", 5, 0, 10_000, 5_000, 9_700);
    outside(5, 1_000, 9_000);
    position("0xa", 1, 0, 10_000, 5_000, 5_000); // 聪明钱押 Yes
    position("0xa", 2, 0, 10_000, 5_000, 5_000);
    position("0xa", 3, 0, 10_000, 5_000, 5_000);
    position("0xa", 4, 1, 10_000, 5_000, 5_000); // 押 No
    outside(1, 1_000, 9_000); // 池外押 No → 列
    outside(2, 9_000, 1_000); // 同向 → 不列
    outside(3, 1_000, 1_500); // 池外净额不到 $1,000 → 不列
    outside(4, 50_000, 0, NOW - 9 * H); // 太旧 → 不算
    const b = readOpportunities(db, NOW);
    expect(b.outside.markets).toBe(4);
    expect(b.smartVsOutside).toHaveLength(1);
    expect(b.smartVsOutside[0]).toMatchObject({
      conditionId: cid(1),
      smartSide: 0,
      smartNetUsd: 5_000,
      outsideNetUsd: 8_000,
      outsideUsd: [1_000, 9_000],
    });
  });
});

describe("预设 3:临近结算的高年化", () => {
  function tail(n: number, ask: number, endIn: number) {
    market(n, {
      price: ask - 0.005,
      price1: 1 - ask + 0.005,
      bid: ask - 0.01,
      ask,
      end_ts: NOW + endIn,
      accepting: 1,
      fees_enabled: 0,
    });
  }

  it("按年化排;公开开关开着时去掉高风险并带档位,关着时不过滤", () => {
    tail(1, 0.95, 10 * 86_400);
    tail(2, 0.97, 2 * 86_400);
    db.prepare(
      `INSERT INTO settle_risk (condition_id, version, tier, score, f_clarify, f_dispute, f_category,
         f_time, f_exit, reasons, computed_at) VALUES (?, 1, 'high', 4, 2, 0, 0, 2, 0, '[]', ?)`,
    ).run(cid(2), NOW);
    let b = readOpportunities(db, NOW);
    expect(b.riskPublic).toBe(false);
    expect(b.tailYield.map((r) => r.conditionId)).toEqual([cid(2), cid(1)]);
    expect("risk" in b.tailYield[0]).toBe(false);
    setSettleRiskPublic(db, true);
    b = readOpportunities(db, NOW);
    expect(b.tailYield.map((r) => r.conditionId)).toEqual([cid(1)]);
    expect(b.riskDropped).toBe(1);
    expect(b.tailYield[0].risk).toBeNull();
  });
});

describe("预设 4:可跟的提醒最多", () => {
  function verdict(n: number, v: string, at: number, i: number) {
    db.prepare(
      `INSERT INTO follow_verdicts (subject, version, kind, condition_id, asset, verdict, reasons,
         vwap, created_at) VALUES (?, 1, 'large', ?, 'tok', ?, '[]', 0.5, ?)`,
    ).run(`a${n}-${i}`, cid(n), v, at);
  }

  it("24 小时内「可跟」的条数,按条数排;没有可跟的不列", () => {
    market(1);
    verdict(1, "follow", NOW - 100, 1);
    verdict(1, "pricey", NOW - 200, 2);
    market(2);
    verdict(2, "follow", NOW - 300, 1);
    verdict(2, "follow", NOW - 400, 2);
    market(5, { price: 0.0005 }); // 已经走到头 → 不列
    verdict(5, "follow", NOW - 100, 1);
    market(6, { seen_at: NOW - 4 * H }); // 最近几轮快照都没见到它 → 不列
    verdict(6, "follow", NOW - 100, 1);
    verdict(7, "follow", NOW - 100, 1); // 不在快照里:没有现价,不列
    verdict(3, "avoid", NOW - 100, 1);
    verdict(4, "follow", NOW - 25 * H, 1); // 太早
    const b = readOpportunities(db, NOW);
    expect(b.follow.map((r) => [r.conditionId, r.follow, r.total])).toEqual([
      [cid(2), 2, 2],
      [cid(1), 1, 2],
    ]);
    expect(b.follow[1]).toMatchObject({
      title: "Market 1?",
      lastAt: NOW - 100,
    });
  });
});

describe("阶梯倒挂那一栏(T35)", () => {
  it("市场是某条阶梯倒挂的一腿时带上扣费后的差额和事件,别的行不带这个字段", () => {
    const verdict = (n: number, i: number) =>
      db
        .prepare(
          `INSERT INTO follow_verdicts (subject, version, kind, condition_id, asset, verdict, reasons,
             vwap, created_at) VALUES (?, 1, 'large', ?, 'tok', 'follow', '[]', 0.5, ?)`,
        )
        .run(`l${n}-${i}`, cid(n), NOW - 100);
    market(1);
    market(9);
    verdict(1, 1);
    verdict(9, 1);
    const rung = (n: number, x: number, bid: number, ask: number) => ({
      conditionId: cid(n),
      groupItemTitle: `↑ ${x}`,
      outcomePrices: JSON.stringify([String(bid), String(1 - bid)]),
      bestBid: bid,
      bestAsk: ask,
      active: true,
      closed: false,
      feesEnabled: false,
    });
    storeLadderRows(
      db,
      ["hit"],
      [
        {
          slug: "hit",
          title: "Hit?",
          negRisk: false,
          markets: [
            rung(1, 90, 0.5, 0.52),
            rung(2, 95, 0.55, 0.57),
            rung(3, 99, 0.1, 0.12),
          ],
        },
      ],
      NOW - 60,
    );
    const b = readOpportunities(db, NOW);
    const one = b.follow.find((r) => r.conditionId === cid(1));
    expect(one?.ladder?.eventSlug).toBe("hit");
    expect(one?.ladder?.edge).toBeCloseTo(0.03, 9);
    const other = b.follow.find((r) => r.conditionId === cid(9));
    expect(other).toBeDefined();
    expect(other).not.toHaveProperty("ladder");
  });
});

describe("空库", () => {
  it("什么都没有 → 四个空表", () => {
    const b = readOpportunities(db, NOW);
    expect(b).toMatchObject({
      asOf: null,
      flowEnd: null,
      smartAt: null,
      smartBuying: [],
      smartVsOutside: [],
      tailYield: [],
      follow: [],
    });
  });
});
