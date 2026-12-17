import type { VerdictRecord } from "./followVerdict";

// 「跟单参考进推送」能不能开（T10）。纯函数、只引类型：T1 日报（服务端）和 /manage 开关卡（客户端）共用。

/** 和 lib/followVerdict.ts 的 VERDICT_MIN_MARKETS 一样（测试对齐）。 */
export const PUSH_GATE_MIN_MARKETS = 30;

export interface VerdictPushGate {
  verdict: "ready" | "wait" | "thin";
  text: string;
}

const signedPctText = (x: number): string =>
  `${x >= 0 ? "+" : "−"}${Math.abs(x * 100).toFixed(1)}%`;

/**
 * 「跟单参考进推送」能不能开（T10 的打开条件，T1 日报和开关卡共用）：可跟组满 30 个已结算市场，平均回报
 * 高于别追组（别追组没有回报时只看可跟组为正）。
 */
export function verdictPushGate(rec: VerdictRecord): VerdictPushGate {
  const follow = rec.groups.find((g) => g.verdict === "follow");
  const avoid = rec.groups.find((g) => g.verdict === "avoid");
  if (!rec.thresholds) {
    return { verdict: "thin", text: "追价门槛还没定，结论都是不评" };
  }
  if (
    !follow ||
    follow.markets < PUSH_GATE_MIN_MARKETS ||
    follow.ret.ret == null
  ) {
    return {
      verdict: "thin",
      text: `可跟组已结算 ${follow?.markets ?? 0} 个市场，要 ${PUSH_GATE_MIN_MARKETS} 个`,
    };
  }
  const f = follow.ret.ret;
  const a = avoid?.ret.ret ?? null;
  const facts = `可跟 ${signedPctText(f)}（${follow.markets} 个市场）${a == null ? "，别追组还没有回报" : `，别追 ${signedPctText(a)}`}`;
  const ok = a == null ? f > 0 : f > a;
  return ok
    ? { verdict: "ready", text: `${facts}，可以开` }
    : { verdict: "wait", text: `${facts}，可跟没跑赢，先别开` };
}
