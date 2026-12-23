import type { DB } from "./db";
import { parseTrackable, SETTLE_MARGIN_SEC } from "./alertOutcomes";
import { dataApiV2PageUrl, readV2Page } from "./dataApiV2";
import { fetchWithRetry } from "./fetchWithRetry";
import { mapLimit } from "./mapLimit";
import {
  consensusFoldKey,
  directionVerdict,
  OUTCOME_EPSILON,
  summarizeOutcomes,
  type DirectionVerdict,
  type SummaryAlert,
  type SummaryOutcome,
} from "./outcomeStats";
import { PRICE_AT_WINDOW_SEC } from "./priceHistory";
import { parseFineRows, type FinePoint } from "./priceHistoryV2";

// markout 价格源并排核对(第二轮 U17,2026-11-05)。**只出报告。**
//
// 本站发布的 markout 全是 CLOB /prices-history 取的价(lib/priceHistory fetchPriceAt:目标
// 时刻前后各 30 分钟、约 10 分钟一根,取离目标最近的点):
//   - 告警成绩的 10 分钟 / 1 小时 / 24 小时市价(alert_outcomes.price_10m / 1h / 24h)——
//     /alerts 验证条的方向命中率、钱包页的价格影响、机器人市场卡都读它们;
//   - 跟单仓的形成价(只取目标时刻及以前的点,防前视)和形成后 30 分钟 / 2 小时市价
//     (follow_positions.formation_price / markout_30m / markout_2h)——/follow 的延迟成本和
//     markout 读它们。
// Polymarket 9-04 公告由 /v2/prices-history 取代 CLOB 的这个接口,没给停用日。哪天要换,先得
// 知道同一个读数两边差多少、会不会改判定 —— 这就是这份报告。
//
// 2026-12-11 CLOB 的价格历史下线(410),lib/priceHistory 按同一条规矩改从 v2 取(7 天内同样是
// 1 分钟网格)。那以后存下的读数和这里重算的同源,按理全部「一致」;报告的意义只剩之前的读数。
//
// 本站这一边**不重新问 CLOB**,用的是当时存下的读数,因为要比的是已经发布出去的那个数。
// v2 这一边按同一条规矩重算:同样的 ±30 分钟窗口、同样取离目标最近的点(形成价同样只取
// 目标时刻及以前的点),网格是 1 分钟。v2 的 1 分钟数据只留约 7 天 22 小时,窗口起点早于
// 7 天前的读数就核对不了(报告里单独数);一个读数问到了就不再问 —— 历史价格不会变。
//
// 引擎每 10 分钟一轮(worker/embeddedEngine.ts),每轮最多 100 条(告警或跟单仓,跟单仓在前,
// 新的在前),一条里到点的几个读数窗口相邻就并成一个请求,请求之间至少隔 150 毫秒。窗口收齐(目标时刻 + 30 分钟)
// 再过 5 分钟才问;查询失败的 1 小时后重试,问满 4 次不再问。行留 90 天,报告也只看
// 最近 90 天。
//
// 分格在出报告时现算(本站那一格可能后来才补上:告警的空读数每 6 小时重试一次):
//   - 一致:两边差不到半分(0.005,与命中率的平推死区同一个数);
//   - 网格差:不一致,但本站的值落在 v2 目标时刻前后 5 分钟的价格区间里(CLOB 约 10 分钟
//     一根,离目标最近的一根最多差 5 分钟;只取以前的点时最多早 10 分钟);
//   - 时点差:落在 v2 前后 30 分钟的价格区间里(CLOB 那边点稀,取到了更远的点);
//   - 对不上:v2 在整个窗口里都没到过本站这个价;
//   - v2 没数据、本站没取到(问过 CLOB、窗口里没有点;只有告警记得问没问过)。
//
// 不写任何成绩、战绩、告警或跟单表,只写自己的 markout_crosscheck(上游答复的缓存,删了
// 引擎会重查 —— 只要还在 v2 的保留期里)。换不换价格源由人看了报告再定(规划里的关口二)。

export const MARKOUT_RULES = {
  version: 1,
  /** 引擎多久跑一轮(分钟)。 */
  tickMin: 10,
  /** 一轮最多核对几条(告警或跟单仓);一条最多三个请求。 */
  perRound: 100,
  concurrency: 3,
  /**
   * 真去问 v2 时,相邻两次请求的开始至少隔这么久(几路并发合计):每 10 秒最多约 66 次。
   * /v2/prices-history 的限流按 200 次 / 10 秒算(lib/priceHistoryV2 的记录),复盘图也走
   * 这条路由,给它留出大半。
   */
  minGapMs: 150,
  /** 两边差不到这么多算一致:与命中率的平推死区同一个数(OUTCOME_EPSILON)。 */
  agreeEps: OUTCOME_EPSILON,
  /** 取点窗口:目标时刻前后各这么多秒,与 fetchPriceAt 同一个数。 */
  windowSec: PRICE_AT_WINDOW_SEC,
  /** CLOB 约 10 分钟一根:离目标最近的一根最多差 5 分钟。 */
  gridSec: 300,
  /** 只取以前的点(形成价)时,最近的一根最多早 10 分钟。 */
  gridBeforeSec: 600,
  /** 窗口收齐后再等这么久才问,最后一分钟的网格行落定。 */
  settleSec: 300,
  /** v2 的 1 分钟网格保留期(实测约 7 天 22 小时),留余量只认 7 天。 */
  retentionSec: 7 * 86_400,
  bucketSec: 60,
  /** 查询失败的,多久以后重试。 */
  retrySec: 3600,
  /** 问满几次不再问。 */
  maxAttempts: 4,
  /** 行留多久;报告也只看目标时刻在这段时间里的读数。 */
  keepSec: 90 * 86_400,
  /** 报告里每张清单最多列几行。 */
  listLimit: 50,
  /** /follow 的 markout 着色死区:±0.5 分以内记平。 */
  toneDeadCents: 0.5,
} as const;

