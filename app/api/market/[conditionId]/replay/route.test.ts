import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { Trade } from "../../../../../lib/types";

// 复盘路由。只 mock 网络边界(gamma 元数据、两种曲线、市场成交窗口);
// 告警标记读真库(临时文件),区间规则、视图选择、缓存、限流封套全真。
const up = vi.hoisted(() => ({
  meta: vi.fn(),
  fine: vi.fn(),
  full: vi.fn(),
  window: vi.fn(),
}));
// 叠层读本地库;打开这个开关模拟读失败(只缺叠层,曲线照给)。
const overlayFail = vi.hoisted(() => ({ on: false }));

vi.mock("../../../../../lib/gamma", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../../../../lib/gamma")>();
  return { ...actual, getMarketMeta: up.meta };
});
vi.mock("../../../../../lib/priceHistoryV2", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../../../../lib/priceHistoryV2")>();
  return { ...actual, fetchFineSeries: up.fine };
});
vi.mock("../../../../../lib/priceHistory", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../../../../lib/priceHistory")>();
  return { ...actual, fetchPriceSeries: up.full };
});
vi.mock("../../../../../lib/marketBrief", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../../../../lib/marketBrief")>();
  return { ...actual, fetchMarketWindow: up.window };
});
vi.mock("../../../../../lib/replayOverlay", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../../../../lib/replayOverlay")>();
  return {
    ...actual,
    loadReplayOverlay: (
      ...args: Parameters<typeof actual.loadReplayOverlay>
    ) => {
      if (overlayFail.on) throw new Error("overlay boom");
      return actual.loadReplayOverlay(...args);
    },
  };
});

import { GET } from "./route";
import { openDb } from "../../../../../lib/db";
import { resetRateLimiter } from "../../../../../lib/apiGuard";

const saved = {
  dashDb: process.env.DASH_DB,
  publicReadonly: process.env.PUBLIC_READONLY,
};
const dir = mkdtempSync(join(tmpdir(), "market-replay-route-"));

beforeAll(() => {
  process.env.DASH_DB = join(dir, "test.sqlite");
  process.env.PUBLIC_READONLY = "false";
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
  process.env.DASH_DB = saved.dashDb;
  process.env.PUBLIC_READONLY = saved.publicReadonly;
});

beforeEach(() => {
  up.meta.mockReset();
  up.fine.mockReset();
  up.full.mockReset();
  up.window.mockReset();
  resetRateLimiter();
});

const DAY = 86_400;
const now = () => Math.floor(Date.now() / 1000);
// 每个用例一个市场:路由的 promise 缓存是模块级的,换市场就不串。
let n = 0;
const nextCid = () => `0x${(++n).toString(16).padStart(64, "0")}`;

const meta = (
  cid: string,
  over: Partial<{
    closed: boolean;
    endDate: string;
    outcomePrices: number[];
  }> = {},
) => ({
  [cid]: {
    conditionId: cid,
    outcomes: ["Yes", "No"],
    clobTokenIds: ["TOK_YES", "TOK_NO"],
    closed: false,
    ...over,
  },
});

const trade = (cid: string, over: Partial<Trade>): Trade => ({
  proxyWallet: "0xw",
  side: "BUY",
  asset: "TOK_YES",
  conditionId: cid,
  size: 20_000,
  price: 0.6,
  timestamp: now() - 3600,
  title: "t",
  slug: "s",
  eventSlug: "e",
  outcome: "Yes",
  outcomeIndex: 0,
  transactionHash: `0x${Math.random().toString(16).slice(2)}`,
  ...over,
});

function seedOverlay(cid: string, t: number) {
  const db = openDb(process.env.DASH_DB as string);
  try {
    db.prepare(
      `INSERT INTO market_tilt_history (condition_id, ts, lead_outcome, minor_outcome, minor_net_usd, tilt_pct)
       VALUES (?, ?, 'No', 'Yes', 6000, 0.8)`,
    ).run(cid, t - 3600);
    const day = (ts: number) => new Date(ts * 1000).toISOString().slice(0, 10);
    db.prepare(
      `INSERT INTO smart_positions_daily (day, condition_id, outcome_index, outcome, title, wallets, value_usd, cost_usd, size, snapshot_ts)
       VALUES (?, ?, 0, 'Yes', 't', 3, 40000, 30000, 80000, ?)`,
    ).run(day(t - 2 * DAY), cid, t - 2 * DAY);
    db.prepare(
      "INSERT INTO market_oi (snap_day, condition_id, value, read_at, neg_risk) VALUES (?, ?, 250000, ?, 0)",
    ).run(day(t - DAY), cid, t - DAY);
  } finally {
    db.close();
  }
}

