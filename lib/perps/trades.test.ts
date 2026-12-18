import { describe, expect, it } from "vitest";
import { openDb, type DB } from "../db";
import type { PerpsFetcher } from "./client";
import { PerpsCollector, readPerpsRun } from "./loop";
import { pruneTrades } from "./store";
import {
  BTC_PAGE1_ROWS,
  BTC_PAGE2_ROWS,
  BTC_TRADES_CURSOR,
  BTC_TRADES_START_MS,
  btcTradePages,
  type RawTradeRow,
} from "./fixtures/btcTrades1218";
import {
  fetchPerpsTradesPage,
  liquidatedSide,
  parseTrade,
  PERPS_BIG_TRADE_USD,
  PERPS_TRADES_CURSOR_KEY,
  PERPS_TRADES_FIRST_LOOKBACK_SEC,
  PERPS_TRADES_MAX_PAGES,
  PERPS_TRADES_MAX_REQUESTS,
  perpsTradesLogLine,
  readTradesCursor,
  readTradesRun,
  runPerpsTradesRound,
  tradesDue,
  type PerpsTradesRun,
} from "./trades";
import { readSeriesStatus } from "../seriesStatus";
import { perpsTradesLine } from "../../app/manage/seriesView";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });

function addInstrument(
  db: DB,
  id: number,
  volume: number | null,
  extra: { settled?: number; opensAt?: number | null } = {},
): void {
  db.prepare(
    `INSERT INTO perps_instruments (instrument_id, symbol, updated_at, volume_24h, settled, opens_at)
     VALUES (?, ?, 0, ?, ?, ?)`,
  ).run(id, `I${id}-USD`, volume, extra.settled ?? 0, extra.opensAt ?? null);
}

function setCursor(db: DB, c: Record<string, unknown>): void {
  db.prepare("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)").run(
    PERPS_TRADES_CURSOR_KEY,
    JSON.stringify(c),
  );
}

const enc = (i: number) =>
  Buffer.from(JSON.stringify({ i })).toString("base64");
const dec = (s: string) =>
  (JSON.parse(Buffer.from(s, "base64").toString()) as { i: number }).i;

/**
 * 照 12-18 实读的样子答 info/trades：只认 sort=asc，start_timestamp 包含这一毫秒，一页 pageSize 行，还有就带 cursor，
 * 最后一页 more false、没有 cursor。book 里每个品种的行按时间从旧到新。
 */
function upstream(
  book: Map<number, RawTradeRow[]>,
  opts: {
    pageSize?: number;
    hook?: (url: URL, n: number) => Response | undefined;
  } = {},
) {
  const calls: URL[] = [];
  const size = opts.pageSize ?? 100;
  const fetcher: PerpsFetcher = async (u) => {
    const url = new URL(u);
    calls.push(url);
    const h = opts.hook?.(url, calls.length);
    if (h) return h;
    if (!url.pathname.endsWith("/v1/info/trades"))
      return json({ error: "not found" }, 404);
    if (url.searchParams.get("sort") !== "asc")
      return json({ error: "sort" }, 400);
    const id = Number(url.searchParams.get("instrument_id"));
    const start = Number(url.searchParams.get("start_timestamp"));
    const rows = (book.get(id) ?? []).filter(
      (r) => (r.timestamp as number) >= start,
    );
    const cur = url.searchParams.get("cursor");
    const from = cur ? dec(cur) : 0;
    const data = rows.slice(from, from + size);
    const more = from + size < rows.length;
    return json(
      more ? { data, more, cursor: enc(from + size) } : { data, more },
    );
  };
  return { fetcher, calls };
}

let nextId = 1_000_000;
function mk(
  instrumentId: number,
  tsMs: number,
  o: {
    side?: "long" | "short";
    price?: number;
    qty?: number;
    settlement?: boolean;
    mark?: number;
  } = {},
): RawTradeRow {
  const row: RawTradeRow = {
    trade_id: nextId++,
    instrument_id: instrumentId,
    side: o.side ?? "long",
    price: String(o.price ?? 100),
    quantity: String(o.qty ?? 1),
    settlement: o.settlement ?? false,
    timestamp: tsMs,
    hash: "0x",
  };
  if (o.mark != null)
    row.liquidation_details = { mark: String(o.mark), method: "backstop" };
  return row;
}

