import type {
  EntityCluster,
  EntityEvidence,
  EntityTotals,
} from "../lib/sameEntity";
import { count, signedUsdShort, usdShort } from "./format";

// 「疑似同一人」（下一轮脑暴 W18）在页面上怎么写：钱包页的一块和 /manage 的卡片共用。读法在
// lib/sameEntity.ts。纯函数，好测。管理页只有中文，传 interpolate 进来当 t。

type T = (zh: string, vars?: Record<string, string | number>) => string;

/** 0x1234…abcd。 */
export const shortAddr = (a: string): string =>
  `${a.slice(0, 6)}…${a.slice(-4)}`;

/** 一组的强弱：有入金线索的是「同一个入金地址」，只有同步出手的是「只有同步出手」。 */
export function groupKind(c: EntityCluster, t: T): string {
  return c.strong ? t("同一个入金地址") : t("只有同步出手");
}

/** 2026-12-11。 */
const day = (sec: number): string =>
  new Date(sec * 1000).toISOString().slice(0, 10);

/**
 * 一条线索写成一句：标题（地址或钱包对）+ 每个钱包怎么连上的。self 是当前钱包（钱包页上写「这个钱包」）。
 */
export function evidenceText(
  e: EntityEvidence,
  t: T,
  self?: string,
): { head: string; lines: string[] } {
  const who = (w: string) =>
    self && w === self ? t("这个钱包") : shortAddr(w);
  if (e.kind === "sync") {
    return {
      head: t("同步出手：{a} 和 {b}", {
        a: who(e.wallets[0]),
        b: who(e.wallets[1]),
      }),
      lines: [
        t(
          "近 30 天 {n} 次几乎同时（2 秒内）、同量、同方向，{m} 个市场，合计 {usd}",
          {
            n: count(e.syncs),
            m: count(e.markets),
            usd: usdShort(e.usd),
          },
        ),
      ],
    };
  }
  return {
    head:
      e.sent == null
        ? t("第一笔入金来自同一个普通地址 {addr}", {
            addr: shortAddr(e.address),
          })
        : t("第一笔入金来自同一个普通地址 {addr}（发过 {n} 笔交易）", {
            addr: shortAddr(e.address),
            n: count(e.sent),
          }),
    lines: e.wallets.map((w) =>
      w.usd != null && w.firstTs != null
        ? t("{who}：第一笔入金 {usd}（{day} 前后）", {
            who: who(w.wallet),
            usd: usdShort(w.usd),
            day: day(w.firstTs),
          })
        : t("{who}：第一笔入金来自它", { who: who(w.wallet) }),
    ),
  };
}

/** 合计一句：已结算盈亏、近 30 天、本站记下的大额买入。没读到档案的写明。 */
export function totalsText(tot: EntityTotals, wallets: number, t: T): string {
  const parts: string[] = [];
  if (tot.realizedPnl != null) {
    parts.push(t("已结算盈亏 {v}", { v: signedUsdShort(tot.realizedPnl) }));
  }
  if (tot.pnl30d != null) {
    parts.push(t("近 30 天 {v}", { v: signedUsdShort(tot.pnl30d) }));
  }
  parts.push(
    tot.alertBuys30d > 0
      ? t("近 30 天本站记下的大额买入 {n} 笔、{usd}", {
          n: count(tot.alertBuys30d),
          usd: usdShort(tot.alertBuyUsd30d),
        })
      : t("近 30 天本站没记下大额买入"),
  );
  const head = t("{n} 个钱包合计", { n: wallets });
  const note =
    tot.withStats < wallets
      ? t("（{k} 个钱包有档案）", { k: tot.withStats })
      : "";
  return t("{head}{note}：{parts}", { head, note, parts: parts.join(" · ") });
}

/** 钱包页并排对比的链接：当前钱包在前，最多 3 个。 */
export function compareHref(c: EntityCluster, self: string): string {
  const others = c.wallets.filter((w) => w !== self);
  return `/wallet/compare?w=${[self, ...others].slice(0, 3).join(",")}`;
}
