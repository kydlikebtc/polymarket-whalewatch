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

// 对外的复盘。只 mock 网络边界(gamma 元数据、两种曲线、市场成交窗口);告警标记
// 读真库(临时文件),区间规则、视图选择、共享缓存、投影全真。视图与降级的细节由
// 站内路由的测试覆盖(同一份 lib/replayService),这里看对外面的差别:id 归一、
// view 非法回落、degraded、502、与站内共用缓存。
const up = vi.hoisted(() => ({
  meta: vi.fn(),
  fine: vi.fn(),
  full: vi.fn(),
  window: vi.fn(),
}));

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

import { GET } from "./route";
import { GET as siteGET } from "../../../market/[conditionId]/replay/route";
import { openDb } from "../../../../../lib/db";

const saved = {
  dashDb: process.env.DASH_DB,
  publicReadonly: process.env.PUBLIC_READONLY,
};
const dir = mkdtempSync(join(tmpdir(), "market-card-replay-route-"));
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
});

const DAY = 86_400;
const now = () => Math.floor(Date.now() / 1000);
let n = 0;
const nextCid = () => `0x${(++n).toString(16).padStart(64, "a")}`;

const meta = (cid: string) => ({
  [cid]: {
    conditionId: cid,
    outcomes: ["Yes", "No"],
    clobTokenIds: ["TOK_YES", "TOK_NO"],
    closed: false,
  },
});

function seedAlert(cid: string, ts: number) {
  const db = openDb(process.env.DASH_DB as string);
  try {
    db.prepare(
      "INSERT INTO alerts (type, dedup_key, payload, created_at) VALUES ('large', ?, ?, ?)",
    ).run(
      `k${cid}${ts}`,
      JSON.stringify({
        proxyWallet: "0xw",
        side: "BUY",
        price: 0.55,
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

async function call(cid: string, qs = "", site = false) {
  const handler = site ? siteGET : GET;
  const res = await handler(
    new Request(`http://x/api/market-card/${cid}/replay${qs}`),
    { params: Promise.resolve({ conditionId: cid }) },
  );
  return { res, body: (await res.json()) as Record<string, any> };
}

describe("GET /api/market-card/[conditionId]/replay", () => {
  it("坏 id 400,不打上游", async () => {
    const { res, body } = await call("0x123");
    expect(res.status).toBe(400);
    expect(body.error).toBe("invalid conditionId");
    expect(up.meta).not.toHaveBeenCalled();
  });

  it("view 非法静默回落默认(近 7 天);大写 id 归一;带 degraded 与免责声明", async () => {
    const cid = nextCid();
    const t = now();
    up.meta.mockResolvedValue(meta(cid));
    up.fine.mockResolvedValue({ points: [{ t: t - 60, p: 0.5 }], truncated: false });
    up.window.mockResolvedValue({ trades: [], truncated: false });
    seedAlert(cid, t - 2 * DAY);
    const { res, body } = await call(
      cid.toUpperCase().replace("0X", "0x"),
      "?view=1h",
    );
    expect(res.status).toBe(200);
    expect(body).toMatchObject({
      conditionId: cid,
      view: "7d",
      degraded: false,
      fineError: null,
      bucketSec: 60,
    });
    expect(body.markers).toEqual([
      {
        ts: t - 2 * DAY,
        type: "large",
        side: "BUY",
        price: 0.55,
        usd: expect.any(Number),
        outcome: "Yes",
        mappedFromOtherSide: false,
      },
    ]);
    expect(body.notice).toContain("不是信号");
    expect(typeof body.updatedAt).toBe("number");
  });

  it("成交没取到:degraded 为真(稍后重试能拿全);与站内共用曲线缓存", async () => {
    const cid = nextCid();
    const t = now();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    up.meta.mockResolvedValue(meta(cid));
    up.fine.mockResolvedValue({ points: [{ t: t - 60, p: 0.5 }], truncated: false });
    up.window.mockRejectedValue(new Error("trades 503"));
    expect((await call(cid, "", true)).res.status).toBe(200);
    const { body } = await call(cid);
    expect(body).toMatchObject({ degraded: true, trades: null });
    expect(body.tradesError).toContain("trades 503");
    expect(up.fine).toHaveBeenCalledTimes(1);
  });

  it("拿不到 token 元数据 → 404(原样透传)", async () => {
    const cid = nextCid();
    up.meta.mockResolvedValue({});
    const { res } = await call(cid);
    expect(res.status).toBe(404);
  });

  it("全程曲线取不到 → 502", async () => {
    const cid = nextCid();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    up.meta.mockResolvedValue(meta(cid));
    up.full.mockRejectedValue(new Error("prices-history 500"));
    const { res, body } = await call(cid, "?view=full");
    expect(res.status).toBe(502);
    expect(body.error).toContain("prices-history 500");
  });
});
