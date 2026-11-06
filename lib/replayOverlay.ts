import type { DB } from "./db";
import { DEFAULT_DISAGREEMENT } from "./disagreement";
import { OI_KEEP_DAYS } from "./oiSnapshot";
import { DAILY_KEEP_DAYS, DAILY_MIN_WALLETS } from "./smartPositions";

// 市场卡复盘叠层(第二轮 U10,2026-11-06)。**零上游、只展示**:复盘图(市场卡 01 段)
// 下面叠三条窄带,和价格曲线共用一条时间轴,各有各的纵轴(不画双纵轴):
//   - 分歧轨迹:market_tilt_history(留 7 天)。跟单循环每 5 分钟给「两边都有聪明钱
//     净买 ≥ $5k」的分歧市场记一行:领先的那边、它按质量加权的占比、少数边的净买。
//     这里折成「聪明钱押在曲线那一边的占比」,0.5 = 两边一样多;不在分歧里的时段
//     没有行,线就断开。
//   - 聪明钱持仓:smart_positions_daily(按天存档,留 180 天)。每天最后一张持仓快照里
//     ≥ 2 个池内钱包持有的那一边,市值、成本、钱包数;今天那行随每张快照更新。
//   - 未平仓量:market_oi(每天 UTC 0 点后读一次,留 35 天)。
// 三张表都是引擎自己攒的,市场卡打开复盘时顺手读,不多打一次上游。不进告警、信号和
// 战绩。
//
// 每条带都多带一个窗口开始前的读数(持仓、未平仓量是阶梯线,要从左边界画起);
// 分歧轨迹往前多读一个断线间隔,线能从框外接进来。

export const OVERLAY_RULES = {
  /**
   * 分歧快照的节拍是 5 分钟(共识循环);相邻两行隔得比这久就断开 —— 中间至少漏了
   * 两轮,不是同一段分歧。
   */
  tiltGapSec: 15 * 60,
  /**
   * 每一行看的是往前 6 小时、单笔 ≥ $2k 的成交(共识循环那一窗,worker/embeddedEngine
   * CONSENSUS_WINDOW_SEC / CONSENSUS_FLOOR_USD)。
   */
  tiltWindowSec: 6 * 3600,
  tiltTradeFloorUsd: 2000,
  /** 进分歧的门槛:两边各自的聪明钱净买(lib/disagreement DEFAULT_DISAGREEMENT)。 */
  tiltMinPerSideUsd: DEFAULT_DISAGREEMENT.minPerSideUsd,
  /** market_tilt_history 的保留期(lib/follow.ts TILT_HISTORY_RETENTION_SEC)。 */
  tiltKeepDays: 7,
  /** 按天存档只存 ≥ 这么多个池内钱包的一边。 */
  holdingsMinWallets: DAILY_MIN_WALLETS,
  /** 按天存档的保留期。 */
  holdingsKeepDays: DAILY_KEEP_DAYS,
  /** market_oi 的保留期。 */
  oiKeepDays: OI_KEEP_DAYS,
} as const;

export interface TiltPoint {
  ts: number;
  /** 聪明钱(按质量加权的净买)押在曲线那一边(outcomeIndex 0)的占比,0–1。 */
  share: number;
  /** 领先的那一边(结果名)。 */
  lead: string;
  /** 少数边的净买入(美元)。 */
  minorNetUsd: number;
}

export interface HoldingSide {
  valueUsd: number;
  costUsd: number;
  wallets: number;
}

export interface HoldingPoint {
  /** 那天最后一张快照的时刻(今天 = 最新一张)。 */
  ts: number;
  /** UTC 日。 */
  day: string;
  /** 曲线那一边(outcomeIndex 0);那天不到 2 个池内钱包 = null。 */
  curve: HoldingSide | null;
  /** 另一边(outcomeIndex 1)。 */
  other: HoldingSide | null;
}

export interface OiPoint {
  /** 实际读数时刻。 */
  ts: number;
  day: string;
  valueUsd: number;
}

export interface ReplayOverlay {
  rules: typeof OVERLAY_RULES;
  /** 曲线那一边(outcomeIndex 0)和另一边的结果名;不知道为 null。 */
  curveOutcome: string | null;
  otherOutcome: string | null;
  /**
   * 分歧轨迹(旧的在前)。非二元市场、或曲线那一边的结果名不知道时为空,
   * tiltUnsupported 说明为什么。
   */
  tilt: TiltPoint[];
  tiltUnsupported: "non_binary" | "no_outcome" | null;
  /** 结果名对不上曲线那一边、跳过的分歧快照条数。 */
  tiltSkipped: number;
  holdings: HoldingPoint[];
  oi: OiPoint[];
  /** 负风险盘:未平仓量跟着价格动(lib/oiSnapshot 的说明);null = 不知道。 */
  oiNegRisk: boolean | null;
}

const norm = (s: string): string => s.trim().toLowerCase();

/**
 * 一行分歧快照 → 曲线那一边的占比。tilt_pct 是领先那边的占比(0.5–1);二元市场里
 * 少数边就是另一边,占比 1 − tilt。两边的名字都对不上曲线那一边 = null。
 */
export function tiltShare(
  row: { lead: string; minor: string; tiltPct: number },
  curveOutcome: string,
): number | null {
  if (!(row.tiltPct >= 0 && row.tiltPct <= 1)) return null;
  const c = norm(curveOutcome);
  if (c === "") return null;
  if (norm(row.lead) === c) return row.tiltPct;
  if (norm(row.minor) === c) return 1 - row.tiltPct;
  return null;
}

