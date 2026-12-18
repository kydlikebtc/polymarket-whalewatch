import { createHash } from "node:crypto";
import { attentionRoutes, findRoute, routeLine } from "./upstreamRoutes";

// 上游契约金丝雀(第二轮规划 U14,2026-11-04)的纯函数部分:记下每一次上游
// 交换、把结果判成「失败 / 提醒 / 通过」、解析官方变更日志、写报告。
//   - 探针在 lib/upstreamCanaryProbes.ts:每条路由都用本站自己的取数函数走一遍;
//   - 命令行入口 scripts/upstream-canary.ts(`npm run canary`);
//   - 定时任务 .github/workflows/upstream-canary.yml:每天跑一次,有问题开 issue。
//
// 为什么要有它:Data API v1 从冻结(9-04)到退役(10-24)再到 410(11-02)只用了
// 两个月,本站是扫描器报出 "getTradesWindow 410" 才知道的。CLOB 价格史(9-04
// 公告由 /v2/prices-history 取代)还没给日期;gamma 的 /markets、/events 是金丝雀
// 第一轮(2026-11-04)从响应头里看到停用日期早过了(Sunset 2026-05-01),本站随即
// 改走 keyset 版(lib/gammaClient.ts,旧路由只作兜底)。金丝雀不在生产进程里跑,
// 不占本站的上游预算,也不依赖本站活着。
//
// 三档判定:
//   - 失败(fail):本站某个取数函数现在读不动这条路由 —— 非 2xx、抛错、上游给了
//     行但本站的解析一行也没收、本站要读的字段不见了、单位或格式变了(比如时间戳
//     变成毫秒、价格不在 0–1)。这些会直接让页面、告警或战绩出错。
//   - 提醒(warn):还读得动,但值得人看一眼 —— 响应头里出现弃用/停用提示、变更
//     日志有新的相关条目、数据明显停更、两个来源对不上。
//   - 通过:都没有。只供参考的读数记成 info,不进判定。

export type Severity = "fail" | "warn" | "info";
export type ProbeStatus = "pass" | "warn" | "fail" | "skip";
export type CanaryStatus = "pass" | "warn" | "fail";
export type ProbeGroup =
  | "data-api"
  | "gamma"
  | "clob"
  | "chain"
  | "docs"
  | "kalshi"
  | "perps"
  | "sports"
  | "us";

export interface Finding {
  severity: Severity;
  /**
   * 稳定的短码,进指纹。同一个问题每天的指纹相同,issue 只在问题变了的时候才
   * 评论 —— 所以码里不放会每天变的数(延迟、行数、几小时前)。
   */
  code: string;
  message: string;
}

/** 一次上游交换(一次尝试;重试三次就是三条)。 */
export interface Exchange {
  method: string;
  /** 原样 URL(含 _cb):同一请求的几次重试按它归组。 */
  rawUrl: string;
  /** 报告里显示的 URL:去掉 _cb / nocache,过长截断。 */
  url: string;
  /** null = 没拿到响应(超时、网络错误)。 */
  status: number | null;
  error: string | null;
  ms: number;
  /** 响应头里的弃用 / 停用提示,原样(截断)。 */
  notices: string[];
  /** JSON 响应里的行数(读不出是 null);见 countRawRows。 */
  rawRows: number | null;
  /** 第一行的浅拷贝,核对字段用;见 firstRawRow。 */
  firstRow: Record<string, unknown> | null;
}

export interface ProbeResult {
  id: string;
  group: ProbeGroup;
  label: string;
  status: ProbeStatus;
  findings: Finding[];
  exchanges: Exchange[];
  ms: number;
  /** 跳过的原因(缺夹具);没跳过是 null。 */
  skipReason: string | null;
}

export interface CanaryRun {
  /** epoch 毫秒。 */
  startedAt: number;
  finishedAt: number;
  probes: ProbeResult[];
  /** 这一轮一共打了多少次上游(含重试)。 */
  requests: number;
}

// ------------------------------------------------------------- 行与字段

function asObj(v: unknown): Record<string, unknown> | null {
  return v !== null && typeof v === "object" && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : null;
}

/**
 * 一个 JSON 响应里「一行一行」的那个数组:v2 的 `{data: [...]}`、gamma 旧路由
 * 的裸数组、gamma keyset 版的 `{markets: [...]}` / `{events: [...]}`、CLOB 价格史
 * 的 `{history: [...]}`、/v2/user-pnl 的 `{data: {points}}`。不是这几种形状返回
 * null。
 */
