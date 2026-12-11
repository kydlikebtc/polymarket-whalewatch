import { describe, expect, it } from "vitest";
import { openDb } from "./db";
import {
  diffSnapshotDays,
  fetchSnapshotDay,
  isSnapshotDay,
  lastClosedDay,
  parseSnapshotPage,
  parseSnapshotRow,
  previousDay,
  readSnapshotDay,
  readSnapshotSummaries,
  SNAPSHOT_FAILED_TTL_MS,
  SNAPSHOT_GAP_MS,
  SNAPSHOT_KEEP_DAYS,
  SNAPSHOT_KEEP_ROWS,
  SNAPSHOT_MAX_PAGES,
  SnapshotHttpError,
  SnapshotQueue,
  storeSnapshotDay,
  topByValue,
  type SnapshotDay,
  type SnapshotRow,
} from "./positionSnapshot";

// 钱包持仓日历(下一轮脑暴 W2)。形状照 12-11 PR 金丝雀量到的写;钱包和市场都是假的。

const W = "0x00000000000000000000000000000000000000aa";
const NOW = Date.parse("2026-12-11T18:00:00Z") / 1000;

const rawRow = (
  i: number,
  value: number,
  extra: Record<string, unknown> = {},
) => ({
  condition_id: `0xC${i}`,
  asset: `${1000 + i}`,
  module: 0,
  title: `Market ${i}`,
  slug: `market-${i}`,
  event_slug: `event-${i}`,
  outcome: "Yes",
  size: value * 2,
  avg_price: 0.4,
  cost_basis: value * 0.8,
  price: 0.5,
  price_source: "mark",
  value,
  ...extra,
});

const SUMMARY = {
  date: "2026-12-10",
  cut: "2026-12-11T00:00:00Z",
  closed_block: 123,
  positions: 3,
  value: 600,
  cost_basis: 480,
  value_by_source: { settlement: 100, mark: 450, basis: 50 },
};

const json = (
  body: unknown,
  status = 200,
  headers: Record<string, string> = {},
) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });

const row = (
  asset: string,
  size: number,
  over: Partial<SnapshotRow> = {},
): SnapshotRow => ({
  conditionId: "0xc",
  asset,
  outcome: "Yes",
  title: `M ${asset}`,
  slug: null,
  eventSlug: null,
  size,
  avgPrice: 0.4,
  costBasis: size * 0.4,
  price: 0.5,
  priceSource: "mark",
  value: size * 0.5,
  ...over,
});

const day = (
  date: string,
  rows: SnapshotRow[],
  over: Partial<SnapshotDay> = {},
): SnapshotDay => ({
  wallet: W,
  date,
  summary: null,
  rows,
  rowsRead: rows.length,
  truncated: false,
  fetchedAt: NOW,
  ...over,
});

describe("parse", () => {
  it("reads a row and the summary the way the canary saw them", () => {
    const p = parseSnapshotPage({
      data: [
        rawRow(1, 10),
        rawRow(2, 500, { price_source: "settlement", price: 1 }),
      ],
      pagination: { limit: 2, offset: 0, has_more: true, next_cursor: "abc" },
      summary: SUMMARY,
    });
    expect(p.rawRows).toBe(2);
    expect(p.nextCursor).toBe("abc");
    expect(p.rows[0]).toEqual({
      conditionId: "0xc1",
      asset: "1001",
      outcome: "Yes",
      title: "Market 1",
      slug: "market-1",
      eventSlug: "event-1",
      size: 20,
      avgPrice: 0.4,
      costBasis: 8,
      price: 0.5,
      priceSource: "mark",
      value: 10,
    });
    expect(p.rows[1].priceSource).toBe("settlement");
    expect(p.summary).toEqual({
      date: "2026-12-10",
      cut: "2026-12-11T00:00:00Z",
      positions: 3,
      value: 600,
      costBasis: 480,
      bySource: { settlement: 100, mark: 450, basis: 50 },
    });
  });

  it("drops rows it cannot place, reads a later page without summary, ends on has_more false", () => {
    expect(parseSnapshotRow({ asset: "1", size: 1, value: 1 })).toBeNull();
    expect(parseSnapshotRow({ ...rawRow(1, 1), value: "x" })).toBeNull();
    expect(
      parseSnapshotRow({ ...rawRow(1, 1), price_source: "odd" })?.priceSource,
    ).toBeNull();
    const p = parseSnapshotPage({
      data: [rawRow(3, 1)],
      pagination: { has_more: false, next_cursor: "zzz" },
    });
    expect(p.summary).toBeNull();
    expect(p.nextCursor).toBeNull();
    expect(parseSnapshotPage([1, 2])).toEqual({
      summary: null,
      rows: [],
      rawRows: 0,
      nextCursor: null,
    });
  });
});