export const MARKOUT_RUN_KEY = "markout_crosscheck_run";

export type AlertMark = "10m" | "1h" | "24h";
export type PositionMark = "formation" | "30m" | "2h";
export type MarkKey = AlertMark | PositionMark;
export type ItemKind = "alert" | "position";

export const ALERT_MARKS: readonly AlertMark[] = ["10m", "1h", "24h"];
export const POSITION_MARKS: readonly PositionMark[] = [
  "formation",
  "30m",
  "2h",
];
export const MARK_ORDER: readonly MarkKey[] = [
  ...ALERT_MARKS,
  ...POSITION_MARKS,
];

/**
 * 每个读数离起点多少秒、是不是只取目标时刻及以前的点。告警的三个与 lib/alertOutcomes
 * 同一组数;跟单仓的与 lib/follow 的 markout 回填同一组数(形成价 atOrBefore)。
 */
export const MARK_SPECS: Record<
  MarkKey,
  { delta: number; atOrBefore: boolean }
> = {
  "10m": { delta: 600, atOrBefore: false },
  "1h": { delta: 3600, atOrBefore: false },
  "24h": { delta: 86_400, atOrBefore: false },
  formation: { delta: 0, atOrBefore: true },
  "30m": { delta: 1800, atOrBefore: false },
  "2h": { delta: 7200, atOrBefore: false },
};

export interface Span {
  lo: number;
  hi: number;
}

/** 取点窗口(含两端):±30 分钟;只取以前的点时到目标时刻为止。 */
export function markWindow(mark: MarkKey, targetTs: number): Span {
  const w = MARKOUT_RULES.windowSec;
  return MARK_SPECS[mark].atOrBefore
    ? { lo: targetTs - w, hi: targetTs }
    : { lo: targetTs - w, hi: targetTs + w };
}

/** 网格区间:CLOB 离目标最近的那一根可能落在的范围。 */
export function gridWindow(mark: MarkKey, targetTs: number): Span {
  return MARK_SPECS[mark].atOrBefore
    ? { lo: targetTs - MARKOUT_RULES.gridBeforeSec, hi: targetTs }
    : {
        lo: targetTs - MARKOUT_RULES.gridSec,
        hi: targetTs + MARKOUT_RULES.gridSec,
      };
}

/** 窗口起点还在 v2 的 1 分钟保留期里。 */
export const inReach = (
  mark: MarkKey,
  targetTs: number,
  nowSec: number,
): boolean =>
  markWindow(mark, targetTs).lo >= nowSec - MARKOUT_RULES.retentionSec;

/** 窗口收齐、可以问了。 */
export const isDue = (
  mark: MarkKey,
  targetTs: number,
  nowSec: number,
): boolean => nowSec >= markWindow(mark, targetTs).hi + MARKOUT_RULES.settleSec;

// ---------------------------------------------------------------- v2 这一边

export interface MarkReading {
  /** 按本站同一条规矩取的点;窗口里一个点都没有是 null。 */
  v2Price: number | null;
  v2Ts: number | null;
  /** v2 在网格区间(前后 5 分钟)里的最低、最高价。 */
  nearLo: number | null;
  nearHi: number | null;
  /** v2 在整个窗口(前后 30 分钟)里的最低、最高价。 */
  winLo: number | null;
  winHi: number | null;
  /** 窗口里的点数。 */
  points: number;
}

/**
 * 从一段 v2 的点(旧的在前)里,按本站同一条规矩取一个读数:离目标最近的点,一样近取
 * 早的(与 fetchPriceAt 的循环同一个结果);只取以前的点时取目标时刻及以前最晚的点。
 * 外加两段价格区间,出报告时判网格差、时点差用。
 */
export function readMark(
  points: FinePoint[],
  mark: MarkKey,
  targetTs: number,
): MarkReading {
  const win = markWindow(mark, targetTs);
  const grid = gridWindow(mark, targetTs);
  const atOrBefore = MARK_SPECS[mark].atOrBefore;
  let best: FinePoint | null = null;
  let nearLo: number | null = null;
  let nearHi: number | null = null;
  let winLo: number | null = null;
  let winHi: number | null = null;
  let n = 0;
  for (const pt of points) {
    if (pt.t < win.lo || pt.t > win.hi) continue;
    n++;
    winLo = winLo == null ? pt.p : Math.min(winLo, pt.p);
    winHi = winHi == null ? pt.p : Math.max(winHi, pt.p);
    if (pt.t >= grid.lo && pt.t <= grid.hi) {
      nearLo = nearLo == null ? pt.p : Math.min(nearLo, pt.p);
      nearHi = nearHi == null ? pt.p : Math.max(nearHi, pt.p);
    }
    if (atOrBefore) {
      // 窗口止于目标时刻,窗口里的点都不晚于它:取最晚的。
      if (!best || pt.t > best.t) best = pt;
    } else if (
      !best ||
      Math.abs(pt.t - targetTs) < Math.abs(best.t - targetTs)
    ) {
      best = pt;
    }
  }
  return {
    v2Price: best ? best.p : null,
    v2Ts: best ? best.t : null,
    nearLo,
    nearHi,
    winLo,
    winHi,
    points: n,
  };
}

/** 一次请求:[start, end)(end 不含,都对齐到整分钟)和它覆盖的读数。 */
export interface PlannedRequest<M extends { mark: MarkKey; targetTs: number }> {
  start: number;
  end: number;
  marks: M[];
}

/** 一条里到点的几个读数:窗口重叠或相邻(差不到一分钟)的并成一次请求。 */
export function planRequests<M extends { mark: MarkKey; targetTs: number }>(
  marks: M[],
): PlannedRequest<M>[] {
  const step = MARKOUT_RULES.bucketSec;
  const spans = marks
    .map((m) => ({ m, ...markWindow(m.mark, m.targetTs) }))
    .sort((a, b) => a.lo - b.lo);
  const out: PlannedRequest<M>[] = [];
  for (const s of spans) {
    const start = Math.floor(s.lo / step) * step;
    // end 不含:向上对齐到整分钟,窗口最后一秒所在的那一分钟也在里面。
    const end = Math.ceil((s.hi + 1) / step) * step;
    const last = out[out.length - 1];
    if (last && start <= last.end) {
      last.end = Math.max(last.end, end);
      last.marks.push(s.m);
    } else {
      out.push({ start, end, marks: [s.m] });
    }
  }
  return out;
}

