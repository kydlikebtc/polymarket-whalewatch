import { describe, it, expect, afterAll } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { openDb, type DB } from "../../../lib/db";
import { upsertUserByTgChat, grantPlan } from "../../../lib/users";
import { issueSession, SESSION_COOKIE } from "../../../lib/sessions";

// /api/follow 路由级测试(2026-09-17 最终评审 F2)。
//
// 本批次唯一的真数据边界(历史深度按 viewer 档位裁剪),此前只有一次人工
// 真机三态实测背书,没有任何自动化测试穿过
// viewerTier → entitlementFor → applyHistoryDepth 这条接线。纯函数
// (applyHistoryDepth 本身、entitlementFor 本身)覆盖得很好,但纯函数不是
// 闸门,接线才是 —— key 配额接错是少发一把 key,这里接错是把全量仓位历史
// 下发给匿名访客。
//
// 真文件而非 `:memory:`,env 必须在动态 import 路由之前以顶层语句落地 ——
// 与 app/api/me/keys/route.test.ts 头注记录的原因完全一致:本路由的 db 虽然
// 是在处理函数里现读 process.env.DASH_DB(不像 keys 路由缓存成模块级常量),
// 但仍在顶层落地以保持全仓路由测试同一套写法,不必读代码才知道两者不同。
const saved = {
  dashDb: process.env.DASH_DB,
  publicReadonly: process.env.PUBLIC_READONLY,
  adminToken: process.env.ADMIN_TOKEN,
};
const dir = mkdtempSync(join(tmpdir(), "follow-route-"));
process.env.DASH_DB = join(dir, "test.sqlite");
process.env.PUBLIC_READONLY = "1";
process.env.ADMIN_TOKEN = "test-admin-secret";

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
  process.env.DASH_DB = saved.dashDb;
  process.env.PUBLIC_READONLY = saved.publicReadonly;
  process.env.ADMIN_TOKEN = saved.adminToken;
});

const { GET } = await import("./route");

const NOW = Math.floor(Date.now() / 1000);
const DAY = 86_400;

type Strat = {
  name: string;
  open: { exit_ts: number | null }[];
  settled: { exit_ts: number | null }[];
};

/**
 * 建一档策略 + 三笔仓位:持有中一笔(不受历史深度裁剪)、已结算两笔
 * (一笔在 30 天窗口内、一笔在窗口外)—— 足够同时断言"open 不动"与
 * "settled 按窗口过滤"两条规则。condition_id 各不相同以满足
 * UNIQUE(strategy_id, condition_id, outcome)。
 */
function seedStrategy(db: DB, name: string) {
  const strategyId = Number(
    db
      .prepare(
        "INSERT INTO follow_strategies (name, enabled, params_json, created_at) VALUES (?, 1, ?, ?)",
      )
      .run(name, JSON.stringify({ source: "consensus", reverse: false }), NOW)
      .lastInsertRowid,
  );
  const insPos = db.prepare(`
    INSERT INTO follow_positions
      (strategy_id, condition_id, outcome, asset, title, event_slug,
       size_usd, entry_price, smart_avg_price, shares, status,
       entry_ts, exit_ts, exit_price, realized_pnl)
    VALUES (?, ?, 'Yes', '0xasset', ?, 'test-slug', 100, 0.5, 0.5, 200, ?, ?, ?, ?, ?)
  `);
  const recentExit = NOW - 5 * DAY;
  const oldExit = NOW - 40 * DAY;
  insPos.run(
    strategyId,
    `${name}-open`,
    "持有中",
    "open",
    NOW - DAY,
    null,
    null,
    null,
  );
  insPos.run(
    strategyId,
    `${name}-recent`,
    "近期结算",
    "settled",
    NOW - 20 * DAY,
    recentExit,
    0.9,
    40,
  );
  insPos.run(
    strategyId,
    `${name}-old`,
    "陈旧结算",
    "settled",
    NOW - 60 * DAY,
    oldExit,
    0.9,
    40,
  );
  return { strategyId, recentExit, oldExit };
}

async function getFollow(headers: Record<string, string> = {}) {
  const res = await GET(
    new Request("http://localhost/api/follow", { headers }),
  );
  const body = (await res.json()) as {
    strategies: Strat[];
    admin: boolean;
    viewer: { tier: string; historyDays: number | null; depthLimited: boolean };
  };
  return { res, body };
}

