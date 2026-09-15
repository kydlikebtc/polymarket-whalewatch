// Bare specifier on purpose — see lib/telegram.ts 头注。
import { randomBytes } from "crypto";
import { z } from "zod";
import { requireUserId } from "../../../../lib/actor";
import { openDb } from "../../../../lib/db";
import {
  checkKeyForWebhook,
  listMyWebhooks,
  ownsWebhook,
  scopeConflict,
} from "../../../../lib/meWebhooks";
import {
  deleteWebhook,
  registerWebhook,
  setWebhookActive,
} from "../../../../lib/webhookDelivery";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DB_PATH = process.env.DASH_DB || "data.sqlite";

// 「我的 webhook 端点」self 路由(2026-09-15)。
//
// 投递侧本就多租户(listActiveWebhooks 已 JOIN api_keys),这里补上自助管理 ——
// 此前用户拿得到 key 却配不了回调端点,必须找 admin。
//
// **越权红线**:端点挂在 key 上而不是用户上,所以每个动作都要顺
// 「端点 → key → owner_user_id」查回去。那条链收在 lib/meWebhooks,本文件只调用。
//
// 每人端点上限与 key 上限同量级:防一个账号把投递循环撑爆。
const MAX_ENDPOINTS = 5;

const RegisterBody = z.object({
  apiKeyId: z.number().int(),
  url: z.string().url().max(500),
  busTypes: z.array(z.string()).optional(),
});

const ActionBody = z.object({
  action: z.enum(["enable", "disable"]),
  id: z.number().int(),
});

export async function GET(req: Request) {
  const db = openDb(DB_PATH);
  try {
    const userId = requireUserId(req, db);
    if (userId == null)
      return Response.json({ error: "未登录" }, { status: 401 });
    return Response.json({ webhooks: listMyWebhooks(db, userId) });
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

    const raw: unknown = await req.json().catch(() => null);

    // 启用/停用
    const act = ActionBody.safeParse(raw);
    if (act.success) {
      if (!ownsWebhook(db, userId, act.data.id)) {
        return Response.json({ error: "端点不存在" }, { status: 404 });
      }
      setWebhookActive(db, act.data.id, act.data.action === "enable");
      return Response.json({ ok: true });
    }

    // 注册
    const body = RegisterBody.safeParse(raw);
    if (!body.success) {
      return Response.json(
        { error: `请求体不合法：${body.error.message}` },
        { status: 400 },
      );
    }

    // https 强制:签名保护的是**内容完整性**,不是传输机密性。明文 http
    // 回调会把整个事件体(含市场、钱包、金额)暴露在链路上。
    if (!body.data.url.startsWith("https://")) {
      return Response.json({ error: "回调地址必须是 https" }, { status: 400 });
    }

    if (listMyWebhooks(db, userId).length >= MAX_ENDPOINTS) {
      return Response.json(
        { error: `最多 ${MAX_ENDPOINTS} 个端点，请先删除不用的` },
        { status: 409 },
      );
    }

    const check = checkKeyForWebhook(db, userId, body.data.apiKeyId);
    if (!check.ok) {
      return Response.json({ error: check.error }, { status: 400 });
    }

    const outOfScope = scopeConflict(check.scopes, body.data.busTypes);
    if (outOfScope.length > 0) {
      return Response.json(
        {
          error: `这把 key 的范围不含：${outOfScope.join("、")} —— 换一把范围更大的 key，或去掉这些勾选`,
        },
        { status: 400 },
      );
    }

    // secret 由**服务端**生成:让用户自定义等于允许弱密钥,而它是 HMAC 签名的
    // 全部强度来源。明文返回**仅此一次**(库里必须留明文才能签名,但不再回显)。
    const secret = randomBytes(32).toString("hex");
    const id = registerWebhook(db, {
      apiKeyId: body.data.apiKeyId,
      url: body.data.url,
      secret,
      busTypes: body.data.busTypes ?? null,
    });

    return Response.json({
      id,
      url: body.data.url,
      secret,
      notice: "签名密钥只显示这一次，请立即保存 —— 用它验证每条推送的 HMAC",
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
    // 不属于自己时报 404 而非 403 —— 不泄露「这个 id 存在」。
    if (!ownsWebhook(db, userId, id)) {
      return Response.json({ error: "端点不存在" }, { status: 404 });
    }
    deleteWebhook(db, id);
    return Response.json({ ok: true });
  } finally {
    db.close();
  }
}
