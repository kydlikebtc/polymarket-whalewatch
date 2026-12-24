import type { DB } from "./db";
import {
  DIGEST_DAY_KEY,
  DIGEST_PREV_KEY,
  listDigestDays,
  type DigestDay,
} from "./signalDigest";
import { gradeRows, type SignalRecord } from "./signalRecord";
import { strategyCode } from "./strategyCodes";
import { sourceOf } from "./strategyFeed";
import { pickLeader, retireReading } from "./strategyRetire";

// 对外信号批次 3:/record 公开战绩页的数据层(零上游调用,全部持久化状态)。
//
// 这页回答的问题与 /follow 不同:/follow 是「全部纸面策略的完整履历」,
// /record 是「**我们公开发出过的**信号,事后如何」—— 分母只含存在
// status='sent' entry 投递的信号。两个口径都诚实,但绝不能混:公开页拿
// 全量纸面账替发布记录背书,就是社会证明造假的软形态。
// 档位一旦发布过就永远在账上(push_enabled 后来关掉也不抹历史)。

export interface RecordSettledRow {
  id: number;
  conditionId: string;
  title: string;
  outcome: string;
  entryPrice: number | null;
  exitPrice: number | null;
  won: boolean | null;
  realizedPnl: number | null;
  settledAt: number;
}

export type RecordWindowKey = "30d" | "90d" | "all";

/**
 * 一段时间里的战绩（2026-12-24 追加）。一段里的三样（发了几条、结算战绩、纸面盈亏）都按发出时刻框同
 * 一批信号，可以放在一行里读。"30d" 这一段和外层的 record、realizedPnl 是同一个数。
 */
export interface RecordWindow {
  key: RecordWindowKey;
  /** 往回看几天;全部时间是 null。 */
  days: number | null;
  /** 这段时间里公开发出的信号数，含未结算。 */
  pushed: number;
  record: SignalRecord;
  /** 口径同外层 realizedPnl：任一行缺盈亏就是 null。 */
  realizedPnl: number | null;
}

export interface RecordFeedStrategy {
  id: number;
  /** 跨部署稳定的档位码;null = 未登记(运营手工建的档)。 */
  code: string | null;
  name: string;
  source: string;
  /** 已发布(sent entry)的信号总数,含未结算。 */
  pushedCount: number;
  /** 已发布且已结算信号的 30d 价格调整战绩(gradeRows 唯一实现)。 */
  record: SignalRecord;
  /**
   * 上面那批行(且只有那批行)的纸面盈亏合计,美元。
   *
   * 与 `record` 咬同一个行集合是硬要求 —— 页面把它和超额并排印在同一格里,
   * 两个数出自不同分母就成了两本账。gradeRows 会丢掉无入场价的行(没有基准
   * 就没法评级),所以这里先按同一条谓词过滤。
   *
   * `null` = 判不了,不是 0:行集合为空,或其中任一行缺 realized_pnl ——
   * 少一行的和是**错的和**,不是「部分的和」,宁可不给。
   */
  realizedPnl: number | null;
  /** 近 30 天、近 90 天、全部时间三段,顺序固定(2026-12-24 追加)。 */
  windows: RecordWindow[];
  settledRecent: RecordSettledRow[];
  /**
   * 这一档现在的状态(2026-12-24 追加):`active` 推送中;`leading` 推送中,而且是目前领先的一档(近 30 天
   * 或最近 200 笔里结算满 100 笔、赢过买入价对应的预期、超出最多);`retired` 结算满 200 笔没赢过预期,已从
   * 推送里撤下,后台继续记;`paused` 运营者关掉了推送。
   */
  status: "active" | "leading" | "retired" | "paused";
  /** 退役的时刻(unix 秒)和当时的读数;没有退役是 null。 */
  retired: { at: number; settled: number; wins: number; implied: number } | null;
}

export interface RecordFeed {
  updatedAt: number;
  strategies: RecordFeedStrategy[];
  /** 存证链状态:最近一次 digest 的日期与链尾哈希(供第三方对账起点)。 */
  digest: { day: string | null; tail: string | null };
  /**
   * 逐日存证行(2026-09-07 追加,最多 30 天)。
   *
   * 只有链尾时,「按 id 升序复算即可验证」这句话执行不了 —— 复算要对照的是
   * **每一天**的摘要,而历史摘要此前只存在于 TG 频道消息里。有了这一段,
   * 配上带 signal_id 的公开 CSV,验证才真的只差一条命令(scripts/verify-digest)
   * 或 /record 上那个按钮。
   *
   * 空数组 = 本部署还没产出过存证行(表是 2026-09-07 才建的,向前积累)。
   */
  digests: DigestDay[];
}

