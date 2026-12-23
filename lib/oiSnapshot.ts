import { dataApiV2Url } from "./dataApiV2";
import type { DB } from "./db";
import { fetchWithRetry } from "./fetchWithRetry";
import { fetchNegRiskFlags } from "./gamma";
import { mapLimit } from "./mapLimit";
import { MARKET_DAILY_LAST_DAY_KEY } from "./marketDaily";
import { parseOpenInterest } from "./marketHolders";
import {
  OI_LIST_LIMIT,
  OI_MIN_CHANGE_USD,
  OI_MIN_VOLUME_USD,
  OI_ROW_TREND_DAYS,
  OI_SET_DAYS,
  OI_WINDOW_MAX_HOURS,
  OI_WINDOW_MIN_HOURS,
  oiReading,
  type OiReading,
} from "./oiRules";
import {
  dailyChanges,
  summarizeOiTrend,
  type OiSnapPoint,
  type OiTrendSummary,
} from "./oiTrend";

// 未平仓量异动(/pulse 的「未平仓量」标签页,2026-11-03,Data API v2)。
// 市场脉搏的其余几个榜只看成交,看不出钱有没有留在市场里:同样 $100 万成交,
// 可能是新开了 $100 万的仓,也可能只是旧仓换了手。这里每天给近几天有成交的
// 市场各读一次未平仓量,拿相邻两天的读数相减,再和当天的成交量比。
//
// **只是展示**:不进告警、信号、策略和战绩,不改任何公开数字。
//
// 上游,2026-11-03 线上实测(原样 body 见 oiSnapshot.test.ts):
//   - /v2/oi?condition=<id> 一次只认一个市场:两个 id 的 CSV 静默退回全站
//     GLOBAL 一行,重复参数只认第一个;没有历史,只有现在。
//   - value = 各结果(股数 − 手续费账户的股数)× 现价。二元盘两边股数相等
//     (一份完整的仓 = 一股 Yes + 一股 No),两边价格加起来是 1,所以它就是
//     完整仓的份数,不随价格动。
//   - 负风险盘(一个事件下几个互斥结果,gamma 的 negRisk = true)不行:转换掉的
//     No 不再计入,两边股数对不上,读数跟着价格动。这类市场不判读法、不排。
//   - 做市商用抵押金拆出来的库存也是未平仓量:涨了说明有钱锁进来了,不说明有人
//     在押方向。
//
// 时点:每天等前一天的成交聚合(lib/marketDaily.ts,UTC 0 点后第一轮)写完再拍,
// 这样新出现的市场也进集合;最晚等到 UTC 3 点。UTC 6 点还没开拍(引擎这时才
// 起来)就等明天,免得读数时刻漂走。实际读数时刻逐行存着,页面照实写。
//
// 引擎循环每 10 分钟问一次「今天拍了没」,**不打心跳**(与持仓榜同一个理由)。

const RUN_KEY = "oi_snapshot";
/** 一次快照最多读多少个市场(按近几天的成交额从大到小)。 */
export const OI_MAX_MARKETS = 4_000;
const CONCURRENCY = 4;
/** 前一天的成交聚合迟迟不出来,最多等到 UTC 0 点后这么久就先拍。 */
export const WAIT_FOR_DAILY_SEC = 3 * 3600;
/**
 * UTC 0 点后过了这么久还没开拍(引擎这时才起来),今天就不拍了,等明天:
 * 读数时刻漂到下午,相邻两天的增减就不再是「一天」。
 */
export const LATEST_START_SEC = 6 * 3600;
/** 一天最多读几轮(第二、三轮只补读失败的市场)。 */
export const MAX_PASSES_PER_DAY = 3;
/** 每轮最多给多少个市场查负风险标记(gamma 一次 20 个)。 */
export const NEG_RISK_PER_PASS = 1_000;
/** 一天最多查几轮负风险标记;一轮什么都没查到就不再查。 */
export const MAX_NEG_RISK_TRIES = 6;
/** 快照留几天。 */
export const OI_KEEP_DAYS = 35;
/** 预期 UTC 0 点后这么久之内,今天的快照应该已经拍了;过了还没有就算旧。 */
const EXPECT_SNAPSHOT_BY_SEC = 4 * 3600;

