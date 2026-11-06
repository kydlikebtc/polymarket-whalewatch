import { lookupWallets } from "../../../../../lib/bigWinners";
import { ADDRESS_RE, gateContract } from "../../../../../lib/contractAccess";
import { toWalletPnl, VIEW_NOTICE } from "../../../../../lib/contractViews";
import { openDb } from "../../../../../lib/db";
import {
  getWalletPnlView,
  WALLET_PNL_LIMITS,
} from "../../../../../lib/walletPnlService";
import type { WalletPnlResponse } from "../../../../../lib/contractResponses";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 钱包卡 · 盈亏拆解(2026-11-03,docs/api-access.md §19)。按需查询:一次 =
// /v2/user-pnl(全历史日线)+ /v2/user-stats,按钱包缓存 10 分钟,与站内档案页
// 共用(lib/walletPnlService)。
//
// 范围 `wallet`(新开的一项,不复用 market:钱包不是市场)、realtime 专属;限流
// 按 key 计主体预算,全站上限与站内共用(路由名 wallet-pnl)。
//
// 「全口径」(economicPnl,含返佣、奖励、收益)与「主页口径」(tradePnl,手续费
// 前)并排给,**本站的钱包评分不因此改口径**:reading.scoreBand 仍按原来的
// 口径算,两组数字放在一起是让读者自己看出差别。

export async function GET(
  req: Request,
  { params }: { params: Promise<{ address: string }> },
) {
  const { address: raw } = await params;
  if (!ADDRESS_RE.test(String(raw ?? ""))) {
    return Response.json({ error: "invalid address" }, { status: 400 });
  }
  const address = String(raw).toLowerCase();
  try {
    // 本站读数是纯本地读,和鉴权一起读完就关库,再去等上游。
    const db = openDb(process.env.DASH_DB ?? "data.sqlite");
    let local;
    try {
      const gate = gateContract(req, db, {
        what: "wallet cards",
        scope: "wallet",
        rateLimit: { route: "wallet-pnl", limits: WALLET_PNL_LIMITS },
      });
      if (!gate.ok) return gate.response;
      local = lookupWallets(db, [address], Math.floor(Date.now() / 1000)).get(
        address,
      );
    } finally {
      db.close();
    }
    let view;
    try {
      view = await getWalletPnlView(address);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      console.warn("[/api/wallet-card/pnl] upstream failed:", message);
      return Response.json(
        { error: `upstream fetch failed — retry shortly (${message})` },
        { status: 502 },
      );
    }
    return Response.json({
      updatedAt: Math.floor(Date.now() / 1000),
      ...toWalletPnl(view, local),
      notice: VIEW_NOTICE,
    } satisfies WalletPnlResponse);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[/api/wallet-card/pnl] failed:", message);
    return Response.json({ error: message }, { status: 500 });
  }
}
