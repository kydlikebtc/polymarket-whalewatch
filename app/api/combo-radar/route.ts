import { lookupWallets } from "../../../lib/bigWinners";
import {
  buildComboView,
  loadRecentComboFills,
  readComboRun,
  STALE_AFTER_SEC,
  type ComboFillView,
} from "../../../lib/comboFills";
import { loadComboRecord } from "../../../lib/comboRecord";
import {
  COMBO_KEEP_DAYS,
  COMBO_MARKET_MIN_COMBOS,
  COMBO_MIN_CHOICES,
  COMBO_MIN_USD,
  COMBO_PRODUCT_MAX_LAG_MIN,
  COMBO_RECORD_GRACE_DAYS,
  COMBO_RECORD_MIN_DAYS,
  COMBO_REFRESH_WINDOW_DAYS,
  COMBO_STALE_MIN,
  COMBO_STATUS_FILTERS,
  COMBO_VIEW_DAYS,
  type ComboStatusFilter,
} from "../../../lib/comboRules";
import {
  ADDRESS_RE,
  CONDITION_ID_RE,
  gateContract,
} from "../../../lib/contractAccess";
import {
  toComboRadarFill,
  toComboRadarMarket,
  toComboRadarRecord,
  toComboRadarRun,
  toComboRadarSummary,
  VIEW_NOTICE,
} from "../../../lib/contractViews";
import { openDb } from "../../../lib/db";
import type { ComboRadarResponse } from "../../../lib/contractResponses";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 对外的组合单雷达(2026-11-03,docs/api-access.md §18)。站内 /api/combos 的
// 对外面:同一份近 7 天成交(loadRecentComboFills,引擎每分钟收一次),**零上游**。
// 鉴权、tier、投影的纪律与 /api/holdings-board 相同(见那个文件头)。
//
// 站内的自由搜索 q 不进契约:对外给两个精确筛 —— wallet(这个钱包的组合单)与
// conditionId(有一条腿押在这个市场上的组合单)。两者只筛列表与 total,不动
// 近 24 小时概况(day)和「最常被组合的市场」(markets),与站内 q 同一口径。
//
// 结算战绩(record,2026-11-04,lib/comboRecord.ts)看收录的全部组合单(留 90 天),
// 任何参数都不动它;与站内 /combos 同一份。

export async function GET(req: Request) {
  const url = new URL(req.url);
  const statusRaw = url.searchParams.get("status") ?? "";
  const status: ComboStatusFilter = (
    COMBO_STATUS_FILTERS as readonly string[]
  ).includes(statusRaw)
    ? (statusRaw as ComboStatusFilter)
    : "all";
  const minRaw = Number(url.searchParams.get("minUsd"));
  const minUsd = (COMBO_MIN_CHOICES as readonly number[]).includes(minRaw)
    ? minRaw
    : COMBO_MIN_CHOICES[0];
  const walletRaw = url.searchParams.get("wallet");
  if (walletRaw != null && !ADDRESS_RE.test(walletRaw)) {
    return Response.json({ error: "invalid wallet" }, { status: 400 });
  }
  const cidRaw = url.searchParams.get("conditionId");
  if (cidRaw != null && !CONDITION_ID_RE.test(cidRaw)) {
    return Response.json({ error: "invalid conditionId" }, { status: 400 });
  }
  const wallet = walletRaw?.toLowerCase() ?? null;
  const conditionId = cidRaw?.toLowerCase() ?? null;
  const match =
    wallet || conditionId
      ? (f: ComboFillView) =>
          (wallet == null || f.wallet === wallet) &&
          (conditionId == null ||
            (f.legs ?? []).some((l) => l.conditionId === conditionId))
      : undefined;

  let db: ReturnType<typeof openDb> | null = null;
  try {
    db = openDb(process.env.DASH_DB ?? "data.sqlite");
    const gate = gateContract(req, db, { what: "the combo radar" });
    if (!gate.ok) return gate.response;

    const nowSec = Math.floor(Date.now() / 1000);
    const view = buildComboView(loadRecentComboFills(db, nowSec), {
      minUsd,
      status,
      q: "",
      nowSec,
      match,
    });
    const locals = lookupWallets(
      db,
      view.fills.map((f) => f.wallet),
      nowSec,
    );
    const lastRun = readComboRun(db);
    return Response.json({
      updatedAt: nowSec,
      run: toComboRadarRun(lastRun),
      stale:
        lastRun != null &&
        (lastRun.lastOkAt == null ||
          nowSec - lastRun.lastOkAt > STALE_AFTER_SEC),
      status,
      minUsd,
      wallet,
      conditionId,
      day: toComboRadarSummary(view.day),
      total: view.total,
      fills: view.fills.map((f) => toComboRadarFill(f, locals)),
      markets: view.markets.map(toComboRadarMarket),
      pendingLegs: view.pendingLegs,
      record: toComboRadarRecord(loadComboRecord(db, nowSec)),
      rules: {
        collectMinUsd: COMBO_MIN_USD,
        viewDays: COMBO_VIEW_DAYS,
        marketMinCombos: COMBO_MARKET_MIN_COMBOS,
        productMaxLagMin: COMBO_PRODUCT_MAX_LAG_MIN,
        staleAfterMin: COMBO_STALE_MIN,
        keepDays: COMBO_KEEP_DAYS,
        recordGraceDays: COMBO_RECORD_GRACE_DAYS,
        recordWindowDays: COMBO_REFRESH_WINDOW_DAYS,
        recordMinDays: COMBO_RECORD_MIN_DAYS,
      },
      notice: VIEW_NOTICE,
    } satisfies ComboRadarResponse);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[/api/combo-radar] failed:", message);
    return Response.json({ error: message }, { status: 500 });
  } finally {
    db?.close();
  }
}