function seedAlert(cid: string, ts: number, price = 0.55) {
  const db = openDb(process.env.DASH_DB as string);
  try {
    db.prepare(
      "INSERT INTO alerts (type, dedup_key, payload, created_at) VALUES (?, ?, ?, ?)",
    ).run(
      "large",
      `k${cid}${ts}`,
      JSON.stringify({
        proxyWallet: "0xw",
        side: "BUY",
        price,
        size: 30_000,
        timestamp: ts,
        conditionId: cid,
        outcomeIndex: 0,
        outcome: "Yes",
      }),
      ts,
    );
  } finally {
    db.close();
  }
}

const fineOk = (from: number, to: number, price = 0.5) => {
  const points: { t: number; p: number }[] = [];
  for (let t = Math.ceil(from / 60) * 60; t < to; t += 60) {
    points.push({ t, p: price });
  }
  return { points, truncated: false };
};

async function call(cid: string, view?: string, headers?: HeadersInit) {
  const qs = view ? `?view=${view}` : "";
  const res = await GET(
    new Request(`http://x/api/market/${cid}/replay${qs}`, { headers }),
    { params: Promise.resolve({ conditionId: cid }) },
  );
  return { res, body: await res.json() };
}

describe("/api/market/[conditionId]/replay", () => {
  it("坏 conditionId、坏 view → 400,不打上游", async () => {
    expect((await call("0x123")).res.status).toBe(400);
    expect((await call(nextCid(), "1h")).res.status).toBe(400);
    expect(up.meta).not.toHaveBeenCalled();
  });

  it("未收盘市场默认近 7 天:1 分钟曲线到现在 + 大额成交映射成圈 + 窗口内告警,更早的只报个数", async () => {
    const cid = nextCid();
    up.meta.mockResolvedValue(meta(cid));
    const t = now();
    up.fine.mockImplementation(async (_tok: string, s: number) => fineOk(s, t));
    up.window.mockResolvedValue({
      trades: [
        trade(cid, { timestamp: t - 7200, price: 0.6, size: 20_000 }),
        trade(cid, {
          timestamp: t - 3600,
          outcomeIndex: 1,
          outcome: "No",
          asset: "TOK_NO",
          side: "SELL",
          price: 0.3,
          size: 200_000,
        }),
      ],
      truncated: false,
    });
    seedAlert(cid, t - 10 * DAY); // 早于 7 天
    seedAlert(cid, t - 2 * DAY);

    const { res, body } = await call(cid);
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("public, max-age=60");
    // 曲线:token 0,7 天前起,到现在(不带终点)
    expect(up.fine).toHaveBeenCalledTimes(1);
    const [tok, start, end] = up.fine.mock.calls[0];
    expect(tok).toBe("TOK_YES");
    expect(Math.abs(start - (t - 7 * DAY))).toBeLessThanOrEqual(2);
    expect(end).toBeNull();
    // 成交:本站大单门槛(默认 $10k),从窗口起点翻
    expect(up.window).toHaveBeenCalledWith(cid, {
      minUsd: 10_000,
      sinceSec: start,
    });
    expect(up.full).not.toHaveBeenCalled();

    expect(body).toMatchObject({
      view: "7d",
      fineAvailable: true,
      fineError: null,
      bucketSec: 60,
      binary: true,
      outcome: "Yes",
      seriesTruncated: false,
      earlierMarkers: 1,
      markersCapped: false,
      tradesTruncated: false,
      tradesError: null,
      tradeFloorUsd: 10_000,
      tradeTiersUsd: [10_000, 50_000],
    });
    expect(body.series.length).toBeGreaterThan(7 * 1440 - 5);
    expect(body.startTs).toBe(body.series[0].t);
    expect(body.markers.map((m: { ts: number }) => m.ts)).toEqual([
      t - 2 * DAY,
    ]);
    expect(body.trades).toEqual([
      {
        ts: t - 7200,
        side: "BUY",
        price: 0.6,
        usd: 12_000,
        outcome: "Yes",
        mappedFromOtherSide: false,
      },
      {
        ts: t - 3600,
        side: "SELL",
        price: 0.7,
        usd: 60_000,
        outcome: "No",
        mappedFromOtherSide: true,
      },
    ]);
  });

  it("新市场不满 7 天:横轴从第一个点起", async () => {
    const cid = nextCid();
    up.meta.mockResolvedValue(meta(cid));
    const t = now();
    up.fine.mockResolvedValue(fineOk(t - 2 * DAY, t));
    up.window.mockResolvedValue({ trades: [], truncated: false });
    const { body } = await call(cid);
    expect(body.view).toBe("7d");
    expect(body.startTs).toBe(Math.ceil((t - 2 * DAY) / 60) * 60);
    expect(body.trades).toEqual([]);
  });

  it("7 天内收盘:曲线截到结算后 2h(带终点),虚线结算价照给", async () => {
    const cid = nextCid();
    const t = now();
    const endDateSec = t - 3 * DAY;
    up.meta.mockResolvedValue(
      meta(cid, {
        closed: true,
        endDate: new Date(endDateSec * 1000).toISOString(),
        outcomePrices: [1, 0],
      }),
    );
    up.fine.mockImplementation(async (_tok: string, s: number, e: number) =>
      fineOk(s, e),
    );
    up.window.mockResolvedValue({ trades: [], truncated: false });
    const { body } = await call(cid);
    expect(up.fine.mock.calls[0][2]).toBe(endDateSec + 2 * 3600);
    expect(body).toMatchObject({
      view: "7d",
      closed: true,
      resolutionPrice: 1,
      endTs: endDateSec + 2 * 3600,
    });
  });

  it("曲线没取到:退回全程并带上原因,这份不让浏览器缓存", async () => {
    const cid = nextCid();
    up.meta.mockResolvedValue(meta(cid));
    vi.spyOn(console, "warn").mockImplementation(() => {});
    up.fine.mockRejectedValue(new Error("fetchFineSeries 503"));
    up.window.mockResolvedValue({ trades: [], truncated: false });
    up.full.mockResolvedValue([
      { t: now() - 600, p: 0.42 },
      { t: now() - 1200, p: 0.4 },
    ]);
    const { res, body } = await call(cid);
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(body).toMatchObject({
      view: "full",
      fineAvailable: true,
      fineError: "fetchFineSeries 503",
      bucketSec: 600,
      trades: null,
    });
    // 全程的点照旧按时间排好
    expect(body.series.map((p: { p: number }) => p.p)).toEqual([0.4, 0.42]);
  });

  it("成交没取到:曲线照给,只缺空心圈,带原因,不让浏览器缓存", async () => {
    const cid = nextCid();
    up.meta.mockResolvedValue(meta(cid));
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const t = now();
    up.fine.mockResolvedValue(fineOk(t - DAY, t));
    up.window.mockRejectedValue(new Error("fetchMarketWindow 429"));
    const { res, body } = await call(cid);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(body).toMatchObject({
      view: "7d",
      trades: null,
      tradesError: "fetchMarketWindow 429",
    });
    expect(body.series.length).toBeGreaterThan(0);
  });

  it("?view=full:只拉 CLOB 曲线,不碰 1 分钟曲线和成交", async () => {
    const cid = nextCid();
    up.meta.mockResolvedValue(meta(cid));
    up.full.mockResolvedValue([{ t: now() - 600, p: 0.4 }]);
    const { res, body } = await call(cid, "full");
    expect(res.headers.get("Cache-Control")).toBe("public, max-age=300");
    expect(up.fine).not.toHaveBeenCalled();
    expect(up.window).not.toHaveBeenCalled();
    expect(body).toMatchObject({
      view: "full",
      fineAvailable: true,
      fineError: null,
      earlierMarkers: 0,
      trades: null,
    });
  });

  it("收盘早于 7 天前:没有 1 分钟数据,默认就给全程,fineAvailable=false", async () => {
    const cid = nextCid();
    up.meta.mockResolvedValue(
      meta(cid, {
        closed: true,
        endDate: new Date((now() - 30 * DAY) * 1000).toISOString(),
      }),
    );
    up.full.mockResolvedValue([{ t: now() - 30 * DAY, p: 0.4 }]);
    for (const view of [undefined, "7d"]) {
      const { body } = await call(cid, view);
      expect(body).toMatchObject({
        view: "full",
        fineAvailable: false,
        fineError: null,
      });
    }
    expect(up.fine).not.toHaveBeenCalled();
  });

  it("两分钟内重复查看同一市场:曲线和成交都不重拉", async () => {
    const cid = nextCid();
    up.meta.mockResolvedValue(meta(cid));
    const t = now();
    up.fine.mockResolvedValue(fineOk(t - DAY, t));
    up.window.mockResolvedValue({ trades: [], truncated: false });
    await call(cid);
    await call(cid, "7d");
    expect(up.fine).toHaveBeenCalledTimes(1);
    expect(up.window).toHaveBeenCalledTimes(1);
  });

  it("token 元数据缺失 → 404", async () => {
    const cid = nextCid();
    up.meta.mockResolvedValue({});
    const { res } = await call(cid);
    expect(res.status).toBe(404);
  });

  it("公开部署按视图收费:近 7 天一次 6 个单位,全程 2 个(匿名每分钟 30)", async () => {
    process.env.PUBLIC_READONLY = "1";
    try {
      const cid = nextCid();
      up.meta.mockResolvedValue(meta(cid));
      const t = now();
      up.fine.mockResolvedValue(fineOk(t - DAY, t));
      up.window.mockResolvedValue({ trades: [], truncated: false });
      up.full.mockResolvedValue([{ t: t - 600, p: 0.4 }]);
      const ip = { "x-forwarded-for": "203.0.113.7" };
      for (let i = 0; i < 5; i++) {
        expect((await call(cid, undefined, ip)).res.status).toBe(200);
      }
      // 已用 30:再要一次近 7 天超了,要一次全程也超了
      expect((await call(cid, undefined, ip)).res.status).toBe(429);

      resetRateLimiter();
      const other = { "x-forwarded-for": "203.0.113.8" };
      for (let i = 0; i < 15; i++) {
        expect((await call(cid, "full", other)).res.status).toBe(200);
      }
      expect((await call(cid, "full", other)).res.status).toBe(429);
    } finally {
      process.env.PUBLIC_READONLY = "false";
    }
  });

  it("叠层:两种视图都带上本地三张表的读数,按这一份的时间窗切好", async () => {
    const cid = nextCid();
    up.meta.mockResolvedValue(meta(cid));
    const t = now();
    up.fine.mockImplementation(async (_tok: string, s: number) => fineOk(s, t));
    up.window.mockResolvedValue({ trades: [], truncated: false });
    up.full.mockResolvedValue([{ t: t - 600, p: 0.4 }]);
    seedOverlay(cid, t);

    const { body } = await call(cid);
    expect(body.view).toBe("7d");
    expect(body.overlay).toMatchObject({
      curveOutcome: "Yes",
      otherOutcome: "No",
      tiltUnsupported: null,
      oiNegRisk: false,
    });
    // 领先的是 No(80%),曲线那一边 Yes 占 20%
    expect(body.overlay.tilt).toHaveLength(1);
    expect(body.overlay.tilt[0].share).toBeCloseTo(0.2, 10);
    expect(body.overlay.holdings).toEqual([
      expect.objectContaining({
        curve: { valueUsd: 40_000, costUsd: 30_000, wallets: 3 },
        other: null,
      }),
    ]);
    expect(body.overlay.oi).toEqual([
      expect.objectContaining({ ts: t - DAY, valueUsd: 250_000 }),
    ]);

    const full = await call(cid, "full");
    expect(full.body.view).toBe("full");
    expect(full.body.overlay.tilt).toHaveLength(1);
  });

  it("叠层读失败:只缺叠层(null),曲线照给", async () => {
    const cid = nextCid();
    up.meta.mockResolvedValue(meta(cid));
    const t = now();
    up.fine.mockImplementation(async (_tok: string, s: number) => fineOk(s, t));
    up.window.mockResolvedValue({ trades: [], truncated: false });
    overlayFail.on = true;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const { res, body } = await call(cid);
      expect(res.status).toBe(200);
      expect(body.overlay).toBeNull();
      expect(body.series.length).toBeGreaterThan(0);
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining("[replay] overlay failed"),
      );
    } finally {
      overlayFail.on = false;
      warn.mockRestore();
    }
  });
});