const DAY_SEC = 86_400;

export const utcDay = (sec: number): string =>
  new Date(sec * 1000).toISOString().slice(0, 10);
const dayStartSec = (day: string): number =>
  Math.floor(Date.parse(`${day}T00:00:00Z`) / 1000);
export const shiftDay = (day: string, n: number): string =>
  utcDay(dayStartSec(day) + n * DAY_SEC);

/**
 * 最新一份快照是 `latestDay` 时,还不算旧的最后一刻:下一天 UTC 0 点后
 * EXPECT_SNAPSHOT_BY_SEC 之内。过了这一刻 ⟺ `latestDay < utcDay(now − 4h)`
 * —— 看板判「旧了」用的也是这个时刻(那边比的是最近一对相邻快照)。/status 的
 * 展示型循环一块拿它判这条循环停没停。
 */
export const nextSnapshotDueBy = (latestDay: string): number =>
  dayStartSec(latestDay) + DAY_SEC + EXPECT_SNAPSHOT_BY_SEC - 1;

// ---------------------------------------------------------------- 上游

export type Fetcher = (url: string) => Promise<Response>;

const defaultFetcher: Fetcher = (url) =>
  fetchWithRetry(url, {
    attempts: 2,
    timeoutMs: 10_000,
    headers: { "User-Agent": "polymarket-whalewatch" },
    label: "oiSnapshot",
  });

/**
 * 一个市场此刻的未平仓量,一次请求。`cacheBust` 是整轮共用的 `_cb`:要的是这一
 * 刻的读数,别人几小时前点市场卡时留在哪层缓存里的旧值不能用(这个路由不认识
 * 的参数一律忽略,实测带 nocache 照答 200)。上游答错抛;答了但没有这个市场
 * 那一行是 null。
 */
export async function fetchOiValue(
  conditionId: string,
  cacheBust: string,
  fetcher: Fetcher = defaultFetcher,
): Promise<number | null> {
  const res = await fetcher(
    dataApiV2Url("/oi", { condition: conditionId, _cb: cacheBust }),
  );
  if (!res.ok) throw new Error(`oi ${res.status}`);
  return parseOpenInterest(await res.json(), conditionId);
}

// ---------------------------------------------------------------- 一轮

export interface OiRun {
  /** 这次快照的 UTC 日。 */
  day: string;
  startedAt: number;
  finishedAt: number;
  passes: number;
  /** 快照集合的大小。 */
  markets: number;
  /** 这一天已经存下读数的市场数。 */
  stored: number;
  /** 最近一轮读失败的市场数。 */
  failed: number;
  /** 最近一轮上游答了、但没有这个市场那一行的个数。 */
  missing: number;
  complete: boolean;
  /** 是等到了前一天的成交聚合才拍的(否则是等满 3 小时先拍的)。 */
  waitedForDaily: boolean;
  negRiskTries: number;
  /** 这一天的读数里还没查到负风险标记的个数。 */
  negRiskPending: number;
  error: string | null;
}

export function readOiRun(db: DB): OiRun | null {
  const row = db
    .prepare("SELECT value FROM config WHERE key = ?")
    .get(RUN_KEY) as { value: string | null } | undefined;
  if (!row?.value) return null;
  try {
    const r = JSON.parse(row.value) as Partial<OiRun>;
    if (typeof r.day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(r.day)) {
      return null;
    }
    const n = (v: unknown): number =>
      typeof v === "number" && Number.isFinite(v) ? v : 0;
    return {
      day: r.day,
      startedAt: n(r.startedAt),
      finishedAt: n(r.finishedAt),
      passes: n(r.passes),
      markets: n(r.markets),
      stored: n(r.stored),
      failed: n(r.failed),
      missing: n(r.missing),
      complete: r.complete === true,
      waitedForDaily: r.waitedForDaily === true,
      negRiskTries: n(r.negRiskTries),
      negRiskPending: n(r.negRiskPending),
      error: typeof r.error === "string" ? r.error : null,
    };
  } catch {
    return null;
  }
}

