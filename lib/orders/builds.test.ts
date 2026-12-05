import { describe, expect, it } from "vitest";
import { openDb, type DB } from "../db";
import {
  BUILD_RULES,
  buildPositions,
  loadBuildCompare,
  matchAccumToBuild,
  readWalletBuilds,
  type BuildOrderInput,
} from "./builds";
import { CASE_EXPECTED } from "./fixtures/cases";
import { fakeWallet } from "./fixtures/dec03";
import { DEC03_END, runDec03 } from "./fixtures/dec03Run";

// 建仓层（拆单聚合 S27，P25）。验收：
//   1. 案例 C 的三张合单是一次建仓：累计 $211,140、均价 75.7¢、3 次；中间插一次 60% 的卖出，断成两次；
//   2. 跨 14 天的买入断开；49 小时的间隔断开；
//   3. 对照卡片三类计数和夹具表相同（拆单累计的推送和评估卡片不碰：这里只读）；
//   4. 钱包页切换默认按合单（app/api/wallet/[address]/route.test.ts 的 orders 不变，页面另测）。

const H = 3600;
const DAY = 86_400;
const T0 = 1_796_000_000;

let seq = 0;
function order(
  p: Partial<BuildOrderInput> & { firstTs: number },
): BuildOrderInput {
  seq++;
  const usd = p.usd ?? 10_000;
  return {
    key: p.key ?? `order:${seq}`,
    source: p.source ?? "engine",
    wallet: p.wallet ?? "0xw",
    asset: p.asset ?? "111",
    side: p.side ?? "BUY",
    firstTs: p.firstTs,
    lastTs: p.lastTs ?? p.firstTs + 60,
    usd,
    shares: p.shares ?? usd / 0.5,
    maxFillUsd: p.maxFillUsd ?? usd,
  };
}

describe("验收 1 · 案例 C", () => {
  it("引擎跑过：三张合单一次建仓，$211,140、75.7¢、3 次", async () => {
    const db = openDb(":memory:");
    await runDec03(db, true);
    const b = readWalletBuilds(db, fakeWallet(3), DEC03_END);
    expect(b.rows).toHaveLength(1);
    const r = b.rows[0];
    expect(r.orders).toBe(3);
    expect(Math.round(r.usd)).toBe(CASE_EXPECTED.C.chainUsd);
    expect(r.vwap).toBeCloseTo(CASE_EXPECTED.C.chainVwap, 3);
    expect(r).toMatchObject({
      title: "Kings vs. Suns",
      outcome: "Suns",
      exited: false,
      adding: true,
      atLeast: false,
      moreMembers: 0,
    });
    // 明细新的在前。
    expect(r.members.map((m) => Math.round(m.usd))).toEqual(
      [...CASE_EXPECTED.C.orders].reverse(),
    );
    expect(b.capped).toBe(false);
    db.close();
  });

  it("中间插一次卖出 60% 的份额：断成两次", async () => {
    const db = openDb(":memory:");
    await runDec03(db, true);
    const w = fakeWallet(3);
    const rows = db
      .prepare(
        `SELECT id, asset, condition_id, first_ts, last_ts, shares FROM orders
          WHERE wallet = ? ORDER BY first_ts`,
      )
      .all(w) as {
      id: number;
      asset: string;
      condition_id: string;
      first_ts: number;
      last_ts: number;
      shares: number;
    }[];
    expect(rows).toHaveLength(3);
    // 第二张之后、第三张之前卖出前两张份额的 60%。
    const sold = (rows[0].shares + rows[1].shares) * 0.6;
    const at = rows[1].last_ts + 1;
    expect(at).toBeLessThan(rows[2].first_ts);
    insertSellOrder(db, {
      wallet: w,
      asset: rows[0].asset,
      conditionId: rows[0].condition_id,
      ts: at,
      shares: sold,
      price: 0.7,
    });
    const b = readWalletBuilds(db, w, DEC03_END);
    expect(b.rows).toHaveLength(2);
    const [later, earlier] = b.rows;
    expect(earlier.orders).toBe(2);
    expect(earlier.exited).toBe(true);
    expect(earlier.adding).toBe(false);
    expect(earlier.soldShares).toBeCloseTo(sold, 6);
    expect(Math.round(earlier.usd)).toBe(
      CASE_EXPECTED.C.orders[0] + CASE_EXPECTED.C.orders[1],
    );
    expect(later.orders).toBe(1);
    expect(Math.round(later.usd)).toBe(CASE_EXPECTED.C.orders[2]);
    expect(later.adding).toBe(true);
    db.close();
  });

  it("40% 的卖出不断开", () => {
    const a = order({ firstTs: T0, usd: 10_000, shares: 20_000 });
    const s = order({
      firstTs: T0 + H,
      side: "SELL",
      usd: 4_000,
      shares: 8_000,
    });
    const c = order({ firstTs: T0 + 2 * H });
    const [b] = buildPositions([a, s, c], T0 + 3 * H);
    expect(b.orders).toBe(2);
    expect(b.exited).toBe(false);
    expect(b.soldShares).toBe(8_000);
  });

  it("引擎没跑：现切的段串起来，金额是下限", async () => {
    const db = openDb(":memory:");
    await runDec03(db, false);
    const b = readWalletBuilds(db, fakeWallet(3), DEC03_END);
    expect(b.rows).toHaveLength(1);
    expect(b.rows[0].atLeast).toBe(true);
    expect(b.rows[0].members.every((m) => m.source === "alerts")).toBe(true);
    // 只看得到过门槛的成交：$9,000 那一张看不到。
    expect(b.rows[0].usd).toBeLessThan(CASE_EXPECTED.C.chainUsd);
    db.close();
  });
});

