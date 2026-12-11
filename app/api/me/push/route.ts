import { z } from "zod";
import { openDb } from "../../../../lib/db";
import { readSessionCookie } from "../../../../lib/actor";
import { verifySession } from "../../../../lib/sessions";
import { pickLang } from "../../../../lib/i18n/core";
import {
  listPushDevices,
  removePushDeviceById,
  removePushSubscription,
  savePushSubscription,
  sendWebPushToUser,
  webPushConfig,
} from "../../../../lib/webPush";

// 浏览器推送的订阅(下一轮脑暴 W14,lib/webPush.ts)。登录的用户才能用。
//   GET                       → 开没开通、服务器公钥、这个账户的设备(不含推送地址)
//   POST {action:"status", endpoint}        → 同上,标出哪一台是这个浏览器
//   POST {action:"subscribe", subscription, replaces?} → 存这台浏览器的订阅(replaces 是换掉的旧地址)
//   POST {action:"unsubscribe", endpoint}   → 删掉这台
//   POST {action:"remove", id}              → 按编号删掉别的设备
//   POST {action:"test"}      → 给这个账户的每台设备发一条测试(30 秒一次)

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TEST_GAP_MS = 30_000;
const lastTest = new Map<number, number>();

const Body = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("status"),
    endpoint: z.string().max(1000).nullable().optional(),
  }),
  z.object({
    action: z.literal("subscribe"),
    subscription: z.unknown(),
    replaces: z.string().max(1000).nullable().optional(),
  }),
  z.object({
    action: z.literal("unsubscribe"),
    endpoint: z.string().max(1000),
  }),
  z.object({ action: z.literal("remove"), id: z.number().int().positive() }),
  z.object({ action: z.literal("test") }),
]);

const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "cache-control": "no-store" } });

function state(
  db: ReturnType<typeof openDb>,
  userId: number,
  endpoint?: string | null,
) {
  const cfg = webPushConfig();
  return {
    enabled: cfg != null,
    publicKey: cfg?.publicKey ?? null,
    devices: listPushDevices(db, userId, endpoint ?? null),
  };
}

export async function GET(req: Request) {
  const db = openDb(process.env.DASH_DB || "data.sqlite");
  try {
    const user = verifySession(
      db,
      readSessionCookie(req),
      Math.floor(Date.now() / 1000),
    );
    if (!user) return json({ error: "未登录" }, 401);
    return json(state(db, user.id));
  } finally {
    db.close();
  }
}

export async function POST(req: Request) {
  const db = openDb(process.env.DASH_DB || "data.sqlite");
  try {
    const nowSec = Math.floor(Date.now() / 1000);
    const user = verifySession(db, readSessionCookie(req), nowSec);
    if (!user) return json({ error: "未登录" }, 401);
    const origin = req.headers.get("origin");
    if (
      req.headers.get("sec-fetch-site") === "cross-site" ||
      (origin && origin !== new URL(process.env.PUBLIC_URL || req.url).origin)
    ) {
      return json({ error: "来源不合法" }, 403);
    }
    if (!req.headers.get("content-type")?.includes("application/json")) {
      return json({ error: "需要 JSON 请求" }, 415);
    }
    const parsed = Body.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return json({ error: "请求格式不对" }, 400);
    const body = parsed.data;
    if (body.action === "status")
      return json(state(db, user.id, body.endpoint));
    if (body.action === "unsubscribe") {
      removePushSubscription(db, user.id, body.endpoint);
      return json(state(db, user.id));
    }
    if (body.action === "remove") {
      removePushDeviceById(db, user.id, body.id);
      return json(state(db, user.id));
    }
    const cfg = webPushConfig();
    if (!cfg) return json({ error: "浏览器推送还没开通" }, 409);
    if (body.action === "subscribe") {
      try {
        if (body.replaces) removePushSubscription(db, user.id, body.replaces);
        savePushSubscription(db, user.id, body.subscription, {
          nowSec,
          userAgent: req.headers.get("user-agent"),
        });
      } catch (e) {
        return json(
          {
            error:
              e instanceof Error && e.name !== "ZodError"
                ? e.message
                : "订阅格式不对",
          },
          400,
        );
      }
      const endpoint = (body.subscription as { endpoint?: unknown }).endpoint;
      return json(
        state(db, user.id, typeof endpoint === "string" ? endpoint : null),
      );
    }
    // test
    const last = lastTest.get(user.id) ?? 0;
    if (Date.now() - last < TEST_GAP_MS)
      return json({ error: "测试推送 30 秒一次" }, 429);
    lastTest.set(user.id, Date.now());
    const cookieLang = /(?:^|;\s*)ww_lang=(zh|en)\b/.exec(
      req.headers.get("cookie") ?? "",
    )?.[1];
    const en =
      pickLang(cookieLang, req.headers.get("accept-language")) === "en";
    const r = await sendWebPushToUser(
      db,
      user.id,
      {
        title: en ? "WhaleWatch test push" : "WhaleWatch 测试推送",
        body: en
          ? "Browser push is on. When a rule matches, the notification pops up like this."
          : "浏览器推送已经开好。规则命中时，通知会这样弹出来。",
        url: "/me?tab=monitoring",
        tag: "ww-test",
      },
      cfg,
      { nowSec },
    );
    return json({ ...state(db, user.id), test: r });
  } finally {
    db.close();
  }
}