function saveRun(db: DB, run: OiRun) {
  db.prepare("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)").run(
    RUN_KEY,
    JSON.stringify(run),
  );
}

/**
 * 某个 UTC 日要读的市场:它之前 OI_SET_DAYS 天里在市场日聚合里出现过的
 * (有过单笔 ≥$2k 的成交),按这几天的成交额从大到小,最多 OI_MAX_MARKETS 个。
 * 前一天的快照集合多半也在里面,所以「昨天的增减」两头都有读数。
 */
export function selectSnapshotSet(db: DB, snapDay: string): string[] {
  return (
    db
      .prepare(
        `SELECT condition_id AS cid, SUM(volume_usd) AS v FROM market_daily
         WHERE day >= ? AND day < ?
         GROUP BY condition_id ORDER BY v DESC, condition_id LIMIT ?`,
      )
      .all(shiftDay(snapDay, -OI_SET_DAYS), snapDay, OI_MAX_MARKETS) as {
      cid: string;
    }[]
  ).map((r) => r.cid);
}

function countRows(db: DB, day: string, onlyPendingNegRisk = false): number {
  return (
    db
      .prepare(
        `SELECT COUNT(*) AS n FROM market_oi WHERE snap_day = ?${
          onlyPendingNegRisk ? " AND neg_risk IS NULL" : ""
        }`,
      )
      .get(day) as { n: number }
  ).n;
}

export interface OiPassDeps {
  fetcher?: Fetcher;
  fetchNegRisk?: (conditionIds: string[]) => Promise<Record<string, boolean>>;
  nowSec?: () => number;
}

export interface OiPassResult {
  /** 这一轮读了未平仓量。 */
  ran: boolean;
  /** 还在等前一天的成交聚合。 */
  waiting: boolean;
  /** 今天开拍得太晚,不拍了。 */
  tooLate: boolean;
  day: string;
  fetched: number;
  failed: number;
  missing: number;
  negRiskLooked: number;
  negRiskFound: number;
  purged: number;
}

/**
 * 一轮:今天还没拍完就拍(只读还没有读数的市场),再给今天的读数补负风险
 * 标记,每天第一轮顺手清掉 OI_KEEP_DAYS 天前的快照。没到时候什么都不做。
 */
