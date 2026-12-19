import { describe, expect, it } from "vitest";
import { openDb } from "../db";
import type { PerpsFetcher } from "./client";
import {
  PERPS_BACKOFF_MAX_SEC,
  PERPS_FUNDING_RETRY_SEC,
  PerpsCollector,
  readPerpsRun,
  spacedFetcher,
} from "./loop";
import { readSeriesStatus } from "../seriesStatus";
import { perpsLine } from "../../app/manage/seriesView";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });
const T0 = 1_797_465_600; // 2026-12-17 00:00 UTC

function fake(opts: { down?: boolean; rateLimit?: () => boolean } = {}) {
  const calls: string[] = [];
  let mark = 100;
  const fetcher: PerpsFetcher = async (u) => {
    calls.push(u);
    if (opts.down) throw new Error("ECONNREFUSED");
    if (opts.rateLimit?.())
      return new Response("{}", {
        status: 429,
        headers: { "retry-after": "1" },
      });
    const url = new URL(u);
    const route = url.pathname.split("/").pop();
    if (route === "tickers") {
      mark += 1;
      return json([
        {
          instrument_id: 1,
          symbol: "BTC-USD",
          mark_price: String(mark),
          open_interest: "2",
          long_count: 5,
          short_count: 3,
          funding_rate: "0.0001",
        },
        {
          instrument_id: 2,
          symbol: "ETH-USD",
          mark_price: "10",
          open_interest: null,
        },
      ]);
    }
    if (route === "largest-positions") {
      const id = Number(url.searchParams.get("instrument_id"));
      return json({
        instrument_id: id,
        symbol: "X",
        timestamp: 1,
        total: 2,
        entries: [
          {
            rank: 1,
            account: `0xA${id}`,
            side: "long",
            size: "3",
            entry_price: "1",
            notional: "300",
            unrealized_pnl: "5",
            leverage: "10",
          },
          {
            rank: 2,
            account: `0xB${id}`,
            side: "short",
            size: "-1",
            notional: "100",
          },
        ],
      });
    }
    if (route === "exchange-stats")
      return json({ volume: "100", open_interest: "50", fees: "1.5" });
    // T27：三个按文档写的接口（字段照 docs.polymarket.com 的说明）。
    if (route === "instruments")
      return json([
        {
          instrument_id: 1,
          symbol: "BTC-USD",
          category: "crypto",
          base_asset: "BTC",
          funding_interval: "1h",
          max_leverage: 50,
          risk_tiers: [
            { lower_bound: "1000000", max_leverage: 20 },
            { lower_bound: "0", max_leverage: 50 },
          ],
          isolated_only: false,
          close_only: false,
        },
        { instrument_id: 2, symbol: "ETH-USD", category: "crypto" },
        {
          instrument_id: 9,
          symbol: "OLD-USD",
          settlement: { price: "1" },
        },
      ]);
    if (route === "statistics")
      return json([
        { instrument_id: 1, volume: "123456.5", open_price: "95" },
        { instrument_id: 2, volume: "10", open_price: "0" },
      ]);
    if (route === "leaderboard")
      return json({ window: "week", sort_by: "pnl", total: 4321, entries: [] });
    return json({}, 404);
  };
  return { calls, fetcher };
}

const clockAt = () => {
  let ms = T0 * 1000 + 20_000;
  return {
    now: () => ms,
    set: (sec: number) => (ms = sec * 1000),
    add: (sec: number) => (ms += sec * 1000),
  };
};

const n = (db: ReturnType<typeof openDb>, t: string) =>
  (db.prepare(`SELECT COUNT(*) n FROM ${t}`).get() as { n: number }).n;

