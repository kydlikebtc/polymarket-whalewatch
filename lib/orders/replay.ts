import type { DB } from "../db";
import { clusteredInterval, settleWon } from "../outcomeStats";
import { sessionize, type Session } from "./sessionize";
import { DEFAULT_TIERS_USD, shouldNotifyAdd } from "./tiers";

// S6 账本回放：用合单的归并规则重放 alerts 里近 30 天的大额行，回答「如果当初按合单推送，
// 会是多少张单、通知能覆盖多少金额、战绩差多少」。只读本地账本，不调上游，不写任何表；
// 读数只进管理页「阈值重推」的「合单校准」，不改任何已发布的数字。
//
// 账本里只有过了门槛的成交，没过门槛的小单不在里面，所以回放出来的合单偏少、偏短，合计
// 也偏低。完整的画面要等成交间隔的七天实测（S7）。

/** 回放读近多少天的账本。 */
export const REPLAY_WINDOW_DAYS = 30;
/** 回放的四档合并间隔（秒）。 */
export const REPLAY_GAPS_SEC: readonly number[] = [30, 60, 120, 300];
/** 卡片标题那句话用的间隔：合单引擎的默认间隔。 */
export const REPLAY_HEADLINE_GAP_SEC = 120;
/** 一张合单从首笔起最多多少秒（合单引擎 maxSpanSec 的默认值）。 */
export const REPLAY_MAX_SPAN_SEC = 600;
/** 现有规则的推送冷却：同一钱包同一市场 30 分钟（提醒条件的默认值）。 */
export const REPLAY_COOLDOWN_SEC = 30 * 60;
/** 同一条链两次跟进通知至少隔多少秒（followMinGapSec 的默认值）。 */
export const REPLAY_FOLLOW_MIN_GAP_SEC = 60;
/** 收单宽限：静默超过间隔之后再等这么多秒才收单。 */
export const ORDER_CLOSE_GRACE_SEC = 15;
/** 跟进链从首条通知起跟多久（trackHours 的默认值）。 */
export const REPLAY_TRACK_HOURS = 24;
/** 命中率至少要这么多个分出输赢的样本，卡片才给数。 */
export const REPLAY_MIN_HIT_SAMPLE = 30;

/** 笔数分布的桶：1、2、3 到 5、6 到 10、11 笔以上。 */
export const FILL_COUNT_BUCKETS: readonly (readonly [number, number | null])[] =
  [
    [1, 1],
    [2, 2],
    [3, 5],
    [6, 10],
    [11, null],
  ];
/** 多笔合单的时长分布（秒）：同一秒、1 到 30、31 到 60、61 到 120、121 到 300、301 以上（合单最长 600 秒）。 */
export const DURATION_BUCKETS: readonly (readonly [number, number | null])[] = [
  [0, 0],
  [1, 30],
  [31, 60],
  [61, 120],
  [121, 300],
  [301, null],
];

/** 账本里的一笔成交，连同它回填好的结算结果。 */
export interface ReplayFill {
  wallet: string;
  asset: string;
  conditionId: string;
  side: "BUY" | "SELL";
  ts: number; // 成交时间（unix 秒）
  size: number;
  price: number;
  usd: number; // size × price
  /** 结算结果已回填并且已结算。 */
  resolved: boolean;
  /** 这个结果的结算价；没结算或没回填是 null。 */
  resolutionPrice: number | null;
  /** 这一行自己的输赢（alert_outcomes.won）；没结算、没回填或平局是 null。 */
  won: boolean | null;
}

export interface CountBucket {
  lo: number;
  hi: number | null; // null = 没有上限
  orders: number;
  usd: number;
}

export interface HitRateReading {
  /** 分出输赢的样本数（分母）。 */
  n: number;
  hits: number;
  rate: number | null;
  /** 按市场数算的 95% 区间；没有样本是 null。 */
  lo: number | null;
  hi: number | null;
  /** 分母里的样本落在几个市场上。 */
  markets: number;
  /** 已结算但算平局的（结算价在 50¢ 附近，或者等于入场价；不是 0 或 1 的结算，差不到半美分也算）。 */
  pushes: number;
  /** 还没结算或结果还没回填的。 */
  pending: number;
}