export async function runOiSnapshot(
  db: DB,
  deps: OiPassDeps = {},
): Promise<OiPassResult> {
  const clock = () => deps.nowSec?.() ?? Math.floor(Date.now() / 1000);
  const fetcher = deps.fetcher ?? defaultFetcher;
  const fetchNegRisk = deps.fetchNegRisk ?? fetchNegRiskFlags;
  const now = clock();
  const day = utcDay(now);
  const prev = readOiRun(db);
  const today = prev?.day === day ? prev : null;
  const result: OiPassResult = {
    ran: false,
    waiting: false,
    tooLate: false,
    day,
    fetched: 0,
    failed: 0,
    missing: 0,
    negRiskLooked: 0,
    negRiskFound: 0,
    purged: 0,
  };

  let run: OiRun | null = today;
  if (today == null || !today.complete) {
    const daily = db
      .prepare("SELECT value FROM config WHERE key = ?")
      .get(MARKET_DAILY_LAST_DAY_KEY) as { value: string | null } | undefined;
    const waitedForDaily = daily?.value === shiftDay(day, -1);
    const sinceMidnight = now - dayStartSec(day);
    if (today == null && sinceMidnight >= LATEST_START_SEC) {
      result.tooLate = true;
      return result;
    }
    if (!waitedForDaily && sinceMidnight < WAIT_FOR_DAILY_SEC) {
      result.waiting = true;
      return result;
    }
    result.ran = true;

    if (today == null) {
      result.purged = db
        .prepare("DELETE FROM market_oi WHERE snap_day < ?")
        .run(shiftDay(day, -OI_KEEP_DAYS)).changes;
    }

    const set = selectSnapshotSet(db, day);
    const have = new Set(
      (
        db
          .prepare(
            "SELECT condition_id AS cid FROM market_oi WHERE snap_day = ?",
          )
          .all(day) as { cid: string }[]
      ).map((r) => r.cid),
    );
    const todo = set.filter((c) => !have.has(c));
    const cacheBust = now.toString(36);
    const reads = await mapLimit(todo, CONCURRENCY, async (cid) => {
      try {
        const value = await fetchOiValue(cid, cacheBust, fetcher);
        return { cid, value, at: clock(), error: null as string | null };
      } catch (e) {
        return {
          cid,
          value: null,
          at: 0,
          error: e instanceof Error ? e.message : String(e),
        };
      }
    });
    // 负风险标记是市场的固定属性:以前查到过就直接带上,不用再问 gamma。
    const ins = db.prepare(
      `INSERT OR IGNORE INTO market_oi (snap_day, condition_id, value, read_at, neg_risk)
       VALUES (?, ?, ?, ?, (SELECT neg_risk FROM market_oi
         WHERE condition_id = ? AND neg_risk IS NOT NULL
         ORDER BY snap_day DESC LIMIT 1))`,
    );
    let firstError: string | null = null;
    db.transaction(() => {
      for (const r of reads) {
        if (r.error != null) {
          result.failed++;
          firstError ??= r.error;
        } else if (r.value == null) {
          result.missing++;
        } else {
          ins.run(day, r.cid, r.value, r.at, r.cid);
          result.fetched++;
        }
      }
    })();
    const passes = (today?.passes ?? 0) + 1;
    run = {
      day,
      startedAt: today?.startedAt ?? now,
      finishedAt: clock(),
      passes,
      markets: set.length,
      stored: countRows(db, day),
      failed: result.failed,
      missing: result.missing,
      complete: result.failed === 0 || passes >= MAX_PASSES_PER_DAY,
      waitedForDaily: today?.waitedForDaily ?? waitedForDaily,
      negRiskTries: today?.negRiskTries ?? 0,
      negRiskPending: 0,
      error: firstError == null ? null : String(firstError).slice(0, 200),
    };
  }
  if (run == null) return result;

  // 负风险标记:今天的读数里还没查到的,每轮最多 NEG_RISK_PER_PASS 个。
  const pending = (
    db
      .prepare(
        "SELECT condition_id AS cid FROM market_oi WHERE snap_day = ? AND neg_risk IS NULL LIMIT ?",
      )
      .all(day, NEG_RISK_PER_PASS) as { cid: string }[]
  ).map((r) => r.cid);
  if (pending.length > 0 && run.negRiskTries < MAX_NEG_RISK_TRIES) {
    let flags: Record<string, boolean> = {};
    try {
      flags = await fetchNegRisk(pending);
    } catch {
      flags = {};
    }
    const upd = db.prepare(
      "UPDATE market_oi SET neg_risk = ? WHERE condition_id = ? AND neg_risk IS NULL",
    );
    db.transaction(() => {
      for (const cid of pending) {
        const f = flags[cid.toLowerCase()];
        if (f === undefined) continue;
        upd.run(f ? 1 : 0, cid);
        result.negRiskFound++;
      }
    })();
    result.negRiskLooked = pending.length;
    // 一轮什么都没查到(gamma 不认识剩下这些,或整个挂了):今天不再问。
    run.negRiskTries =
      result.negRiskFound === 0 ? MAX_NEG_RISK_TRIES : run.negRiskTries + 1;
  }
  run.negRiskPending = countRows(db, day, true);
  if (result.ran || result.negRiskLooked > 0) saveRun(db, run);
  return result;
}