describe("/api/follow GET · viewer 历史深度接线(F2)", () => {
  it("匿名:两数组皆空,viewer.tier === 'anon',depthLimited === true", async () => {
    const db = openDb(process.env.DASH_DB!);
    seedStrategy(db, "匿名场景策略");
    db.close();

    const { res, body } = await getFollow();
    const strat = body.strategies.find((s) => s.name === "匿名场景策略");
    expect(strat).toBeDefined();
    expect(strat!.open).toEqual([]);
    expect(strat!.settled).toEqual([]);
    expect(body.viewer).toEqual({
      tier: "anon",
      historyDays: 0,
      depthLimited: true,
    });
    expect(body.admin).toBe(false);
    expect(res.headers.get("vary")).toBe("x-admin-token, cookie");
  });

  it("free session:settled 只剩窗口内的 exit_ts,open 不受影响", async () => {
    const db = openDb(process.env.DASH_DB!);
    const { recentExit } = seedStrategy(db, "免费场景策略");
    const user = upsertUserByTgChat(db, { chatId: "tg-follow-free" }, NOW);
    const raw = issueSession(db, user.id, NOW);
    db.close();

    const { res, body } = await getFollow({
      cookie: `${SESSION_COOKIE}=${raw}`,
    });
    const strat = body.strategies.find((s) => s.name === "免费场景策略");
    expect(strat).toBeDefined();
    expect(strat!.open).toHaveLength(1); // 持有中不算历史,不受裁剪
    expect(strat!.settled).toHaveLength(1);
    expect(strat!.settled[0].exit_ts).toBe(recentExit);
    // 序列化后的字节里不该出现窗口外的 exit_ts —— 纯函数覆盖过这条,这里
    // 断言的是接线:真的路由响应里也没有它。
    expect(JSON.stringify(strat!.settled)).not.toContain(
      String(NOW - 40 * DAY),
    );
    expect(body.viewer).toEqual({
      tier: "free",
      historyDays: 30,
      depthLimited: true,
    });
    expect(body.admin).toBe(false);
    expect(res.headers.get("vary")).toBe("x-admin-token, cookie");
  });

  it("带 x-admin-token:全量且 admin === true", async () => {
    const db = openDb(process.env.DASH_DB!);
    seedStrategy(db, "管理员场景策略");
    db.close();

    const { res, body } = await getFollow({
      "x-admin-token": "test-admin-secret",
    });
    const strat = body.strategies.find((s) => s.name === "管理员场景策略");
    expect(strat).toBeDefined();
    expect(strat!.open).toHaveLength(1);
    expect(strat!.settled).toHaveLength(2); // 全量:窗口内外都在
    expect(body.admin).toBe(true);
    expect(res.headers.get("vary")).toBe("x-admin-token, cookie");
  });

  it("F1:plan 列仍是 paid 但 planUntil 已过期 —— 按 free 的 30 天窗口裁剪,不是全量", async () => {
    // 与 keys/webhooks/actorGuard 三处 F1 用例同一种构造:grantPlan 用一个
    // 过去的 nowSec,制造"到期扫描从未跑过/持续失败"时会长期停留的库状态。
    const db = openDb(process.env.DASH_DB!);
    const { recentExit } = seedStrategy(db, "到期场景策略");
    const past = NOW - 60 * DAY;
    const user = upsertUserByTgChat(db, { chatId: "tg-follow-lapsed" }, past);
    grantPlan(db, { id: user.id, plan: "paid", days: 1 }, past); // until = past+1天,早于 NOW
    const raw = issueSession(db, user.id, NOW); // 会话本身新鲜
    db.close();

    const { body } = await getFollow({ cookie: `${SESSION_COOKIE}=${raw}` });
    const strat = body.strategies.find((s) => s.name === "到期场景策略");
    expect(strat).toBeDefined();
    expect(strat!.settled).toHaveLength(1); // free 的 30 天窗口,不是 paid 的全量(2 条)
    expect(strat!.settled[0].exit_ts).toBe(recentExit);
    expect(body.viewer).toEqual({
      tier: "free",
      historyDays: 30,
      depthLimited: true,
    });
  });
});
