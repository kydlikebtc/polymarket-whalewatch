import { z } from "zod";
import { requireUserId } from "../../../../lib/actor";
import { openDb } from "../../../../lib/db";
import {
  clearMySubscription,
  getMySubscription,
  saveMySubscription,
} from "../../../../lib/meSubscription";
import { DEFAULT_TG_KINDS, type TgKinds } from "../../../../lib/tgTargets";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DB_PATH = process.env.DASH_DB || "data.sqlite";

// 「我的订阅」self 路由(2026-09-15 批次 3)。
//
// **越权红线**:userId 只来自 session(requireUserId),请求体里的任何 id 都被
// 忽略 —— body schema 里根本没有这个字段,伪造也没有落点。
// 裁剪(ops + 免费白名单)在 lib/meSubscription 里统一做,路由不重复实现。

const KindsBody = z.object({
  kinds: z.record(z.string(), z.boolean()),
  /**
   * 逐档订阅白名单。省略 = 不改动该列；null = 全部已开放的档；
   * [] = 一档都不收（三态各不相同，见 lib/meSubscription）。
   */
  strategyKeys: z.array(z.string()).nullable().optional(),
});

function normalizeKinds(raw: Record<string, boolean>): TgKinds {
  const out = {} as TgKinds;
  for (const k of Object.keys(DEFAULT_TG_KINDS) as (keyof TgKinds)[]) {
    out[k] = raw[k] === true;
  }
  return out;
}

export async function GET(req: Request) {
  const db = openDb(DB_PATH);
  try {
    const userId = requireUserId(req, db);
    if (userId == null)
      return Response.json({ error: "未登录" }, { status: 401 });
    return Response.json(getMySubscription(db, userId));
  } finally {
    db.close();
  }
}

export async function PUT(req: Request) {
  const db = openDb(DB_PATH);
  try {
    const userId = requireUserId(req, db);
    if (userId == null)
      return Response.json({ error: "未登录" }, { status: 401 });

    let body: z.infer<typeof KindsBody>;
    try {
      body = KindsBody.parse(await req.json());
    } catch (e) {
      return Response.json(
        { error: `请求体不合法:${e instanceof Error ? e.message : String(e)}` },
        { status: 400 },
      );
    }

    const r = saveMySubscription(
      db,
      userId,
      normalizeKinds(body.kinds),
      undefined,
      body.strategyKeys,
    );
    if (!r.ok) return Response.json({ error: r.error }, { status: r.status });
    return Response.json({
      ok: true,
      kinds: r.kinds,
      strategyKeys: r.strategyKeys,
    });
  } finally {
    db.close();
  }
}

export async function DELETE(req: Request) {
  const db = openDb(DB_PATH);
  try {
    const userId = requireUserId(req, db);
    if (userId == null)
      return Response.json({ error: "未登录" }, { status: 401 });
    clearMySubscription(db, userId);
    return Response.json({ ok: true });
  } finally {
    db.close();
  }
}
