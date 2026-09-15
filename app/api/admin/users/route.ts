import { z } from "zod";
import { requireAdmin } from "../../../../lib/actor";
import { openDb } from "../../../../lib/db";
import { listApiKeys } from "../../../../lib/apiKeys";
import {
  createDevUser,
  listUsers,
  setPlan,
  setStatus,
} from "../../../../lib/users";
import {
  getFreePlanKinds,
  setFreePlanKinds,
} from "../../../../lib/freePlanKinds";
import { DEFAULT_TG_KINDS, type TgKinds } from "../../../../lib/tgTargets";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DB_PATH = process.env.DASH_DB || "data.sqlite";

// 用户运营(2026-09-15 批次 4)。没有这条路由,lib/users 的 setPlan /
// setStatus / createDevUser 与 lib/freePlanKinds 的写入口全部不可达 ——
// 「改动必须同步 /manage」这条纪律说的就是这种情况。
//
// 全部动作**只认 admin**:plan 与 status 是提权面,会话永远换不出 admin
// (见 lib/actor.ts 的顺序说明)。

const Body = z.union([
  z.object({
    action: z.literal("plan"),
    id: z.number().int(),
    plan: z.enum(["free", "paid", "dev"]),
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
]);

export async function GET(req: Request) {
  const db = openDb(DB_PATH);
  try {
    if (!requireAdmin(req, db)) {
      return Response.json({ error: "需要管理令牌" }, { status: 401 });
    }
    // 名下 key 数:运营看「这个 dev 消费者还在用吗」的第一眼指标。
    const keys = listApiKeys(db);
    const users = listUsers(db).map((u) => ({
      ...u,
      keyCount: keys.filter((k) => k.ownerUserId === u.id && !k.revokedAt)
        .length,
    }));
    return Response.json({ users, freeKinds: getFreePlanKinds(db) });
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

    if (body.action === "plan") {
      return setPlan(db, body.id, body.plan)
        ? Response.json({ ok: true })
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