describe("验收 2 · 断开的边界", () => {
  it("48 小时整还接上，49 小时断开", () => {
    const a = order({ firstTs: T0, lastTs: T0 + 60 });
    const ok = order({ firstTs: T0 + 60 + 48 * H });
    expect(buildPositions([a, ok], T0 + 60 * DAY)).toHaveLength(1);
    const far = order({ firstTs: T0 + 60 + 49 * H });
    expect(buildPositions([a, far], T0 + 60 * DAY)).toHaveLength(2);
  });

  it("从首笔起超过 14 天断开", () => {
    // 每 40 小时一张，第 9 张（320 小时）还在 14 天里，第 10 张（360 小时 = 15 天）不在。
    const list = Array.from({ length: 10 }, (_, i) =>
      order({ firstTs: T0 + i * 40 * H, lastTs: T0 + i * 40 * H }),
    );
    const b = buildPositions(list, T0 + 60 * DAY);
    expect(b).toHaveLength(2);
    expect(b.map((x) => x.orders).sort()).toEqual([1, 9]);
  });

  it("不同代币、不同钱包不串；卖出不开建仓", () => {
    const b = buildPositions(
      [
        order({ firstTs: T0, asset: "1" }),
        order({ firstTs: T0 + 60, asset: "2" }),
        order({ firstTs: T0 + 120, wallet: "0xv", asset: "1" }),
        order({ firstTs: T0 - H, side: "SELL", asset: "3" }),
      ],
      T0 + DAY,
    );
    expect(b).toHaveLength(3);
  });

  it("均价按金额加权；还在加看最后一张", () => {
    const [b] = buildPositions(
      [
        order({ firstTs: T0, usd: 10_000, shares: 20_000 }),
        order({ firstTs: T0 + H, usd: 30_000, shares: 37_500 }),
      ],
      T0 + H + 60 + 48 * H + 1,
    );
    expect(b.vwap).toBeCloseTo(40_000 / 57_500, 9);
    expect(b.adding).toBe(false);
  });
});

