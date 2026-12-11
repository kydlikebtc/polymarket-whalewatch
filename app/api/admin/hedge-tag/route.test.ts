import { afterAll, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

// 「对冲腿」卡片(下一轮脑暴 W20):真库(临时文件),零上游,fetch 被换成一碰就报错的桩。
const saved = {
  dashDb: process.env.DASH_DB,
  publicReadonly: process.env.PUBLIC_READONLY,
  adminToken: process.env.ADMIN_TOKEN,
};
const dir = mkdtempSync(join(tmpdir(), "hedge-tag-admin-"));
process.env.DASH_DB = join(dir, "test.sqlite");
process.env.PUBLIC_READONLY = "1";
process.env.ADMIN_TOKEN = "test-admin-secret";
const upstream = vi.fn(() => {
  throw new Error("对冲腿卡片不该调上游");
});
vi.stubGlobal("fetch", upstream);
afterAll(() => {
  vi.unstubAllGlobals();
  rmSync(dir, { recursive: true, force: true });
  process.env.DASH_DB = saved.dashDb;
  process.env.PUBLIC_READONLY = saved.publicReadonly;
  process.env.ADMIN_TOKEN = saved.adminToken;
});

const { GET, POST } = await import("./route");
const { openDb } = await import("../../../../lib/db");

const ADMIN = { "x-admin-token": "test-admin-secret" };
const URL_ = "http://x/api/admin/hedge-tag";
const W = "0x" + "c3".repeat(20);
const CID = "0x" + "7".repeat(64);

function seed() {
  const db = openDb(process.env.DASH_DB!);
  const now = Math.floor(Date.now() / 1000);
  const ins = db.prepare(
    "INSERT INTO alerts (type, dedup_key, payload, created_at) VALUES ('large', ?, ?, ?)",
  );
  [
    [0, now - 3_600],
    [1, now - 600],
  ].forEach(([idx, at], i) =>
    ins.run(
      `h${i}`,
      JSON.stringify({
        proxyWallet: W,
        conditionId: CID,
        side: "BUY",
        outcome: idx === 0 ? "Yes" : "No",
        outcomeIndex: idx,
        size: 10_000,
        price: 0.5,
        title: "Will it rain",
        timestamp: at,
      }),
      at + 20,
    ),
  );
  db.close();
}

describe("/api/admin/hedge-tag", () => {
  it("没有令牌 401;GET 给开关(默认关)和抽查", async () => {
    expect((await GET(new Request(URL_))).status).toBe(401);
    expect(
      (await POST(new Request(URL_, { method: "POST", body: "{}" }))).status,
    ).toBe(401);
    seed();
    const res = await GET(new Request(URL_, { headers: ADMIN }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.push).toBe(false);
    expect(body.sampleSize).toBe(300);
    expect(body.sample).toMatchObject({
      checked: 2,
      tagged: 1,
      byKind: { same_market: 1, neg_risk: 0 },
    });
    expect(body.sample.examples[0].leg).toMatchObject({
      kind: "same_market",
      outcome: "Yes",
      usd: 5_000,
    });
    expect(upstream).not.toHaveBeenCalled();
  });

  it("POST {push} 翻开关;坏 body 400", async () => {
    const bad = await POST(
      new Request(URL_, {
        method: "POST",
        headers: ADMIN,
        body: JSON.stringify({ push: "yes" }),
      }),
    );
    expect(bad.status).toBe(400);
    const on = await POST(
      new Request(URL_, {
        method: "POST",
        headers: ADMIN,
        body: JSON.stringify({ push: true }),
      }),
    );
    expect(on.status).toBe(200);
    expect((await on.json()).push).toBe(true);
    const again = await GET(new Request(URL_, { headers: ADMIN }));
    expect((await again.json()).push).toBe(true);
    const off = await POST(
      new Request(URL_, {
        method: "POST",
        headers: ADMIN,
        body: JSON.stringify({ push: false }),
      }),
    );
    expect((await off.json()).push).toBe(false);
  });
});
