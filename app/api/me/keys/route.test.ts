import { describe, it, expect, afterAll } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { openDb, type DB } from "../../../../lib/db";
import { upsertUserByTgChat, grantPlan } from "../../../../lib/users";
import { issueSession, SESSION_COOKIE } from "../../../../lib/sessions";
import {
  issueApiKey,
  revokeApiKey,
  listApiKeys,
} from "../../../../lib/apiKeys";
import { addApiGrant } from "../../../../lib/apiPlanStore";
import { setEntitlements } from "../../../../lib/planEntitlements";

// /api/me/keys 权限闸的路由级测试(2026-09-17 Task 5)。
//
// 这是本批次唯一一条真正的权限闸,此前只有 Task 3 对 quotaVerdict 这个纯函数
// 的单测,没有任何测试真的穿过 requireUserId → getUser → entitlementFor →
// quotaVerdict 这条完整链路。前四条锁「常量时代」的既有行为(免费 403、第 6
// 把 409、正常放行、吊销不计数)——它们对着改动前的路由原样跑也应该绿,这是
// 预期且正确的回归钉子。第五条才是这批改动存在的唯一理由:常量永远没法在
// 不重启的情况下让同一个刚被拒的人改口放行,配置表可以。
//
// 真文件而非 `:memory:` —— 路由自己 openDb(DB_PATH),`:memory:` 会让种子与
// 被测代码看到两个不相干的空库(同 app/api/admin/webhooks/route.test.ts
// 头注的那条纪律)。
//
// PUBLIC_READONLY=1 且不设 ADMIN_TOKEN:逼 resolveActor 里"先查 ADMIN_TOKEN"
// 的 admin 分支 fail-closed(checkWriteAccess 无令牌可配时拒绝),请求才会落
// 到会话校验那一支。本地开发姿态下 checkWriteAccess 恒批准 admin,
// requireUserId 对 admin 恒返回 null——那样这份测试只会看到清一色 401,
// 根本走不到配额判定,见 lib/actor.ts 头注。
//
// **env 必须在动态 import 之前、以顶层语句(不是 beforeAll)落地。**
// `app/api/me/keys/route.ts` 把 DB_PATH 缓存成模块级常量(`const DB_PATH =
// process.env.DASH_DB || "data.sqlite"`),只在模块首次求值时读一次 env——
// 而 beforeAll 的回调要等 vitest 真正跑本文件的测试时才执行,时机晚于本文件
// 自己顶层的 `await import("./route")`。放进 beforeAll 会让路由拿到默认的
// `data.sqlite`(而不是本测试的临时库),于是路由与种子各写各的空库,
// session 永远查不到人,每条请求都回 401——实测踩过这个坑。
// (对照:app/api/admin/webhooks/route.ts 是在请求处理函数里现读
// `process.env.DASH_DB`,那条路由确实能把 env 放进 beforeAll——两条路由的
// db 路径求值时机不同,这份"共享模式"不能照抄到底。)
const saved = {
  dashDb: process.env.DASH_DB,
  publicReadonly: process.env.PUBLIC_READONLY,
};
const dir = mkdtempSync(join(tmpdir(), "me-keys-route-"));
process.env.DASH_DB = join(dir, "test.sqlite");
process.env.PUBLIC_READONLY = "1";

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
  process.env.DASH_DB = saved.dashDb;
  process.env.PUBLIC_READONLY = saved.publicReadonly;
});

const { GET, POST } = await import("./route");

const NOW = Math.floor(Date.now() / 1000);
let seq = 0;

/** 建一个真实用户 + 会话,按需升档。每次调用换一个 tg_chat_id,测试间互不干扰。 */
function seedSession(db: DB, plan: "free" | "paid" | "dev") {
  seq += 1;
  const user = upsertUserByTgChat(db, { chatId: `tg-${seq}` }, NOW);
  if (plan !== "free") {
    grantPlan(db, { id: user.id, plan, days: 30 }, NOW);
  }
  const raw = issueSession(db, user.id, NOW);
  return { userId: user.id, raw };
}