const UA = { "User-Agent": "polymarket-whalewatch" };
const MAX_PAGES = 3;

type Fetcher = (url: string) => Promise<Response>;

const defaultFetcher: Fetcher = (url) =>
  fetchWithRetry(url, {
    attempts: 2,
    timeoutMs: 12_000,
    headers: UA,
    label: "markoutCrosscheck",
  });

/**
 * 把请求排开:相邻两次调用的开始至少隔 gapMs(几路并发合计,按调用的先后排队)。
 * 引擎只拿它包真的上游;测试注入的 fetchWindow 不经过它。
 */
export function spaced<A extends unknown[], T>(
  fn: (...args: A) => Promise<T>,
  gapMs: number,
  clock: () => number = Date.now,
): (...args: A) => Promise<T> {
  let nextAt = 0;
  return async (...args: A) => {
    const now = clock();
    const at = Math.max(now, nextAt);
    nextAt = at + gapMs;
    if (at > now) await new Promise((r) => setTimeout(r, at - now));
    return fn(...args);
  };
}

/**
 * 一个 token 在 [start, end) 的 1 分钟网格(旧的在前)。上游非 2xx 抛错;没有点给空数组。
 * resolution_seconds = 0 的那种单笔成交点夹在网格之间、含义没核实过(lib/priceHistoryV2
 * 同一条纪律),不要。窗口最长两个小时,一页(最多 10000 行)装得下;万一说还有下一页,
 * 照 v2 的通用规矩跟 cursor,最多三页。
 */
export async function fetchV2Window(
  tokenId: string,
  start: number,
  end: number,
  fetcher: Fetcher = defaultFetcher,
): Promise<FinePoint[]> {
  const filters = {
    token_id: tokenId,
    start,
    end,
    bucket_seconds: MARKOUT_RULES.bucketSec,
  };
  const out: FinePoint[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < MAX_PAGES; page++) {
    const res = await fetcher(
      dataApiV2PageUrl("/prices-history", filters, 10_000, cursor),
    );
    if (!res.ok) throw new Error(`prices-history ${res.status}`);
    const { rows, nextCursor } = readV2Page(await res.json());
    for (const r of parseFineRows(rows)) {
      if (r.rps === 0) continue;
      out.push({ t: r.t, p: r.p });
    }
    if (nextCursor == null) return out.sort((a, b) => a.t - b.t);
    if (nextCursor === cursor) break; // 卡住的 cursor 会一直转
    cursor = nextCursor;
  }
  // 页数用完或 cursor 卡住:这一段不完整,当没问到(1 小时后重试),不拿半截去比。
  throw new Error("prices-history: paging did not finish");
}

// ---------------------------------------------------------------- 本站这一边

export interface LocalMark {
  mark: MarkKey;
  targetTs: number;
  /** 本站存下的读数;null = 问过 CLOB、窗口里没有点(只收告警的)。 */
  stored: number | null;
}

export interface LocalItem {
  kind: ItemKind;
  id: number;
  asset: string;
  conditionId: string | null;
  title: string | null;
  outcome: string | null;
  /** 告警类型(large / smart / consensus / cohort);跟单仓是 null。 */
  type: string | null;
  side: "BUY" | "SELL";
  /** 判方向用的进场价:告警是成交价(共识、同批是加权均价),跟单仓是进场价。 */
  entry: number | null;
  /** 告警的成交时刻(共识是最后一笔),跟单仓的形成时刻。 */
  ts: number;
  /** 折叠同一信号的升级行时比先后(/alerts 验证条同一条规矩)。 */
  createdAt: number;
  foldKey: string | null;
  marks: LocalMark[];
}

interface AlertDbRow {
  id: number;
  type: string | null;
  dedupKey: string | null;
  payload: string | null;
  createdAt: number | null;
  title: unknown;
  outcome: unknown;
  p10: number | null;
  p1h: number | null;
  p24: number | null;
  checkedAt: number | null;
}

interface PositionDbRow {
  id: number;
  asset: string;
  conditionId: string | null;
  title: string | null;
  outcome: string | null;
  entry: number | null;
  entryTs: number | null;
  formationTs: number;
  fp: number | null;
  m30: number | null;
  m2h: number | null;
}

const str = (v: unknown): string | null =>
  typeof v === "string" && v !== "" ? v : null;
const num = (v: number | null): number | null =>
  v != null && Number.isFinite(v) ? v : null;

/**
 * 本站发布过的 markout 读数(只读本地表)。sinceSec 给了只看那以后的告警和跟单仓(引擎用,
 * 只要还够得着 v2 的);不给看全部(报告用,再按 keepSec 截)。
 *
 * 告警:成绩行里存了价的读数,加上问过 CLOB、没取到的(alert_outcomes.checked_at 已经过了
 * 这个读数的到点时刻 —— lib/alertOutcomes 判「问没问过」的同一条)。跟单仓:只收存了价的。
 */