export interface CoverageReading {
  coveredUsd: number;
  /** 通知里写出的金额占账本金额的比例；账本为空是 null。 */
  coverage: number | null;
}

export interface LegacyReading extends CoverageReading {
  pushes: number;
}

export interface OrderRulesReading extends CoverageReading {
  /** 首条通知（每条跟进链一条）。 */
  opens: number;
  /** 「加码」通知。 */
  adds: number;
}

export interface GapReading {
  gapSec: number;
  orders: number;
  /** 两笔以上的合单：张数、其中的成交笔数和金额。 */
  multiOrders: number;
  multiFills: number;
  multiUsd: number;
  fillCounts: CountBucket[];
  /** 只算多笔合单；单笔合单的时长总是 0。 */
  durations: CountBucket[];
  orderRules: OrderRulesReading;
  perOrder: HitRateReading;
}

export interface ReplayRules {
  gapsSec: number[];
  headlineGapSec: number;
  maxSpanSec: number;
  cooldownSec: number;
  followMinGapSec: number;
  closeGraceSec: number;
  trackHours: number;
  tiersUsd: number[];
  minHitSample: number;
}

export interface ReplayReadings {
  legacy: LegacyReading;
  perFill: HitRateReading;
  gaps: GapReading[];
}

export interface OrderReplayReport extends ReplayReadings {
  nowSec: number;
  window: { fromSec: number; toSec: number; days: number };
  ledger: {
    /** 能回放的行。 */
    fills: number;
    /** 窗口里缺字段、读不出来的行。 */
    skipped: number;
    usd: number;
    wallets: number;
    markets: number;
    firstTs: number | null;
    lastTs: number | null;
  };
  rules: ReplayRules;
  /** 读账本加回放一共用了多少毫秒；纯函数构建时不知道，是 null。 */
  elapsedMs: number | null;
  declarations: string[];
}

export const DEFAULT_REPLAY_RULES: ReplayRules = {
  gapsSec: [...REPLAY_GAPS_SEC],
  headlineGapSec: REPLAY_HEADLINE_GAP_SEC,
  maxSpanSec: REPLAY_MAX_SPAN_SEC,
  cooldownSec: REPLAY_COOLDOWN_SEC,
  followMinGapSec: REPLAY_FOLLOW_MIN_GAP_SEC,
  closeGraceSec: ORDER_CLOSE_GRACE_SEC,
  trackHours: REPLAY_TRACK_HOURS,
  tiersUsd: [...DEFAULT_TIERS_USD],
  minHitSample: REPLAY_MIN_HIT_SAMPLE,
};

const ratio = (part: number, whole: number): number | null =>
  whole > 0 ? part / whole : null;

/**
 * 现有规则：同一钱包同一市场，前 30 分钟内账本里已有行的（推送过或只入库的都算，和告警
 * 引擎的冷却查询一致）只入库；其余每一笔各推一条，只写自己这一笔的金额。
 */
export function replayLegacy(
  fills: readonly ReplayFill[],
  cooldownSec: number = REPLAY_COOLDOWN_SEC,
): LegacyReading {
  const sorted = [...fills].sort((a, b) => a.ts - b.ts);
  const lastByKey = new Map<string, number>();
  let pushes = 0;
  let coveredUsd = 0;
  let totalUsd = 0;
  for (const f of sorted) {
    totalUsd += f.usd;
    const key = `${f.wallet.toLowerCase()}:${f.conditionId.toLowerCase()}`;
    const last = lastByKey.get(key);
    lastByKey.set(key, f.ts);
    if (last != null && f.ts - last <= cooldownSec) continue;
    pushes++;
    coveredUsd += f.usd;
  }
  return { pushes, coveredUsd, coverage: ratio(coveredUsd, totalUsd) };
}

interface Step {
  ts: number;
  usd: number;
  /** 这一步所在的合单什么时候收单。 */
  closeAt: number;
}

interface Chain {
  openTs: number;
  cum: number;
  known: number;
  lastNotifyTs: number;
  adds: number;
  /** 被压住的「加码」什么时候补发；没有被压住的是 null。 */
  dueTs: number | null;
}

