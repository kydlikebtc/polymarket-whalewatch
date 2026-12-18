import { describe, expect, it } from "vitest";
import { openDb, type DB } from "./db";
import {
  booksByAsset,
  fillRewardsCategories,
  readRewardsBookRun,
  rewardsBooksLogLine,
  rewardsBooksNeedWarn,
  rewardsEstimateOpen,
  REWARDS_BOOK_BATCH,
  REWARDS_CHECK_KEY,
  runRewardsBooks,
} from "./rewardsBooks";
import { REWARDS_STALE_AFTER_SEC } from "./rewards";

const T0 = Date.UTC(2026, 11, 18, 17, 39, 20) / 1000;
const cid = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;
const token = (n: number) => `${n}01`;

/** n 个有奖励的市场：第 k 个每日奖励 1000 − k，竞争度 comp(k)，事件 event-⌈k/2⌉。 */
function seed(
  n: number,
  opts: {
    comp?: (k: number) => number | null;
    missed?: (k: number) => number;
  } = {},
): DB {
  const db = openDb(":memory:");
  const ins = db.prepare(
    `INSERT INTO rewards_latest (condition_id, event_slug, question, rate, max_spread, min_size,
       competitiveness, token0, token1, rank, first_seen, seen_at, missed)
     VALUES (?, ?, ?, ?, 3, 20, ?, ?, ?, ?, ?, ?, ?)`,
  );
  for (let k = 1; k <= n; k++) {
    ins.run(
      cid(k),
      `event-${Math.ceil(k / 2)}`,
      `Market ${k}?`,
      1000 - k,
      opts.comp ? opts.comp(k) : k,
      token(k),
      `${k}02`,
      k,
      T0 - 3600,
      T0,
      opts.missed ? opts.missed(k) : 0,
    );
  }
  return db;
}

/** 第 k 个市场的盘口：中间价 0.5，两边各一档、离中间价 1¢，份数随 k 涨（Q 的排名和 k 一致）。 */
const bookOf = (k: number) => ({
  market: cid(k),
  asset_id: token(k),
  bids: [{ price: "0.49", size: String(100 + k * 10) }],
  asks: [{ price: "0.51", size: String(100 + k * 10) }],
  tick_size: "0.01",
});

const tokenNum = (t: string) => Number(t.slice(0, -2));

/** 假的 POST /books：按问的 token 回盘口，顺序倒过来（和实测一样不保证顺序）。 */
function booksUpstream(
  opts: {
    skip?: (k: number) => boolean;
    oneSided?: (k: number) => boolean;
    failBatch?: number;
  } = {},
) {
  const batches: string[][] = [];
  const fetchBooks = async (tokens: string[]) => {
    batches.push(tokens);
    if (opts.failBatch === batches.length) throw new Error("books HTTP 502");
    return tokens
      .map(tokenNum)
      .filter((k) => !opts.skip?.(k))
      .map((k) => (opts.oneSided?.(k) ? { ...bookOf(k), asks: [] } : bookOf(k)))
      .reverse();
  };
  return { batches, fetchBooks };
}

const noCategories = async () => ({});
const deps = (f: ReturnType<typeof booksUpstream>) => ({
  fetchBooks: f.fetchBooks,
  lookupCategories: noCategories,
  nowSec: () => T0,
  pause: async () => {},
});

describe("booksByAsset", () => {
  it("按 asset_id 对回去，认不出的条目跳过；不是数组是 null", () => {
    const m = booksByAsset([bookOf(1), { nope: 1 }, null, bookOf(2)])!;
    expect([...m.keys()]).toEqual([token(1), token(2)]);
    expect(booksByAsset({ error: "x" })).toBeNull();
  });
});

