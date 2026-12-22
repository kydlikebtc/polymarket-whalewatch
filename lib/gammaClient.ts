import { fetchWithRetry } from "./fetchWithRetry";

// gamma 列表接口的 keyset 版(U15,2026-11-04)。
//
// 为什么现在换:2026-11-04 上游金丝雀第一轮(PR #59)看到,gamma 每个 /markets、
// /events 响应都带 `Deprecation: true`、`Sunset: Fri, 01 May 2026 00:00:00 GMT`、
// `Warning: 299 - "use /markets/keyset"`(/events 是 "use /events/keyset")。停用
// 日期已经过了半年,旧路由随时可能关;市场元数据、结算判定、早赢家发现、市场卡的
// 链接解析、涨跌盘发现都靠它们。
//
// keyset 版和旧版的差别(2026-04-10 变更日志、OpenAPI,2026-11-04 线上实测):
//   - 路径是 /markets/keyset、/events/keyset;回的是对象
//     `{ markets | events: [...], next_cursor }`,不是裸数组。行的字段和旧版一样
//     (涨跌盘嵌套市场的 eventStartTime、endDate 两边逐字相同)。
//   - 翻页用 after_cursor(上一页的 next_cursor);offset 回 422。limit 上限 100、
//     默认 20:按标识查(condition_ids、slug)也要带 limit,不然一批 20 个以上只回 20 个。
//   - /markets/keyset 不带 closed 只回开着的(和旧版一样),所以按标识查照旧分两轮:
//     先开着的,缺的再 closed=true。/events/keyset 不带 closed 时开着的和已结束的
//     都回(旧版按 slug 查也是这样,实测同一个已结束事件两边都回)。
//   - volume_num_min、order=closedTime&ascending=false 实测照样生效。
//
// 每个查询先走 keyset;keyset 答非 2xx、连不上、或者回的形状认不出,同一个查询改走
// 旧路由(趁它还活着),记一条警告。金丝雀每天把两边并排比一遍(lib/upstreamCanaryProbes.ts
// 的 gamma-keyset-diff),旧路由真关了那边会报。

export const GAMMA_API = "https://gamma-api.polymarket.com";
export type GammaKind = "markets" | "events";
/** keyset 版的 limit 上限(OpenAPI 与 2026-04-10 变更日志)。 */
export const KEYSET_MAX_LIMIT = 100;

type ParamValue =
  | string
  | number
  | boolean
  | readonly string[]
  | null
  | undefined;
export type GammaParams = Record<string, ParamValue>;
export type GammaRow = Record<string, unknown>;
export type GammaFetcher = (url: string) => Promise<Response>;
export type GammaVia = "keyset" | "legacy";

/** 查询串:数组按 `key=a&key=b` 展开(两版都这么认),null / undefined 不写。 */
export function gammaQuery(params: GammaParams): string {
  const parts: string[] = [];
  for (const [k, v] of Object.entries(params)) {
    if (v == null) continue;
    const vals = Array.isArray(v) ? v : [v];
    for (const one of vals) {
      parts.push(`${encodeURIComponent(k)}=${encodeURIComponent(String(one))}`);
    }
  }
  return parts.join("&");
}

export function keysetUrl(
  kind: GammaKind,
  params: GammaParams,
  cursor: string | null = null,
): string {
  const q = gammaQuery({ ...params, after_cursor: cursor });
  return `${GAMMA_API}/${kind}/keyset${q ? `?${q}` : ""}`;
}

export function legacyUrl(kind: GammaKind, params: GammaParams): string {
  const q = gammaQuery(params);
  return `${GAMMA_API}/${kind}${q ? `?${q}` : ""}`;
}

