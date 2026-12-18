import { afterAll, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

// 「预测盘和永续配对」卡(Y11,T33):真库(临时文件),零上游。
const saved = {
  dashDb: process.env.DASH_DB,
  publicReadonly: process.env.PUBLIC_READONLY,
  adminToken: process.env.ADMIN_TOKEN,
};
const dir = mkdtempSync(join(tmpdir(), "perps-pairs-admin-"));
process.env.DASH_DB = join(dir, "test.sqlite");
process.env.PUBLIC_READONLY = "1";
process.env.ADMIN_TOKEN = "test-admin-secret";
vi.stubGlobal(
  "fetch",
  vi.fn(() => {
    throw new Error("管理卡不该调上游");
  }),
);
afterAll(() => {
  vi.unstubAllGlobals();
  rmSync(dir, { recursive: true, force: true });
  process.env.DASH_DB = saved.dashDb;
  process.env.PUBLIC_READONLY = saved.publicReadonly;
  process.env.ADMIN_TOKEN = saved.adminToken;
});

const { GET, POST } = await import("./route");
const { openDb } = await import("../../../../lib/db");
const { writeInstrumentInfo, writeTickers } =
  await import("../../../../lib/perps/store");

const ADMIN = { "x-admin-token": "test-admin-secret" };
const URL_ = "http://x/api/admin/perps-pairs";
const NOW = 1_797_465_600;

function seed() {
  const db = openDb(process.env.DASH_DB!);
  writeTickers(
    db,
    [
      {
        instrumentId: 1,
        symbol: "BTC-USDC",
        indexPrice: 1,
        markPrice: 1,
        lastPrice: 1,
        midPrice: 1,
        openInterest: null,
        openInterestUsd: null,
        longCount: null,
        shortCount: null,
        fundingRate: null,
        nextFundingSec: null,
        atSec: NOW,
      },
    ],
    NOW,
  );
  writeInstrumentInfo(
    db,
    [
      {
        instrumentId: 1,
        symbol: "BTC-USDC",
        category: "crypto",
        displaySymbol: "BTC",
        baseAsset: "BTC",
        maxLeverage: 20,
        riskTiers: [],
        fundingIntervalSec: 3600,
        isolatedOnly: false,
        closeOnly: false,
        settled: false,
      },
    ],
    NOW,
  );
  const ins = db.prepare(
    "INSERT INTO market_latest (condition_id, rank, seen_at, event_slug, event_title) VALUES (?, ?, ?, ?, ?)",
  );
  ins.run("0x1", 1, NOW, "btc-above", "Bitcoin above ___ on Friday?");
  ins.run("0x2", 2, NOW, "fed", "Fed decision in January?");
  db.close();
}

describe("/api/admin/perps-pairs", () => {
  it("没有令牌 401;GET 给配对、覆盖和调研;POST 手工删、手工加,坏 body 400", async () => {
    seed();
    expect((await GET(new Request(URL_))).status).toBe(401);
    const first = await (
      await GET(new Request(URL_, { headers: ADMIN }))
    ).json();
    expect(first.pairs).toEqual([
      expect.objectContaining({
        eventSlug: "btc-above",
        perpSlug: "btc-usdc",
        source: "rule",
      }),
    ]);
    expect(first.research.perpsAccounts).toBe(0);
    const post = (body: unknown) =>
      POST(
        new Request(URL_, {
          method: "POST",
          headers: { ...ADMIN, "content-type": "application/json" },
          body: JSON.stringify(body),
        }),
      );
    const removed = await (
      await post({ op: "remove", eventSlug: "btc-above", perpSlug: "btc-usdc" })
    ).json();
    expect(removed.pairs).toEqual([]);
    const added = await (
      await post({ op: "add", eventSlug: "fed", perpSlug: "btc-usdc" })
    ).json();
    expect(added.pairs).toEqual([
      expect.objectContaining({ eventSlug: "fed", source: "manual" }),
    ]);
    expect(
      (await post({ op: "drop", eventSlug: "x", perpSlug: "y" })).status,
    ).toBe(400);
  });
});