/** 秒 → UTC 日(YYYY-MM-DD)。 */
export const utcDayOf = (ts: number): string =>
  new Date(ts * 1000).toISOString().slice(0, 10);

/**
 * 按时刻排好的阶梯点 → 窗口里的点,外加窗口开始前最近的一个(阶梯线从左边界画起)。
 */
export function withLeadIn<T extends { ts: number }>(
  points: T[],
  startTs: number,
  endTs: number,
): T[] {
  const before = points.filter((p) => p.ts < startTs);
  const inside = points.filter((p) => p.ts >= startTs && p.ts <= endTs);
  return before.length > 0 ? [before[before.length - 1], ...inside] : inside;
}

/** 复盘窗口 [startTs, endTs] 的三条叠层。只读本地表。 */
export function loadReplayOverlay(
  db: DB,
  conditionId: string,
  opts: {
    startTs: number;
    endTs: number;
    /** 曲线画的那一边(outcomeIndex 0)的结果名。 */
    curveOutcome: string | null;
    /** 另一边(outcomeIndex 1)的结果名。 */
    otherOutcome?: string | null;
    binary: boolean;
  },
): ReplayOverlay {
  const cid = conditionId.toLowerCase();
  const R = OVERLAY_RULES;
  const { startTs, endTs } = opts;

  // ---- 分歧轨迹
  let tilt: TiltPoint[] = [];
  let tiltSkipped = 0;
  const tiltUnsupported = !opts.binary
    ? "non_binary"
    : opts.curveOutcome == null || opts.curveOutcome.trim() === ""
      ? "no_outcome"
      : null;
  if (tiltUnsupported == null && opts.curveOutcome != null) {
    const rows = db
      .prepare(
        `SELECT ts, lead_outcome AS lead, minor_outcome AS minor,
                minor_net_usd AS minorNetUsd, tilt_pct AS tiltPct
         FROM market_tilt_history
         WHERE condition_id IN (?, ?) AND ts >= ? AND ts <= ?
         ORDER BY ts`,
      )
      // 这张表照成交里的原样存(实际都是小写),两种写法都查一下。
      .all(conditionId, cid, startTs - R.tiltGapSec, endTs) as {
      ts: number;
      lead: string | null;
      minor: string | null;
      minorNetUsd: number | null;
      tiltPct: number | null;
    }[];
    for (const r of rows) {
      // 四个字段都在才可信(lib/follow.ts readMarketTiltSnapshots 同一条纪律)。
      if (
        r.lead == null ||
        r.minor == null ||
        r.minorNetUsd == null ||
        r.tiltPct == null
      ) {
        tiltSkipped++;
        continue;
      }
      const share = tiltShare(
        { lead: r.lead, minor: r.minor, tiltPct: r.tiltPct },
        opts.curveOutcome,
      );
      if (share == null) {
        tiltSkipped++;
        continue;
      }
      tilt.push({
        ts: r.ts,
        share,
        lead: r.lead,
        minorNetUsd: r.minorNetUsd,
      });
    }
  }
  if (tiltUnsupported != null) tilt = [];

  // ---- 聪明钱持仓(按天存档)。往前多读一天,拿窗口开始前的那一张。
  const hRows = db
    .prepare(
      `SELECT day, outcome_index AS idx, wallets, value_usd AS valueUsd,
              cost_usd AS costUsd, snapshot_ts AS ts
       FROM smart_positions_daily
       WHERE condition_id = ? AND day >= ? AND day <= ?
       ORDER BY day, outcome_index`,
    )
    .all(cid, utcDayOf(startTs - 86_400), utcDayOf(endTs)) as {
    day: string;
    idx: number;
    wallets: number;
    valueUsd: number;
    costUsd: number;
    ts: number;
  }[];
  const byDay = new Map<string, HoldingPoint>();
  for (const r of hRows) {
    if (r.idx !== 0 && r.idx !== 1) continue;
    const p = byDay.get(r.day) ?? {
      ts: r.ts,
      day: r.day,
      curve: null,
      other: null,
    };
    p.ts = Math.max(p.ts, r.ts);
    const side: HoldingSide = {
      valueUsd: r.valueUsd,
      costUsd: r.costUsd,
      wallets: r.wallets,
    };
    if (r.idx === 0) p.curve = side;
    else p.other = side;
    byDay.set(r.day, p);
  }
  const holdings = withLeadIn(
    [...byDay.values()].sort((a, b) => a.ts - b.ts),
    startTs,
    endTs,
  );

  // ---- 未平仓量。往前多读两天:读数在 UTC 0 点后,窗口开始那天的可能还没读。
  const oRows = db
    .prepare(
      `SELECT snap_day AS day, value AS valueUsd, read_at AS ts, neg_risk AS nr
       FROM market_oi
       WHERE condition_id = ? AND read_at >= ? AND read_at <= ?
       ORDER BY read_at`,
    )
    .all(cid, startTs - 2 * 86_400, endTs) as {
    day: string;
    valueUsd: number;
    ts: number;
    nr: number | null;
  }[];
  const oi = withLeadIn(
    oRows
      .filter((r) => Number.isFinite(r.valueUsd) && r.valueUsd >= 0)
      .map((r) => ({ ts: r.ts, day: r.day, valueUsd: r.valueUsd })),
    startTs,
    endTs,
  );
  const nr = [...oRows].reverse().find((r) => r.nr != null)?.nr ?? null;

  return {
    rules: OVERLAY_RULES,
    curveOutcome: opts.curveOutcome,
    otherOutcome: opts.otherOutcome ?? null,
    tilt,
    tiltUnsupported,
    tiltSkipped,
    holdings,
    oi,
    oiNegRisk: nr == null ? null : nr === 1,
  };
}
