import { lookupWallets } from "../../../../lib/bigWinners";
import { openDb } from "../../../../lib/db";
import {
  DEFAULT_MOVE_MIN_USD,
  DEFAULT_MOVE_WINDOW,
  MOVE_KIND_FILTERS,
  MOVE_MIN_USD_CHOICES,
  MOVE_WINDOW_CHOICES,
  type MoveKindFilter,
} from "../../../../lib/holdingsRules";
import {
  latestComparedAt,
  MOVES_VIEW_LIMIT,
  queryMoves,
  type MovesResponse,
} from "../../../../lib/positionMoves";
import { readLastRun, STALE_AFTER_SEC } from "../../../../lib/smartPositions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 持仓变动流(/holdings 的「变动」页,2026-11-04)。只读本地库,**零上游**:变动由
// 引擎每小时拍快照时比出来(lib/positionMoves.ts)。筛选全在 SQL 里,本站读数
// (评分、白名单)只补这一页列出来的钱包。

function choice<T extends string | number>(
  raw: string | null,
  options: readonly T[],
  fallback: T,
): T | null {
  if (raw == null) return fallback;
  const hit = options.find((o) => String(o) === raw);
  return hit ?? null;
}

export async function GET(req: Request) {
  const url = new URL(req.url);
  const kind = choice<MoveKindFilter>(
    url.searchParams.get("kind"),
    MOVE_KIND_FILTERS,
    "all",
  );
  const hours = choice<number>(
    url.searchParams.get("hours"),
    MOVE_WINDOW_CHOICES,
    DEFAULT_MOVE_WINDOW,
  );
  const minUsd = choice<number>(
    url.searchParams.get("min"),
    MOVE_MIN_USD_CHOICES,
    DEFAULT_MOVE_MIN_USD,
  );
  const q = (url.searchParams.get("q") ?? "").slice(0, 80);
  if (kind == null || hours == null || minUsd == null) {
    return Response.json({ error: "bad kind, hours or min" }, { status: 400 });
  }
  let db: ReturnType<typeof openDb> | null = null;
  try {
    db = openDb(process.env.DASH_DB ?? "data.sqlite");
    const nowSec = Math.floor(Date.now() / 1000);
    const snapshotAt = latestComparedAt(db);
    // 时间窗从最近一次快照往回算:引擎停了,页面上还是「最近 24 小时的变动」。
    const sinceSec = (snapshotAt ?? nowSec) - hours * 3600;
    const found = queryMoves(db, {
      kind,
      sinceSec,
      minUsd,
      q,
      limit: MOVES_VIEW_LIMIT,
    });
    const locals = lookupWallets(
      db,
      found.moves.map((m) => m.wallet),
      nowSec,
    );
    const lastRun = readLastRun(db);
    let run: MovesResponse["run"] = null;
    if (lastRun) {
      const { firstError: _omit, ...rest } = lastRun;
      run = rest;
    }
    const body: MovesResponse = {
      snapshotAt,
      stale: snapshotAt != null && nowSec - snapshotAt > STALE_AFTER_SEC,
      run,
      kind,
      hours,
      minUsd,
      q,
      total: found.total,
      summary: found.summary,
      firstTs: found.firstTs,
      moves: found.moves.map((m) => {
        const local = locals.get(m.wallet);
        return {
          ...m,
          score: local?.score ?? null,
          isWhitelist: local?.status === "whitelist",
        };
      }),
    };
    return Response.json(body, {
      headers: { "Cache-Control": "public, max-age=60" },
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[/api/holdings/moves] failed:", message);
    return Response.json(
      { moves: [], total: 0, error: message },
      { status: 500 },
    );
  } finally {
    db?.close();
  }
}