export function loadLocalItems(db: DB, sinceSec: number | null): LocalItem[] {
  const items: LocalItem[] = [];
  const alertRows = db
    .prepare(
      `SELECT a.id AS id, a.type AS type, a.dedup_key AS dedupKey, a.payload AS payload,
              a.created_at AS createdAt,
              CASE WHEN json_valid(a.payload) THEN json_extract(a.payload, '$.title') END AS title,
              CASE WHEN json_valid(a.payload) THEN json_extract(a.payload, '$.outcome') END AS outcome,
              ao.price_10m AS p10, ao.price_1h AS p1h, ao.price_24h AS p24, ao.checked_at AS checkedAt
         FROM alert_outcomes ao JOIN alerts a ON a.id = ao.alert_id
        ${sinceSec == null ? "" : "WHERE a.created_at >= ?"}`,
    )
    .all(...(sinceSec == null ? [] : [sinceSec])) as AlertDbRow[];
  for (const r of alertRows) {
    const p = parseTrackable(r.type, r.payload);
    if (!p || !Number.isFinite(p.timestamp) || p.asset === "") continue;
    const marks: LocalMark[] = [];
    const stored: Record<AlertMark, number | null> = {
      "10m": num(r.p10),
      "1h": num(r.p1h),
      "24h": num(r.p24),
    };
    for (const mark of ALERT_MARKS) {
      const targetTs = p.timestamp + MARK_SPECS[mark].delta;
      const asked =
        r.checkedAt != null && r.checkedAt >= targetTs + SETTLE_MARGIN_SEC;
      if (stored[mark] != null || asked) {
        marks.push({ mark, targetTs, stored: stored[mark] });
      }
    }
    if (marks.length === 0) continue;
    const group = r.type === "consensus" || r.type === "cohort";
    items.push({
      kind: "alert",
      id: r.id,
      asset: p.asset,
      conditionId: p.conditionId.toLowerCase(),
      title: str(r.title),
      outcome: str(r.outcome),
      type: r.type,
      side: p.side,
      entry: p.price,
      ts: p.timestamp,
      createdAt: r.createdAt ?? p.timestamp,
      foldKey: group ? consensusFoldKey(r.dedupKey) : null,
      marks,
    });
  }

  const posRows = db
    .prepare(
      `SELECT id, asset, condition_id AS conditionId, title, outcome, entry_price AS entry,
              entry_ts AS entryTs, formation_ts AS formationTs, formation_price AS fp,
              markout_30m AS m30, markout_2h AS m2h
         FROM follow_positions
        WHERE formation_ts IS NOT NULL AND asset IS NOT NULL AND asset != ''
        ${sinceSec == null ? "" : "AND formation_ts >= ?"}`,
    )
    .all(...(sinceSec == null ? [] : [sinceSec])) as PositionDbRow[];
  for (const r of posRows) {
    const marks: LocalMark[] = [];
    const stored: Record<PositionMark, number | null> = {
      formation: num(r.fp),
      "30m": num(r.m30),
      "2h": num(r.m2h),
    };
    for (const mark of POSITION_MARKS) {
      if (stored[mark] == null) continue;
      marks.push({
        mark,
        targetTs: r.formationTs + MARK_SPECS[mark].delta,
        stored: stored[mark],
      });
    }
    if (marks.length === 0) continue;
    items.push({
      kind: "position",
      id: r.id,
      asset: r.asset,
      conditionId: r.conditionId?.toLowerCase() ?? null,
      title: r.title,
      outcome: r.outcome,
      type: null,
      side: "BUY",
      entry: num(r.entry),
      ts: r.formationTs,
      createdAt: r.entryTs ?? r.formationTs,
      foldKey: null,
      marks,
    });
  }
  return items;
}

// ---------------------------------------------------------------- 核对表

export interface CheckRow extends MarkReading {
  kind: ItemKind;
  refId: number;
  mark: MarkKey;
  targetTs: number;
  attempts: number;
  checkedAt: number;
  error: string | null;
}

export const checkKey = (kind: ItemKind, refId: number, mark: MarkKey) =>
  `${kind}:${refId}:${mark}`;

interface CheckDbRow {
  kind: string;
  ref_id: number;
  mark: string;
  target_ts: number;
  v2_price: number | null;
  v2_ts: number | null;
  near_lo: number | null;
  near_hi: number | null;
  win_lo: number | null;
  win_hi: number | null;
  points: number;
  attempts: number;
  checked_at: number;
  error: string | null;
}

const isMark = (m: string): m is MarkKey =>
  (MARK_ORDER as readonly string[]).includes(m);

/** 核对表(目标时刻不早于 sinceSec 的;不给读全部)。认不出的行跳过。 */
export function loadCheckRows(
  db: DB,
  sinceSec: number | null,
): Map<string, CheckRow> {
  const rows = db
    .prepare(
      `SELECT * FROM markout_crosscheck ${sinceSec == null ? "" : "WHERE target_ts >= ?"}`,
    )
    .all(...(sinceSec == null ? [] : [sinceSec])) as CheckDbRow[];
  const out = new Map<string, CheckRow>();
  for (const r of rows) {
    if ((r.kind !== "alert" && r.kind !== "position") || !isMark(r.mark)) {
      continue;
    }
    out.set(checkKey(r.kind, r.ref_id, r.mark), {
      kind: r.kind,
      refId: r.ref_id,
      mark: r.mark,
      targetTs: r.target_ts,
      v2Price: r.v2_price,
      v2Ts: r.v2_ts,
      nearLo: r.near_lo,
      nearHi: r.near_hi,
      winLo: r.win_lo,
      winHi: r.win_hi,
      points: r.points,
      attempts: r.attempts,
      checkedAt: r.checked_at,
      error: r.error,
    });
  }
  return out;
}

export interface DueItem {
  item: LocalItem;
  marks: LocalMark[];
  /** 这一条到点的全是重试(上次没问到的)。 */
  retry: boolean;
}

/**
 * 到点该问的:窗口收齐、起点还在 v2 的保留期里、没问过(或上次失败、过了 1 小时、
 * 还没问满 4 次)。跟单仓在前(条数少,/follow 的数全靠它们),然后新的在前;全是重试的
 * 排在最后。
 */
