import { describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "./db";
import { MARKET_DAILY_LAST_DAY_KEY } from "./marketDaily";
import { OI_LIST_LIMIT } from "./oiRules";
import {
  buildOiBoard,
  fetchOiValue,
  LATEST_START_SEC,
  MAX_NEG_RISK_TRIES,
  MAX_PASSES_PER_DAY,
  OI_KEEP_DAYS,
  OI_MAX_MARKETS,
  readOiRun,
  runOiSnapshot,
  selectSnapshotSet,
  shiftDay,
  WAIT_FOR_DAILY_SEC,
  type Fetcher,
} from "./oiSnapshot";

// ---- 2026-11-03 线上原样 body --------------------------------------------
// /v2/oi?condition=<A>:二元盘(gamma negRisk false,一场电竞对局),同一天先后
// 两次读数。
const A = "0xe1842742b4772501d95537dc870a6d7eae64c2d85e1d7281476f20834bc0dc5c";
const LIVE_A_FIRST = `{"data":[{"condition_id":"0xe1842742b4772501d95537dc870a6d7eae64c2d85e1d7281476f20834bc0dc5c","value":173234.92159}]}`;
const LIVE_A_LATER = `{"data":[{"condition_id":"0xe1842742b4772501d95537dc870a6d7eae64c2d85e1d7281476f20834bc0dc5c","value":172903.97159}]}`;
// /v2/oi?condition=<B>:负风险盘(gamma negRisk true,「Balance of Power」事件
// 下的一个结果)。
const B = "0x16c63b7cc37f012b9f59ee164ec03877914c701d06d48291ae8d6fc08a088b0d";
const LIVE_B = `{"data":[{"condition_id":"0x16c63b7cc37f012b9f59ee164ec03877914c701d06d48291ae8d6fc08a088b0d","value":12566476.825174}]}`;
// /v2/oi?condition=A,B(文档写的多 id 形式):两个都没回来,静默退回全站一行。
const LIVE_CSV = `{"data":[{"condition_id":"GLOBAL","value":363880056.82189345}]}`;

const C = `0x${"c".repeat(64)}`;

const D0 = Date.parse("2026-11-03T00:00:00Z") / 1000;
const at = (sec: number) => () => D0 + sec;

function daily(
  db: DB,
  day: string,
  cid: string,
  volume: number,
  title = `Market ${cid.slice(2, 5)}`,
) {
  db.prepare(
    `INSERT INTO market_daily (day, condition_id, title, slug, event_slug, category, subcategory, trades, volume_usd, wallet_count)
     VALUES (?, ?, ?, ?, ?, 'Sports', NULL, 1, ?, 1)`,
  ).run(
    day,
    cid,
    title,
    `slug-${cid.slice(2, 5)}`,
    `event-${cid.slice(2, 5)}`,
    volume,
  );
}

const dailyDone = (db: DB, day: string) =>
  db
    .prepare("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)")
    .run(MARKET_DAILY_LAST_DAY_KEY, day);

function snap(
  db: DB,
  day: string,
  cid: string,
  value: number,
  readAt: number,
  negRisk: boolean | null,
) {
  db.prepare(
    "INSERT INTO market_oi (snap_day, condition_id, value, read_at, neg_risk) VALUES (?, ?, ?, ?, ?)",
  ).run(day, cid, value, readAt, negRisk == null ? null : negRisk ? 1 : 0);
}

const flag = (db: DB, day: string, cid: string) =>
  (
    db
      .prepare(
        "SELECT neg_risk AS f FROM market_oi WHERE snap_day = ? AND condition_id = ?",
      )
      .get(day, cid) as { f: number | null } | undefined
  )?.f;

/** 数字 = 正常答这个读数;raw = 原样 body;fail = 500;没列的 = 空 data。 */
type Answer = number | "fail" | { raw: string };
function upstream(answers: Record<string, Answer>) {
  return vi.fn<Fetcher>(async (url) => {
    const cid = new URL(url).searchParams.get("condition") ?? "";
    const a = answers[cid];
    if (a === "fail") return new Response("upstream error", { status: 500 });
    if (a === undefined) return new Response(`{"data":[]}`, { status: 200 });
    if (typeof a === "object") return new Response(a.raw, { status: 200 });
    return new Response(
      JSON.stringify({ data: [{ condition_id: cid, value: a }] }),
      { status: 200 },
    );
  });
}
const noFlags = async () => ({});

/** 11-01 到 11-02 有成交的三个市场,11-03 的快照集合就是它们。 */
function world(): DB {
  const db = openDb(":memory:");
  daily(db, "2026-11-01", A, 120_000);
  daily(db, "2026-11-02", B, 900_000);
  daily(db, "2026-11-02", C, 40_000);
  return db;
}

describe("fetchOiValue", () => {
  it("asks for exactly one condition, with the pass's cache-buster", async () => {
    const fetcher = vi
      .fn<Fetcher>()
      .mockResolvedValue(new Response(LIVE_A_FIRST, { status: 200 }));
    expect(await fetchOiValue(A, "k3x9", fetcher)).toBe(173234.92159);
    const url = new URL(fetcher.mock.calls[0][0]);
    expect(url.origin + url.pathname).toBe(
      "https://data-api.polymarket.com/v2/oi",
    );
    expect(url.searchParams.getAll("condition")).toEqual([A]);
    expect(url.searchParams.get("_cb")).toBe("k3x9");
    expect([...url.searchParams.keys()].sort()).toEqual(["_cb", "condition"]);
  });

  it("the GLOBAL row is never this market's reading", async () => {
    const fetcher = vi
      .fn<Fetcher>()
      .mockResolvedValue(new Response(LIVE_CSV, { status: 200 }));
    expect(await fetchOiValue(A, "x", fetcher)).toBeNull();
  });

  it("an answer without this market's row is null", async () => {
    const fetcher = vi
      .fn<Fetcher>()
      .mockResolvedValue(new Response(LIVE_B, { status: 200 }));
    expect(await fetchOiValue(A, "x", fetcher)).toBeNull();
  });

  it("an error status throws, so the pass counts it as failed", async () => {
    const fetcher = vi
      .fn<Fetcher>()
      .mockResolvedValue(new Response("busy", { status: 429 }));
    await expect(fetchOiValue(A, "x", fetcher)).rejects.toThrow("oi 429");
  });
});

describe("selectSnapshotSet", () => {
  it("takes markets that traded in the 3 days before, biggest first", () => {
    const db = openDb(":memory:");
    daily(db, "2026-10-30", `0x${"9".repeat(64)}`, 9_999_999); // 4 天前:不算
    daily(db, "2026-10-31", C, 30_000);
    daily(db, "2026-11-01", A, 10_000);
    daily(db, "2026-11-02", A, 25_000); // A 合计 35k
    daily(db, "2026-11-02", B, 50_000);
    daily(db, "2026-11-03", `0x${"8".repeat(64)}`, 9_999_999); // 当天:不算
    expect(selectSnapshotSet(db, "2026-11-03")).toEqual([B, A, C]);
  });

  it("keeps at most OI_MAX_MARKETS, dropping the smallest", () => {
    const db = openDb(":memory:");
    const cid = (i: number) => `0x${i.toString(16).padStart(64, "0")}`;
    db.transaction(() => {
      for (let i = 0; i <= OI_MAX_MARKETS; i++) {
        daily(db, "2026-11-02", cid(i), 1_000_000 - i);
      }
    })();
    const set = selectSnapshotSet(db, "2026-11-03");
    expect(set).toHaveLength(OI_MAX_MARKETS);
    expect(set[0]).toBe(cid(0));
    expect(set).not.toContain(cid(OI_MAX_MARKETS));
  });
});

describe("runOiSnapshot", () => {
  it("waits for the previous day's trades to be aggregated, at most until 03:00 UTC", async () => {
    const db = world();
    dailyDone(db, "2026-11-01"); // 11-02 还没聚合
    const fetcher = upstream({ [A]: 1, [B]: 2, [C]: 3 });
    const early = await runOiSnapshot(db, {
      fetcher,
      fetchNegRisk: noFlags,
      nowSec: at(600),
    });
    expect(early).toMatchObject({
      ran: false,
      waiting: true,
      tooLate: false,
      day: "2026-11-03",
    });
    expect(fetcher).not.toHaveBeenCalled();
    expect(readOiRun(db)).toBeNull();

    const late = await runOiSnapshot(db, {
      fetcher,
      fetchNegRisk: noFlags,
      nowSec: at(WAIT_FOR_DAILY_SEC),
    });
    expect(late).toMatchObject({ ran: true, waiting: false, fetched: 3 });
    expect(readOiRun(db)?.waitedForDaily).toBe(false);
  });

  it("runs once the previous day is aggregated: one read per market, one cache-buster per pass", async () => {
    const db = world();
    dailyDone(db, "2026-11-02");
    const fetcher = upstream({
      [A]: { raw: LIVE_A_FIRST },
      [B]: { raw: LIVE_B },
      [C]: 40_500,
    });
    const r = await runOiSnapshot(db, {
      fetcher,
      fetchNegRisk: noFlags,
      nowSec: at(900),
    });
    expect(r).toMatchObject({
      ran: true,
      waiting: false,
      tooLate: false,
      fetched: 3,
      failed: 0,
      missing: 0,
    });
    expect(fetcher).toHaveBeenCalledTimes(3);
    const busts = new Set(
      fetcher.mock.calls.map(([u]) => new URL(u).searchParams.get("_cb")),
    );
    expect(busts.size).toBe(1);
    expect(
      db
        .prepare(
          "SELECT condition_id AS cid, value, read_at AS at FROM market_oi WHERE snap_day = ? ORDER BY cid",
        )
        .all("2026-11-03"),
    ).toEqual([
      { cid: B, value: 12566476.825174, at: D0 + 900 },
      { cid: C, value: 40_500, at: D0 + 900 },
      { cid: A, value: 173234.92159, at: D0 + 900 },
    ]);
    expect(readOiRun(db)).toMatchObject({
      day: "2026-11-03",
      startedAt: D0 + 900,
      passes: 1,
      markets: 3,
      stored: 3,
      failed: 0,
      missing: 0,
      complete: true,
      waitedForDaily: true,
      error: null,
    });

    // 同一天再来:拍完了,不再读
    const again = await runOiSnapshot(db, {
      fetcher,
      fetchNegRisk: noFlags,
      nowSec: at(1500),
    });
    expect(again.ran).toBe(false);
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it("no pass started by 06:00 UTC: skips the day so the read time doesn't drift", async () => {
    const db = world();
    dailyDone(db, "2026-11-02");
    const fetcher = upstream({ [A]: 1 });
    const r = await runOiSnapshot(db, {
      fetcher,
      fetchNegRisk: noFlags,
      nowSec: at(LATEST_START_SEC),
    });
    expect(r).toMatchObject({ ran: false, tooLate: true, waiting: false });
    expect(fetcher).not.toHaveBeenCalled();
    expect(readOiRun(db)).toBeNull();
  });

  it("retries only the failures, at most 3 passes a day, even after 06:00", async () => {
    const db = world();
    dailyDone(db, "2026-11-02");
    const fetcher = upstream({ [A]: 173_000, [B]: 12_500_000, [C]: "fail" });
    const deps = (sec: number) => ({
      fetcher,
      fetchNegRisk: noFlags,
      nowSec: at(sec),
    });

    expect(await runOiSnapshot(db, deps(900))).toMatchObject({
      ran: true,
      fetched: 2,
      failed: 1,
    });
    expect(readOiRun(db)).toMatchObject({
      passes: 1,
      stored: 2,
      failed: 1,
      complete: false,
      error: "oi 500",
    });

    // 06:10:今天已经开拍了,照样补读,只读 C
    expect(await runOiSnapshot(db, deps(LATEST_START_SEC + 600))).toMatchObject(
      { ran: true, fetched: 0, failed: 1 },
    );
    expect(fetcher).toHaveBeenCalledTimes(4);
    expect(
      new URL(fetcher.mock.calls[3][0]).searchParams.get("condition"),
    ).toBe(C);

    await runOiSnapshot(db, deps(LATEST_START_SEC + 1200));
    expect(readOiRun(db)).toMatchObject({
      passes: MAX_PASSES_PER_DAY,
      stored: 2,
      failed: 1,
      complete: true,
    });
    expect(fetcher).toHaveBeenCalledTimes(5);

    // 三轮用完:今天不再读
    expect((await runOiSnapshot(db, deps(LATEST_START_SEC + 1800))).ran).toBe(
      false,
    );
    expect(fetcher).toHaveBeenCalledTimes(5);
  });

  it("a failure that recovers on the next pass completes the day", async () => {
    const db = world();
    dailyDone(db, "2026-11-02");
    const answers: Record<string, Answer> = { [A]: 1, [B]: 2, [C]: "fail" };
    const fetcher = upstream(answers);
    await runOiSnapshot(db, {
      fetcher,
      fetchNegRisk: noFlags,
      nowSec: at(900),
    });
    answers[C] = 3;
    await runOiSnapshot(db, {
      fetcher,
      fetchNegRisk: noFlags,
      nowSec: at(1500),
    });
    expect(readOiRun(db)).toMatchObject({
      passes: 2,
      stored: 3,
      failed: 0,
      complete: true,
      error: null,
    });
  });

  it("an answer without the market's row (e.g. the GLOBAL fallback) is missing, not stored and not retried", async () => {
    const db = world();
    dailyDone(db, "2026-11-02");
    const fetcher = upstream({ [A]: 1, [B]: { raw: LIVE_CSV } }); // C:空 data
    const r = await runOiSnapshot(db, {
      fetcher,
      fetchNegRisk: noFlags,
      nowSec: at(900),
    });
    expect(r).toMatchObject({ fetched: 1, failed: 0, missing: 2 });
    expect(readOiRun(db)).toMatchObject({
      stored: 1,
      missing: 2,
      complete: true,
    });
    expect(flag(db, "2026-11-03", B)).toBeUndefined();
  });

  it("looks up neg-risk flags for new rows, then carries them forward", async () => {
    const db = world();
    dailyDone(db, "2026-11-02");
    const fetchNegRisk = vi.fn(
      async (_ids: string[]): Promise<Record<string, boolean>> => ({
        [A]: false,
        [B]: true,
      }),
    );
    const r = await runOiSnapshot(db, {
      fetcher: upstream({ [A]: 1, [B]: 2, [C]: 3 }),
      fetchNegRisk,
      nowSec: at(900),
    });
    expect(r).toMatchObject({ negRiskLooked: 3, negRiskFound: 2 });
    expect([...fetchNegRisk.mock.calls[0][0]].sort()).toEqual([A, B, C].sort());
    expect(flag(db, "2026-11-03", A)).toBe(0);
    expect(flag(db, "2026-11-03", B)).toBe(1);
    expect(flag(db, "2026-11-03", C)).toBeNull();
    expect(readOiRun(db)).toMatchObject({ negRiskTries: 1, negRiskPending: 1 });

    // 第二天:A、B 的标记直接带上,只问 C;查到后前一天那行也补上
    dailyDone(db, "2026-11-03");
    fetchNegRisk.mockResolvedValueOnce({ [C]: false });
    await runOiSnapshot(db, {
      fetcher: upstream({ [A]: 1, [B]: 2, [C]: 3 }),
      fetchNegRisk,
      nowSec: () => D0 + 86_400 + 900,
    });
    expect(fetchNegRisk).toHaveBeenCalledTimes(2);
    expect(fetchNegRisk.mock.calls[1][0]).toEqual([C]);
    expect(flag(db, "2026-11-04", A)).toBe(0);
    expect(flag(db, "2026-11-04", B)).toBe(1);
    expect(flag(db, "2026-11-04", C)).toBe(0);
    expect(flag(db, "2026-11-03", C)).toBe(0);
    expect(readOiRun(db)).toMatchObject({
      day: "2026-11-04",
      negRiskTries: 1,
      negRiskPending: 0,
    });
  });

  it("keeps looking while lookups make progress, up to the daily cap", async () => {
    const db = world();
    dailyDone(db, "2026-11-02");
    // 每轮只查到一个
    const fetchNegRisk = vi.fn(
      async (ids: string[]): Promise<Record<string, boolean>> => ({
        [ids[0]]: false,
      }),
    );
    const fetcher = upstream({ [A]: 1, [B]: 2, [C]: 3 });
    for (const sec of [900, 1500, 2100, 2700]) {
      await runOiSnapshot(db, { fetcher, fetchNegRisk, nowSec: at(sec) });
    }
    expect(fetchNegRisk).toHaveBeenCalledTimes(3);
    expect(fetchNegRisk.mock.calls.map((c) => c[0].length)).toEqual([3, 2, 1]);
    expect(readOiRun(db)).toMatchObject({ negRiskTries: 3, negRiskPending: 0 });
    expect(fetcher).toHaveBeenCalledTimes(3); // 读数只在第一轮
  });

  it("a lookup that finds nothing, or throws, stops for the day", async () => {
    for (const fetchNegRisk of [
      vi.fn(async (): Promise<Record<string, boolean>> => ({})),
      vi.fn(async (): Promise<Record<string, boolean>> => {
        throw new Error("gamma down");
      }),
    ]) {
      const db = world();
      dailyDone(db, "2026-11-02");
      const fetcher = upstream({ [A]: 1, [B]: 2, [C]: 3 });
      await runOiSnapshot(db, { fetcher, fetchNegRisk, nowSec: at(900) });
      expect(readOiRun(db)).toMatchObject({
        negRiskTries: MAX_NEG_RISK_TRIES,
        negRiskPending: 3,
      });
      await runOiSnapshot(db, { fetcher, fetchNegRisk, nowSec: at(1500) });
      expect(fetchNegRisk).toHaveBeenCalledTimes(1);
    }
  });

  it(`the day's first pass purges snapshots older than ${OI_KEEP_DAYS} days`, async () => {
    const db = world();
    dailyDone(db, "2026-11-02");
    snap(db, shiftDay("2026-11-03", -OI_KEEP_DAYS - 1), A, 1, 0, false);
    snap(db, shiftDay("2026-11-03", -OI_KEEP_DAYS), A, 1, 0, false);
    const r = await runOiSnapshot(db, {
      fetcher: upstream({ [A]: 1, [B]: 2, [C]: 3 }),
      fetchNegRisk: noFlags,
      nowSec: at(900),
    });
    expect(r.purged).toBe(1);
    expect(
      (
        db
          .prepare("SELECT DISTINCT snap_day AS d FROM market_oi ORDER BY d")
          .all() as { d: string }[]
      ).map((x) => x.d),
    ).toEqual([shiftDay("2026-11-03", -OI_KEEP_DAYS), "2026-11-03"]);
  });
});

describe("snapshot → board, end to end", () => {
  it("two days of the runner on the live bodies give one day's change", async () => {
    const db = world();
    const flags = async (): Promise<Record<string, boolean>> => ({
      [A]: false,
      [B]: true,
      [C]: false,
    });
    dailyDone(db, "2026-11-02");
    await runOiSnapshot(db, {
      fetcher: upstream({
        [A]: { raw: LIVE_A_FIRST },
        [B]: { raw: LIVE_B },
        [C]: 40_000,
      }),
      fetchNegRisk: flags,
      nowSec: at(900),
    });
    // 11-03 这一天的成交聚合在 11-04 0 点后写完,然后拍第二张
    daily(db, "2026-11-03", A, 3_000);
    daily(db, "2026-11-03", B, 900_000);
    daily(db, "2026-11-03", C, 100_000);
    dailyDone(db, "2026-11-03");
    await runOiSnapshot(db, {
      fetcher: upstream({
        [A]: { raw: LIVE_A_LATER },
        [B]: { raw: LIVE_B },
        [C]: 90_000,
      }),
      fetchNegRisk: flags,
      nowSec: () => D0 + 86_400 + 960,
    });

    const r = buildOiBoard(db, { nowSec: D0 + 86_400 + 10 * 3600 });
    expect(r).toMatchObject({
      status: "ok",
      day: "2026-11-03",
      latestSnapDay: "2026-11-04",
      startReadAt: D0 + 900,
      endReadAt: D0 + 86_400 + 960,
      windowOff: false,
      stale: false,
      volumeMissing: false,
      covered: 2,
      skippedNegRisk: 1,
      skippedUnknown: 0,
      noBaseline: 0,
    });
    expect(r.rising.map((x) => [x.conditionId, x.change, x.reading])).toEqual([
      [C, 50_000, "new_money"],
    ]);
    expect(r.busiest.map((x) => x.conditionId)).toEqual([C]);
    // 线上那个二元盘:一天里少了 $330.95,没有大额成交,不判读法
    expect(r.outflow).toBeCloseTo(172903.97159 - 173234.92159, 6);
  });
});

describe("readOiRun", () => {
  it("a missing or malformed record reads as none; bad numbers read as 0", () => {
    const db = openDb(":memory:");
    const put = (v: string) =>
      db
        .prepare("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)")
        .run("oi_snapshot", v);
    expect(readOiRun(db)).toBeNull();
    put("not json");
    expect(readOiRun(db)).toBeNull();
    put(JSON.stringify({ day: "yesterday" }));
    expect(readOiRun(db)).toBeNull();
    put(JSON.stringify({ day: "2026-11-03", passes: "x", complete: 1 }));
    expect(readOiRun(db)).toMatchObject({
      day: "2026-11-03",
      passes: 0,
      complete: false,
      error: null,
    });
  });
});

describe("buildOiBoard", () => {
  const NOW = D0 + 10 * 3600; // 11-03 10:00Z
  const S = D0 - 86_400; // 11-02 0 点
  const cid = (ch: string) => `0x${ch.repeat(64)}`;
  const NEW = cid("1"); // +80k,成交 100k → 新钱进场
  const SWAP = cid("2"); // +5k,成交 400k → 只是换手
  const OUT = cid("3"); // −70k,成交 100k → 资金撤出
  const QUIET = cid("4"); // +25k,那天没有大额成交 → 按方向记新钱进场
  const UNK = cid("5"); // 还没查到负风险标记
  const NEWBIE = cid("6"); // 前一天没有读数
  const CARRY = cid("7"); // 终点行的标记还没查,起点行查过(二元)
  const MIXED = cid("8"); // +30k,成交 100k → 两者都有

  /** 11-02 0 点后、11-03 0 点后各拍一次 → 增减覆盖 11-02 这一天。 */
  function boardWorld(endReadAt = D0 + 1200): DB {
    const db = openDb(":memory:");
    const pair = (
      c: string,
      v0: number,
      v1: number,
      nr0: boolean | null,
      nr1: boolean | null,
    ) => {
      snap(db, "2026-11-02", c, v0, S + 900, nr0);
      snap(db, "2026-11-03", c, v1, endReadAt, nr1);
    };
    pair(NEW, 100_000, 180_000, false, false);
    pair(SWAP, 500_000, 505_000, false, false);
    pair(OUT, 200_000, 130_000, false, false);
    pair(QUIET, 50_000, 75_000, false, false);
    pair(A, 173234.92159, 172903.97159, false, false); // 线上两次读数
    pair(B, 12566476.825174, 13566476.825174, true, true); // 负风险盘
    pair(UNK, 80_000, 100_000, null, null);
    pair(CARRY, 30_000, 45_000, false, null);
    pair(MIXED, 300_000, 330_000, false, false);
    snap(db, "2026-11-03", NEWBIE, 60_000, endReadAt, false);
    daily(db, "2026-11-02", NEW, 100_000);
    daily(db, "2026-11-02", SWAP, 400_000);
    daily(db, "2026-11-02", OUT, 100_000);
    daily(db, "2026-11-02", A, 3_000);
    daily(db, "2026-11-02", B, 2_000_000);
    daily(db, "2026-11-02", UNK, 5_000);
    daily(db, "2026-11-02", CARRY, 20_000);
    daily(db, "2026-11-02", MIXED, 100_000);
    daily(db, "2026-11-02", NEWBIE, 50_000);
    // QUIET 那天没有大额成交,名字取它最近一次出现的
    db.prepare(
      `INSERT INTO market_daily (day, condition_id, title, slug, event_slug, category, subcategory, trades, volume_usd, wallet_count)
       VALUES ('2026-10-31', ?, 'Quiet market', 'quiet-market', 'quiet-event', 'Politics', 'US', 1, 4000, 1)`,
    ).run(QUIET);
    return db;
  }

  it("none: no snapshot yet", () => {
    expect(buildOiBoard(openDb(":memory:"), { nowSec: NOW })).toMatchObject({
      status: "none",
      day: null,
      latestSnapDay: null,
      stale: false,
      rising: [],
      busiest: [],
    });
  });

  it("waiting: one day of snapshots; stale once the next one is overdue", () => {
    const db = openDb(":memory:");
    snap(db, "2026-11-03", A, 1, D0 + 900, false);
    expect(buildOiBoard(db, { nowSec: NOW })).toMatchObject({
      status: "waiting",
      latestSnapDay: "2026-11-03",
      stale: false,
    });
    // 11-04 02:00:今天的快照还没到时候
    expect(buildOiBoard(db, { nowSec: D0 + 86_400 + 2 * 3600 }).stale).toBe(
      false,
    );
    // 11-04 05:00:该拍了还没拍
    expect(buildOiBoard(db, { nowSec: D0 + 86_400 + 5 * 3600 }).stale).toBe(
      true,
    );
  });

  it("ok: ranks binary markets only, reads each, counts what it left out", () => {
    const r = buildOiBoard(boardWorld(), { nowSec: NOW });
    expect(r).toMatchObject({
      status: "ok",
      day: "2026-11-02",
      latestSnapDay: "2026-11-03",
      startReadAt: S + 900,
      endReadAt: D0 + 1200,
      windowOff: false,
      stale: false,
      volumeMissing: false,
      covered: 7,
      skippedNegRisk: 1,
      skippedUnknown: 1,
      noBaseline: 1,
    });
    expect(r.windowHours).toBeCloseTo(24 + 300 / 3600, 6);
    expect(r.inflow).toBeCloseTo(80_000 + 5_000 + 25_000 + 15_000 + 30_000, 6);
    expect(r.outflow).toBeCloseTo(-70_000 - 330.95, 6);
    expect(r.netChange).toBeCloseTo(r.inflow + r.outflow, 6);
    expect(r.rising.map((x) => x.conditionId)).toEqual([
      NEW,
      MIXED,
      QUIET,
      CARRY,
    ]);
    // 成交并列按 id 排
    expect(r.busiest.map((x) => x.conditionId)).toEqual([
      SWAP,
      NEW,
      OUT,
      MIXED,
      CARRY,
    ]);

    const by = new Map(
      [...r.rising, ...r.busiest].map((x) => [x.conditionId, x]),
    );
    expect(by.get(NEW)).toMatchObject({
      title: "Market 111",
      slug: "slug-111",
      eventSlug: "event-111",
      category: "Sports",
      oiStart: 100_000,
      oiEnd: 180_000,
      change: 80_000,
      changePct: 0.8,
      volumeUsd: 100_000,
      ratio: 0.8,
      reading: "new_money",
    });
    expect(by.get(SWAP)).toMatchObject({ ratio: 0.0125, reading: "turnover" });
    expect(by.get(OUT)).toMatchObject({ ratio: -0.7, reading: "outflow" });
    expect(by.get(MIXED)).toMatchObject({ ratio: 0.3, reading: "mixed" });
    expect(by.get(CARRY)).toMatchObject({ ratio: 0.75, reading: "new_money" });
    expect(by.get(QUIET)).toMatchObject({
      title: "Quiet market",
      slug: "quiet-market",
      eventSlug: "quiet-event",
      category: "Politics",
      subcategory: "US",
      // 那天聚合过,这个市场没有行:成交是 0,不是不知道
      volumeUsd: 0,
      ratio: null,
      reading: "new_money",
    });
    expect(by.has(B)).toBe(false);
    expect(by.has(UNK)).toBe(false);
    expect(by.has(NEWBIE)).toBe(false);
  });

  it("pairs the newest two consecutive days, even when a later day stands alone", () => {
    const db = openDb(":memory:");
    snap(db, "2026-10-31", NEW, 100, S - 2 * 86_400 + 900, false);
    snap(db, "2026-11-01", NEW, 20_100, S - 86_400 + 900, false);
    snap(db, "2026-11-03", NEW, 50_000, D0 + 900, false); // 11-02 缺
    const r = buildOiBoard(db, { nowSec: NOW });
    expect(r).toMatchObject({
      status: "ok",
      day: "2026-10-31",
      latestSnapDay: "2026-11-03",
      stale: true,
    });
    expect(r.rising.map((x) => x.change)).toEqual([20_000]);
  });

  it("每行带截至这一天的近 7 天:连涨几天、首尾差(第二轮 U5)", () => {
    const db = boardWorld();
    // NEW 在 10-29 … 11-01 也有读数,每天都涨;10-26 在区间外
    [
      ["2026-10-26", 1],
      ["2026-10-29", 40_000],
      ["2026-10-30", 55_000],
      ["2026-10-31", 70_000],
      ["2026-11-01", 85_000],
    ].forEach(([day, v], i) =>
      snap(db, day as string, NEW, v as number, S - (4 - i) * 86_400, false),
    );
    const r = buildOiBoard(db, { nowSec: NOW });
    const row = r.rising.find((x) => x.conditionId === NEW)!;
    expect(row.trend).toMatchObject({
      fromDay: "2026-10-27",
      toDay: "2026-11-02",
      firstSnapDay: "2026-10-29",
      lastSnapDay: "2026-11-03",
      oiFirst: 40_000,
      oiLast: 180_000,
      change: 140_000,
      measuredDays: 5,
      upDays: 5,
      downDays: 0,
      streak: 5,
      streakDir: "up",
    });
    // 只有这一对读数的行:连跌 1 天;同一行在两个视图里是同一份
    const out = r.busiest.find((x) => x.conditionId === OUT)!;
    expect(out.trend).toMatchObject({
      measuredDays: 1,
      downDays: 1,
      streak: 1,
      streakDir: "down",
      change: -70_000,
      topDay: null,
    });
    expect(r.busiest.find((x) => x.conditionId === NEW)!.trend).toEqual(
      row.trend,
    );
    // 「涨得最多」上的行当天一定记涨:大市场 $10k 也算(线取较低的那条)
    for (const x of r.rising) expect(x.trend?.streakDir).toBe("up");
  });

  it("stale when the newest pair is older than expected", () => {
    const db = boardWorld();
    expect(buildOiBoard(db, { nowSec: NOW }).stale).toBe(false);
    expect(buildOiBoard(db, { nowSec: NOW + 2 * 86_400 }).stale).toBe(true);
  });

  it("windowOff when the two reads aren't about a day apart", () => {
    const r = buildOiBoard(boardWorld(D0 + 6 * 3600 + 900), { nowSec: NOW });
    expect(r.windowHours).toBeCloseTo(30, 6);
    expect(r.windowOff).toBe(true);
  });

  it("volumeMissing before the day's trades are aggregated: no ratios, no readings, nothing busiest", () => {
    const db = openDb(":memory:");
    snap(db, "2026-11-02", NEW, 100_000, S + 900, false);
    snap(db, "2026-11-03", NEW, 180_000, D0 + 900, false);
    const r = buildOiBoard(db, { nowSec: NOW });
    expect(r.volumeMissing).toBe(true);
    expect(r.busiest).toEqual([]);
    expect(r.rising).toHaveLength(1);
    // 不知道那天成交多大,分不出新钱还是换手:不判,而不是按方向记
    expect(r.rising[0]).toMatchObject({
      change: 80_000,
      volumeUsd: null,
      ratio: null,
      reading: null,
      title: null,
    });
  });

  it(`each view stops at ${OI_LIST_LIMIT} rows`, () => {
    const db = openDb(":memory:");
    for (let i = 0; i < OI_LIST_LIMIT + 5; i++) {
      const c = `0x${i.toString(16).padStart(64, "0")}`;
      snap(db, "2026-11-02", c, 0, S + 900, false);
      snap(db, "2026-11-03", c, 20_000 + i, D0 + 900, false);
      daily(db, "2026-11-02", c, 50_000 + i);
    }
    const r = buildOiBoard(db, { nowSec: NOW });
    expect(r.rising).toHaveLength(OI_LIST_LIMIT);
    expect(r.busiest).toHaveLength(OI_LIST_LIMIT);
    expect(r.covered).toBe(OI_LIST_LIMIT + 5);
    expect(r.rising[0].change).toBe(20_000 + OI_LIST_LIMIT + 4);
  });
});