export function isRow(v: unknown): v is GammaRow {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

/**
 * gamma 回来的行里 slug 与所查相同的那一行(不分大小写)。按 slug 查本该只回
 * 这一行;多核对一步,是防上游哪天不认这个过滤条件、回一页无关的行 —— 那样
 * 宁可说「没找到」,也不把别的市场 / 事件当成用户要的。市场卡的链接解析与
 * 事件页(lib/eventView.ts)共用。
 */
export function rowWithSlug(
  rows: GammaRow[],
  slug: string,
): GammaRow | undefined {
  const want = slug.toLowerCase();
  return rows.find(
    (r) => typeof r.slug === "string" && r.slug.toLowerCase() === want,
  );
}

/**
 * keyset 响应 → 行与下一页游标。认不出的形状(裸数组、没有那个键、不是数组)
 * 回 null,调用方当它失败、改走旧路由:宁可多一次请求,也不把「形状变了」读成
 * 「一行都没有」。
 */
export function readKeysetPage(
  kind: GammaKind,
  body: unknown,
): { rows: GammaRow[]; nextCursor: string | null } | null {
  if (!isRow(body)) return null;
  const list = body[kind];
  if (!Array.isArray(list)) return null;
  const cursor = body.next_cursor;
  return {
    rows: list.filter(isRow),
    nextCursor: typeof cursor === "string" && cursor !== "" ? cursor : null,
  };
}

/** 旧路由回裸数组;认不出 → null。 */
export function readLegacyRows(body: unknown): GammaRow[] | null {
  return Array.isArray(body) ? body.filter(isRow) : null;
}

export interface GammaPage {
  rows: GammaRow[];
  /** keyset 的下一页游标;旧路由兜底时没有。 */
  nextCursor: string | null;
  via: GammaVia;
}

export interface GammaOpts {
  /** 上游计量标签(运营页的计量表按它分)。 */
  label: string;
  fetcher?: GammaFetcher;
  timeoutMs?: number;
}

function defaultFetcher(label: string, timeoutMs: number): GammaFetcher {
  return (url) =>
    fetchWithRetry(url, {
      timeoutMs,
      headers: { "User-Agent": "polymarket-whalewatch" },
      label,
    });
}

// 兜底的警告每个标签 10 分钟最多一条:一轮扫几十批,每批都喊一遍只会淹掉日志。
const FALLBACK_LOG_EVERY_MS = 10 * 60 * 1000;
const lastFallbackLog = new Map<string, number>();

function logFallback(label: string, kind: GammaKind, why: string): void {
  const now = Date.now();
  const last = lastFallbackLog.get(label) ?? 0;
  if (now - last < FALLBACK_LOG_EVERY_MS) return;
  lastFallbackLog.set(label, now);
  console.warn(
    `[gamma] /${kind}/keyset failed for ${label} (${why}); fell back to the deprecated /${kind}. ` +
      "Further fallbacks for this label are logged at most every 10 min.",
  );
}

/** 只在测试里用:清掉兜底日志的节流状态。 */
export function resetGammaFallbackLog(): void {
  lastFallbackLog.clear();
}

async function tryKeyset(
  kind: GammaKind,
  params: GammaParams,
  cursor: string | null,
  fetcher: GammaFetcher,
): Promise<
  { page: { rows: GammaRow[]; nextCursor: string | null } } | { error: string }
> {
  try {
    const res = await fetcher(keysetUrl(kind, params, cursor));
    if (!res.ok) return { error: `HTTP ${res.status}` };
    const page = readKeysetPage(kind, await res.json());
    return page ? { page } : { error: "unrecognized response shape" };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

async function legacyRows(
  kind: GammaKind,
  params: GammaParams,
  fetcher: GammaFetcher,
  keysetError: string,
): Promise<GammaRow[]> {
  const res = await fetcher(legacyUrl(kind, params));
  if (!res.ok) {
    throw new Error(
      `gamma /${kind}: keyset ${keysetError}, legacy HTTP ${res.status}`,
    );
  }
  const rows = readLegacyRows(await res.json());
  if (!rows) {
    throw new Error(
      `gamma /${kind}: keyset ${keysetError}, legacy unrecognized response shape`,
    );
  }
  return rows;
}

/**
 * 一页:先 keyset,不行再旧路由(同样的参数,旧路由没有游标)。两边都不行就抛,
 * 消息里两边的原因都有。按标识查(condition_ids、slug)用它,一页就够。
 */
export async function fetchGammaPage(
  kind: GammaKind,
  params: GammaParams,
  opts: GammaOpts,
): Promise<GammaPage> {
  const fetcher =
    opts.fetcher ?? defaultFetcher(opts.label, opts.timeoutMs ?? 10_000);
  const k = await tryKeyset(kind, params, null, fetcher);
  if ("page" in k) return { ...k.page, via: "keyset" };
  logFallback(opts.label, kind, k.error);
  const rows = await legacyRows(kind, params, fetcher, k.error);
  return { rows, nextCursor: null, via: "legacy" };
}

export interface GammaPageStep extends GammaPage {
  /** 从 0 数的页号。 */
  page: number;
  /** 后面没有了(keyset 没给游标,或旧路由这页不满)。 */
  last: boolean;
}

/**
 * 按页往下翻,最多 maxPages 页;调用方 break 就停。keyset 用游标翻;第一页 keyset
 * 就不行,整轮改走旧路由按 offset 翻。keyset 翻到一半出错直接抛:换成 offset 从
 * 头再数会和已经给出去的页重叠。
 */
export async function* gammaPages(
  kind: GammaKind,
  params: GammaParams,
  opts: GammaOpts & { pageSize: number; maxPages: number },
): AsyncGenerator<GammaPageStep> {
  const fetcher =
    opts.fetcher ?? defaultFetcher(opts.label, opts.timeoutMs ?? 10_000);
  const pageSize = Math.min(Math.max(1, opts.pageSize), KEYSET_MAX_LIMIT);
  const withLimit = { ...params, limit: pageSize };
  let cursor: string | null = null;
  let legacy = false;
  let keysetError = "";
  for (let page = 0; page < opts.maxPages; page++) {
    if (!legacy) {
      const k = await tryKeyset(kind, withLimit, cursor, fetcher);
      if ("page" in k) {
        const last = k.page.nextCursor == null || k.page.rows.length === 0;
        yield { ...k.page, via: "keyset", page, last };
        if (last) return;
        cursor = k.page.nextCursor;
        continue;
      }
      if (page > 0) {
        throw new Error(`gamma /${kind}/keyset page ${page + 1}: ${k.error}`);
      }
      legacy = true;
      keysetError = k.error;
      logFallback(opts.label, kind, k.error);
    }
    const rows = await legacyRows(
      kind,
      { ...withLimit, offset: page * pageSize },
      fetcher,
      keysetError,
    );
    const last = rows.length < pageSize;
    yield { rows, nextCursor: null, via: "legacy", page, last };
    if (last) return;
  }
}
