import { readSessionCookie } from "../../../../lib/actor";
import { subjectFor } from "../../../../lib/actorGuard";
import { guardExpensive } from "../../../../lib/apiGuard";
import { openDb } from "../../../../lib/db";
import {
  addUserWallet,
  deletePositionExitRule,
  EXIT_FLOOR_USD,
  EXIT_PCT_DEFAULT,
  EXIT_PCT_MAX,
  EXIT_PCT_MIN,
  EXIT_WALLET_CAP,
  exitQueueFor,
  getMyPositionExit,
  getPositionExitRule,
  listUserWallets,
  MY_WALLET_LIMIT,
  MyPositionsError,
  readMyPositions,
  removeUserWallet,
  savePositionExitRule,
} from "../../../../lib/myPositions";
import { notificationLimits } from "../../../../lib/notifications";
import { verifySession } from "../../../../lib/sessions";
import { WALLET_PROFILE_LIMITS } from "../../../../lib/walletStats";

// 我的持仓体检(Y16 / T15):
//   GET                      自己的钱包、每个钱包的持仓和读数、「聪明钱减仓」提醒的设置和排队位置。
//                            读持仓走钱包档案那只桶(wallet-profile),一个钱包算 3 点;被限流时只给缓存里的。
//   POST {action:"addWallet", address, label?} / {action:"removeWallet", address}
//   POST {action:"saveExit", rule:{pct, channels, active}} / {action:"deleteExit"}
// 登录、来源和 JSON 的检查和监控规则那条接口一样。

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "cache-control": "no-store" };

function exitView(
  db: ReturnType<typeof openDb>,
  userId: number,
  nowSec: number,
) {
  return {
    open: getMyPositionExit(db),
    paid: notificationLimits(db, userId, nowSec).privateChannels,
    rule: getPositionExitRule(db, userId),
    queue: exitQueueFor(db, userId, nowSec),
    cap: EXIT_WALLET_CAP,
    pct: { default: EXIT_PCT_DEFAULT, min: EXIT_PCT_MIN, max: EXIT_PCT_MAX },
    floorUsd: EXIT_FLOOR_USD,
  };
}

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
    const list = listUserWallets(db, user.id);
    const limited = list.length
      ? guardExpensive(
          req,
          "wallet-profile",
          {
            ...WALLET_PROFILE_LIMITS,
            cost: WALLET_PROFILE_LIMITS.cost * list.length,
          },
          {},
          undefined,
          subjectFor(req, db, WALLET_PROFILE_LIMITS),
        )
      : null;
    const wallets = await readMyPositions(db, user.id, {
      nowSec,
      allowUpstream: !limited,
    });
    return Response.json(
      { wallets, limit: MY_WALLET_LIMIT, exit: exitView(db, user.id, nowSec) },
      { headers: NO_STORE },
    );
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
    const body = (await req.json()) as {
      action?: unknown;
      address?: unknown;
      label?: unknown;
      rule?: unknown;
    };
    switch (body.action) {
      case "addWallet":
        return Response.json({
          wallet: addUserWallet(db, user.id, body.address, body.label, nowSec),
        });
      case "removeWallet":
        return removeUserWallet(db, user.id, body.address)
          ? Response.json({ ok: true })
          : Response.json({ error: "这个地址不在你的列表里" }, { status: 404 });
      case "saveExit":
        savePositionExitRule(db, user.id, body.rule, nowSec);
        return Response.json({ exit: exitView(db, user.id, nowSec) });
      case "deleteExit":
        deletePositionExitRule(db, user.id);
        return Response.json({ exit: exitView(db, user.id, nowSec) });
      default:
        return Response.json({ error: "未知操作" }, { status: 400 });
    }
  } catch (error) {
    if (error instanceof MyPositionsError) {
      const status =
        error.code === "limit" || error.code === "duplicate"
          ? 409
          : error.code === "tier" || error.code === "closed"
            ? 403
            : 400;
      return Response.json(
        { error: error.message, code: error.code },
        { status },
      );
    }
    return Response.json(
      {
        error:
          error instanceof Error && error.name !== "ZodError"
            ? error.message
            : "请检查提醒设置",
      },
      { status: 400 },
    );
  } finally {
    db.close();
  }
}
