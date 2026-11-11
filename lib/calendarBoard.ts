import {
  CALENDAR_HORIZON_SEC,
  CALENDAR_WATCH_FRESH_SEC,
  type SettlingPhase,
} from "./calendarRules";
import type { DB } from "./db";
import {
  loadSettlementStates,
  readSettlementRun,
  SETTLE_STALE_AFTER_SEC,
  type StoredSettlement,
} from "./holdingsSettlement";
import {
  buildMarketsBoard,
  type BoardRow,
  type MarketsBoard,
} from "./marketsBoard";

// 结算与开赛日历(/calendar,Coinglass 方向第三期 G25,2026-11-11)的读取层。
//
// 两张表,都从本地读,零上游:
//   - markets:往后 CALENDAR_HORIZON_SEC 里要截止的市场和要开赛的比赛,一行一个市场。
//     比赛盘看开赛时刻(gamma 的 gameStartTime),别的市场看写明的截止时间(endDate);
//     和首页「未来 24 小时」(lib/boardLists.ts 的 buildCalendar)是同一条规矩,只是往后看
//     得更久。按天分、按事件并、按什么排都是页面的事:分天要用访客自己的时区,所以这里
//     只给 UTC 秒。
//   - settling:正在结算的市场(挑战期、被质疑、UMA 投票),一行一个市场。阶段先看本站
//     每 10 分钟查一次的 /v2/resolutions 记录(lib/holdingsSettlement.ts;只跟踪聪明钱持仓
//     榜前列的市场,能分出三档,还有那份提议和上游预计的结算时刻),查过不到
//     CALENDAR_WATCH_FRESH_SEC 的才算;没有就看行情快照里 gamma 给的结算状态(只分得出
//     「有人提议」和「被质疑」)。
//
// 两张表都只算这一轮行情快照里的市场(24h 成交最大的 1,000 个,lib/marketSnapshot.ts),
// 不含 2 小时内到期的短周期盘;更小的市场不在里面,页面要写明。
//
// 只展示:提议不是结果,战绩、结算判定、告警和信号都不读这里。

export interface CalendarMarket {
  conditionId: string;
  title: string | null;
  eventSlug: string | null;
  eventTitle: string | null;
  category: string | null;
  subcategory: string | null;
  outcome0: string | null;
  outcome1: string | null;
  /** 第一个结果的价格(0–1)。 */
  price: number | null;
  /** 落在窗口里的那个时刻,和它是开赛还是截止。 */
  at: number;
  kind: "start" | "end";
  vol24: number | null;
  /** 这个市场的未平仓量;负风险市场是 null(按市场的读数会随价格变,本站一直不算它)。 */
  oi: number | null;
  /** gamma 给的整个事件的数(含不在快照里的市场)。 */
  eventOi: number | null;
  eventVol24: number | null;
  /** 负风险市场(一个事件下几个互斥的结果之一)。 */
  negRisk: boolean;
  /** 正在结算就是那一档,否则 null。 */
  settling: SettlingPhase | null;
}

export interface SettlingMarket {
  conditionId: string;
  title: string | null;
  eventSlug: string | null;
  eventTitle: string | null;
  category: string | null;
  subcategory: string | null;
  outcome0: string | null;
  outcome1: string | null;
  price: number | null;
  phase: SettlingPhase;
  /**
   * 阶段读自哪里:resolutions = 本站查的 /v2/resolutions;gamma = 行情快照里 gamma 给的
   * 状态(只有「有人提议」和「被质疑」两档,被质疑的分不出等重新提议还是交了投票)。
   */
  source: "resolutions" | "gamma";
  /** 那份提议是第几个结果(0、1),五五开是 "split";读不出,或者阶段读自 gamma,是 null。 */
  verdict: 0 | 1 | "split" | null;
  /** 上游预计的结算时刻(上游原话:不是保证的截止时间);只有 resolutions 有。 */
  expectedAt: number | null;
  /** 本站第一次看到这个阶段的时刻;只有 resolutions 有。 */
  since: number | null;
  endTs: number | null;
  vol24: number | null;
  oi: number | null;
  eventOi: number | null;
}

export interface CalendarBoard {
  nowSec: number;
  /** 行情快照的状态,和总表(lib/marketsBoard.ts)同一个意思。 */
  asOf: number | null;
  stale: boolean;
  partial: boolean;
  /** markets 列到哪个时刻为止(不含 nowSec 本身)。 */
  until: number;
  /** 按时刻从早到晚。 */
  markets: CalendarMarket[];
  /** 按未平仓量从大到小(事件的读数,没有就是市场的)。 */
  settling: SettlingMarket[];
  /** 结算进度最近一轮查成的时刻;null = 还没查过。 */
  settleCheckedAt: number | null;
  /** 最近一轮查成已经超过 30 分钟。 */
  settleStale: boolean;
}

const roundOrNull = (v: number | null): number | null =>
  v == null ? null : Math.round(v);

/** 本站查的结算进度,查过不到 CALENDAR_WATCH_FRESH_SEC 的才算;不在结算中的是 null。 */
function watchedPhase(
  s: StoredSettlement | undefined,
  nowSec: number,
): StoredSettlement | "resolved" | null {
  if (!s || nowSec - s.checkedAt > CALENDAR_WATCH_FRESH_SEC) return null;
  if (s.phase === "resolved") return "resolved";
  return s.phase === "proposed" ||
    s.phase === "challenged" ||
    s.phase === "disputed"
    ? s
    : null;
}

