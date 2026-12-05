import { describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "./db";
import {
  POSITION_BUILD_RULES,
  buildDeltas,
  isPassive,
  loadPassiveBuildCard,
  prunePositionBuilds,
  recordPositionBuilds,
  visibleFills,
  walletPassiveBuilds,
} from "./passiveBuilds";
import {
  runSmartPositionsSnapshot,
  type SmartPosition,
  type WalletBook,
} from "./smartPositions";

// 被动建仓（拆单聚合 S32，P30）的验收：
//   1. 两次快照之间成本涨 $40,000，看得到的吃单 $5,000，判被动；吃单 $30,000，不判；
//   2. 快照循环原有的写表和读数逐字节不变（新表在存储台账里，见 storageLedger 的门槛测试）。

const T0 = 1_800_000_000;
const T1 = T0 + 3 * 3600;
const W = "0xfa4e000000000000000000000000000000000301";
const cid = (n: number) => `0x${"c".repeat(60)}${String(n).padStart(4, "0")}`;
const M1 = cid(1); // 吃单 $5,000：被动
const M2 = cid(2); // 吃单 $30,000：不被动
const M3 = cid(3); // 只涨 $8,000：不记
const M4 = cid(4); // 新出现 $25,000、只有挂单：被动

const pos = (
  conditionId: string,
  costUsd: number,
  outcomeIndex: 0 | 1 = 0,
): SmartPosition => ({
  wallet: W,
  conditionId,
  outcomeIndex,
  outcome: outcomeIndex === 0 ? "Yes" : "No",
  title: `Market ${conditionId.slice(-2)}`,
  slug: `m-${conditionId.slice(-2)}`,
  eventSlug: `e-${conditionId.slice(-2)}`,
  endDate: null,
  name: null,
  size: costUsd * 2,
  costUsd,
  curPrice: 0.5,
  valueUsd: costUsd,
  firstEntryAt: null,
  lastEventAt: null,
  mergeable: false,
});

/** 两次快照之间的成交：M1 引擎记了 $3,000 吃单 + 告警另有 $2,000（同一笔 $3,000 的告警不重复算）；M2 告警
 *  $30,000；M4 挂单 $25,000；另有窗口外、卖出、别的结果的几笔不该算。 */
function seedFills(db: DB): void {
  const order = db.prepare(
    `INSERT INTO orders (id, open_key, root_id, seq, role, wallet, asset, side, condition_id, outcome_index,
       first_ts, last_ts, fills, usd, shares, state, fired_at, mode, rule_version)
     VALUES (?, ?, ?, 0, 'root', ?, ?, ?, ?, ?, ?, ?, 1, 1, 1, 'closed', ?, 'live', 1)`,
  );
  const fill = db.prepare(
    `INSERT INTO order_fills (dedup_key, order_id, root_id, ts, usd, size, price, taker, counted)
     VALUES (?, ?, ?, ?, ?, 1, 0.5, ?, ?)`,
  );
  const ts = T0 + 3600;
  order.run(1, "o1", 1, W, "tok1", "BUY", M1, 0, ts, ts, ts);
  fill.run("k-m1-a", 1, 1, ts, 3_000, 1, 1);
  // 窗口外（等于上一次快照的时刻，不算）。
  fill.run("k-m1-old", 1, 1, T0, 9_000, 1, 1);
  order.run(2, "o2", 2, W, "tok4", "BUY", M4, 0, ts, ts, ts);
  fill.run("k-m4-maker", 2, 2, ts, 25_000, 0, 0);
  // 卖出不算。
  order.run(3, "o3", 3, W, "tok1", "SELL", M1, 0, ts, ts, ts);
  fill.run("k-m1-sell", 3, 3, ts, 7_000, 1, 1);
  // 别的结果不算。
  order.run(4, "o4", 4, W, "tok1b", "BUY", M1, 1, ts, ts, ts);
  fill.run("k-m1-no", 4, 4, ts, 7_000, 1, 1);

  const alert = db.prepare(
    "INSERT INTO alerts (type, dedup_key, payload, created_at) VALUES (?, ?, ?, ?)",
  );
  const pl = (c: string, usd: number, at: number, side = "BUY", oi = 0) =>
    JSON.stringify({
      proxyWallet: W.toUpperCase().replace("0X", "0x"),
      conditionId: c,
      outcomeIndex: oi,
      side,
      size: usd / 0.5,
      price: 0.5,
      timestamp: at,
    });
  // 引擎记过的那一笔的告警（大单、聪明钱两条）：去重。
  alert.run("large", "k-m1-a", pl(M1, 3_000, ts), ts + 5);
  alert.run("smart", "k-m1-a", pl(M1, 3_000, ts), ts + 5);
  alert.run("large", "k-m1-b", pl(M1, 2_000, ts + 60), ts + 70);
  alert.run("smart", "k-m1-b", pl(M1, 2_000, ts + 60), ts + 70);
  alert.run("large", "k-m2", pl(M2, 30_000, ts), ts + 4);
  // 窗口外（在这一次快照之后）、卖出：不算。
  alert.run("large", "k-m2-late", pl(M2, 9_000, T1 + 1), T1 + 5);
  alert.run("large", "k-m2-sell", pl(M2, 9_000, ts, "SELL"), ts + 5);
}

describe("纯函数", () => {
  it("成本涨过 $10,000 才算，新出现的也算", () => {
    const prev = [
      { conditionId: M1, outcomeIndex: 0, size: 100, costUsd: 1_000 },
      { conditionId: M3, outcomeIndex: 0, size: 100, costUsd: 1_000 },
    ];
    const next = [pos(M1, 41_000), pos(M3, 9_000), pos(M4, 25_000)];
    expect(
      buildDeltas(prev, next).map((d) => [d.conditionId, d.dCost]),
    ).toEqual([
      [M1, 40_000],
      [M4, 25_000],
    ]);
    // 正好 $10,000 算。
    expect(buildDeltas([], [pos(M2, 10_000)])).toHaveLength(1);
    expect(buildDeltas([], [pos(M2, 9_999)])).toHaveLength(0);
  });

  it("被动：看得到的吃单不到一半", () => {
    expect(isPassive(40_000, 5_000)).toBe(true);
    expect(isPassive(40_000, 30_000)).toBe(false);
    expect(isPassive(40_000, 20_000)).toBe(false);
    expect(isPassive(40_000, 19_999)).toBe(true);
  });
});

describe("库里的读写", () => {
  it("两次快照之间：吃单 $5,000 判被动，$30,000 不判；挂单单独一栏；第一次快照不比", () => {
    const db = openDb(":memory:");
    seedFills(db);
    expect(visibleFills(db, W, M1, 0, T0, T1)).toEqual({
      takerUsd: 5_000,
      makerUsd: 0,
    });
    expect(visibleFills(db, W, M2, 0, T0, T1)).toEqual({
      takerUsd: 30_000,
      makerUsd: 0,
    });
    expect(visibleFills(db, W, M4, 0, T0, T1)).toEqual({
      takerUsd: 0,
      makerUsd: 25_000,
    });
    const prev = [
      { conditionId: M1, outcomeIndex: 0, size: 2_000, costUsd: 1_000 },
      { conditionId: M2, outcomeIndex: 0, size: 2_000, costUsd: 1_000 },
      { conditionId: M3, outcomeIndex: 0, size: 2_000, costUsd: 1_000 },
    ];
    const next = [
      pos(M1, 41_000),
      pos(M2, 41_000),
      pos(M3, 9_000),
      pos(M4, 25_000),
    ];
    expect(recordPositionBuilds(db, W, prev, null, next, T1)).toBe(0);
    expect(recordPositionBuilds(db, W, prev, T0, next, T1)).toBe(3);
    const rows = walletPassiveBuilds(db, W, T1 + 60);
    expect(
      rows.map((r) => [r.conditionId, r.dCost, r.takerUsd, r.makerUsd]),
    ).toEqual([
      [M1, 40_000, 5_000, 0],
      [M4, 25_000, 0, 25_000],
    ]);
    expect(rows[0]).toMatchObject({
      wallet: W,
      prevAt: T0,
      at: T1,
      outcome: "Yes",
      eventSlug: "e-01",
      passive: true,
    });
    const card = loadPassiveBuildCard(db, T1 + 60);
    expect(card).toMatchObject({ builds: 3, passive: 2, capped: false });
    expect(card.rows.map((r) => r.conditionId)).toEqual([M1, M4]);
    // 过了 90 天清掉。
    expect(
      prunePositionBuilds(db, T1 + POSITION_BUILD_RULES.keepDays * 86_400 + 1),
    ).toBe(3);
    expect(walletPassiveBuilds(db, W, T1)).toEqual([]);
  });
});

describe("快照循环里", () => {
  const book = (positions: SmartPosition[]): WalletBook => ({
    positions,
    truncated: false,
    complete: true,
    settledKeys: [],
  });

  async function twoRounds(db: DB) {
    db.prepare(
      "INSERT INTO smart_wallets (address, score, is_whitelist) VALUES (?, 80, 1)",
    ).run(W);
    const marketClosed = async () => new Map<string, boolean>();
    const first = await runSmartPositionsSnapshot(db, {
      fetchBook: async () =>
        book([pos(M1, 1_000), pos(M2, 1_000), pos(M3, 1_000)]),
      nowSec: () => T0,
      marketClosed,
    });
    seedFills(db);
    const second = await runSmartPositionsSnapshot(db, {
      fetchBook: async () =>
        book([
          pos(M1, 41_000),
          pos(M2, 41_000),
          pos(M3, 9_000),
          pos(M4, 25_000),
        ]),
      nowSec: () => T1,
      marketClosed,
    });
    const dump = (t: string) =>
      JSON.stringify(db.prepare(`SELECT * FROM ${t} ORDER BY 1, 2, 3`).all());
    return {
      runs: JSON.stringify([first, second]),
      tables: [
        "smart_positions",
        "smart_positions_wallets",
        "smart_position_moves",
        "smart_positions_daily",
      ].map(dump),
    };
  }

  it("第二轮记下被动建仓；原有的表和这一轮的读数和没有新表时逐字节相同", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const db = openDb(":memory:");
    const withBuilds = await twoRounds(db);
    expect(
      walletPassiveBuilds(db, W, T1 + 60).map((r) => r.conditionId),
    ).toEqual([M1, M4]);
    expect(loadPassiveBuildCard(db, T1 + 60)).toMatchObject({
      builds: 3,
      passive: 2,
    });

    // 同样两轮，但新表不在（写新表全部失败）：原有的写表和读数一个字节都不差。
    const bare = openDb(":memory:");
    bare.exec("DROP TABLE position_builds");
    const without = await twoRounds(bare);
    expect(without).toEqual(withBuilds);
    expect(warn).toHaveBeenCalledWith(
      "[smart-positions] position builds not recorded:",
      expect.stringContaining("position_builds"),
    );
    log.mockRestore();
    warn.mockRestore();
  });
});
