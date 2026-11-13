import { subjectFor } from "../../../../../lib/actorGuard";
import { guardExpensive } from "../../../../../lib/apiGuard";
import { openDb } from "../../../../../lib/db";
import { buildEventTrend } from "../../../../../lib/eventTrend";
import {
  fetchGammaEvent,
  normalizeEventSlug,
} from "../../../../../lib/eventView";
import {
  packJson,
  packedResponse,
  type PackedJson,
} from "../../../../../lib/packedJson";
import { createPromiseCache } from "../../../../../lib/promiseCache";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 事件页顶部的结果概率走势(图表化 V9)。站内专用。事件的子市场从 gamma 事件行来(和
// /api/event/[slug] 同一份,进程内 60 秒);走势先读本地行情快照,本地没有的子市场最多按需读 8 次
// 上游 /v2/prices-history(lib/eventTrend.ts,每个 token 留 10 分钟)。整份按事件缓存 5 分钟,
// 最多 128 份;浏览器缓存 5 分钟,数没变答 304。
//
// 冷读最多 1 次 gamma + 8 次上游,所以和价格曲线(market-replay)一样按访客 / 全站限流,cost 2。

/** 小时线一小时才多一个点:5 分钟一份足够。 */
const CACHE_TTL_MS = 300_000;
const EVENT_TREND_LIMITS = { perIp: 60, global: 240, cost: 2 };

const packs = createPromiseCache<PackedJson | null>(CACHE_TTL_MS, 128);

export async function GET(
  req: Request,
  { params }: { params: Promise<{ slug: string }> },
) {
  const { slug: raw } = await params;
  const slug = normalizeEventSlug(raw);
  if (!slug) {
    return Response.json({ error: "invalid event slug" }, { status: 400 });
  }
  try {
    const db = openDb(process.env.DASH_DB ?? "data.sqlite");
    try {
      const limited = guardExpensive(
        req,
        "event-trend",
        EVENT_TREND_LIMITS,
        {},
        undefined,
        subjectFor(req, db, EVENT_TREND_LIMITS),
      );
      if (limited) return limited;
      const packed = await packs(slug, async () => {
        const event = await fetchGammaEvent(slug);
        return event ? packJson(await buildEventTrend(db, event)) : null;
      });
      if (!packed) {
        return Response.json({ error: "event not found" }, { status: 404 });
      }
      return packedResponse(req, packed, {
        "Cache-Control": "public, max-age=300",
      });
    } finally {
      db.close();
    }
  } catch (error) {
    // 多半是 gamma 没答上来:502,页面不画这一块、其余照常。
    const message = error instanceof Error ? error.message : String(error);
    console.error("[/api/event/trend] failed:", message);
    return Response.json({ error: message }, { status: 502 });
  }
}
