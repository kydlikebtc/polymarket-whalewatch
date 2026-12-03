import type { DB } from "./db";
import { parseFeeSchedule, type FeeSchedule } from "./fees";
import type { GamePhaseFact } from "./gamePhase";
import { fetchGammaPage, KEYSET_MAX_LIMIT } from "./gammaClient";

// The markets endpoint accepts repeated condition_ids params; keep chunks small
// so URLs stay short and one bad chunk fails independently. Requests go through
// lib/gammaClient.ts: /markets/keyset and /events/keyset first, the deprecated
// /markets and /events only when keyset fails (gamma's sunset date for those,
// 2026-05-01, has already passed).
const CHUNK = 20;

// Normalized market metadata for enrichment. Field-shape notes (verified live):
// `liquidity` is a STRING but `liquidityNum` is a number; `outcomes` and
// `outcomePrices` are stringified JSON arrays; `category` can be null.
export interface MarketMeta {
  conditionId: string;
  volume24hr: number | null;
  liquidity: number | null;
  endDate: string | null; // ISO
  closed: boolean;
  category: string | null;
  outcomes: string[];
  outcomePrices: number[];
  /**
   * 每个 outcome 对应的 CLOB token id,与 `outcomes` 同序对齐(同一响应里的
   * stringified JSON 数组,零新增上游调用 —— 与 fees 四件套同一论证)。反向
   * 对照档(lib/reverse.ts)靠它定位「对面 outcome」的 token 来取价/取盘口/
   * 回填 markout。坏形状/缺失 → [](消费方按元素数 fail-closed,见
   * reverseCandidate)。
   */
  clobTokenIds: string[];
  // Protocol fees. Rides along on the SAME response the enrichment already
  // fetches, so reading them costs zero extra upstream calls. See lib/fees.
  feesEnabled: boolean;
  feeType: string | null; // sports_fees_v2 / politics_fees / … (7 seen live)
  feeSchedule: FeeSchedule | null;
  /**
   * UMA resolution dispute state, or null when unknown. A disputed market's
   * `outcomePrices` can still be overturned, so settlement must not treat it
   * as final. Also free on the same response.
   */
  umaDisputed: boolean | null;
  /**
   * 开赛时刻原样字符串(2026-09-23 实测 gamma /markets 同一响应自带,零新增
   * 上游):gameStartTime 是 "YYYY-MM-DD HH:MM:SS+00"(空格分隔、非 ISO),
   * eventStartTime 是 ISO。字段缺失 → null。它们**不是体育专属**:2026-09-24
   * 抽样头部 500 个活跃市场,有 38 个非体育市场也带 gameStartTime —— 所以赛前/
   * 滚球巨鲸会把这类「窗口进行中」的非体育市场一并切进去,读这两档要配
   * walk-forward 的体育切分(设计 §2.3 实施修正)。解析一律走
   * parseGammaTs / marketStartTs。第五批赛前/滚球巨鲸 phase 护栏的唯一依据
   * —— 与 lib/xPregame.ts 按 endDate 定义的「赛前」(距计划结束 1–6h)不是一回事。
   */
  gameStartTime: string | null;
  eventStartTime: string | null;
}

/**
 * 这个市场是否已经**终局结算**?
 *
 * 判据与 lib/alertOutcomes 的战绩写入完全一致(那里是内联的同一个表达式):
 * `closed` 且不在 UMA 争议中。两条纪律都必须照抄:
 *   - 争议中的 closed 市场**不算**结算 —— outcomePrices 仍可能被推翻,而且
 *     争议期间赎回是卡住的,仓位可能真的还在。
 *   - `umaDisputed` 为 null(未知)按未争议处理(严格 `=== true` 才算争议),
 *     否则一次 gamma 抖动就能让所有市场永远"未结算"。
 * meta 缺失 → false:不知道就不敢宣布任何东西归零。
 *
 * 用途:任何声称「现在还持有/还在场上」的口径都必须过这道闸门。成交流水
 * (BUY/SELL)推不出结算 —— 赎回走的是 REDEEM,永远不会出现在 /trades 里。
 */
export function isSettled(meta: MarketMeta | null | undefined): boolean {
  return meta?.closed === true && meta.umaDisputed !== true;
}

