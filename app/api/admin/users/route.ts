import { z } from "zod";
import { requireAdmin } from "../../../../lib/actor";
import { openDb } from "../../../../lib/db";
import { listApiKeys } from "../../../../lib/apiKeys";
import {
  createDevUser,
  grantPlan,
  listGrants,
  listUsers,
  setStatus,
} from "../../../../lib/users";
import {
  getEntitlements,
  setEntitlements,
} from "../../../../lib/planEntitlements";
import {
  getFreePlanKinds,
  setFreePlanKinds,
} from "../../../../lib/freePlanKinds";
import { DEFAULT_TG_KINDS, type TgKinds } from "../../../../lib/tgTargets";
import { listUserEmails } from "../../../../lib/userIdentities";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DB_PATH = process.env.DASH_DB || "data.sqlite";

// 用户运营(2026-09-15 批次 4;2026-09-17 批次 1 加授予表单与档位权益)。
// 没有这条路由,lib/users 的 grantPlan / setStatus / createDevUser 与
// lib/freePlanKinds、lib/planEntitlements 的写入口全部不可达 ——
// 「改动必须同步 /manage」这条纪律说的就是这种情况。
//
// 全部动作**只认 admin**:grant、entitlements 与 status 都是提权/配额面,
// 会话永远换不出 admin(见 lib/actor.ts 的顺序说明)。
//
// grant 取代了原来的 plan 动作:旧动作只能整档切换,既不带到期天数也不带
// 备注;grantPlan 一次把档位、到期与备注(可能是付款凭据)一起落
// plan_grants 台账。删除 plan 前已确认运营页(app/manage/UsersSection.tsx)
// 是它唯一调用方。

const Body = z.union([
  z.object({
    action: z.literal("grant"),
    id: z.number().int(),
    plan: z.enum(["free", "paid", "dev"]),
    // null = 不到期。上限 3650 天与权益表的 historyDays 同一区间。
    days: z.number().int().min(1).max(3650).nullable(),
    note: z.string().max(200).optional(),
  }),
  z.object({
    action: z.literal("status"),
    id: z.number().int(),
    status: z.enum(["active", "suspended"]),
  }),
  z.object({
    action: z.literal("createDev"),
    label: z.string().min(1).max(64),
  }),
  z.object({
    action: z.literal("freeKinds"),
    kinds: z.record(z.string(), z.boolean()),
  }),
  z.object({
    action: z.literal("entitlements"),
    entitlements: z.record(z.string(), z.unknown()),
  }),
]);

export async function GET(req: Request) {
  const db = openDb(DB_PATH);
  try {
    if (!requireAdmin(req, db)) {
      return Response.json({ error: "需要管理令牌" }, { status: 401 });
    }
    // 名下 key 数:运营看「这个 dev 消费者还在用吗」的第一眼指标。
    const keys = listApiKeys(db);
    const emails = listUserEmails(db);
    const users = listUsers(db).map((u) => ({
      ...u,
      email: emails.get(u.id) ?? null,
      keyCount: keys.filter((k) => k.ownerUserId === u.id && !k.revokedAt)
        .length,
      // 最近一次授予/到期:运营看「这人上次是怎么变成这档的」。note 可能含
      // 付款凭据,只在这条 admin 路由返回。
      lastGrant: listGrants(db, u.id, 1)[0] ?? null,
    }));
    return Response.json({
      users,
      freeKinds: getFreePlanKinds(db),
      entitlements: getEntitlements(db),
    });
  } finally {
    db.close();
  }
}

export async function POST(req: Request) {
  const db = openDb(DB_PATH);
  try {
    if (!requireAdmin(req, db)) {
      return Response.json({ error: "需要管理令牌" }, { status: 401 });
    }

    let body: z.infer<typeof Body>;
    try {
      body = Body.parse(await req.json());
    } catch (e) {
      return Response.json(
        { error: `请求体不合法:${e instanceof Error ? e.message : String(e)}` },
        { status: 400 },
      );
    }

    if (body.action === "grant") {
      const user = grantPlan(
        db,
        { id: body.id, plan: body.plan, days: body.days, note: body.note },
        Math.floor(Date.now() / 1000),
      );
      return user
        ? Response.json({ ok: true, user })
        : Response.json({ error: "用户不存在" }, { status: 404 });
    }
    if (body.action === "status") {
      return setStatus(db, body.id, body.status)
        ? Response.json({ ok: true })
        : Response.json({ error: "用户不存在" }, { status: 404 });
    }
    if (body.action === "createDev") {
      return Response.json({
        ok: true,
        user: createDevUser(db, body.label, Math.floor(Date.now() / 1000)),
      });
    }
    if (body.action === "entitlements") {
      return Response.json({
        ok: true,
        entitlements: setEntitlements(db, body.entitlements),
      });
    }

    // freeKinds:只认 TgKinds 里已知的键,未知键静默丢弃(ops 由
    // setFreePlanKinds 自己再剥一次,不依赖这里)。
    const kinds: Partial<TgKinds> = {};
    for (const k of Object.keys(DEFAULT_TG_KINDS) as (keyof TgKinds)[]) {
      if (typeof body.kinds[k] === "boolean") kinds[k] = body.kinds[k];
    }
    setFreePlanKinds(db, kinds);
    return Response.json({ ok: true, freeKinds: getFreePlanKinds(db) });
  } finally {
    db.close();
  }
}
