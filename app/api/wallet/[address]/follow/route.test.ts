import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

// 钱包页的「跟得上」(下一轮脑暴 W7):真库(临时文件),零上游。读法的口径在 lib/walletFollow.test.ts;
// 这里只锁路由自己的事:地址校验、响应形状、旧了标出来、读失败答 500。
const saved = {
  dashDb: process.env.DASH_DB,
  publicReadonly: process.env.PUBLIC_READONLY,
};
const dir = mkdtempSync(join(tmpdir(), "wallet-follow-route-"));
vi.stubGlobal(
  "fetch",
  vi.fn(() => {
    throw new Error("「跟得上」不该调上游");
  }),
);
afterAll(() => {
  vi.unstubAllGlobals();
  rmSync(dir, { recursive: true, force: true });
  process.env.DASH_DB = saved.dashDb;
  if (saved.publicReadonly === undefined) delete process.env.PUBLIC_READONLY;
  else process.env.PUBLIC_READONLY = saved.publicReadonly;
});

let GET: typeof import("./route").GET;
let openDb: typeof import("../../../../../lib/db").openDb;
let n = 0;
beforeEach(async () => {
  process.env.DASH_DB = join(dir, `t${n++}.sqlite`);
  delete process.env.PUBLIC_READONLY;
  vi.resetModules();
  ({ GET } = await import("./route"));
  ({ openDb } = await import("../../../../../lib/db"));
});

const WALLET = "0x" + "ab".repeat(20);
const call = async (address: string) => {
  const res = await GET(
    new Request(`http://localhost/api/wallet/${address}/follow`),
    { params: Promise.resolve({ address }) },
  );
  return { res, body: (await res.json()) as Record<string, any> };
};

describe("GET /api/wallet/[address]/follow", () => {
  it("坏地址答 400", async () => {
    const { res, body } = await call("0x123");
    expect(res.status).toBe(400);
    expect(body.error).toBe("bad address");
  });

  it("还没算过:score null、computedAt null;规则写在响应里", async () => {
    openDb(process.env.DASH_DB as string).close();
    const { res, body } = await call(WALLET);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("public, max-age=60");
    expect(body).toEqual({
      score: null,
      computedAt: null,
      stale: false,
      rules: { windowDays: 90, minRows: 10, minMarkets: 5 },
    });
  });

  it("有读数:地址不分大小写;上一次重算超过 13 小时标 stale", async () => {
    const db = openDb(process.env.DASH_DB as string);
    const at = Math.floor(Date.now() / 1000) - 14 * 3600;
    db.prepare(
      "INSERT INTO wallet_follow_scores (wallet, verdict, basis, legs_json, fee_unknown, after_close, computed_at) VALUES (?, 'runsAway', '5m', ?, 2, 1, ?)",
    ).run(WALLET, JSON.stringify({ "5m": { n: 12 } }), at);
    db.prepare("INSERT INTO config (key, value) VALUES (?, ?)").run(
      "wallet_follow_run",
      JSON.stringify({ at, ms: 1, rows: 12, pushRows: 0, wallets: 1 }),
    );
    db.close();
    const { body } = await call(WALLET.toUpperCase().replace("0X", "0x"));
    expect(body.score).toMatchObject({
      wallet: WALLET,
      verdict: "runsAway",
      basis: "5m",
      feeUnknown: 2,
      afterClose: 1,
      computedAt: at,
    });
    expect(body.computedAt).toBe(at);
    expect(body.stale).toBe(true);
  });
});
