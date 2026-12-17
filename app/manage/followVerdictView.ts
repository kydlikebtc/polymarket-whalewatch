// /manage「信号健康度」里「结论战绩」卡（跟单结论 Y21，T9）每一格写什么。纯函数，有测试。
// 数据在 lib/followVerdict.ts 的 readVerdictRecord。

import type {
  ChaseBucket,
  VerdictGroup,
  VerdictRecord,
} from "../../lib/followVerdict";
import { VERDICT_LABEL } from "../../lib/followVerdictLabels";

const pct = (x: number): string => `${(x * 100).toFixed(1)}%`;
const signedPct = (x: number): string =>
  `${x >= 0 ? "+" : "−"}${Math.abs(x * 100).toFixed(1)}%`;
const day = (sec: number): string =>
  new Date(sec * 1000).toISOString().slice(0, 16).replace("T", " ");

export interface VerdictRowCells {
  label: string;
  total: string;
  settled: string;
  win: string;
  ret: string;
  /** 区间或「样本不足」。 */
  sub: string;
}

/** 一种结论一行。 */
export function verdictRow(g: VerdictGroup): VerdictRowCells {
  const r = g.ret;
  return {
    label: VERDICT_LABEL[g.verdict],
    total: String(g.total),
    settled: `${g.settled} · ${g.markets} 个市场`,
    win: g.winRate == null ? "—" : pct(g.winRate),
    ret: r.ret == null ? "—" : signedPct(r.ret),
    sub: g.thin
      ? "样本不足（不到 30 个市场）"
      : r.lo != null && r.hi != null
        ? `95% 区间 ${signedPct(r.lo)} ~ ${signedPct(r.hi)}`
        : "",
  };
}

/** 卡片最上面一句：门槛定了没有、什么时候按多少样本定的。 */
export function thresholdLine(rec: VerdictRecord): string {
  const t = rec.thresholds;
  if (t) {
    return `规则 v${rec.version}：追价 ≤ ${t.lower}¢ 才可能可跟，> ${t.upper}¢ 别追。${day(t.derivedAt)} UTC 按 ${t.rows} 条提醒、${t.markets} 个市场定下，之后不再改，要改升 v2。整体「5 分钟后跟」每 1 美元 ${signedPct(t.overall)}。`;
  }
  const d = rec.lastDerive;
  if (!d)
    return "追价门槛还没推导过：引擎第一次遇到新提醒时会算。之前所有结论都是「不评」。";
  return `追价门槛还没定：${day(d.at)} UTC 试过一次，已结算、有 5 分钟价的提醒只有 ${d.markets} 个市场（要 30 个），6 小时后再试。之前所有结论都是「不评」。`;
}

/** 推导依据：每个追价桶的样本和回报。 */
export function bucketText(b: ChaseBucket): string {
  const range =
    b.lo == null
      ? `≤ ${b.hi}¢`
      : b.hi == null
        ? `> ${b.lo}¢`
        : `${b.lo}–${b.hi}¢`;
  const ret = b.ret == null ? "—" : signedPct(b.ret);
  return `${range}：${b.n} 条 · ${b.markets} 个市场 · ${ret}`;
}

/** 「别追」比「可跟」回报高时的警告；没有是 null。 */
export function invertedLine(rec: VerdictRecord): string | null {
  return rec.inverted
    ? "「别追」组的平均回报比「可跟」组高：规则 v1 判反了，先别开推送（T10），考虑升 v2。"
    : null;
}

/** 开关卡上的那一句（判法在 lib/followVerdictGate.ts，T1 日报用的同一个）。 */
export { verdictPushGate as verdictPushReady } from "../../lib/followVerdictGate";
