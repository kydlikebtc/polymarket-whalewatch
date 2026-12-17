import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { resetRateLimiter } from "../../../../lib/apiGuard";
import { openDb } from "../../../../lib/db";
import { listCyclesForExport } from "../../../../lib/updown/read";
import { DEFAULT_UPDOWN_SETTINGS, setUpdownSettings } from "../../../../lib/updown/settings";
import * as store from "../../../../lib/updown/store";
import { VARIANTS } from "../../../../lib/updown/variants";

// 模拟第二阶段的注册表(主组 + 一个非主组对照变体),钉住导出与 /api/updown 同一套 allowedCodes。
const CONTROL = vi.hoisted(() => ({ code: "stop10_cancel", stopPrice: 0.1, policy: "cancel" as const, primary: false }));
vi.mock("../../../../lib/updown/variants", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../../lib/updown/variants")>();
  return { ...actual, VARIANTS: Object.freeze([...actual.VARIANTS.filter((v) => v.primary), CONTROL]) };
});

// 导出查询透传真实实现;截断用例用 mockImplementationOnce 把行数上限压到 1,钉住路由层的 X-Truncated
// (真造 50,001 行太慢)。
vi.mock("../../../../lib/updown/read", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../../lib/updown/read")>();
  return { ...actual, listCyclesForExport: vi.fn(actual.listCyclesForExport) };
});

// 与 app/api/updown/route.test.ts 同一套写法:env 在动态 import 路由之前以顶层语句落地。
const saved = { dashDb: process.env.DASH_DB, publicReadonly: process.env.PUBLIC_READONLY, adminToken: process.env.ADMIN_TOKEN };
const dir = mkdtempSync(join(tmpdir(), "updown-csv-route-"));
process.env.DASH_DB = join(dir, "test.sqlite");
process.env.PUBLIC_READONLY = "1"; // 公开部署:可见性判定与限流都生效
process.env.ADMIN_TOKEN = "test-admin-secret";
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
  process.env.DASH_DB = saved.dashDb;
  process.env.PUBLIC_READONLY = saved.publicReadonly;
  process.env.ADMIN_TOKEN = saved.adminToken;
});
const { GET } = await import("./route");
const ADMIN = { "x-admin-token": "test-admin-secret" };
const VARY = "x-admin-token, cookie";
const HEADER_LINE =
  "cycle_id,variant,coin,duration,window_start_utc,window_start_unix,slug,status,scenario,void_reason,flags,notional,shares,trigger_side,trigger_offset_sec,trigger_up_offset_sec,trigger_down_offset_sec,exec_bid,trigger_bid,avg_price,shares_sold,slippage_usd,fee_usd,proceeds,redeem_usd,pnl_gross,pnl_net,winner";

// 路由按真实时钟取 days 窗口:种子相对此刻铺开。
const NOW = Math.floor(Date.now() / 1000);
const RECENT = Math.floor((NOW - 3600) / 900) * 900; // 1 小时前(5m / 15m 对齐)
const OLD = RECENT - 10 * 86_400; // 10 天前:在 30 天内、7 天外

function seedMarket(db: ReturnType<typeof openDb>, cid: string, coin: string, duration: "5m" | "15m", ws: number, voided: boolean) {
  const dur = duration === "5m" ? 300 : 900;
  store.upsertMarket(db, {
    conditionId: cid, slug: `${coin}-updown-${duration}-${ws}`, coin, duration, windowStart: ws, windowEnd: ws + dur,
    upToken: `${cid}u`, downToken: `${cid}d`, feesEnabled: true, feeSchedule: null,
  }, ws - 100);
  store.openCycles(db, store.getMarket(db, cid)!, VARIANTS, 20, ws);
  const triggers = [{ side: "down" as const, tsMs: (ws + 120) * 1000 + 500 }];
  for (const v of VARIANTS) store.saveCycleProgress(db, cid, v.code, [], triggers);
  store.endMarket(db, cid, { pathJson: null, msgCount: 1, downtimeSec: voided ? 30 : 0, nowSec: ws + dur, voidReason: voided ? "downtime" : null });
  if (voided) return;
  const result = { fills: [], triggers, upSold: 0, downSold: 0, proceeds: 0, feeUsd: 0, slippageUsd: 0, redeemUsd: 20, pnlGross: 0, pnlNet: 0, scenario: "loser_stopped" as const, flags: ["unfilled"] };
  store.settleMarket(db, cid, "up", VARIANTS.map((v) => ({ variant: v.code, result })), ws + dur + 100);
}