describe("runRewardsBooks", () => {
  it("读奖励前 200 的市场，一批 50 个；顺序乱了也对得上，写进 book_* 几列", async () => {
    const db = seed(230);
    const up = booksUpstream();
    const run = await runRewardsBooks(db, deps(up));
    expect(up.batches.map((b) => b.length)).toEqual([50, 50, 50, 50]);
    expect(up.batches[0][0]).toBe(token(1));
    expect(run.asked).toBe(200);
    expect(run.read).toBe(200);
    expect(run.scored).toBe(200);
    expect(run.failed).toBe(0);
    const r = db
      .prepare(
        "SELECT book_at, book_mid, book_q1, book_q2, book_q FROM rewards_latest WHERE condition_id = ?",
      )
      .get(cid(7)) as Record<string, number>;
    const q = (4 / 9) * (100 + 70);
    expect(r.book_at).toBe(T0);
    expect(r.book_mid).toBeCloseTo(0.5, 10);
    expect(r.book_q1).toBeCloseTo(q, 6);
    expect(r.book_q2).toBeCloseTo(q, 6);
    expect(r.book_q).toBeCloseTo(q, 6);
    // 第 201 个起不读
    const after = db
      .prepare("SELECT book_at FROM rewards_latest WHERE condition_id = ?")
      .get(cid(201)) as { book_at: number | null };
    expect(after.book_at).toBeNull();
  });

  it("上一轮完整的读数里没出现的市场不读", async () => {
    const db = seed(10, { missed: (k) => (k === 3 ? 1 : 0) });
    const up = booksUpstream();
    const run = await runRewardsBooks(db, deps(up));
    expect(run.asked).toBe(9);
    expect(up.batches[0]).not.toContain(token(3));
  });

  it("没回来的算没读到，一边没挂单的照写时刻、分是空的", async () => {
    const db = seed(40);
    const up = booksUpstream({
      skip: (k) => k === 5,
      oneSided: (k) => k === 6,
    });
    const run = await runRewardsBooks(db, deps(up));
    expect(run.failed).toBe(1);
    expect(run.noMid).toBe(1);
    expect(run.read).toBe(39);
    expect(run.scored).toBe(38);
    const one = db
      .prepare(
        "SELECT book_at, book_mid, book_q FROM rewards_latest WHERE condition_id = ?",
      )
      .get(cid(6)) as Record<string, number | null>;
    expect(one).toEqual({ book_at: T0, book_mid: null, book_q: null });
    const none = db
      .prepare("SELECT book_at FROM rewards_latest WHERE condition_id = ?")
      .get(cid(5)) as { book_at: number | null };
    expect(none.book_at).toBeNull();
  });

  it("一批出错：那一批算没读到、记下报错，别的照写", async () => {
    const db = seed(120);
    const up = booksUpstream({ failBatch: 2 });
    const run = await runRewardsBooks(db, deps(up));
    expect(run.failed).toBe(REWARDS_BOOK_BATCH);
    expect(run.read).toBe(70);
    expect(run.error).toBe("books HTTP 502");
    expect(rewardsBooksNeedWarn(run)).toBe(true);
  });

  it("排名相关：前 100 个里两样都有读数的；排名一致、够 30 个就过", async () => {
    const db = seed(150);
    const run = await runRewardsBooks(db, deps(booksUpstream()));
    expect(run.top).toBe(100);
    expect(run.n).toBe(100);
    expect(run.rho).toBe(1);
    expect(run.passed).toBe(true);
    expect(rewardsEstimateOpen(run, T0)).toBe(true);
  });

  it("排名反着来、或者不够 30 个：不过", async () => {
    const reversed = seed(60, { comp: (k) => 1000 - k });
    const r1 = await runRewardsBooks(reversed, deps(booksUpstream()));
    expect(r1.rho).toBe(-1);
    expect(r1.passed).toBe(false);

    // 上游竞争度大多是空的：只有 20 个能比
    const sparse = seed(60, { comp: (k) => (k <= 20 ? k : null) });
    const r2 = await runRewardsBooks(sparse, deps(booksUpstream()));
    expect(r2.n).toBe(20);
    expect(r2.rho).toBe(1);
    expect(r2.passed).toBe(false);
  });

  it("记进 config，读得回来；过了门槛但读数旧了也不显示估算", async () => {
    const db = seed(50);
    const run = await runRewardsBooks(db, deps(booksUpstream()));
    expect(readRewardsBookRun(db)).toEqual(run);
    expect(run.passed).toBe(true);
    expect(rewardsEstimateOpen(run, T0 + REWARDS_STALE_AFTER_SEC)).toBe(true);
    expect(rewardsEstimateOpen(run, T0 + REWARDS_STALE_AFTER_SEC + 1)).toBe(
      false,
    );
    expect(rewardsEstimateOpen(null, T0)).toBe(false);
    db.prepare("UPDATE config SET value = ? WHERE key = ?").run(
      "not json",
      REWARDS_CHECK_KEY,
    );
    expect(readRewardsBookRun(db)).toBeNull();
  });

  it("日志一行写清读了多少、相关多少、估算显不显示", async () => {
    const db = seed(50);
    const run = await runRewardsBooks(db, deps(booksUpstream()));
    expect(rewardsBooksNeedWarn(run)).toBe(false);
    expect(rewardsBooksLogLine(run)).toBe(
      `[rewards] books 50/50 read (0 one-sided, 0 missing) in ${run.ms} ms; ` +
        "rank correlation 1.000 on 50 markets → estimate shown; categories 0/25",
    );
  });
});

describe("fillRewardsCategories", () => {
  it("只问分类缓存里还没有的事件，按名次从前往后，最多 limit 个", async () => {
    const db = seed(10); // 事件 event-1 … event-5
    db.prepare(
      "INSERT INTO event_category (event_slug, category, subcategory, fetched_at) VALUES (?, ?, ?, ?)",
    ).run("event-1", "Sports", "", T0);
    const asked: string[][] = [];
    const lookup = async (_db: DB, slugs: string[]) => {
      asked.push(slugs);
      return Object.fromEntries(
        slugs.map((s) => [s, { category: s === "event-3" ? "" : "Politics" }]),
      );
    };
    const r = await fillRewardsCategories(db, { limit: 3, lookup });
    expect(asked).toEqual([["event-2", "event-3", "event-4"]]);
    expect(r).toEqual({ asked: 3, learned: 2 });
  });

  it("都有了就不问", async () => {
    const db = seed(2);
    db.prepare(
      "INSERT INTO event_category (event_slug, category, subcategory, fetched_at) VALUES (?, ?, ?, ?)",
    ).run("event-1", "Sports", "", T0);
    let calls = 0;
    const r = await fillRewardsCategories(db, {
      lookup: async () => {
        calls += 1;
        return {};
      },
    });
    expect(r).toEqual({ asked: 0, learned: 0 });
    expect(calls).toBe(0);
  });
});