/** 合单规则下的一条通知。 */
export interface ReplayNotice {
  /** 归并键：小写的钱包、代币、方向。 */
  key: string;
  kind: "open" | "add";
  /** 发出的时刻（unix 秒）：首条是首笔的成交时间，补发的「加码」是到点的时刻。 */
  ts: number;
  /** 这条通知写到的累计金额。 */
  usd: number;
}

export type ChainRules = Pick<
  ReplayRules,
  "maxSpanSec" | "followMinGapSec" | "closeGraceSec" | "trackHours" | "tiersUsd"
> & { gapSec: number };

/**
 * 合单规则：同一钱包、代币、方向的第一张合单发首条，写当时同一秒的合计；之后
 * trackHours 内这个键的成交都挂在这条链上，累计满足 shouldNotifyAdd 时再通知一次。同一条
 * 链的第一次「加码」立刻发，之后两次至少隔 followMinGapSec；被压住的那次在间隔到点或所在
 * 合单收单时补发，金额取当时的累计。到点时链已经结束（满 trackHours）的不再补发。
 *
 * 返回每一条通知，以及通知覆盖的金额：每条链最后一次通知写到的累计之和。
 */
export function replayNotices(
  sessions: readonly Session<ReplayFill>[],
  rules: ChainRules,
): { notices: ReplayNotice[]; coveredUsd: number } {
  // 合单按首笔时间排好；同一个键的合单在时间上不重叠，按顺序接起来就是这个键的时间线。
  const stepsByKey = new Map<string, Step[]>();
  for (const s of sessions) {
    const closeAt =
      Math.min(s.lastTs + rules.gapSec, s.firstTs + rules.maxSpanSec) +
      rules.closeGraceSec;
    let steps = stepsByKey.get(s.key);
    if (!steps) {
      steps = [];
      stepsByKey.set(s.key, steps);
    }
    for (const f of s.fills) {
      const last = steps[steps.length - 1];
      if (last && last.ts === f.ts) last.usd += f.usd;
      else steps.push({ ts: f.ts, usd: f.usd, closeAt });
    }
  }

  const trackSec = rules.trackHours * 3600;
  const notices: ReplayNotice[] = [];
  let coveredUsd = 0;
  for (const [key, steps] of stepsByKey) {
    let chain: Chain | null = null;
    const fire = (c: Chain, atTs: number) => {
      c.adds++;
      c.known = c.cum;
      c.lastNotifyTs = atTs;
      c.dueTs = null;
      notices.push({ key, kind: "add", ts: atTs, usd: c.cum });
    };
    for (const step of steps) {
      // 到点的补发先走，写的是这一步之前的累计；到点时链已经结束的不再补发。
      if (
        chain &&
        chain.dueTs != null &&
        chain.dueTs < step.ts &&
        chain.dueTs < chain.openTs + trackSec
      ) {
        fire(chain, chain.dueTs);
      }
      if (chain && step.ts - chain.openTs >= trackSec) {
        coveredUsd += chain.known;
        chain = null;
      }
      if (!chain) {
        chain = {
          openTs: step.ts,
          cum: step.usd,
          known: step.usd,
          lastNotifyTs: step.ts,
          adds: 0,
          dueTs: null,
        };
        notices.push({ key, kind: "open", ts: step.ts, usd: step.usd });
        continue;
      }
      chain.cum += step.usd;
      if (chain.dueTs != null) {
        // 刚好这一秒到点：先吃进这一步，再补发。
        if (chain.dueTs <= step.ts) fire(chain, step.ts);
        continue;
      }
      if (!shouldNotifyAdd(chain.known, chain.cum, rules.tiersUsd)) continue;
      if (
        chain.adds === 0 ||
        step.ts - chain.lastNotifyTs >= rules.followMinGapSec
      ) {
        fire(chain, step.ts);
      } else {
        chain.dueTs = Math.min(
          chain.lastNotifyTs + rules.followMinGapSec,
          step.closeAt,
        );
      }
    }
    if (chain) {
      if (chain.dueTs != null && chain.dueTs < chain.openTs + trackSec) {
        fire(chain, chain.dueTs);
      }
      coveredUsd += chain.known;
    }
  }
  notices.sort((a, b) => a.ts - b.ts);
  return { notices, coveredUsd };
}

