import { describe, expect, it, vi } from "vitest";
import {
  FINE_CHUNK_SEC,
  fetchFineSeries,
  fetchHourlySeries,
  parseFineRows,
  splitFineWindow,
  stitchFineRows,
} from "./priceHistoryV2";

// 复盘图的 1 分钟曲线。形状照 11-03 线上实测:{data:[{timestamp, price,
// resolution_seconds}], pagination:{limit, offset, has_more, next_cursor}},
// 旧的在前;60 秒网格行 resolution_seconds = 60,末尾的真实成交点是 0。

const DAY = 86_400;
const NOW = 1_793_708_700; // 2026-11-03T12:25:00Z
const TOKEN =
  "25869296386911654049715489068824757745174681288397238521780118949553760488529";

const page = (
  rows: { timestamp: number; price: number; resolution_seconds?: number }[],
  next: string | null = null,
) =>
  new Response(
    JSON.stringify({
      data: rows,
      pagination: {
        limit: 10000,
        offset: 0,
        has_more: next != null,
        next_cursor: next,
      },
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );

const grid = (from: number, to: number, price = 0.5) => {
  const rows: {
    timestamp: number;
    price: number;
    resolution_seconds: number;
  }[] = [];
  for (let t = from; t < to; t += 60) {
    rows.push({ timestamp: t, price, resolution_seconds: 60 });
  }
  return rows;
};

describe("parseFineRows", () => {
  it("线上形状逐行读;坏行(缺字段、价格不在 0–1、非数字)跳过", () => {
    expect(
      parseFineRows([
        { timestamp: 100, price: 0.355, resolution_seconds: 60 },
        { timestamp: 160, price: 0.36 },
        { timestamp: 170, price: 0.361, resolution_seconds: 0 },
        { timestamp: 220, price: 1.2, resolution_seconds: 60 },
        { timestamp: 280, price: "0.4", resolution_seconds: 60 },
        { price: 0.4, resolution_seconds: 60 },
        null,
      ]),
    ).toEqual([
      { t: 100, p: 0.355, rps: 60 },
      { t: 160, p: 0.36, rps: null },
      { t: 170, p: 0.361, rps: 0 },
    ]);
  });
});

describe("splitFineWindow", () => {
  it("近 7 天到现在:切成 2+2+2+1 天四段,最后一段不带 end", () => {
    const start = NOW - 7 * DAY;
    expect(splitFineWindow(start, null, NOW)).toEqual([
      { start, end: start + 2 * DAY },
      { start: start + 2 * DAY, end: start + 4 * DAY },
      { start: start + 4 * DAY, end: start + 6 * DAY },
      { start: start + 6 * DAY, end: null },
    ]);
  });

  it("显式终点:最后一段截到 end;正好整除时不多出空段", () => {
    expect(splitFineWindow(0, 3 * DAY, NOW)).toEqual([
      { start: 0, end: 2 * DAY },
      { start: 2 * DAY, end: 3 * DAY },
    ]);
    expect(splitFineWindow(0, 2 * FINE_CHUNK_SEC, NOW)).toHaveLength(2);
  });

  it("起点不早于终点:没有段", () => {
    expect(splitFineWindow(NOW, null, NOW)).toEqual([]);
    expect(splitFineWindow(500, 400, NOW)).toEqual([]);
  });
});

describe("stitchFineRows", () => {
  it("各段拼起来按时间排好;同一时刻留后来的那行", () => {
    expect(
      stitchFineRows([
        [
          { t: 180, p: 0.3, rps: 60 },
          { t: 240, p: 0.31, rps: 60 },
        ],
        [
          { t: 60, p: 0.1, rps: 60 },
          { t: 120, p: 0.2, rps: 60 },
          { t: 180, p: 0.33, rps: 60 },
        ],
      ]),
    ).toEqual([
      { t: 60, p: 0.1 },
      { t: 120, p: 0.2 },
      { t: 180, p: 0.33 },
      { t: 240, p: 0.31 },
    ]);
  });

  it("resolution_seconds = 0 的点只留整条线最后那个(最新成交 / 结算点)", () => {
    expect(
      stitchFineRows([
        [
          { t: 60, p: 0.1, rps: 60 },
          { t: 95, p: 0.12, rps: 0 }, // 段尾点,夹在网格中间:不画
        ],
        [
          { t: 120, p: 0.2, rps: 60 },
          { t: 151, p: 0.25, rps: 0 }, // 整条线的最后一个:留
        ],
      ]),
    ).toEqual([
      { t: 60, p: 0.1 },
      { t: 120, p: 0.2 },
      { t: 151, p: 0.25 },
    ]);
  });
});

describe("fetchFineSeries", () => {
  // 按 URL 里的 start 应答:每段给自己的网格,最后一段再补一个最新成交点。
  const byChunk = (lastTick: { timestamp: number; price: number } | null) =>
    vi.fn(async (url: string) => {
      const q = new URL(url).searchParams;
      const start = Number(q.get("start"));
      const end = q.get("end") ? Number(q.get("end")) : NOW;
      const rows: {
        timestamp: number;
        price: number;
        resolution_seconds: number;
      }[] = grid(start, end);
      if (!q.get("end") && lastTick) {
        rows.push({ ...lastTick, resolution_seconds: 0 });
      }
      return page(rows);
    });

  it("七天并发四段:同一组参数,起点对齐整分钟,只有最后一段不带 end", async () => {
    const fetcher = byChunk(null);
    await fetchFineSeries(TOKEN, NOW - 7 * DAY + 17, null, {
      nowSec: NOW,
      fetcher,
    });
    const urls = fetcher.mock.calls.map((c) => new URL(c[0]));
    expect(urls).toHaveLength(4);
    const start = Math.floor((NOW - 7 * DAY + 17) / 60) * 60;
    for (const [i, u] of urls.entries()) {
      expect(u.origin + u.pathname).toBe(
        "https://data-api.polymarket.com/v2/prices-history",
      );
      expect(u.searchParams.get("token_id")).toBe(TOKEN);
      expect(u.searchParams.get("bucket_seconds")).toBe("60");
      expect(u.searchParams.get("limit")).toBe("10000");
      expect(u.searchParams.get("start")).toBe(String(start + i * 2 * DAY));
      expect(u.searchParams.has("cursor")).toBe(false);
    }
    expect(urls.map((u) => u.searchParams.get("end"))).toEqual([
      String(start + 2 * DAY),
      String(start + 4 * DAY),
      String(start + 6 * DAY),
      null,
    ]);
  });

  it("拼成一条逐分钟连续的线,末尾是最新成交点", async () => {
    const start = NOW - 7 * DAY;
    const got = await fetchFineSeries(TOKEN, start, null, {
      nowSec: NOW,
      fetcher: byChunk({ timestamp: NOW - 13, price: 0.61 }),
    });
    expect(got.truncated).toBe(false);
    const pts = got.points;
    expect(pts[0].t).toBe(start);
    // 网格逐分钟连续:段与段之间不缺、不重
    for (let i = 1; i < pts.length - 1; i++) {
      expect(pts[i].t - pts[i - 1].t).toBe(60);
    }
    expect(pts.length).toBe(7 * 1440 + 1);
    expect(pts[pts.length - 1]).toEqual({ t: NOW - 13, p: 0.61 });
  });

  it("任何一段第一页没答上来:整体抛,带状态码 —— 缺一段会被读成没成交", async () => {
    const fetcher = vi.fn(async (url: string) =>
      new URL(url).searchParams.get("end") == null
        ? new Response("busy", { status: 503 })
        : page(grid(0, 120)),
    );
    await expect(
      fetchFineSeries(TOKEN, NOW - 7 * DAY, null, { nowSec: NOW, fetcher }),
    ).rejects.toThrow("fetchFineSeries 503");
  });

  it("某段报 has_more:带同样的参数和 cursor 续页(不再带 limit),拿完不算截断", async () => {
    const start = NOW - DAY; // 一段
    const fetcher = vi.fn(async (url: string) => {
      const q = new URL(url).searchParams;
      return q.get("cursor") == null
        ? page(grid(start, start + 600), "CUR1")
        : page(grid(start + 600, start + 1200));
    });
    const got = await fetchFineSeries(TOKEN, start, start + 1200, {
      nowSec: NOW,
      fetcher,
    });
    expect(got).toMatchObject({ truncated: false });
    expect(got.points).toHaveLength(20);
    const second = new URL(fetcher.mock.calls[1][0]).searchParams;
    expect(second.get("cursor")).toBe("CUR1");
    expect(second.get("token_id")).toBe(TOKEN);
    expect(second.get("start")).toBe(String(start));
    expect(second.get("end")).toBe(String(start + 1200));
    expect(second.get("bucket_seconds")).toBe("60");
    expect(second.has("limit")).toBe(false);
  });

  it("续页答不上来:留下已拿到的,标截断;页数用完同样标截断", async () => {
    const start = NOW - DAY;
    const failing = vi.fn(async (url: string) =>
      new URL(url).searchParams.get("cursor") == null
        ? page(grid(start, start + 600), "CUR1")
        : new Response("bad cursor", { status: 400 }),
    );
    const a = await fetchFineSeries(TOKEN, start, start + 1200, {
      nowSec: NOW,
      fetcher: failing,
    });
    expect(a.truncated).toBe(true);
    expect(a.points).toHaveLength(10);

    let n = 0;
    const endless = vi.fn(async () => {
      n++;
      return page(grid(start + (n - 1) * 60, start + n * 60), `CUR${n}`);
    });
    const b = await fetchFineSeries(TOKEN, start, start + 1200, {
      nowSec: NOW,
      fetcher: endless,
    });
    expect(b.truncated).toBe(true);
    expect(endless).toHaveBeenCalledTimes(3);
    expect(b.points).toHaveLength(3);
  });

  it("段外的行不要(相邻那段会给)", async () => {
    const start = NOW - DAY;
    const fetcher = vi.fn(async () =>
      page([
        { timestamp: start - 60, price: 0.4, resolution_seconds: 60 },
        { timestamp: start, price: 0.41, resolution_seconds: 60 },
        { timestamp: start + 60, price: 0.42, resolution_seconds: 60 },
        { timestamp: start + 120, price: 0.43, resolution_seconds: 60 },
      ]),
    );
    const got = await fetchFineSeries(TOKEN, start, start + 120, {
      nowSec: NOW,
      fetcher,
    });
    expect(got.points.map((p) => p.t)).toEqual([start, start + 60]);
  });
});

describe("fetchHourlySeries", () => {
  it("一次请求一小时一行;时刻对齐到整点,末尾的实时成交点并进它那一小时;失败抛", async () => {
    const H0 = Math.floor(NOW / 3600) * 3600;
    const fetcher = vi.fn(async (_url: string) =>
      page([
        { timestamp: H0 - 2 * 3600, price: 0.4, resolution_seconds: 3600 },
        { timestamp: H0 - 3600, price: 0.42, resolution_seconds: 3600 },
        { timestamp: H0, price: 0.43, resolution_seconds: 3600 },
        { timestamp: NOW - 13, price: 0.45, resolution_seconds: 0 },
        { timestamp: H0 - 3600, price: 7, resolution_seconds: 3600 },
      ]),
    );
    const got = await fetchHourlySeries(TOKEN, H0 - 2 * 3600 + 120, {
      fetcher,
    });
    expect(got).toEqual([
      { t: H0 - 2 * 3600, p: 0.4 },
      { t: H0 - 3600, p: 0.42 },
      { t: H0, p: 0.45 },
    ]);
    expect(fetcher).toHaveBeenCalledTimes(1);
    const q = new URL(fetcher.mock.calls[0][0]).searchParams;
    expect(q.get("bucket_seconds")).toBe("3600");
    expect(q.get("start")).toBe(String(H0 - 2 * 3600));
    expect(q.get("token_id")).toBe(TOKEN);
    await expect(
      fetchHourlySeries(TOKEN, H0, {
        fetcher: async () => new Response("busy", { status: 503 }),
      }),
    ).rejects.toThrow("fetchHourlySeries 503");
  });
});