const RECORD_DAYS = 30;
const WINDOWS: readonly { key: RecordWindowKey; days: number | null }[] = [
  { key: "30d", days: RECORD_DAYS },
  { key: "90d", days: 90 },
  { key: "all", days: null },
];
const SETTLED_RECENT_LIMIT = 10;

/**
 * 存在任一 sent entry 投递的信号(公开账的准入判据)。SQL 片段,信号表别名必须是 s;
 * 结算口径核对(lib/settlementCrosscheck)用同一条判据数「已公开」。
 */
export const PUSHED_EXISTS = `EXISTS (SELECT 1 FROM signal_deliveries d
   WHERE d.signal_id = s.id AND d.event = 'entry' AND d.status = 'sent')`;

const DIGEST_DAYS = 30;

/** 已发布、尚未结算的一条信号 —— 结算雷达(lib/settlementRadar)的范围。 */
export interface PendingPublishedSignal {
  id: number;
  strategy: string;
  conditionId: string;
  title: string;
  outcome: string;
  outcomeIndex: number | null;
  emittedAt: number;
}

/**
 * 已发布(同一条 PUSHED_EXISTS 准入判据)且 settled = 0 的信号,最早发出的在前。
 * 纯本地读,零上游 —— 打上游查结算进度是雷达路由自己的事,与本页的 feed 分开。
 */
export function listPendingPublishedSignals(
  db: DB,
): PendingPublishedSignal[] {
  const rows = db
    .prepare(
      `SELECT s.id, st.name AS strategy, s.condition_id, s.title, s.outcome,
              s.outcome_index, s.emitted_at
       FROM strategy_signals s
       JOIN follow_strategies st ON st.id = s.strategy_id
       WHERE s.settled = 0 AND ${PUSHED_EXISTS}
       ORDER BY s.emitted_at ASC, s.id ASC`,
    )
    .all() as {
    id: number;
    strategy: string;
    condition_id: string;
    title: string | null;
    outcome: string;
    outcome_index: number | null;
    emitted_at: number;
  }[];
  return rows.map((r) => ({
    id: r.id,
    strategy: r.strategy,
    conditionId: r.condition_id,
    title: r.title ?? "",
    outcome: r.outcome,
    outcomeIndex: r.outcome_index,
    emittedAt: r.emitted_at,
  }));
}

/** 一条已发布的信号，算战绩要用的几列。 */
interface PublishedRow {
  emittedAt: number;
  settled: number;
  price: number | null;
  won: number | null;
  pnl: number | null;
}

/** 一段时间里的发出条数、战绩和纸面盈亏。 */
function windowOf(
  key: RecordWindowKey,
  days: number | null,
  rows: readonly PublishedRow[],
): RecordWindow {
  const graded = rows.filter(
    (r): r is PublishedRow & { won: number } => r.settled === 1 && r.won != null,
  );
  // gradeRows 的入场谓词(见 lib/signalRecord 的 record()):无价=无基准=
  // 不可评级,该行两边账都不进。这里照抄,不复述阈值。
  const priced = graded.filter(
    (g) => typeof g.price === "number" && Number.isFinite(g.price),
  );
  return {
    key,
    days,
    pushed: rows.length,
    record: gradeRows(
      graded.map((g) => ({ won: g.won, price: g.price, side: "BUY" })),
    ),
    realizedPnl:
      priced.length > 0 && priced.every((g) => g.pnl != null)
        ? priced.reduce((sum, g) => sum + (g.pnl as number), 0)
        : null,
  };
}

function retiredOf(
  at: number,
  reading: string | null,
): RecordFeedStrategy["retired"] {
  try {
    const r = JSON.parse(reading ?? "null") as SignalRecord | null;
    if (r && typeof r.settled === "number")
      return { at, settled: r.settled, wins: r.wins, implied: r.implied };
  } catch {
    // 读数坏了只丢读数,时刻照给。
  }
  return { at, settled: 0, wins: 0, implied: 0 };
}

