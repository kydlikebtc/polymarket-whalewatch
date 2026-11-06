import { lookupWallets } from "../../../lib/bigWinners";
import {
  ADDRESS_RE,
  CONDITION_ID_RE,
  gateContract,
} from "../../../lib/contractAccess";
import {
  toHoldingsMove,
  toHoldingsMovesRun,
  toHoldingsMovesSummary,
  VIEW_NOTICE,
} from "../../../lib/contractViews";
import { openDb } from "../../../lib/db";
import {
  DEFAULT_MOVE_MIN_USD,
  DEFAULT_MOVE_WINDOW,
  MOVE_FLOOR_USD,
  MOVE_KIND_FILTERS,
  MOVE_MIN_USD_CHOICES,
  MOVE_WINDOW_CHOICES,
  MOVES_KEEP_DAYS,
  SNAPSHOT_EVERY_MIN,
  STALE_AFTER_HOURS,
  type MoveKindFilter,
} from "../../../lib/holdingsRules";
import {
  latestComparedAt,
  MOVES_VIEW_LIMIT,
  queryMoves,
} from "../../../lib/positionMoves";
import { readLastRun, STALE_AFTER_SEC } from "../../../lib/smartPositions";
import type { HoldingsMovesResponse } from "../../../lib/contractResponses";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 对外的持仓变动流(2026-11-04,docs/api-access.md §20)。站内 /api/holdings/moves
// 的对外面:同一张表(引擎每小时拍快照时比出来,lib/positionMoves.ts),**零上游**。
// 鉴权、tier、投影的纪律与 /api/holdings-board 相同(见那个文件头)。
//
// 站内的自由搜索 q 不进契约,与组合单雷达同一个做法:对外给两个精确筛 ——
// wallet 与 conditionId,两者与 kind、minUsd、时间窗一起筛 moves、total 与
// summary(summary 不看 kind)。时间窗从最近一次比过的快照往回算,不从此刻:
// 引擎停了,「最近 24 小时」还是最后那 24 小时的变动(stale 会说出来)。

function choice<T extends string | number>(
  raw: string | null,
  options: readonly T[],
  fallback: T,
): T {
  return options.find((o) => String(o) === raw) ?? fallback;
}

export async function GET(req: Request) {
  const url = new URL(req.url);
  const kind = choice<MoveKindFilter>(
    url.searchParams.get("kind"),
    MOVE_KIND_FILTERS,
    "all",
  );
  const windowHours = choice<number>(
    url.searchParams.get("windowHours"),
    MOVE_WINDOW_CHOICES,
    DEFAULT_MOVE_WINDOW,
  );
  const minUsd = choice<number>(
    url.searchParams.get("minUsd"),
    MOVE_MIN_USD_CHOICES,
    DEFAULT_MOVE_MIN_USD,
  );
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

  let db: ReturnType<typeof openDb> | null = null;
  try {
    db = openDb(process.env.DASH_DB ?? "data.sqlite");
    const gate = gateContract(req, db, { what: "the holdings moves feed" });
    if (!gate.ok) return gate.response;

    const nowSec = Math.floor(Date.now() / 1000);
    const snapshotAt = latestComparedAt(db);
    const since = (snapshotAt ?? nowSec) - windowHours * 3600;
    const found = queryMoves(db, {
      kind,
      sinceSec: since,
      minUsd,
      wallet,
      conditionId,
      limit: MOVES_VIEW_LIMIT,
    });
    const locals = lookupWallets(
      db,
      found.moves.map((m) => m.wallet),
      nowSec,
    );
    return Response.json({
      updatedAt: nowSec,
      snapshotAt,
      stale: snapshotAt != null && nowSec - snapshotAt > STALE_AFTER_SEC,
      run: toHoldingsMovesRun(readLastRun(db)),
      kind,
      windowHours,
      minUsd,
      wallet,
      conditionId,
      since,
      firstTs: found.firstTs,
      total: found.total,
      summary: toHoldingsMovesSummary(found.summary),
      rules: {
        moveFloorUsd: MOVE_FLOOR_USD,
        keepDays: MOVES_KEEP_DAYS,
        snapshotEveryMin: SNAPSHOT_EVERY_MIN,
        staleAfterHours: STALE_AFTER_HOURS,
        maxMoves: MOVES_VIEW_LIMIT,
      },
      moves: found.moves.map((m) => toHoldingsMove(m, locals)),
      notice: VIEW_NOTICE,
    } satisfies HoldingsMovesResponse);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[/api/holdings-moves] failed:", message);
    return Response.json({ error: message }, { status: 500 });
  } finally {
    db?.close();
  }
}
