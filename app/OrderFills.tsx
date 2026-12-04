"use client";

import { count } from "./format";
import { useLang } from "./i18n";

// 按订单时点开一行看到的每一笔（拆单聚合 S18，P16）：时刻、金额、价格，成交页上再带一个成交哈希的
// 链接。每行最多带 30 笔（服务端截的），多出来的写「另有 N 笔」。时刻和价格的写法跟着所在的页面走
// （成交页写 0.410，鲸鱼动态写 41.0¢），由调用方给。

export interface OrderFillLine {
  ts: number;
  usd: number;
  price: number;
  /** 成交哈希；鲸鱼动态里没有。 */
  txHash?: string;
}

export function OrderFills({
  id,
  items,
  more,
  clock,
  price,
}: {
  id?: string;
  items: readonly OrderFillLine[];
  /** 没列出来的笔数。 */
  more: number;
  clock: (sec: number) => string;
  price: (p: number) => string;
}) {
  const { t } = useLang();
  return (
    <ol id={id} className="order-fills" aria-label={t("这张合单的每一笔")}>
      {items.map((f, i) => (
        <li key={`${f.ts}-${i}`} className="order-fills__row">
          <span className="order-fills__ts">{clock(f.ts)}</span>
          <span className="order-fills__usd">${count(f.usd)}</span>
          <span className="muted">@ {price(f.price)}</span>
          {f.txHash ? (
            <a
              href={`https://polygonscan.com/tx/${f.txHash}`}
              target="_blank"
              rel="noreferrer"
              title={t("在 Polygonscan 上看这笔成交")}
            >
              ↗
            </a>
          ) : null}
        </li>
      ))}
      {more > 0 ? (
        <li className="order-fills__more muted">
          {more === 1 ? t("另有 1 笔") : t("另有 {n} 笔", { n: count(more) })}
        </li>
      ) : null}
    </ol>
  );
}
