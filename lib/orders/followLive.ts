import { ALERT_MARKET_EXPR, type DB } from "../db";
import { settleWon } from "../outcomeStats";
import { getOrderEngineConfig } from "./config";
import type { OrderRule } from "./feedOrders";
import {
  FOLLOW_MIN_SAMPLE,
  RETENTION_GROUPS,
  retentionGroup,
  returnPerDollar,
  sideReading,
  type FollowEntry,
  type FollowSide,
  type RetentionKey,
} from "./followReport";
import { ORDER_FILLS_KEEP_DAYS } from "./store";

// 看到消息时跟单（拆单聚合 S26，P24）：合单推送每条首发都读一次盘口，记下当时的卖一价（order_quotes 的
// post 行，lib/orders/quotes.ts）；这里把它和结算结果对上，回答「读者看到消息时按卖一价买入，结果怎样」。
// P6 的可跟性报告（./followReport.ts）用的是价格历史上的价，这里用的是首发那一刻真读到的盘口。
//
// - 样本：每条链的首发一次，就是 post 行，一条链一行；只算买入链（卖出链的现价是买一价，不是跟单价）。
//   读到卖一价的（状态 ok，卖一不是空值）才进命中率；读不到的（超时、出错、过期、卖一为空）只进覆盖率
//   的分母；还在排队读的（pending，最多 5 分钟）两边都不进，单独记个数。
// - 结算：先找根合单的锚点成交对应的告警行（大额、聪明钱两类），读它在 alert_outcomes 里的结算价。
//   根合单的成交明细（order_fills）留 90 天，清掉以后按根合单的钱包、代币和首末笔时间在告警里找同一批
//   锚点成交的行（orders.anchored 记着根合单有过锚点成交）。全小单的根合单没有告警行，读 order_outcomes。
//   都没有的算未结算，不进命中率。
// - 四组读数：
//   1. 按卖一价买入：命中率（settleWon，买入，价格取卖一价）和每 1 美元的平均回报（结算价 ÷ 卖一价 − 1）；
//   2. 同一批按鲸鱼均价（post 行记下的链均价，就是消息里写的均价）买入的同样两个数，以及 1 减 2（跟单成本）；
//   3. 按 post 行记下的回报保留率分四组（不低于 90%、70% 到 90%、50% 到 70%、低于 50%），各给命中率和回报，
//      没有保留率的不进分组；
//   4. 读数覆盖率：读到卖一价的首发 ÷ 全部首发（不含还在排队读的）。
// - 分出输赢的不到 30 个写「样本不足」，不给命中率和回报；区间按市场数算（P6 的 FOLLOW_MIN_SAMPLE 和
//   tallyHitRate，经 sideReading）。
// - 窗口：全部 post 行（order_quotes 一直留着），面板写出第一行和最后一行的时刻。
//
// 只读，不写任何表，不调上游，不进推送、个人通知、信号总线和契约接口。管理接口给完整报告（带逐条明细），
// /record 的面板只拿汇总（followLiveSummary）。

/** 锚点成交对应的告警是逐笔规则的这两类（lib/alertEngine.ts 的 onMatched）。 */
const ANCHOR_ALERT_TYPES = ["large", "smart"] as const;
const ANCHOR_TYPES_SQL = ANCHOR_ALERT_TYPES.map((t) => `'${t}'`).join(", ");

export const FOLLOW_LIVE_RULES = {
  /** 分出输赢的不到这么多，不给命中率和回报（沿用 P6）。 */
  minSample: FOLLOW_MIN_SAMPLE,
  /** 根合单的成交明细留几天；清掉以后按时间在告警里找锚点（lib/orders/store.ts）。 */
  fillsKeepDays: ORDER_FILLS_KEEP_DAYS,
} as const;

/** 读不到卖一价的原因。 */
export type FollowLiveMiss = "timeout" | "error" | "expired" | "emptyAsk";

export const FOLLOW_LIVE_MISSES: readonly FollowLiveMiss[] = [
  "timeout",
  "error",
  "expired",
  "emptyAsk",
];