describe("days", () => {
  it("only closed UTC days from 2025-12-31 to yesterday", () => {
    expect(lastClosedDay(NOW)).toBe("2026-12-10");
    expect(isSnapshotDay("2026-12-10", NOW)).toBe(true);
    expect(isSnapshotDay("2026-12-11", NOW)).toBe(false);
    expect(isSnapshotDay("2025-12-31", NOW)).toBe(true);
    expect(isSnapshotDay("2025-12-30", NOW)).toBe(false);
    expect(isSnapshotDay("2026-02-30", NOW)).toBe(false);
    expect(isSnapshotDay("2026-1-05", NOW)).toBe(false);
    expect(previousDay("2026-03-01")).toBe("2026-02-28");
    expect(previousDay("2025-12-31")).toBeNull();
  });

  it("keeps the largest positions by value", () => {
    const rows = [row("a", 10), row("b", 300), row("c", 50)];
    expect(topByValue(rows, 2).map((r) => r.asset)).toEqual(["b", "c"]);
  });
});

describe("fetchSnapshotDay", () => {
  it("walks pages with the same filters, keeps the first summary, stops at the page cap", async () => {
    const urls: string[] = [];
    let page = 0;
    const fetcher = async (url: string) => {
      urls.push(url);
      page += 1;
      return json({
        data: [rawRow(page, page * 10)],
        pagination: { has_more: true, next_cursor: `c${page}` },
        ...(page === 1 ? { summary: SUMMARY } : {}),
      });
    };
    const calls: (number | null)[] = [];
    const d = await fetchSnapshotDay(W, "2026-12-10", {
      fetcher,
      afterCall: (h) => calls.push(h),
      nowSec: () => NOW,
    });
    expect(urls.length).toBe(SNAPSHOT_MAX_PAGES);
    expect(urls[0]).toBe(
      `https://data-api.polymarket.com/v2/positions/snapshot?user=${W}&date=2026-12-10&limit=1000`,
    );
    expect(urls[1]).toBe(
      `https://data-api.polymarket.com/v2/positions/snapshot?user=${W}&date=2026-12-10&cursor=c1`,
    );
    expect(d.summary?.value).toBe(600);
    expect(d.rowsRead).toBe(3);
    expect(d.truncated).toBe(true);
    expect(d.rows.map((r) => r.value)).toEqual([30, 20, 10]);
    expect(calls).toEqual([null, null, null]);
  });

  it("throws the status and the retry-after hint on a 429", async () => {
    const fetcher = async () =>
      json({ error: "Too Many Requests", code: "rate_limited" }, 429, {
        "retry-after": "16",
      });
    const hints: (number | null)[] = [];
    const err = await fetchSnapshotDay(W, "2026-12-10", {
      fetcher,
      afterCall: (h) => hints.push(h),
    }).catch((e) => e);
    expect(err).toBeInstanceOf(SnapshotHttpError);
    expect((err as SnapshotHttpError).status).toBe(429);
    expect((err as SnapshotHttpError).retryAfterMs).toBe(16_000);
    expect((err as SnapshotHttpError).message).toBe(
      "HTTP 429: Too Many Requests",
    );
    expect(hints).toEqual([16_000]);
  });
});

describe("store and read", () => {
  it("round-trips a day, lists summaries, and clears days read over 30 days ago", () => {
    const db = openDb(":memory:");
    const old = day("2026-10-01", [row("x", 1)], {
      fetchedAt: NOW - (SNAPSHOT_KEEP_DAYS + 1) * 86_400,
    });
    storeSnapshotDay(db, old);
    expect(readSnapshotDay(db, W, "2026-10-01")).not.toBeNull();
    const d = day("2026-12-10", [row("a", 100), row("b", 5)], {
      summary: {
        date: "2026-12-10",
        cut: null,
        positions: 2,
        value: 52.5,
        costBasis: 42,
        bySource: { settlement: null, mark: 52.5, basis: null },
      },
      rowsRead: 7,
    });
    storeSnapshotDay(db, d);
    expect(readSnapshotDay(db, W, "2026-12-10")).toEqual(d);
    expect(readSnapshotDay(db, W, "2026-10-01")).toBeNull();
    expect(
      readSnapshotSummaries(db, W).map((s) => [s.date, s.summary?.value]),
    ).toEqual([["2026-12-10", 52.5]]);
    db.close();
  });
});

