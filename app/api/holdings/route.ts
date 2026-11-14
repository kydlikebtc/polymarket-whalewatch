import { lookupWallets } from "../../../lib/bigWinners";
import { openDb } from "../../../lib/db";
import { readHoldingsCatTrendCached } from "../../../lib/holdingsCatTrend";
import { readHoldingsMap } from "../../../lib/holdingsMap";
import { SETTLE_FILTERS, type SettleFilter } from "../../../lib/holdingsRules";
import { isSettling, settlementView } from "../../../lib/holdingsSettlement";
import {
  DEFAULT_MIN_WALLETS,
  filterHoldings,
  HOLD_FILTERS,
  loadHoldingsAggregate,
  MIN_WALLET_CHOICES,
  readLastRun,
  STALE_AFTER_SEC,
  WALLETS_PER_SIDE,
  type HoldFilter,
  type HoldingsResponse,
} from "../../../lib/smartPositions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 聪明钱持仓榜(/holdings,2026-11-03)。只读本地库,**零上游**:快照由引擎每小时
// 拍一次(lib/smartPositions.ts)。汇总结果按「最新快照时刻 + 行数」记一份
// (loadHoldingsAggregate,与对外的 /api/holdings-board 共用);筛选、搜索、本站
// 读数每次现算。前列市场的 UMA 结算进度(2026-11-04)也是引擎查好存在本地的
// (lib/holdingsSettlement.ts),这里只读表。最上面的仓位地图(图表化 V24,lib/holdingsMap.ts)
// 按同一份汇总记一份,不跟筛选走。聪明钱敞口按品类(图表化 V25,lib/holdingsCatTrend.ts)读按天
// 存档,一天换一次,也不跟筛选走。

export async function GET(req: Request) {
  const url = new URL(req.url);
  const hold = (url.searchParams.get("hold") ?? "all") as HoldFilter;
  const minRaw = url.searchParams.get("min");
  const minWallets = minRaw == null ? DEFAULT_MIN_WALLETS : Number(minRaw);
  const q = (url.searchParams.get("q") ?? "").slice(0, 80);
  const settle = (url.searchParams.get("settle") ?? "all") as SettleFilter;
  if (
    !HOLD_FILTERS.includes(hold) ||
    !(MIN_WALLET_CHOICES as readonly number[]).includes(minWallets) ||
    !SETTLE_FILTERS.includes(settle)
  ) {
    return Response.json({ error: "bad hold, min or settle" }, { status: 400 });
  }
  let db: ReturnType<typeof openDb> | null = null;
  try {
    db = openDb(process.env.DASH_DB ?? "data.sqlite");
    const memo = loadHoldingsAggregate(db);
    const nowSec = Math.floor(Date.now() / 1000);
    const lastRun = readLastRun(db);
    // 拍成功了但池子里没人持仓(表是空的):快照时刻取这一轮的结束时刻。
    const snapshotAt =
      memo.snapshotAt ??
      (lastRun && lastRun.ok > 0 ? lastRun.finishedAt : null);
    // 结算进度只给持仓榜前列(默认排序)的市场;「结算中」只看其中在挑战期或争议中的。
    const settlement = settlementView(db, memo.markets, nowSec);
    const settleOf = (cid: string) =>
      settlement.byMarket.get(cid.toLowerCase()) ?? null;
    const pool =
      settle === "active"
        ? memo.markets.filter((m) => isSettling(settleOf(m.conditionId)))
        : memo.markets;
    // 持有时长按快照时刻算:同一张快照,什么时候打开页面,筛出来的都一样。
    const view = filterHoldings(pool, {
      hold,
      minWallets,
      q,
      atSec: snapshotAt ?? nowSec,
    });
    const shown: string[] = [];
    for (const m of view.markets) {
      for (const s of m.sides) {
        for (const w of s.wallets.slice(0, WALLETS_PER_SIDE)) {
          shown.push(w.wallet);
        }
      }
    }
    const locals = lookupWallets(db, shown, nowSec);
    // 复制一份再补本站读数:memo 里的汇总结果不动。
    const markets = view.markets.map((m) => ({
      ...m,
      settlement: settleOf(m.conditionId),
      sides: m.sides.map((s) => ({
        ...s,
        wallets: s.wallets.slice(0, WALLETS_PER_SIDE).map((w) => {
          const local = locals.get(w.wallet);
          return {
            ...w,
            score: local?.score ?? null,
            isWhitelist: local?.status === "whitelist",
          };
        }),
      })),
    }));
    let run: HoldingsResponse["run"] = null;
    if (lastRun) {
      const { firstError: _omit, ...rest } = lastRun;
      run = rest;
    }
    const body: HoldingsResponse = {
      snapshotAt,
      stale: snapshotAt != null && nowSec - snapshotAt > STALE_AFTER_SEC,
      run,
      hold,
      minWallets,
      q,
      settle,
      settlement: settlement.overview,
      total: view.total,
      walletsInPlay: memo.walletsInPlay,
      markets,
      map: readHoldingsMap(db, memo.markets),
      catTrend: readHoldingsCatTrendCached(db),
    };
    return Response.json(body, {
      headers: { "Cache-Control": "public, max-age=60" },
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[/api/holdings] failed:", message);
    return Response.json(
      { markets: [], total: 0, error: message },
      { status: 500 },
    );
  } finally {
    db?.close();
  }
}