export function rowsOf(body: unknown): unknown[] | null {
  if (Array.isArray(body)) return body;
  const o = asObj(body);
  if (!o) return null;
  if (Array.isArray(o.data)) return o.data;
  const d = asObj(o.data);
  if (d && Array.isArray(d.points)) return d.points;
  if (Array.isArray(o.history)) return o.history;
  if (Array.isArray(o.events)) return o.events;
  if (Array.isArray(o.markets)) return o.markets;
  return null;
}

/**
 * 响应里有几行。单个对象(CLOB /book、/v2/status、/v2/user-stats、JSON-RPC)
 * 算 1 行;`data: null`(v2 的「没有」)和 JSON-RPC 的 `result: null` 算 0 行。
 */
export function countRawRows(body: unknown): number | null {
  const rows = rowsOf(body);
  if (rows) return rows.length;
  const o = asObj(body);
  if (!o) return null;
  if ("data" in o) return o.data == null ? 0 : 1;
  if ("result" in o || "error" in o) return o.result == null ? 0 : 1;
  return 1;
}

function shallow(o: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(o)) {
    // 数组只留前两个元素:/v2/holders 要往下看一层 holders[0],别的用不着整页。
    out[k] = Array.isArray(v) ? v.slice(0, 2) : v;
  }
  return out;
}

/** 第一行(浅拷贝);单个对象的响应就是它自己(有 data 对象时取 data)。 */
export function firstRawRow(body: unknown): Record<string, unknown> | null {
  const rows = rowsOf(body);
  if (rows) {
    const first = asObj(rows[0]);
    return first ? shallow(first) : null;
  }
  const o = asObj(body);
  if (!o) return null;
  const d = asObj(o.data);
  return shallow(d ?? o);
}

/** `keys` 里 `row` 没有的那些(值为 null 不算缺:那是上游说「没有」)。 */
export function missingKeys(
  row: Record<string, unknown> | null,
  keys: readonly string[],
): string[] {
  if (!row) return [...keys];
  return keys.filter((k) => !(k in row));
}

// ------------------------------------------------------------- 请求记录

// 去掉缓存破坏参数:报告稳定、好读。
const CACHE_BUST_PARAMS = ["_cb", "nocache"];
const MAX_URL_LEN = 160;

export function displayUrl(raw: string): string {
  let out = raw;
  try {
    const u = new URL(raw);
    for (const p of CACHE_BUST_PARAMS) u.searchParams.delete(p);
    const q = u.searchParams.toString();
    out = `${u.host}${u.pathname}${q ? `?${q}` : ""}`;
  } catch {
    // 不是合法 URL:原样显示
  }
  return out.length > MAX_URL_LEN ? `${out.slice(0, MAX_URL_LEN - 1)}…` : out;
}

/** host + path,不带查询串:进指纹的码用它,免得钱包、cursor 这些每天变。 */
export function routeOf(raw: string): string {
  try {
    const u = new URL(raw);
    return `${u.host}${u.pathname}`;
  } catch {
    return raw.split("?")[0];
  }
}

// RFC 8594 的 Sunset、RFC 9745 的 Deprecation,加上几个常见的私有写法。上游真要
// 停一条路由,最可能先在这里说。
const NOTICE_HEADERS = [
  "deprecation",
  "sunset",
  "warning",
  "x-deprecated",
  "x-api-deprecation",
  "x-api-warn",
];
const NOTICE_LINK_RE = /rel="?(deprecation|sunset|successor-version)"?/i;
const MAX_NOTICE_LEN = 200;
/** 弃用提示的发现代码前缀(报告里按路由汇总它们)。 */
const NOTICE_CODE_PREFIX = "notice:";

export function noticeHeaders(headers: {
  get(name: string): string | null;
}): string[] {
  const out: string[] = [];
  for (const name of NOTICE_HEADERS) {
    const v = headers.get(name);
    if (v) out.push(`${name}: ${v.slice(0, MAX_NOTICE_LEN)}`);
  }
  const link = headers.get("link");
  if (link && NOTICE_LINK_RE.test(link)) {
    out.push(`link: ${link.slice(0, MAX_NOTICE_LEN)}`);
  }
  return out;
}

export function errorMessage(e: unknown): string {
  if (e instanceof Error) {
    const cause = (e as { cause?: unknown }).cause;
    const c = cause instanceof Error ? `(${cause.message})` : "";
    return `${e.message}${c}`;
  }
  return String(e);
}

