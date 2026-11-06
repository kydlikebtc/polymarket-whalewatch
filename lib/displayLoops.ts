import { readComboRun, STALE_AFTER_SEC as COMBO_STALE_SEC } from "./comboFills";
import type { DB } from "./db";
import { getEngineStart } from "./heartbeat";
import {
  readSettlementRun,
  SETTLE_STALE_AFTER_SEC,
} from "./holdingsSettlement";
import { nextSnapshotDueBy, readOiRun, utcDay } from "./oiSnapshot";
import {
  readLastRun,
  STALE_AFTER_SEC as HOLDINGS_STALE_SEC,
} from "./smartPositions";

// 展示型循环的运行状态(第二轮 U11,2026-11-04)。
//
// 持仓快照、组合单、未平仓量、重仓市场结算进度四条循环**刻意不打心跳**
// (worker/embeddedEngine.ts 各自写了理由):它们只喂展示页,进 lib/health 的阈值表,
// 一停 /api/health 就 503,对外投递跟着冻结。代价是它们停了,/status 上看不到。这里把它们单列一块,**不进**
// /api/health、不改页头的整体状态 —— 读的是各自存在 config 里的上一轮,外加各页面
// 自己的数据时刻。
//
// 过期线一律用页面自己标「数据旧了」的那一条,不另立口径:
//   - 持仓快照:最新一张快照比 3 小时还旧(/holdings);
//   - 组合单:最近一次读到成交流比 15 分钟还旧(/combos);
//   - 未平仓量:过了下一天 UTC 4 点还没有那天的快照(/pulse 第 06 页);
//   - 重仓市场结算进度:最近一轮成功的查询比 30 分钟还旧(/holdings 上的结算标记)。
// 还没有过一次成功的(新库、或一直失败):从引擎这次启动算起,过了同样的宽限才判过期,
// 与心跳表「从未启动」同一条规矩;引擎从没在这个库上跑过,就判不了。
//
// 持仓信号验证、结算口径核对、markout 价格源核对、存储台账四条循环也不打心跳,但它们的
// 报告只在 /manage(要令牌),运行状态也已经在各自那张卡上(分别超过 3 小时、30 分钟、
// 30 分钟、36 小时没跑标琥珀)—— 公开状态页不放运营内部的事,所以不在这里。
//
// 全是本地点查,零上游。上一轮里给运维看的原始报错不出(与 /api/holdings、
// /api/combos 不出 firstError / error 同一条线)。

export const DISPLAY_LOOPS = [
  "smart_positions",
  "combos",
  "oi_snapshot",
  "settlement_watch",
] as const;
export type DisplayLoop = (typeof DISPLAY_LOOPS)[number];

/** 上一轮做了什么。total / failed 的单位见 unit。 */
export interface DisplayLoopRun {
  startedAt: number;
  finishedAt: number;
  /**
   * wallets:持仓快照要拍的钱包(池子去掉做市);lookups:组合单这一轮查腿和刷新的
   * 次数;markets:未平仓量这一天要读的市场,或结算进度这一轮查的市场。
   */
  unit: "wallets" | "lookups" | "markets";
  total: number;
  failed: number;
  /**
   * 整轮没成:持仓一个钱包都没取到;组合单成交流没读到(这一轮没收新的);未平仓量
   * 这一天一个市场都还没存下;结算进度这一轮查的市场一个都没查到。
   */
  wholeFailed: boolean;
}

export interface DisplayLoopStatus {
  loop: DisplayLoop;
  /**
   * 页面上的数据最近一次更新成功的时刻:持仓是最新一张快照,组合单是最近一次读到
   * 成交流,未平仓量是最新那天快照的读数时刻,结算进度是最近一轮成功的查询。null =
   * 还没有过。
   */
  lastOkAt: number | null;
  /** nowSec − lastOkAt;lastOkAt 为 null 时 null。 */
  ageSec: number | null;
  /** 还不算过期的最后一刻(见文件头);null = 判不了(引擎从没在这个库上跑过)。 */
  dueBy: number | null;
  stale: boolean;
  /** 这个库上还没有这条循环的任何记录(没跑完过一轮,也没有数据)。 */
  missing: boolean;
  run: DisplayLoopRun | null;
}

export interface DisplayLoopsReport {
  nowSec: number;
  /** 本次引擎进程的启动时刻;null = 引擎从没在这个库上跑过。 */
  engineStartedAt: number | null;
  loops: DisplayLoopStatus[];
  staleLoops: DisplayLoop[];
}

function judge(
  loop: DisplayLoop,
  nowSec: number,
  lastOkAt: number | null,
  dueBy: number | null,
  run: DisplayLoopRun | null,
): DisplayLoopStatus {
  return {
    loop,
    lastOkAt,
    ageSec: lastOkAt == null ? null : Math.max(0, nowSec - lastOkAt),
    dueBy,
    stale: dueBy != null && nowSec > dueBy,
    missing: lastOkAt == null && run == null,
    run,
  };
}

