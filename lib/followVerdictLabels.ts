// 跟单结论（T9）的名字和原因文字。不带任何运行时依赖，客户端组件可以直接引。判定在 lib/followVerdict.ts。

export const VERDICTS = ["follow", "pricey", "avoid", "none"] as const;
export type Verdict = (typeof VERDICTS)[number];
export const VERDICT_LABEL: Record<Verdict, string> = {
  follow: "可跟",
  pricey: "贵了",
  avoid: "别追",
  none: "不评",
};

export type VerdictReason =
  | "no_book"
  | "no_thresholds"
  | "cohort_thin"
  | "chase_over_upper"
  | "ask_high"
  | "wallet_runs_away"
  | "wallet_unprofitable"
  | "risk_high"
  | "chase_over_lower"
  | "wallet_followable"
  | "cohort_positive"
  | "cohort_not_positive";

export const REASON_LABEL: Record<VerdictReason, string> = {
  no_book: "读不到盘口",
  no_thresholds: "追价门槛还没定",
  cohort_thin: "同类提醒样本不足",
  chase_over_upper: "追价超过上限",
  ask_high: "现价 ≥ 97¢",
  wallet_runs_away: "钱包跑得快",
  wallet_unprofitable: "钱包跟了不赚钱",
  risk_high: "结算风险高",
  chase_over_lower: "追价超过下限",
  wallet_followable: "钱包跟得上",
  cohort_positive: "同类提醒 5 分钟后跟仍为正",
  cohort_not_positive: "钱包样本不足，同类提醒跟了不为正",
};
