"use client";

import type { Story, StoryListItem } from "../../lib/story";
import {
  storyBet,
  storyCents,
  storyHeadline,
  storyPnl,
  storyResult,
  usdExact,
} from "../../lib/storyText";
import { usdCompact } from "../../lib/xComposer";
import Link from "../Link";
import { useLang } from "../i18n";
import { recapDay, recapTime, shortAddr } from "../recap/recapView";
import { MoreRows } from "../table/MoreRows";
import { useRowPager } from "../table/rowPager";
import { CaveatChip, PageHead, StatCard, Tag } from "../ui";
import { fillBars, outcomeTone, storyClock } from "./storyView";

// 鲸鱼故事（下一轮优化 R17）：/story/<日期> 一页，和 /recap 里的列表。标题、结果这些整句在
// lib/storyText.ts（分享图和文案共用），这里只排版。

const money = (n: number): string =>
  `${n < 0 ? "−" : "+"}${usdCompact(Math.abs(n))}`;

function RulesChip() {
  const { t } = useLang();
  return (
    <CaveatChip label={t("口径")}>
      <ul style={{ margin: 0, paddingLeft: "1.2em" }}>
        <li>
          {t(
            "每天从过去 24 小时的大额买入里挑一次：合计 $50,000 以上、均价 5–95¢、不是做市商，也没有同时买另一边或者已经卖掉一半以上。",
          )}
        </li>
        <li>
          {t(
            "按金额、拆的笔数和买得有多冷门挑，押对押错不影响挑中谁：大单押错的很多，别把这里当成跟单建议。",
          )}
        </li>
        <li>
          {t(
            "金额、笔数和均价按 Polymarket 公开的逐笔成交算，同一笔链上交易算一笔。赚亏按一直拿到结算算，不含手续费；这个钱包可能提前卖了。",
          )}
        </li>
      </ul>
    </CaveatChip>
  );
}