describe("diffSnapshotDays", () => {
  it("opened, added, reduced, closed by token; ignores dust; flags a partial comparison", () => {
    const prev = day("2026-12-09", [
      row("keep", 100),
      row("up", 100),
      row("down", 100),
      row("gone", 40),
      row("dust", 100),
    ]);
    const cur = day("2026-12-10", [
      row("keep", 100),
      row("up", 300),
      row("down", 20),
      row("new", 50),
      row("dust", 100.5),
    ]);
    const { changes, partial } = diffSnapshotDays(prev, cur);
    expect(
      changes.map((c) => [c.kind, c.row.asset, c.sizeBefore, c.sizeAfter]),
    ).toEqual([
      ["added", "up", 100, 300],
      ["reduced", "down", 100, 20],
      ["opened", "new", 0, 50],
      ["closed", "gone", 40, 0],
    ]);
    expect(partial).toBe(false);
    expect(
      diffSnapshotDays(prev, { ...cur, rowsRead: SNAPSHOT_KEEP_ROWS + 10 })
        .partial,
    ).toBe(true);
    expect(diffSnapshotDays({ ...prev, truncated: true }, cur).partial).toBe(
      true,
    );
  });
});

describe("SnapshotQueue", () => {
  const setup = (
    fetchDay: ConstructorParameters<typeof SnapshotQueue>[0]["fetchDay"],
  ) => {
    const db = openDb(":memory:");
    // 队每读完一单就关一次库:测试里同一个内存库一直开着。
    (db as unknown as { close: () => void }).close = () => undefined;
    let now = 1_000_000;
    const sleeps: number[] = [];
    const q = new SnapshotQueue({
      openDb: () => db,
      fetchDay,
      nowMs: () => now,
      sleep: async (ms) => {
        sleeps.push(ms);
        now += ms;
      },
    });
    return { db, q, sleeps, tick: (ms: number) => (now += ms) };
  };
  const flush = () => new Promise((r) => setTimeout(r, 0));

  it("reads one job at a time, spaces upstream calls, stores what it read", async () => {
    const asked: string[] = [];
    const { db, q, sleeps } = setup(async (wallet, date, deps) => {
      await deps?.beforeCall?.();
      asked.push(date);
      deps?.afterCall?.(null);
      return day(date, [row("a", 1)]);
    });
    expect(q.enqueue(W, "2026-12-10")).toBe(true);
    expect(q.enqueue(W, "2026-12-09")).toBe(true);
    expect(q.state(W, "2026-12-09")).toEqual({ state: "queued", position: 1 });
    expect(q.enqueue(W, "2026-12-09")).toBe(true); // 不重复排
    for (let i = 0; i < 5; i++) await flush();
    expect(asked).toEqual(["2026-12-10", "2026-12-09"]);
    expect(sleeps).toEqual([SNAPSHOT_GAP_MS]);
    expect(readSnapshotDay(db, W, "2026-12-09")).not.toBeNull();
    expect(q.state(W, "2026-12-09")).toEqual({ state: "idle" });
    expect(q.length).toBe(0);
  });

  it("waits out a 429 once, then records a failure for a while", async () => {
    let calls = 0;
    const { q, sleeps, tick } = setup(async (wallet, date, deps) => {
      await deps?.beforeCall?.();
      calls += 1;
      deps?.afterCall?.(45_000);
      throw new SnapshotHttpError(429, 45_000, "HTTP 429: Too Many Requests");
    });
    q.enqueue(W, "2026-12-10");
    for (let i = 0; i < 5; i++) await flush();
    expect(calls).toBe(2);
    // 等的是 retry-after 和最小间隔里长的那个。
    expect(sleeps).toEqual([45_000]);
    expect(q.state(W, "2026-12-10")).toEqual({
      state: "failed",
      error: "HTTP 429: Too Many Requests",
      status: 429,
    });
    // 失败记一阵,这段时间里再点不排队。
    q.enqueue(W, "2026-12-10");
    for (let i = 0; i < 3; i++) await flush();
    expect(calls).toBe(2);
    tick(SNAPSHOT_FAILED_TTL_MS);
    expect(q.state(W, "2026-12-10")).toEqual({ state: "idle" });
  });
});