describe("验收 3 · 建仓层和拆单累计的对照", () => {
  it("三类计数和夹具表相同，多看到的建仓单独数", () => {
    const db = openDb(":memory:");
    const now = T0 + 40 * DAY;
    const t = now - 5 * DAY;
    // 钱包 A：一张有 $12,000 单笔的建仓（大小混合）。
    insertBuyOrder(db, {
      wallet: "0xa",
      asset: "11",
      conditionId: "0xc1",
      ts: t,
      usd: 30_000,
      fills: [12_000, 9_000, 9_000],
    });
    // 钱包 B：全是小单的建仓（两张合单相隔 20 小时）。
    insertBuyOrder(db, {
      wallet: "0xb",
      asset: "22",
      conditionId: "0xc2",
      ts: t,
      usd: 15_000,
      fills: [5_000, 5_000, 5_000],
    });
    insertBuyOrder(db, {
      wallet: "0xb",
      asset: "22",
      conditionId: "0xc2",
      ts: t + 20 * H,
      usd: 16_000,
      fills: [8_000, 8_000],
    });
    // 钱包 C：建仓层看到 $40,000，拆单累计没提醒。
    insertBuyOrder(db, {
      wallet: "0xc",
      asset: "33",
      conditionId: "0xc3",
      ts: t,
      usd: 40_000,
      fills: [20_000, 20_000],
    });
    // 钱包 D：$20,000，不到第一档，不算多看到的。
    insertBuyOrder(db, {
      wallet: "0xd",
      asset: "44",
      conditionId: "0xc4",
      ts: t,
      usd: 20_000,
      fills: [20_000],
    });
    // 拆单累计：A 一条、B 两条（一条按代币、一条没代币按市场和结果序号）、E 一条（没有建仓）、
    // A 另一个结果一条（对不上）、31 天前一条（窗口外，不数）。
    insertAccum(db, {
      wallet: "0xa",
      asset: "11",
      conditionId: "0xc1",
      firstTs: t - H,
      lastTs: t + H,
      createdAt: t + H,
    });
    insertAccum(db, {
      wallet: "0xb",
      asset: "22",
      conditionId: "0xc2",
      firstTs: t,
      lastTs: t + 21 * H,
      createdAt: t + 21 * H,
    });
    insertAccum(db, {
      wallet: "0xb",
      asset: null,
      conditionId: "0xc2",
      firstTs: t + 19 * H,
      lastTs: t + 22 * H,
      createdAt: t + 22 * H,
    });
    insertAccum(db, {
      wallet: "0xe",
      asset: "55",
      conditionId: "0xc5",
      firstTs: t,
      lastTs: t + H,
      createdAt: t + H,
    });
    insertAccum(db, {
      wallet: "0xa",
      asset: "12",
      conditionId: "0xc1",
      outcomeIndex: 1,
      firstTs: t,
      lastTs: t + H,
      createdAt: t + H,
    });
    insertAccum(db, {
      wallet: "0xa",
      asset: "11",
      conditionId: "0xc1",
      firstTs: now - 31 * DAY,
      lastTs: now - 31 * DAY,
      createdAt: now - 31 * DAY,
    });
    const r = loadBuildCompare(db, now);
    expect(r).toMatchObject({
      accumAlerts: 5,
      mixed: 1,
      smallOnly: 2,
      unmatched: 2,
      builds: 3,
      buildOnly: 1,
    });
    expect(r.rules).toMatchObject({
      days: 30,
      bigFillUsd: 10_000,
      compareTierUsd: 25_000,
      exitPct: 50,
    });
    db.close();
  });

  it("配对：窗口离建仓超过 48 小时对不上", () => {
    const [b] = buildPositions([order({ firstTs: T0, asset: "9" })], T0);
    const full = { ...b, conditionId: "0xc", outcomeIndex: 0 };
    const base = {
      wallet: "0xw",
      asset: "9",
      conditionId: "0xc",
      outcomeIndex: 0,
    };
    expect(
      matchAccumToBuild(
        { ...base, firstTs: T0 + 60 + 47 * H, lastTs: T0 + 50 * H },
        [full],
      ),
    ).not.toBeNull();
    expect(
      matchAccumToBuild(
        { ...base, firstTs: T0 + 60 + 49 * H, lastTs: T0 + 50 * H },
        [full],
      ),
    ).toBeNull();
  });

  it("没有提醒、没有合单：全是 0", () => {
    const db = openDb(":memory:");
    expect(loadBuildCompare(db, T0)).toMatchObject({
      accumAlerts: 0,
      mixed: 0,
      smallOnly: 0,
      unmatched: 0,
      builds: 0,
      buildOnly: 0,
    });
    db.close();
  });
});