function postKeys(sessionRaw: string, label = "x") {
  return POST(
    new Request("http://localhost/api/me/keys", {
      method: "POST",
      headers: {
        cookie: `${SESSION_COOKIE}=${sessionRaw}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ label }),
    }),
  );
}

describe("/api/me/keys POST · 配额改读档位权益表(Task 5)", () => {
  // case 5 复用这个 free 用户的 db 与会话 —— 证明"同一个刚被拒的人,不重启、
  // 不重新登录,改一次配置就能过",常量做不到这件事。
  let freeCase: { userId: number; raw: string };

  it("free 档 403 —— 出厂 keyLimit=0(pin 今天行为)", async () => {
    const db = openDb(process.env.DASH_DB!);
    freeCase = seedSession(db, "free");
    db.close();

    const res = await postKeys(freeCase.raw);
    const body = (await res.json()) as { error?: string };
    expect(res.status).toBe(403);
    expect(body.error).toContain("不提供 API key");

    const check = openDb(process.env.DASH_DB!);
    expect(listApiKeys(check, freeCase.userId)).toHaveLength(0);
    check.close();
  });

  it("paid 档持有 5 把未吊销 key → 409(pin 今天行为)", async () => {
    const db = openDb(process.env.DASH_DB!);
    const { userId, raw } = seedSession(db, "paid");
    for (let i = 0; i < 5; i++) {
      issueApiKey(
        db,
        { label: `k${i}`, tier: "realtime", ownerUserId: userId },
        NOW,
      );
    }
    db.close();

    const res = await postKeys(raw);
    const body = (await res.json()) as { error?: string };
    expect(res.status).toBe(409);
    expect(body.error).toContain("最多同时持有 5 把");

    // 409 是纯粹的拒绝:不该在库里多出第 6 行。
    const check = openDb(process.env.DASH_DB!);
    expect(listApiKeys(check, userId)).toHaveLength(5);
    check.close();
  });

  it("paid 档未到上限 → 200 且真的建了一行 key(pin 今天行为)", async () => {
    const db = openDb(process.env.DASH_DB!);
    const { userId, raw } = seedSession(db, "paid");
    for (let i = 0; i < 4; i++) {
      issueApiKey(
        db,
        { label: `k${i}`, tier: "realtime", ownerUserId: userId },
        NOW,
      );
    }
    db.close();

    const res = await postKeys(raw, "第五把");
    const body = (await res.json()) as { id?: number; key?: string };
    expect(res.status).toBe(200);
    expect(typeof body.id).toBe("number");
    expect(typeof body.key).toBe("string");

    const check = openDb(process.env.DASH_DB!);
    const rows = listApiKeys(check, userId);
    check.close();
    expect(rows).toHaveLength(5);
    expect(rows.some((k) => k.id === body.id)).toBe(true);
  });

  it("被吊销的 key 不计入上限(pin 今天行为)", async () => {
    const db = openDb(process.env.DASH_DB!);
    const { userId, raw } = seedSession(db, "paid");
    const issuedIds: number[] = [];
    for (let i = 0; i < 5; i++) {
      const k = issueApiKey(
        db,
        { label: `r${i}`, tier: "realtime", ownerUserId: userId },
        NOW,
      );
      issuedIds.push(k.id);
    }
    // 全部吊销:5 把都不再"未吊销",不该继续挡新签发。
    for (const id of issuedIds) revokeApiKey(db, id, NOW + 1);
    db.close();

    const res = await postKeys(raw, "补一把");
    expect(res.status).toBe(200);

    const check = openDb(process.env.DASH_DB!);
    const all = listApiKeys(check, userId);
    check.close();
    expect(all).toHaveLength(6); // 5 把旧的(已吊销)+ 1 把新的
    expect(all.filter((k) => !k.revokedAt)).toHaveLength(1);
  });

  it("F1:plan 列仍是 paid 但 planUntil 已过期 —— 视同 free,403(到期扫描失败/未跑时的状态)", async () => {
    // 用一个「过去的 nowSec」授予,制造出「清理槽从未跑过/持续失败」会
    // 长期停留的库状态:plan 列写着 paid,planUntil 早已在过去。真实请求
    // 用的是路由内部的 Date.now(),必然晚于这个过去的到期时刻。
    const db = openDb(process.env.DASH_DB!);
    const past = NOW - 60 * 86_400;
    const user = upsertUserByTgChat(db, { chatId: "tg-lapsed-1" }, past);
    grantPlan(db, { id: user.id, plan: "paid", days: 1 }, past); // until = past+86400,仍远早于真实 now
    // 会话本身要新鲜(用真实 NOW 签发),否则 verifySession 会先因为会话过期
    // 而返回 401 —— 这条用例要测的是"会话有效、plan 列过期"这一种状态,
    // 不是"会话本身也过期了"。
    const raw = issueSession(db, user.id, NOW);
    db.close();

    const res = await postKeys(raw);
    const body = (await res.json()) as { error?: string };
    expect(res.status).toBe(403);
    expect(body.error).toContain("不提供 API key");

    const check = openDb(process.env.DASH_DB!);
    expect(listApiKeys(check, user.id)).toHaveLength(0);
    check.close();
  });

  it("放开配置后,同一个此前被拒的 free 用户无需重启即可通过 —— 常量做不到这件事", async () => {
    // 复用 case 1 的用户与会话 token:中间只改了配置表,没有重新登录。
    const db = openDb(process.env.DASH_DB!);
    setEntitlements(db, { free: { keyLimit: 1 } }, NOW + 1);
    db.close();

    const res = await postKeys(freeCase.raw, "配置放开后");
    const body = (await res.json()) as { id?: number };
    expect(res.status).toBe(200);
    expect(typeof body.id).toBe("number");

    const check = openDb(process.env.DASH_DB!);
    const rows = listApiKeys(check, freeCase.userId);
    check.close();
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe(body.id);
  });
});

describe("/api/me/keys · 自己领的 Free key(R19)", () => {
  const claim = (db: DB, userId: number) =>
    issueApiKey(db, {
      label: "free",
      tier: "delayed",
      ownerUserId: userId,
      apiPlan: "free",
    });

  it("不占会员的名额:4 把会员 key + 1 把 Free 还能再签 1 把,再下一把才 409", async () => {
    const db = openDb(process.env.DASH_DB!);
    const { userId, raw } = seedSession(db, "paid");
    claim(db, userId);
    for (let i = 0; i < 4; i++)
      issueApiKey(db, {
        label: `k${i}`,
        tier: "realtime",
        ownerUserId: userId,
      });
    db.close();
    expect((await postKeys(raw)).status).toBe(200);
    expect((await postKeys(raw)).status).toBe(409);
  });

  it("列表写此刻实际的档:买了 Hobby 就是 realtime", async () => {
    const db = openDb(process.env.DASH_DB!);
    const { userId, raw } = seedSession(db, "free");
    claim(db, userId);
    db.close();
    const tiers = async () => {
      const res = await GET(
        new Request("http://localhost/api/me/keys", {
          headers: { cookie: `${SESSION_COOKIE}=${raw}` },
        }),
      );
      const body = (await res.json()) as { keys: { tier: string }[] };
      return body.keys.map((k) => k.tier);
    };
    expect(await tiers()).toEqual(["delayed"]);
    const again = openDb(process.env.DASH_DB!);
    addApiGrant(again, {
      userId,
      apiPlan: "hobby",
      sourceType: "payment",
      sourceKey: "route-test",
      startsAt: null,
      endsAt: null,
      durationSec: 30 * 86_400,
      at: NOW - 5,
    });
    again.close();
    expect(await tiers()).toEqual(["realtime"]);
  });
});