// ---------------------------------------------------------------- 展示

export interface OiRow {
  conditionId: string;
  title: string | null;
  slug: string | null;
  eventSlug: string | null;
  category: string | null;
  subcategory: string | null;
  /** 起点(那天 0 点后)与终点(次日 0 点后)的未平仓量。 */
  oiStart: number;
  oiEnd: number;
  change: number;
  /** 增减 ÷ 起点;起点是 0 时为 null。 */
  changePct: number | null;
  /**
   * 那天单笔 ≥$2k 成交的合计(市场日聚合)。那天聚合过、这个市场没有这样的
   * 成交为 0;那天还没聚合(volumeMissing)为 null,也就是不知道。
   */
  volumeUsd: number | null;
  /** 增减 ÷ 成交;成交不到 OI_MIN_VOLUME_USD 为 null。 */
  ratio: number | null;
  reading: OiReading | null;
  /**
   * 截至这一天的近 OI_ROW_TREND_DAYS 天(第二轮 U5):连涨几天、涨跌各几天、
   * 首尾差。只给上榜的行;没上榜的行为 null。
   */
  trend: OiTrendSummary | null;
}

export interface OiBoardReport {
  /** none = 还没有快照;waiting = 还没有相邻两天的快照;ok = 有增减。 */
  status: "none" | "waiting" | "ok";
  /** 增减覆盖的那个 UTC 日(起点快照的日子)。 */
  day: string | null;
  /** 最近一次快照的日子。 */
  latestSnapDay: string | null;
  /** 起点、终点读数时刻的中位数。 */
  startReadAt: number | null;
  endReadAt: number | null;
  windowHours: number | null;
  /** 两次读数相隔不像一天(读数时刻漂了,引擎当时多半停过)。 */
  windowOff: boolean;
  /** 最近一对相邻快照比预期旧。 */
  stale: boolean;
  /**
   * 那天的成交聚合还没有:成交量、比值和读法都缺(不知道成交多大,就分不出
   * 新钱还是换手,不能当成「没有大额成交」按方向记)。
   */
  volumeMissing: boolean;
  /** 两头都有读数的二元市场。 */
  covered: number;
  netChange: number;
  inflow: number;
  outflow: number;
  /** 未平仓量涨得最多的二元市场。 */
  rising: OiRow[];
  /** 成交最大的二元市场。 */
  busiest: OiRow[];
  /** 动静够大、但是负风险盘(读数跟价格动)而没排的。 */
  skippedNegRisk: number;
  /** 动静够大、但还没查到是不是负风险盘而没排的。 */
  skippedUnknown: number;
  /** 那天成交够大、但前一天没有读数(新进集合)的。 */
  noBaseline: number;
}

const emptyBoard = (
  status: OiBoardReport["status"],
  latestSnapDay: string | null,
  stale: boolean,
): OiBoardReport => ({
  status,
  day: null,
  latestSnapDay,
  startReadAt: null,
  endReadAt: null,
  windowHours: null,
  windowOff: false,
  stale,
  volumeMissing: false,
  covered: 0,
  netChange: 0,
  inflow: 0,
  outflow: 0,
  rising: [],
  busiest: [],
  skippedNegRisk: 0,
  skippedUnknown: 0,
  noBaseline: 0,
});

function median(xs: number[]): number | null {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid] : Math.round((s[mid - 1] + s[mid]) / 2);
}

interface PairRow {
  cid: string;
  v0: number;
  v1: number;
  r0: number;
  r1: number;
  nr: number | null;
  title: string | null;
  slug: string | null;
  event_slug: string | null;
  category: string | null;
  subcategory: string | null;
  volume_usd: number | null;
}

/**
 * 最近一对相邻两天的快照 → 未平仓量标签页。只读本地库,零上游。负风险盘和
 * 还没查到标记的不排,只计数。
 */