describe("PerpsCollector", () => {
  it("每分钟：最新行情 + 分钟行；整点后汇总上一小时；昨天的全站统计只读一次", async () => {
    const db = openDb(":memory:");
    const c = clockAt();
    const { calls, fetcher } = fake();
    const col = new PerpsCollector(db, { fetcher, gapMs: 0, clockMs: c.now });
    for (let i = 0; i < 61; i++) {
      await col.tick();
      c.add(60);
    }
    expect(n(db, "perps_instruments")).toBe(2);
    expect(n(db, "perps_series_1m")).toBe(122);
    expect(calls.filter((u) => u.includes("exchange-stats"))).toHaveLength(1);
    const stat = db.prepare("SELECT * FROM perps_stats_day").get() as Record<
      string,
      unknown
    >;
    expect(stat).toMatchObject({
      day: "2026-12-16",
      volume: 100,
      open_interest: 50,
      fees: 1.5,
    });
    // 已过整点:第 0 小时的分钟行汇总进小时表
    const h = db
      .prepare("SELECT * FROM perps_series_1h WHERE instrument_id = 1")
      .get() as Record<string, number>;
    expect(h).toMatchObject({
      hour: T0,
      minutes: 60,
      mark_open: 101,
      mark_close: 160,
      mark_high: 160,
      mark_low: 101,
      oi_usd: 320,
      funding_rate: 0.0001,
    });
    const eth = db
      .prepare(
        "SELECT oi_usd, mark_close FROM perps_series_1h WHERE instrument_id = 2",
      )
      .get();
    expect(eth).toEqual({ oi_usd: null, mark_close: 10 });
    const inst = db
      .prepare("SELECT * FROM perps_instruments WHERE instrument_id = 2")
      .get() as Record<string, unknown>;
    expect(inst.open_interest).toBeNull();
    expect(inst.oi_usd).toBeNull();
  });

  it("大户仓位一轮写进去，只留最新一轮和上一轮", async () => {
    const db = openDb(":memory:");
    const c = clockAt();
    const { fetcher } = fake();
    const col = new PerpsCollector(db, { fetcher, gapMs: 0, clockMs: c.now });
    expect(await col.positions()).toBe(false); // 还没有品种
    await col.tick();
    for (let i = 0; i < 3; i++) {
      expect(await col.positions()).toBe(true);
      c.add(300);
    }
    const rounds = db
      .prepare("SELECT DISTINCT round FROM perps_positions ORDER BY round")
      .all();
    expect(rounds).toEqual([
      { round: T0 + 20 + 300 },
      { round: T0 + 20 + 600 },
    ]);
    expect(n(db, "perps_positions")).toBe(8);
    const short = db
      .prepare(
        "SELECT side, size, leverage FROM perps_positions WHERE account = '0xb1' LIMIT 1",
      )
      .get();
    expect(short).toEqual({ side: "short", size: 1, leverage: null });
    const r = readPerpsRun(db)!;
    expect(r).toMatchObject({
      positionRows: 4,
      positionInstruments: 2,
      positionsFailed: 0,
      // 24 小时统计一次 + 两个品种各一页
      positionsRequests: 3,
    });
  });

  it("T29：每轮记下每个品种读全没有；读失败的品种不出开平仓，读全的出", async () => {
    const db = openDb(":memory:");
    const c = clockAt();
    const base = fake();
    let round = 0;
    const fetcher: PerpsFetcher = async (u) => {
      const url = new URL(u);
      if (url.pathname.endsWith("largest-positions")) {
        const id = Number(url.searchParams.get("instrument_id"));
        // 第二轮：ETH 读失败；BTC 的 0xA1 多头从 3 加到 6。
        if (round === 2 && id === 2) return json({}, 500);
        if (round === 2 && id === 1)
          return json({
            instrument_id: 1,
            total: 2,
            entries: [
              {
                rank: 1,
                account: "0xA1",
                side: "long",
                size: "6",
                notional: "600",
              },
              {
                rank: 2,
                account: "0xB1",
                side: "short",
                size: "-1",
                notional: "100",
              },
            ],
          });
      }
      return base.fetcher(u);
    };
    const col = new PerpsCollector(db, { fetcher, gapMs: 0, clockMs: c.now });
    await col.tick();
    round = 1;
    await col.positions();
    c.add(300);
    round = 2;
    await col.positions();
    const reads = db
      .prepare(
        "SELECT round, instrument_id, ok, total, rows FROM perps_position_reads ORDER BY round, instrument_id",
      )
      .all();
    expect(reads).toEqual([
      { round: T0 + 20, instrument_id: 1, ok: 1, total: 2, rows: 2 },
      { round: T0 + 20, instrument_id: 2, ok: 1, total: 2, rows: 2 },
      { round: T0 + 320, instrument_id: 1, ok: 1, total: 2, rows: 2 },
      { round: T0 + 320, instrument_id: 2, ok: 0, total: null, rows: 0 },
    ]);
    // ETH 的两个仓位这一轮没读到，不算平仓；BTC 的 0xA1 加仓。
    expect(
      db.prepare("SELECT symbol, account, type FROM perps_events").all(),
    ).toEqual([{ symbol: "BTC-USD", account: "0xa1", type: "add" }]);
    expect(readPerpsRun(db)).toMatchObject({
      positionEvents: 1,
      positionsFailed: 1,
    });
  });

  it("T27：品种信息和周榜人数每天一次，24 小时统计每轮一次；每分钟的行情不抹掉它们", async () => {
    const db = openDb(":memory:");
    const c = clockAt();
    const { calls, fetcher } = fake();
    const col = new PerpsCollector(db, { fetcher, gapMs: 0, clockMs: c.now });
    await col.tick();
    await col.positions();
    for (let i = 0; i < 3; i++) {
      c.add(60);
      await col.tick();
    }
    expect(calls.filter((u) => u.includes("/instruments"))).toHaveLength(1);
    expect(calls.filter((u) => u.includes("/leaderboard"))).toHaveLength(1);
    const btc = db
      .prepare("SELECT * FROM perps_instruments WHERE instrument_id = 1")
      .get() as Record<string, unknown>;
    expect(btc).toMatchObject({
      category: "crypto",
      base_asset: "BTC",
      max_leverage: 50,
      funding_interval_sec: 3600,
      isolated_only: 0,
      close_only: 0,
      settled: 0,
      volume_24h: 123456.5,
      open_24h: 95,
    });
    expect(JSON.parse(btc.risk_tiers as string)).toEqual([
      { lowerBound: 0, maxLeverage: 50 },
      { lowerBound: 1_000_000, maxLeverage: 20 },
    ]);
    const eth = db
      .prepare(
        "SELECT open_24h, volume_24h, funding_interval_sec FROM perps_instruments WHERE instrument_id = 2",
      )
      .get();
    // open_price "0" = 窗口里没有 K 线 → 空；结算间隔没给 → 空
    expect(eth).toEqual({
      open_24h: null,
      volume_24h: 10,
      funding_interval_sec: null,
    });
    // 信息接口多出来的已下架品种不建行
    expect(n(db, "perps_instruments")).toBe(2);
    expect(
      db
        .prepare(
          "SELECT week_board_accounts FROM perps_stats_day WHERE day = '2026-12-17'",
        )
        .get(),
    ).toEqual({ week_board_accounts: 4321 });
    // 昨天的统计行另有一行，互不覆盖
    expect(
      db
        .prepare(
          "SELECT volume, week_board_accounts FROM perps_stats_day WHERE day = '2026-12-16'",
        )
        .get(),
    ).toEqual({ volume: 100, week_board_accounts: null });
    expect(readPerpsRun(db)).toMatchObject({
      infoDay: "2026-12-17",
      boardDay: "2026-12-17",
    });
  });

  it("429：退避 60 秒起每次加倍、最多 30 分钟，退避期里不读，成功一次回到正常", async () => {
    const db = openDb(":memory:");
    const c = clockAt();
    let limited = true;
    const { calls, fetcher } = fake({ rateLimit: () => limited });
    const col = new PerpsCollector(db, { fetcher, gapMs: 0, clockMs: c.now });
    await col.tick();
    expect(readPerpsRun(db)).toMatchObject({ backoffSec: 60 });
    const before = calls.length;
    c.add(30);
    expect(await col.tick()).toBe(false);
    expect(calls.length).toBe(before);
    let last = 60;
    for (let i = 0; i < 8; i++) {
      c.add(last);
      await col.tick();
      last = readPerpsRun(db)!.backoffSec;
    }
    expect(last).toBe(PERPS_BACKOFF_MAX_SEC);
    limited = false;
    c.add(last);
    await col.tick();
    expect(readPerpsRun(db)).toMatchObject({ backoffSec: 0, nextAllowedAt: 0 });
  });

  it("开关关掉什么都不读；上游全挂不抛错，状态卡写过期", async () => {
    const db = openDb(":memory:");
    const c = clockAt();
    const off = fake();
    db.prepare(
      "INSERT INTO config (key, value) VALUES ('perps_collect', '0')",
    ).run();
    const col = new PerpsCollector(db, {
      fetcher: off.fetcher,
      gapMs: 0,
      clockMs: c.now,
    });
    expect(await col.tick()).toBe(false);
    expect(off.calls).toHaveLength(0);
    db.prepare("DELETE FROM config WHERE key = 'perps_collect'").run();
    await col.tick();
    const { fetcher } = fake({ down: true });
    const dead = new PerpsCollector(db, { fetcher, gapMs: 0, clockMs: c.now });
    c.add(11 * 60);
    await expect(dead.tick()).resolves.toBe(true);
    const st = readSeriesStatus(db, c.now() / 1000);
    expect(st.perpsStale).toBe(true);
    expect(st.perpsRun?.lastError).toMatch(/ECONNREFUSED/);
    const line = perpsLine(st.perpsRun, st.perpsStale, c.now() / 1000);
    expect(line).toContain("过期了");
    expect(line).toContain("2 个品种");
    expect(perpsLine(null, false, 0)).toContain("还没跑过");
    expect(
      perpsLine(st.perpsRun, false, c.now() / 1000, ["NEW-USD"]),
    ).toContain("1 个品种没分类（总表归「其他」）：NEW-USD");
    // Z2：品种信息写读到的时刻（每小时一次），补过资金费率历史的品种数。
    expect(line).toMatch(
      /品种信息 \d{2}-\d{2} \d{2}:\d{2} UTC 读（每小时一次）/,
    );
    expect(line).not.toContain("资金费率历史");
    expect(
      perpsLine(
        { ...st.perpsRun!, fundingBackfilled: [1, 2] },
        false,
        c.now() / 1000,
      ),
    ).toContain("资金费率历史补了 2 个品种");
    expect(
      perpsLine(
        { ...st.perpsRun!, infoAt: null, infoDay: "2026-12-17" },
        false,
        c.now() / 1000,
      ),
    ).toContain("品种信息读到 2026-12-17");
  });
});

