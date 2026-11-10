import { beforeEach, describe, expect, it } from "vitest";
import { openDb, type DB } from "./db";
import type { Fetcher } from "./oiSnapshot";
import { HOUR_SEC } from "./seriesRollup";
import {
  HOURLY_OI_ABORT_AFTER,
  HOURLY_OI_MAX_TRIES,
  HOURLY_OI_PER_PASS,
  HOURLY_OI_TOP,
  hourlyOiLogLine,
  resetHourlyOiState,
  runHourlyOi,
  type HourlyOiResult,
} from "./seriesOi";

// 2026-11-10 03:00:00 UTC。
const H3 = Date.UTC(2026, 10, 10, 3, 0, 0) / 1000;
const NOW = H3 + 150;

const cid = (n: number): string => `0x${n.toString(16).padStart(64, "0")}`;

function latest(
  db: DB,
  n: number,
  o: {
    rank?: number;
    seenAt?: number;
    marketId?: number | null;
    short?: boolean;
    oi?: number | null;
    oiAt?: number | null;
  } = {},
): void {
  db.prepare(
    `INSERT INTO market_latest
       (condition_id, market_id, rank, seen_at, short_window, oi, oi_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    cid(n),
    o.marketId === undefined ? n : o.marketId,
    o.rank ?? n,
    o.seenAt ?? NOW - 100,
    o.short ? 1 : 0,
    o.oi ?? null,
    o.oiAt ?? null,
  );
}

const conditionOf = (url: string): string =>
  new URL(url).searchParams.get("condition") ?? "";

/** 每个市场答它自己那一行,value = 1000 × 序号 + 0.6;可以按市场改答法。 */
function upstream(
  over: Record<string, () => Response | Promise<Response>> = {},
): { fetcher: Fetcher; urls: string[] } {
  const urls: string[] = [];
  const fetcher: Fetcher = async (url) => {
    urls.push(url);
    const c = conditionOf(url);
    if (over[c]) return over[c]();
    return Response.json({
      data: [{ condition_id: c, value: Number(BigInt(c)) * 1000 + 0.6 }],
    });
  };
  return { fetcher, urls };
}

const row = (db: DB, n: number) =>
  db
    .prepare(
      "SELECT oi, oi_at AS oiAt FROM market_latest WHERE condition_id = ?",
    )
    .get(cid(n)) as { oi: number | null; oiAt: number | null };
const bars = (db: DB) =>
  db
    .prepare(
      "SELECT market_id AS id, ts, oi, n, c FROM series_market_1h ORDER BY market_id, ts",
    )
    .all() as {
    id: number;
    ts: number;
    oi: number | null;
    n: number;
    c: number | null;
  }[];

/** 一轮;先把总表的 seen_at 刷到这一刻前不久,像行情快照每 5 分钟做的那样。 */
function pass(db: DB, fetcher: Fetcher, nowSec = NOW, perPass?: number) {
  if (nowSec !== NOW) {
    db.prepare("UPDATE market_latest SET seen_at = ? WHERE seen_at >= ?").run(
      nowSec - 100,
      NOW - 100,
    );
  }
  return runHourlyOi(db, { nowSec: () => nowSec, fetcher, perPass });
}

beforeEach(() => resetHourlyOiState());

describe("runHourlyOi", () => {
  it("读到的写进总表和这一小时的小时线", async () => {
    const db = openDb(":memory:");
    latest(db, 1);
    latest(db, 2);
    const { fetcher, urls } = upstream();
    const r = await pass(db, fetcher);

    expect(r).toMatchObject({
      hour: H3,
      top: 2,
      asked: 2,
      stored: 2,
      missing: 0,
      failed: 0,
      remaining: 0,
      gaveUp: 0,
      aborted: false,
      lastError: null,
    });
    // 总表存原值,小时线存整美元。
    expect(row(db, 1)).toEqual({ oi: 1000.6, oiAt: NOW });
    expect(row(db, 2)).toEqual({ oi: 2000.6, oiAt: NOW });
    expect(bars(db)).toEqual([
      { id: 1, ts: H3, oi: 1001, n: 0, c: null },
      { id: 2, ts: H3, oi: 2001, n: 0, c: null },
    ]);
    // 一次只问一个市场,整轮共用一个 _cb。
    expect(urls).toHaveLength(2);
    for (const u of urls) {
      expect(new URL(u).pathname).toBe("/v2/oi");
      expect(new URL(u).searchParams.get("_cb")).toBe(String(NOW));
    }
    db.close();
  });

  it("小时线那一行已经在了就只改 oi;之后卷线补别的列也不动 oi", async () => {
    const db = openDb(":memory:");
    latest(db, 1);
    db.prepare(
      "INSERT INTO series_market_1h (market_id, ts, o, h, l, c, vol, liq, spread, oi, n) VALUES (1, ?, 10, 30, 5, 20, 900, 800, 70, 55, 12)",
    ).run(H3);
    await pass(db, upstream().fetcher);
    expect(
      db.prepare("SELECT * FROM series_market_1h WHERE market_id = 1").get(),
    ).toEqual({
      market_id: 1,
      ts: H3,
      o: 10,
      h: 30,
      l: 5,
      c: 20,
      vol: 900,
      liq: 800,
      spread: 70,
      oi: 1001,
      n: 12,
    });
    db.close();
  });

  it("这一小时读过的不再问;上一小时读的要重问", async () => {
    const db = openDb(":memory:");
    latest(db, 1, { oi: 5, oiAt: H3 + 10 });
    latest(db, 2, { oi: 5, oiAt: H3 - 1 });
    const { fetcher, urls } = upstream();
    const r = await pass(db, fetcher);
    expect(urls.map(conditionOf)).toEqual([cid(2)]);
    expect(r).toMatchObject({ top: 2, asked: 1, stored: 1, remaining: 0 });
    expect(row(db, 1)).toEqual({ oi: 5, oiAt: H3 + 10 });
    db.close();
  });

  it("只读最近两轮见到的、排前 500 的、存历史的市场", async () => {
    const db = openDb(":memory:");
    latest(db, 1);
    latest(db, 2, { rank: HOURLY_OI_TOP });
    latest(db, 3, { rank: HOURLY_OI_TOP + 1 });
    // 11 分钟没再见到:掉出前 1,000 了。
    latest(db, 4, { seenAt: NOW - 661 });
    latest(db, 5, { short: true, marketId: null });
    const { fetcher, urls } = upstream();
    const r = await pass(db, fetcher);
    expect(urls.map(conditionOf).sort()).toEqual([cid(1), cid(2)]);
    expect(r.top).toBe(2);
    db.close();
  });

  it("一轮按排名从前往后问一批,剩下的留给下一轮", async () => {
    const db = openDb(":memory:");
    // 排名和序号反着来,看它确实按排名。
    for (let n = 1; n <= 7; n++) latest(db, n, { rank: 8 - n });
    const a = upstream();
    const first = await pass(db, a.fetcher, NOW, 3);
    expect(a.urls.map(conditionOf).sort()).toEqual([cid(5), cid(6), cid(7)]);
    expect(first).toMatchObject({ top: 7, asked: 3, stored: 3, remaining: 4 });

    const b = upstream();
    const second = await pass(db, b.fetcher, NOW + 300, 3);
    expect(b.urls.map(conditionOf).sort()).toEqual([cid(2), cid(3), cid(4)]);
    expect(second).toMatchObject({ asked: 3, stored: 3, remaining: 1 });

    const c = upstream();
    const third = await pass(db, c.fetcher, NOW + 600, 3);
    expect(c.urls.map(conditionOf)).toEqual([cid(1)]);
    expect(third).toMatchObject({ asked: 1, stored: 1, remaining: 0 });

    // 都读过了:这一小时不再问。
    const d = upstream();
    const fourth = await pass(db, d.fetcher, NOW + 900, 3);
    expect(d.urls).toEqual([]);
    expect(fourth).toMatchObject({ asked: 0, stored: 0, remaining: 0 });
    db.close();
  });

  it("默认一轮 60 个", async () => {
    const db = openDb(":memory:");
    for (let n = 1; n <= HOURLY_OI_PER_PASS + 5; n++) latest(db, n);
    const { fetcher, urls } = upstream();
    const r = await runHourlyOi(db, { nowSec: () => NOW, fetcher });
    expect(urls).toHaveLength(HOURLY_OI_PER_PASS);
    expect(r.remaining).toBe(5);
    db.close();
  });

  it("上游没有这个市场那一行:不写,算问过一次", async () => {
    const db = openDb(":memory:");
    latest(db, 1);
    const { fetcher } = upstream({
      // 认不出 id 时上游静默退回全站一行。
      [cid(1)]: () =>
        Response.json({ data: [{ condition_id: "GLOBAL", value: 3e8 }] }),
    });
    const r = await pass(db, fetcher);
    expect(r).toMatchObject({
      asked: 1,
      stored: 0,
      missing: 1,
      failed: 0,
      remaining: 1,
    });
    expect(row(db, 1)).toEqual({ oi: null, oiAt: null });
    expect(bars(db)).toEqual([]);
    db.close();
  });

  it("读失败的下一轮重问,一小时最多问 3 次;下一个小时重新算", async () => {
    const db = openDb(":memory:");
    latest(db, 1);
    latest(db, 2);
    let calls = 0;
    const failing = upstream({
      [cid(1)]: () => {
        calls++;
        return new Response("slow down", { status: 429 });
      },
    });
    const first = await pass(db, failing.fetcher);
    expect(first).toMatchObject({
      asked: 2,
      stored: 1,
      failed: 1,
      remaining: 1,
      gaveUp: 0,
      lastError: "oi 429",
    });
    for (let i = 1; i < HOURLY_OI_MAX_TRIES; i++) {
      await pass(db, failing.fetcher, NOW + i * 300);
    }
    expect(calls).toBe(HOURLY_OI_MAX_TRIES);

    // 问满了:这一小时不再问它,报在 gaveUp 里。
    const after = await pass(db, failing.fetcher, NOW + 1_200);
    expect(calls).toBe(HOURLY_OI_MAX_TRIES);
    expect(after).toMatchObject({ asked: 0, remaining: 1, gaveUp: 1 });
    expect(row(db, 1)).toEqual({ oi: null, oiAt: null });

    // 下一个整点小时从头算。
    const next = await pass(db, upstream().fetcher, NOW + HOUR_SEC);
    expect(next).toMatchObject({ hour: H3 + HOUR_SEC, asked: 2, stored: 2 });
    expect(row(db, 1).oiAt).toBe(NOW + HOUR_SEC);
    db.close();
  });

  it("网络错误也算失败,别的市场照常存", async () => {
    const db = openDb(":memory:");
    latest(db, 1);
    latest(db, 2);
    const { fetcher } = upstream({
      [cid(1)]: () => {
        throw new Error("fetch failed");
      },
    });
    const r = await pass(db, fetcher);
    expect(r).toMatchObject({
      stored: 1,
      failed: 1,
      lastError: "fetch failed",
    });
    expect(row(db, 2).oi).toBe(2000.6);
    db.close();
  });

  it("一轮里失败满 8 次就收手,没问到的不算问过", async () => {
    const db = openDb(":memory:");
    for (let n = 1; n <= 30; n++) latest(db, n);
    let calls = 0;
    const down: Fetcher = async () => {
      calls++;
      return new Response("", { status: 503 });
    };
    const r = await pass(db, down);
    expect(r.aborted).toBe(true);
    expect(r.failed).toBeGreaterThanOrEqual(HOURLY_OI_ABORT_AFTER);
    // 3 路并发:收手时最多还有两个已经发出去的。
    expect(calls).toBeLessThanOrEqual(HOURLY_OI_ABORT_AFTER + 2);
    expect(r.asked).toBe(calls);
    expect(r.remaining).toBe(30);

    // 没问到的下一轮照常问(上游好了)。
    const { fetcher, urls } = upstream();
    const next = await pass(db, fetcher, NOW + 300);
    expect(urls).toHaveLength(30);
    expect(next).toMatchObject({ stored: 30, remaining: 0 });
    db.close();
  });

  it("过了时间预算就不再发新请求,已经读到的照存", async () => {
    const db = openDb(":memory:");
    for (let n = 1; n <= 9; n++) latest(db, n);
    let clock = 0;
    const { fetcher, urls } = upstream();
    const slow: Fetcher = async (url) => {
      clock += 40_000;
      return fetcher(url);
    };
    const r = await runHourlyOi(db, {
      nowSec: () => NOW,
      nowMs: () => clock,
      fetcher: slow,
      budgetMs: 90_000,
    });
    // 第一批 3 个同时发出去,回来时已经过了 90 秒。
    expect(urls).toHaveLength(3);
    expect(r).toMatchObject({
      asked: 3,
      stored: 3,
      remaining: 6,
      aborted: false,
    });
    db.close();
  });

  it("跨过整点的读数记在读到它的那个小时", async () => {
    const db = openDb(":memory:");
    latest(db, 1, { seenAt: H3 + HOUR_SEC - 60 });
    let now = H3 + HOUR_SEC - 5;
    const { fetcher } = upstream();
    const r = await runHourlyOi(db, {
      nowSec: () => now,
      fetcher: async (url) => {
        now = H3 + HOUR_SEC + 3;
        return fetcher(url);
      },
    });
    expect(r.hour).toBe(H3);
    expect(row(db, 1).oiAt).toBe(H3 + HOUR_SEC + 3);
    expect(bars(db)).toEqual([
      { id: 1, ts: H3 + HOUR_SEC, oi: 1001, n: 0, c: null },
    ]);
    db.close();
  });

  it("总表是空的:什么都不问", async () => {
    const db = openDb(":memory:");
    const { fetcher, urls } = upstream();
    const r = await pass(db, fetcher);
    expect(urls).toEqual([]);
    expect(r).toMatchObject({ top: 0, asked: 0, stored: 0, remaining: 0 });
    db.close();
  });
});

describe("hourlyOiLogLine", () => {
  const base: HourlyOiResult = {
    hour: H3,
    top: 480,
    asked: 60,
    stored: 60,
    missing: 0,
    failed: 0,
    remaining: 300,
    gaveUp: 0,
    aborted: false,
    lastError: null,
    ms: 8_240,
  };

  it("普通的一轮不出日志", () => {
    expect(hourlyOiLogLine(base)).toBeNull();
    expect(hourlyOiLogLine({ ...base, asked: 0, stored: 0 })).toBeNull();
  });

  it("读完这一小时的那一轮出一行", () => {
    expect(hourlyOiLogLine({ ...base, stored: 59, remaining: 0 })).toEqual({
      level: "log",
      line: "[oi-hourly] 2026-11-10T03h: 480 / 480 markets read · this pass +59 · 8.2s",
    });
  });

  it("剩下的只有问满次数的,也算读完了", () => {
    expect(
      hourlyOiLogLine({
        ...base,
        asked: 4,
        stored: 2,
        missing: 2,
        remaining: 3,
        gaveUp: 3,
      }),
    ).toEqual({
      level: "log",
      line: "[oi-hourly] 2026-11-10T03h: 477 / 480 markets read · this pass +2 · 2 without a row · 3 given up for this hour · 8.2s",
    });
  });

  it("有失败的每一轮都出一行警告", () => {
    expect(
      hourlyOiLogLine({
        ...base,
        asked: 10,
        stored: 2,
        failed: 8,
        aborted: true,
        lastError: "oi 429",
        remaining: 358,
      }),
    ).toEqual({
      level: "warn",
      line: "[oi-hourly] 2026-11-10T03h: 122 / 480 markets read · this pass +2 · 8 failed (oi 429) · stopped early · 8.2s",
    });
  });
});
