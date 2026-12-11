import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CHEAP_MIN_TOKENS,
  CHEAP_ROW_MAX_AGE_SEC,
  CHEAP_STALE_AFTER_SEC,
  cheapCandidates,
  cheapPositionsUrl,
  fetchCheapBook,
  isCheapPosition,
  maybeRunCheapPass,
  readCheapBoard,
  readCheapRun,
  runCheapPass,
  type CheapBook,
} from "./cheapPositions";
import { openDb, type DB } from "./db";
import { parsePositions, type SmartPosition } from "./smartPositions";

// 低价埋伏(下一轮脑暴 W6):按均价从低到高取的那一遍、存表、读表。上游是假的(一页一页的
// v2 响应);钱包和市场都是编的。

const NOW = 1_797_000_000; // 2026-12-11 前后
const addr = (k: number) => `0x${k.toString(16).padStart(40, "0")}`;
const cid = (k: number) => `0x${k.toString(16).padStart(64, "0")}`;

afterEach(() => {
  vi.restoreAllMocks();
});

/** /v2/positions 的一行(只放本站读的字段)。 */
function raw(over: Record<string, unknown>): Record<string, unknown> {
  return {
    condition_id: cid(1),
    outcome_index: 0,
    outcome: "Yes",
    title: "Will Gavin Newsom win the 2028 Democratic presidential nomination?",
    slug: "will-gavin-newsom-win-the-2028-democratic-presidential-nomination",
    event_slug: "democratic-presidential-nominee-2028",
    event_title: "Democratic Presidential Nominee 2028",
    group_item_title: "Gavin Newsom",
    end_date: "2028-11-07",
    name: "Longshot",
    current_size: 40_000,
    avg_price: 0.03,
    entry_cost_usdc: 1_200,
    current_price: 0.05,
    current_value: 2_000,
    first_entry_at: NOW - 20 * 86_400,
    last_event_at: NOW - 86_400,
    status: "OPEN",
    redeemable: false,
    mergeable: false,
    ...over,
  };
}

const page = (rows: unknown[], next: string | null = null) => ({
  data: rows,
  pagination: { next_cursor: next, has_more: next != null },
});

describe("parsePositions 读事件名和档名", () => {
  it("12-04 起的行带 event_title / group_item_title;没有的读成空串", () => {
    const [a, b] = parsePositions(addr(1), [
      raw({}),
      raw({
        condition_id: cid(2),
        event_title: undefined,
        group_item_title: null,
      }),
    ]);
    expect(a.eventTitle).toBe("Democratic Presidential Nominee 2028");
    expect(a.groupItemTitle).toBe("Gavin Newsom");
    expect(b.eventTitle).toBe("");
    expect(b.groupItemTitle).toBe("");
  });
});

describe("isCheapPosition", () => {
  const p = (size: number, costUsd: number): SmartPosition =>
    ({ size, costUsd }) as SmartPosition;
  it("均价 ≤ 5¢ 且成本不小于最低一档($500)才算", () => {
    expect(isCheapPosition(p(10_000, 500))).toBe(true); // 正好 5¢、正好 $500
    expect(isCheapPosition(p(10_000, 499))).toBe(false); // 成本不够
    expect(isCheapPosition(p(9_000, 500))).toBe(false); // 5.6¢
    expect(isCheapPosition(p(0, 0))).toBe(false);
  });
  it("请求里让上游先筛掉不到 10,000 股的仓", () => {
    expect(CHEAP_MIN_TOKENS).toBe(10_000);
    const u = new URL(cheapPositionsUrl(addr(1), null, "cb"));
    expect(u.pathname).toBe("/v2/positions");
    expect(Object.fromEntries(u.searchParams)).toMatchObject({
      user: addr(1),
      status: "OPEN",
      filter_type: "TOKENS",
      filter_amount: "10000",
      sort_by: "AVG_PRICE",
      sort_direction: "ASC",
      limit: "200",
    });
    const next = new URL(cheapPositionsUrl(addr(1), "c2", "cb"));
    expect(next.searchParams.get("cursor")).toBe("c2");
  });
});

