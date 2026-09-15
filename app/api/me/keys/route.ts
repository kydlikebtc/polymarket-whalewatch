import { z } from "zod";
import { requireUserId } from "../../../../lib/actor";
import { openDb } from "../../../../lib/db";
import {
  issueApiKey,
  listApiKeys,
  revokeApiKey,
} from "../../../../lib/apiKeys";
import { getUser } from "../../../../lib/users";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DB_PATH = process.env.DASH_DB || "data.sqlite";

// 「我的 API key」self 路由(2026-09-15 批次 3)。
//
// **越权红线**:列表、签发、吊销三条路径的 owner 都来自 session,不接受请求体
// 传入。吊销时先按 owner 查一遍归属 —— 否则知道别人的 key id 就能替人吊销。
//
// tier 不由用户自选:免费/付费决定它。用户能选的只有 label。

const IssueBody = z.object({ label: z.string().min(1).max(64) });

/** 用户的 key 一律 delayed;realtime 是付费/dev 的待遇。 */
function tierFor(plan: string): "realtime" | "delayed" {
  return plan === "free" ? "delayed" : "realtime";
}

export async function GET(req: Request) {
  const db = openDb(DB_PATH);
  try {
    const userId = requireUserId(req, db);
    if (userId == null)
      return Response.json({ error: "未登录" }, { status: 401 });
    // 只列自己的 —— listApiKeys 的第二参就是那道闸。
    return Response.json({ keys: listApiKeys(db, userId) });
  } finally {
    db.close();
  }
}

export async function POST(req: Request) {
  const db = openDb(DB_PATH);
  try {
    const userId = requireUserId(req, db);
    if (userId == null)
      return Response.json({ error: "未登录" }, { status: 401 });

    let body: z.infer<typeof IssueBody>;
    try {
      body = IssueBody.parse(await req.json());
    } catch (e) {
      return Response.json(
        { error: `请求体不合法:${e instanceof Error ? e.message : String(e)}` },
        { status: 400 },
      );
    }

    const user = getUser(db, userId);
    if (!user) return Response.json({ error: "用户不存在" }, { status: 404 });

    // 每人上限,防一个账号刷爆 key 表。
    const existing = listApiKeys(db, userId).filter((k) => !k.revokedAt);
    if (existing.length >= 5) {
      return Response.json(
        { error: "最多同时持有 5 把有效 key,请先吊销不用的" },
        { status: 409 },
      );
    }

    const issued = issueApiKey(db, {
      label: body.label,
      tier: tierFor(user.plan),
      ownerUserId: userId,
    });
    return Response.json({
      id: issued.id,
      key: issued.key,
      tier: tierFor(user.plan),
      notice: "明文 key 只显示这一次,库中仅存哈希 — 请立即保存",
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

    const id = Number(new URL(req.url).searchParams.get("id"));
    if (!Number.isInteger(id)) {
      return Response.json({ error: "id 不合法" }, { status: 400 });
    }
    // 先确认这把 key 确实是自己的:不查归属的话,知道别人的 id 就能替人吊销。
    // 不属于自己时返回 404 而非 403 —— 不泄露「这个 id 存在」。
    const mine = listApiKeys(db, userId).some((k) => k.id === id);
    if (!mine) return Response.json({ error: "key 不存在" }, { status: 404 });

    revokeApiKey(db, id);
    return Response.json({ ok: true });
  } finally {
    db.close();
  }
}
