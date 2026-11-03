import { subjectFor } from "../../../../../lib/actorGuard";
import { guardExpensive } from "../../../../../lib/apiGuard";
import { openDb } from "../../../../../lib/db";
import { createPromiseCache } from "../../../../../lib/promiseCache";
import {
  composeWalletPnl,
  fetchPnlHistory,
  fetchProfileStats,
  type WalletPnlView,
} from "../../../../../lib/walletPnl";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 钱包盈亏拆解(2026-11-03)。档案页「盈亏拆解」段**点了才取**,档案本身的上游
// 开销不变。一次查看 = /v2/user-pnl(全历史日线)+ /v2/user-stats,并发发出;
// 概况取不到只空着那一行,曲线取不到整段报错。按钱包缓存 10 分钟:日线历史
// 不会变,只有「此刻」那个点在动。地址是公开可枚举的键,缓存设上限。

const ADDRESS_RE = /^0x[0-9a-f]{40}$/;
// 每次未命中缓存的查看是 2 个上游请求,与持仓透视同档。
const LIMITS = { perIp: 30, global: 120, cost: 2 };
const CACHE_TTL_MS = 10 * 60_000;
const CACHE_MAX = 300;
const viewCache = createPromiseCache<WalletPnlView & { fetchedAt: number }>(
  CACHE_TTL_MS,
  CACHE_MAX,
);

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
        LIMITS,
        {},
        undefined,
        subjectFor(req, db, LIMITS),
      );
      if (limited) return limited;
    } finally {
      db.close();
    }
    const view = await viewCache(address, async () => {
      const [history, profile] = await Promise.all([
        fetchPnlHistory(address),
        fetchProfileStats(address).catch((e) => {
          console.warn("[/api/wallet/pnl] user-stats failed:", e);
          return null;
        }),
      ]);
      const nowSec = Math.floor(Date.now() / 1000);
      return {
        ...composeWalletPnl(
          address,
          history.points,
          profile,
          nowSec,
          history.skipped,
        ),
        fetchedAt: nowSec,
      };
    });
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
