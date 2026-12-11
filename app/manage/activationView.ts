import type { ActivationFunnel, ActivationReport } from "../../lib/onboarding";

// /manage「订阅者 → 激活率」卡片的文字(下一轮脑暴 W17)。纯函数,有测试。

/** 「12 / 40(30%)」;分母是 0 写「—」。 */
export function shareText(n: number, of: number): string {
  if (of <= 0) return "—";
  return `${n} / ${of}(${Math.round((n / of) * 100)}%)`;
}

export function cohortLabel(days: number | null): string {
  return days == null ? "全部账户" : `最近 ${days} 天注册`;
}

export interface FunnelCells {
  accounts: string;
  rule: string;
  channel: string;
  activated: string;
  pushing: string;
}

export function funnelCells(f: ActivationFunnel): FunnelCells {
  return {
    accounts: String(f.accounts),
    rule: shareText(f.rule, f.accounts),
    channel: shareText(f.channel, f.accounts),
    activated: shareText(f.activated, f.accounts),
    pushing: shareText(f.pushing, f.accounts),
  };
}

/** 首页卡片那一行下面的一句:从什么时候开始记、多少人点了不再显示。 */
export function cardNote(
  r: ActivationReport,
  day: (sec: number) => string,
): string {
  if (r.card.since == null)
    return "还没有登录了的账户看到过首页的三步引导（部署以后才开始记）。";
  return `从 ${day(r.card.since)} 开始记。本机有自选的 ${shareText(r.card.watch, r.card.accounts)}，点了「不再显示」的 ${shareText(r.card.dismissed, r.card.accounts)}。自选只存在访客的浏览器里，只有登录了、首页挂出卡片的时候才报一次。`;
}
