import { afterAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

// 告警页的命中流:库是临时文件,行、市场资料、分类全真;只看 U13 补上的两个字段。
const KICKOFF = Date.UTC(2026, 10, 4, 19, 0) / 1000; // 2026-11-04 19:00 UTC

const saved = { dashDb: process.env.DASH_DB };
const dir = mkdtempSync(join(tmpdir(), "alerts-route-"));
// 路由在加载时读 DASH_DB,所以先设再 import。
process.env.DASH_DB = join(dir, "test.sqlite");
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
  process.env.DASH_DB = saved.dashDb;
});

const { GET } = await import("./route");
const { openDb } = await import("../../../lib/db");

type Row = {
  title: string;
  type: string;
  createdAt: number;
  gamePhase: string | null;
  gameStartTs: number | null;
};

describe("GET /api/alerts 的体育相位", () => {
  it("体育市场按入库时刻标赛前 / 赛中,非体育和老行是 null", async () => {
    const db = openDb(process.env.DASH_DB as string);
    try {
      const meta = db.prepare(
        "INSERT INTO market_meta (condition_id, meta_json, fetched_at) VALUES (?, ?, 1)",
      );
      meta.run(
        "0xnba",
        JSON.stringify({
          conditionId: "0xnba",
          v: 4,
          gameStartTime: "2026-11-04 19:00:00+00",
          feeType: "sports_fees_v2",
        }),
      );
      meta.run(
        "0xbtc",
        JSON.stringify({
          conditionId: "0xbtc",
          v: 4,
          gameStartTime: "2026-11-04 19:00:00+00",
          feeType: "crypto_fees_v2",
        }),
      );
      const cat = db.prepare(
        "INSERT INTO event_category (event_slug, category, subcategory, fetched_at) VALUES (?, ?, ?, 1)",
      );
      cat.run("nba-lal-bos", "Sports", "NBA");
      cat.run("btc-window", "Crypto", "Bitcoin");

      const ins = db.prepare(
        "INSERT INTO alerts (type, dedup_key, payload, created_at) VALUES (?, ?, ?, ?)",
      );
      const fill = (cid: string | undefined, slug: string, title: string) =>
        JSON.stringify({
          proxyWallet: "0xabc",
          conditionId: cid,
          side: "BUY",
          size: 100_000,
          price: 0.5,
          title,
          eventSlug: slug,
          outcome: "Lakers",
          transactionHash: "0x01",
        });
      // 大额:成交在开赛前 2.5 小时。
      ins.run(
        "large",
        "k1",
        fill("0xnba", "nba-lal-bos", "pre"),
        KICKOFF - 2.5 * 3600,
      );
      // 共识:检测到的那一轮在开赛 40 分钟后。
      ins.run(
        "consensus",
        "consensus:0xnba:Lakers:3",
        JSON.stringify({
          conditionId: "0xnba",
          eventSlug: "nba-lal-bos",
          title: "live",
          outcome: "Lakers",
          totalNetUsd: 300_000,
          avgBuyPrice: 0.55,
        }),
        KICKOFF + 40 * 60,
      );
      // 带 gameStartTime 的加密窗口盘:不标。
      ins.run(
        "large",
        "k2",
        fill("0xbtc", "btc-window", "crypto"),
        KICKOFF + 60,
      );
      // 老 payload 没有 conditionId:不标。
      ins.run(
        "large",
        "k3",
        fill(undefined, "nba-lal-bos", "legacy"),
        KICKOFF + 120,
      );
    } finally {
      db.close();
    }

    const res = await GET();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { alerts: Row[] };
    const by = (title: string) => body.alerts.find((a) => a.title === title);
    expect(by("pre")).toMatchObject({
      type: "large",
      gamePhase: "pregame",
      gameStartTs: KICKOFF,
    });
    expect(by("live")).toMatchObject({
      type: "consensus",
      gamePhase: "inplay",
      gameStartTs: KICKOFF,
    });
    expect(by("crypto")).toMatchObject({ gamePhase: null, gameStartTs: null });
    expect(by("legacy")).toMatchObject({ gamePhase: null, gameStartTs: null });
    // 顺序还是按入库时刻倒序,相位是按位补的。
    expect(body.alerts.map((a) => a.title)).toEqual([
      "live",
      "legacy",
      "crypto",
      "pre",
    ]);
  });
});

describe("GET /api/alerts 的跟单结论", () => {
  it("有 v1 结论的行带 verdict，别的是 null", async () => {
    const db = openDb(process.env.DASH_DB as string);
    let ids: number[] = [];
    try {
      const ins = db.prepare(
        "INSERT INTO alerts (type, dedup_key, payload, created_at) VALUES ('large', ?, ?, ?)",
      );
      const payload = JSON.stringify({
        conditionId: "0xverdict",
        side: "BUY",
        size: 1000,
        price: 0.6,
        title: "Verdict market",
      });
      ids = [
        Number(ins.run("v-1", payload, 1_900_000_000).lastInsertRowid),
        Number(ins.run("v-2", payload, 1_900_000_001).lastInsertRowid),
      ];
      db.prepare(
        `INSERT INTO follow_verdicts (subject, version, kind, alert_id, condition_id, asset, verdict, reasons, ask, vwap, chase_cents, created_at)
         VALUES (?, 1, 'large', ?, '0xverdict', 'tok', 'pricey', '["chase_over_lower"]', 0.62, 0.6, 2, 1900000010)`,
      ).run(`alert:${ids[0]}`, ids[0]);
    } finally {
      db.close();
    }
    const body = (await (await GET()).json()) as {
      alerts: { id: number; verdict: unknown }[];
    };
    const byId = new Map(body.alerts.map((a) => [a.id, a.verdict]));
    expect(byId.get(ids[0])).toEqual({
      verdict: "pricey",
      reasons: ["chase_over_lower"],
      ask: 0.62,
      vwap: 0.6,
      chaseCents: 2,
    });
    expect(byId.get(ids[1])).toBeNull();
  });
});
