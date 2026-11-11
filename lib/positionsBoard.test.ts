import { afterAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { openDb } from "./db";
import {
  DEFAULT_POSITION_MIN_USD,
  POSITION_MIN_USD_CHOICES,
  WALLET_FLOOR_USD,
} from "./holdingsRules";
import {
  packPositions,
  positionCandidates,
  positionsAtFloor,
  readPositionsBoard,
  type PositionCandidate,
} from "./positionsBoard";
import { isHedge, type StoredPosition } from "./smartPositions";

// 聪明钱仓位总表的读取层(G21)。纯函数部分逐条锁口径;readPositionsBoard 用真库(临时文件)。

const NOW = 1_794_400_000; // 2026-11-11 前后
const W = (n: number) => `0xab${n.toString(16).padStart(38, "0")}`;
const CID = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;

function row(p: Partial<StoredPosition> & { wallet: string }): StoredPosition {
  return {
    conditionId: CID(1),
    outcomeIndex: 0,
    outcome: "Yes",
    title: "Fed cuts in December?",
    slug: "fed-dec",
    eventSlug: "fed-december",
    endDate: "2026-12-10",
    name: null,
    size: 10_000,
    costUsd: 4_000,
    curPrice: 0.5,
    valueUsd: 5_000,
    firstEntryAt: NOW - 86_400,
    lastEventAt: NOW - 3_600,
    mergeable: false,
    fetchedAt: NOW,
    ...p,
  };
}

const brief = (c: PositionCandidate) => [
  c.wallet,
  c.conditionId,
  c.outcomeIndex,
  c.stakeUsd,
];

describe("门槛的几档", () => {
  it("最低一档就是持仓榜的人头门槛;默认那一档在几档里", () => {
    expect(POSITION_MIN_USD_CHOICES[0]).toBe(WALLET_FLOOR_USD);
    expect(POSITION_MIN_USD_CHOICES).toContain(DEFAULT_POSITION_MIN_USD);
    expect([...POSITION_MIN_USD_CHOICES]).toEqual(
      [...POSITION_MIN_USD_CHOICES].sort((a, b) => a - b),
    );
  });
});

describe("isHedge", () => {
  it("大的一边不到小的一边 2 倍是对冲;正好 2 倍不是;两边都是 0 也是", () => {
    expect(isHedge(10, 5)).toBe(false);
    expect(isHedge(5, 10)).toBe(false);
    expect(isHedge(9.99, 5)).toBe(true);
    expect(isHedge(5, 0)).toBe(false);
    expect(isHedge(0, 0)).toBe(true);
  });
});

describe("positionCandidates", () => {
  it("金额 = 成本和现值取大的;不到 $1,000 的丢掉;按金额、现值、钱包、市场、哪一边排", () => {
    const c = positionCandidates([
      row({ wallet: W(2), costUsd: 5_000, valueUsd: 5_000 }),
      row({ wallet: W(3), costUsd: 2_000, valueUsd: 500 }), // 跌没了:按成本算
      row({ wallet: W(4), costUsd: 800, valueUsd: 900 }), // 不到 $1,000
      row({ wallet: W(1), costUsd: 5_000, valueUsd: 5_000 }), // 同金额:钱包小的在前
      row({ wallet: W(5), costUsd: 5_000, valueUsd: 3_000 }), // 同金额、现值小:靠后
      row({ wallet: W(1), conditionId: CID(2), costUsd: 1_000, valueUsd: 0 }),
    ]);
    expect(c.map(brief)).toEqual([
      [W(1), CID(1), 0, 5_000],
      [W(2), CID(1), 0, 5_000],
      [W(5), CID(1), 0, 5_000],
      [W(3), CID(1), 0, 2_000],
      [W(1), CID(2), 0, 1_000],
    ]);
    expect(c.every((x) => x.otherUsd === null && !x.hedged)).toBe(true);
  });

  it("另一边看全部行(另一边的小仓不列,但写着它);差不到 2 倍是对冲,两边都标", () => {
    const M = CID(9);
    const c = positionCandidates([
      // 有方向:大的一边 ≥ 小的一边 2 倍;小的一边不到 $1,000,不列
      row({ wallet: W(1), conditionId: M, valueUsd: 10_000, costUsd: 9_000 }),
      row({
        wallet: W(1),
        conditionId: M,
        outcomeIndex: 1,
        outcome: "No",
        valueUsd: 200,
        costUsd: 300,
      }),
      // 对冲:6k 对 4k
      row({ wallet: W(2), conditionId: M, valueUsd: 6_000, costUsd: 5_000 }),
      row({
        wallet: W(2),
        conditionId: M,
        outcomeIndex: 1,
        outcome: "No",
        valueUsd: 4_000,
        costUsd: 4_000,
      }),
      // 正好 2 倍:有方向
      row({ wallet: W(3), conditionId: M, valueUsd: 8_000, costUsd: 8_000 }),
      row({
        wallet: W(3),
        conditionId: M,
        outcomeIndex: 1,
        outcome: "No",
        valueUsd: 4_000,
        costUsd: 1_000,
      }),
    ]);
    const by = new Map(c.map((x) => [`${x.wallet}:${x.outcomeIndex}`, x]));
    expect(c).toHaveLength(5);
    expect(by.get(`${W(1)}:0`)).toMatchObject({ otherUsd: 200, hedged: false });
    expect(by.has(`${W(1)}:1`)).toBe(false);
    expect(by.get(`${W(2)}:0`)).toMatchObject({
      otherUsd: 4_000,
      hedged: true,
    });
    expect(by.get(`${W(2)}:1`)).toMatchObject({
      otherUsd: 6_000,
      hedged: true,
    });
    expect(by.get(`${W(3)}:0`)).toMatchObject({
      otherUsd: 4_000,
      hedged: false,
    });
    expect(by.get(`${W(3)}:1`)).toMatchObject({
      otherUsd: 8_000,
      hedged: false,
    });
  });

  it("两边都跌到 0(只剩成本):对冲,和持仓榜同一条", () => {
    const c = positionCandidates([
      row({ wallet: W(1), valueUsd: 0, costUsd: 3_000 }),
      row({ wallet: W(1), outcomeIndex: 1, valueUsd: 0, costUsd: 2_000 }),
    ]);
    expect(c.map((x) => [x.outcomeIndex, x.hedged, x.otherUsd])).toEqual([
      [0, true, 0],
      [1, true, 0],
    ]);
  });
});

describe("positionsAtFloor", () => {
  const cands = positionCandidates(
    [120_000, 60_000, 10_000, 9_999, 1_000].map((usd, i) =>
      row({
        wallet: W(i + 1),
        costUsd: usd,
        valueUsd: usd,
        size: usd * 2,
      }),
    ),
  );
  it("过了下限的是开头那一段;total 是这一档的总数", () => {
    expect(positionsAtFloor(cands, 10_000)).toMatchObject({ total: 3 });
    expect(positionsAtFloor(cands, 10_000).rows.map((r) => r.stakeUsd)).toEqual(
      [120_000, 60_000, 10_000],
    );
    expect(positionsAtFloor(cands, 100_000).total).toBe(1);
    expect(positionsAtFloor(cands, 1_000).total).toBe(5);
    expect(positionsAtFloor([], 1_000)).toEqual({ total: 0, rows: [] });
  });

  it("超过上限只给金额最大的那些,total 照数全部", () => {
    const capped = positionsAtFloor(cands, 1_000, 2);
    expect(capped.total).toBe(5);
    expect(capped.rows.map((r) => r.stakeUsd)).toEqual([120_000, 60_000]);
  });
});

describe("packPositions", () => {
  const noCat = () => null;
  const noLocal = () => null;

  it("市场和钱包各列一次(按第一次出现),行里放下标;标题取最新一行,结果名两边都收", () => {
    const old = NOW - 3_600;
    const cands = positionCandidates([
      row({
        wallet: W(1),
        valueUsd: 9_000,
        title: "Old title",
        fetchedAt: old,
      }),
      row({
        wallet: W(2),
        valueUsd: 8_000,
        outcomeIndex: 1,
        outcome: "No",
        title: "New title",
        name: "whale2",
      }),
      row({ wallet: W(1), conditionId: CID(2), valueUsd: 7_000, name: "w1" }),
    ]);
    const p = packPositions(cands, {
      snapshotAt: NOW,
      categoryOf: noCat,
      localOf: noLocal,
    });
    expect(p.markets.map((m) => [m.conditionId, m.title, m.outcomes])).toEqual([
      [CID(1), "New title", ["Yes", "No"]],
      [CID(2), "Fed cuts in December?", ["Yes", ""]],
    ]);
    expect(p.wallets.map((w) => [w.address, w.name])).toEqual([
      [W(1), "w1"],
      [W(2), "whale2"],
    ]);
    expect(p.positions.map((r) => [r.w, r.m, r.side, r.carriedAt])).toEqual([
      [0, 0, 0, old],
      [1, 0, 1, null],
      [0, 1, 0, null],
    ]);
  });

  it("金额、股数留两位小数,价格留四位;品类空串当没查到;本站读数补到钱包上", () => {
    const [c] = positionCandidates([
      row({
        wallet: W(1),
        size: 1_234.5678,
        costUsd: 4_321.987,
        valueUsd: 5_000.004,
        curPrice: 0.123456,
        eventSlug: "ev",
      }),
    ]);
    const p = packPositions([c], {
      snapshotAt: NOW,
      categoryOf: (slug) =>
        slug === "ev" ? { category: "", subcategory: "" } : null,
      localOf: (w) => (w === W(1) ? { score: 71.5, isWhitelist: true } : null),
    });
    expect(p.positions[0]).toMatchObject({
      size: 1_234.57,
      costUsd: 4_321.99,
      valueUsd: 5_000,
      curPrice: 0.1235,
      otherUsd: null,
      hedged: false,
    });
    expect(p.markets[0]).toMatchObject({ category: null, subcategory: null });
    expect(p.wallets[0]).toMatchObject({ score: 71.5, isWhitelist: true });
  });
});

describe("readPositionsBoard(真库)", () => {
  const dir = mkdtempSync(join(tmpdir(), "positions-board-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  let n = 0;
  const fresh = () => openDb(join(dir, `t${n++}.sqlite`));

  const insert = (
    db: ReturnType<typeof openDb>,
    r: Partial<StoredPosition> & { wallet: string },
  ) => {
    const p = row(r);
    db.prepare(
      `INSERT OR REPLACE INTO smart_positions (wallet, condition_id, outcome_index, outcome, title, slug, event_slug, end_date, name, size, cost_usd, cur_price, value_usd, first_entry_at, last_event_at, mergeable, fetched_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`,
    ).run(
      p.wallet,
      p.conditionId,
      p.outcomeIndex,
      p.outcome,
      p.title,
      p.slug,
      p.eventSlug,
      p.endDate,
      p.name,
      p.size,
      p.costUsd,
      p.curPrice,
      p.valueUsd,
      p.firstEntryAt,
      p.lastEventAt,
      p.fetchedAt,
    );
  };
  const saveRun = (db: ReturnType<typeof openDb>, finishedAt: number, ok = 1) =>
    db
      .prepare(
        "INSERT OR REPLACE INTO config (key, value) VALUES ('smart_positions_run', ?)",
      )
      .run(
        JSON.stringify({
          startedAt: finishedAt - 60,
          finishedAt,
          pool: 3,
          skippedMm: 1,
          ok,
          failed: 3 - ok,
          truncated: 0,
          rows: 2,
          firstError: "smartPositions 429",
        }),
      );

  it("还没拍过:空的,不算旧", () => {
    const db = fresh();
    try {
      expect(readPositionsBoard(db, 10_000, NOW)).toEqual({
        snapshotAt: null,
        stale: false,
        run: null,
        minUsd: 10_000,
        total: 0,
        markets: [],
        wallets: [],
        positions: [],
      });
    } finally {
      db.close();
    }
  });

  it("拍成功了但没人持仓:快照时刻取这一轮的结束时刻(和持仓榜同一条)", () => {
    const db = fresh();
    try {
      saveRun(db, NOW - 600, 3);
      const b = readPositionsBoard(db, 10_000, NOW);
      expect(b).toMatchObject({
        snapshotAt: NOW - 600,
        stale: false,
        total: 0,
      });
      // 上一轮统计不带原始报错。
      expect(b.run).not.toHaveProperty("firstError");
      expect(b.run).toMatchObject({ pool: 3, ok: 3, skippedMm: 1 });
    } finally {
      db.close();
    }
  });

  it("最新快照往前 3 小时内的行;沿用的行记着那一张;品类、白名单、评分补上;超过 3 小时标旧", () => {
    const db = fresh();
    try {
      const head = NOW - 600;
      db.prepare(
        "INSERT INTO smart_wallets (address, score, is_whitelist) VALUES (?, 82, 1), (?, 55, 0)",
      ).run(W(1), W(2));
      db.prepare(
        "INSERT INTO event_category (event_slug, category, subcategory, fetched_at) VALUES ('fed-december', 'Economy', NULL, 0)",
      ).run();
      saveRun(db, head, 2);
      insert(db, {
        wallet: W(1),
        valueUsd: 50_000,
        costUsd: 40_000,
        fetchedAt: head,
      });
      insert(db, {
        wallet: W(2),
        conditionId: CID(2),
        eventSlug: "unknown-event",
        valueUsd: 20_000,
        fetchedAt: head - 2 * 3_600,
      });
      // 比最新快照早 3 小时以上:不算
      insert(db, {
        wallet: W(3),
        valueUsd: 90_000,
        fetchedAt: head - 4 * 3_600,
      });
      // 不到这一档
      insert(db, {
        wallet: W(2),
        conditionId: CID(3),
        valueUsd: 5_000,
        fetchedAt: head,
      });

      const b = readPositionsBoard(db, 10_000, NOW);
      expect(b).toMatchObject({ snapshotAt: head, stale: false, total: 2 });
      expect(b.wallets).toEqual([
        { address: W(1), name: null, score: 82, isWhitelist: true },
        { address: W(2), name: null, score: 55, isWhitelist: false },
      ]);
      expect(b.markets.map((m) => [m.conditionId, m.category])).toEqual([
        [CID(1), "Economy"],
        [CID(2), null],
      ]);
      expect(
        b.positions.map((p) => [p.w, p.m, p.valueUsd, p.carriedAt]),
      ).toEqual([
        [0, 0, 50_000, null],
        [1, 1, 20_000, head - 2 * 3_600],
      ]);
      expect(readPositionsBoard(db, 1_000, NOW).total).toBe(3);
      expect(readPositionsBoard(db, 100_000, NOW).total).toBe(0);

      const later = readPositionsBoard(db, 10_000, head + 3 * 3_600 + 1);
      expect(later.stale).toBe(true);

      // 新快照进来:汇总跟着换(按最新快照时刻和行数记的那一份失效)。
      insert(db, {
        wallet: W(1),
        conditionId: CID(4),
        valueUsd: 30_000,
        fetchedAt: head + 3_600,
      });
      const next = readPositionsBoard(db, 10_000, head + 3_700);
      expect(next.snapshotAt).toBe(head + 3_600);
      expect(next.total).toBe(3);
      expect(next.positions.filter((p) => p.carriedAt != null)).toHaveLength(2);
    } finally {
      db.close();
    }
  });
});
