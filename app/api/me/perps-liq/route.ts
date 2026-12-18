import { readSessionCookie } from "../../../../lib/actor";
import { openDb } from "../../../../lib/db";
import { notificationLimits } from "../../../../lib/notifications";
import { readPerpsBoard } from "../../../../lib/perps/board";
import {
  deletePerpsLiqRule,
  getPerpsLiqAlerts,
  getPerpsLiqRule,
  LIQ_INSTRUMENTS_MAX,
  LIQ_PER_USER_PASS,
  LIQ_USD_DEFAULT,
  LIQ_USD_MAX,
  LIQ_USD_MIN,
  PerpsLiqError,
  savePerpsLiqRule,
} from "../../../../lib/perps/liqAlerts";
import { verifySession } from "../../../../lib/sessions";

// 个人页「监控规则」里的「永续爆仓提醒」卡（Z7，lib/perps/liqAlerts.ts）。登录后才能用，零上游。
//   GET：站点开关、是不是付费档、自己的规则、金额范围、可选的品种。
//   POST {action: "save", rule} / {action: "delete"}。

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "cache-control": "no-store" };

function view(db: ReturnType<typeof openDb>, userId: number, nowSec: number) {
  return {
    open: getPerpsLiqAlerts(db),
    paid: notificationLimits(db, userId, nowSec).privateChannels,
    rule: getPerpsLiqRule(db, userId),
    usd: {
      default: LIQ_USD_DEFAULT,
      min: LIQ_USD_MIN,
      max: LIQ_USD_MAX,
    },
    perPass: LIQ_PER_USER_PASS,
    instrumentsMax: LIQ_INSTRUMENTS_MAX,
    instruments: readPerpsBoard(db, nowSec)
      .rows.map((r) => ({ slug: r.slug, display: r.display }))
      .sort((a, b) => a.display.localeCompare(b.display)),
  };
}

export type PerpsLiqMeView = ReturnType<typeof view>;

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
      savePerpsLiqRule(db, user.id, body.rule, nowSec);
      return Response.json(view(db, user.id, nowSec));
    }
    if (body.action === "delete") {
      deletePerpsLiqRule(db, user.id);
      return Response.json(view(db, user.id, nowSec));
    }
    return Response.json({ error: "未知操作" }, { status: 400 });
  } catch (error) {
    if (error instanceof PerpsLiqError) {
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