export function buildOiBoard(
  db: DB,
  opts: { nowSec?: number } = {},
): OiBoardReport {
  const now = opts.nowSec ?? Math.floor(Date.now() / 1000);
  const expected = utcDay(now - EXPECT_SNAPSHOT_BY_SEC);
  const days = (
    db
      .prepare(
        "SELECT DISTINCT snap_day AS d FROM market_oi ORDER BY d DESC LIMIT 60",
      )
      .all() as { d: string }[]
  ).map((r) => r.d);
  if (days.length === 0) return emptyBoard("none", null, false);
  const have = new Set(days);
  const end = days.find((d) => have.has(shiftDay(d, -1)));
  if (end == null) {
    return emptyBoard("waiting", days[0], days[0] < expected);
  }
  const start = shiftDay(end, -1);

  const pairs = db
    .prepare(
      `SELECT e.condition_id AS cid, s.value AS v0, e.value AS v1,
              s.read_at AS r0, e.read_at AS r1,
              COALESCE(e.neg_risk, s.neg_risk) AS nr,
              md.title, md.slug, md.event_slug, md.category, md.subcategory,
              md.volume_usd
       FROM market_oi e
       JOIN market_oi s ON s.snap_day = ? AND s.condition_id = e.condition_id
       LEFT JOIN market_daily md ON md.day = ? AND md.condition_id = e.condition_id
       WHERE e.snap_day = ?`,
    )
    .all(start, start, end) as PairRow[];

  const volumeMissing =
    db
      .prepare("SELECT 1 AS x FROM market_daily WHERE day = ? LIMIT 1")
      .get(start) == null;

  const startReadAt = median(pairs.map((p) => p.r0));
  const endReadAt = median(pairs.map((p) => p.r1));
  const windowHours =
    startReadAt != null && endReadAt != null
      ? (endReadAt - startReadAt) / 3600
      : null;

  // 负风险标记另放:行本身只带页面要显示的字段。
  const negRiskOf = new Map<string, boolean | null>();
  const rows: OiRow[] = pairs.map((p) => {
    const change = p.v1 - p.v0;
    // 市场日聚合是一天一次整体重建:那天有行就是聚合过了,这个市场没有行
    // 就是那天没有单笔 ≥$2k 的成交,记 0,页面印 $0 而不是「—」。
    const volumeUsd = volumeMissing ? null : (p.volume_usd ?? 0);
    const negRisk = p.nr == null ? null : p.nr === 1;
    negRiskOf.set(p.cid, negRisk);
    return {
      conditionId: p.cid,
      title: p.title,
      slug: p.slug,
      eventSlug: p.event_slug,
      category: p.category,
      subcategory: p.subcategory,
      oiStart: p.v0,
      oiEnd: p.v1,
      change,
      changePct: p.v0 > 0 ? change / p.v0 : null,
      volumeUsd,
      ratio:
        volumeUsd != null && volumeUsd >= OI_MIN_VOLUME_USD
          ? change / volumeUsd
          : null,
      reading:
        negRisk === false && !volumeMissing
          ? oiReading(change, volumeUsd)
          : null,
      trend: null,
    };
  });

  const material = (r: OiRow) =>
    Math.abs(r.change) >= OI_MIN_CHANGE_USD ||
    (r.volumeUsd ?? 0) >= OI_MIN_VOLUME_USD;
  const binary = rows.filter((r) => negRiskOf.get(r.conditionId) === false);
  const rising = binary
    .filter((r) => r.change >= OI_MIN_CHANGE_USD)
    .sort(
      (a, b) =>
        b.change - a.change || a.conditionId.localeCompare(b.conditionId),
    )
    .slice(0, OI_LIST_LIMIT);
  const busiest = binary
    .filter((r) => (r.volumeUsd ?? 0) >= OI_MIN_VOLUME_USD)
    .sort(
      (a, b) =>
        (b.volumeUsd ?? 0) - (a.volumeUsd ?? 0) ||
        a.conditionId.localeCompare(b.conditionId),
    )
    .slice(0, OI_LIST_LIMIT);

  // 那天没有大额成交的市场,市场日聚合里没有那天的行:名字取它最近一次的。
  // (两个列表可能指向同一行对象,补一次两边都有。)
  const lastSeen = db.prepare(
    `SELECT title, slug, event_slug, category, subcategory FROM market_daily
     WHERE condition_id = ? ORDER BY day DESC LIMIT 1`,
  );
  for (const r of [...rising, ...busiest]) {
    if (r.title != null || r.slug != null) continue;
    const m = lastSeen.get(r.conditionId) as
      | {
          title: string | null;
          slug: string | null;
          event_slug: string | null;
          category: string | null;
          subcategory: string | null;
        }
      | undefined;
    if (!m) continue;
    r.title = m.title;
    r.slug = m.slug;
    r.eventSlug = m.event_slug;
    r.category = m.category;
    r.subcategory = m.subcategory;
  }

  // 近 7 天(第二轮 U5):钱是持续进来,还是只有这一天。一次查出上榜几十个市场
  // 在 [start − 6, end] 的读数,逐个汇总(lib/oiTrend.ts,与市场卡同一个口径)。
  const listed = [
    ...new Set([...rising, ...busiest].map((r) => r.conditionId)),
  ];
  if (listed.length > 0) {
    const trendFrom = shiftDay(start, -(OI_ROW_TREND_DAYS - 1));
    const snaps = db
      .prepare(
        `SELECT condition_id AS cid, snap_day AS day, value FROM market_oi
         WHERE snap_day >= ? AND snap_day <= ?
           AND condition_id IN (${listed.map(() => "?").join(",")})
         ORDER BY snap_day`,
      )
      .all(trendFrom, end, ...listed) as ({ cid: string } & OiSnapPoint)[];
    const byCid = new Map<string, OiSnapPoint[]>();
    for (const p of snaps) {
      const list = byCid.get(p.cid) ?? [];
      list.push({ day: p.day, value: p.value });
      byCid.set(p.cid, list);
    }
    for (const r of [...rising, ...busiest]) {
      if (r.trend != null) continue;
      const pts = byCid.get(r.conditionId) ?? [];
      r.trend = summarizeOiTrend(pts, dailyChanges(pts), trendFrom, start);
    }
  }

  const noBaseline = (
    db
      .prepare(
        `SELECT COUNT(*) AS n FROM market_oi e
         JOIN market_daily md ON md.day = ? AND md.condition_id = e.condition_id
         LEFT JOIN market_oi s ON s.snap_day = ? AND s.condition_id = e.condition_id
         WHERE e.snap_day = ? AND s.condition_id IS NULL AND md.volume_usd >= ?`,
      )
      .get(start, start, end, OI_MIN_VOLUME_USD) as { n: number }
  ).n;
  let inflow = 0;
  let outflow = 0;
  for (const r of binary) {
    if (r.change > 0) inflow += r.change;
    else outflow += r.change;
  }
  return {
    status: "ok",
    day: start,
    latestSnapDay: days[0],
    startReadAt,
    endReadAt,
    windowHours,
    windowOff:
      windowHours != null &&
      (windowHours < OI_WINDOW_MIN_HOURS || windowHours > OI_WINDOW_MAX_HOURS),
    stale: end < expected,
    volumeMissing,
    covered: binary.length,
    netChange: inflow + outflow,
    inflow,
    outflow,
    rising,
    busiest,
    skippedNegRisk: rows.filter(
      (r) => negRiskOf.get(r.conditionId) === true && material(r),
    ).length,
    skippedUnknown: rows.filter(
      (r) => negRiskOf.get(r.conditionId) == null && material(r),
    ).length,
    noBaseline,
  };
}