export interface Recorder {
  /** 包过的 fetch:先交给内层,再把这次交换记到当前探针名下。 */
  fetch: typeof fetch;
  /** 开始一个探针,返回它的交换列表(之后的请求都追加进去)。 */
  begin(): Exchange[];
  /** 结束这个探针:还在路上的请求回来后不再记进它的列表。 */
  end(list: Exchange[]): void;
  /** 这一轮一共打了多少次上游。 */
  total(): number;
}

export function createRecorder(
  inner: typeof fetch,
  nowMs: () => number = () => performance.now(),
): Recorder {
  let current: Exchange[] | null = null;
  const closed = new WeakSet<Exchange[]>();
  let total = 0;
  const wrapped = async (
    input: string | URL | Request,
    init?: RequestInit,
  ): Promise<Response> => {
    const rawUrl =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : input.url;
    const method = (
      init?.method ?? (input instanceof Request ? input.method : "GET")
    ).toUpperCase();
    const sink = current;
    const keep = (ex: Exchange) => {
      if (sink && !closed.has(sink)) sink.push(ex);
    };
    total++;
    const started = nowMs();
    const ex: Exchange = {
      method,
      rawUrl,
      url: displayUrl(rawUrl),
      status: null,
      error: null,
      ms: 0,
      notices: [],
      rawRows: null,
      firstRow: null,
    };
    try {
      const res = await inner(input, init);
      ex.ms = Math.round(nowMs() - started);
      ex.status = res.status;
      ex.notices = noticeHeaders(res.headers);
      if ((res.headers.get("content-type") ?? "").includes("json")) {
        try {
          // 读克隆,原响应留给取数函数自己读。
          const body: unknown = await res.clone().json();
          ex.rawRows = countRawRows(body);
          ex.firstRow = firstRawRow(body);
        } catch {
          // 不是合法 JSON:留 null,让取数函数自己报它读不动
        }
      }
      keep(ex);
      return res;
    } catch (e) {
      ex.ms = Math.round(nowMs() - started);
      ex.error = errorMessage(e);
      keep(ex);
      throw e;
    }
  };
  return {
    fetch: wrapped as typeof fetch,
    begin() {
      current = [];
      return current;
    },
    end(list) {
      closed.add(list);
      if (current === list) current = null;
    },
    total: () => total,
  };
}

/**
 * 一个探针的请求层发现。按 URL 归组只看最后一次尝试:重试后成功不算失败
 * (记一条 info),最后一次还是非 2xx 或没答上来才算。`soft` 的探针(多个备用
 * 源里挂一个不影响本站、或者只是文档站)把请求失败降成提醒;`expectNotices`
 * 的探针(故意去问已弃用路由的那个对照探针)碰到的弃用提示只记 info。
 */
export function httpFindings(
  exchanges: Exchange[],
  opts: { soft?: boolean; expectNotices?: boolean } = {},
): Finding[] {
  const out: Finding[] = [];
  const last = new Map<string, Exchange>();
  const tries = new Map<string, number>();
  for (const ex of exchanges) {
    // WebSocket 握手成功是 101,连上之后的事(收没收到快照、中途断开)由 WS
    // 探针自己判;这里再判一遍只会把同一个问题报两次。
    if (ex.method === "WS") continue;
    const key = `${ex.method} ${ex.rawUrl}`;
    last.set(key, ex);
    tries.set(key, (tries.get(key) ?? 0) + 1);
  }
  const bad: Severity = opts.soft ? "warn" : "fail";
  let retried = 0;
  for (const [key, ex] of last) {
    const route = routeOf(ex.rawUrl);
    if (ex.error != null) {
      out.push({
        severity: bad,
        code: `net:${route}`,
        message: `${ex.method} ${ex.url} 没答上来:${ex.error}`,
      });
    } else if (ex.status != null && (ex.status < 200 || ex.status >= 300)) {
      out.push({
        severity: bad,
        code: `http${ex.status}:${route}`,
        message: `${ex.method} ${ex.url} 答 HTTP ${ex.status}`,
      });
    } else if ((tries.get(key) ?? 1) > 1) {
      retried += (tries.get(key) ?? 1) - 1;
    }
  }
  if (retried > 0) {
    out.push({
      severity: "info",
      code: "retried",
      message: `重试 ${retried} 次后答上来了`,
    });
  }
  const notices = new Set<string>();
  for (const ex of exchanges) {
    for (const n of ex.notices) notices.add(`${routeOf(ex.rawUrl)} → ${n}`);
  }
  for (const n of notices) {
    out.push({
      severity: opts.expectNotices ? "info" : "warn",
      code: `${NOTICE_CODE_PREFIX}${n}`,
      message: `响应头里有弃用或停用提示:${n}`,
    });
  }
  return out;
}

