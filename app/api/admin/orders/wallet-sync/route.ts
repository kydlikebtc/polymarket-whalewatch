import { checkWriteAccess, guardExpensive } from "../../../../../lib/apiGuard";
import { openDb } from "../../../../../lib/db";
import { loadWalletSyncCard } from "../../../../../lib/orders/walletSync";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// /manage「阈值重推」页「合单校准」的「多钱包同步」卡片(拆单聚合 S34,P32;ADMIN_TOKEN 后,非公开 API):
// GET 近 7 天几乎同时、同量出手的钱包对(同步 ≥ 3 次、涉及 ≥ 2 个市场的列出来)。零上游:读
// wallet_sync_pairs,只读不写。不说这对钱包是同一个人。

const LIMITS = { perIp: 30, global: 60 };

export async function GET(req: Request) {
  const access = checkWriteAccess(req);
  if (!access.ok) {
    return Response.json({ error: access.error }, { status: access.status });
  }
  const limited = guardExpensive(req, "admin-order-wallet-sync", LIMITS, {});
  if (limited) return limited;
  let db: ReturnType<typeof openDb> | null = null;
  try {
    db = openDb(process.env.DASH_DB ?? "data.sqlite");
    const nowSec = Math.floor(Date.now() / 1000);
    return Response.json({ report: loadWalletSyncCard(db, nowSec) });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[/api/admin/orders/wallet-sync] failed:", message);
    return Response.json({ error: message }, { status: 500 });
  } finally {
    db?.close();
  }
}