describe("fetchCheapBook", () => {
  it("一页里读到均价超过 5¢ 的行就停;只留低价、过了成本下限、没结算的仓", async () => {
    const fetchPage = vi.fn(async () =>
      page(
        [
          raw({ condition_id: cid(1), avg_price: 0, entry_cost_usdc: 0 }), // 零成本(转入)
          raw({ condition_id: cid(2), avg_price: 0.01 }),
          raw({ condition_id: cid(3), redeemable: true, avg_price: 0.02 }), // 已结算
          raw({
            condition_id: cid(4),
            avg_price: 0.05,
            current_size: 10_000,
            entry_cost_usdc: 500,
          }),
          raw({ condition_id: cid(5), avg_price: 0.2, entry_cost_usdc: 8_000 }),
        ],
        "more",
      ),
    );
    const book = await fetchCheapBook(addr(1), "cb", fetchPage);
    expect(fetchPage).toHaveBeenCalledTimes(1);
    expect(book.positions.map((p) => p.conditionId)).toEqual([cid(2), cid(4)]);
    expect(book.rawAvgs).toEqual([0, 0.01, 0.02, 0.05, 0.2]);
    expect(book).toMatchObject({ pages: 1, truncated: false });
  });

  it("整页都还低价就翻页,最多三页;读满还没到头记「只取了一部分」", async () => {
    let n = 0;
    const fetchPage = vi.fn(async (url: string) => {
      n++;
      const cursor = new URL(url).searchParams.get("cursor");
      expect(cursor).toBe(n === 1 ? null : `c${n}`);
      return page(
        [raw({ condition_id: cid(n), avg_price: 0.01 })],
        `c${n + 1}`,
      );
    });
    const book = await fetchCheapBook(addr(1), "cb", fetchPage);
    expect(fetchPage).toHaveBeenCalledTimes(3);
    expect(book.positions).toHaveLength(3);
    expect(book).toMatchObject({ pages: 3, truncated: true });
  });

  it("上游没有下一页就是读完了", async () => {
    const book = await fetchCheapBook(addr(1), "cb", async () =>
      page([raw({})]),
    );
    expect(book).toMatchObject({ pages: 1, truncated: false });
    expect(book.positions).toHaveLength(1);
  });
});

describe("runCheapPass / maybeRunCheapPass", () => {
  const W1 = addr(1);
  const W2 = addr(2); // 这一遍取不到:留上一遍的行
  const W3 = addr(3); // 做市:不问
  const W5 = addr(5); // 已离开池子:行删掉

  function seed(): DB {
    const db = openDb(":memory:");
    const sw = db.prepare(
      "INSERT INTO smart_wallets (address, score, is_whitelist) VALUES (?, ?, ?)",
    );
    sw.run(W1, 80, 1);
    sw.run(W2, 60, 0);
    sw.run(W3, 50, 0);
    db.prepare(
      "INSERT INTO wallet_stats (wallet, markets_traded) VALUES (?, ?)",
    ).run(W3, 1500);
    const old = db.prepare(
      `INSERT INTO smart_cheap_positions (wallet, condition_id, outcome_index, outcome, title, size, cost_usd, value_usd, fetched_at)
       VALUES (?, ?, 0, 'Yes', 'old', 20000, 600, 400, ?)`,
    );
    old.run(W1, cid(9), NOW - 3 * 3600);
    old.run(W2, cid(9), NOW - 3 * 3600);
    old.run(W5, cid(9), NOW - 3 * 3600);
    return db;
  }

  const book = (positions: SmartPosition[], truncated = false): CheapBook => ({
    positions,
    rawAvgs: [],
    pages: 1,
    truncated,
  });

  it("池子里非做市钱包各问一次;取到的整本替换,取不到的留着;离池的删掉;记下这一遍", async () => {
    const db = seed();
    const fetchBook = vi.fn(async (wallet: string) => {
      if (wallet === W2) throw new Error("cheapPositions 429");
      return book(
        parsePositions(wallet, [
          raw({}),
          raw({ condition_id: cid(2), outcome_index: 1, outcome: "No" }),
        ]),
        true,
      );
    });
    const run = await runCheapPass(db, { fetchBook, nowSec: () => NOW });
    expect(fetchBook.mock.calls.map((c) => c[0]).sort()).toEqual([W1, W2]);
    expect(run).toEqual({
      startedAt: NOW,
      finishedAt: NOW,
      pool: 2,
      skippedMm: 1,
      ok: 1,
      failed: 1,
      truncated: 1,
      rows: 2,
      firstError: "cheapPositions 429",
    });
    expect(readCheapRun(db)).toEqual(run);
    const rows = db
      .prepare(
        "SELECT wallet, condition_id AS c, event_title AS e, group_item_title AS g, fetched_at AS at FROM smart_cheap_positions ORDER BY wallet, c",
      )
      .all();
    expect(rows).toEqual([
      {
        wallet: W1,
        c: cid(1),
        e: "Democratic Presidential Nominee 2028",
        g: "Gavin Newsom",
        at: NOW,
      },
      {
        wallet: W1,
        c: cid(2),
        e: "Democratic Presidential Nominee 2028",
        g: "Gavin Newsom",
        at: NOW,
      },
      { wallet: W2, c: cid(9), e: null, g: null, at: NOW - 3 * 3600 },
    ]);
    db.close();
  });

  it("离上一遍开始不满 3 小时差 5 分钟不取;整遍失败 30 分钟后重试", async () => {
    const db = seed();
    const ok = vi.fn(async () => book([]));
    expect(
      await maybeRunCheapPass(db, { fetchBook: ok, nowSec: () => NOW }),
    ).not.toBeNull();
    expect(
      await maybeRunCheapPass(db, {
        fetchBook: ok,
        nowSec: () => NOW + 2 * 3600,
      }),
    ).toBeNull();
    expect(
      await maybeRunCheapPass(db, {
        fetchBook: ok,
        nowSec: () => NOW + 3 * 3600 - 300,
      }),
    ).not.toBeNull();
    const bad = vi.fn(async () => {
      throw new Error("down");
    });
    const t0 = NOW + 6 * 3600;
    expect(
      (await maybeRunCheapPass(db, { fetchBook: bad, nowSec: () => t0 }))?.ok,
    ).toBe(0);
    expect(
      await maybeRunCheapPass(db, {
        fetchBook: bad,
        nowSec: () => t0 + 29 * 60,
      }),
    ).toBeNull();
    expect(
      await maybeRunCheapPass(db, {
        fetchBook: bad,
        nowSec: () => t0 + 30 * 60,
      }),
    ).not.toBeNull();
    db.close();
  });
});