const GAMMA_HOST = "gamma-api.polymarket.com";
/** gamma 已弃用的列表路由(keyset 版是 /markets/keyset、/events/keyset)。 */
const GAMMA_LEGACY_PATHS = new Set(["/markets", "/events"]);

/**
 * 本站的取数退回了 gamma 已弃用的旧路由:keyset 版没读动(非 2xx、没答上来、
 * 或者回的形状认不出,lib/gammaClient.ts 才会这么做)。数据这会儿还拿得到,
 * 但旧路由的停用日期(2026-05-01)早过了,随时会关,所以记失败。
 */
export function gammaLegacyFindings(exchanges: Exchange[]): Finding[] {
  const routes = new Set<string>();
  for (const ex of exchanges) {
    try {
      const u = new URL(ex.rawUrl);
      if (u.host === GAMMA_HOST && GAMMA_LEGACY_PATHS.has(u.pathname)) {
        routes.add(`${u.host}${u.pathname}`);
      }
    } catch {
      // 不是合法 URL:不是 gamma
    }
  }
  return [...routes].sort().map((route) => ({
    severity: "fail" as const,
    code: `gamma_legacy:${route}`,
    message:
      `取数退回了已弃用的旧路由 ${route}:keyset 版没读动(非 2xx、没答上来,或者回的形状认不出);` +
      "旧路由的停用日期已过,随时会关",
  }));
}

export function probeStatus(findings: Finding[]): CanaryStatus {
  if (findings.some((f) => f.severity === "fail")) return "fail";
  if (findings.some((f) => f.severity === "warn")) return "warn";
  return "pass";
}

export function canaryStatus(probes: ProbeResult[]): CanaryStatus {
  if (probes.some((p) => p.status === "fail")) return "fail";
  if (probes.some((p) => p.status === "warn")) return "warn";
  return "pass";
}

/**
 * 失败和提醒的指纹:探针 id + 级别 + 码,排序去重后取 sha256 前 12 位。没有
 * 失败也没有提醒是 "clean"。
 */
export function fingerprint(probes: ProbeResult[]): string {
  const lines = new Set<string>();
  for (const p of probes) {
    for (const f of p.findings) {
      if (f.severity === "info") continue;
      lines.add(`${p.id}|${f.severity}|${f.code}`);
    }
  }
  if (lines.size === 0) return "clean";
  return createHash("sha256")
    .update([...lines].sort().join("\n"))
    .digest("hex")
    .slice(0, 12);
}

// ------------------------------------------------------------- 变更日志

export const CHANGELOG_URLS = [
  "https://docs.polymarket.com/changelog.md",
  "https://docs.polymarket.com/changelog/predictions.md",
];

/**
 * 2026-11-04 已经读过的最后一条(「Data API v1 retirement」,11-02)。这天和
 * 之前的条目不再提醒;以后想提前关掉一条提醒,把它改成那条的日期即可。
 */
export const CHANGELOG_SEEN_THROUGH = "2026-11-02";
/** 只提醒最近这么多天里的新条目:过了窗口自动不再提,不用改代码确认。 */
export const CHANGELOG_WINDOW_DAYS = 7;

export interface ChangelogEntry {
  /** YYYY-MM-DD */
  date: string;
  title: string;
  /** 标题以下、下一条以前的正文(判断相关性用)。 */
  text: string;
}

const MONTHS: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

const pad2 = (n: number) => String(n).padStart(2, "0");

function validYmd(y: number, m: number, d: number): string | null {
  const t = Date.UTC(y, m - 1, d);
  const dt = new Date(t);
  if (
    dt.getUTCFullYear() !== y ||
    dt.getUTCMonth() !== m - 1 ||
    dt.getUTCDate() !== d
  ) {
    return null;
  }
  return `${y}-${pad2(m)}-${pad2(d)}`;
}

/**
 * 变更日志的日期标签 → YYYY-MM-DD。2026-11-04 页面上同时有 "Nov 2, 2026"、
 * "Sept 24, 2025"、"September 15, 2025" 几种写法;ISO 也认。读不出返回 null。
 */
