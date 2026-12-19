// 美国站公开网关（Y20，T43）：只给探针 us-gateway 用的读法和配对口径，本站不接这个数据源。
//
// 12-18 用网页读取工具读了 /v1/events：外层 {events: [...]}，行有 id（字符串）、slug、title、category、startDate /
// startTime / endDate（ISO）、gameId（数字）、sportradarGameId、markets（每个带 marketSides），没有 eventDate；
// active=true 也会给已经结束的旧事件，要再带 closed=false。
// docs.polymarket.us（12-18 读）：公开网关 https://gateway.polymarket.us 不要 key，能读 Markets、Events、Series、
// Sports、Search；下单、持仓、账户和两条 WebSocket 在 https://api.polymarket.us，要 key。GET /v1/events、
// GET /v1/markets 用 limit / offset 翻页；GET /v1/markets/{slug}/bbo 给一个市场的买一卖一。价格是
// {value: "0.3390", currency: "USD"} 这样的对象，数是十进制字符串。事件没有 conditionId，也没有指向国际站的字段；
// 体育事件带 gameId、sportradarGameId。限流：按来源 IP 加 Cloudflare 机房计，通用 25 次 / 秒。
// 开发环境连不上 gateway.polymarket.us（不在允许名单里），形状和配对率都等运行机跑探针。

export const US_GATEWAY = "https://gateway.polymarket.us";

/** 探针读几页事件（每页 100 个）。 */
export const US_EVENT_PAGES = 2;
export const US_PAGE_LIMIT = 100;
/** 拿去国际站 gamma 按 slug 查的事件最多几个。 */
export const US_MATCH_SAMPLE = 60;

export function usGatewayUrl(
  path: string,
  params: Record<string, string | number | boolean> = {},
): string {
  const u = new URL(path, US_GATEWAY);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, String(v));
  return u.toString();
}

export interface UsEventLite {
  id: string;
  slug: string;
  title: string;
  category: string | null;
  /** 秒；eventDate / startTime / endDate 里先有的那个。 */
  dateSec: number | null;
  gameId: string | null;
  sportradarGameId: string | null;
  markets: number;
}

const str = (v: unknown): string | null =>
  typeof v === "string" && v.trim() !== ""
    ? v.trim()
    : typeof v === "number" && Number.isFinite(v)
      ? String(v)
      : null;

function dateSec(v: unknown): number | null {
  const s = str(v);
  if (!s) return null;
  const ms = Date.parse(s);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
}

/** GET /v1/events 的响应（{events: [...]}，也认直接给数组）。认不出的行丢掉。 */
export function parseUsEvents(body: unknown): UsEventLite[] {
  const rows = Array.isArray(body)
    ? body
    : body &&
        typeof body === "object" &&
        Array.isArray((body as { events?: unknown }).events)
      ? (body as { events: unknown[] }).events
      : [];
  const out: UsEventLite[] = [];
  for (const r of rows) {
    if (!r || typeof r !== "object") continue;
    const o = r as Record<string, unknown>;
    const slug = str(o.slug);
    const id = str(o.id);
    if (!slug || !id) continue;
    out.push({
      id,
      slug,
      title: str(o.title) ?? "",
      category: str(o.category),
      dateSec:
        dateSec(o.eventDate) ?? dateSec(o.startTime) ?? dateSec(o.endDate),
      gameId: str(o.gameId),
      sportradarGameId: str(o.sportradarGameId),
      markets: Array.isArray(o.markets) ? o.markets.length : 0,
    });
  }
  return out;
}

/**
 * 美国站 slug 前面的产品代号。12-18 用网页读取工具读 /v1/events：旧的体育事件写成 `aec-nfl-phi-gb-2025-11-10`
 * （合约条款文件也叫 AEC.pdf），国际站同一场是 `nfl-phi-gb-2025-11-10`；第三方文章里的例子是 `tec-…`。
 * 开着的事件（例 `mls-winner-2026-11-07`、`ufc-lightw-2026-12-31-champ`）没有这个前缀。
 */
const US_SLUG_PREFIX = /^(?:aec|tec)-(?=[a-z0-9])/;

