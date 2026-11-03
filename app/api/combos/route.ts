import { lookupWallets } from "../../../lib/bigWinners";
import {
  buildComboView,
  comboHead,
  loadComboFills,
  readComboRun,
  STALE_AFTER_SEC,
  type ComboFillView,
  type ComboResponse,
} from "../../../lib/comboFills";
import {
  COMBO_MIN_CHOICES,
  COMBO_STATUS_FILTERS,
  COMBO_VIEW_DAYS,
  type ComboStatusFilter,
} from "../../../lib/comboRules";
import { openDb } from "../../../lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 组合单雷达(/combos,2026-11-03)。只读本地库,**零上游**:组合单成交和腿由
// 引擎每分钟收一次(lib/comboFills.ts)。近 7 天的成交按库里的变化记一份(单槽,
// 库一变就换);筛选、搜索、本站读数每次现算。

let memo: { key: string; since: number; fills: ComboFillView[] } | null = null;

export async function GET(req: Request) {
  const url = new URL(req.url);
  const status = (url.searchParams.get("status") ?? "all") as ComboStatusFilter;
  const minRaw = url.searchParams.get("min");
  const minUsd = minRaw == null ? COMBO_MIN_CHOICES[0] : Number(minRaw);
  const q = (url.searchParams.get("q") ?? "").trim().slice(0, 80);
  if (
    !COMBO_STATUS_FILTERS.includes(status) ||
    !(COMBO_MIN_CHOICES as readonly number[]).includes(minUsd)
  ) {
    return Response.json({ error: "bad status or min" }, { status: 400 });
  }
  let db: ReturnType<typeof openDb> | null = null;
  try {
    db = openDb(process.env.DASH_DB ?? "data.sqlite");
    const nowSec = Math.floor(Date.now() / 1000);
    const since = nowSec - COMBO_VIEW_DAYS * 86_400;
    const key = comboHead(db);
    // 记下的那份从 since 读起;窗口只往后走,所以旧的那份够用,直到库变了。
    if (memo?.key !== key || memo.since > since) {
      memo = { key, since, fills: loadComboFills(db, since) };
    }
    const view = buildComboView(memo.fills, { minUsd, status, q, nowSec });
    const locals = lookupWallets(
      db,
      view.fills.map((f) => f.wallet),
      nowSec,
    );
    const fills = view.fills.map((f) => {
      const local = locals.get(f.wallet);
      return {
        ...f,
        local: {
          status: local?.status ?? ("none" as const),
          score: local?.score ?? null,
          isMarketMaker: local?.isMarketMaker ?? false,
        },
      };
    });
    const lastRun = readComboRun(db);
    let run: ComboResponse["run"] = null;
    if (lastRun) {
      const { error: _omit, ...rest } = lastRun;
      run = rest;
    }
    const body: ComboResponse = {
      run,
      stale:
        lastRun != null &&
        (lastRun.lastOkAt == null ||
          nowSec - lastRun.lastOkAt > STALE_AFTER_SEC),
      minUsd,
      status,
      q,
      day: view.day,
      total: view.total,
      fills,
      markets: view.markets,
      pendingLegs: view.pendingLegs,
    };
    return Response.json(body, {
      headers: { "Cache-Control": "public, max-age=60" },
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[/api/combos] failed:", message);
    return Response.json(
      { fills: [], markets: [], total: 0, error: message },
      { status: 500 },
    );
  } finally {
    db?.close();
  }
}