/**
 * Is this market's UMA resolution currently contested?
 *
 * gamma exposes TWO fields and only the SINGULAR one is authoritative:
 *   `umaResolutionStatus`   — "proposed" | "disputed" | "resolved"
 *   `umaResolutionStatuses` — a STRINGIFIED JSON array (not an array) of the
 *                             per-round history
 *
 * An earlier version of this function read the LAST element of the array,
 * reasoning that a dispute is always followed by a fresh proposal. **That is
 * wrong and it was verified wrong on live data.** When a second dispute
 * escalates to UMA's DVM vote, the arbitration result is NOT appended as
 * another "proposed" — the array stops at "disputed" forever while the
 * singular field flips to "resolved". Two live examples, both `closed:true`
 * with final `outcomePrices:["1","0"]`:
 *   0x99180dac… (over-3m-committed-to-the-infinex-public-sale)
 *   0x6f4f3632… (will-iran-close-its-airspace-by-december-31)
 * both carry `["proposed","disputed","proposed","disputed"]` + `"resolved"`.
 * Reading the array alone marks these permanently disputed, which blocks
 * settlement forever with no self-healing path.
 *
 * Sampled distribution (2026-08-04):
 *   300 closed markets → singular is "resolved" in 300/300
 *   100 open markets   → absent 88 · "proposed" 10 · "disputed" 2
 * So a genuine live dispute is `closed:false` + singular "disputed"; the
 * settlement gates all require `closed` first and therefore rarely fire. The
 * gate is kept anyway as cheap insurance against a closed-and-contested shape.
 *
 * Anything unrecognized returns null (unknown) and callers fail open.
 */
export function parseUmaDisputed(
  status: unknown,
  statuses?: unknown,
): boolean | null {
  // The singular field wins whenever present — it reflects arbitration.
  if (typeof status === "string") {
    if (status === "disputed") return true;
    if (status === "resolved" || status === "proposed") return false;
    return null; // unobserved value — don't guess
  }
  // Fallback for rows that predate / omit the singular field. Never overrides
  // it: the array cannot distinguish "in dispute" from "disputed then
  // arbitrated", which is exactly the bug above.
  if (statuses == null) return null;
  let arr: unknown;
  if (Array.isArray(statuses)) arr = statuses;
  else if (typeof statuses === "string") {
    try {
      arr = JSON.parse(statuses);
    } catch {
      return null;
    }
  } else return null;
  if (!Array.isArray(arr)) return null;
  // Mixed junk means the shape changed upstream — say unknown, don't guess.
  if (!arr.every((x) => typeof x === "string")) return null;
  if (arr.length === 0) return false; // nothing proposed yet
  const last = arr[arr.length - 1] as string;
  if (last === "disputed") return true;
  if (last === "proposed" || last === "resolved") return false;
  return null; // unobserved status value
}

const num = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v)
    ? v
    : typeof v === "string" && Number.isFinite(Number(v))
      ? Number(v)
      : null;

