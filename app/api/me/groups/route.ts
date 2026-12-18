import { readSessionCookie } from "../../../../lib/actor";
import { openDb } from "../../../../lib/db";
import { verifySession } from "../../../../lib/sessions";
import {
  GROUPS_MAX,
  GROUP_WALLETS_MAX,
  WalletGroupError,
  addGroupWallets,
  createWalletGroup,
  deleteWalletGroup,
  getWalletGroup,
  listWalletGroups,
  readWalletGroupView,
  removeGroupWallet,
  renameWalletGroup,
  setWalletGroupPublic,
  type WalletGroup,
  type WalletGroupView,
} from "../../../../lib/walletGroups";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 个人页的「钱包分组」（Y17 / T40，lib/walletGroups.ts）。GET 列出自己的分组；?id= 读一组的视图（只读本地库）。
// POST 建、改名、加钱包、删钱包、开关公开分享、删分组。每人 5 组、每组 50 个钱包。登录就能用。

export interface MeGroupsResponse {
  groups: WalletGroup[];
  limits: { groups: number; wallets: number };
}
export interface MeGroupViewResponse {
  view: WalletGroupView;
}

const nowSec = () => Math.floor(Date.now() / 1000);

export async function GET(req: Request) {
  const db = openDb(process.env.DASH_DB || "data.sqlite");
  try {
    const user = verifySession(db, readSessionCookie(req), nowSec());
    if (!user) return Response.json({ error: "未登录" }, { status: 401 });
    const id = new URL(req.url).searchParams.get("id");
    if (id != null) {
      const n = Number(id);
      if (!Number.isSafeInteger(n) || n < 1)
        return Response.json({ error: "无效编号" }, { status: 400 });
      const view = readWalletGroupView(
        db,
        getWalletGroup(db, user.id, n),
        nowSec(),
      );
      return Response.json({ view } satisfies MeGroupViewResponse);
    }
    return Response.json({
      groups: listWalletGroups(db, user.id),
      limits: { groups: GROUPS_MAX, wallets: GROUP_WALLETS_MAX },
    } satisfies MeGroupsResponse);
  } catch (e) {
    if (e instanceof WalletGroupError)
      return Response.json({ error: e.message }, { status: e.status });
    throw e;
  } finally {
    db.close();
  }
}

export async function POST(req: Request) {
  const db = openDb(process.env.DASH_DB || "data.sqlite");
  try {
    const user = verifySession(db, readSessionCookie(req), nowSec());
    if (!user) return Response.json({ error: "未登录" }, { status: 401 });
    const origin = req.headers.get("origin");
    if (
      req.headers.get("sec-fetch-site") === "cross-site" ||
      (origin && origin !== new URL(process.env.PUBLIC_URL || req.url).origin)
    )
      return Response.json({ error: "来源不合法" }, { status: 403 });
    if (!req.headers.get("content-type")?.includes("application/json"))
      return Response.json({ error: "需要 JSON 请求" }, { status: 415 });
    const body = (await req.json()) as Record<string, unknown>;
    const now = nowSec();
    if (body.action === "create") {
      createWalletGroup(db, user.id, body.name, body.wallets ?? [], now);
    } else {
      const id = Number(body.id);
      if (!Number.isSafeInteger(id) || id < 1)
        return Response.json({ error: "无效编号" }, { status: 400 });
      if (body.action === "rename")
        renameWalletGroup(db, user.id, id, body.name, now);
      else if (body.action === "add")
        addGroupWallets(db, user.id, id, body.wallets, now);
      else if (body.action === "remove")
        removeGroupWallet(db, user.id, id, String(body.wallet ?? ""), now);
      else if (body.action === "public")
        setWalletGroupPublic(db, user.id, id, body.on === true, now);
      else if (body.action === "delete") deleteWalletGroup(db, user.id, id);
      else return Response.json({ error: "未知操作" }, { status: 400 });
    }
    return Response.json({
      groups: listWalletGroups(db, user.id),
      limits: { groups: GROUPS_MAX, wallets: GROUP_WALLETS_MAX },
    } satisfies MeGroupsResponse);
  } catch (e) {
    if (e instanceof WalletGroupError)
      return Response.json({ error: e.message }, { status: e.status });
    if (e instanceof SyntaxError)
      return Response.json({ error: "请求不是合法的 JSON" }, { status: 400 });
    throw e;
  } finally {
    db.close();
  }
}