/** 合单规则的读数：首条和「加码」各几条，通知覆盖率。 */
export function replayOrderRules(
  sessions: readonly Session<ReplayFill>[],
  totalUsd: number,
  rules: ChainRules,
): OrderRulesReading {
  const { notices, coveredUsd } = replayNotices(sessions, rules);
  let opens = 0;
  for (const n of notices) if (n.kind === "open") opens++;
  return {
    opens,
    adds: notices.length - opens,
    coveredUsd,
    coverage: ratio(coveredUsd, totalUsd),
  };
}

export type Verdict = boolean | null | "pending";

/**
 * 命中率读数：verdict 是 true/false 的进分母，null 是平局，"pending" 是还在等。区间按市场数
 * 算（clusteredInterval）。可跟性报告（./followReport.ts）也用它。
 */
export function tallyHitRate(
  items: Iterable<{ verdict: Verdict; conditionId: string }>,
): HitRateReading {
  let n = 0;
  let hits = 0;
  let pushes = 0;
  let pending = 0;
  const markets = new Set<string>();
  for (const it of items) {
    if (it.verdict === "pending") pending++;
    else if (it.verdict == null) pushes++;
    else {
      n++;
      if (it.verdict) hits++;
      markets.add(it.conditionId.toLowerCase());
    }
  }
  const band = n > 0 ? clusteredInterval(hits, n, markets.size) : null;
  return {
    n,
    hits,
    rate: ratio(hits, n),
    lo: band?.lo ?? null,
    hi: band?.hi ?? null,
    markets: markets.size,
    pushes,
    pending,
  };
}

/** 逐笔口径：每一行算一个样本，输赢取回填好的结果。 */
export function perFillHitRate(fills: readonly ReplayFill[]): HitRateReading {
  return tallyHitRate(
    fills.map((f) => ({
      conditionId: f.conditionId,
      verdict: f.resolved ? f.won : "pending",
    })),
  );
}

/**
 * 合单口径：每张合单算一个样本，按这张的成交均价和结算价判输赢（同一个代币，结算价对
 * 每一笔都一样）。哪一笔都还没结算的算「还在等」。
 */
export function perOrderHitRate(
  sessions: readonly Session<ReplayFill>[],
): HitRateReading {
  return tallyHitRate(
    sessions.map((s) => {
      const first = s.fills[0];
      const settled = s.fills.find(
        (f) => f.resolved && f.resolutionPrice != null,
      );
      if (!settled || settled.resolutionPrice == null) {
        return { conditionId: first.conditionId, verdict: "pending" as const };
      }
      let usd = 0;
      let size = 0;
      for (const f of s.fills) {
        usd += f.usd;
        size += f.size;
      }
      const avg = size > 0 ? usd / size : first.price;
      return {
        conditionId: first.conditionId,
        verdict: settleWon(first.side, avg, settled.resolutionPrice),
      };
    }),
  );
}

function bucketize(
  bounds: readonly (readonly [number, number | null])[],
  items: Iterable<{ value: number; usd: number }>,
): CountBucket[] {
  const out = bounds.map(([lo, hi]) => ({ lo, hi, orders: 0, usd: 0 }));
  for (const it of items) {
    const b = out.find(
      (x) => it.value >= x.lo && (x.hi == null || it.value <= x.hi),
    );
    if (!b) continue;
    b.orders++;
    b.usd += it.usd;
  }
  return out;
}

const sessionUsd = (s: Session<ReplayFill>) =>
  s.fills.reduce((sum, f) => sum + f.usd, 0);

/** 一档间隔的全部读数。 */
export function replayGap(
  fills: readonly ReplayFill[],
  gapSec: number,
  rules: ReplayRules = DEFAULT_REPLAY_RULES,
): GapReading {
  const sessions = sessionize(fills, { gapSec, maxSpanSec: rules.maxSpanSec });
  const totalUsd = fills.reduce((sum, f) => sum + f.usd, 0);
  let multiOrders = 0;
  let multiFills = 0;
  let multiUsd = 0;
  const multi: { value: number; usd: number }[] = [];
  for (const s of sessions) {
    if (s.fills.length < 2) continue;
    const usd = sessionUsd(s);
    multiOrders++;
    multiFills += s.fills.length;
    multiUsd += usd;
    multi.push({ value: s.lastTs - s.firstTs, usd });
  }
  return {
    gapSec,
    orders: sessions.length,
    multiOrders,
    multiFills,
    multiUsd,
    fillCounts: bucketize(
      FILL_COUNT_BUCKETS,
      sessions.map((s) => ({ value: s.fills.length, usd: sessionUsd(s) })),
    ),
    durations: bucketize(DURATION_BUCKETS, multi),
    orderRules: replayOrderRules(sessions, totalUsd, { ...rules, gapSec }),
    perOrder: perOrderHitRate(sessions),
  };
}