export function pickDue(
  items: LocalItem[],
  rows: Map<string, CheckRow>,
  nowSec: number,
): DueItem[] {
  const R = MARKOUT_RULES;
  const out: DueItem[] = [];
  for (const item of items) {
    const marks: LocalMark[] = [];
    let fresh = 0;
    for (const m of item.marks) {
      if (!isDue(m.mark, m.targetTs, nowSec)) continue;
      if (!inReach(m.mark, m.targetTs, nowSec)) continue;
      const row = rows.get(checkKey(item.kind, item.id, m.mark));
      if (row) {
        if (row.error == null) continue; // 问到了就不再问:历史价格不会变
        if (row.attempts >= R.maxAttempts) continue;
        if (nowSec - row.checkedAt < R.retrySec) continue;
      } else {
        fresh++;
      }
      marks.push(m);
    }
    if (marks.length > 0) out.push({ item, marks, retry: fresh === 0 });
  }
  const kindRank = (k: ItemKind) => (k === "position" ? 0 : 1);
  return out.sort(
    (a, b) =>
      Number(a.retry) - Number(b.retry) ||
      kindRank(a.item.kind) - kindRank(b.item.kind) ||
      b.item.ts - a.item.ts ||
      b.item.id - a.item.id,
  );
}

// ---------------------------------------------------------------- 引擎一轮

export interface MarkoutRun {
  startedAt: number;
  finishedAt: number;
  /** 范围里的条数:告警和跟单仓里还有读数够得着 v2 的。 */
  population: number;
  /** 这一轮到点该问的条数。 */
  due: number;
  checked: number;
  requests: number;
  /** 没问到的请求。 */
  failed: number;
  firstError: string | null;
}

export interface MarkoutDeps {
  nowSec?: number;
  perRound?: number;
  fetchWindow?: (
    tokenId: string,
    start: number,
    end: number,
  ) => Promise<FinePoint[]>;
}

/** 引擎一轮:挑到点的告警和跟单仓,问 v2,存下读数;再删掉 90 天前的行。 */
export async function runMarkoutCrosscheck(
  db: DB,
  deps: MarkoutDeps = {},
): Promise<MarkoutRun> {
  const R = MARKOUT_RULES;
  const startedAt = deps.nowSec ?? Math.floor(Date.now() / 1000);
  // 告警按入库时刻粗筛:成交时刻不晚于入库,24 小时那个读数的窗口最晚在成交后一天多,
  // 多留两天余量,够得着 v2 的都在里面。
  const since = startedAt - R.retentionSec - 2 * 86_400;
  const items = loadLocalItems(db, since);
  const rows = loadCheckRows(db, since - 86_400);
  const allDue = pickDue(items, rows, startedAt);
  const picked = allDue.slice(0, deps.perRound ?? R.perRound);
  const run: MarkoutRun = {
    startedAt,
    finishedAt: startedAt,
    population: items.filter((it) =>
      it.marks.some((m) => inReach(m.mark, m.targetTs, startedAt)),
    ).length,
    due: allDue.length,
    checked: picked.length,
    requests: 0,
    failed: 0,
    firstError: null,
  };

  const fetchWindow =
    deps.fetchWindow ??
    spaced(
      (token: string, start: number, end: number) =>
        fetchV2Window(token, start, end),
      R.minGapMs,
    );
  const results: {
    item: LocalItem;
    m: LocalMark;
    reading: MarkReading | null;
    error: string | null;
  }[] = [];
  await mapLimit(picked, R.concurrency, async (d) => {
    for (const req of planRequests(d.marks)) {
      run.requests++;
      try {
        const pts = await fetchWindow(d.item.asset, req.start, req.end);
        for (const m of req.marks) {
          results.push({
            item: d.item,
            m,
            reading: readMark(pts, m.mark, m.targetTs),
            error: null,
          });
        }
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        run.failed++;
        run.firstError ??= msg;
        for (const m of req.marks) {
          results.push({ item: d.item, m, reading: null, error: msg });
        }
      }
    }
  });

  const nowSec = deps.nowSec ?? Math.floor(Date.now() / 1000);
  const upsert = db.prepare(
    `INSERT INTO markout_crosscheck (kind, ref_id, mark, target_ts, v2_price, v2_ts, near_lo, near_hi, win_lo, win_hi, points, attempts, checked_at, error)
     VALUES (@kind, @refId, @mark, @targetTs, @v2Price, @v2Ts, @nearLo, @nearHi, @winLo, @winHi, @points, 1, @checkedAt, @error)
     ON CONFLICT(kind, ref_id, mark) DO UPDATE SET
       target_ts = excluded.target_ts, v2_price = excluded.v2_price, v2_ts = excluded.v2_ts,
       near_lo = excluded.near_lo, near_hi = excluded.near_hi,
       win_lo = excluded.win_lo, win_hi = excluded.win_hi, points = excluded.points,
       attempts = markout_crosscheck.attempts + 1,
       checked_at = excluded.checked_at, error = excluded.error`,
  );
  db.transaction(() => {
    for (const r of results) {
      upsert.run({
        kind: r.item.kind,
        refId: r.item.id,
        mark: r.m.mark,
        targetTs: r.m.targetTs,
        v2Price: r.reading?.v2Price ?? null,
        v2Ts: r.reading?.v2Ts ?? null,
        nearLo: r.reading?.nearLo ?? null,
        nearHi: r.reading?.nearHi ?? null,
        winLo: r.reading?.winLo ?? null,
        winHi: r.reading?.winHi ?? null,
        points: r.reading?.points ?? 0,
        checkedAt: nowSec,
        error: r.error,
      });
    }
    db.prepare("DELETE FROM markout_crosscheck WHERE target_ts < ?").run(
      nowSec - R.keepSec,
    );
  })();

  run.finishedAt = nowSec;
  db.prepare("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)").run(
    MARKOUT_RUN_KEY,
    JSON.stringify(run),
  );
  return run;
}