const jsonArr = (v: unknown): unknown[] => {
  if (Array.isArray(v)) return v;
  if (typeof v === "string") {
    try {
      const parsed = JSON.parse(v);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
};

/**
 * 上面两个宽松解析的对外名:gamma 的数字有时是字符串(liquidity),数组常是
 * 字符串化的 JSON(outcomes、outcomePrices)。事件页解析事件行与这里的市场行
 * 同一套宽松度。
 */
export { num as gammaNumber, jsonArr as gammaJsonArray };

/**
 * gamma 时间字段有两种格式:closedTime / gameStartTime 是
 * "YYYY-MM-DD HH:MM:SS+00"(空格分隔、"+00" 结尾,Date.parse 直接吃会失败),
 * eventStartTime / endDate 是 ISO。统一解析成秒;坏值 → null。
 * 从 lib/earlyWinner.ts 的 parseClosedTime 原样上提(那里改为委托本函数),
 * 两处格式问题只修一处。
 */
export function parseGammaTs(s: string | null | undefined): number | null {
  if (!s) return null;
  let iso = s.trim().replace(" ", "T");
  // "+00" / "+0000" → "+00:00" so Date.parse treats it as a proper offset.
  const m = iso.match(/([+-]\d{2})(\d{2})?$/);
  if (m && !iso.endsWith("Z") && !/[+-]\d{2}:\d{2}$/.test(iso)) {
    iso = iso.slice(0, -m[0].length) + m[1] + ":" + (m[2] ?? "00");
  }
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
}

/** 开赛时刻(秒):gameStartTime 优先(市场级),缺失退 eventStartTime;都缺 → null。 */
export function marketStartTs(
  meta: Pick<MarketMeta, "gameStartTime" | "eventStartTime"> | null | undefined,
): number | null {
  if (!meta) return null;
  return parseGammaTs(meta.gameStartTime) ?? parseGammaTs(meta.eventStartTime);
}

// Lenient row normalization — gamma rows vary across market types, so missing
// fields degrade to null instead of dropping the whole market.
function normalize(row: Record<string, unknown>): MarketMeta | null {
  const conditionId =
    typeof row.conditionId === "string" ? row.conditionId : null;
  if (!conditionId) return null;
  return {
    conditionId,
    volume24hr: num(row.volume24hr),
    liquidity: num(row.liquidityNum) ?? num(row.liquidity),
    endDate: typeof row.endDate === "string" ? row.endDate : null,
    closed: row.closed === true,
    category: typeof row.category === "string" ? row.category : null,
    outcomes: jsonArr(row.outcomes).map(String),
    outcomePrices: jsonArr(row.outcomePrices)
      .map((p) => num(p))
      .map((p) => p ?? NaN),
    clobTokenIds: jsonArr(row.clobTokenIds).map(String),
    feesEnabled: row.feesEnabled === true,
    feeType: typeof row.feeType === "string" ? row.feeType : null,
    feeSchedule: parseFeeSchedule(row.feeSchedule),
    umaDisputed: parseUmaDisputed(
      row.umaResolutionStatus,
      row.umaResolutionStatuses,
    ),
    gameStartTime:
      typeof row.gameStartTime === "string" ? row.gameStartTime : null,
    eventStartTime:
      typeof row.eventStartTime === "string" ? row.eventStartTime : null,
  };
}

// One chunked sweep over /markets (open markets, or closed ones with
// `closed`), merging normalized rows into `out`. A failing chunk (transient
// 5xx / timeout on both routes) is skipped, not thrown: the markets it covered
// simply stay absent so callers retry them later, while every other chunk's
// results are kept.
async function sweepMarkets(
  ids: string[],
  closed: boolean,
  out: Record<string, MarketMeta>,
): Promise<void> {
  await sweepMarketRows(ids, closed, (row) => {
    const meta = normalize(row);
    if (meta) out[meta.conditionId] = meta;
  });
}

// The same sweep, handing each raw row to `onRow`. A row `onRow` cannot read
// fails its chunk exactly as before (the chunk is skipped with a warning).
async function sweepMarketRows(
  ids: string[],
  closed: boolean,
  onRow: (row: Record<string, unknown>) => void,
): Promise<void> {
  for (let i = 0; i < ids.length; i += CHUNK) {
    const chunk = ids.slice(i, i + CHUNK);
    try {
      // Shared transient-5xx retry on each route: a chunk is only skipped once
      // keyset AND the legacy fallback have both failed. keyset defaults to
      // limit 20, so the limit is spelled out even though a chunk is 20 ids.
      const { rows } = await fetchGammaPage(
        "markets",
        {
          condition_ids: chunk,
          closed: closed ? true : null,
          limit: KEYSET_MAX_LIMIT,
        },
        { label: "gamma" },
      );
      for (const row of rows) onRow(row);
    } catch (e) {
      console.warn(
        `[gamma] chunk fetch failed, skipping ${chunk.length} ids: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }
}

export async function fetchMarketMeta(
  conditionIds: string[],
): Promise<Record<string, MarketMeta>> {
  const distinct = [...new Set(conditionIds.filter(Boolean))];
  const out: Record<string, MarketMeta> = {};
  // Verified live: /markets EXCLUDES closed markets unless closed=true is
  // passed explicitly — a settled market returns 0 rows on the plain query
  // (/markets/keyset behaves the same, checked 2026-11-04).
  // So: first sweep gets open markets, and whatever is still missing gets a
  // second closed=true sweep. Without this, settlement backfill (which needs
  // closed markets by definition) would never resolve anything.
  await sweepMarkets(distinct, false, out);
  const missing = distinct.filter((c) => !out[c]);
  if (missing.length > 0) {
    await sweepMarkets(missing, true, out);
  }
  return out;
}

/**
 * conditionId(小写)→ gamma 的 `negRisk`(2026-11-03 实测:市场行上的布尔,
 * 二元盘是 false,一个事件下几个互斥结果的盘是 true)。只给未平仓量快照用
 * (lib/oiSnapshot.ts):负风险盘转换掉的 No 不再计入未平仓量,读数会跟着价格动。
 *
 * 与 fetchMarketMeta 同样两轮(先开着的,缺的再 closed=true)。字段不是布尔、
 * 或市场没回来的不在结果里 —— 不知道不等于 false。不进 MarketMeta:那份类型
 * 有永久缓存,加字段要升 META_V,让所有缓存行重取一次,这里用不着。
 */
export async function fetchNegRiskFlags(
  conditionIds: string[],
): Promise<Record<string, boolean>> {
  const distinct = [
    ...new Set(conditionIds.filter(Boolean).map((c) => c.toLowerCase())),
  ];
  const out: Record<string, boolean> = {};
  const take = (row: Record<string, unknown>) => {
    const cid =
      typeof row.conditionId === "string" ? row.conditionId.toLowerCase() : "";
    if (cid !== "" && typeof row.negRisk === "boolean") out[cid] = row.negRisk;
  };
  await sweepMarketRows(distinct, false, take);
  const missing = distinct.filter((c) => !(c in out));
  if (missing.length > 0) {
    await sweepMarketRows(missing, true, take);
  }
  return out;
}

const DEFAULT_TTL_SEC = 3600;

// Cached-shape version. CLOSED markets never expire (that immutability is what
// lets settlement backfill treat gamma as a permanent resolution source), so a
// newly added field would stay NULL on those rows forever. Bumping this makes
// every stale-shaped row a cache miss exactly once.
//   1 → 2: feesEnabled / feeType / feeSchedule / umaDisputed
//   2 → 3: clobTokenIds(反向对照档翻边定位对面 token 用)
//   3 → 4: gameStartTime / eventStartTime(第五批赛前/滚球巨鲸 phase 护栏用)
const META_V = 4;
/** market_meta 缓存行的形状版本：只读缓存、不打上游的读者（合单的 Discord 消息）用它认出旧形状的行。 */
export const MARKET_META_VERSION = META_V;

// A closed-but-DISPUTED market is not final — UMA can overturn it — so it must
// keep refreshing instead of inheriting the permanent-cache rule.
const DISPUTED_TTL_SEC = 1800;

/**
 * SQLite-cached market metadata keyed by conditionId (market_meta table).
 * Open markets refresh hourly (volume/liquidity drift); CLOSED markets are
 * final — their cache never expires, which is what lets the settlement
 * backfill treat gamma as a permanent resolution source.
 * Fetch errors degrade to "missing" (absent key) so callers always get a map.
 */
export async function getMarketMeta(
  db: DB,
  conditionIds: string[],
  opts: {
    ttlSec?: number;
    fetcher?: typeof fetchMarketMeta;
    nowSec?: number;
  } = {},
): Promise<Record<string, MarketMeta>> {
  const {
    ttlSec = DEFAULT_TTL_SEC,
    fetcher = fetchMarketMeta,
    nowSec = Math.floor(Date.now() / 1000),
  } = opts;
  const distinct = [...new Set(conditionIds.filter(Boolean))];
  const sel = db.prepare(
    "SELECT meta_json, fetched_at FROM market_meta WHERE condition_id = ?",
  );
  const ins = db.prepare(
    "INSERT OR REPLACE INTO market_meta (condition_id, meta_json, fetched_at) VALUES (?, ?, ?)",
  );
  const out: Record<string, MarketMeta> = {};
  const misses: string[] = [];
  for (const cid of distinct) {
    const row = sel.get(cid) as
      { meta_json: string; fetched_at: number } | undefined;
    if (!row) {
      misses.push(cid);
      continue;
    }
    try {
      const meta = JSON.parse(row.meta_json) as MarketMeta & { v?: number };
      if (meta.v !== META_V) {
        misses.push(cid); // stale shape — refetch once, then it sticks
        continue;
      }
      const age = nowSec - row.fetched_at;
      // Closed = resolved = immutable, EXCEPT while a dispute is live: UMA can
      // still overturn it, so the permanent-cache shortcut must not apply.
      // Math.min, NOT a flat DISPUTED_TTL_SEC: a caller asking for a SHORTER
      // ttl must never be lengthened by this branch. /api/consensus passes
      // ttlSec=60 because it reads meta for CURRENT prices, and serving those
      // 30 minutes stale would misinform the 仍可跟 / 已跑 call.
      const fresh = meta.umaDisputed
        ? age < Math.min(ttlSec, DISPUTED_TTL_SEC)
        : meta.closed || age < ttlSec;
      if (fresh) {
        out[cid] = meta;
      } else {
        misses.push(cid);
      }
    } catch {
      misses.push(cid);
    }
  }
  if (misses.length > 0) {
    try {
      const fetched = await fetcher(misses);
      for (const [cid, meta] of Object.entries(fetched)) {
        ins.run(cid, JSON.stringify({ ...meta, v: META_V }), nowSec);
        out[cid] = meta;
      }
    } catch (e) {
      console.warn("[gamma] meta fetch failed (degrading to cached-only):", e);
    }
  }
  return out;
}

/* ------------------------------------------------------- Event categories */

// The `category` field on /markets rows is null for most modern markets — the
// real taxonomy lives in EVENT TAGS (verified live: /events?slug= returns
// tags like ["Soccer","Sports","FIFA World Cup"]). The first major label
// found in the tags becomes the market's category; niche tags fall through
// to the first label.
const PRIMARY_CATEGORIES = [
  "Politics",
  "Elections",
  "Sports",
  "Esports",
  "Crypto",
  "Economy",
  "Finance",
  "Business",
  "Tech",
  "Science",
  "Pop Culture",
  "Culture",
  "World",
  "Weather",
];

// 二级分类白名单(2026-08-13,设计见 docs/plans/2026-08-13-event-
// subcategory-design.md §1)。为什么是白名单而不是「取第一个非主类标签」:
// 真机实测 tags 顺序不可靠(MLB 是 ['Sports','Games','MLB','baseball'] 主类
// 反而在前)且噪音标签是开放集合('Games'/'Weekly'/'Recurring'/'Earn 4%'…),
// 黑名单挡不完 —— 只有精选白名单能保证二级永远是「读者认识的联盟/资产/
// 主题」。联赛级标签(UCL/FA Cup/Leagues Cup)刻意不进:让它落到
// 'Soccer',三级粒度在当前样本量下没有胜率解释力。派生规则:按 tags 原始
// 顺序扫描、跳过与一级同名的标签、命中白名单的第一个即二级;无命中 = ''
// (known-none,诚实置空,绝不落噪音)。税法随数据增长,补条目即可。
const SUBCATEGORIES = new Set([
  // 体育联盟/项目(用户点名的重灾区:NBA 与足球的胜率分布差异巨大)
  "NBA",
  "WNBA",
  "NFL",
  "MLB",
  "NHL",
  "Soccer",
  "Tennis",
  "Golf",
  "Boxing",
  "MMA",
  "UFC",
  "F1",
  "Formula 1",
  "Cricket",
  "Rugby",
  "College Football",
  "College Basketball",
  // 电竞(CS2 类事件的 primary 是 Sports —— PRIMARY_CATEGORIES 里 Sports
  // 先于 Esports;专名标签实测排在 Esports 前,单遍扫描自然取到最细的)
  "Esports",
  "CS2",
  "League of Legends",
  "Dota 2",
  "Valorant",
  // 加密资产
  "Bitcoin",
  "Ethereum",
  "Solana",
  "XRP",
  "Dogecoin",
  // 政治
  "Geopolitics",
]);

/** 事件税法:一级 + 二级。'' 与 null 语义见 getEventCategories 注释。 */
export interface EventTaxonomy {
  category: string | null;
  subcategory: string | null;
}

/** gamma 事件行的 `tags` → 标签名(按原顺序);坏形状 → []。 */
export function tagLabels(tags: unknown): string[] {
  return Array.isArray(tags)
    ? tags
        .map((t: { label?: unknown } | null) => t?.label)
        .filter((l: unknown): l is string => typeof l === "string")
    : [];
}

/**
 * 标签名 → 一级 + 二级(二级没有为 "")。一个标签都没有 → null(调用方按
 * known-none 处理)。批量分类(fetchEventCategories)与事件页(lib/eventView.ts)
 * 共用这一条派生,同一个事件在两处不会分到两个类。
 */
export function taxonomyFromLabels(
  labels: string[],
): { category: string; subcategory: string } | null {
  const primary =
    PRIMARY_CATEGORIES.find((c) => labels.includes(c)) ?? labels[0];
  if (!primary) return null;
  const sub = labels.find((l) => l !== primary && SUBCATEGORIES.has(l)) ?? "";
  return { category: primary, subcategory: sub };
}

/**
 * Batched event-tag lookup: slug -> { 一级, 二级 } 标签。A slug covered by
 * a SUCCESSFUL chunk but lacking tags maps to { "", "" } (known-none) so
 * callers can cache the miss; slugs in failed chunks are simply absent
 * (retry later). 一级派生逻辑与二级上线前逐字相同(admission/筛选/集中度
 * 全依赖它的取值稳定);二级按 SUBCATEGORIES 白名单派生,见其注释。
 */
export async function fetchEventCategories(
  slugs: string[],
): Promise<Record<string, { category: string; subcategory: string }>> {
  const distinct = [...new Set(slugs.filter(Boolean))];
  const out: Record<string, { category: string; subcategory: string }> = {};
  for (let i = 0; i < distinct.length; i += CHUNK) {
    const chunk = distinct.slice(i, i + CHUNK);
    try {
      // /events/keyset without `closed` answers open and ended events alike
      // (so did the legacy /events?slug=), so one sweep covers both.
      const { rows } = await fetchGammaPage(
        "events",
        { slug: chunk, limit: KEYSET_MAX_LIMIT },
        { label: "eventCategories" },
      );
      // Successful chunk: every requested slug is now KNOWN (possibly "").
      for (const s of chunk) out[s] = { category: "", subcategory: "" };
      for (const ev of rows as {
        slug?: unknown;
        tags?: unknown;
      }[]) {
        const slug = typeof ev?.slug === "string" ? ev.slug : null;
        if (!slug || !(slug in out)) continue;
        const tax = taxonomyFromLabels(tagLabels(ev?.tags));
        if (!tax) continue; // tagless:保持 known-none
        out[slug] = tax;
      }
    } catch (e) {
      console.warn(
        `[gamma] events chunk failed, skipping ${chunk.length} slugs: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }
  return out;
}

/**
 * SQLite-cached event taxonomy (event_category table). Tags are effectively
 * immutable, so known results — including known-none ("") — cache permanently;
 * failed lookups stay uncached and retry. Returns slug -> EventTaxonomy
 * (每个请求的 slug 都有键;'' 哨兵在这里转成 null 供展示层消费)。
 *
 * 懒回填(2026-08-13 二级分类上线):subcategory 列是后加的,老缓存行该列
 * 为 NULL —— 读到 NULL 视为 miss、连同新 slug 一起重抓,两列同写、
 * fetched_at 刷新,老缓存随访问自动升级,不需要一次性迁移脚本。
 * NULL(未按新税法回填)与 ''(抓过但无二级)是两个状态:'' 行不重抓,
 * 与一级的 known-none 永久缓存同一纪律。重抓失败时降级供旧行的一级
 * (比 null 更接近事实 —— 一级本来就抓到过),二级保持 null 下次再试,
 * 不清空、不覆写旧行。
 */
/**
 * 只读版:仅查本地 event_category,**绝不触发任何上游请求**。
 *
 * 给跑在引擎循环里的投影/播报路径用(X 播报的话题标签、信号总线投影)。
 * 那些路径的红线是「只读本地表」—— 标签是锦上添花,为它多打一次 gamma
 * 就是拿监控主链路的请求预算换装饰。缓存没有就返回 null/null,调用方
 * 少加一个标签即可,而不是去抓。
 *
 * 与 getEventCategories 的口径保持一致:'' 哨兵(抓过但无该级)转 null。
 * 差别只在 miss 的处理 —— 那边回填,这边放弃。
 */
export function readEventCategories(
  db: DB,
  slugs: string[],
): Record<string, EventTaxonomy> {
  const sel = db.prepare(
    "SELECT category, subcategory FROM event_category WHERE event_slug = ?",
  );
  const out: Record<string, EventTaxonomy> = {};
  for (const s of [...new Set(slugs.filter(Boolean))]) {
    const row = sel.get(s) as
      { category: string | null; subcategory: string | null } | undefined;
    out[s] = {
      category: row?.category || null,
      subcategory: row?.subcategory || null,
    };
  }
  return out;
}

export async function getEventCategories(
  db: DB,
  slugs: string[],
  opts: {
    fetcher?: typeof fetchEventCategories;
    nowSec?: number;
  } = {},
): Promise<Record<string, EventTaxonomy>> {
  const {
    fetcher = fetchEventCategories,
    nowSec = Math.floor(Date.now() / 1000),
  } = opts;
  const distinct = [...new Set(slugs.filter(Boolean))];
  const sel = db.prepare(
    "SELECT category, subcategory FROM event_category WHERE event_slug = ?",
  );
  const ins = db.prepare(
    "INSERT OR REPLACE INTO event_category (event_slug, category, subcategory, fetched_at) VALUES (?, ?, ?, ?)",
  );
  const out: Record<string, EventTaxonomy> = {};
  const misses: string[] = [];
  // 老行(subcategory 为 NULL)也进 misses 重抓,但记住旧一级 —— 重抓失败
  // 时降级用(见函数头注释)。
  const staleCategory = new Map<string, string | null>();
  for (const s of distinct) {
    const row = sel.get(s) as
      { category: string | null; subcategory: string | null } | undefined;
    if (row && row.subcategory != null) {
      out[s] = {
        category: row.category || null,
        subcategory: row.subcategory || null,
      };
    } else {
      if (row) staleCategory.set(s, row.category || null);
      misses.push(s);
    }
  }
  if (misses.length > 0) {
    const fetched = await fetcher(misses);
    for (const s of misses) {
      if (s in fetched) {
        ins.run(s, fetched[s].category, fetched[s].subcategory, nowSec);
        out[s] = {
          category: fetched[s].category || null,
          subcategory: fetched[s].subcategory || null,
        };
      } else {
        // chunk failed — uncached (或老行保持原样), retried next time。
        out[s] = {
          category: staleCategory.get(s) ?? null,
          subcategory: null,
        };
      }
    }
  }
  return out;
}

// Per-trade market context derived from meta — the "what does this money mean
// for THIS market" layer attached to alerts.
export interface TradeMarketContext {
  impact24h: number | null; // tradeUsd / 24h volume
  liquidityShare: number | null; // tradeUsd / market liquidity
  liquidity: number | null;
  volume24hr: number | null;
  hoursToEnd: number | null; // null when closed or endDate missing/past-unknown
  category: string | null;
  /**
   * 体育相位(第二轮 U13):告警循环推送那一刻按这一笔的成交时刻判,随告警载荷存下来
   * (Telegram 卡上那一行就是它)。只有体育 / 电竞、且市场带 gameStartTime 时才有值;
   * 2026-11-04 之前的告警没有这个键。读路径(告警页、bus[]、Discord)不读它,
   * 用同样的输入从本地缓存现判(lib/gamePhaseRead.ts)。
   */
  gamePhase?: GamePhaseFact | null;
}

export function tradeMarketContext(
  tradeUsd: number,
  meta: MarketMeta | undefined,
  nowSec: number,
): TradeMarketContext | null {
  if (!meta) return null;
  const endMs = meta.endDate ? Date.parse(meta.endDate) : NaN;
  const hoursToEnd =
    !meta.closed && Number.isFinite(endMs)
      ? Math.max(0, (endMs / 1000 - nowSec) / 3600)
      : null;
  return {
    impact24h:
      meta.volume24hr && meta.volume24hr > 0
        ? tradeUsd / meta.volume24hr
        : null,
    liquidityShare:
      meta.liquidity && meta.liquidity > 0 ? tradeUsd / meta.liquidity : null,
    liquidity: meta.liquidity,
    volume24hr: meta.volume24hr,
    hoursToEnd,
    category: meta.category,
  };
}
