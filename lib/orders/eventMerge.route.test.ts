import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { openDb } from "../db";
import { pageMergeKeys } from "./eventMerge";
import {
  FEED_VIEW_NOW,
  SCAN_VIEW_TRADES,
  seedFeedViewDb,
} from "./fixtures/feedView";

// 同事件分组（拆单聚合 S30，P28）接到两处按订单的接口上：不带 merge、merge 不是 1、按成交时，响应和
// 不带一样（逐字节）；分组本身在 pageMergeKeys 上验。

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

const dir = mkdtempSync(join(tmpdir(), "event-merge-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

type Route = { GET: (req: Request) => Promise<Response> };
async function text(route: Route, path: string): Promise<string> {
  const res = await route.GET(new Request(`http://localhost${path}`));
  return `${res.status} ${await res.text()}`;
}

describe("两处接口", () => {
  let whale: Route;
  let scan: Route;
  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(FEED_VIEW_NOW * 1000);
    process.env.DASH_DB = join(dir, "seed.sqlite");
    const db = openDb(process.env.DASH_DB);
    seedFeedViewDb(db);
    db.close();
    whale = await import("../../app/api/whale-feed/route");
    scan = await import("../../app/api/scan/route");
  });
  afterAll(() => {
    vi.useRealTimers();
  });

  it("不是 1 的值、按成交时和不带一样；种子里没有能合的，带 1 也一样", async () => {
    for (const [route, base, extra] of [
      [whale, "/api/whale-feed?view=order", "&merge=2"],
      [whale, "/api/whale-feed?view=order", "&merge=1"],
      [whale, "/api/whale-feed?kind=trade", "&merge=1"],
      [scan, "/api/scan?view=order", "&merge=true"],
      [scan, "/api/scan?view=order", "&merge=1"],
      [scan, "/api/scan?minUsd=5000", "&merge=1"],
    ] as const) {
      const plain = await text(route, base);
      expect(plain).not.toContain('"group"');
      expect(await text(route, base + extra)).toBe(plain);
    }
  });
});

describe("pageMergeKeys", () => {
  it("同一钱包、同一事件、10 秒内的买入共用组里第一张的 key；多结果事件、快照里没有的不分", () => {
    const db = openDb(":memory:");
    const snap = db.prepare(
      "INSERT INTO market_latest (condition_id, rank, seen_at, neg_risk) VALUES (?, 1, 1, ?)",
    );
    snap.run("0xa", 0);
    snap.run("0xb", 0);
    snap.run("0xn1", 1);
    snap.run("0xn2", 1);
    const row = (key: string, cid: string, firstTs: number, ev = "ev") => ({
      key,
      wallet: "0xW",
      eventSlug: ev,
      side: "BUY",
      firstTs,
      conditionId: cid,
    });
    expect(
      pageMergeKeys(db, [
        row("b", "0xB", 105),
        row("a", "0xa", 100),
        row("n1", "0xn1", 100, "neg"),
        row("n2", "0xn2", 101, "neg"),
        row("x", "0xmissing", 100),
      ]),
    ).toEqual(["a", "a", null, null, null]);
  });
});