export function readMarkoutRun(db: DB): MarkoutRun | null {
  const row = db
    .prepare("SELECT value FROM config WHERE key = ?")
    .get(MARKOUT_RUN_KEY) as { value: string } | undefined;
  if (!row) return null;
  try {
    const r = JSON.parse(row.value) as Partial<MarkoutRun>;
    if (typeof r.startedAt !== "number" || typeof r.finishedAt !== "number") {
      return null;
    }
    const n = (v: unknown) => (typeof v === "number" ? v : 0);
    return {
      startedAt: r.startedAt,
      finishedAt: r.finishedAt,
      population: n(r.population),
      due: n(r.due),
      checked: n(r.checked),
      requests: n(r.requests),
      failed: n(r.failed),
      firstError: typeof r.firstError === "string" ? r.firstError : null,
    };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- 报告

/** 一个读数落在哪一格。 */
export type MarkBucket =
  | "agree"
  | "grid"
  | "timing"
  | "differ"
  | "v2_empty"
  | "gap_v2_has"
  | "gap_both"
  | "error"
  | "unchecked"
  | "too_old";

export const BUCKETS: readonly MarkBucket[] = [
  "agree",
  "grid",
  "timing",
  "differ",
  "v2_empty",
  "gap_v2_has",
  "gap_both",
  "error",
  "unchecked",
  "too_old",
];

/** 拿去比了的格(两边都有值)。 */
export const COMPARED_BUCKETS: readonly MarkBucket[] = [
  "agree",
  "grid",
  "timing",
  "differ",
];

/** 判定:告警是方向(命中 / 落空 / 平推);跟单仓 2 小时 markout 是涨、平、跌。 */
export type Verdict = DirectionVerdict | "up" | "flat" | "down";

export interface MarkLine {
  kind: ItemKind;
  refId: number;
  mark: MarkKey;
  title: string | null;
  outcome: string | null;
  type: string | null;
  side: "BUY" | "SELL";
  entry: number | null;
  targetTs: number;
  /** 本站存下的(CLOB)。 */
  stored: number | null;
  v2: number | null;
  v2Ts: number | null;
  nearLo: number | null;
  nearHi: number | null;
  winLo: number | null;
  winHi: number | null;
  points: number;
  bucket: MarkBucket;
  /** v2 − 本站;两边都有值才有。 */
  diff: number | null;
  verdictStored: Verdict | null;
  verdictV2: Verdict | null;
  checkedAt: number | null;
  error: string | null;
}

export interface DiffStats {
  n: number;
  /** |v2 − 本站| 的中位数、90% 分位、最大(价格单位,0–1)。 */
  medianAbs: number | null;
  p90Abs: number | null;
  maxAbs: number | null;
  /** v2 − 本站的平均值:正数是 v2 普遍偏高。 */
  meanSigned: number | null;
}

export interface HitTally {
  hits: number;
  total: number;
}

export interface HitCompare {
  mark: AlertMark;
  /** 两边都有读数的告警条数(没折叠)。 */
  compared: number;
  /** /alerts 验证条同一套算法(升级行折叠、平推不进分母),两边各算一遍。 */
  stored: HitTally;
  v2: HitTally;
  /** 命中、落空翻过来的条数(没折叠)。 */
  flips: number;
  /** 一边平推、另一边不是的条数。 */
  pushChanges: number;
}

export interface MeanCompare {
  n: number;
  /** 价格单位(0–1);×100 是分。 */
  stored: number | null;
  v2: number | null;
}

export interface FollowCompare {
  /** 延迟成本 = 进场价 − 形成价(/follow 的均延迟成本)。 */
  delay: MeanCompare;
  /** 形成后 2 小时 markout = 2 小时市价 − 形成价(/follow 的 markout 列)。 */
  markout2h: MeanCompare & { toneChanges: number };
}

export interface MarkoutReport {
  generatedAt: number;
  run: MarkoutRun | null;
  rules: typeof MARKOUT_RULES;
  population: {
    /** 最近 90 天里有已发布读数的告警(成绩行读得出的)。 */
    alerts: number;
    /** 其中存了价的读数。 */
    alertMarks: number;
    /** 问过 CLOB、没取到的读数。 */
    alertGaps: number;
    positions: number;
    positionMarks: number;
  };
  /** 每个读数(10 分钟、1 小时……)各格的个数。 */
  buckets: Record<MarkKey, Record<MarkBucket, number>>;
  diffs: Record<MarkKey, DiffStats>;
  hitRates: HitCompare[];
  follow: FollowCompare;
  /** 对不上的(v2 在窗口里没到过本站这个价),差得多的在前。 */
  differ: MarkLine[];
  /** 差半分以上、但网格或时点能解释的,差得多的在前。 */
  explained: MarkLine[];
  /** 按 v2 算判定会变的(告警方向、跟单仓 2 小时涨跌),新的在前。 */
  verdictChanges: MarkLine[];
  verdictChangeCount: { alerts: number; positions: number };
  /** 本站有值、v2 窗口里没有点的,新的在前。 */
  v2Empty: MarkLine[];
  /** 本站没取到、v2 有的,新的在前。 */
  gapV2Has: MarkLine[];
  declarations: string[];
}

/** 一个读数落在哪一格:出报告时拿本站现在存的值和 v2 的读数比。 */
export function classify(
  stored: number | null,
  row: CheckRow | undefined,
  reachable: boolean,
): MarkBucket {
  if (!row) return reachable ? "unchecked" : "too_old";
  if (row.error != null) return "error";
  if (stored == null) return row.v2Price == null ? "gap_both" : "gap_v2_has";
  if (row.v2Price == null) return "v2_empty";
  const eps = MARKOUT_RULES.agreeEps;
  if (Math.abs(row.v2Price - stored) < eps) return "agree";
  const inside = (lo: number | null, hi: number | null) =>
    lo != null && hi != null && stored >= lo - eps && stored <= hi + eps;
  if (inside(row.nearLo, row.nearHi)) return "grid";
  if (inside(row.winLo, row.winHi)) return "timing";
  return "differ";
}

/** /follow 的 markout 着色:±0.5 分以内记平。 */
export function tone(cents: number): "up" | "flat" | "down" {
  if (Math.abs(cents) <= MARKOUT_RULES.toneDeadCents) return "flat";
  return cents > 0 ? "up" : "down";
}

/** 最近秩分位数(已排序)。 */
function quantile(sorted: number[], q: number): number | null {
  if (sorted.length === 0) return null;
  const i = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil(q * sorted.length) - 1),
  );
  return sorted[i];
}

