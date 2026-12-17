import type {
  BacktestTier,
  SettleRiskBacktest,
  SettleRiskRun,
  SettleRiskTier,
} from "../../lib/settleRisk";
import { agoText, utcStamp } from "./seriesView";

// 「结算风险分回看」卡（Y24，T12）的文字。纯函数，只引类型。

export const SETTLE_RISK_TIER_LABEL: Record<SettleRiskTier, string> = {
  high: "高",
  mid: "中",
  low: "低",
};

const pct = (v: number | null): string =>
  v == null ? "—" : `${(v * 100).toFixed(1)}%`;

/** 上一轮那一行:没跑过、跑过几个市场、读了几个退出深度、多久以前。 */
export function settleRiskRunLine(
  r: SettleRiskRun | null,
  nowSec: number,
  staleAfterSec: number,
): { text: string; stale: boolean } {
  if (r == null) {
    return {
      text: "还没跑过。引擎启动 11 分钟后跑第一轮，之后每 30 分钟一轮。",
      stale: false,
    };
  }
  const age = Math.max(0, nowSec - r.finishedAt);
  const stale = age > staleAfterSec;
  const exit =
    `退出深度这一轮读了 ${r.exitRead} 个市场` +
    (r.exitFailed > 0 ? `（${r.exitFailed} 个没读到）` : "");
  const text =
    `上一轮 ${utcStamp(r.finishedAt)} UTC（${agoText(age)}）：${r.markets} 个市场，` +
    `高 ${r.high}、中 ${r.mid}、低 ${r.low}；${exit}。` +
    (stale ? "已经超过 90 分钟没跑，过期了。" : "");
  return { text, stale };
}

/** 表里一档一行。 */
export function settleRiskTierRow(t: BacktestTier): {
  label: string;
  markets: string;
  troubled: string;
  rate: string;
} {
  return {
    label: SETTLE_RISK_TIER_LABEL[t.tier],
    markets: t.markets.toLocaleString("en-US"),
    troubled: t.troubled.toLocaleString("en-US"),
    rate: pct(t.rate),
  };
}

/** 表下面的基准和出事原因。 */
export function settleRiskBaseLine(b: SettleRiskBacktest): string {
  if (b.markets === 0) {
    return "还没有打过分又已经结算的市场。打分从这个版本上线那天开始攒，结算数据从 11 月开始攒。";
  }
  const c = b.causes;
  return (
    `全体基准：${b.markets} 个市场里出事 ${b.troubled} 个（${pct(b.baseRate)}）。` +
    `出事原因：结算被质疑 ${c.contested}、结算前 24 小时内贴了说明 ${c.lateClarify}、` +
    `≥ 90¢ 的一边输了 ${c.leadLost}（一个市场可能占几样）。`
  );
}
