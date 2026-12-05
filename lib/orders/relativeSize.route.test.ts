import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "../db";
import {
  FEED_VIEW_NOW,
  SCAN_VIEW_TRADES,
  seedFeedViewDb,
} from "./fixtures/feedView";
import { clearRelativeCache, relativeSizes } from "./relativeSize";
import { withRelativeSizes, type WalletOrders } from "./walletOrders";

// 相对大小（拆单聚合 S29，P27）接到三处接口上：
//   - 不带 relative、relative 不是 1、按成交时，响应和不带一样（逐字节）；
//   - 带 relative=1 按订单时，每张合单多一个 order.relative；
//   - 「不含这张」：引擎合单按合单号，成交页现切的按同市场、时间重叠，钱包页的链按根。

vi.mock("../polymarket", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../polymarket")>();
  return {
    ...actual,
    getTradesWindowDeep: async () => ({
      trades: SCAN_VIEW_TRADES,
      truncated: false,
      effectiveSinceSec: undefined,
    }),
  };
});

const NOW = FEED_VIEW_NOW;
const dir = mkdtempSync(join(tmpdir(), "relative-size-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const wallet = (n: number): string => `0xfeed${String(n).padStart(36, "0")}`;
const cid = (n: number): string => `0xc0de${String(n).padStart(60, "0")}`;

/** 钱包 3 另外五张合单（市场 9，1–5 千），中位数 3 千。 */
function seedHistory(db: DB): void {
  const ins = db.prepare(
    `INSERT INTO orders (id, open_key, root_id, seq, role, wallet, asset, side, condition_id,
       first_ts, last_ts, fills, usd, shares, state, fired_at, mode, rule_version)
     VALUES (?, ?, ?, 0, 'root', ?, 'tok-9', 'BUY', ?, ?, ?, 1, ?, 1, 'closed', ?, 'live', 1)`,
  );
  for (let k = 1; k <= 5; k++) {
    const ts = NOW - k * 86_400;
    ins.run(
      100 + k,
      `h${k}`,
      100 + k,
      wallet(3),
      cid(9),
      ts,
      ts + 30,
      k * 1000,
      ts,
    );
  }
  // 91 天前的一张不算。
  const old = NOW - 91 * 86_400;
  ins.run(120, "h-old", 120, wallet(3), cid(9), old, old, 1, old);
  const snap = db.prepare(
    "INSERT INTO market_latest (condition_id, rank, seen_at, vol24) VALUES (?, 1, ?, ?)",
  );
  snap.run(cid(3), NOW - 60, 440_000);
  snap.run(cid(1), NOW - 3600, 1_000_000);
}

type Route = { GET: (req: Request) => Promise<Response> };

async function text(route: Route, path: string): Promise<string> {
  const res = await route.GET(new Request(`http://localhost${path}`));
  return `${res.status} ${await res.text()}`;
}

describe("三处接口（种子库，此刻 2026-12-03 12:00 UTC）", () => {
  let whale: Route;
  let scan: Route;

  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW * 1000);
    process.env.DASH_DB = join(dir, "seed.sqlite");
    const db = openDb(process.env.DASH_DB);
    seedFeedViewDb(db);
    seedHistory(db);
    db.close();
    clearRelativeCache();
    whale = await import("../../app/api/whale-feed/route");
    scan = await import("../../app/api/scan/route");
  });
  afterAll(() => {
    vi.useRealTimers();
  });

  it("不是 1 的值、按成交时和不带一样", async () => {
    for (const [route, base, extra] of [
      [whale, "/api/whale-feed?view=order", "&relative=2"],
      [whale, "/api/whale-feed?kind=trade", "&relative=1"],
      [scan, "/api/scan?view=order", "&relative=true"],
      [scan, "/api/scan?minUsd=5000", "&relative=1"],
    ] as const) {
      const plain = await text(route, base);
      expect(plain).not.toContain("relative");
      expect(await text(route, base + extra)).toBe(plain);
    }
  });

  it("鲸鱼动态：引擎合单按合单号去掉自己；行情快照新的给比例，旧的写 stale", async () => {
    const res = await whale.GET(
      new Request(
        "http://localhost/api/whale-feed?kind=trade&view=order&relative=1",
      ),
    );
    const body = (await res.json()) as { items: any[] };
    const byWallet = (n: number) =>
      body.items.find((i) => i.wallet === wallet(n) && i.order);
    const w3 = byWallet(3);
    expect(w3.order.id).toBe(1);
    expect(w3.order.relative).toEqual({
      wallet: 44_000 / 3000,
      walletOrders: 5,
      market: 0.1,
      marketNote: null,
    });
    const w1 = byWallet(1);
    expect(w1.order.relative).toEqual({
      wallet: null,
      walletOrders: 0,
      market: null,
      marketNote: "stale",
    });
    // 没有快照的市场是 missing。
    expect(byWallet(4).order.relative.marketNote).toBe("missing");
  });

  it("成交页按订单：现切的合单去掉同市场、时间重叠的引擎合单", async () => {
    const res = await scan.GET(
      new Request("http://localhost/api/scan?view=order&relative=1"),
    );
    const body = (await res.json()) as { trades: any[] };
    const w3 = body.trades.find((t) => t.wallet === wallet(3));
    expect(Math.round(w3.usd)).toBe(41_000);
    expect(w3.order.relative.walletOrders).toBe(5);
    expect(w3.order.relative.wallet).toBeCloseTo(41_000 / 3000, 9);
    expect(w3.order.relative.market).toBeCloseTo(41_000 / 440_000, 9);
    expect(body.trades.every((t) => t.order.relative)).toBe(true);
  });
});