const mean = (xs: number[]): number | null =>
  xs.length > 0 ? xs.reduce((s, x) => s + x, 0) / xs.length : null;

function diffStats(diffs: number[]): DiffStats {
  const abs = diffs.map((d) => Math.abs(d)).sort((a, b) => a - b);
  return {
    n: diffs.length,
    medianAbs: quantile(abs, 0.5),
    p90Abs: quantile(abs, 0.9),
    maxAbs: abs.length > 0 ? abs[abs.length - 1] : null,
    meanSigned: mean(diffs),
  };
}

export const MARKOUT_DECLARATIONS = [
  "范围：最近 90 天里已经发布的 markout 读数。告警成绩的 10 分钟、1 小时、24 小时市价（/alerts 验证条的方向命中率、钱包页的价格影响、机器人市场卡都用它们），和跟单仓的形成价、形成后 30 分钟和 2 小时市价（/follow 的延迟成本和 markout 用它们）。",
  "本站这一边不重新取价，用的是当时存下的读数（2026-12-11 之前取自 CLOB，之后取自 v2），因为要比的是已经发布出去的那个数。告警里问过价格历史、窗口里没有点的读数也算进来，看 v2 补不补得上；跟单仓不记问没问过，只收有值的。",
  "v2 这一边按同一条规矩重算：目标时刻前后 30 分钟里离它最近的点，一样近取早的；形成价只取目标时刻及以前最晚的点（防前视，与本站同一口径）。用 1 分钟网格，那种夹在网格之间的单笔成交点不算。",
  "v2 的 1 分钟数据只留约 7 天 22 小时，窗口起点早于 7 天前的读数核对不了，单独数作「超出 v2 保留期」。引擎每 10 分钟一轮，最多 100 条（跟单仓在前，新的在前），窗口收齐再过 5 分钟才问；问到了不再问（历史价格不会变），没问到的 1 小时后重试，问满 4 次不再问。",
  "分格：两边差不到半分（0.005，与命中率的平推死区同一个数）算一致；不一致时，本站的值落在 v2 目标时刻前后 5 分钟的价格区间里算网格差（CLOB 约 10 分钟一根，最近的一根最多差 5 分钟；形成价看此前 10 分钟），落在前后 30 分钟的区间里算时点差，都不在算对不上。区间两头各放宽半分。",
  "判定：告警按 /alerts 验证条同一套算法（同一信号的升级行只算最早一条、平推不进分母），两边各算一遍方向命中率，只算两边都有读数的告警；跟单仓按 /follow 的 ±0.5 分死区看 2 小时 markout 是涨、平还是跌。",
  "只出报告：不改任何已发布的 markout、命中率和跟单读数。换不换价格源，看对不上和判定会变的是不是 0、或者每一个都说得清，由人定。",
];