interface HourSum {
  buy: number;
  sell: number;
  n: number;
  ll: number;
  ls: number;
  lc: number;
}

/** 直接从上游原样的行算每个小时的汇总（不经过本站的解析和写表）。 */
function expectedHours(rows: readonly RawTradeRow[]): Map<number, HourSum> {
  const m = new Map<number, HourSum>();
  for (const r of rows) {
    if (r.settlement === true) continue;
    const hour = Math.floor((r.timestamp as number) / 3_600_000) * 3600;
    const usd = Number(r.price) * Number(r.quantity);
    const h = m.get(hour) ?? { buy: 0, sell: 0, n: 0, ll: 0, ls: 0, lc: 0 };
    h.n += 1;
    if (r.side === "long") h.buy += usd;
    else h.sell += usd;
    const d = r.liquidation_details as { mark?: string } | undefined;
    if (d) {
      h.lc += 1;
      if (Number(r.price) < Number(d.mark)) h.ll += usd;
      else h.ls += usd;
    }
    m.set(hour, h);
  }
  return m;
}

function storedHours(db: DB, id: number): Map<number, HourSum> {
  const rows = db
    .prepare(
      `SELECT hour, buy_usd AS buy, sell_usd AS sell, trades AS n, liq_long_usd AS ll,
              liq_short_usd AS ls, liq_count AS lc
         FROM perps_trade_hour WHERE instrument_id = ? ORDER BY hour`,
    )
    .all(id) as ({ hour: number } & HourSum)[];
  return new Map(rows.map(({ hour, ...h }) => [hour, h]));
}

function expectHoursEqual(
  got: Map<number, HourSum>,
  want: Map<number, HourSum>,
): void {
  expect([...got.keys()]).toEqual([...want.keys()].sort((a, b) => a - b));
  for (const [hour, w] of want) {
    const g = got.get(hour)!;
    expect(g.n).toBe(w.n);
    expect(g.lc).toBe(w.lc);
    expect(g.buy).toBeCloseTo(w.buy, 6);
    expect(g.sell).toBeCloseTo(w.sell, 6);
    expect(g.ll).toBeCloseTo(w.ll, 6);
    expect(g.ls).toBeCloseTo(w.ls, 6);
  }
}

