import type { OrderCounterparty } from "../lib/orders/counterparty";
import { usdShort } from "./format";
import type { TFn } from "./markets/marketColumns";

// 合单的对手盘（拆单聚合 S28，P26）：钱包页出手记录和成交页按订单视图点开一张合单时的那一块。读法在
// lib/orders/counterparty.ts，这里只管每一句写什么。文案逐个写成 t("…") 字面量：翻译覆盖率测试只认得
// 字面量。

const pct = (f: number): string => `${Math.round(f * 100)}%`;

/** 地址只留头尾。 */
export function shortAddr(w: string): string {
  return `${w.slice(0, 6)}…${w.slice(-4)}`;
}

/** 读不了、没有对手时的那一句；有对手是 null。 */
export function counterpartyNote(
  r: OrderCounterparty,
  t: TFn,
  fmtWhen: (sec: number) => string,
): string | null {
  switch (r.state) {
    case "open":
      return t("合单还在成交，收单以后再看对手盘。");
    case "pruned":
      return t("成交明细已清理（只留 {d} 天），读不了对手盘。", {
        d: r.rules.keepDays,
      });
    case "no_taker_fills":
      return t("这张合单里没有这个钱包自己吃单的成交，没有对手可列。");
    case "out_of_reach":
      return r.oldestTs == null
        ? t("上游没给这个市场的成交，读不了对手盘。")
        : t(
            "上游往回最多翻 {p} 页，只翻到 {when}，没翻到这张合单，读不了对手盘。",
            { p: r.rules.maxPages, when: fmtWhen(r.oldestTs) },
          );
    case "ok":
      return r.wallets === 0 ? t("同一笔交易里没读到别的钱包。") : null;
  }
}

/** 有对手时的标题：几个钱包、合计、前三占比。 */
export function counterpartyHead(r: OrderCounterparty, t: TFn): string {
  return t("对手 {n} 个钱包 · 合计 {usd} · 前三占 {p}", {
    n: r.wallets,
    usd: usdShort(r.totalUsd),
    p: pct(r.concentration ?? 0),
  });
}

/** 一个对手的一行：金额、占比。 */
export function counterpartyAmount(
  p: { usd: number; share: number },
  t: TFn,
): string {
  return t("{usd} · 占 {p}", { usd: usdShort(p.usd), p: pct(p.share) });
}

/** 其余合成的那一行。 */
export function counterpartyOthers(
  o: { wallets: number; usd: number; share: number },
  t: TFn,
): string {
  return t("其他 {n} 个钱包 · {usd} · 占 {p}", {
    n: o.wallets,
    usd: usdShort(o.usd),
    p: pct(o.share),
  });
}

/** 口径：对手怎么算、读的时刻。 */
export function counterpartyRule(
  r: OrderCounterparty,
  t: TFn,
  fmtWhen: (sec: number) => string,
): string {
  return t(
    "对手只算和这张合单同一笔交易里被它吃掉的挂单方（{m}/{f} 笔对上）；名单和做市标记是 {when} 读的时候的。只写是谁，不评价好坏。",
    {
      m: r.matchedFills,
      f: r.fills,
      when: r.readAt == null ? "—" : fmtWhen(r.readAt),
    },
  );
}