export function buildRecordFeed(
  db: DB,
  opts: { nowSec?: number } = {},
): RecordFeed {
  const nowSec = opts.nowSec ?? Math.floor(Date.now() / 1000);
  const strategies = db
    .prepare(
      `SELECT st.id, st.name, st.params_json, st.push_enabled, st.retired_at,
              st.retired_reading, st.push_resumed_at
       FROM follow_strategies st
       WHERE EXISTS (SELECT 1 FROM strategy_signals s
                     WHERE s.strategy_id = st.id AND ${PUSHED_EXISTS})
       ORDER BY st.id`,
    )
    .all() as {
    id: number;
    name: string;
    params_json: string | null;
    push_enabled: number;
    retired_at: number | null;
    retired_reading: string | null;
    push_resumed_at: number | null;
  }[];
  const leader = pickLeader(
    strategies.map((st) => ({
      id: st.id,
      retired: st.push_enabled !== 1,
      record: retireReading(db, st.id, nowSec, st.push_resumed_at ?? 0).record,
    })),
  );

  const out: RecordFeedStrategy[] = strategies.map((st) => {
    // 一条查询同时喂发出条数、record 与纸面盈亏 —— 这几个数必须出自同一批行,
    // 分成几条 SQL 迟早会被改歪一条(窗口/投递谓词各改各的),那时页面上并排的
    // 数就分了家。三段时间也从这一批里按发出时刻切。
    const rows = db
      .prepare(
        `SELECT s.emitted_at AS emittedAt, s.settled, s.entry_price AS price,
                s.won, s.realized_pnl AS pnl
         FROM strategy_signals s
         WHERE s.strategy_id = ? AND ${PUSHED_EXISTS}`,
      )
      .all(st.id) as PublishedRow[];
    const windows = WINDOWS.map(({ key, days }) =>
      windowOf(
        key,
        days,
        days == null
          ? rows
          : rows.filter((r) => r.emittedAt >= nowSec - days * 86_400),
      ),
    );
    const recent = windows[0];
    const settledRecent = (
      db
        .prepare(
          `SELECT s.id, s.condition_id, s.title, s.outcome, s.entry_price,
                  s.exit_price, s.won, s.realized_pnl, s.settled_ts
           FROM strategy_signals s
           WHERE s.strategy_id = ? AND s.settled = 1 AND ${PUSHED_EXISTS}
           ORDER BY s.settled_ts DESC LIMIT ${SETTLED_RECENT_LIMIT}`,
        )
        .all(st.id) as {
        id: number;
        condition_id: string;
        title: string | null;
        outcome: string;
        entry_price: number | null;
        exit_price: number | null;
        won: number | null;
        realized_pnl: number | null;
        settled_ts: number | null;
      }[]
    ).map((r) => ({
      id: r.id,
      conditionId: r.condition_id,
      title: r.title ?? "",
      outcome: r.outcome,
      entryPrice: r.entry_price,
      exitPrice: r.exit_price,
      won: r.won === 1 ? true : r.won === 0 ? false : null,
      realizedPnl: r.realized_pnl,
      settledAt: r.settled_ts ?? 0,
    }));
    return {
      id: st.id,
      code: strategyCode(st.name),
      name: st.name,
      source: sourceOf(st.params_json),
      pushedCount: rows.length,
      record: recent.record,
      realizedPnl: recent.realizedPnl,
      windows,
      settledRecent,
      status:
        st.push_enabled === 1
          ? st.id === leader
            ? ("leading" as const)
            : ("active" as const)
          : st.retired_at != null
            ? ("retired" as const)
            : ("paused" as const),
      retired:
        st.push_enabled !== 1 && st.retired_at != null
          ? retiredOf(st.retired_at, st.retired_reading)
          : null,
    };
  });
  // 目前领先的排第一,退役和关掉的排最后;同一组里按编号,和以前一样。
  const rank = { leading: 0, active: 1, paused: 2, retired: 3 } as const;
  out.sort((a, b) => rank[a.status] - rank[b.status] || a.id - b.id);

  const cfg = (key: string): string | null =>
    (
      db.prepare("SELECT value FROM config WHERE key = ?").get(key) as
        { value: string | null } | undefined
    )?.value ?? null;

  return {
    updatedAt: nowSec,
    strategies: out,
    digest: { day: cfg(DIGEST_DAY_KEY), tail: cfg(DIGEST_PREV_KEY) },
    digests: listDigestDays(db, DIGEST_DAYS),
  };
}