export function parseChangelogDate(label: string): string | null {
  const s = label.trim();
  const m = /^([A-Za-z]+)\.?\s+(\d{1,2}),?\s+(\d{4})$/.exec(s);
  if (m) {
    const month = MONTHS[m[1].toLowerCase()];
    return month ? validYmd(Number(m[3]), month, Number(m[2])) : null;
  }
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  return iso ? validYmd(Number(iso[1]), Number(iso[2]), Number(iso[3])) : null;
}

function plain(line: string): string {
  return line
    .replace(/^#{1,6}\s+/, "")
    .replace(/\*\*|__|`/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .trim();
}

// 一行里能当日期的写法:整行加粗(2026-11-04 的格式)、标题、Mintlify 的
// <Update label="…">。
function dateOfLine(line: string): string | null {
  const t = line.trim();
  const bold = /^\*\*([^*]+)\*\*$/.exec(t);
  if (bold) return parseChangelogDate(bold[1]);
  const heading = /^#{1,6}\s+(.+)$/.exec(t);
  if (heading) return parseChangelogDate(plain(heading[1]));
  const update = /^<Update\b[^>]*\blabel="([^"]+)"/.exec(t);
  if (update) return parseChangelogDate(update[1]);
  return null;
}

/**
 * Markdown 版变更日志 → 条目(页面顺序)。一条 = 一行日期 + 后面第一行非空
 * 文字作标题 + 到下一行日期为止的正文。
 */
export function parseChangelog(md: string): ChangelogEntry[] {
  const out: ChangelogEntry[] = [];
  let cur: { date: string; title: string | null; body: string[] } | null =
    null;
  const flush = () => {
    if (cur && cur.title) {
      out.push({
        date: cur.date,
        title: cur.title,
        text: cur.body.join("\n").trim(),
      });
    }
  };
  for (const line of md.split(/\r?\n/)) {
    const date = dateOfLine(line);
    if (date) {
      flush();
      cur = { date, title: null, body: [] };
      continue;
    }
    if (!cur) continue;
    if (cur.title === null) {
      const t = plain(line);
      if (t !== "" && !/^<\/?\w/.test(t)) cur.title = t;
      continue;
    }
    cur.body.push(line);
  }
  flush();
  return out;
}

// 和本站用到的接口有关的词。宽一点:漏报比多报一条提醒贵。PolyBolt 价格源这类
// 本站不用的产品,条目里一般不出现这些词。
const RELEVANT_RE = new RegExp(
  [
    "data[ -]api",
    "/v2/",
    "\\bv1\\b",
    "gamma",
    "/markets",
    "/events",
    "\\bclob\\b",
    "prices?[- ]history",
    "order ?book",
    "/book",
    "websocket",
    "ws-subscriptions",
    "leaderboard",
    "holders",
    "open interest",
    "resolution",
    "/positions",
    "/activity",
    "/trades",
    "user-pnl",
    "rate limit",
    "deprecat",
    "retire",
    "sunset",
    "breaking",
    "\\bpusd\\b",
  ].join("|"),
  "i",
);

export function isRelevantEntry(e: ChangelogEntry): boolean {
  return RELEVANT_RE.test(`${e.title}\n${e.text}`);
}

function ymdOf(sec: number): string {
  return new Date(sec * 1000).toISOString().slice(0, 10);
}

/**
 * 变更日志的发现:最新一条记 info;日期晚于 `seenThrough`、又在最近
 * `windowDays` 天里的新条目,和本站有关的记提醒,无关的记 info。一条都解析
 * 不出来记提醒:页面格式变了,金丝雀要跟着改。
 */
export function changelogFindings(
  entries: ChangelogEntry[],
  nowSec: number,
  seenThrough: string = CHANGELOG_SEEN_THROUGH,
  windowDays: number = CHANGELOG_WINDOW_DAYS,
): Finding[] {
  if (entries.length === 0) {
    return [
      {
        severity: "warn",
        code: "changelog_unparsed",
        message:
          "变更日志一条也没解析出来:页面格式可能变了,金丝雀的解析要跟着改",
      },
    ];
  }
  const out: Finding[] = [];
  const newest = entries.reduce((a, b) => (b.date > a.date ? b : a));
  out.push({
    severity: "info",
    code: "changelog_newest",
    message: `最新一条:${newest.date}「${newest.title}」`,
  });
  const cutoff = ymdOf(nowSec - windowDays * 86_400);
  const fresh = entries
    .filter((e) => e.date > seenThrough && e.date >= cutoff)
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  for (const e of fresh) {
    if (isRelevantEntry(e)) {
      out.push({
        severity: "warn",
        code: `changelog:${e.date}:${e.title.toLowerCase().slice(0, 60)}`,
        message: `新条目 ${e.date}「${e.title}」:提到了本站用到的接口,去读一下`,
      });
    } else {
      out.push({
        severity: "info",
        code: `changelog_other:${e.date}`,
        message: `新条目 ${e.date}「${e.title}」:看起来和本站无关`,
      });
    }
  }
  return out;
}

// ------------------------------------------------------------- 报告

const GROUP_LABEL: Record<ProbeGroup, string> = {
  "data-api": "Data API v2",
  gamma: "gamma",
  clob: "CLOB",
  chain: "Polygon RPC",
  docs: "官方变更日志",
  kalshi: "Kalshi",
  perps: "Polymarket 永续",
  sports: "Polymarket 比分推送",
  us: "Polymarket 美国站",
};

const STATUS_LABEL: Record<ProbeStatus, string> = {
  fail: "失败",
  warn: "提醒",
  pass: "通过",
  skip: "跳过",
};

const MAX_CELL_LEN = 240;

/**
 * 进 Markdown 表格和 issue 正文的一段文字:不能拆表(|)、不能 @ 到人、不能
 * 混进 HTML 或代码块,过长截断。上游的文字(变更日志标题、报错)都过这道。
 */
export function sanitizeInline(s: string): string {
  const t = s
    .replace(/[\r\n]+/g, " ")
    .replace(/\|/g, "/")
    .replace(/@/g, "＠")
    .replace(/[<>`]/g, "")
    .trim();
  return t.length > MAX_CELL_LEN ? `${t.slice(0, MAX_CELL_LEN - 1)}…` : t;
}

