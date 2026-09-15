import { z } from "zod";
import { requireUserId } from "../../../../lib/actor";
import { openDb } from "../../../../lib/db";
import {
  issueApiKey,
  listApiKeys,
  revokeApiKey,
} from "../../../../lib/apiKeys";
import { getUser } from "../../../../lib/users";
import { clampSelfServeScopes } from "../../../../lib/selfServeKeys";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DB_PATH = process.env.DASH_DB || "data.sqlite";

// 「我的 API key」self 路由(2026-09-15 批次 3)。
//
// **越权红线**:列表、签发、吊销三条路径的 owner 都来自 session,不接受请求体
// 传入。吊销时先按 owner 查一遍归属 —— 否则知道别人的 key id 就能替人吊销。
//
// **免费档不能签发 key**(2026-09-15 需求):服务端是唯一真闸 —— 页面藏掉按钮
// 只是体验,绕过前端直接 POST 必须同样被拒。
//
// 已签发的存量 key **不吊销**:免费用户可能已经在用,主动打断没必要;
// 「不能新建」已经达成目的。降级同理 —— key 留着,tier 不动。

const IssueBody = z.object({
  label: z.string().min(1).max(64),
  /** 省略 = 全部自助范围。越界项由 clampSelfServeScopes 静默丢弃。 */
  scopes: z.array(z.string()).optional(),
});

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

    if (user.plan === "free") {
      return Response.json(
        { error: "免费档不提供 API key，升级后可领取" },
        { status: 403 },
      );
    }

    // 每人上限,防一个账号刷爆 key 表。
    const existing = listApiKeys(db, userId).filter((k) => !k.revokedAt);
    if (existing.length >= 5) {
      return Response.json(
        { error: "最多同时持有 5 把有效 key,请先吊销不用的" },
        { status: 409 },
      );
    }

    // **范围必须显式裁剪**。此前这里不传 busTypes，落库成 NULL，而
    // api_keys.bus_types 的既有语义是「NULL = 全部」—— 对存量 admin 发的 key
    // 那是向后兼容，对自助领的新 key 就成了默认全开，连唯一会打上游的
    // `market` 也一并给出去了。见 lib/selfServeKeys.ts 头注。
    const scopes = clampSelfServeScopes(body.scopes);
    if (!scopes) {
      return Response.json(
        { error: "请至少选择一个可自助订阅的信号类型" },
        { status: 400 },
      );
    }

    // 到这里 plan 必为 paid / dev —— 两者都是 realtime。
    const issued = issueApiKey(db, {
      label: body.label,
      tier: "realtime",
      ownerUserId: userId,
      busTypes: scopes,
    });
    return Response.json({
      id: issued.id,
      key: issued.key,
      tier: "realtime",
      scopes,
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
