import { lookupWallets } from "../../../lib/bigWinners";
import { openDb } from "../../../lib/db";
import {
  aggregateHoldings,
  DEFAULT_MIN_WALLETS,
  filterHoldings,
  HOLD_FILTERS,
  loadLatestSnapshot,
  MIN_WALLET_CHOICES,
  readLastRun,
  STALE_AFTER_SEC,
  WALLETS_PER_SIDE,
  type HoldFilter,
  type HoldingMarket,
  type HoldingsResponse,
} from "../../../lib/smartPositions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 聪明钱持仓榜(/holdings,2026-11-03)。只读本地库,**零上游**:快照由引擎每小时
// 拍一次(lib/smartPositions.ts)。汇总结果按「最新快照时刻 + 行数」记一份(单槽,
// 新快照进来自然换掉,不会越攒越多);筛选、搜索、本站读数每次现算。

let memo: {
  key: string;
  snapshotAt: number | null;
  markets: HoldingMarket[];
  walletsInPlay: number;
} | null = null;

export async function GET(req: Request) {
  const url = new URL(req.url);
  const hold = (url.searchParams.get("hold") ?? "all") as HoldFilter;
  const minRaw = url.searchParams.get("min");
  const minWallets = minRaw == null ? DEFAULT_MIN_WALLETS : Number(minRaw);
  const q = (url.searchParams.get("q") ?? "").slice(0, 80);
  if (
    !HOLD_FILTERS.includes(hold) ||
    !(MIN_WALLET_CHOICES as readonly number[]).includes(minWallets)
  ) {
    return Response.json({ error: "bad hold or min" }, { status: 400 });
  }
  let db: ReturnType<typeof openDb> | null = null;
  try {
    db = openDb(process.env.DASH_DB ?? "data.sqlite");
    const head = db
      .prepare(
        "SELECT MAX(fetched_at) AS ts, COUNT(*) AS n FROM smart_positions",
      )
      .get() as { ts: number | null; n: number };
    const key = `${head.ts}:${head.n}`;
    if (memo?.key !== key) {
      const snap = loadLatestSnapshot(db);
      const markets = aggregateHoldings(snap.rows);
      const wallets = new Set<string>();
      for (const m of markets) {
        for (const s of m.sides)
          for (const w of s.wallets) wallets.add(w.wallet);
      }
      memo = {
        key,
        snapshotAt: snap.snapshotAt,
        markets,
        walletsInPlay: wallets.size,
      };
    }
    const nowSec = Math.floor(Date.now() / 1000);
    const lastRun = readLastRun(db);
    // 拍成功了但池子里没人持仓(表是空的):快照时刻取这一轮的结束时刻。
    const snapshotAt =
      memo.snapshotAt ??
      (lastRun && lastRun.ok > 0 ? lastRun.finishedAt : null);
    // 持有时长按快照时刻算:同一张快照,什么时候打开页面,筛出来的都一样。
    const view = filterHoldings(memo.markets, {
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
      total: view.total,
      walletsInPlay: memo.walletsInPlay,
      markets,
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