beforeAll(() => {
  const db = openDb(process.env.DASH_DB!);
  seedMarket(db, "0xbtc-recent", "btc", "5m", RECENT, false);
  seedMarket(db, "0xeth-recent", "eth", "15m", RECENT, true);
  seedMarket(db, "0xbtc-old", "btc", "5m", OLD, false);
  db.close();
});

let log: MockInstance<typeof console.log>;
beforeEach(() => {
  resetRateLimiter();
  // 每个用例从「默认不公开」开始,不依赖文件内顺序。
  const db = openDb(process.env.DASH_DB!);
  setUpdownSettings(db, DEFAULT_UPDOWN_SETTINGS);
  db.close();
  log = vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => {
  log.mockRestore();
});

const lines = async (res: Response) => (await res.text()).trimEnd().split("\n");
/** 正文行的 (slug 前缀, 变体, 状态);列序按表头。 */
const rowsOf = (ls: string[]) =>
  ls.slice(1).map((l) => {
    const c = l.split(",");
    return `${c[6].replace(/-\d+$/, "")}:${c[1]}:${c[7]}`;
  });

describe("GET /api/updown/cycles.csv", () => {
  it("默认不公开:匿名 404 {visible:false}(带 Vary);管理员拿到 CSV 附件,头部齐全,默认 30 天、状态 all、只含主组", async () => {
    const anon = await GET(new Request("http://x/api/updown/cycles.csv"));
    expect(anon.status).toBe(404);
    expect(anon.headers.get("vary")).toBe(VARY);
    expect(await anon.json()).toEqual({ visible: false });

    const res = await GET(new Request("http://x/api/updown/cycles.csv", { headers: ADMIN }));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    expect(res.headers.get("content-disposition")).toBe('attachment; filename="updown-cycles-all-all-30d.csv"');
    expect(res.headers.get("cache-control")).toBe("private, max-age=60");
    expect(res.headers.get("vary")).toBe(VARY);
    expect(res.headers.get("x-truncated")).toBeNull();
    const ls = await lines(res);
    expect(ls[0]).toBe(HEADER_LINE);
    // 新的在前(同一窗口按变体、再按 id 倒序,同轮明细表);剔除轮也在(status 默认 all);对照组没带 control=1 不进
    expect(rowsOf(ls)).toEqual([
      "eth-updown-15m:stop10_keep:void",
      "btc-updown-5m:stop10_keep:settled",
      "btc-updown-5m:stop10_keep:settled",
    ]);
    // 偏移列:触发在窗口内 120.5 秒(剔除轮落库的触发照样有偏移)
    expect(ls.slice(1).map((l) => l.split(",")[14])).toEqual(["120.5", "120.5", "120.5"]);
    // 每次导出一行诊断日志:行数、变体、筛选、谁导的、耗时(匿名 404 不记)
    expect(log.mock.calls.map(([m]) => String(m)).filter((m) => m.startsWith("[updown] cycles.csv"))).toEqual([
      expect.stringMatching(/^\[updown\] cycles\.csv rows=3 variants=stop10_keep coin=all duration=all days=30 status=all admin=true \d+ms$/),
    ]);
  });

  it("coin / duration / days / status 参数生效并写进文件名;days 越界钳到 365", async () => {
    const res = await GET(new Request("http://x/api/updown/cycles.csv?coin=BTC&duration=5m&days=7&status=settled", { headers: ADMIN }));
    expect(res.headers.get("content-disposition")).toBe('attachment; filename="updown-cycles-btc-5m-7d.csv"');
    expect(rowsOf(await lines(res))).toEqual(["btc-updown-5m:stop10_keep:settled"]);
    const voids = await GET(new Request("http://x/api/updown/cycles.csv?status=void", { headers: ADMIN }));
    expect(rowsOf(await lines(voids))).toEqual(["eth-updown-15m:stop10_keep:void"]);
    const wide = await GET(new Request("http://x/api/updown/cycles.csv?days=999", { headers: ADMIN }));
    expect(wide.headers.get("content-disposition")).toBe('attachment; filename="updown-cycles-all-all-365d.csv"');
  });

  it("对照组码同 /api/updown 的 allowedCodes:管理员 control=1 才进;variant 指定只导这一个;公开后匿名带 control=1 也只有主组", async () => {
    const both = await GET(new Request("http://x/api/updown/cycles.csv?coin=btc&days=7&control=1", { headers: ADMIN }));
    expect(rowsOf(await lines(both))).toEqual(["btc-updown-5m:stop10_cancel:settled", "btc-updown-5m:stop10_keep:settled"]);
    const one = await GET(new Request("http://x/api/updown/cycles.csv?coin=btc&days=7&control=1&variant=stop10_cancel", { headers: ADMIN }));
    expect(rowsOf(await lines(one))).toEqual(["btc-updown-5m:stop10_cancel:settled"]);

    const db = openDb(process.env.DASH_DB!);
    setUpdownSettings(db, { ...DEFAULT_UPDOWN_SETTINGS, publicVisible: true });
    db.close();
    const anon = await GET(new Request("http://x/api/updown/cycles.csv?coin=btc&days=7&control=1&variant=stop10_cancel"));
    expect(anon.status).toBe(200);
    expect(rowsOf(await lines(anon))).toEqual(["btc-updown-5m:stop10_keep:settled"]);
  });

  it("逐条露出:匿名导出不含未露出的策略;点名未露出(或不存在)的 coin + duration → 404 {visible:false}(同隐藏态、不记日志);管理员照常导出", async () => {
    const db = openDb(process.env.DASH_DB!);
    setUpdownSettings(db, { ...DEFAULT_UPDOWN_SETTINGS, publicVisible: true, hiddenKeys: ["eth_15m"] });
    db.close();
    const anon = await GET(new Request("http://x/api/updown/cycles.csv"));
    expect(anon.status).toBe(200);
    expect(rowsOf(await lines(anon))).toEqual(["btc-updown-5m:stop10_keep:settled", "btc-updown-5m:stop10_keep:settled"]);
    for (const qs of ["coin=ETH&duration=15m", "coin=xyz&duration=5m"]) {
      const res = await GET(new Request(`http://x/api/updown/cycles.csv?${qs}`));
      expect(res.status).toBe(404);
      expect(res.headers.get("vary")).toBe(VARY);
      expect(await res.json()).toEqual({ visible: false });
    }
    // 只带 coin:只导这个币露出的部分(eth 只有未露出的 15m 有数据 → 只剩表头)
    const ethOnly = await lines(await GET(new Request("http://x/api/updown/cycles.csv?coin=eth")));
    expect(ethOnly).toEqual([HEADER_LINE]);
    const admin = await GET(new Request("http://x/api/updown/cycles.csv?coin=eth&duration=15m", { headers: ADMIN }));
    expect(admin.status).toBe(200);
    expect(rowsOf(await lines(admin))).toEqual(["eth-updown-15m:stop10_keep:void"]);
    expect(log.mock.calls.map(([m]) => String(m)).filter((m) => m.startsWith("[updown] cycles.csv"))).toEqual([
      expect.stringMatching(/^\[updown\] cycles\.csv rows=2 variants=stop10_keep coin=all duration=all .* admin=false /),
      expect.stringMatching(/^\[updown\] cycles\.csv rows=0 variants=stop10_keep coin=eth duration=all .* admin=false /),
      expect.stringMatching(/^\[updown\] cycles\.csv rows=1 variants=stop10_keep coin=eth duration=15m .* admin=true /),
    ]);
  });

  it("超过行数上限:响应带 X-Truncated: 1,正文只留最新的那几行,日志标 TRUNCATED", async () => {
    const actual = await vi.importActual<typeof import("../../../../lib/updown/read")>("../../../../lib/updown/read");
    vi.mocked(listCyclesForExport).mockImplementationOnce((db, q, sinceSec) => actual.listCyclesForExport(db, q, sinceSec, 1));
    const res = await GET(new Request("http://x/api/updown/cycles.csv", { headers: ADMIN }));
    expect(res.status).toBe(200);
    expect(res.headers.get("x-truncated")).toBe("1");
    const ls = await lines(res);
    expect(ls[0]).toBe(HEADER_LINE);
    expect(rowsOf(ls)).toEqual(["eth-updown-15m:stop10_keep:void"]); // 3 行里最新的 1 行
    expect(log.mock.calls.map(([m]) => String(m)).filter((m) => m.startsWith("[updown] cycles.csv"))).toEqual([
      expect.stringMatching(/^\[updown\] cycles\.csv rows=1 TRUNCATED variants=stop10_keep /),
    ]);
    // 没截断时不带这个头(首个用例已断言 null);mockImplementationOnce 只作用这一次
    const again = await GET(new Request("http://x/api/updown/cycles.csv", { headers: ADMIN }));
    expect(again.headers.get("x-truncated")).toBeNull();
  });

  it("限流 updown-csv:同一来源每分钟 6 次,第 7 次 429(纯文本)", async () => {
    const req = () => GET(new Request("http://x/api/updown/cycles.csv?days=1", { headers: { ...ADMIN, "x-forwarded-for": "203.0.113.9" } }));
    for (let i = 0; i < 6; i++) expect((await req()).status).toBe(200);
    const limited = await req();
    expect(limited.status).toBe(429);
    expect(limited.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expect(await limited.text()).toContain("rate limited");
  });
});
