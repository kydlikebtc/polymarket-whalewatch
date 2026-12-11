import { subjectFor } from "../../../lib/actorGuard";
import { guardExpensive } from "../../../lib/apiGuard";
import { openDb } from "../../../lib/db";
import {
  fetchCurrentHoldings,
  type HoldingsSummary,
} from "../../../lib/holdings";
import { mainBasisField } from "../../../lib/orders/mainBasis";
import {
  RECORD_LAYER_RULES,
  loadWalletRecordLayers,
  type WalletRecordLayers,
} from "../../../lib/orders/recordLayers";
import { createPromiseCache } from "../../../lib/promiseCache";
import { getSmartTags } from "../../../lib/smartWallets";
import {
  compareHoldings,
  parseCompareWallets,
  readBoardNames,
  readEntryLeads,
  type CompareWallet,
  type WalletCompareResponse,
} from "../../../lib/walletCompare";
import {
  WALLET_PROFILE_LIMITS,
  getWalletStats,
} from "../../../lib/walletStats";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 钱包对比(下一轮脑暴 W16):/wallet/compare 的页面接口,站内专用,不进契约。
//
// 上游只有两样:每个钱包现在的持仓(/v2/positions,和钱包页一样缓存 60 秒)和冷钱包的战绩统计
// (getWalletStats,和钱包页同一份 wallet_stats 缓存)。三层战绩、谁先进场、榜上名字都只读本地。
// 和钱包页、自测页共用「wallet-profile」这份预算,一个钱包按一次钱包页算;被限流时不读上游,
// 只给本地读数(持仓为 null,战绩统计只用缓存),页面照常画。

const HOLDINGS_TTL_MS = 60_000;
const holdingsCache = createPromiseCache<HoldingsSummary>(HOLDINGS_TTL_MS, 500);

async function loadHoldings(wallet: string): Promise<HoldingsSummary | null> {
  try {
    return await holdingsCache(wallet, () => fetchCurrentHoldings(wallet));
  } catch (e) {
    console.error(
      `[/api/wallet-compare] holdings ${wallet} failed:`,
      e instanceof Error ? e.message : e,
    );
    return null;
  }
}

export async function GET(req: Request) {
  const wallets = parseCompareWallets(new URL(req.url).searchParams.get("w"));
  if (!wallets) {
    return Response.json(
      { error: "w must list 2 to 3 wallet addresses, comma separated" },
      { status: 400 },
    );
  }
  const db = openDb(process.env.DASH_DB ?? "data.sqlite");
  try {
    const limited = guardExpensive(
      req,
      "wallet-profile",
      {
        ...WALLET_PROFILE_LIMITS,
        cost: WALLET_PROFILE_LIMITS.cost * wallets.length,
      },
      { error: "rate limited" },
      undefined,
      subjectFor(req, db, WALLET_PROFILE_LIMITS),
    );
    const degraded = limited ? ("rate_limited" as const) : null;
    const nowSec = Math.floor(Date.now() / 1000);
    const localOnly = () =>
      Promise.reject(new Error("wallet compare reads local cache only"));
    const [books, stats] = await Promise.all([
      degraded
        ? Promise.resolve(wallets.map(() => null))
        : Promise.all(wallets.map(loadHoldings)),
      getWalletStats(
        db,
        wallets,
        degraded ? { ttlSec: Number.MAX_SAFE_INTEGER, fetcher: localOnly } : {},
      ),
    ]);
    const smart = getSmartTags(db, wallets);
    const names = readBoardNames(db, wallets);
    const records = wallets.map((w): WalletRecordLayers | null => {
      try {
        return loadWalletRecordLayers(db, w, nowSec);
      } catch (e) {
        console.error(
          `[/api/wallet-compare] record ${w} failed:`,
          e instanceof Error ? e.message : e,
        );
        return null;
      }
    });
    const out: CompareWallet[] = wallets.map((w, i) => {
      const tag = smart[w];
      const book = books[i];
      return {
        address: w,
        name: names[w] ?? null,
        smart: tag
          ? {
              score: tag.score,
              isWhitelist: tag.isWhitelist,
              isMarketMaker: tag.isMarketMaker === true,
            }
          : null,
        stats: stats[w] ?? null,
        record: records[i]?.layers ?? null,
        recordAlerts: records[i]?.alerts ?? 0,
        holdings: book
          ? {
              count: book.count,
              totalValue: book.totalValue,
              totalCashPnl: book.totalCashPnl,
              truncated: book.truncated,
            }
          : null,
      };
    });
    const body: WalletCompareResponse = {
      wallets: out,
      overlap: compareHoldings(books),
      leads: readEntryLeads(db, wallets, nowSec),
      recordWindowDays: RECORD_LAYER_RULES.windowDays,
      mainBasis: mainBasisField(db).mainBasis ?? "fill",
      degraded,
      nowSec,
    };
    return Response.json(body, {
      headers: { "Cache-Control": "private, max-age=30" },
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[/api/wallet-compare] failed:", message);
    return Response.json({ error: message }, { status: 500 });
  } finally {
    db.close();
  }
}