export function StoryView({ story, draft }: { story: Story; draft: boolean }) {
  const { t, lang } = useLang();
  const b = story.body;
  const bars = fillBars(b.rows);
  const pager = useRowPager(b.rows.length);
  const pnl = storyPnl(b, story.outcome);
  const settled = ["won", "lost", "split"].includes(story.outcome.state);
  return (
    <main className="ds-main">
      {draft && (
        <p className="site-notice">
          {t("这一页还没公开，只有带预览码的地址打得开。")}
        </p>
      )}
      <PageHead
        crumb={<Link href="/recap">{t("鲸鱼故事")}</Link>}
        title={storyHeadline(b, lang)}
        aside={<RulesChip />}
        desc={`${storyBet(b, lang)}${lang === "zh" ? "。" : ". "}${b.title}`}
      />

      <section className="kpi" aria-label={t("这次买入")}>
        <StatCard label={settled ? t("结果") : t("现在")}>
          <div className={`kpi-value num ${outcomeTone(story.outcome)}`}>
            {pnl == null ? "—" : money(pnl)}
          </div>
          <div className="kpi-sub">{storyResult(b, story.outcome, lang)}</div>
        </StatCard>
        <StatCard label={t("合计买入")}>
          <div className="kpi-value num">{usdExact(b.usd)}</div>
          <div className="kpi-sub">
            {t("押对能拿回 {payout}", { payout: usdExact(b.shares) })}
          </div>
        </StatCard>
        <StatCard label={t("买入均价")}>
          <div className="kpi-value num">{storyCents(b.vwap)}</div>
          <div className="kpi-sub">
            {t("最低 {lo}，最高 {hi}", {
              lo: storyCents(b.minPrice),
              hi: storyCents(b.maxPrice),
            })}
          </div>
        </StatCard>
        <StatCard label={t("最大一笔")}>
          <div className="kpi-value num">{usdExact(b.maxFillUsd)}</div>
          <div className="kpi-sub">{t("分 {n} 笔买入", { n: b.fills })}</div>
        </StatCard>
      </section>

      {bars.length >= 8 && (
        <section className="ds-card story-chart">
          <div className="card-bar">
            <span className="ds-label">{t("一笔一笔怎么买的")}</span>
            <span className="ds-hint">{t("每一根是一笔，越高金额越大")}</span>
          </div>
          <div
            className="story-bars"
            role="img"
            aria-label={t("{n} 笔买入的大小，最大 {max}", {
              n: bars.length,
              max: usdExact(b.maxFillUsd),
            })}
          >
            {bars.map((r, i) => (
              <span
                key={i}
                style={{ height: `${r.pct}%` }}
                title={`${storyClock(r.ts)} UTC · ${usdExact(r.usd)} @ ${storyCents(r.price)}`}
              />
            ))}
          </div>
          <div className="story-axis ds-hint num">
            <span>{recapTime(b.firstTs)}</span>
            <span>{recapTime(b.lastTs)} UTC</span>
          </div>
        </section>
      )}

      <section className="ds-card story-who">
        <div className="card-bar">
          <span className="ds-label">{t("谁买的")}</span>
        </div>
        <p>
          <Link href={`/wallet/${b.wallet}`} className="num">
            {shortAddr(b.wallet)}
          </Link>{" "}
          {b.smart && <Tag variant="brand">{t("当时在聪明钱名单里")}</Tag>}
        </p>
        <p className="muted">
          {b.walletPnl == null
            ? t("本站还没有这个钱包的历史盈亏。")
            : b.walletMarkets == null
              ? t("买入时，这个钱包的历史净盈亏是 {pnl}。", {
                  pnl: money(b.walletPnl),
                })
              : t("买入时，这个钱包参与过 {n} 个市场，历史净盈亏是 {pnl}。", {
                  n: b.walletMarkets.toLocaleString("en-US"),
                  pnl: money(b.walletPnl),
                })}
        </p>
        <p className="story-links">
          <Link href={`/wallet/${b.wallet}`}>{t("看钱包档案")} →</Link>
          <Link href={`/market/${b.conditionId}`}>{t("看这个市场")} →</Link>
          {b.eventSlug && (
            <Link href={`/event/${b.eventSlug}`}>{t("看整个事件")} →</Link>
          )}
        </p>
      </section>

      <section className="ds-card ds-table-wrap">
        <div className="card-bar">
          <span className="ds-label">{t("全部成交")}</span>
          {b.fills > b.rows.length && (
            <span className="ds-hint">
              {t("只列前 {n} 笔", { n: b.rows.length })}
            </span>
          )}
        </div>
        <table className="ds-table ds-table--compact">
          <thead>
            <tr>
              <th>{t("时间（UTC）")}</th>
              <th className="is-right">{t("金额")}</th>
              <th className="is-right">{t("价格")}</th>
            </tr>
          </thead>
          <tbody>
            {b.rows.slice(0, pager.limit).map(([ts, usd, price], i) => (
              <tr key={i}>
                <td className="num" data-label={t("时间（UTC）")}>
                  {recapDay(ts)} {storyClock(ts)}
                </td>
                <td className="is-right num" data-label={t("金额")}>
                  {usdExact(usd)}
                </td>
                <td className="is-right num" data-label={t("价格")}>
                  {storyCents(price)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <MoreRows pager={pager} />
      </section>
    </main>
  );
}

/** 公开过的故事列表，放在 /recap 顶上；一条都没有就不出现。 */
export function StoryList({ items }: { items: StoryListItem[] }) {
  const { t, lang } = useLang();
  const pager = useRowPager(items.length, { cap: 10, first: 10 });
  if (items.length === 0) return null;
  return (
    <section className="ds-card ds-table-wrap story-list">
      <div className="card-bar">
        <span className="ds-label">{t("鲸鱼故事")}</span>
        <span className="ds-hint">
          {t("一次值得讲的大额买入，押对押错都讲")}
        </span>
      </div>
      <table className="ds-table phone-cards">
        <thead>
          <tr>
            <th>{t("这次买入")}</th>
            <th>{t("市场")}</th>
            <th className="is-right">{t("结果")}</th>
          </tr>
        </thead>
        <tbody>
          {items.slice(0, pager.limit).map((s) => (
            <tr key={s.day}>
              <td className="cell-wrap">
                <Link href={`/story/${s.day}`}>
                  {storyHeadline(s.body, lang)}
                </Link>
                <span className="ds-hint num"> · {s.day}</span>
              </td>
              <td className="cell-wrap" data-label={t("市场")}>
                {s.body.title}
              </td>
              <td
                className={`is-right cell-wrap ${outcomeTone(s.outcome)}`}
                data-label={t("结果")}
              >
                {storyResult(s.body, s.outcome, lang)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <MoreRows pager={pager} />
    </section>
  );
}