function utcStamp(ms: number): string {
  return `${new Date(ms).toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

export const FINGERPRINT_MARK = "canary-fingerprint";

/**
 * `sunset: <HTTP 日期>` 后面补一句离那天还有几天、或者已经过了几天:过了停用
 * 日期还在答的路由,随时可能关。读不出日期就原样返回。
 */
export function annotateNotice(notice: string, nowMs: number): string {
  const m = /^sunset:\s*(.+)$/i.exec(notice);
  if (!m) return notice;
  const at = Date.parse(m[1]);
  if (!Number.isFinite(at)) return notice;
  const days = Math.round((at - nowMs) / 86_400_000);
  const ymd = new Date(at).toISOString().slice(0, 10);
  return days < 0
    ? `${notice}(停用日期 ${ymd} 已过 ${-days} 天,随时可能关)`
    : `${notice}(离停用日期 ${ymd} 还有 ${days} 天)`;
}

/** 按路由汇总所有探针碰到的弃用提示:同一条提示常常好几个探针都碰到。 */
export function collectNotices(
  probes: ProbeResult[],
): Map<string, { notices: string[]; probes: number }> {
  const acc = new Map<string, { notices: Set<string>; probes: Set<string> }>();
  for (const p of probes) {
    for (const ex of p.exchanges) {
      if (ex.notices.length === 0) continue;
      const route = routeOf(ex.rawUrl);
      let a = acc.get(route);
      if (!a) {
        a = { notices: new Set(), probes: new Set() };
        acc.set(route, a);
      }
      for (const n of ex.notices) a.notices.add(n);
      a.probes.add(p.id);
    }
  }
  const out = new Map<string, { notices: string[]; probes: number }>();
  for (const route of [...acc.keys()].sort()) {
    const a = acc.get(route)!;
    out.set(route, { notices: [...a.notices], probes: a.probes.size });
  }
  return out;
}

/**
 * 报告的「停用登记」一节(下一轮脑暴 W10,lib/upstreamRoutes.ts):登记里要人看的行(公告了
 * 停用、本站还没完全迁走),响应头带弃用提示、登记里却标着现行的路由,这一轮碰到、登记里
 * 没有的路由。三样都没有就不出这一节。
 */
export function registryReport(
  run: Pick<CanaryRun, "probes" | "finishedAt">,
  notices: Map<string, { notices: string[]; probes: number }>,
): string[] {
  const nowSec = Math.floor(run.finishedAt / 1000);
  const out: string[] = [];
  for (const r of attentionRoutes()) {
    out.push(`- 要人看:${sanitizeInline(routeLine(r, nowSec))}`);
  }
  const unmarked = [...notices.keys()].filter(
    (route) => findRoute(route)?.state === "current",
  );
  for (const route of unmarked) {
    out.push(
      `- \`${route}\` 的响应头带弃用提示,登记里还标着现行:去 lib/upstreamRoutes.ts 改登记`,
    );
  }
  const seen = new Set<string>();
  for (const p of run.probes) {
    for (const ex of p.exchanges) {
      const route = routeOf(ex.rawUrl);
      if (!findRoute(route)) seen.add(route);
    }
  }
  for (const route of [...seen].sort()) {
    out.push(
      `- \`${sanitizeInline(route)}\` 这一轮碰到了,登记里没有:去 lib/upstreamRoutes.ts 加一行`,
    );
  }
  return out;
}