/** 回放的全部读数：现有规则和逐笔口径与间隔无关，各算一次；其余按间隔各算一遍。 */
export function replayLedger(
  fills: readonly ReplayFill[],
  rules: ReplayRules = DEFAULT_REPLAY_RULES,
): ReplayReadings {
  return {
    legacy: replayLegacy(fills, rules.cooldownSec),
    perFill: perFillHitRate(fills),
    gaps: rules.gapsSec.map((g) => replayGap(fills, g, rules)),
  };
}

/** 卡片底部的口径说明，事先定好，不按结果改。 */
export function replayDeclarations(rules: ReplayRules): string[] {
  const gaps = rules.gapsSec.join("、");
  return [
    `只读 alerts 里近 ${REPLAY_WINDOW_DAYS} 天的大额行（大额和聪明钱两类），不调上游，不写任何表。每一行是一笔过了门槛、符合提醒条件的成交。`,
    "账本里只有过门槛的成交，没过门槛的小单不在里面，所以这里的合单偏少、偏短，合计也偏低。完整的画面看成交间隔的七天实测。",
    `合单：同一钱包、同一结果代币、同一方向的成交，相邻两笔相差不超过间隔、离首笔不超过 ${rules.maxSpanSec} 秒，就算同一张；同一秒的成交一定在同一张里。间隔取 ${gaps} 秒四档。`,
    `现有规则：同一钱包同一市场，前 ${rules.cooldownSec / 60} 分钟内账本里已有行的只入库，不推送；其余每一笔各推一条，只写自己这一笔的金额。这是逐笔推送原来的写法：12 月 3 日加上的同轮合计和冷却期内的「加码」不算在里面，所以这一行是下限，线上现在的推送写出的金额不会比它少。`,
    `合单规则：同一钱包、代币、方向的第一张合单发首条，写当时同一秒的合计；之后 ${rules.trackHours} 小时内这个键的成交都挂在这条链上，累计满足「加码」条件时再通知一次。第一次「加码」立刻发，之后两次至少隔 ${rules.followMinGapSec} 秒；被压住的那次在到点或所在合单收单（静默超过间隔再等 ${rules.closeGraceSec} 秒）时补发，金额取当时的累计。卖出按自己的键另起一条链，撤退、清仓、反手的判定不在回放里。`,
    "通知覆盖率：通知里写出的金额占账本金额的比例。现有规则是推送过的那些成交的金额；合单规则是每条链最后一次通知写到的累计。",
    `命中率：逐笔口径每一行算一个样本，用回填好的结算结果；合单口径每张合单算一个样本，按这张的成交均价和结算价判输赢。结算价在 50¢ 附近，或者等于入场价（不是 0 或 1 的结算，差不到半美分也算）的算平局，不进分母；还没结算或结果还没回填的不算。区间是按市场数算的 95% 区间，分出输赢的样本不到 ${rules.minHitSample} 个时不给命中率。`,
    "这些读数只是校准合单规则用的，不进推送，不改任何已发布的数字。",
  ];
}