/** 结算价从哪来：锚点成交的告警行、按时间找到的告警行（成交明细清掉以后）、全小单的结算记录。 */
export type FollowLiveSettleSource = "alert" | "alertWindow" | "smallOnly";

/** 一条买入链的首发：post 行、根合单和结算价。 */
export interface FollowLiveRow {
  rootId: number;
  eventId: number;
  /**
   * 读数的时刻（投递的时钟，unix 秒）：发之前读的是发送那一刻，发完在后台补读的是读回来的那一刻，还在
   * 排的是排队的那一刻。
   */
  at: number;
  /** 首发时链的末笔成交时刻。 */
  lastFillTs: number;
  /** ok、timeout、error、pending、expired（lib/orders/quotes.ts 的 QuoteRowStatus）。 */
  status: string;
  bestAsk: number | null;
  /** 首发时链的均价，消息里写的「均价」。 */
  vwap: number | null;
  /** 首发时记下的回报保留率（消息里「回报保留」那个数，没截到 100%）。 */
  retention: number | null;
  /** 推送里标了「已跑远」。 */
  stale: boolean;
  wallet: string;
  conditionId: string;
  title: string | null;
  outcome: string | null;
  /** 结算价；没结算是 null。 */
  resolution: number | null;
  settledBy: FollowLiveSettleSource | null;
}

/** 按某个价格买入的一行：settleWon（平局是 null）和每 1 美元的回报。 */
export interface FollowLiveFill {
  won: boolean | null;
  ret: number;
}

/** 完整报告里的一行明细（只在管理接口里）。 */
export interface FollowLiveRowReading extends FollowLiveRow {
  /** 读到了卖一价。 */
  read: boolean;
  /** 读不到的原因；读到了、或者还在排队读的是 null。 */
  miss: FollowLiveMiss | null;
  /** 进了四组读数（读到了卖一价，链的均价也比得了）。 */
  counted: boolean;
  /** 保留率分组；不进读数或者没有保留率的是 null。 */
  group: RetentionKey | null;
  /** 按卖一价买入；没结算或者不进读数的是 null。 */
  atAsk: FollowLiveFill | null;
  /** 按鲸鱼均价买入；同上。 */
  atWhale: FollowLiveFill | null;
}

export interface FollowLiveRetention {
  key: RetentionKey;
  /** 这一组的首发（已结算和还在等的都算）。 */
  rows: number;
  /** 占有保留率的首发的比例；一行都没有是 null。 */
  share: number | null;
  /** 这一组按卖一价买入。 */
  atAsk: FollowSide;
}

/** /record 面板用的汇总（GET /api/record/follow）：只有计数和读数，没有逐条明细。 */
export interface FollowLiveSummary {
  nowSec: number;
  /** 第一行和最后一行首发读数的时刻；一行都没有是 null。 */
  window: { firstAt: number | null; lastAt: number | null };
  ledger: {
    /** 全部首发（买入链的 post 行）。 */
    sent: number;
    /** 还在排队读的（不进覆盖率）。 */
    pending: number;
    /** 读到了卖一价的。 */
    read: number;
    /** 读不到的，按原因。 */
    missed: Record<FollowLiveMiss, number>;
    /** 读到了卖一价、但首发时链的均价不在 (0, 1) 里，比不了（坏数据），不进四组读数。 */
    skipped: number;
    /** 进四组读数的首发里已结算的（含平局）。 */
    settled: number;
    /** 进四组读数的首发落在几个市场上。 */
    markets: number;
    /** 读到了卖一价、推送里标了「已跑远」的。 */
    stale: number;
  };
  /** 4. 读数覆盖率：读到卖一价的首发 ÷ 全部首发（不含还在排队读的）。 */
  coverage: { read: number; total: number; rate: number | null };
  /** 1. 按消息发出时的卖一价买入。 */
  atAsk: FollowSide;
  /** 2. 同一批按鲸鱼均价买入。 */
  atWhale: FollowSide;
  /** 跟单成本：1 减 2，命中率差和每 1 美元回报差；任一边没有读数是 null。 */
  cost: { hit: number | null; ret: number | null };
  /** 3. 按回报保留率分组。 */
  retention: FollowLiveRetention[];
  /** 进了读数、没有保留率的（不进分组）。 */
  noRetention: number;
  rules: OrderRule & {
    minSample: number;
    /** 离末笔成交超过这么多秒才在发之前读盘口（合单引擎的配置）。 */
    quoteAfterSec: number;
    /** 保留率低于它标「已跑远」（合单引擎的配置）。 */
    staleRetention: number;
  };
}

