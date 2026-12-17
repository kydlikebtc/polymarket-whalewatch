import { gateData, limitData } from "../../../../../lib/contractAccess";
import type { DataIndexResponse } from "../../../../../lib/contractResponses";
import { VIEW_NOTICE } from "../../../../../lib/contractViews";
import {
  DATA_INDEX_INTERVALS,
  parseCategory,
  parseHistoryParams,
} from "../../../../../lib/dataApiRules";
import {
  dataCache,
  dataError,
  dataFailure,
  dataResponse,
} from "../../../../../lib/dataRoute";
import { openDb } from "../../../../../lib/db";
import {
  publicIndexBySlug,
  readIndexHistory,
  resolveScope,
} from "../../../../../lib/indexBoard";
import { SITE_SCOPE } from "../../../../../lib/indexLabels";
import { packJson } from "../../../../../lib/packedJson";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 数据接口 · 指数(Y27,T17,docs/api-access.md §23)。一个指数每天定稿的值,只有日线,分档和其他数据
// 端点一样(免费 7 天、付费 90 天、dev 全部)。零上游,只读 index_daily。没公开的指数(新钱包押冷门数,
// 开关 index_fresh_public 关着时)和不认识的短名一样回 404。
// 缓存 4 MB:dev 要全部也只是一年几百个点。
const cache = dataCache(4);

export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const { searchParams } = new URL(req.url);
  let db: ReturnType<typeof openDb> | null = null;
  try {
    db = openDb(process.env.DASH_DB ?? "data.sqlite");
    const gate = gateData(req, db);
    if (!gate.ok) return gate.response;
    const plan = gate.caller.plan;
    const def = publicIndexBySlug(db, id);
    if (!def) return dataError(404, `unknown index: ${id}`);
    const hp = parseHistoryParams(
      {
        interval: searchParams.get("interval"),
        days: searchParams.get("days"),
      },
      plan,
      DATA_INDEX_INTERVALS,
    );
    if (!hp.ok) return dataError(hp.status, hp.error);
    const cat = parseCategory(searchParams.get("category"));
    if (!cat.ok) return dataError(cat.status, cat.error);
    if (cat.value != null && !def.byCategory) {
      return dataError(400, `index ${def.slug} has no category values`);
    }
    const limited = limitData(req, gate.caller);
    if (limited) return limited;
    const { interval, days, maxDays } = hp.value;
    // 品类不分大小写对上已有的范围;对不上的照样回 200,每天都是 null(这个品类还没有过值)。
    const scope =
      cat.value == null
        ? SITE_SCOPE
        : (resolveScope(db, def, cat.value) ?? `cat:${cat.value}`);
    const packed = cache(`${def.id}:${scope}:${plan}:${days}`, () => {
      const nowSec = Math.floor(Date.now() / 1000);
      const body = {
        updatedAt: nowSec,
        plan,
        interval,
        days,
        maxDays,
        category: cat.value,
        ...readIndexHistory(db!, def, { scope, days, nowSec }),
        notice: VIEW_NOTICE,
      } satisfies DataIndexResponse;
      const { updatedAt: _updatedAt, ...content } = body;
      return packJson(body, content);
    });
    return dataResponse(req, packed);
  } catch (e) {
    return dataFailure("/api/data/index", e);
  } finally {
    db?.close();
  }
}
