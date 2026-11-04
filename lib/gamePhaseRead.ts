// 体育相位的取数一半(第二轮 U13):开赛时刻和费率类型从本地 market_meta 读,分类从
// 本地 event_category 读。**绝不打上游** —— 告警页、扫描器、对外 bus[]、Discord 都在
// 读路径上调它,没缓存的市场不标,不为一个标签多打一次 gamma。口径见 lib/gamePhase.ts。
import type { DB } from "./db";
import type { MarketMeta } from "./gamma";
import { parseGammaTs } from "./gamma";
import { categoriesFor, type EventCategory } from "./eventCategory";
import { isSportsMarket, phaseAt, type GamePhaseFact } from "./gamePhase";

export interface GamePhaseQuery {
  conditionId: string | null | undefined;
  eventSlug: string | null | undefined;
  /** 判相位的时刻(unix 秒):成交时刻,或告警入库时刻。 */
  ts: number;
}

function judge(
  startTs: number | null,
  feeType: string | null | undefined,
  cat: EventCategory | null | undefined,
  ts: number,
): GamePhaseFact | null {
  if (startTs == null) return null;
  if (!isSportsMarket(cat?.category, cat?.subcategory, feeType)) return null;
  const phase = phaseAt(startTs, ts);
  return phase ? { phase, startTs } : null;
}

/**
 * 告警循环手里已经有这一笔的 MarketMeta 时直接判(推送那一刻);分类仍只读本地
 * event_category,由调用方一次查好传进来。
 */
export function gamePhaseFromMeta(
  meta: Pick<MarketMeta, "gameStartTime" | "feeType"> | null | undefined,
  cat: EventCategory | null | undefined,
  ts: number,
): GamePhaseFact | null {
  if (!meta) return null;
  return judge(parseGammaTs(meta.gameStartTime), meta.feeType, cat, ts);
}

// SQLite 变量上限之下(lib/cohortBirth.ts、lib/seen.ts 同款)。
const IN_CHUNK = 900;

/** categoriesFor 的分批版:一次 IN 查询最多 900 个 slug。 */
export function categoriesForChunked(
  db: DB,
  slugs: (string | null | undefined)[],
): Record<string, EventCategory> {
  const uniq = [...new Set(slugs.filter((s): s is string => !!s))];
  const out: Record<string, EventCategory> = {};
  for (let i = 0; i < uniq.length; i += IN_CHUNK) {
    Object.assign(out, categoriesFor(db, uniq.slice(i, i + IN_CHUNK)));
  }
  return out;
}

/**
 * 一批行的体育相位,结果与 queries 一一对应。
 *
 * - 市场资料按主键逐个点查,只取两个字段(json_extract),不解析整份 meta_json;
 *   缓存早于 META_V 4(2026-09-23 前存的已结算市场)的行没有开赛时刻,给 null。
 * - 分类:调用方已经查过(扫描器的 getEventCategories、bus[] 的 categoriesFor)就从
 *   `cats` 传进来,否则这里只查有开赛时刻的那些行,900 个一批。
 * - 冷库没有这两张表、或者读失败:整批 null,调用方少一个标签,不报错。
 */
export function readGamePhases(
  db: DB,
  queries: GamePhaseQuery[],
  opts: { cats?: Record<string, EventCategory> } = {},
): (GamePhaseFact | null)[] {
  const out: (GamePhaseFact | null)[] = queries.map(() => null);
  if (queries.length === 0) return out;
  try {
    const sel = db.prepare(
      `SELECT json_extract(meta_json, '$.gameStartTime') AS gst,
              json_extract(meta_json, '$.feeType') AS ft
         FROM market_meta WHERE condition_id = ?`,
    );
    const bits = new Map<string, { startTs: number; feeType: string | null }>();
    for (const q of queries) {
      const cid = q.conditionId;
      if (!cid || bits.has(cid)) continue;
      let row: { gst: unknown; ft: unknown } | undefined;
      try {
        row = sel.get(cid) as typeof row;
      } catch {
        continue; // 坏行(不是 JSON)当没缓存
      }
      const startTs = parseGammaTs(
        typeof row?.gst === "string" ? row.gst : null,
      );
      if (startTs == null) continue;
      bits.set(cid, {
        startTs,
        feeType: typeof row?.ft === "string" ? row.ft : null,
      });
    }
    if (bits.size === 0) return out;

    // 只查有开赛时刻的那些行的分类。
    const cats =
      opts.cats ??
      categoriesForChunked(
        db,
        queries
          .filter((q) => q.conditionId && bits.has(q.conditionId))
          .map((q) => q.eventSlug),
      );
    queries.forEach((q, i) => {
      const b = q.conditionId ? bits.get(q.conditionId) : undefined;
      if (!b) return;
      const cat = q.eventSlug ? cats[q.eventSlug] : undefined;
      out[i] = judge(b.startTs, b.feeType, cat, q.ts);
    });
  } catch {
    // 冷库(只读打开、还没建表)走到这里:当作都没缓存。
    return queries.map(() => null);
  }
  return out;
}
