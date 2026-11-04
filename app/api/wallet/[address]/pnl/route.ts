import { subjectFor } from "../../../../../lib/actorGuard";
import { guardExpensive } from "../../../../../lib/apiGuard";
import { openDb } from "../../../../../lib/db";
import {
  getWalletPnlView,
  WALLET_PNL_LIMITS,
} from "../../../../../lib/walletPnlService";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 钱包盈亏拆解(2026-11-03)。档案页「盈亏拆解」段**点了才取**,档案本身的上游
// 开销不变。一次查看 = /v2/user-pnl(全历史日线)+ /v2/user-stats,并发发出;
// 概况取不到只空着那一行,曲线取不到整段报错。按钱包缓存 10 分钟:日线历史
// 不会变,只有「此刻」那个点在动。地址是公开可枚举的键,缓存设上限。
// 取数与缓存在 lib/walletPnlService,与对外的 /api/wallet-card/[address]/pnl 共用。

const ADDRESS_RE = /^0x[0-9a-f]{40}$/;

export async function GET(
  req: Request,
  { params }: { params: Promise<{ address: string }> },
) {
  const { address: raw } = await params;
  const address = String(raw ?? "").toLowerCase();
  if (!ADDRESS_RE.test(address)) {
    return Response.json({ error: "bad address" }, { status: 400 });
  }
  try {
    const db = openDb(process.env.DASH_DB ?? "data.sqlite");
    try {
      const limited = guardExpensive(
        req,
        "wallet-pnl",
        WALLET_PNL_LIMITS,
        {},
        undefined,
        subjectFor(req, db, WALLET_PNL_LIMITS),
      );
      if (limited) return limited;
    } finally {
      db.close();
    }
    const view = await getWalletPnlView(address);
    return Response.json(view, {
      headers: { "Cache-Control": "public, max-age=60" },
    });
  } catch (error) {
    console.error("[/api/wallet/pnl] failed:", error);
    return Response.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 },
    );
  }
}
