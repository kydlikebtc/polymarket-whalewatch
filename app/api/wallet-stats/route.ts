import { openDb } from "../../../lib/db";
import { getWalletStats, type WalletStats } from "../../../lib/walletStats";
import { guardExpensive } from "../../../lib/apiGuard";
import { subjectFor } from "../../../lib/actorGuard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Stats are much heavier than age lookups: a cold wallet fans out to up to
// ~81 upstream requests (closed + open paginate to DEFAULT_MAX_PAGES=40 each,
// plus one user-pnl call), so the per-request cap is lower and the client
// chunks larger sets. 24h SQLite cache keeps warm wallets ~free.
const MAX = 60;

// Reject anything that isn't a proxy-wallet address before it reaches an
// upstream URL or becomes a cache key (same standard as /api/wallet/[address]).
const ADDRESS_RE = /^0x[0-9a-f]{40}$/;

type SmartInfo = { score: number | null; isWhitelist: boolean };

// Public-deployment abuse cap, charged in WALLETS: this is the heaviest fanout
// route (a cold wallet paginates closed + open positions plus a pnl call), so
// its budget is the tightest. Shares the "wallet-profile" bucket with
// /api/wallet/[address] and /api/selftest/[address], which drive the same
// getWalletStats fanout — one budget across all three, so none of them can be
// used to bypass another's ceiling. The bucket is keyed by identity
// (subjectFor): signed-in callers get their own "user:<id>" bucket, anonymous
// callers share "ip:<ip>".
const LIMITS = { perIp: 120, global: 400 };

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const raw: string[] = Array.isArray(body?.wallets) ? body.wallets : [];
  const wallets = [
    ...new Set(
      raw.map((s) => String(s).toLowerCase()).filter((s) => ADDRESS_RE.test(s)),
    ),
  ].slice(0, MAX);
  // guard 前置需要 db(subjectFor 要查 sessions 表定身份),所以 openDb 与
  // guardExpensive/subjectFor 都挪进了这个 try —— catch 覆盖的范围因此比
  // "只包 getWalletStats" 更宽,与分支前(db 在 guard 之后开)结构不同,但
  // 降级封套逐字节不变:openDb、subjectFor 或查询任何一环抛错,都不该漏成
  // 框架 500(2026-09-17 最终评审 F4:此前 db 提到 try 外、外层只剩
  // finally 没有 catch,subjectFor 抛错会直接击穿)。
  try {
    const db = openDb(process.env.DASH_DB ?? "data.sqlite");
    try {
      const limited = guardExpensive(
        req,
        "wallet-profile",
        { ...LIMITS, cost: wallets.length },
        { stats: {}, smart: {} },
        undefined,
        subjectFor(req, db, LIMITS),
      );
      if (limited) return limited;
      const stats: Record<string, WalletStats | null> = await getWalletStats(
        db,
        wallets,
      );
      // Smart-wallet flags come straight from the local table (zero network cost).
      const smart: Record<string, SmartInfo> = {};
      if (wallets.length > 0) {
        const placeholders = wallets.map(() => "?").join(",");
        const rows = db
          .prepare(
            `SELECT address, score, is_whitelist FROM smart_wallets WHERE address IN (${placeholders})`,
          )
          .all(...wallets) as {
          address: string;
          score: number | null;
          is_whitelist: number;
        }[];
        for (const r of rows) {
          smart[r.address] = { score: r.score, isWhitelist: !!r.is_whitelist };
        }
      }
      return Response.json({ stats, smart });
    } finally {
      db.close();
    }
  } catch (e) {
    console.error("[/api/wallet-stats] lookup failed:", e);
    return Response.json(
      {
        stats: {},
        smart: {},
        error: e instanceof Error ? e.message : String(e),
      },
      { status: 200 },
    );
  }
}