export function buildOrderReplayReport(input: {
  fills: readonly ReplayFill[];
  skipped: number;
  nowSec: number;
  elapsedMs?: number | null;
  rules?: ReplayRules;
}): OrderReplayReport {
  const rules = input.rules ?? DEFAULT_REPLAY_RULES;
  const { fills } = input;
  let usd = 0;
  let firstTs: number | null = null;
  let lastTs: number | null = null;
  const wallets = new Set<string>();
  const markets = new Set<string>();
  for (const f of fills) {
    usd += f.usd;
    wallets.add(f.wallet.toLowerCase());
    markets.add(f.conditionId.toLowerCase());
    if (firstTs == null || f.ts < firstTs) firstTs = f.ts;
    if (lastTs == null || f.ts > lastTs) lastTs = f.ts;
  }
  return {
    nowSec: input.nowSec,
    window: {
      fromSec: input.nowSec - REPLAY_WINDOW_DAYS * 86_400,
      toSec: input.nowSec,
      days: REPLAY_WINDOW_DAYS,
    },
    ledger: {
      fills: fills.length,
      skipped: input.skipped,
      usd,
      wallets: wallets.size,
      markets: markets.size,
      firstTs,
      lastTs,
    },
    ...replayLedger(fills, rules),
    rules,
    elapsedMs: input.elapsedMs ?? null,
    declarations: replayDeclarations(rules),
  };
}

interface LedgerRow {
  j: string | null;
  created_at: number;
  resolved: number | null;
  resolution_price: number | null;
  won: number | null;
}

const isNum = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v);

/**
 * 读账本的查询，参数是窗口的起止（unix 秒）。json_valid 挡住坏行（json_extract 遇到坏 JSON
 * 会让整条查询报错）；一次 json_extract 取齐要用的字段，每行只解析一次载荷。
 *
 * 类型条件写成 `+a.type`，查询才走 idx_alerts_created_at，只碰窗口里的行。写成 a.type 时，
 * 没有统计信息的查询规划会挑 (type, dedup_key) 那个索引，把全部历史的大额行扫一遍再按时间
 * 筛；账本只增不删，历史越长越慢。
 */
export const REPLAY_LEDGER_SQL = `SELECT CASE WHEN json_valid(a.payload)
                   THEN json_extract(a.payload, '$.proxyWallet', '$.asset',
                                     '$.conditionId', '$.side', '$.size',
                                     '$.price', '$.timestamp')
              END AS j,
              a.created_at, o.resolved, o.resolution_price, o.won
         FROM alerts a
         LEFT JOIN alert_outcomes o ON o.alert_id = a.id
        WHERE a.created_at >= ? AND a.created_at <= ?
          AND +a.type IN ('large', 'smart')`;

/** 读近 30 天的大额行，连同结算结果。缺字段的行计入 skipped。 */
export function readReplayLedger(
  db: DB,
  nowSec: number,
): { fills: ReplayFill[]; skipped: number } {
  const rows = db
    .prepare(REPLAY_LEDGER_SQL)
    .all(nowSec - REPLAY_WINDOW_DAYS * 86_400, nowSec) as LedgerRow[];
  const fills: ReplayFill[] = [];
  let skipped = 0;
  for (const r of rows) {
    let v: unknown[] | null = null;
    try {
      v = r.j == null ? null : (JSON.parse(r.j) as unknown[]);
    } catch {
      v = null;
    }
    if (!Array.isArray(v)) {
      skipped++;
      continue;
    }
    const [wallet, asset, conditionId, side, size, price, ts] = v;
    if (
      typeof wallet !== "string" ||
      typeof asset !== "string" ||
      typeof conditionId !== "string" ||
      (side !== "BUY" && side !== "SELL") ||
      !isNum(size) ||
      !isNum(price) ||
      size <= 0 ||
      price <= 0
    ) {
      skipped++;
      continue;
    }
    const resolved = r.resolved === 1;
    fills.push({
      wallet,
      asset,
      conditionId,
      side,
      // 成交告警的 created_at 就是成交时间；载荷里的 timestamp 优先。
      ts: isNum(ts) ? ts : r.created_at,
      size,
      price,
      usd: size * price,
      resolved,
      resolutionPrice:
        resolved && isNum(r.resolution_price) ? r.resolution_price : null,
      won: resolved && r.won != null ? r.won === 1 : null,
    });
  }
  return { fills, skipped };
}

/** 管理接口用：读账本、回放、量用时。 */
export function loadOrderReplayReport(
  db: DB,
  nowSec: number,
): OrderReplayReport {
  const t0 = performance.now();
  const { fills, skipped } = readReplayLedger(db, nowSec);
  const report = buildOrderReplayReport({ fills, skipped, nowSec });
  report.elapsedMs = Math.round(performance.now() - t0);
  return report;
}
