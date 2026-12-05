import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

// 钱包页「被动建仓」那一行（拆单聚合 S32，P30）：真库（临时文件）+ 真读法，零上游。读法的口径在
// lib/passiveBuilds.test.ts；这里只锁路由自己的事：地址校验、响应形状、缓存头、只给被动的几次。
const saved = { dashDb: process.env.DASH_DB };
const dir = mkdtempSync(join(tmpdir(), "wallet-passive-builds-route-"));
const upstream = vi.fn(() => {
  throw new Error("被动建仓不该调上游");
});
vi.stubGlobal("fetch", upstream);
afterAll(() => {
  vi.unstubAllGlobals();
  rmSync(dir, { recursive: true, force: true });
  process.env.DASH_DB = saved.dashDb;
});

let GET: typeof import("./route").GET;
let openDb: typeof import("../../../../../lib/db").openDb;
let n = 0;
beforeEach(async () => {
  process.env.DASH_DB = join(dir, `t${n++}.sqlite`);
  vi.resetModules();
  ({ GET } = await import("./route"));
  ({ openDb } = await import("../../../../../lib/db"));
});

const WALLET = "0x" + "ab".repeat(20);
const call = async (address: string) => {
  const res = await GET(
    new Request(`http://localhost/api/wallet/${address}/passive-builds`),
    { params: Promise.resolve({ address }) },
  );
  return { res, body: (await res.json()) as Record<string, any> };
};

describe("/api/wallet/{address}/passive-builds", () => {
  it("坏地址 400", async () => {
    expect((await call("0x12")).res.status).toBe(400);
  });

  it("只给被动的几次，带阈值；缓存 60 秒；不调上游", async () => {
    const now = Math.floor(Date.now() / 1000);
    const db = openDb(process.env.DASH_DB as string);
    const ins = db.prepare(
      `INSERT INTO position_builds (wallet, condition_id, outcome_index, outcome, title, event_slug,
         prev_at, at, d_size, d_cost, taker_usd, maker_usd)
       VALUES (?, ?, 0, 'Yes', ?, NULL, ?, ?, 1, ?, ?, 0)`,
    );
    ins.run(WALLET, "0xc1", "Passive", now - 7200, now - 3600, 40_000, 5_000);
    ins.run(WALLET, "0xc2", "Taker", now - 7200, now - 3600, 40_000, 30_000);
    db.close();
    const { res, body } = await call(WALLET.toUpperCase().replace("0X", "0x"));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("public, max-age=60");
    expect(body.rows.map((r: { title: string }) => r.title)).toEqual([
      "Passive",
    ]);
    expect(body.rules).toMatchObject({ walletDays: 90, lagHours: 3 });
    expect(upstream).not.toHaveBeenCalled();
  });
});
