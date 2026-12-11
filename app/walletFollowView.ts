import type {
  FollowLeg,
  FollowLegKey,
  FollowVerdict,
  WalletFollowCell,
} from "../lib/walletFollow";
import { pctChange } from "./format";

// 钱包「跟得上」评分(下一轮脑暴 W7)在页面上怎么写:/whales 的一列和钱包页的一块共用。读法在
// lib/walletFollow.ts。纯函数,好测。

type T = (zh: string, vars?: Record<string, string | number>) => string;

/** 结论的名字。 */
export function verdictLabel(v: FollowVerdict, t: T): string {
  switch (v) {
    case "followable":
      return t("跟得上");
    case "runsAway":
      return t("跟不上");
    case "unprofitable":
      return t("本身不赚");
    case "thin":
      return t("样本不够");
  }
}

/** 结论的一句话解释(悬停)。 */
export function verdictTip(v: FollowVerdict, t: T): string {
  switch (v) {
    case "followable":
      return t(
        "看到它的大额买入再跟进去，扣掉吃单手续费，平均每 1 美元还是赚的。",
      );
    case "runsAway":
      return t(
        "它自己按成交价是赚的，晚几分钟再跟、扣掉吃单手续费就不赚了：价格先跑了。",
      );
    case "unprofitable":
      return t("它自己按成交价买也不赚，跟不跟得上都没意义。");
    case "thin":
      return t("已结算的买入提醒不到 10 条、或者不到 5 个市场，不下结论。");
  }
}

/**
 * 结论的标签颜色:跟不上是琥珀(要留意的读数:价格先跑了),别的是普通标签;样本不够不画标签。
 * 回报的正负另外用红绿写在旁边。
 */
export function verdictTag(v: FollowVerdict): "default" | "warn" | null {
  if (v === "thin") return null;
  return v === "runsAway" ? "warn" : "default";
}

/** 结论按哪一档下的。 */
export function basisLabel(basis: "push" | "5m", t: T): string {
  return basis === "push" ? t("推送那一刻") : t("晚 5 分钟");
}

/** 一档的名字(钱包页的小表)。 */
export function legLabel(key: FollowLegKey, t: T): string {
  switch (key) {
    case "1m":
      return t("晚 1 分钟");
    case "5m":
      return t("晚 5 分钟");
    case "15m":
      return t("晚 15 分钟");
    case "push":
      return t("推送那一刻");
  }
}

export const LEG_ORDER: readonly FollowLegKey[] = ["1m", "5m", "15m", "push"];

/** 每 1 美元平均回报写成百分数(+12%、−3.4%);没有是「—」。 */
export const retText = (x: number | null | undefined): string => pctChange(x);

/** /whales 那一列的排序值:样本不够的不参与排序(排在最后),别的按扣费后的回报。 */
export function followSortValue(cell: WalletFollowCell | null): number | null {
  if (!cell || cell.verdict === "thin") return null;
  return cell.followRet;
}

/** /whales 那一列格子下面那一行:「晚 5 分钟 · 23 条 · 9 个市场」。 */
export function followSub(cell: WalletFollowCell, t: T): string {
  return t("{basis} · {n} 条 · {m} 个市场", {
    basis: basisLabel(cell.basis, t),
    n: cell.n,
    m: cell.markets,
  });
}

/** 钱包页小表一行要不要画:这一档一条都没有的不画(推送那一刻在合单推送打开之前一直是空的)。 */
export const legShown = (leg: FollowLeg | undefined): leg is FollowLeg =>
  leg != null && leg.n > 0;
