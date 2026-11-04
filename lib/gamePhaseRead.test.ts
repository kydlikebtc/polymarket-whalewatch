import { describe, it, expect } from "vitest";
import Database from "better-sqlite3";
import { openDb, type DB } from "./db";
import {
  categoriesForChunked,
  gamePhaseFromMeta,
  readGamePhases,
} from "./gamePhaseRead";

const KICKOFF = Date.UTC(2026, 10, 4, 19, 0) / 1000; // 2026-11-04 19:00 UTC

function putMeta(db: DB, cid: string, fields: Record<string, unknown>) {
  db.prepare(
    "INSERT OR REPLACE INTO market_meta (condition_id, meta_json, fetched_at) VALUES (?, ?, ?)",
  ).run(cid, JSON.stringify({ conditionId: cid, v: 4, ...fields }), 1);
}

function putCat(db: DB, slug: string, category: string, sub = "") {
  db.prepare(
    "INSERT OR REPLACE INTO event_category (event_slug, category, subcategory, fetched_at) VALUES (?, ?, ?, ?)",
  ).run(slug, category, sub, 1);
}

function seed(): DB {
  const db = openDb(":memory:");
  // NBA 一场:gamma 原样格式(空格分隔、+00 结尾)。
  putMeta(db, "0xnba", {
    gameStartTime: "2026-11-04 19:00:00+00",
    feeType: "sports_fees_v2",
  });
  putCat(db, "nba-lal-bos", "Sports", "NBA");
  // 带 gameStartTime 的非体育窗口盘:不标。
  putMeta(db, "0xwin", {
    gameStartTime: "2026-11-04 19:00:00+00",
    feeType: "crypto_fees_v2",
  });
  putCat(db, "btc-window", "Crypto", "Bitcoin");
  // 冠军盘:只有 eventStartTime,不退过去。
  putMeta(db, "0xfut", {
    gameStartTime: null,
    eventStartTime: "2026-10-21T23:00:00Z",
    feeType: "sports_fees_v2",
  });
  putCat(db, "nba-champion", "Sports", "NBA");
  // 分类没缓存,但费率类型是体育。
  putMeta(db, "0xfee", {
    gameStartTime: "2026-11-04 19:00:00+00",
    feeType: "sports_fees_v2",
  });
  // META_V 4 之前存的已结算市场:没有开赛时刻这个键。
  db.prepare(
    "INSERT INTO market_meta (condition_id, meta_json, fetched_at) VALUES (?, ?, ?)",
  ).run(
    "0xold",
    JSON.stringify({ conditionId: "0xold", v: 3, closed: true }),
    1,
  );
  putCat(db, "old-game", "Sports", "Soccer");
  // 坏行:不是 JSON。
  db.prepare(
    "INSERT INTO market_meta (condition_id, meta_json, fetched_at) VALUES (?, ?, ?)",
  ).run("0xbad", "{not json", 1);
  putCat(db, "bad-game", "Sports");
  return db;
}