/**
 * 一个美国站 slug 在国际站可能的写法：原样；去掉日期后面的短随机尾巴（例 `tec-mls-winner-2026-11-07-vwh`
 * → `tec-mls-winner-2026-11-07`）；再把这两种去掉产品代号前缀（`aec-` / `tec-`）。查到以后还要标题和日期对得上，
 * 多试几种写法不会配错。
 */
export function slugCandidates(slug: string): string[] {
  const s = slug.toLowerCase();
  const out = [s];
  const m = /^(.*\d{4}-\d{2}-\d{2})-[a-z0-9]{2,5}$/.exec(s);
  if (m) out.push(m[1]);
  for (const x of [...out]) {
    if (US_SLUG_PREFIX.test(x)) out.push(x.replace(US_SLUG_PREFIX, ""));
  }
  return out;
}

function tokens(s: string): Set<string> {
  return new Set(
    s
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .split(" ")
      .filter((t) => t.length > 1 && !STOP.has(t)),
  );
}
const STOP = new Set([
  "the",
  "of",
  "in",
  "on",
  "by",
  "vs",
  "will",
  "be",
  "to",
  "a",
  "an",
]);

/** 两个标题的词重合度（Jaccard，0–1）。 */
export function titleSimilarity(a: string, b: string): number {
  const x = tokens(a);
  const y = tokens(b);
  if (x.size === 0 || y.size === 0) return 0;
  let both = 0;
  for (const t of x) if (y.has(t)) both++;
  return both / (x.size + y.size - both);
}

/** 标题重合度到这个数、日期差在一天内，算「同一事件」。 */
export const SAME_TITLE_MIN = 0.5;
export const SAME_DATE_SEC = 86_400;

export interface IntlEventLite {
  slug: string;
  title: string;
  dateSec: number | null;
}

export interface UsMatchSummary {
  checked: number;
  /** 某个候选 slug 在国际站查到了事件。 */
  slugHits: number;
  /** 查到的里面标题重合度够、日期也对得上（或两边都没日期）的。 */
  confirmed: number;
  /** 查到了但标题或日期对不上：同名不同事，不能直接按 slug 配。 */
  conflicts: string[];
  examples: string[];
  byCategory: Record<string, { checked: number; hits: number }>;
}

/** 按 slug 配对的结果。intl 的键是候选 slug（小写），值是查到的国际站事件。纯函数。 */
export function summarizeUsMatch(
  us: readonly UsEventLite[],
  intl: ReadonlyMap<string, IntlEventLite>,
): UsMatchSummary {
  const out: UsMatchSummary = {
    checked: 0,
    slugHits: 0,
    confirmed: 0,
    conflicts: [],
    examples: [],
    byCategory: {},
  };
  for (const e of us) {
    out.checked++;
    const cat = e.category ?? "?";
    const c = (out.byCategory[cat] ??= { checked: 0, hits: 0 });
    c.checked++;
    const hit = slugCandidates(e.slug)
      .map((s) => intl.get(s))
      .find((x) => x != null);
    if (!hit) continue;
    out.slugHits++;
    c.hits++;
    const sim = titleSimilarity(e.title, hit.title);
    const dateOk =
      e.dateSec == null ||
      hit.dateSec == null ||
      Math.abs(e.dateSec - hit.dateSec) <= SAME_DATE_SEC;
    if (sim >= SAME_TITLE_MIN && dateOk) {
      out.confirmed++;
      if (out.examples.length < 3) out.examples.push(`${e.slug} ↔ ${hit.slug}`);
    } else if (out.conflicts.length < 3) {
      out.conflicts.push(
        `${e.slug}（标题重合 ${sim.toFixed(2)}${dateOk ? "" : "，日期差一天以上"}）`,
      );
    }
  }
  return out;
}

/** 美国站行情对象 {value, currency} → 数；认不出给 null。 */
export function usAmount(v: unknown): number | null {
  if (!v || typeof v !== "object") return null;
  const n = Number((v as { value?: unknown }).value);
  return Number.isFinite(n) ? n : null;
}