/** gamma 的结算状态 → 三档里的哪一档。它的「被质疑」分不出等重新提议还是交了投票。 */
function gammaPhase(status: string | null): SettlingPhase | null {
  if (status === "proposed") return "proposed";
  if (status === "disputed") return "challenged";
  return null;
}

export interface Settle {
  phase: SettlingPhase;
  /** 本站查的那一行;阶段读自 gamma 时是 null。 */
  stored: StoredSettlement | null;
}

/**
 * 一个市场现在在不在结算中、在哪一档。本站查到已结算就不算,gamma 再怎么说也不算。
 * /yield 的尾盘表也用它(lib/yieldBoard.ts),两页说的是同一个进度。
 */
export function settleOf(
  conditionId: string,
  umaStatus: string | null,
  states: ReadonlyMap<string, StoredSettlement>,
  nowSec: number,
): Settle | null {
  const w = watchedPhase(states.get(conditionId.toLowerCase()), nowSec);
  if (w === "resolved") return null;
  if (w) return { phase: w.phase as SettlingPhase, stored: w };
  const g = gammaPhase(umaStatus);
  return g ? { phase: g, stored: null } : null;
}

/** 那份提议是第几个结果(0、1),五五开是 "split";读不出,或者阶段读自 gamma,是 null。 */
export function verdictOf(
  s: StoredSettlement | null,
): SettlingMarket["verdict"] {
  const v = s?.verdict;
  if (!v) return null;
  return v.kind === "split" ? "split" : v.index;
}

/**
 * 纯函数:总表的行 → 日历。rows 是 buildMarketsBoard 的行(这一轮快照里的全部市场),
 * states 是 settlement_watch 全表(键 = 小写 condition id)。
 */
export function calendarFromRows(
  head: Pick<MarketsBoard, "asOf" | "stale" | "partial">,
  rows: readonly BoardRow[],
  states: ReadonlyMap<string, StoredSettlement>,
  settleCheckedAt: number | null,
  nowSec: number,
): CalendarBoard {
  const until = nowSec + CALENDAR_HORIZON_SEC;
  const inWindow = (ts: number | null): ts is number =>
    ts != null && ts > nowSec && ts <= until;
  const markets: CalendarMarket[] = [];
  const settling: SettlingMarket[] = [];
  for (const r of rows) {
    if (r.shortWindow) continue;
    const settle = settleOf(r.conditionId, r.umaStatus, states, nowSec);
    const oi = r.negRisk ? null : roundOrNull(r.oi);
    if (settle) {
      settling.push({
        conditionId: r.conditionId,
        title: r.title,
        eventSlug: r.eventSlug,
        eventTitle: r.eventTitle,
        category: r.category,
        subcategory: r.subcategory,
        outcome0: r.outcome0,
        outcome1: r.outcome1,
        price: r.price,
        phase: settle.phase,
        source: settle.stored ? "resolutions" : "gamma",
        verdict: verdictOf(settle.stored),
        expectedAt: settle.stored?.expectedAt ?? null,
        since: settle.stored?.phaseSince ?? null,
        endTs: r.endTs,
        vol24: roundOrNull(r.vol24),
        oi,
        eventOi: roundOrNull(r.eventOi),
      });
    }
    // 比赛盘的截止时间就是开赛时刻(lib/marketSnapshot.ts 的 isShortWindow 上面写着),
    // 所以体育市场有开赛时刻落在窗口里就算「开赛」;别的市场看截止时间。
    let at: number;
    let kind: CalendarMarket["kind"];
    if (r.sports && inWindow(r.startTs)) {
      at = r.startTs;
      kind = "start";
    } else if (inWindow(r.endTs)) {
      at = r.endTs;
      kind = "end";
    } else {
      continue;
    }
    markets.push({
      conditionId: r.conditionId,
      title: r.title,
      eventSlug: r.eventSlug,
      eventTitle: r.eventTitle,
      category: r.category,
      subcategory: r.subcategory,
      outcome0: r.outcome0,
      outcome1: r.outcome1,
      price: r.price,
      at,
      kind,
      vol24: roundOrNull(r.vol24),
      oi,
      eventOi: roundOrNull(r.eventOi),
      eventVol24: roundOrNull(r.eventVol24),
      negRisk: r.negRisk,
      settling: settle?.phase ?? null,
    });
  }
  markets.sort(
    (a, b) => a.at - b.at || (a.conditionId < b.conditionId ? -1 : 1),
  );
  const weight = (s: SettlingMarket): number => s.eventOi ?? s.oi ?? -1;
  settling.sort(
    (a, b) =>
      weight(b) - weight(a) ||
      (b.vol24 ?? -1) - (a.vol24 ?? -1) ||
      (a.conditionId < b.conditionId ? -1 : 1),
  );
  return {
    nowSec,
    asOf: head.asOf,
    stale: head.stale,
    partial: head.partial,
    until,
    markets,
    settling,
    settleCheckedAt,
    settleStale:
      settleCheckedAt != null &&
      nowSec - settleCheckedAt > SETTLE_STALE_AFTER_SEC,
  };
}

/** 从库里读一份日历。总表不带迷你走势(这一页用不着),大约 45 毫秒。 */
export function readCalendarBoard(db: DB, nowSec: number): CalendarBoard {
  const board = buildMarketsBoard(db, nowSec, { spark: false });
  const states = loadSettlementStates(db);
  const run = readSettlementRun(db);
  return calendarFromRows(
    board,
    board.rows,
    states,
    run?.lastOkAt ?? null,
    nowSec,
  );
}