/** Markdown 报告:进 Actions 的运行摘要,也是 issue 的正文。 */
export function renderReport(run: CanaryRun): string {
  const status = canaryStatus(run.probes);
  const count = (s: ProbeStatus) =>
    run.probes.filter((p) => p.status === s).length;
  const headline =
    status === "pass"
      ? "全部通过"
      : status === "warn"
        ? `${count("warn")} 个探针有提醒`
        : `${count("fail")} 个探针失败`;
  const lines: string[] = [];
  lines.push(`## 上游契约金丝雀:${headline}`);
  lines.push("");
  lines.push(
    `运行于 ${utcStamp(run.startedAt)},用时 ${Math.round((run.finishedAt - run.startedAt) / 1000)} 秒,` +
      `${run.requests} 次上游请求,${run.probes.length} 个探针` +
      `(失败 ${count("fail")} · 提醒 ${count("warn")} · 通过 ${count("pass")} · 跳过 ${count("skip")})。`,
  );

  const label = (p: ProbeResult) =>
    `${GROUP_LABEL[p.group]} · ${sanitizeInline(p.label)}`;

  // 一个探针一行:同一个根因常常既有请求层的发现又有探针自己的后果说明
  // (「涨跌模拟单会停」),分成几行反而难读。失败的探针排前面,行内也是失败在前。
  const rank = (s: Severity | ProbeStatus) => (s === "fail" ? 0 : 1);
  const flagged = run.probes
    .filter((p) => p.status === "fail" || p.status === "warn")
    .sort((a, b) => rank(a.status) - rank(b.status));
  if (flagged.length > 0) {
    lines.push("");
    lines.push("### 要看的");
    lines.push("");
    lines.push("| 探针 | 级别 | 发现 |");
    lines.push("| --- | --- | --- |");
    for (const p of flagged) {
      const shown = p.findings
        .filter((f) => f.severity !== "info")
        .sort((a, b) => rank(a.severity) - rank(b.severity));
      // 弃用提示在下面按路由列一次;表里每个探针只说一句,免得同样三行抄七遍。
      const plain = shown
        .filter((f) => !f.code.startsWith(NOTICE_CODE_PREFIX))
        .map((f) => sanitizeInline(f.message));
      if (shown.some((f) => f.code.startsWith(NOTICE_CODE_PREFIX))) {
        plain.push("响应头带弃用提示(见下面「弃用提示」)");
      }
      lines.push(
        `| ${label(p)} | ${STATUS_LABEL[p.status]} | ${plain.join("<br>")} |`,
      );
    }
  }

  const notices = collectNotices(run.probes);
  if (notices.size > 0) {
    lines.push("");
    lines.push("### 弃用提示");
    lines.push("");
    for (const [route, n] of notices) {
      const text = n.notices
        .map((x) => sanitizeInline(annotateNotice(x, run.finishedAt)))
        .join(";");
      lines.push(`- \`${route}\`(${n.probes} 个探针碰到):${text}`);
    }
  }

  const reg = registryReport(run, notices);
  if (reg.length > 0) {
    lines.push("");
    lines.push("### 停用登记");
    lines.push("");
    for (const l of reg) lines.push(l);
  }

  const docs = run.probes.filter((p) => p.group === "docs");
  if (docs.length > 0) {
    lines.push("");
    lines.push("### 官方变更日志");
    lines.push("");
    for (const p of docs) {
      if (p.skipReason) lines.push(`- 没读:${sanitizeInline(p.skipReason)}`);
      for (const f of p.findings) {
        if (f.code === "retried") continue;
        lines.push(`- ${sanitizeInline(f.message)}`);
      }
    }
  }

  lines.push("");
  lines.push("<details><summary>全部探针</summary>");
  lines.push("");
  lines.push("| 探针 | 结果 | 请求 | 用时 | 说明 |");
  lines.push("| --- | --- | --- | --- | --- |");
  for (const p of run.probes) {
    const own = (sev: Severity) =>
      p.findings.find(
        (f) => f.severity === sev && !f.code.startsWith(NOTICE_CODE_PREFIX),
      )?.message;
    const note =
      p.skipReason ??
      own("fail") ??
      own("warn") ??
      (p.findings.some((f) => f.code.startsWith(NOTICE_CODE_PREFIX))
        ? "响应头带弃用提示"
        : null) ??
      own("info") ??
      "";
    lines.push(
      `| ${label(p)} | ${STATUS_LABEL[p.status]} | ${p.exchanges.length} | ${(p.ms / 1000).toFixed(1)} 秒 | ${sanitizeInline(note)} |`,
    );
  }
  lines.push("");
  lines.push("</details>");
  lines.push("");
  lines.push(
    "失败 = 本站某个取数函数现在读不动这条路由(非 2xx、抛错、字段或单位变了),页面、告警或战绩会跟着出错;" +
      "提醒 = 还读得动,但要人看一眼(弃用提示、变更日志新条目、数据停更、两个来源对不上)。" +
      "探针清单和每条的判定在 lib/upstreamCanaryProbes.ts。",
  );
  lines.push("");
  lines.push(`<!-- ${FINGERPRINT_MARK}: ${fingerprint(run.probes)} -->`);
  return lines.join("\n");
}

