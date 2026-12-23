import { describe, it, expect, afterAll } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { openDb } from "../../../../lib/db";
import { upsertUserByTgChat, grantPlan } from "../../../../lib/users";
import { issueSession, SESSION_COOKIE } from "../../../../lib/sessions";
import { issueApiKey } from "../../../../lib/apiKeys";
import { listMyWebhooks } from "../../../../lib/meWebhooks";

// /api/me/webhooks 权限闸的路由级测试(2026-09-17 Task 5 fix round 1)。
//
// 单独开一个 sibling 文件而不是往 app/api/me/keys/route.test.ts 里加用例：
// 本仓库既有的 7 份路由测试都是「一条路由一份文件」(app/api/admin/webhooks
// 与 app/api/admin/x-accounts 就是分开的两份),把 webhooks 路由的用例混进
// keys 路由的测试文件会破坏这条约定,也会让"这份文件测的是哪条路由"变得
// 要读内容才知道。
//
// 本文件目前只钉审查发现的那一处行为变化(见 app/api/me/webhooks/route.ts
// 里 entitlementFor 调用前的行内注释)：
//
//   改动前 webhooks 路由的端点上限是不看 plan 的一刀切 5 个 —— 一个曾经
//   paid、自助领过 realtime key、后来被降档(到期扫描或人工降级都不吊销
//   key)的用户，此前仍能注册新端点；出厂 free.webhookLimit=0 之后，这个
//   人的注册请求会被拒 403。这是本批次唯一一处不满足"上线当天零行为变化"
//   的地方，必须钉住——不然下次有人"顺手"把这条判定改回旧逻辑，没有测试
//   会发现。
//
// 真文件而非 `:memory:`,env 必须在动态 import 路由之前以顶层语句落地
// (不能放进 beforeAll)——两条纪律与 app/api/me/keys/route.test.ts 头注
// 记录的原因完全一致：本路由同样把 DB_PATH 缓存成模块级常量。

const saved = {
  dashDb: process.env.DASH_DB,
  publicReadonly: process.env.PUBLIC_READONLY,
};
const dir = mkdtempSync(join(tmpdir(), "me-webhooks-route-"));
process.env.DASH_DB = join(dir, "test.sqlite");
process.env.PUBLIC_READONLY = "1";

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
  process.env.DASH_DB = saved.dashDb;
  process.env.PUBLIC_READONLY = saved.publicReadonly;
});

const { POST } = await import("./route");

const NOW = Math.floor(Date.now() / 1000);

function postWebhook(sessionRaw: string, body: unknown) {
  return POST(
    new Request("http://localhost/api/me/webhooks", {
      method: "POST",
      headers: {
        cookie: `${SESSION_COOKIE}=${sessionRaw}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
    }),
  );
}

describe("/api/me/webhooks POST · plan 到期但清理槽未跑(F1 最终评审)", () => {
  it("plan 列仍是 paid 但 planUntil 已过期 —— 视同 free,登记新端点仍被拒 403", async () => {
    // 与 /api/me/keys 的 F1 用例同一种构造:grantPlan 用一个过去的 nowSec,
    // 制造"到期扫描从未跑过/持续失败"时库里会长期停留的状态 —— plan 列
    // 写着 paid,planUntil 早已过去。会话本身用真实 NOW 签发,保持有效。
    const db = openDb(process.env.DASH_DB!);
    const past = NOW - 60 * 86_400;
    const user = upsertUserByTgChat(db, { chatId: "tg-lapsed-wh-1" }, past);
    grantPlan(db, { id: user.id, plan: "paid", days: 1 }, past);
    const key = issueApiKey(
      db,
      { label: "到期前领的", tier: "realtime", ownerUserId: user.id },
      past,
    );
    const raw = issueSession(db, user.id, NOW);
    db.close();

    const res = await postWebhook(raw, {
      apiKeyId: key.id,
      url: "https://lapsed.test/hook",
    });
    const body = (await res.json()) as { error?: string };
    expect(res.status).toBe(403);
    expect(body.error).toContain("不提供 webhook 端点");

    const check = openDb(process.env.DASH_DB!);
    expect(listMyWebhooks(check, user.id)).toHaveLength(0);
    check.close();
  });
});

describe("/api/me/webhooks POST · 降档后仍持有未吊销 key(Task 5 fix round 1)", () => {
  it("曾是 paid 并领过 realtime key,后被降为 free —— key 未吊销,但登记新端点仍被拒 403", async () => {
    const db = openDb(process.env.DASH_DB!);
    // 先 paid 再领 key,最后降回 free —— 镜像到期扫描 expirePlans 的效果
    // (UPDATE users SET plan='free', plan_until=NULL,不动 api_keys 表)。
    const user = upsertUserByTgChat(db, { chatId: "tg-downgraded-1" }, NOW);
    grantPlan(db, { id: user.id, plan: "paid", days: 30 }, NOW);
    const key = issueApiKey(
      db,
      { label: "降档前领的", tier: "realtime", ownerUserId: user.id },
      NOW,
    );
    grantPlan(db, { id: user.id, plan: "free", days: null }, NOW + 1);
    const raw = issueSession(db, user.id, NOW + 1);
    db.close();

    const res = await postWebhook(raw, {
      apiKeyId: key.id,
      url: "https://downgraded.test/hook",
    });
    const body = (await res.json()) as { error?: string };
    expect(res.status).toBe(403);
    expect(body.error).toContain("不提供 webhook 端点");

    // 403 是纯粹的拒绝:不该在库里留下一行端点。
    const check = openDb(process.env.DASH_DB!);
    expect(listMyWebhooks(check, user.id)).toHaveLength(0);
    check.close();
  });
});

describe("/api/me/webhooks POST · private targets (2026-12-22 security pass)", () => {
  it.each([
    "https://127.0.0.1/hook",
    "https://169.254.169.254/latest/meta-data/",
    "https://localhost:8443/hook",
    "https://[::1]/hook",
    "https://user:pw@hooks.example.com/hook",
  ])("refuses %s with 400 and stores nothing", async (url) => {
    const db = openDb(process.env.DASH_DB!);
    const user = upsertUserByTgChat(db, { chatId: `tg-private-${url}` }, NOW);
    grantPlan(db, { id: user.id, plan: "paid", days: 30 }, NOW);
    const key = issueApiKey(
      db,
      { label: "private target", tier: "realtime", ownerUserId: user.id },
      NOW,
    );
    const raw = issueSession(db, user.id, NOW);
    db.close();

    const res = await postWebhook(raw, { apiKeyId: key.id, url });
    const body = (await res.json()) as { error?: string; detail?: string };
    expect(res.status).toBe(400);
    expect(body.error).toContain("内网");
    expect(body.detail).toBeTruthy();

    const check = openDb(process.env.DASH_DB!);
    expect(listMyWebhooks(check, user.id)).toHaveLength(0);
    check.close();
  });
});
