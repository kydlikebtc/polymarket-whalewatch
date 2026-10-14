import { parseSlug } from "../../lib/updown/slugs";

// /manage 涨跌模拟「最近连接会话」表的纯展示逻辑(与渲染分开,才测得动 —— reconcileView 同一纪律)。
// 每个市场一条连接(2026-10-14 起),会话行经 /api/admin/updown 带出市场 slug 与最近一次断线 last_close
// (lib/updown/store.lastCloseText 的格式「<code> <reason>」);旧版按 5 分钟窗口开的行两者为 null。

/** 会话所属市场的短名(大写币种 + 周期,如「BTC 5m」);旧版按窗口的行或认不出的 slug 为 null。 */
export function sessionMarketName(slug: string | null): string | null {
  const p = slug ? parseSlug(slug) : null;
  return p ? `${p.coin.toUpperCase()} ${p.duration}` : null;
}

export interface LastCloseView {
  text: string;
  /** 1013 = 服务端判定慢消费者(slow consumer):这次事故的签名,页面标红。 */
  slowConsumer: boolean;
}

/** 最近一次断线的显示;整段没断过线(null)为 null。 */
export function lastCloseView(lastClose: string | null): LastCloseView | null {
  if (lastClose == null) return null;
  return { text: lastClose, slowConsumer: /^1013(\s|$)/.test(lastClose) };
}
