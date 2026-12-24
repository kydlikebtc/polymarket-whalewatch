import type { AbilityCompare } from "./abilityList";

// 「聪明钱提醒按能力名单认」能不能开（R6）。纯函数、只引类型：每日读数（服务端）和 /manage 的卡片
// （客户端）共用。

/** 和 lib/abilityList.ts 的 compareDays、compareMinEvents 一样（测试对齐）。 */
export const ABILITY_GATE = { days: 30, events: 30 } as const;

export interface AbilityGateRead {
  verdict: "ready" | "wait" | "thin";
  text: string;
  waitDays?: number;
}

/** 概率点写成「+1.2 个百分点」。 */
export const pointsText = (x: number | null): string =>
  x == null
    ? "—"
    : `${x >= 0 ? "+" : "−"}${Math.abs(x * 100).toFixed(1)} 个百分点`;

export function abilityGate(c: AbilityCompare): AbilityGateRead {
  if (c.verdict === "none") {
    return {
      verdict: "thin",
      text: "还没有一个钱包过检验，并排还没开始",
    };
  }
  const facts =
    `新名单每注比买入价多赢 ${pointsText(c.ability.excess.ret)}（${c.ability.excess.markets} 个事件），` +
    `现在的池子 ${pointsText(c.pool.excess.ret)}（${c.pool.excess.markets} 个事件）`;
  if (c.verdict === "early") {
    const left = Math.max(1, ABILITY_GATE.days - c.days);
    return {
      verdict: "wait",
      waitDays: left,
      text: `并排 ${c.days}/${ABILITY_GATE.days} 天，${facts}`,
    };
  }
  if (c.verdict === "thin") {
    return {
      verdict: "thin",
      text: `并排 ${c.days} 天，${facts}，每份名单至少要 ${ABILITY_GATE.events} 个已结算的事件`,
    };
  }
  if (c.verdict === "better") {
    return {
      verdict: "ready",
      text: `并排 ${c.days} 天，${facts}，超过运气能解释的范围`,
    };
  }
  return {
    verdict: "wait",
    text:
      c.verdict === "worse"
        ? `并排 ${c.days} 天，${facts}，新名单更差，别换`
        : `并排 ${c.days} 天，${facts}，差距还在运气范围内`,
  };
}