function smartPositions(
  db: DB,
  nowSec: number,
  startedAt: number | null,
): DisplayLoopStatus {
  const last = readLastRun(db);
  const head = db
    .prepare("SELECT MAX(fetched_at) AS ts FROM smart_positions")
    .get() as { ts: number | null };
  let lastOkAt = head.ts ?? null;
  // 池子是空的:没有钱包可拍,这一轮照样算成了(页面那边是「没有持仓」)。
  if (last != null && last.pool === 0) {
    lastOkAt = Math.max(lastOkAt ?? 0, last.finishedAt);
  }
  const dueBy =
    lastOkAt != null
      ? lastOkAt + HOLDINGS_STALE_SEC
      : startedAt != null
        ? startedAt + HOLDINGS_STALE_SEC
        : null;
  const run: DisplayLoopRun | null = last
    ? {
        startedAt: last.startedAt,
        finishedAt: last.finishedAt,
        unit: "wallets",
        total: last.pool,
        failed: last.failed,
        wholeFailed: last.pool > 0 && last.ok === 0,
      }
    : null;
  return judge("smart_positions", nowSec, lastOkAt, dueBy, run);
}

function combos(
  db: DB,
  nowSec: number,
  startedAt: number | null,
): DisplayLoopStatus {
  const last = readComboRun(db);
  const lastOkAt = last?.lastOkAt ?? null;
  const dueBy =
    lastOkAt != null
      ? lastOkAt + COMBO_STALE_SEC
      : startedAt != null
        ? startedAt + COMBO_STALE_SEC
        : null;
  const run: DisplayLoopRun | null = last
    ? {
        startedAt: last.startedAt,
        finishedAt: last.finishedAt,
        unit: "lookups",
        total: last.detailsOk + last.detailsFailed,
        failed: last.detailsFailed,
        wholeFailed: !last.ok,
      }
    : null;
  return judge("combos", nowSec, lastOkAt, dueBy, run);
}

function oiSnapshot(
  db: DB,
  nowSec: number,
  startedAt: number | null,
): DisplayLoopStatus {
  const last = readOiRun(db);
  const latest = db
    .prepare("SELECT MAX(snap_day) AS day FROM market_oi")
    .get() as { day: string | null };
  const lastOkAt =
    latest.day == null
      ? null
      : (
          db
            .prepare(
              "SELECT MAX(read_at) AS at FROM market_oi WHERE snap_day = ?",
            )
            .get(latest.day) as { at: number | null }
        ).at;
  // 一份都还没有:等到引擎启动那天的下一天 UTC 4 点 —— 这条循环一天只在 UTC 0–6 点
  // 之间开拍,启动得晚就要等明天。
  const dueBy =
    latest.day != null
      ? nextSnapshotDueBy(latest.day)
      : startedAt != null
        ? nextSnapshotDueBy(utcDay(startedAt))
        : null;
  const run: DisplayLoopRun | null = last
    ? {
        startedAt: last.startedAt,
        finishedAt: last.finishedAt,
        unit: "markets",
        total: last.markets,
        failed: last.failed,
        wholeFailed: last.markets > 0 && last.stored === 0,
      }
    : null;
  return judge("oi_snapshot", nowSec, lastOkAt, dueBy, run);
}

function settlementWatch(
  db: DB,
  nowSec: number,
  startedAt: number | null,
): DisplayLoopStatus {
  const last = readSettlementRun(db);
  const lastOkAt = last?.lastOkAt ?? null;
  const dueBy =
    lastOkAt != null
      ? lastOkAt + SETTLE_STALE_AFTER_SEC
      : startedAt != null
        ? startedAt + SETTLE_STALE_AFTER_SEC
        : null;
  const run: DisplayLoopRun | null = last
    ? {
        startedAt: last.startedAt,
        finishedAt: last.finishedAt,
        unit: "markets",
        total: last.checked,
        failed: last.failed,
        wholeFailed: last.checked > 0 && last.failed === last.checked,
      }
    : null;
  return judge("settlement_watch", nowSec, lastOkAt, dueBy, run);
}

export function readDisplayLoops(db: DB, nowSec: number): DisplayLoopsReport {
  const engineStartedAt = getEngineStart(db);
  const loops = [
    smartPositions(db, nowSec, engineStartedAt),
    combos(db, nowSec, engineStartedAt),
    oiSnapshot(db, nowSec, engineStartedAt),
    settlementWatch(db, nowSec, engineStartedAt),
  ];
  return {
    nowSec,
    engineStartedAt,
    loops,
    staleLoops: loops.filter((l) => l.stale).map((l) => l.loop),
  };
}
