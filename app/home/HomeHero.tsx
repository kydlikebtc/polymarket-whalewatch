"use client";

import { SiteA } from "../Link";
import type { TopBet, TopBetRead } from "../../lib/topBet";
import { TG_CHANNEL_URL } from "../channelUrl";
import { priceCents, usdShort } from "../format";
import { useLang } from "../i18n";
import { agoText } from "../markets/marketColumns";
import { useSession } from "../session";
import { Tag, WalletLink } from "../ui";
import { resultText } from "./heroView";
import { shortWallet } from "./overviewView";

// 首页第一屏(下一轮优化 R11,2026-12-24)。没登录的访客看到三样:一句话说这是什么、过去
// 24 小时最大的一笔鲸鱼下注(谁、买了什么、多少钱、现在赚还是亏)、一个去 Telegram 收提醒的
// 按钮。登录了的人知道这是什么,只留那一笔下注;三步引导也只给他们看(Dashboard.tsx)。
//
// 下注是服务器读好了随页面一起发的(app/page.tsx,lib/topBet.ts),第一帧就有,不另外请求。
// 时间按服务器读的那一刻算,服务器和浏览器写出来的是同一句。

function BetCard({ bet, nowSec }: { bet: TopBet; nowSec: number }) {
  const { t } = useLang();
  const r = resultText(bet, t);
  const usd = `${bet.atLeast ? "≥" : ""}${usdShort(bet.usd)}`;
  return (
    <article className="top-bet" aria-labelledby="top-bet-title">
      <div className="top-bet__main">
        <h2 id="top-bet-title" className="top-bet__label">
          {t("过去 24 小时最大的一笔鲸鱼下注")}
        </h2>
        <p className="top-bet__what">
          {t("{usd} 买了 {outcome}", { usd, outcome: bet.outcome })}
        </p>
        <p className="top-bet__market">
          <SiteA
            href={`/market/${bet.conditionId}`}
            target="_blank"
            rel="noreferrer"
          >
            {bet.title}
          </SiteA>
        </p>
        <p className="top-bet__who">
          <WalletLink address={bet.wallet}>
            {shortWallet(bet.wallet)}
          </WalletLink>
          {bet.smart ? <Tag variant="brand">{t("聪明钱")}</Tag> : null}
          <span>{agoText(bet.ts, nowSec, t)}</span>
          <span>
            {bet.fills > 1
              ? t("{n} 笔合成，均价 {p}", {
                  n: bet.fills,
                  p: priceCents(bet.price),
                })
              : t("成交价 {p}", { p: priceCents(bet.price) })}
          </span>
        </p>
      </div>
      <div className="top-bet__result">
        <span className="top-bet__label">{r.label}</span>
        <span
          className={`top-bet__pnl mono${r.tone === "flat" ? "" : ` ${r.tone}`}`}
        >
          {r.value}
        </span>
        <span className="top-bet__note">{r.note}</span>
        <span className="top-bet__note">{t("按还拿着算，不含手续费")}</span>
      </div>
    </article>
  );
}

export function HomeHero({ top }: { top: TopBetRead | null }) {
  const { t } = useLang();
  const { signedIn } = useSession();
  const card = top?.bet ? <BetCard bet={top.bet} nowSec={top.nowSec} /> : null;
  if (signedIn) {
    return card ? (
      <section className="hero hero--signed">{card}</section>
    ) : null;
  }
  return (
    <section className={card ? "hero" : "hero hero--plain"}>
      <div className="hero__intro">
        <h1 className="hero__title">
          {t(
            "WhaleWatch 盯着 Polymarket 上的大额下注：谁在买、买了什么、后来赢了没有。",
          )}
        </h1>
        <p className="hero__cta">
          <a
            className="ds-btn ds-btn--primary hero__btn"
            href={TG_CHANNEL_URL}
            target="_blank"
            rel="noreferrer"
          >
            {t("在 Telegram 收提醒")}
          </a>
          <span className="hero__fine">
            {t("免费，不用登录。是研究读数，不是投资建议。")}
          </span>
        </p>
      </div>
      {card}
    </section>
  );
}