describe("钱包页出手记录", () => {
  it("链按根去掉整条链，现切的按重叠去掉", () => {
    const db = openDb(join(dir, "wallet.sqlite"));
    seedFeedViewDb(db);
    seedHistory(db);
    clearRelativeCache();
    const row = (over: Record<string, unknown>) =>
      ({
        conditionId: cid(9),
        firstTs: NOW - 86_400,
        lastTs: NOW - 86_400 + 30,
        ...over,
      }) as unknown as WalletOrders["rows"][number];
    const orders = {
      rows: [
        row({ key: "chain:101", usd: 9_000 }),
        row({
          key: "alerts:x",
          usd: 41_000,
          conditionId: cid(3),
          firstTs: NOW - 600,
          lastTs: NOW - 590,
        }),
      ],
    } as unknown as WalletOrders;
    const out = withRelativeSizes(db, wallet(3), orders, NOW);
    // 链 101 去掉后剩 2–5 千和 4.4 万：中位数 4 千。
    expect(out.rows[0].relative).toMatchObject({
      wallet: 9_000 / 4000,
      walletOrders: 5,
      marketNote: "missing",
    });
    // 现切的那一行和合单 1 重叠：去掉它，剩 1–5 千。
    expect(out.rows[1].relative).toMatchObject({
      wallet: 41_000 / 3000,
      walletOrders: 5,
      market: 41_000 / 440_000,
    });
    expect(
      withRelativeSizes(db, wallet(3), { rows: [] } as never, NOW),
    ).toEqual({ rows: [] });
    db.close();
  });

  it("钱包合单金额在进程里缓存 10 分钟", () => {
    const db = openDb(join(dir, "cache.sqlite"));
    seedHistory(db);
    clearRelativeCache();
    const input = {
      wallet: wallet(3),
      conditionId: null,
      usd: 6000,
      firstTs: 0,
      lastTs: 0,
    };
    const t0 = 1_000_000;
    expect(relativeSizes(db, [input], NOW, t0)[0].walletOrders).toBe(5);
    db.prepare("DELETE FROM orders WHERE id = 101").run();
    expect(relativeSizes(db, [input], NOW, t0 + 599_000)[0].walletOrders).toBe(
      5,
    );
    expect(relativeSizes(db, [input], NOW, t0 + 600_000)[0].walletOrders).toBe(
      4,
    );
    db.close();
  });
});