/** 完整报告（GET /api/admin/orders/follow-live）：汇总加逐条明细和口径说明。 */
export interface FollowLiveReport extends FollowLiveSummary {
  rows: FollowLiveRowReading[];
  elapsedMs: number | null;
  declarations: string[];
}

const finite = (v: number | null | undefined): v is number =>
  v != null && Number.isFinite(v);
/** 卖一价能不能当买入价：在 (0, 1] 里。 */
const validAsk = (p: number | null): p is number =>
  finite(p) && p > 0 && p <= 1;
/** 鲸鱼均价能不能比：在 (0, 1) 里（和 P6 的鲸鱼成交价一样）。 */
const validVwap = (p: number | null): p is number =>
  finite(p) && p > 0 && p < 1;

/**
 * 一行首发读数的归类：读到了卖一价；还在排队读；或者读不到（原因）。状态 ok 但卖一是空值的是卖盘空着；
 * 卖一不在 (0, 1] 里、或者不认识的状态都算出错。
 */
export function classifyPost(row: Pick<FollowLiveRow, "status" | "bestAsk">): {
  read: boolean;
  pending: boolean;
  miss: FollowLiveMiss | null;
} {
  switch (row.status) {
    case "pending":
      return { read: false, pending: true, miss: null };
    case "ok":
      if (row.bestAsk == null) {
        return { read: false, pending: false, miss: "emptyAsk" };
      }
      return validAsk(row.bestAsk)
        ? { read: true, pending: false, miss: null }
        : { read: false, pending: false, miss: "error" };
    case "timeout":
    case "expired":
      return { read: false, pending: false, miss: row.status };
    default:
      return { read: false, pending: false, miss: "error" };
  }
}

const fillAt = (entry: number, resolution: number): FollowLiveFill => ({
  won: settleWon("BUY", entry, resolution),
  ret: returnPerDollar(entry, resolution),
});

const diff = (a: number | null, b: number | null): number | null =>
  a == null || b == null ? null : a - b;

const utcText = (sec: number): string =>
  new Date(sec * 1000).toISOString().slice(0, 16).replace("T", " ");

/** 管理接口 JSON 里的口径说明，事先定好，不按结果改。 */
export function followLiveDeclarations(
  rules: FollowLiveSummary["rules"],
  window: FollowLiveSummary["window"],
): string[] {
  const span =
    window.firstAt == null || window.lastAt == null
      ? "现在一行都没有：合单推送打开之后才有读数。"
      : `现在的首发从 ${utcText(window.firstAt)} 到 ${utcText(window.lastAt)}（UTC）。`;
  return [
    `样本：合单推送每条发出去的首发都在 order_quotes 留一行 post 读数，一条链一行；只算买入链（卖出链的现价是买一价，不是跟单价）。只有合单推送打开以后才有这种行，order_quotes 一直留着，所以窗口是全部 post 行。${span}`,
    `卖一价：首发离末笔成交超过 ${rules.quoteAfterSec} 秒的，发之前读盘口（最多等 1.5 秒）；不到的，发完之后在后台读（这一轮的预算用完了就下一轮，排了 5 分钟还没轮到记过期）。读到卖一价（状态 ok、卖一不是空值）的才进命中率；读不到的（超时、出错、过期、卖一为空）只进覆盖率的分母；还在排队读的两边都不进，单独记个数。`,
    `结算：先找根合单的锚点成交对应的告警行（大额、聪明钱两类），读它在 alert_outcomes 里的结算价；根合单的成交明细只留 ${FOLLOW_LIVE_RULES.fillsKeepDays} 天，清掉以后按根合单的钱包、代币和首末笔时间在告警里找同一批锚点成交的行。全小单的根合单没有告警行，读 order_outcomes。都没有的算未结算，不进命中率。`,
    "命中：结算价高于买入价算中，低于算不中，和逐笔战绩同一个判法（settleWon）；结算价在 50¢ 附近，或者等于买入价的算平局，不进分母。每 1 美元的回报 = 结算价 ÷ 买入价 − 1；平均是每条首发各投 1 美元的平均，平局也算进去。",
    "跟单成本：同一批首发按鲸鱼均价（首发时链的均价，就是消息里写的均价）买入再算一遍，按卖一价的读数减去它；负数是看到消息才去买比鲸鱼自己的价差多少。",
    `回报保留率分组：用首发时记下的保留率（消息里「回报保留」那个数），分不低于 90%、70% 到 90%、50% 到 70%、低于 50% 四组，各给按卖一价买入的命中率和回报；没有保留率的不进分组。推送里标「已跑远」的是保留率低于 ${Math.round(rules.staleRetention * 100)}%、而且现价比均价贵的那些。`,
    `分出输赢的不到 ${rules.minSample} 个时写「样本不足」，不给命中率和回报。区间是按市场数算的 95% 区间：同一个市场的首发结算结果一样，市场数比条数更能说明样本有多大。`,
    "不算手续费和滑点：卖一价只是盘口第一档，跟大额要吃到更贵的档；吃单手续费也没扣。读数是读者看到消息那一刻能拿到的最好的价，所以偏乐观。",
    "只是展示：只读，不写任何表，不调上游，不进推送、个人通知、信号总线和契约接口；/record 的面板只给汇总，逐条明细只在这份 JSON 里。",
  ];
}