describe("readGamePhases —— 只读本地缓存", () => {
  it("体育市场按时刻分赛前 / 赛中,结果与输入一一对应", () => {
    const db = seed();
    const got = readGamePhases(db, [
      { conditionId: "0xnba", eventSlug: "nba-lal-bos", ts: KICKOFF - 600 },
      { conditionId: "0xnba", eventSlug: "nba-lal-bos", ts: KICKOFF + 600 },
      { conditionId: "0xnba", eventSlug: "nba-lal-bos", ts: KICKOFF },
    ]);
    expect(got).toEqual([
      { phase: "pregame", startTs: KICKOFF },
      { phase: "inplay", startTs: KICKOFF },
      { phase: "inplay", startTs: KICKOFF },
    ]);
    db.close();
  });

  it("带 gameStartTime 的非体育市场不标", () => {
    const db = seed();
    expect(
      readGamePhases(db, [
        { conditionId: "0xwin", eventSlug: "btc-window", ts: KICKOFF },
      ]),
    ).toEqual([null]);
    db.close();
  });

  it("只有 eventStartTime 的长期盘不退过去(否则整季都成了赛中)", () => {
    const db = seed();
    expect(
      readGamePhases(db, [
        { conditionId: "0xfut", eventSlug: "nba-champion", ts: KICKOFF },
      ]),
    ).toEqual([null]);
    db.close();
  });

  it("分类没缓存时认 gamma 的体育费率", () => {
    const db = seed();
    expect(
      readGamePhases(db, [
        { conditionId: "0xfee", eventSlug: "never-seen", ts: KICKOFF - 60 },
      ]),
    ).toEqual([{ phase: "pregame", startTs: KICKOFF }]);
    db.close();
  });

  it("没缓存、缓存太老、坏行、没有 conditionId:各自 null,不连累别的行", () => {
    const db = seed();
    const got = readGamePhases(db, [
      { conditionId: "0xmissing", eventSlug: "nba-lal-bos", ts: KICKOFF },
      { conditionId: "0xold", eventSlug: "old-game", ts: KICKOFF },
      { conditionId: "0xbad", eventSlug: "bad-game", ts: KICKOFF },
      { conditionId: null, eventSlug: "nba-lal-bos", ts: KICKOFF },
      { conditionId: "0xnba", eventSlug: "nba-lal-bos", ts: KICKOFF + 1 },
    ]);
    expect(got.slice(0, 4)).toEqual([null, null, null, null]);
    expect(got[4]).toEqual({ phase: "inplay", startTs: KICKOFF });
    db.close();
  });

  it("调用方传进来的分类优先(扫描器已经查过)", () => {
    const db = seed();
    // 本地表说是 Crypto,调用方手里的分类说是体育:用调用方的。
    expect(
      readGamePhases(
        db,
        [{ conditionId: "0xwin", eventSlug: "btc-window", ts: KICKOFF }],
        { cats: { "btc-window": { category: "Sports", subcategory: null } } },
      ),
    ).toEqual([{ phase: "inplay", startTs: KICKOFF }]);
    db.close();
  });

  it("冷库(只读打开、还没建表):整批 null,不抛错", () => {
    const db = new Database(":memory:") as unknown as DB;
    expect(
      readGamePhases(db, [
        { conditionId: "0xnba", eventSlug: "nba-lal-bos", ts: KICKOFF },
      ]),
    ).toEqual([null]);
    expect(readGamePhases(db, [])).toEqual([]);
    db.close();
  });
});

describe("gamePhaseFromMeta —— 告警循环手里已有市场资料时", () => {
  it("同一套口径:体育 + gameStartTime 才判", () => {
    const meta = {
      gameStartTime: "2026-11-04 19:00:00+00",
      feeType: null,
    };
    const nba = { category: "Sports", subcategory: "NBA" };
    expect(gamePhaseFromMeta(meta, nba, KICKOFF - 1)).toEqual({
      phase: "pregame",
      startTs: KICKOFF,
    });
    expect(gamePhaseFromMeta(meta, undefined, KICKOFF)).toBeNull();
    expect(
      gamePhaseFromMeta({ ...meta, gameStartTime: null }, nba, KICKOFF),
    ).toBeNull();
    expect(gamePhaseFromMeta(undefined, nba, KICKOFF)).toBeNull();
  });
});

describe("categoriesForChunked", () => {
  it("超过一批的 slug 也全部查到", () => {
    const db = openDb(":memory:");
    const slugs = Array.from({ length: 1900 }, (_, i) => `ev-${i}`);
    const ins = db.prepare(
      "INSERT INTO event_category (event_slug, category, subcategory, fetched_at) VALUES (?, 'Sports', '', 1)",
    );
    for (const s of slugs) ins.run(s);
    const got = categoriesForChunked(db, [...slugs, null, "", "ev-1"]);
    expect(Object.keys(got)).toHaveLength(1900);
    expect(got["ev-1899"]).toEqual({ category: "Sports", subcategory: null });
    db.close();
  });
});
