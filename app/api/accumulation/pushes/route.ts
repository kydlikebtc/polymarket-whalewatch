import {
  ACCUM_RULES,
  ACCUM_TIERS,
  readAccumPushes,
  readAccumTimeline,
  type AccumAlert,
  type AccumTimelinePoint,
} from "../../../../lib/accumAlerts";
import { openDb } from "../../../../lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 拆单累计页的「引擎推过的」(第二轮 U12,2026-11-05)。只读本地 accum_alerts,**零上游**:
// 引擎每轮在 consensus 循环的 6 小时窗口里看拆单买入,留存成本过了一档就记一行
// (lib/accumAlerts.ts)。研究读数,不是信号,不进战绩;这里只把记下的行原样给页面。
// timeline(图表化 V27,2026-11-14)是同样 7 天里全部的过档(最多 ACCUM_TIMELINE_CAP 条),
// 给卡片上的气泡时间轴;pushes 还是最新 50 条给表。

const DAYS = 7;
const LIMIT = 50;

export interface AccumPushesResponse {
  updatedAt: number;
  days: number;
  total: number;
  byTier: Record<string, number>;
  pushes: AccumAlert[];
  /** 同样 days 天里全部的过档,从旧到新(气泡时间轴)。 */
  timeline: AccumTimelinePoint[];
  /** timeline 超过上限、只给了最新的那些。 */
  timelineTruncated: boolean;
  rules: {
    tiers: number[];
    minBuyCount: number;
    splitCeilingUsd: number;
    rearmHours: number;
    pushCap: number;
    version: number;
  };
  error?: string;
}

const RULES: AccumPushesResponse["rules"] = {
  tiers: [...ACCUM_TIERS],
  minBuyCount: ACCUM_RULES.minBuyCount,
  splitCeilingUsd: ACCUM_RULES.splitCeilingUsd,
  rearmHours: ACCUM_RULES.rearmHours,
  pushCap: ACCUM_RULES.pushCap,
  version: ACCUM_RULES.version,
};

export async function GET() {
  const nowSec = Math.floor(Date.now() / 1000);
  let db: ReturnType<typeof openDb> | null = null;
  try {
    db = openDb(process.env.DASH_DB ?? "data.sqlite");
    const view = readAccumPushes(db, nowSec, { days: DAYS, limit: LIMIT });
    const tl = readAccumTimeline(db, nowSec, { days: DAYS });
    const body: AccumPushesResponse = {
      updatedAt: nowSec,
      ...view,
      timeline: tl.points,
      timelineTruncated: tl.truncated,
      rules: RULES,
    };
    return Response.json(body, {
      headers: { "Cache-Control": "public, max-age=60" },
    });
  } catch (e) {
    console.error(
      "[/api/accumulation/pushes] failed:",
      e instanceof Error ? e.message : String(e),
    );
    const body: AccumPushesResponse = {
      updatedAt: nowSec,
      days: DAYS,
      total: 0,
      byTier: {},
      pushes: [],
      timeline: [],
      timelineTruncated: false,
      rules: RULES,
      error: "accumulation pushes unavailable",
    };
    return Response.json(body, { status: 500 });
  } finally {
    db?.close();
  }
}