export function buildMarkoutReport(
  items: LocalItem[],
  rows: Map<string, CheckRow>,
  run: MarkoutRun | null,
  nowSec: number,
): MarkoutReport {
  const R = MARKOUT_RULES;
  const zeroBuckets = () =>
    Object.fromEntries(BUCKETS.map((b) => [b, 0])) as Record<
      MarkBucket,
      number
    >;
  const buckets = Object.fromEntries(
    MARK_ORDER.map((m) => [m, zeroBuckets()]),
  ) as Record<MarkKey, Record<MarkBucket, number>>;
  const diffsByMark = Object.fromEntries(
    MARK_ORDER.map((m) => [m, [] as number[]]),
  ) as Record<MarkKey, number[]>;
  const population = {
    alerts: 0,
    alertMarks: 0,
    alertGaps: 0,
    positions: 0,
    positionMarks: 0,
  };
  const differ: MarkLine[] = [];
  const explained: MarkLine[] = [];
  const changes: MarkLine[] = [];
  const v2Empty: MarkLine[] = [];
  const gapV2Has: MarkLine[] = [];
  const changeCount = { alerts: 0, positions: 0 };

  // 命中率两边各算一遍:只放两边都有读数的那个读数。
  const summaryAlerts: SummaryAlert[] = [];
  const storedOutcomes: Record<number, SummaryOutcome> = {};
  const v2Outcomes: Record<number, SummaryOutcome> = {};
  const hit = Object.fromEntries(
    ALERT_MARKS.map((m) => [m, { compared: 0, flips: 0, pushChanges: 0 }]),
  ) as Record<
    AlertMark,
    { compared: number; flips: number; pushChanges: number }
  >;
  const delayStored: number[] = [];
  const delayV2: number[] = [];
  const mo2Stored: number[] = [];
  const mo2V2: number[] = [];
  let toneChanges = 0;

  const cutoff = nowSec - R.keepSec;
  for (const item of items) {
    const marks = item.marks.filter((m) => m.targetTs >= cutoff);
    if (marks.length === 0) continue;
    if (item.kind === "alert") {
      population.alerts++;
      for (const m of marks) {
        if (m.stored != null) population.alertMarks++;
        else population.alertGaps++;
      }
    } else {
      population.positions++;
      population.positionMarks += marks.length;
    }

    const lines = new Map<MarkKey, MarkLine>();
    for (const m of marks) {
      const row = rows.get(checkKey(item.kind, item.id, m.mark));
      const bucket = classify(
        m.stored,
        row,
        inReach(m.mark, m.targetTs, nowSec),
      );
      buckets[m.mark][bucket]++;
      const compared = (COMPARED_BUCKETS as readonly string[]).includes(bucket);
      const v2 = row?.error == null ? (row?.v2Price ?? null) : null;
      const diff =
        compared && m.stored != null && v2 != null ? v2 - m.stored : null;
      if (diff != null) diffsByMark[m.mark].push(diff);
      lines.set(m.mark, {
        kind: item.kind,
        refId: item.id,
        mark: m.mark,
        title: item.title,
        outcome: item.outcome,
        type: item.type,
        side: item.side,
        entry: item.entry,
        targetTs: m.targetTs,
        stored: m.stored,
        v2,
        v2Ts: row?.v2Ts ?? null,
        nearLo: row?.nearLo ?? null,
        nearHi: row?.nearHi ?? null,
        winLo: row?.winLo ?? null,
        winHi: row?.winHi ?? null,
        points: row?.points ?? 0,
        bucket,
        diff,
        verdictStored: null,
        verdictV2: null,
        checkedAt: row?.checkedAt ?? null,
        error: row?.error ?? null,
      });
    }

    if (item.kind === "alert" && item.entry != null) {
      const o = {
        stored: {} as Partial<Record<AlertMark, number>>,
        v2: {} as Partial<Record<AlertMark, number>>,
      };
      for (const mark of ALERT_MARKS) {
        const l = lines.get(mark);
        if (!l || l.diff == null || l.stored == null || l.v2 == null) continue;
        l.verdictStored = directionVerdict(item.side, item.entry, l.stored);
        l.verdictV2 = directionVerdict(item.side, item.entry, l.v2);
        o.stored[mark] = l.stored;
        o.v2[mark] = l.v2;
        hit[mark].compared++;
        if (l.verdictStored !== l.verdictV2) {
          if (l.verdictStored === "push" || l.verdictV2 === "push") {
            hit[mark].pushChanges++;
          } else {
            hit[mark].flips++;
          }
          changes.push(l);
          changeCount.alerts++;
        }
      }
      if (Object.keys(o.stored).length > 0) {
        summaryAlerts.push({
          id: item.id,
          type: item.type ?? "large",
          side: item.side,
          price: item.entry,
          foldKey: item.foldKey,
          createdAt: item.createdAt,
          clusterKey: item.conditionId,
        });
        const outcome = (v: Partial<Record<AlertMark, number>>) => ({
          price10m: v["10m"] ?? null,
          price1h: v["1h"] ?? null,
          price24h: v["24h"] ?? null,
          resolved: false,
          won: null,
        });
        storedOutcomes[item.id] = outcome(o.stored);
        v2Outcomes[item.id] = outcome(o.v2);
      }
    }

    if (item.kind === "position") {
      const f = lines.get("formation");
      const fOk = f != null && f.diff != null && f.v2 != null;
      if (fOk && item.entry != null && f.stored != null && f.v2 != null) {
        delayStored.push(item.entry - f.stored);
        delayV2.push(item.entry - f.v2);
      }
      const h = lines.get("2h");
      if (
        fOk &&
        h != null &&
        h.diff != null &&
        f.stored != null &&
        f.v2 != null &&
        h.stored != null &&
        h.v2 != null
      ) {
        const s = h.stored - f.stored;
        const v = h.v2 - f.v2;
        mo2Stored.push(s);
        mo2V2.push(v);
        h.verdictStored = tone(s * 100);
        h.verdictV2 = tone(v * 100);
        if (h.verdictStored !== h.verdictV2) {
          toneChanges++;
          changes.push(h);
          changeCount.positions++;
        }
      }
    }

    for (const l of lines.values()) {
      if (l.bucket === "differ") differ.push(l);
      else if (l.bucket === "grid" || l.bucket === "timing") explained.push(l);
      else if (l.bucket === "v2_empty") v2Empty.push(l);
      else if (l.bucket === "gap_v2_has") gapV2Has.push(l);
    }
  }

  const s1 = summarizeOutcomes(summaryAlerts, storedOutcomes);
  const s2 = summarizeOutcomes(summaryAlerts, v2Outcomes);
  const pickStat = (s: typeof s1, mark: AlertMark): HitTally => {
    const st = mark === "10m" ? s.dir10m : mark === "1h" ? s.dir1h : s.dir24h;
    return { hits: st.hits, total: st.total };
  };
  const hitRates: HitCompare[] = ALERT_MARKS.map((mark) => ({
    mark,
    compared: hit[mark].compared,
    stored: pickStat(s1, mark),
    v2: pickStat(s2, mark),
    flips: hit[mark].flips,
    pushChanges: hit[mark].pushChanges,
  }));

  const byAbsDiff = (a: MarkLine, b: MarkLine) =>
    Math.abs(b.diff ?? 0) - Math.abs(a.diff ?? 0) || b.targetTs - a.targetTs;
  const newest = (a: MarkLine, b: MarkLine) =>
    b.targetTs - a.targetTs || b.refId - a.refId;
  const cap = <T>(xs: T[]) => xs.slice(0, R.listLimit);

  return {
    generatedAt: nowSec,
    run,
    rules: R,
    population,
    buckets,
    diffs: Object.fromEntries(
      MARK_ORDER.map((m) => [m, diffStats(diffsByMark[m])]),
    ) as Record<MarkKey, DiffStats>,
    hitRates,
    follow: {
      delay: {
        n: delayStored.length,
        stored: mean(delayStored),
        v2: mean(delayV2),
      },
      markout2h: {
        n: mo2Stored.length,
        stored: mean(mo2Stored),
        v2: mean(mo2V2),
        toneChanges,
      },
    },
    differ: cap(differ.sort(byAbsDiff)),
    explained: cap(explained.sort(byAbsDiff)),
    verdictChanges: cap(changes.sort(newest)),
    verdictChangeCount: changeCount,
    v2Empty: cap(v2Empty.sort(newest)),
    gapV2Has: cap(gapV2Has.sort(newest)),
    declarations: MARKOUT_DECLARATIONS,
  };
}

/** /manage 报告:读本地表现算,零上游。 */
export function loadMarkoutReport(db: DB, nowSec: number): MarkoutReport {
  // 报告只看最近 90 天(按目标时刻截);告警按入库时刻粗筛,多留两天余量。
  const since = nowSec - MARKOUT_RULES.keepSec - 2 * 86_400;
  return buildMarkoutReport(
    loadLocalItems(db, since),
    loadCheckRows(db, since),
    readMarkoutRun(db),
    nowSec,
  );
}
