import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { openDb } from "../../../lib/db";
import { GET } from "./route";

// 白名单弹窗的接口:真库(临时文件),零上游。锁 2026-11-03 加的 economicPnl ——
// 全口径盈亏和评分读的净盈亏并排给出,只展示,评分和排序都不动。
const saved = { dashDb: process.env.DASH_DB };
const dir = mkdtempSync(join(tmpdir(), "whitelist-route-"));
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
  process.env.DASH_DB = saved.dashDb;
});

let n = 0;
beforeEach(() => {
  process.env.DASH_DB = join(dir, `t${n++}.sqlite`);
});

function withDb(fn: (db: ReturnType<typeof openDb>) => void) {
  const db = openDb(process.env.DASH_DB as string);
  try {
    fn(db);
  } finally {
    db.close();
  }
}

describe("GET /api/whitelist", () => {
  it("gives the all-in P/L beside the net P/L, best score first", async () => {
    withDb((db) => {
      db.prepare(
        `INSERT INTO smart_wallets (address, score, win_rate, realized_pnl, is_whitelist)
         VALUES ('0xaaa', 60, 0.6, 1000, 0), ('0xbbb', 90, 0.7, 5000, 1)`,
      ).run();
      db.prepare(
        "INSERT INTO wallet_stats (wallet, realized_pnl, economic_pnl, markets_traded) VALUES ('0xbbb', 5000, 4200, 12)",
      ).run();
    });
    const body = (await (await GET()).json()) as {
      wallets: Record<string, unknown>[];
      count: number;
    };
    expect(body.count).toBe(2);
    expect(body.wallets).toEqual([
      {
        address: "0xbbb",
        score: 90,
        winRate: 0.7,
        netPnl: 5000,
        economicPnl: 4200,
        isWhitelist: true,
        isMarketMaker: false,
      },
      {
        address: "0xaaa",
        score: 60,
        winRate: 0.6,
        netPnl: 1000,
        // No cached record yet: unknown, not zero.
        economicPnl: null,
        isWhitelist: false,
        isMarketMaker: false,
      },
    ]);
  });
});
