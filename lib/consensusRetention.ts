import type { ConsensusGroup, ConsensusWallet } from "./consensus";
import type { DB } from "./db";
import { WALLET_FLOOR_USD } from "./holdingsRules";
import {
  LAG_SLACK_SEC,
  loadWalletStates,
  type WalletState,
} from "./positionMoves";
import { ROW_MAX_AGE_SEC, STALE_AFTER_SEC } from "./smartPositions";

// 共识留存(2026-11-04)。共识页的每一组,是窗口里各自净买了同一边的几个池内钱包;
// 这里拿每小时的持仓快照(lib/smartPositions.ts)看它们现在还拿着几个。成交流里
// 看不到的离场 —— 低于取数门槛的小额卖出、合并赎回、转走 —— 快照里看得到。
//
// **只是展示**:不进告警、信号和战绩,也不改共识怎么判。
//
// 每个钱包读成四种之一:
//   - holds 还拿着:快照里这一边还有 ≥ WALLET_FLOOR_USD(成本和现值取大的,与持仓榜
//     算人头同一条线);
//   - gone 走了:买入之后整本读到的那份快照里,这一边没有了,或者剩不到
//     WALLET_FLOOR_USD;
//   - pending 还没拍到:它这次买入(净买过线的那一刻)晚于它最近一次快照,或者早
//     不到 LAG_SLACK_SEC(上游入库有延迟,那份快照可能还没有这笔);
//   - unknown 读不到:快照里没有这个钱包、它的那份快照已经是 ROW_MAX_AGE_SEC 以前
//     的(这几轮都没取到)、最近一轮读回来是空的还在等确认,或者仓位多到一页装不下、
//     这一边不在取到的那一页里。
// 「还拿着 x / y」只数 holds 和 gone;另外两种单独列数,不当成走了。
//
// 新旧按现在算,不按最新快照算:用上的每一份都在 ROW_MAX_AGE_SEC 以内,通常是最近
// 一轮(晚不到一小时)。持仓榜按最新快照往前算,这里更严,因为这一列说的是「现在」。
//
// 整张快照停了超过 STALE_AFTER_SEC(与持仓榜标琥珀同一条线)、还没有快照,或者这一
// 组不是 0/1 两边的结果,这一组不判,给 null。市场结算了也不判(结算后的仓在等
// 赎回,快照不收,看起来会像走了),这一条由调用方按市场状态判断。

export type RetentionState = "holds" | "gone" | "pending" | "unknown";

/** unknown 的原因。 */
export type UnknownReason = "absent" | "stale" | "held" | "partial";

export interface RetentionWallet {
  wallet: string;
  state: RetentionState;
  /** state 为 unknown 时为什么读不到;其余为 null。 */
  reason: UnknownReason | null;
  /** 快照里这一边的仓(成本和现值取大的);null = 快照里没有这一边,或者没用快照。 */
  stakeUsd: number | null;
  /** 用的是这个钱包哪一刻的快照;null = 没有它的快照。 */
  at: number | null;
}

export interface ConsensusRetention {
  holds: number;
  gone: number;
  pending: number;
  unknown: number;
  /** 最新一张持仓快照的时刻。 */
  snapshotAt: number;
  /** 每个成员一行,顺序同 group.wallets(按净买降序)。 */
  wallets: RetentionWallet[];
}

/** 判留存只用到一组共识的这几样:市场、哪一边、每个成员和它净买过线的时刻。 */
export type RetentionGroup = Pick<
  ConsensusGroup,
  "conditionId" | "outcomeIndex"
> & {
  wallets: Pick<ConsensusWallet, "wallet" | "qualifiedTs">[];
};

/** 判留存要用的那份快照:每个钱包的读取状态,和查某一边仓位的办法。 */
export interface RetentionSnapshot {
  /** 最新一张快照的时刻(smart_positions_wallets 的最大 fetched_at);null = 还没有。 */
  headAt: number | null;
  states: Map<string, WalletState>;
  /** 这个钱包在这个市场这一边的仓(成本和现值取大的);undefined = 快照里没有。 */
  stakeOf: (
    wallet: string,
    conditionId: string,
    outcomeIndex: number,
  ) => number | undefined;
}

