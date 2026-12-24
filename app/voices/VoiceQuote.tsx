import { SiteA } from "../Link";
import type { HolderComment } from "../../lib/holderComments";
import { Tag } from "../ui";
import { agoText, marketText, positionText, whoText } from "./voicesView";

// 一条持仓者发言（/voices 和市场卡共用）。评论是第三方写的：正文只作为 React 文本节点渲染（转义，不解析任何标记，
// 不用 innerHTML），链接在存和读的时候都去掉了。作者链到本站钱包页，市场链到本站市场卡，不链出站外。

type T = (zh: string, params?: Record<string, string | number>) => string;

export function VoiceQuote({
  c,
  t,
  nowSec,
  showMarket,
}: {
  c: HolderComment;
  t: T;
  nowSec: number;
  showMarket: boolean;
}) {
  const pos = positionText(c, t);
  return (
    <article className="voice">
      <div className="voice__head">
        <SiteA href={`/wallet/${c.wallet}`}>{whoText(c)}</SiteA>
        {c.smart ? <Tag variant="brand">{t("聪明钱")}</Tag> : null}
        {pos ? <Tag variant="default">{pos}</Tag> : null}
        {c.isReply ? <span className="muted">{t("回复")}</span> : null}
        <span className="muted">{agoText(nowSec - c.createdAt, t)}</span>
      </div>
      <p className="voice__body">{c.body}</p>
      {showMarket ? (
        <div className="voice__market muted">
          {c.conditionId ? (
            <SiteA href={`/market/${c.conditionId}`}>{marketText(c)}</SiteA>
          ) : (
            <SiteA href={`/event/${encodeURIComponent(c.eventSlug)}`}>
              {marketText(c)}
            </SiteA>
          )}
        </div>
      ) : null}
    </article>
  );
}