/** 算报告。纯函数：rows 是买入链的首发（readFollowLiveRows），一条链一行。 */
export function buildFollowLiveReport(input: {
  rows: readonly FollowLiveRow[];
  nowSec: number;
  rule: OrderRule;
  quoteAfterSec: number;
  staleRetention: number;
  minSample?: number;
  elapsedMs?: number | null;
}): FollowLiveReport {
  const minSample = input.minSample ?? FOLLOW_LIVE_RULES.minSample;
  const missed: Record<FollowLiveMiss, number> = {
    timeout: 0,
    error: 0,
    expired: 0,
    emptyAsk: 0,
  };
  let pending = 0;
  let read = 0;
  let skipped = 0;
  let stale = 0;
  let settled = 0;
  let firstAt: number | null = null;
  let lastAt: number | null = null;
  const markets = new Set<string>();
  const entries: FollowEntry[] = [];
  const groups = new Map<RetentionKey, FollowEntry[]>(
    RETENTION_GROUPS.map((g) => [g.key, []]),
  );
  let grouped = 0;
  let noRetention = 0;
  const out: FollowLiveRowReading[] = [];

  for (const r of input.rows) {
    if (firstAt == null || r.at < firstAt) firstAt = r.at;
    if (lastAt == null || r.at > lastAt) lastAt = r.at;
    const c = classifyPost(r);
    const reading: FollowLiveRowReading = {
      ...r,
      read: c.read,
      miss: c.miss,
      counted: false,
      group: null,
      atAsk: null,
      atWhale: null,
    };
    out.push(reading);
    if (c.pending) {
      pending++;
      continue;
    }
    if (c.miss) {
      missed[c.miss]++;
      continue;
    }
    read++;
    if (r.stale) stale++;
    const ask = r.bestAsk as number;
    if (!validVwap(r.vwap)) {
      skipped++;
      continue;
    }
    const resolution = finite(r.resolution) ? r.resolution : null;
    const e: FollowEntry = {
      conditionId: r.conditionId,
      entry: ask,
      whale: r.vwap,
      resolution,
    };
    entries.push(e);
    reading.counted = true;
    markets.add(r.conditionId.toLowerCase());
    if (resolution != null) {
      settled++;
      reading.atAsk = fillAt(ask, resolution);
      reading.atWhale = fillAt(r.vwap, resolution);
    }
    if (finite(r.retention)) {
      const g = retentionGroup(r.retention);
      reading.group = g;
      groups.get(g)?.push(e);
      grouped++;
    } else {
      noRetention++;
    }
  }

  const atAsk = sideReading(entries, (e) => e.entry, minSample);
  const atWhale = sideReading(entries, (e) => e.whale, minSample);
  const total = read + Object.values(missed).reduce((a, b) => a + b, 0);
  const rules = {
    gapSec: input.rule.gapSec,
    maxSpanSec: input.rule.maxSpanSec,
    minSample,
    quoteAfterSec: input.quoteAfterSec,
    staleRetention: input.staleRetention,
  };
  const window = { firstAt, lastAt };
  return {
    nowSec: input.nowSec,
    window,
    ledger: {
      sent: input.rows.length,
      pending,
      read,
      missed,
      skipped,
      settled,
      markets: markets.size,
      stale,
    },
    coverage: { read, total, rate: total > 0 ? read / total : null },
    atAsk,
    atWhale,
    cost: {
      hit: diff(atAsk.hit.rate, atWhale.hit.rate),
      ret: diff(atAsk.ret.mean, atWhale.ret.mean),
    },
    retention: RETENTION_GROUPS.map((g) => {
      const list = groups.get(g.key) ?? [];
      return {
        key: g.key,
        rows: list.length,
        share: grouped > 0 ? list.length / grouped : null,
        atAsk: sideReading(list, (e) => e.entry, minSample),
      };
    }),
    noRetention,
    rules,
    rows: out,
    elapsedMs: input.elapsedMs ?? null,
    declarations: followLiveDeclarations(rules, window),
  };
}

