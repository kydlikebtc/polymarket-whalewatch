import type { DB } from "./db";
import { MOVE_FLOOR_USD, MOVES_KEEP_DAYS } from "./holdingsRules";
import { queryMoves, type MoveSummary, type MoveView } from "./positionMoves";

// 钱包档案「持仓时间线」(第二轮 U8,2026-11-06)。池内钱包每小时拍一张持仓快照,和
// 它上一张比出的新开、加仓、减仓、清仓(lib/positionMoves.ts,smart_position_moves
// 留 MOVES_KEEP_DAYS 天、单笔 ≥ MOVE_FLOOR_USD 才记),按钱包读出来,新的在前。与
// /holdings「变动」页同一张表、同一套规矩(清仓在这个钱包下一次比过之前可能撤回)。
// **零上游**,只展示。

/** 最多列几笔(更早的去 /holdings「变动」页按地址搜)。 */
export const WALLET_TIMELINE_LIMIT = 60;

export interface WalletTimeline {
  /** 这个钱包最近一次取到的持仓快照时刻;null = 不在快照名单里(不在池里,或离开了)。 */
  snapshotAt: number | null;
  /** 最近那一次整本取到(上游没有下一页)。 */
  complete: boolean;
  /** 近 keepDays 天的变动笔数(moves 只给前 limit 笔)。 */
  total: number;
  summary: MoveSummary;
  moves: MoveView[];
  /** 全站最早一笔变动的快照时刻:早于它的没有记录。 */
  firstTs: number | null;
  rules: { keepDays: number; floorUsd: number; limit: number };
}

/**
 * 读库:一个钱包的持仓时间线。既不在快照名单里、近 keepDays 天也没有变动的钱包
 * (池外钱包)= null,档案上整块不出。
 */
export function loadWalletTimeline(
  db: DB,
  wallet: string,
  nowSec: number,
): WalletTimeline | null {
  const w = wallet.toLowerCase();
  const state = db
    .prepare(
      "SELECT fetched_at, complete FROM smart_positions_wallets WHERE wallet = ?",
    )
    .get(w) as { fetched_at: number; complete: number } | undefined;
  const found = queryMoves(db, {
    kind: "all",
    sinceSec: nowSec - MOVES_KEEP_DAYS * 86_400,
    minUsd: MOVE_FLOOR_USD,
    wallet: w,
    limit: WALLET_TIMELINE_LIMIT,
  });
  if (!state && found.total === 0) return null;
  return {
    snapshotAt: state?.fetched_at ?? null,
    complete: state?.complete === 1,
    total: found.total,
    summary: found.summary,
    moves: found.moves,
    firstTs: found.firstTs,
    rules: {
      keepDays: MOVES_KEEP_DAYS,
      floorUsd: MOVE_FLOOR_USD,
      limit: WALLET_TIMELINE_LIMIT,
    },
  };
}
