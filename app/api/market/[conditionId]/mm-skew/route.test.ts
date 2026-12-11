import { afterAll, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

// 市场卡「做市商库存」(下一轮脑暴 W19):真库(临时文件),零上游,fetch 被换成一碰就报错的桩。
const saved = { dashDb: process.env.DASH_DB };
const dir = mkdtempSync(join(tmpdir(), "mm-skew-"));
process.env.DASH_DB = join(dir, "test.sqlite");
const upstream = vi.fn(() => {
  throw new Error("做市商库存不该调上游");
});
vi.stubGlobal("fetch", upstream);
afterAll(() => {
  vi.unstubAllGlobals();
  rmSync(dir, { recursive: true, force: true });
  process.env.DASH_DB = saved.dashDb;
});

const { GET } = await import("./route");
const { openDb } = await import("../../../../../lib/db");

const CID = "0x" + "e".repeat(64);
const OTHER = "0x" + "f".repeat(64);
const MM = "0x" + "a1".repeat(20);
const call = (cid: string) =>
  GET(new Request(`http://x/api/market/${cid}/mm-skew`), {
    params: Promise.resolve({ conditionId: cid }),
  });

describe("/api/market/[cid]/mm-skew", () => {
  it("坏 id 400;没读过是 null;有读数给 skew,回看样本不够 lead 是 null", async () => {
    expect((await call("0x12")).status).toBe(400);
    expect(await (await call(CID)).json()).toEqual({
      conditionId: CID,
      skew: null,
      lead: null,
    });
    const now = Math.floor(Date.now() / 1000);
    const hour = now - (now % 3600);
    const db = openDb(process.env.DASH_DB!);
    const ins = db.prepare(
      `INSERT INTO mm_inventory (condition_id, ts, read_at, outcome0, outcome1, price0, price1, holders0, holders1, mm_wallets, shares0, shares1, top_json)
       VALUES (?, ?, ?, 'Yes', 'No', 0.4, 0.6, 30, 30, ?, ?, ?, ?)`,
    );
    ins.run(
      CID,
      hour,
      now - 60,
      1,
      50_000,
      10_000,
      JSON.stringify([{ wallet: MM, net: 40_000 }]),
    );
    ins.run(CID, hour - 86_400, hour - 86_400 + 90, 1, 0, 20_000, "[]");
    ins.run(OTHER, hour, now - 60, 0, 0, 0, "[]");
    db.close();
    const body = await (
      await call(CID.toUpperCase().replace("0X", "0x"))
    ).json();
    expect(body.conditionId).toBe(CID);
    expect(body.skew).toMatchObject({
      wallets: 1,
      truncated: false,
      net: { longIdx: 0, shares: 40_000, usd: 16_000 },
      top: [{ wallet: MM, net: 40_000, usd: 16_000 }],
      dayAgo: { wallets: 1, net: { longIdx: 1, shares: 20_000 } },
    });
    expect(body.lead).toBeNull();
    // 读过、但前 100 名里没有做市商:skew 照给(wallets 0),页面自己不画。
    const other = await (await call(OTHER)).json();
    expect(other.skew).toMatchObject({ wallets: 0 });
    expect(upstream).not.toHaveBeenCalled();
  });
});