/** 去掉逐条明细和口径说明，只留汇总（公开的页面接口用）。 */
export function followLiveSummary(r: FollowLiveReport): FollowLiveSummary {
  return {
    nowSec: r.nowSec,
    window: r.window,
    ledger: r.ledger,
    coverage: r.coverage,
    atAsk: r.atAsk,
    atWhale: r.atWhale,
    cost: r.cost,
    retention: r.retention,
    noRetention: r.noRetention,
    rules: r.rules,
  };
}

// ---------------------------------------------------------------------------
// 读库

/**
 * 买入链的首发读数，连上根合单和两种结算价：根合单锚点成交的告警行在 alert_outcomes 里的结算价（按锚点
 * 成交的时间取第一个已结算的；同一个代币，哪一行都一样），全小单根合单在 order_outcomes 里的结算价。
 * has_fills 是根合单的成交明细还在不在（留 90 天）。`a.type IN (...) AND a.dedup_key = f.dedup_key` 走
 * idx_alerts_type_dedup；order_quotes 按 (kind, at) 的索引读。
 */
export const FOLLOW_LIVE_SQL = `SELECT q.root_id AS rootId, q.event_id AS eventId, q.at, q.last_fill_ts AS lastFillTs,
       q.status, q.best_ask AS bestAsk, q.vwap, q.retention, q.stale,
       r.wallet, r.asset, r.condition_id AS conditionId, r.title, r.outcome,
       r.first_ts AS firstTs, r.last_ts AS lastTs, r.anchored,
       (SELECT ao.resolution_price
          FROM order_fills f
          JOIN alerts a ON a.type IN (${ANCHOR_TYPES_SQL}) AND a.dedup_key = f.dedup_key
          JOIN alert_outcomes ao ON ao.alert_id = a.id
         WHERE f.order_id = q.root_id AND f.anchored = 1
           AND ao.resolved = 1 AND ao.resolution_price IS NOT NULL
         ORDER BY f.ts, a.id
         LIMIT 1) AS anchorRp,
       EXISTS (SELECT 1 FROM order_fills f WHERE f.order_id = q.root_id) AS hasFills,
       (SELECT x.resolution_price
          FROM order_outcomes x
         WHERE x.order_id = q.root_id AND x.resolved = 1) AS smallRp
  FROM order_quotes q
  JOIN orders r ON r.id = q.root_id
 WHERE q.kind = 'post' AND r.side = 'BUY'
 ORDER BY q.at, q.id`;

/**
 * 根合单的成交明细清掉以后找锚点成交的告警行：同一个市场（走 idx_alerts_market）、根合单首末笔之间的
 * 大额和聪明钱告警，再按钱包、代币和方向筛。`+type` 不让 SQLite 去挑类型的索引。
 */
