import { readSessionCookie } from "../../../../lib/actor";
import { openDb } from "../../../../lib/db";
import {
  deleteNewMarketAlertRule,
  getNewMarketAlertRule,
  getNewMarketAlerts,
  NEW_MARKET_MIN_USD_DEFAULT,
  NEW_MARKET_MIN_USD_MAX,
  NEW_MARKET_MIN_USD_MIN,
  NewMarketAlertError,
  saveNewMarketAlertRule,
} from "../../../../lib/newMarketAlerts";
import { notificationLimits } from "../../../../lib/notifications";
import { verifySession } from "../../../../lib/sessions";

// 个人页「监控规则」里的「新盘首批大单」卡（Y13，T36，lib/newMarketAlerts.ts）。登录后才能用，零上游。
//   GET：站点开关、是不是付费档、自己的规则、金额门槛范围。
//   POST {action: "save", rule} / {action: "delete"}。

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "cache-control": "no-store" };

function view(db: ReturnType<typeof openDb>, userId: number, nowSec: number) {
  return {
    open: getNewMarketAlerts(db),
    paid: notificationLimits(db, userId, nowSec).privateChannels,
    rule: getNewMarketAlertRule(db, userId),
    minUsd: {
      default: NEW_MARKET_MIN_USD_DEFAULT,
      min: NEW_MARKET_MIN_USD_MIN,
      max: NEW_MARKET_MIN_USD_MAX,
    },
  };
}

export type NewMarketAlertMeView = ReturnType<typeof view>;

export async function GET(req: Request) {
  const db = openDb(process.env.DASH_DB || "data.sqlite");
  try {
    const nowSec = Math.floor(Date.now() / 1000);
    const user = verifySession(db, readSessionCookie(req), nowSec);
    if (!user)
      return Response.json(
        { error: "未登录" },
        { status: 401, headers: NO_STORE },
      );
    return Response.json(view(db, user.id, nowSec), { headers: NO_STORE });
  } finally {
    db.close();
  }
}

export async function POST(req: Request) {
  const db = openDb(process.env.DASH_DB || "data.sqlite");
  try {
    const nowSec = Math.floor(Date.now() / 1000);
    const user = verifySession(db, readSessionCookie(req), nowSec);
    if (!user) return Response.json({ error: "未登录" }, { status: 401 });
    const origin = req.headers.get("origin");
    if (
      req.headers.get("sec-fetch-site") === "cross-site" ||
      (origin && origin !== new URL(process.env.PUBLIC_URL || req.url).origin)
    ) {
      return Response.json({ error: "来源不合法" }, { status: 403 });
    }
    if (!req.headers.get("content-type")?.includes("application/json")) {
      return Response.json({ error: "需要 JSON 请求" }, { status: 415 });
    }
    const body = (await req.json()) as { action?: unknown; rule?: unknown };
    if (body.action === "save") {
      saveNewMarketAlertRule(db, user.id, body.rule, nowSec);
      return Response.json(view(db, user.id, nowSec));
    }
    if (body.action === "delete") {
      deleteNewMarketAlertRule(db, user.id);
      return Response.json(view(db, user.id, nowSec));
    }
    return Response.json({ error: "未知操作" }, { status: 400 });
  } catch (error) {
    if (error instanceof NewMarketAlertError) {
      const status =
        error.code === "tier" || error.code === "closed" ? 403 : 400;
      return Response.json(
        { error: error.message, code: error.code },
        { status },
      );
    }
    return Response.json({ error: "请检查提醒设置" }, { status: 400 });
  } finally {
    db.close();
  }
}