describe("spacedFetcher", () => {
  it("两次请求之间至少隔 gapMs，失败也不打断队列", async () => {
    let now = 0;
    const at: number[] = [];
    const f = spacedFetcher(
      async (u) => {
        at.push(now);
        if (u === "bad") throw new Error("x");
        return new Response("{}");
      },
      250,
      () => now,
      async (ms) => {
        now += ms;
      },
    );
    await Promise.allSettled([f("a"), f("bad"), f("c")]);
    expect(at).toEqual([0, 250, 500]);
  });
});

// Z2：品种信息每小时一次、新品种提前读；资金费率历史每步最多补 3 个品种。
describe("PerpsCollector Z2", () => {
  const T = T0 + 20;
  function fakeZ2(opts: {
    ids: number[];
    opensAt?: Record<number, number>;
    funding?: (id: number) => Response | null;
    hold?: Promise<void>;
  }) {
    const calls: string[] = [];
    const ids = [...opts.ids];
    const fetcher: PerpsFetcher = async (u) => {
      calls.push(u);
      const url = new URL(u);
      const route = url.pathname.replace(/^\/v1\/info\//, "");
      if (route === "tickers")
        return json(
          ids.map((id) => ({
            instrument_id: id,
            symbol: `I${id}-USD`,
            mark_price: "10",
            open_interest: "1",
            funding_rate: "0.0001",
          })),
        );
      if (route === "instruments")
        return json(
          ids.map((id) => ({
            instrument_id: id,
            symbol: `I${id}-USD`,
            category: "crypto",
            ...(opts.opensAt?.[id] != null
              ? { opens_at: opts.opensAt[id] * 1000 }
              : {}),
          })),
        );
      if (route === "funding") {
        const id = Number(url.searchParams.get("instrument_id"));
        const r = opts.funding?.(id);
        if (r) return r;
        // 三个结算时刻：两小时前、一小时前、刚才（整点后 22 毫秒）。
        const h = Math.floor(T / 3600) * 3600;
        return json({
          data: [0, 1, 2].map((k) => ({
            funding_rate: String(id / 10_000 + k / 1e6),
            timestamp: (h - k * 3600) * 1000 + 22,
          })),
          more: false,
        });
      }
      if (route === "largest-positions") {
        if (opts.hold) await opts.hold;
        return json({ total: 0, entries: [] });
      }
      if (route === "statistics") return json([]);
      if (route === "exchange-stats") return json({ volume: "1" });
      if (route === "leaderboard") return json({ total: 1, entries: [] });
      return json({}, 404);
    };
    return { calls, fetcher, ids };
  }
  const fundingIds = (calls: string[]) =>
    calls
      .filter((u) => u.includes("/funding?"))
      .map((u) => Number(new URL(u).searchParams.get("instrument_id")));

  it("每步最多补 3 个品种，按 id 从小到大；补过的不再补；还没开盘的等开盘以后再补", async () => {
    const db = openDb(":memory:");
    const c = clockAt();
    const f = fakeZ2({ ids: [5, 4, 3, 2, 1, 9], opensAt: { 9: T + 7200 } });
    const col = new PerpsCollector(db, {
      fetcher: f.fetcher,
      gapMs: 0,
      clockMs: c.now,
    });
    await col.tick();
    expect(fundingIds(f.calls)).toEqual([1, 2, 3]);
    // 往回 30 天：start_timestamp = 现在 − 30 天（毫秒）。
    expect(f.calls.find((u) => u.includes("/funding?"))).toContain(
      `start_timestamp=${(T - 30 * 86_400) * 1000}`,
    );
    c.add(60);
    await col.tick();
    expect(fundingIds(f.calls)).toEqual([1, 2, 3, 4, 5]);
    c.add(60);
    await col.tick();
    expect(fundingIds(f.calls)).toEqual([1, 2, 3, 4, 5]);
    expect(readPerpsRun(db)).toMatchObject({
      fundingBackfilled: [1, 2, 3, 4, 5],
      fundingBackfillRows: 3,
    });
    // 一个品种三个结算时刻 → 三个整点小时（结算前那一小时）。
    const rows = db
      .prepare(
        "SELECT hour, rate FROM perps_funding_hour WHERE instrument_id = 1 ORDER BY hour",
      )
      .all();
    const h = Math.floor(T / 3600) * 3600;
    expect(rows).toEqual([
      { hour: h - 3 * 3600, rate: 0.0001 + 2 / 1e6 },
      { hour: h - 2 * 3600, rate: 0.0001 + 1 / 1e6 },
      { hour: h - 3600, rate: 0.0001 },
    ]);
    // 9 号还没开盘：开盘以后才补。
    c.set(T + 7200 + 60);
    await col.tick();
    expect(fundingIds(f.calls)).toEqual([1, 2, 3, 4, 5, 9]);
  });

  it("大户仓位那一轮在跑时不补；那一轮跑完以后接着补", async () => {
    const db = openDb(":memory:");
    const c = clockAt();
    let fail = true;
    const f = fakeZ2({
      ids: [1, 2],
      funding: () => (fail ? json({ error: "boom" }, 500) : null),
    });
    const col = new PerpsCollector(db, {
      fetcher: f.fetcher,
      gapMs: 0,
      clockMs: c.now,
    });
    // 第一步建品种表；两个品种都补失败，一小时后再试。
    await col.tick();
    expect(fundingIds(f.calls)).toEqual([1, 2]);
    fail = false;
    c.add(PERPS_FUNDING_RETRY_SEC);
    // 大户仓位那一轮在跑（请求排在同一个闸门里，这里直接把「在跑」标上）：这一步不补。
    const busy = col as unknown as { positionsBusy: boolean };
    busy.positionsBusy = true;
    expect(await col.backfillFunding(T + PERPS_FUNDING_RETRY_SEC)).toBe(0);
    expect(fundingIds(f.calls)).toEqual([1, 2]);
    busy.positionsBusy = false;
    expect(await col.backfillFunding(T + PERPS_FUNDING_RETRY_SEC)).toBe(2);
    expect(fundingIds(f.calls)).toEqual([1, 2, 1, 2]);
    expect(readPerpsRun(db)?.fundingBackfilled).toEqual([1, 2]);
  });

  it("429：记退避、停下，剩下的品种不读；别的错误这个品种一小时后再试", async () => {
    const db = openDb(":memory:");
    const c = clockAt();
    let mode: "429" | "500" = "500";
    const f = fakeZ2({
      ids: [1, 2, 3, 4, 5],
      funding: (id) =>
        id === 2
          ? mode === "429"
            ? new Response("{}", {
                status: 429,
                headers: { "retry-after": "1" },
              })
            : json({ error: "boom" }, 500)
          : null,
    });
    const col = new PerpsCollector(db, {
      fetcher: f.fetcher,
      gapMs: 0,
      clockMs: c.now,
    });
    await col.tick();
    // 2 号失败，接着补 3 号；2 号一小时后再试。
    expect(fundingIds(f.calls)).toEqual([1, 2, 3]);
    let r = readPerpsRun(db)!;
    expect(r.fundingBackfilled).toEqual([1, 3]);
    expect(r.fundingRetryAt).toEqual({ "2": T + PERPS_FUNDING_RETRY_SEC });
    expect(r.lastError).toMatch(/^funding 2: /);
    expect(r.backoffSec).toBe(0);
    c.add(60);
    await col.tick();
    expect(fundingIds(f.calls)).toEqual([1, 2, 3, 4, 5]);
    // 一小时后再试 2 号，这次 429：进退避，状态里没记成补过。
    mode = "429";
    c.set(T + PERPS_FUNDING_RETRY_SEC + 1);
    await col.tick();
    expect(fundingIds(f.calls)).toEqual([1, 2, 3, 4, 5, 2]);
    r = readPerpsRun(db)!;
    expect(r.fundingBackfilled).toEqual([1, 3, 4, 5]);
    expect(r.backoffSec).toBe(60);
    expect(r.nextAllowedAt).toBe(T + PERPS_FUNDING_RETRY_SEC + 1 + 60);
  });

  it("品种信息每小时读一次；tickers 带来没有品种信息的新品种时，离上次去读满 5 分钟就提前读", async () => {
    const db = openDb(":memory:");
    const c = clockAt();
    const f = fakeZ2({ ids: [1] });
    const col = new PerpsCollector(db, {
      fetcher: f.fetcher,
      gapMs: 0,
      clockMs: c.now,
    });
    const infoReads = () =>
      f.calls.filter((u) => u.endsWith("/instruments")).length;
    await col.tick();
    expect(infoReads()).toBe(1);
    // 新品种 7 号出现：上次去读才过 1 分钟，先不读；满 5 分钟读一次。
    f.ids.push(7);
    for (let i = 1; i <= 4; i++) {
      c.add(60);
      await col.tick();
    }
    expect(infoReads()).toBe(1);
    c.add(60);
    await col.tick();
    expect(infoReads()).toBe(2);
    expect(
      db
        .prepare(
          "SELECT info_at FROM perps_instruments WHERE instrument_id = 7",
        )
        .get(),
    ).toEqual({ info_at: T + 300 });
    // 之后没有新品种：到上次读满一小时才再读。
    c.add(3600 - 60);
    await col.tick();
    expect(infoReads()).toBe(2);
    c.add(60);
    await col.tick();
    expect(infoReads()).toBe(3);
    expect(readPerpsRun(db)).toMatchObject({ infoAt: T + 300 + 3600 });
  });

  it("opens_at 写进品种表，上游不给了清成 NULL", async () => {
    const db = openDb(":memory:");
    const c = clockAt();
    const opensAt: Record<number, number> = { 2: T + 600 };
    const f = fakeZ2({ ids: [1, 2], opensAt });
    const col = new PerpsCollector(db, {
      fetcher: f.fetcher,
      gapMs: 0,
      clockMs: c.now,
    });
    await col.tick();
    const read = () =>
      db
        .prepare(
          "SELECT instrument_id, opens_at FROM perps_instruments ORDER BY instrument_id",
        )
        .all();
    expect(read()).toEqual([
      { instrument_id: 1, opens_at: null },
      { instrument_id: 2, opens_at: T + 600 },
    ]);
    delete opensAt[2];
    c.add(3600);
    await col.tick();
    expect(read()).toEqual([
      { instrument_id: 1, opens_at: null },
      { instrument_id: 2, opens_at: null },
    ]);
  });
});