export const FOLLOW_LIVE_WINDOW_SQL = `SELECT (SELECT o.resolution_price
                 FROM alert_outcomes o
                WHERE o.alert_id = alerts.id AND o.resolved = 1) AS rp,
              CASE WHEN json_valid(payload)
                   THEN json_extract(payload, '$.proxyWallet', '$.asset', '$.side')
              END AS j
         FROM alerts
        WHERE ${ALERT_MARKET_EXPR} = ? AND created_at >= ? AND created_at <= ?
          AND +type IN (${ANCHOR_TYPES_SQL})
        ORDER BY created_at, id`;

interface PostDbRow {
  rootId: number;
  eventId: number;
  at: number;
  lastFillTs: number;
  status: string;
  bestAsk: number | null;
  vwap: number | null;
  retention: number | null;
  stale: number;
  wallet: string;
  asset: string;
  conditionId: string;
  title: string | null;
  outcome: string | null;
  firstTs: number;
  lastTs: number;
  anchored: number;
  anchorRp: number | null;
  hasFills: number;
  smallRp: number | null;
}

/** 读首发：一条链一行（同一条链万一有两行，留先读的那行），连上结算价。 */
export function readFollowLiveRows(db: DB): FollowLiveRow[] {
  const raw = db.prepare(FOLLOW_LIVE_SQL).all() as PostDbRow[];
  const byWindow = db.prepare(FOLLOW_LIVE_WINDOW_SQL);
  const seen = new Set<number>();
  const rows: FollowLiveRow[] = [];
  for (const r of raw) {
    if (seen.has(r.rootId)) continue;
    seen.add(r.rootId);
    let resolution: number | null = null;
    let settledBy: FollowLiveSettleSource | null = null;
    if (finite(r.anchorRp)) {
      resolution = r.anchorRp;
      settledBy = "alert";
    } else if (finite(r.smallRp)) {
      resolution = r.smallRp;
      settledBy = "smallOnly";
    } else if (r.hasFills === 0 && r.anchored > 0) {
      // 成交明细清掉了：按根合单的钱包、代币和首末笔时间找同一批锚点成交的告警行。
      const wallet = r.wallet.toLowerCase();
      const hits = byWindow.all(
        r.conditionId.toLowerCase(),
        r.firstTs,
        r.lastTs,
      ) as { rp: number | null; j: string | null }[];
      for (const h of hits) {
        if (!finite(h.rp) || h.j == null) continue;
        let v: unknown;
        try {
          v = JSON.parse(h.j);
        } catch {
          continue;
        }
        if (!Array.isArray(v)) continue;
        const [w, asset, side] = v as unknown[];
        if (
          typeof w === "string" &&
          w.toLowerCase() === wallet &&
          asset === r.asset &&
          side === "BUY"
        ) {
          resolution = h.rp;
          settledBy = "alertWindow";
          break;
        }
      }
    }
    rows.push({
      rootId: r.rootId,
      eventId: r.eventId,
      at: r.at,
      lastFillTs: r.lastFillTs,
      status: r.status,
      bestAsk: r.bestAsk,
      vwap: r.vwap,
      retention: r.retention,
      stale: r.stale === 1,
      wallet: r.wallet,
      conditionId: r.conditionId,
      title: r.title,
      outcome: r.outcome,
      resolution,
      settledBy,
    });
  }
  return rows;
}

/** 读库、算报告。管理接口用完整报告；公开接口用 followLiveSummary 剥掉明细。 */
export function loadFollowLiveReport(db: DB, nowSec: number): FollowLiveReport {
  const t0 = performance.now();
  const rows = readFollowLiveRows(db);
  const c = getOrderEngineConfig(db);
  const report = buildFollowLiveReport({
    rows,
    nowSec,
    rule: { gapSec: c.gapSec, maxSpanSec: c.maxSpanSec },
    quoteAfterSec: c.quoteAfterSec,
    staleRetention: c.staleRetention,
  });
  report.elapsedMs = Math.round(performance.now() - t0);
  return report;
}