const count = (db: DB, table: string) =>
  (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;

describe("parseTrade / liquidatedSide", () => {
  it("读 12-18 实读的行：字符串的价和数量、毫秒时刻、爆仓行的标记价和方式", () => {
    const liqRow = BTC_PAGE2_ROWS.find((r) => r.liquidation_details)!;
    const t = parseTrade(liqRow)!;
    expect(t).toEqual({
      tradeId: 6334965051443643,
      instrumentId: 6,
      side: "long",
      price: 45414,
      quantity: 0.0011,
      notional: 45414 * 0.0011,
      tsMs: 1797617875807,
      settlement: false,
      liq: { mark: 45882.6, method: "backstop" },
    });
    // 成交价低于标记价：接管方低价买进的是被强平的多头。
    expect(liquidatedSide(t)).toBe("long");
    expect(liquidatedSide({ ...t, price: 46000 })).toBe("short");
    // 两价相等、没有标记价：按主动方。
    expect(liquidatedSide({ ...t, price: 45882.6 })).toBe("long");
    expect(
      liquidatedSide({
        ...t,
        side: "short",
        liq: { mark: null, method: null },
      }),
    ).toBe("short");
    const plain = parseTrade(BTC_PAGE1_ROWS[0])!;
    expect(plain.liq).toBeNull();
    expect(plain.side).toBe("short");
  });

  it("缺字段、方向认不出、价或数量不是正数的行丢掉", () => {
    const ok = { ...BTC_PAGE1_ROWS[0] };
    expect(parseTrade(ok)).not.toBeNull();
    for (const bad of [
      { ...ok, trade_id: null },
      { ...ok, trade_id: "1.5" },
      { ...ok, instrument_id: undefined },
      { ...ok, side: "buy" },
      { ...ok, price: "0" },
      { ...ok, quantity: "-1" },
      { ...ok, timestamp: "x" },
    ]) {
      expect(parseTrade(bad)).toBeNull();
    }
    // 结算行照样解析（写表时跳过），settlement 只认 true。
    expect(parseTrade({ ...ok, settlement: true })!.settlement).toBe(true);
    expect(parseTrade({ ...ok, settlement: "true" })!.settlement).toBe(false);
  });

  it("一页：带 instrument_id、sort=asc、start_timestamp，第二页再带 cursor；最后一页没有 cursor", async () => {
    const pages = btcTradePages();
    const seen: URL[] = [];
    const fetcher: PerpsFetcher = async (u) => {
      const url = new URL(u);
      seen.push(url);
      return json(url.searchParams.get("cursor") ? pages.page2 : pages.page1);
    };
    const p1 = await fetchPerpsTradesPage(6, BTC_TRADES_START_MS, null, {
      fetcher,
    });
    expect(p1).toMatchObject({
      rawRows: 100,
      more: true,
      cursor: BTC_TRADES_CURSOR,
    });
    expect(p1.rows).toHaveLength(100);
    const p2 = await fetchPerpsTradesPage(6, BTC_TRADES_START_MS, p1.cursor, {
      fetcher,
    });
    expect(p2).toMatchObject({ rawRows: 62, more: false, cursor: null });
    expect(seen[0].pathname).toBe("/v1/info/trades");
    expect(Object.fromEntries(seen[0].searchParams)).toEqual({
      instrument_id: "6",
      sort: "asc",
      start_timestamp: String(BTC_TRADES_START_MS),
    });
    expect(seen[1].searchParams.get("cursor")).toBe(BTC_TRADES_CURSOR);
  });
});

describe("runPerpsTradesRound", () => {
  it("回放 12-18 实读的两页 BTC 成交：不漏、不重；小时汇总等于明细加总；再读同一毫秒不算两遍", async () => {
    const db = openDb(":memory:");
    addInstrument(db, 6, 65_700_000);
    setCursor(db, { "6": { ms: BTC_TRADES_START_MS, ids: [], readAt: 0 } });
    const all = [...BTC_PAGE1_ROWS, ...BTC_PAGE2_ROWS];
    expect(all).toHaveLength(162);
    const pages = btcTradePages();
    const calls: URL[] = [];
    // 起点是那两页的起点就原样答那两页；别的起点按时间筛这 162 行（之后没有新成交）。
    const fetcher: PerpsFetcher = async (u) => {
      const url = new URL(u);
      calls.push(url);
      const start = Number(url.searchParams.get("start_timestamp"));
      const cur = url.searchParams.get("cursor");
      if (start === BTC_TRADES_START_MS)
        return json(
          cur == null
            ? pages.page1
            : cur === BTC_TRADES_CURSOR
              ? pages.page2
              : { error: "bad cursor" },
          cur == null || cur === BTC_TRADES_CURSOR ? 200 : 400,
        );
      return json({
        data: all.filter((r) => (r.timestamp as number) >= start),
        more: false,
      });
    };
    const nowMs = 1_797_618_100_000;
    const r = await runPerpsTradesRound(db, { fetcher, nowMs: () => nowMs });
    expect(r).toMatchObject({
      due: 1,
      read: 1,
      requests: 2,
      rows: 162,
      fresh: 162,
      liqs: 1,
      bigs: 10,
      capped: 0,
      skipped: 0,
      failed: 0,
      lagSec: 0,
      rateLimited: false,
      error: null,
      lastOkAt: nowMs / 1000,
    });
    expect(r.liqUsd).toBeCloseTo(45414 * 0.0011, 9);
    expect(calls[1].searchParams.get("cursor")).toBe(BTC_TRADES_CURSOR);

    // 爆仓一行：主动方和被强平方向都是多头（成交价低于标记价）；seen_at 是这一轮开始的时刻（Z7 的游标按它走）。
    expect(db.prepare("SELECT * FROM perps_liquidations").all()).toEqual([
      {
        trade_id: 6334965051443643,
        instrument_id: 6,
        ts: 1797617875,
        ts_ms: 1797617875807,
        side: "long",
        liq_side: "long",
        price: 45414,
        quantity: 0.0011,
        notional: 45414 * 0.0011,
        mark: 45882.6,
        method: "backstop",
        seen_at: nowMs / 1000,
      },
    ]);
    // ≥ $50,000 的 10 笔，一笔不多一笔不少。
    const wantBig = all
      .filter(
        (x) => Number(x.price) * Number(x.quantity) >= PERPS_BIG_TRADE_USD,
      )
      .map((x) => x.trade_id as number)
      .sort((a, b) => a - b);
    expect(wantBig).toHaveLength(10);
    expect(
      (
        db
          .prepare("SELECT trade_id FROM perps_big_trades ORDER BY trade_id")
          .all() as { trade_id: number }[]
      ).map((x) => x.trade_id),
    ).toEqual(wantBig);
    // 小时汇总 = 明细加总（两个小时：45 笔 + 117 笔）。
    const want = expectedHours(all);
    expect([...want.values()].map((h) => h.n)).toEqual([45, 117]);
    expectHoursEqual(storedHours(db, 6), want);
    const total = all.reduce(
      (s, x) => s + Number(x.price) * Number(x.quantity),
      0,
    );
    const stored = db
      .prepare(
        "SELECT SUM(buy_usd + sell_usd) AS usd, SUM(trades) AS n FROM perps_trade_hour",
      )
      .get() as { usd: number; n: number };
    expect(stored.n).toBe(162);
    expect(stored.usd).toBeCloseTo(total, 6);
    // 游标停在最后一笔那一毫秒。
    expect(readTradesCursor(db)["6"]).toEqual({
      ms: 1797618028120,
      ids: [8581301074286933],
      readAt: nowMs / 1000,
    });
    expect(readTradesRun(db)).toEqual(r);

    // 两分钟后再读：从最后那一毫秒读起，上游又给了那一笔，见过，不算。
    const r2 = await runPerpsTradesRound(db, {
      fetcher,
      nowMs: () => nowMs + 120_000,
    });
    expect(calls[2].searchParams.get("start_timestamp")).toBe("1797618028120");
    expect(r2).toMatchObject({ requests: 1, rows: 1, fresh: 0, liqs: 0 });
    expect(count(db, "perps_liquidations")).toBe(1);
    expect(count(db, "perps_big_trades")).toBe(10);
    expectHoursEqual(storedHours(db, 6), want);
    expect(readTradesCursor(db)["6"]).toEqual({
      ms: 1797618028120,
      ids: [8581301074286933],
      readAt: nowMs / 1000 + 120,
    });
  });

  it("第一次读一个品种从 1 小时前读起；下架的、还没开盘的不读", async () => {
    const db = openDb(":memory:");
    const now = 1_800_000_000;
    addInstrument(db, 1, 10);
    addInstrument(db, 2, 20, { settled: 1 });
    addInstrument(db, 3, 30, { opensAt: now + 600 });
    addInstrument(db, 4, 40, { opensAt: now - 600 });
    const old = mk(1, (now - 2 * 3600) * 1000);
    const recent = mk(1, (now - 600) * 1000);
    const up = upstream(
      new Map([
        [1, [old, recent]],
        [4, []],
      ]),
    );
    const r = await runPerpsTradesRound(db, {
      fetcher: up.fetcher,
      nowMs: () => now * 1000,
    });
    expect(
      up.calls.map((u) => Number(u.searchParams.get("instrument_id"))),
    ).toEqual([4, 1]);
    for (const u of up.calls) {
      expect(u.searchParams.get("start_timestamp")).toBe(
        String((now - PERPS_TRADES_FIRST_LOOKBACK_SEC) * 1000),
      );
    }
    expect(r).toMatchObject({ due: 2, read: 2, fresh: 1 });
    // 一笔都没有的品种也记下读过（下一轮从同一个起点读）。
    expect(readTradesCursor(db)).toEqual({
      "1": { ms: (now - 600) * 1000, ids: [recent.trade_id], readAt: now },
      "4": {
        ms: (now - PERPS_TRADES_FIRST_LOOKBACK_SEC) * 1000,
        ids: [],
        readAt: now,
      },
    });
  });

  it("同一毫秒跨页、读满 5 页停在一毫秒中间：下一轮接着读，不漏不重", async () => {
    const db = openDb(":memory:");
    const now = 1_800_000_000;
    addInstrument(db, 1, 1_000_000);
    // 1,234 笔，三笔一组同一毫秒（第 99–101 笔跨第一、二页，第 498–500 笔跨读满 5 页的那条线）；每笔都 ≥ $5 万，
    // 好在大额表里逐笔对。
    const rows: RawTradeRow[] = [];
    const t0 = (now - 1800) * 1000;
    for (let k = 0; k < 1234; k++)
      rows.push(
        mk(1, t0 + Math.floor(k / 3) * 7, {
          price: 100,
          qty: 600,
          side: k % 2 ? "short" : "long",
        }),
      );
    setCursor(db, { "1": { ms: t0, ids: [], readAt: 0 } });
    const up = upstream(new Map([[1, rows]]));
    const runs: PerpsTradesRun[] = [];
    for (let i = 0; i < 4; i++)
      runs.push(
        await runPerpsTradesRound(db, {
          fetcher: up.fetcher,
          nowMs: () => (now + 120 * i) * 1000,
        }),
      );
    expect(runs.map((r) => r.requests)).toEqual([5, 5, 3, 1]);
    // 第二、三轮各有两笔是上一轮停下那一毫秒里见过的。
    expect(runs.map((r) => r.rows)).toEqual([500, 500, 238, 1]);
    expect(runs.map((r) => r.fresh)).toEqual([500, 498, 236, 0]);
    expect(runs.map((r) => r.capped)).toEqual([1, 1, 0, 0]);
    expect(runs[0].lagSec).toBeGreaterThan(0);
    expect(runs[2].lagSec).toBe(0);
    // 第一轮停在第 500 笔：和第 498、499 笔同一毫秒，第 500 笔留给下一轮。
    expect(readTradesCursor(db)["1"].ms).toBe(rows[1233].timestamp);
    expect(count(db, "perps_big_trades")).toBe(1234);
    const ids = new Set(
      (
        db.prepare("SELECT trade_id FROM perps_big_trades").all() as {
          trade_id: number;
        }[]
      ).map((x) => x.trade_id),
    );
    expect(rows.every((x) => ids.has(x.trade_id as number))).toBe(true);
    expectHoursEqual(storedHours(db, 1), expectedHours(rows));
    // 第二轮的第一页从第一轮停下的那一毫秒读起。
    const r2first = up.calls[5];
    expect(r2first.searchParams.get("cursor")).toBeNull();
    expect(r2first.searchParams.get("start_timestamp")).toBe(
      String(rows[498].timestamp),
    );
    expect(rows[498].timestamp).toBe(rows[500].timestamp);
  });

  it("同一毫秒一百多笔（扫单）跨两页：再读时整串都见过，只多算新来的", async () => {
    const db = openDb(":memory:");
    const now = 1_800_000_000;
    addInstrument(db, 1, 1);
    const ms = (now - 60) * 1000;
    const sweep = Array.from({ length: 130 }, () => mk(1, ms));
    const book = new Map([[1, [...sweep]]]);
    setCursor(db, { "1": { ms: ms - 1000, ids: [], readAt: 0 } });
    const up = upstream(book);
    const r1 = await runPerpsTradesRound(db, {
      fetcher: up.fetcher,
      nowMs: () => now * 1000,
    });
    expect(r1).toMatchObject({ requests: 2, fresh: 130 });
    expect(readTradesCursor(db)["1"].ids).toHaveLength(130);
    const r2 = await runPerpsTradesRound(db, {
      fetcher: up.fetcher,
      nowMs: () => (now + 120) * 1000,
    });
    expect(r2).toMatchObject({ requests: 2, rows: 130, fresh: 0 });
    // 同一毫秒又来一笔、之后再来一笔。
    book.get(1)!.push(mk(1, ms), mk(1, ms + 5));
    const r3 = await runPerpsTradesRound(db, {
      fetcher: up.fetcher,
      nowMs: () => (now + 240) * 1000,
    });
    expect(r3).toMatchObject({ fresh: 2 });
    expect(
      (
        db.prepare("SELECT SUM(trades) AS n FROM perps_trade_hour").get() as {
          n: number;
        }
      ).n,
    ).toBe(132);
    expect(readTradesCursor(db)["1"]).toMatchObject({ ms: ms + 5 });
  });

  it("settlement 行不进任何一张表，游标照样挪过去", async () => {
    const db = openDb(":memory:");
    const now = 1_800_000_000;
    addInstrument(db, 1, 1);
    const t = (now - 300) * 1000;
    const rows = [
      mk(1, t, { qty: 1000 }),
      mk(1, t + 1, { qty: 1000, settlement: true }),
      mk(1, t + 2, { qty: 1, mark: 101, side: "long", price: 99 }),
      mk(1, t + 3, { qty: 2000, settlement: true, mark: 90, price: 99 }),
    ];
    setCursor(db, { "1": { ms: t - 1, ids: [], readAt: 0 } });
    const up = upstream(new Map([[1, rows]]));
    const r = await runPerpsTradesRound(db, {
      fetcher: up.fetcher,
      nowMs: () => now * 1000,
    });
    expect(r).toMatchObject({ rows: 4, fresh: 2, liqs: 1, bigs: 1 });
    expect(count(db, "perps_big_trades")).toBe(1);
    expect(count(db, "perps_liquidations")).toBe(1);
    expectHoursEqual(storedHours(db, 1), expectedHours(rows));
    expect(readTradesCursor(db)["1"]).toMatchObject({
      ms: t + 3,
      ids: [rows[3].trade_id],
    });
  });

  it("一轮最多 30 个请求：没轮到的品种记下来，下一轮快档里没轮到的先读", async () => {
    const db = openDb(":memory:");
    const now = 1_800_000_000;
    const book = new Map<number, RawTradeRow[]>();
    for (let id = 1; id <= 10; id++) {
      addInstrument(db, id, 1000 - id);
      // 每个品种 450 笔 = 5 页。
      book.set(
        id,
        Array.from({ length: 450 }, (_, k) =>
          mk(id, (now - 1800) * 1000 + k * 1000),
        ),
      );
    }
    const up = upstream(book);
    const r1 = await runPerpsTradesRound(db, {
      fetcher: up.fetcher,
      nowMs: () => now * 1000,
    });
    expect(PERPS_TRADES_MAX_REQUESTS).toBe(6 * PERPS_TRADES_MAX_PAGES);
    expect(r1).toMatchObject({
      due: 10,
      read: 6,
      requests: 30,
      fresh: 6 * 450,
      skipped: 4,
      capped: 0,
    });
    expect(perpsTradesLogLine(r1)).toContain("4 left for next round");
    const before = up.calls.length;
    const r2 = await runPerpsTradesRound(db, {
      fetcher: up.fetcher,
      nowMs: () => (now + 120) * 1000,
    });
    const order = up.calls
      .slice(before)
      .map((u) => Number(u.searchParams.get("instrument_id")))
      .filter((id, i, a) => i === 0 || a[i - 1] !== id);
    // 快档里上一轮没轮到的 7、8 先读，再是读过的 1–6（各一个请求，没有新的），最后两个慢档品种。
    expect(order).toEqual([7, 8, 1, 2, 3, 4, 5, 6, 9, 10]);
    expect(r2).toMatchObject({
      read: 10,
      requests: 26,
      fresh: 4 * 450,
      skipped: 0,
    });
    expect(
      (
        db.prepare("SELECT SUM(trades) AS n FROM perps_trade_hour").get() as {
          n: number;
        }
      ).n,
    ).toBe(4500);
  });

  it("别的错误只算这个品种没读到，后面的照读，它的游标不动", async () => {
    const db = openDb(":memory:");
    const now = 1_800_000_000;
    addInstrument(db, 1, 2);
    addInstrument(db, 2, 1);
    const up = upstream(
      new Map([
        [1, [mk(1, (now - 60) * 1000)]],
        [2, [mk(2, (now - 60) * 1000)]],
      ]),
      {
        hook: (url) =>
          url.searchParams.get("instrument_id") === "1"
            ? new Response("boom", { status: 500 })
            : undefined,
      },
    );
    const r = await runPerpsTradesRound(db, {
      fetcher: up.fetcher,
      nowMs: () => now * 1000,
    });
    expect(r).toMatchObject({ read: 1, failed: 1, fresh: 1 });
    expect(r.error).toMatch(/^1: /);
    expect(Object.keys(readTradesCursor(db))).toEqual(["2"]);
    expect(perpsTradesLogLine(r)).toContain("1 failed");
  });

  it("没有品种时什么都不读", async () => {
    const db = openDb(":memory:");
    const up = upstream(new Map());
    const r = await runPerpsTradesRound(db, {
      fetcher: up.fetcher,
      nowMs: () => 1_800_000_000_000,
    });
    expect(up.calls).toHaveLength(0);
    expect(r).toMatchObject({ due: 0, read: 0, lastOkAt: null });
  });
});

describe("tradesDue", () => {
  it("快档按成交额取前 8；其余超过 10 分钟没读的按欠得多少排，再后面是这一组", () => {
    const candidates = Array.from({ length: 14 }, (_, i) => ({
      id: i + 1,
      volume: i + 1 === 14 ? null : 100 - i,
    }));
    const now = 1_800_000_040; // floor(now / 120) % 5 = 0
    expect(Math.floor(now / 120) % 5).toBe(0);
    const recent = { ms: 0, ids: [], readAt: now - 120 };
    const cursor = Object.fromEntries(
      candidates.map((c) => [String(c.id), { ...recent }]),
    );
    // 9 号 20 分钟没读、11 号 15 分钟没读；10 号在这一组（id % 5 = 0）。
    cursor["9"].readAt = now - 1200;
    cursor["11"].readAt = now - 900;
    expect(tradesDue(candidates, cursor, now)).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9, 11, 10,
    ]);
    // 快档里上一轮没轮到的（读的时刻更早）排前面。
    cursor["5"].readAt = now - 240;
    expect(tradesDue(candidates, cursor, now).slice(0, 3)).toEqual([5, 1, 2]);
    // 没读过的算欠得最多；成交额是空的排最后，不进快档。
    delete cursor["14"];
    expect(tradesDue(candidates, cursor, now).slice(8)).toEqual([
      14, 9, 11, 10,
    ]);
  });
});

