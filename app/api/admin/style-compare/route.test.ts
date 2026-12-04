import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

// /manage「合单校准」风格标签对照卡片的接口(拆单聚合 S25,P23):管理令牌后才答,报告和下载的
// 附件是同一份;只读。真库(临时文件),零上游。
const saved = {
  dashDb: process.env.DASH_DB,
  publicReadonly: process.env.PUBLIC_READONLY,
  adminToken: process.env.ADMIN_TOKEN,
};
const dir = mkdtempSync(join(tmpdir(), "admin-style-compare-"));
process.env.DASH_DB = join(dir, "test.sqlite");
process.env.PUBLIC_READONLY = "1";
process.env.ADMIN_TOKEN = "test-admin-secret";
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
  const restore = (k: string, v: string | undefined) => {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  };
  restore("DASH_DB", saved.dashDb);
  restore("PUBLIC_READONLY", saved.publicReadonly);
  restore("ADMIN_TOKEN", saved.adminToken);
});

const { GET } = await import("./route");
const { openDb } = await import("../../../../lib/db");
const { recordAlert } = await import("../../../../lib/seen");
const { dedupKey } = await import("../../../../lib/trades");
const { fakeTxHash, fakeWallet } =
  await import("../../../../lib/orders/fixtures/dec03");
const { resetRateLimiter } = await import("../../../../lib/apiGuard");
type Trade = import("../../../../lib/types").Trade;

const URL_ = "http://x/api/admin/style-compare";
const ADMIN = { "x-admin-token": "test-admin-secret" };

const A = fakeWallet(81);
const B = fakeWallet(82);
const T = Math.floor(Date.now() / 1000) - 2 * 86_400;
let n = 0;
const trade = (wallet: string, m: number, ts: number, usd: number): Trade => ({
  proxyWallet: wallet,
  side: "BUY",
  asset: `88${m}`,
  conditionId: `0xc88${m}`,
  size: usd / 0.5,
  price: 0.5,
  timestamp: ts,
  title: `Style route market ${m}`,
  slug: `style-route-${m}`,
  eventSlug: `style-route-e${m}`,
  outcome: "Yes",
  outcomeIndex: 0,
  transactionHash: fakeTxHash(8800 + ++n),
});

// A:两次出手各拆成三笔 2 万(相邻 30 秒),按合单才是「重锤」;B:五笔单独的 6 万,两种都是。
{
  const db = openDb(process.env.DASH_DB!);
  const pool = db.prepare(
    "INSERT INTO smart_wallets (address, win_rate, is_whitelist, updated_at, source) VALUES (?, 0.6, 1, ?, 'seed')",
  );
  for (const w of [A, B]) pool.run(w, T);
  const alert = (t: Trade) =>
    recordAlert(db, "large", dedupKey(t), JSON.stringify(t), t.timestamp);
  for (const [k, t0] of [
    [1, T],
    [2, T + 3_600],
  ] as const) {
    for (let i = 0; i < 3; i++) alert(trade(A, k, t0 + i * 30, 20_000));
  }
  for (let i = 0; i < 5; i++) alert(trade(B, 3 + i, T + i * 3_600, 60_000));
  db.close();
}

beforeEach(() => resetRateLimiter());

describe("/api/admin/style-compare", () => {
  it("没有管理令牌不答", async () => {
    const res = await GET(new Request(URL_));
    expect(res.status).toBe(401);
  });

  it("报告:「重锤」两种口径各几个,判得不一样的是 A", async () => {
    const res = await GET(new Request(URL_, { headers: ADMIN }));
    expect(res.status).toBe(200);
    const { report } = (await res.json()) as {
      report: {
        wallets: number;
        hammer: { byFill: number; byOrder: number; both: number };
        differs: number;
        hammerDiffers: { wallet: string; alerts: number; orders: number }[];
      };
    };
    expect(report).toMatchObject({
      wallets: 2,
      hammer: { byFill: 1, byOrder: 2, both: 1 },
      differs: 1,
    });
    expect(
      report.hammerDiffers.map((s) => [s.wallet, s.alerts, s.orders]),
    ).toEqual([[A, 6, 2]]);
  });

  it("?download=1 是同一份报告的附件", async () => {
    const res = await GET(
      new Request(`${URL_}?download=1`, { headers: ADMIN }),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("content-disposition")).toMatch(
      /^attachment; filename="style-compare-\d{4}-\d{2}-\d{2}\.json"$/,
    );
    const body = JSON.parse(await res.text()) as { wallets: number };
    expect(body.wallets).toBe(2);
  });
});