/** 纯函数:一个成员钱包的读法。enteredAt = 它这次净买过线的时刻(qualifiedTs)。 */
export function judgeMember(
  snap: RetentionSnapshot,
  nowSec: number,
  wallet: string,
  conditionId: string,
  outcomeIndex: number,
  enteredAt: number,
): RetentionWallet {
  const unknown = (reason: UnknownReason, at: number | null) => ({
    wallet,
    state: "unknown" as const,
    reason,
    stakeUsd: null,
    at,
  });
  const st = snap.states.get(wallet);
  if (!st) return unknown("absent", null);
  if (nowSec - st.fetchedAt > ROW_MAX_AGE_SEC) {
    return unknown("stale", st.fetchedAt);
  }
  if (st.heldAt != null) return unknown("held", st.fetchedAt);
  if (st.fetchedAt < enteredAt + LAG_SLACK_SEC) {
    return {
      wallet,
      state: "pending",
      reason: null,
      stakeUsd: null,
      at: st.fetchedAt,
    };
  }
  const stake = snap.stakeOf(wallet, conditionId, outcomeIndex);
  if (stake === undefined) {
    return st.complete
      ? {
          wallet,
          state: "gone",
          reason: null,
          stakeUsd: null,
          at: st.fetchedAt,
        }
      : unknown("partial", st.fetchedAt);
  }
  return {
    wallet,
    state: stake >= WALLET_FLOOR_USD ? "holds" : "gone",
    reason: null,
    stakeUsd: stake,
    at: st.fetchedAt,
  };
}

/** 纯函数:一组共识的留存;不判的给 null(见文件头)。 */
export function groupRetention(
  group: RetentionGroup,
  snap: RetentionSnapshot,
  nowSec: number,
): ConsensusRetention | null {
  const headAt = snap.headAt;
  if (headAt == null || nowSec - headAt > STALE_AFTER_SEC) return null;
  if (group.outcomeIndex !== 0 && group.outcomeIndex !== 1) return null;
  const cid = group.conditionId.toLowerCase();
  const wallets = group.wallets.map((w) =>
    judgeMember(
      snap,
      nowSec,
      w.wallet.toLowerCase(),
      cid,
      group.outcomeIndex,
      w.qualifiedTs,
    ),
  );
  const count = (s: RetentionState) =>
    wallets.filter((w) => w.state === s).length;
  return {
    holds: count("holds"),
    gone: count("gone"),
    pending: count("pending"),
    unknown: count("unknown"),
    snapshotAt: headAt,
    wallets,
  };
}

/** 从库里读那份快照。仓位按主键逐个查(成员钱包 × 市场,几百次以内)。 */
export function loadRetentionSnapshot(db: DB): RetentionSnapshot {
  const head = db
    .prepare("SELECT MAX(fetched_at) AS ts FROM smart_positions_wallets")
    .get() as { ts: number | null };
  const one = db.prepare(
    `SELECT cost_usd, value_usd FROM smart_positions
     WHERE wallet = ? AND condition_id = ? AND outcome_index = ?`,
  );
  return {
    headAt: head.ts,
    states: loadWalletStates(db),
    stakeOf: (wallet, conditionId, outcomeIndex) => {
      const r = one.get(wallet, conditionId, outcomeIndex) as
        | { cost_usd: number; value_usd: number }
        | undefined;
      return r ? Math.max(r.cost_usd, r.value_usd) : undefined;
    },
  };
}

/** 每组的留存,顺序同 groups。 */
export function loadConsensusRetention(
  db: DB,
  groups: RetentionGroup[],
  nowSec: number,
): (ConsensusRetention | null)[] {
  if (groups.length === 0) return [];
  const snap = loadRetentionSnapshot(db);
  return groups.map((g) => groupRetention(g, snap, nowSec));
}