describe("PerpsCollector.trades", () => {
  function clockAt(sec: number) {
    let ms = sec * 1000;
    return {
      now: () => ms,
      add: (s: number) => {
        ms += s * 1000;
      },
    };
  }

  it("429：这一轮停下，读到的照样写；整个采集进退避，退避期里不读；之后接着读完", async () => {
    const db = openDb(":memory:");
    const c = clockAt(1_800_000_000);
    addInstrument(db, 1, 2);
    addInstrument(db, 2, 1);
    const start = (1_800_000_000 - 600) * 1000;
    setCursor(db, {
      "1": { ms: start, ids: [], readAt: 0 },
      "2": { ms: start, ids: [], readAt: 0 },
    });
    let limited = true;
    const book = new Map([
      [1, Array.from({ length: 50 }, (_, k) => mk(1, start + k))],
      [2, Array.from({ length: 150 }, (_, k) => mk(2, start + k))],
    ]);
    const up = upstream(book, {
      hook: (url) =>
        limited &&
        url.searchParams.get("instrument_id") === "2" &&
        url.searchParams.get("cursor")
          ? new Response("{}", { status: 429 })
          : undefined,
    });
    const col = new PerpsCollector(db, {
      fetcher: up.fetcher,
      gapMs: 0,
      clockMs: c.now,
    });
    const r = await col.trades();
    expect(r).toMatchObject({
      rateLimited: true,
      read: 1,
      skipped: 1,
      fresh: 150,
    });
    expect(r!.error).toMatch(/429/);
    // 2 号第一页的 100 笔写进去，游标挪过去，但不算读过（readAt 不变）。
    expect(readTradesCursor(db)["2"]).toMatchObject({
      ms: start + 99,
      readAt: 0,
    });
    expect(readPerpsRun(db)).toMatchObject({
      backoffSec: 60,
      nextAllowedAt: 1_800_000_060,
    });
    const before = up.calls.length;
    c.add(30);
    expect(await col.trades()).toBeNull();
    expect(up.calls.length).toBe(before);
    limited = false;
    c.add(60);
    const r2 = await col.trades();
    expect(r2).toMatchObject({ rateLimited: false, fresh: 50 });
    expect(
      (
        db.prepare("SELECT SUM(trades) AS n FROM perps_trade_hour").get() as {
          n: number;
        }
      ).n,
    ).toBe(200);
  });

  it("开关关掉什么都不读", async () => {
    const db = openDb(":memory:");
    addInstrument(db, 1, 1);
    db.prepare(
      "INSERT INTO config (key, value) VALUES ('perps_collect', '0')",
    ).run();
    const up = upstream(new Map([[1, [mk(1, 1)]]]));
    const col = new PerpsCollector(db, {
      fetcher: up.fetcher,
      gapMs: 0,
      clockMs: () => 1_800_000_000_000,
    });
    expect(await col.trades()).toBeNull();
    expect(up.calls).toHaveLength(0);
    expect(readTradesRun(db)).toBeNull();
  });
});