describe("规则常量", () => {
  it("48 小时、14 天、50% 撤退线", () => {
    expect(BUILD_RULES.gapSec).toBe(48 * H);
    expect(BUILD_RULES.maxSpanSec).toBe(14 * DAY);
    expect(BUILD_RULES.exitPct).toBe(50);
  });
});

// ---------------------------------------------------------------------------

let orderSeq = 0;

function insertOrder(
  db: DB,
  o: {
    wallet: string;
    asset: string;
    conditionId: string;
    side: "BUY" | "SELL";
    ts: number;
    usd: number;
    shares: number;
    fills: number[];
  },
): number {
  orderSeq++;
  const id = Number(
    db
      .prepare(
        `INSERT INTO orders (open_key, root_id, seq, role, wallet, asset, side, condition_id,
           outcome, outcome_index, title, first_ts, last_ts, fills, usd, shares, vwap, fired_at,
           mode, rule_version)
         VALUES (?, NULL, 1, ?, ?, ?, ?, ?, 'Yes', 0, 'Test market', ?, ?, ?, ?, ?, ?, ?, 'shadow', 1)`,
      )
      .run(
        `k${orderSeq}`,
        o.side === "SELL" ? "exit" : "root",
        o.wallet,
        o.asset,
        o.side,
        o.conditionId,
        o.ts,
        o.ts + 60,
        o.fills.length,
        o.usd,
        o.shares,
        o.shares > 0 ? o.usd / o.shares : null,
        o.ts + 60,
      ).lastInsertRowid,
  );
  o.fills.forEach((u, i) => {
    db.prepare(
      `INSERT INTO order_fills (dedup_key, order_id, root_id, ts, usd, size, price)
       VALUES (?, ?, ?, ?, ?, ?, 0.5)`,
    ).run(`f${orderSeq}-${i}`, id, id, o.ts + i, u, u / 0.5);
  });
  return id;
}

function insertBuyOrder(
  db: DB,
  o: {
    wallet: string;
    asset: string;
    conditionId: string;
    ts: number;
    usd: number;
    fills: number[];
  },
): number {
  return insertOrder(db, { ...o, side: "BUY", shares: o.usd / 0.5 });
}

function insertSellOrder(
  db: DB,
  o: {
    wallet: string;
    asset: string;
    conditionId: string;
    ts: number;
    shares: number;
    price: number;
  },
): number {
  return insertOrder(db, {
    ...o,
    side: "SELL",
    usd: o.shares * o.price,
    fills: [o.shares * o.price],
  });
}

function insertAccum(
  db: DB,
  a: {
    wallet: string;
    asset: string | null;
    conditionId: string;
    outcomeIndex?: number;
    firstTs: number;
    lastTs: number;
    createdAt: number;
  },
): void {
  db.prepare(
    `INSERT INTO accum_alerts (wallet, condition_id, outcome_index, outcome, asset, tier_usd,
       exposure_usd, buy_usd, sell_usd, buy_count, max_buy_usd, avg_buy_price, first_ts, last_ts,
       window_sec, floor_usd, rule_version, created_at)
     VALUES (?, ?, ?, 'Yes', ?, 25000, 26000, 26000, 0, 4, 9000, 0.5, ?, ?, 21600, 2000, 1, ?)`,
  ).run(
    a.wallet,
    a.conditionId,
    a.outcomeIndex ?? 0,
    a.asset,
    a.firstTs,
    a.lastTs,
    a.createdAt,
  );
}
