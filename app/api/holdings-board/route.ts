import { lookupWallets } from "../../../lib/bigWinners";
import { CONDITION_ID_RE, gateContract } from "../../../lib/contractAccess";
import {
  toHoldingsBoardMarket,
  toHoldingsBoardRun,
  toHoldingsBoardSettlementOverview,
  VIEW_NOTICE,
} from "../../../lib/contractViews";
import { openDb } from "../../../lib/db";
import {
  FRESH_DAYS,
  LONG_DAYS,
  SETTLE_FILTERS,
  SETTLE_QUIET_RECHECK_MIN,
  SETTLE_STALE_AFTER_MIN,
  SETTLE_TICK_MIN,
  SNAPSHOT_EVERY_MIN,
  STALE_AFTER_HOURS,
  type SettleFilter,
} from "../../../lib/holdingsRules";
import { isSettling, settlementView } from "../../../lib/holdingsSettlement";
import {
  DEFAULT_MIN_WALLETS,
  filterHoldings,
  HEDGE_RATIO,
  HOLD_FILTERS,
  loadHoldingsAggregate,
  MIN_WALLET_CHOICES,
  RANK_CAP_USD,
  readLastRun,
  STALE_AFTER_SEC,
  WALLET_FLOOR_USD,
  WALLETS_PER_SIDE,
  type HoldFilter,
} from "../../../lib/smartPositions";
import type { HoldingsBoardResponse } from "../../../lib/contractResponses";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 对外的聪明钱持仓榜(2026-11-03,docs/api-access.md §18)。站内 /api/holdings
// 的对外面:同一张每小时快照、同一份汇总(loadHoldingsAggregate),**零上游**。
//
// 与站内那条的差别都在「给出去什么」:钱包的原始评分换成分档(scoreBand)、
// 字段逐个点名(lib/contractViews)、带 key、realtime 专属(汇总只看最新那张快照,
// 回不到 30 分钟前,延迟档做不到就不给 —— lib/contractAccess 文件头)。
// 不需要范围:零上游的读物与 §4「视图不受范围约束」同一条纪律。
//
// 2026-11-04 起只增不改地多了两样:每个市场一个 settlement(持仓榜前列市场的 UMA
// 结算进度,引擎每 10 分钟查好存在本地,lib/holdingsSettlement),响应顶上一个
// settlement 总览;参数 settlement=active 只看挑战期或争议中的。
//
// 参数非法一律静默回落默认值并在响应里回显(与 /api/signals 的 windowHours
// 同一条约定);只有 conditionId 格式不对回 400 —— 筛错了市场却静默给全榜,
// 比报错更难查。

export async function GET(req: Request) {
  const url = new URL(req.url);
  const holdRaw = url.searchParams.get("hold") ?? "";
  const hold: HoldFilter = (HOLD_FILTERS as readonly string[]).includes(holdRaw)
    ? (holdRaw as HoldFilter)
    : "all";
  const minRaw = Number(url.searchParams.get("minWallets"));
  const minWallets = (MIN_WALLET_CHOICES as readonly number[]).includes(minRaw)
    ? minRaw
    : DEFAULT_MIN_WALLETS;
  const settleRaw = url.searchParams.get("settlement") ?? "";
  const settle: SettleFilter = (SETTLE_FILTERS as readonly string[]).includes(
    settleRaw,
  )
    ? (settleRaw as SettleFilter)
    : "all";
  const cidRaw = url.searchParams.get("conditionId");
  if (cidRaw != null && !CONDITION_ID_RE.test(cidRaw)) {
    return Response.json({ error: "invalid conditionId" }, { status: 400 });
  }
  const conditionId = cidRaw?.toLowerCase() ?? null;

  let db: ReturnType<typeof openDb> | null = null;
  try {
    db = openDb(process.env.DASH_DB ?? "data.sqlite");
    const gate = gateContract(req, db, { what: "the holdings board" });
    if (!gate.ok) return gate.response;

    const nowSec = Math.floor(Date.now() / 1000);
    const memo = loadHoldingsAggregate(db);
    const lastRun = readLastRun(db);
    // 与站内同一条:拍成功了但池子里没人持仓,快照时刻取这一轮的结束时刻。
    const snapshotAt =
      memo.snapshotAt ??
      (lastRun && lastRun.ok > 0 ? lastRun.finishedAt : null);
    // 前列市场的 UMA 结算进度(引擎查好存在本地的,零上游);active 只留挑战期或争议中的。
    const settlement = settlementView(db, memo.markets, nowSec);
    const settleOf = (cid: string) =>
      settlement.byMarket.get(cid.toLowerCase()) ?? null;
    const view = filterHoldings(
      memo.markets.filter(
        (m) =>
          (!conditionId || m.conditionId === conditionId) &&
          (settle === "all" || isSettling(settleOf(m.conditionId))),
      ),
      { hold, minWallets, q: "", atSec: snapshotAt ?? nowSec },
    );
    const shown: string[] = [];
    for (const m of view.markets) {
      for (const s of m.sides) {
        for (const w of s.wallets.slice(0, WALLETS_PER_SIDE)) {
          shown.push(w.wallet);
        }
      }
    }
    const locals = lookupWallets(db, shown, nowSec);
    return Response.json({
      updatedAt: nowSec,
      snapshotAt,
      stale: snapshotAt != null && nowSec - snapshotAt > STALE_AFTER_SEC,
      run: toHoldingsBoardRun(lastRun),
      hold,
      minWallets,
      conditionId,
      total: view.total,
      walletsInPlay: memo.walletsInPlay,
      rules: {
        walletFloorUsd: WALLET_FLOOR_USD,
        hedgeRatio: HEDGE_RATIO,
        rankCapUsd: RANK_CAP_USD,
        freshDays: FRESH_DAYS,
        longDays: LONG_DAYS,
        walletsPerSide: WALLETS_PER_SIDE,
        snapshotEveryMin: SNAPSHOT_EVERY_MIN,
        staleAfterHours: STALE_AFTER_HOURS,
      },
      settlement: toHoldingsBoardSettlementOverview(
        settlement.overview,
        settle,
        {
          everyMin: SETTLE_TICK_MIN,
          quietEveryMin: SETTLE_QUIET_RECHECK_MIN,
          staleAfterMin: SETTLE_STALE_AFTER_MIN,
        },
      ),
      markets: view.markets.map((m) =>
        toHoldingsBoardMarket(
          m,
          locals,
          WALLETS_PER_SIDE,
          settleOf(m.conditionId),
        ),
      ),
      notice: VIEW_NOTICE,
    } satisfies HoldingsBoardResponse);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[/api/holdings-board] failed:", message);
    return Response.json({ error: message }, { status: 500 });
  } finally {
    db?.close();
  }
}