describe("pruneTrades and the /manage line", () => {
  it("明细留 90 天，小时汇总留 400 天", () => {
    const db = openDb(":memory:");
    const now = 1_800_000_000;
    const day = 86_400;
    for (const [id, ts] of [
      [1, now - 91 * day],
      [2, now - 89 * day],
    ] as const) {
      db.prepare(
        `INSERT INTO perps_liquidations (trade_id, instrument_id, ts, ts_ms, side, liq_side, price, quantity, notional)
         VALUES (?, 1, ?, ?, 'long', 'long', 1, 1, 1)`,
      ).run(id, ts, ts * 1000);
      db.prepare(
        `INSERT INTO perps_big_trades (trade_id, instrument_id, ts, ts_ms, side, price, quantity, notional)
         VALUES (?, 1, ?, ?, 'long', 1, 1, 1)`,
      ).run(id, ts, ts * 1000);
    }
    for (const hour of [now - 401 * day, now - 399 * day])
      db.prepare(
        "INSERT INTO perps_trade_hour (instrument_id, hour, trades) VALUES (1, ?, 1)",
      ).run(hour);
    expect(pruneTrades(db, now)).toBe(3);
    expect(count(db, "perps_liquidations")).toBe(1);
    expect(count(db, "perps_big_trades")).toBe(1);
    expect(count(db, "perps_trade_hour")).toBe(1);
  });

  it("行情快照卡上一行：读了几个品种、新存几笔、读满上限、限流、过期", async () => {
    const db = openDb(":memory:");
    const now = 1_800_000_000;
    expect(perpsTradesLine(null, false, now)).toContain("还没跑过");
    addInstrument(db, 6, 1);
    setCursor(db, { "6": { ms: BTC_TRADES_START_MS, ids: [], readAt: 0 } });
    const pages = btcTradePages();
    const fetcher: PerpsFetcher = async (u) =>
      json(new URL(u).searchParams.get("cursor") ? pages.page2 : pages.page1);
    await runPerpsTradesRound(db, { fetcher, nowMs: () => now * 1000 });
    const st = readSeriesStatus(db, now + 60);
    expect(st.perpsTradesStale).toBe(false);
    const line = perpsTradesLine(st.perpsTrades, st.perpsTradesStale, now + 60);
    expect(line).toContain("读了 1/1 个品种，2 次请求");
    expect(line).toContain(
      "新成交 162 笔，其中上游标了爆仓的 1 笔（$50），≥ $5 万的 10 笔",
    );
    expect(line).not.toContain("过期");
    const late = readSeriesStatus(db, now + 11 * 60);
    expect(late.perpsTradesStale).toBe(true);
    expect(
      perpsTradesLine(late.perpsTrades, late.perpsTradesStale, now + 11 * 60),
    ).toContain("超过 10 分钟没读成功一个品种，过期了");
    const capped = perpsTradesLine(
      {
        ...st.perpsTrades!,
        capped: 2,
        lagSec: 1800,
        skipped: 3,
        rateLimited: true,
        error: "perps trades 429",
        lastOkAt: now - 600,
      },
      false,
      now,
    );
    expect(capped).toContain(
      "2 个品种读满 5 页还有，下一轮接着读，最落后的读到 30 分钟前",
    );
    expect(capped).toContain("3 个品种这一轮没轮到");
    expect(capped).toContain("被限流");
    expect(capped).toContain("上一次读成功是");
    expect(perpsTradesLogLine(st.perpsTrades!)).toMatch(
      /^\[perps\] trades 1\/1 instruments, 2 requests, 162 new trades \(1 liquidations \$50, 10 ≥ \$50k\)/,
    );
  });
});