/**
 * 日志末尾的结论,一个探针一行(纯文本,不是 Markdown)。Actions 的日志里 JSON 明细有
 * 两三千行,报告排在它前面;只读得到日志尾巴的地方(接口的 tail、手机上的 Actions 页)
 * 翻不到报告,所以每个探针的结果和它说的话在最后再打一遍。失败的话排在前面;弃用响应头
 * 很长,这里只说一句有,原文在报告里。
 */
export function tailLines(run: CanaryRun): string[] {
  const count = (s: ProbeStatus) =>
    run.probes.filter((p) => p.status === s).length;
  const rank: Record<Severity, number> = { fail: 0, warn: 1, info: 2 };
  const lines = [
    `canary ${canaryStatus(run.probes)}: ${run.probes.length} probes ` +
      `(fail ${count("fail")} · warn ${count("warn")} · pass ${count("pass")} · skip ${count("skip")}), ` +
      `${run.requests} requests`,
  ];
  for (const p of run.probes) {
    const said: string[] = [];
    if (p.skipReason) said.push(p.skipReason);
    const own = p.findings
      .filter((f) => !f.code.startsWith(NOTICE_CODE_PREFIX))
      .sort((a, b) => rank[a.severity] - rank[b.severity]);
    for (const f of own) {
      said.push(f.severity === "info" ? f.message : `[${f.severity}] ${f.message}`);
    }
    if (p.findings.some((f) => f.code.startsWith(NOTICE_CODE_PREFIX))) {
      said.push("响应头带弃用提示");
    }
    lines.push(
      `${p.status.padEnd(4)} ${p.id} · ${said.map(sanitizeInline).join("; ") || "—"}`,
    );
  }
  return lines;
}

/** 机器可读的报告(去掉 firstRow 这种大块,留判定需要的)。 */
export function reportJson(run: CanaryRun): unknown {
  return {
    status: canaryStatus(run.probes),
    fingerprint: fingerprint(run.probes),
    startedAt: new Date(run.startedAt).toISOString(),
    finishedAt: new Date(run.finishedAt).toISOString(),
    requests: run.requests,
    probes: run.probes.map((p) => ({
      id: p.id,
      group: p.group,
      label: p.label,
      status: p.status,
      ms: p.ms,
      skipReason: p.skipReason,
      findings: p.findings,
      exchanges: p.exchanges.map((e) => ({
        method: e.method,
        url: e.url,
        status: e.status,
        error: e.error,
        ms: e.ms,
        notices: e.notices,
        rawRows: e.rawRows,
        keys: e.firstRow ? Object.keys(e.firstRow) : null,
      })),
    })),
  };
}
