// 比分 × 大单（Y14 / T39）字典分片 —— 键=中文原文，值=英文译文。市场卡复盘区的「比分时间轴」。
export const DICT_SPORTS: Record<string, string> = {
  比分时间轴: "Score timeline",
  "比分写成主队-客队；大单 {n} 笔，比分变化后 {w} 秒内的 {k} 笔":
    "Scores read home-away; {n} big trades, {k} within {w} s after a score change",
  开始录: "recording starts",
  比赛结束: "final",
  "比分变化后 {s} 秒": "{s} s after score change",
  "只列最近 {n} 条": "Showing the latest {n}",
  "比分来自 Polymarket 的比分推送，官方说明仅供参考、可能延迟或有误，不能作为交易依据。":
    "Scores come from Polymarket's score feed, which Polymarket says is for information only, may be delayed or wrong, and should not be used to make trading decisions.",
  "「比分变化后」只按时间先后标，不说明下单的人提前知道，也不进任何信号。":
    "“After score change” marks timing only. It does not mean the trader knew in advance, and it feeds no signal.",
};