describe("readCheapBoard", () => {
  function seed(): DB {
    const db = openDb(":memory:");
    const ins = db.prepare(
      `INSERT INTO smart_cheap_positions (wallet, condition_id, outcome_index, outcome, title, slug, event_slug, event_title, group_item_title, size, cost_usd, cur_price, value_usd, first_entry_at, fetched_at)
       VALUES (?, ?, 0, 'Yes', ?, 's', 'ev', ?, ?, ?, ?, 0.04, ?, ?, ?)`,
    );
    // wallet, market, title, eventTitle, item, size, cost, value, firstEntry, at
    ins.run(
      addr(1),
      cid(1),
      "Will A win?",
      "Who wins?",
      "A",
      100_000,
      3_000,
      4_000,
      NOW - 86_400,
      NOW,
    );
    ins.run(
      addr(2),
      cid(2),
      "Single market?",
      "Single market?",
      "",
      30_000,
      900,
      1_200,
      NOW - 86_400,
      NOW,
    );
    ins.run(
      addr(3),
      cid(3),
      "Carried?",
      "",
      "",
      20_000,
      600,
      800,
      null,
      NOW - 3 * 3600,
    ); // 沿用上一遍
    ins.run(
      addr(4),
      cid(4),
      "Too old?",
      "",
      "",
      20_000,
      700,
      800,
      null,
      NOW - CHEAP_ROW_MAX_AGE_SEC - 60,
    ); // 太旧,不算
    return db;
  }

  it("按成本从大到小;下限按成本;沿用的行标出来;太旧的不算;带事件名和档名", () => {
    const db = seed();
    const all = readCheapBoard(db, 500, NOW + 60);
    expect(all.snapshotAt).toBe(NOW);
    expect(all.stale).toBe(false);
    expect(all.total).toBe(3);
    expect(all.minUsd).toBe(500);
    expect(all.positions.map((p) => all.markets[p.m].conditionId)).toEqual([
      cid(1),
      cid(2),
      cid(3),
    ]);
    expect(all.positions.map((p) => p.carriedAt)).toEqual([
      null,
      null,
      NOW - 3 * 3600,
    ]);
    expect(all.positions.every((p) => p.otherUsd == null && !p.hedged)).toBe(
      true,
    );
    expect(all.markets[0]).toMatchObject({
      eventTitle: "Who wins?",
      groupItemTitle: "A",
    });
    const big = readCheapBoard(db, 2_000, NOW + 60);
    expect(big.total).toBe(1);
    expect(readCheapBoard(db, 500, NOW + CHEAP_STALE_AFTER_SEC + 1).stale).toBe(
      true,
    );
    db.close();
  });

  it("从没取过:snapshotAt null、run null", () => {
    const db = openDb(":memory:");
    expect(readCheapBoard(db, 500, NOW)).toMatchObject({
      snapshotAt: null,
      stale: false,
      run: null,
      total: 0,
      positions: [],
    });
    db.close();
  });

  it("cheapCandidates:金额就是成本,另一边不读", () => {
    const [c] = cheapCandidates([
      {
        costUsd: 900,
        valueUsd: 5_000,
        wallet: addr(1),
        conditionId: cid(1),
        outcomeIndex: 0,
      } as never,
    ]);
    expect(c).toMatchObject({ stakeUsd: 900, otherUsd: null, hedged: false });
  });
});
