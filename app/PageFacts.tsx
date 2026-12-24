"use client";

import type { ReactNode } from "react";
import type { EventFacts, FillTotals, MarketQuote } from "../lib/pageFacts";
import type { MarketSeoSummary, WalletSeoSummary } from "../lib/seo";
import {
  centsChange,
  count,
  priceCents,
  signedUsdShort,
  usdShort,
} from "./format";
import { useLang } from "./i18n";
import Link from "./Link";
import { catLabelFineT } from "./ui";
import { tagLabel } from "./walletTagChips";

// 市场页、钱包页、事件页最下面的「要点」(下一轮优化 R15):数字由服务端读本地库算好传进来
// (lib/pageFacts.ts),随第一次的网页一起到,不等脚本、不调接口。上面的实时内容来了它也不变。
// 时间一律写 UTC:服务端和浏览器画出来的字要一样。

type T = ReturnType<typeof useLang>["t"];

const day = (sec: number) => new Date(sec * 1000).toISOString().slice(0, 10);
const minute = (sec: number) =>
  `${new Date(sec * 1000).toISOString().slice(0, 16).replace("T", " ")} UTC`;
const short = (w: string) => `${w.slice(0, 6)}…${w.slice(-4)}`;

interface Item {
  label: string;
  value: ReactNode;
}

function FactsCard({
  name,
  lead,
  items,
  children,
  asOf,
}: {
  name: string;
  lead: string[];
  items: (Item | null)[];
  children?: ReactNode;
  asOf: number | null;
}) {
  const { t, lang } = useLang();
  const shown = items.filter((x): x is Item => x != null);
  return (
    <section className="ds-main" style={{ paddingTop: 0 }}>
      <div className="ds-card facts">
        <h2 className="card-bar">{t("要点：{name}", { name })}</h2>
        <div className="facts__body">
          {lead.length > 0 ? (
            <p>{lead.join(lang === "en" ? " " : "")}</p>
          ) : null}
          {shown.length > 0 ? (
            <dl className="facts__list">
              {shown.map((x) => (
                <div key={x.label}>
                  <dt>{x.label}</dt>
                  <dd>{x.value}</dd>
                </div>
              ))}
            </dl>
          ) : null}
          {children}
        </div>
        <div className="note-strip">
          {t("本站自己记下的读数，不是实时的；实时内容在上面。")}
          {asOf != null
            ? ` ${t("行情读于 {time}。", { time: minute(asOf) })}`
            : ""}
        </div>
      </div>
    </section>
  );
}

function Fills({
  fills,
  by,
}: {
  fills: FillTotals;
  /** 市场页、事件页写是谁买的;钱包页写买的是哪个市场。 */
  by: "wallet" | "market" | "both";
}) {
  const { t } = useLang();
  if (fills.recent.length === 0) return null;
  return (
    <div>
      <h3>{t("最近的大额成交")}</h3>
      <ul>
        {fills.recent.map((f) => (
          <li key={`${f.ts}-${f.wallet}-${f.conditionId}-${f.usd}`}>
            {minute(f.ts)}
            {by !== "market" ? (
              <>
                {" · "}
                <Link href={`/wallet/${f.wallet}`} prefetch={false}>
                  {short(f.wallet)}
                </Link>
              </>
            ) : null}
            {" · "}
            {f.side === "BUY"
              ? t("以 {price} 买入 {outcome}，{usd}", {
                  price: priceCents(f.price),
                  outcome: f.outcome,
                  usd: usdShort(f.usd),
                })
              : t("以 {price} 卖出 {outcome}，{usd}", {
                  price: priceCents(f.price),
                  outcome: f.outcome,
                  usd: usdShort(f.usd),
                })}
            {by !== "wallet" ? (
              <>
                {" · "}
                <Link href={`/market/${f.conditionId}`} prefetch={false}>
                  {f.title}
                </Link>
              </>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** 近 30 天记到几笔、合计多少(市场页、事件页还写几个钱包)。没有就是空。 */
function fillLead(t: T, f: FillTotals, oneWallet = false): string[] {
  if (f.n === 0) return [];
  if (oneWallet) {
    return [
      t("近 30 天本站记到它的大额成交：{n} 笔，合计 {usd}。", {
        n: f.capped ? `≥${count(f.n)}` : count(f.n),
        usd: f.capped ? `≥${usdShort(f.usd)}` : usdShort(f.usd),
      }),
    ];
  }
  return [
    f.capped
      ? t(
          "近 30 天本站记到至少 {n} 笔大额成交，合计至少 {usd}，来自 {w} 个以上的钱包。",
          { n: count(f.n), usd: usdShort(f.usd), w: count(f.wallets) },
        )
      : t("近 30 天本站记到的大额成交：{n} 笔，合计 {usd}，钱包 {w} 个。", {
          n: count(f.n),
          usd: usdShort(f.usd),
          w: count(f.wallets),
        }),
  ];
}

const priceItem = (t: T, q: MarketQuote | null): Item | null =>
  q?.price != null
    ? {
        label: t("现价"),
        value: `${q.outcome0 ?? "Yes"} ${priceCents(q.price)}${
          q.ch24h != null
            ? ` (${t("24 小时 {d}", { d: centsChange(q.ch24h) })})`
            : ""
        }`,
      }
    : null;

const usdItem = (label: string, v: number | null | undefined): Item | null =>
  v == null ? null : { label, value: usdShort(v) };

export function MarketFacts({
  summary: s,
  quote: q,
  fills,
}: {
  summary: MarketSeoSummary;
  quote: MarketQuote | null;
  fills: FillTotals;
}) {
  const { t } = useLang();
  const name = s.title ?? q?.title ?? short(s.conditionId);
  const top = fills.topBuy;
  const category = q?.category ?? s.category;
  const eventSlug = q?.eventSlug ?? s.eventSlug;
  const end = q?.endTs ?? (s.endDate ? Date.parse(s.endDate) / 1000 : null);
  const closed = s.closed === true;
  return (
    <FactsCard
      name={name}
      asOf={q?.asOf ?? null}
      lead={[
        ...fillLead(t, fills),
        ...(top
          ? [
              t("买入最多的是 {outcome}，{usd}。", {
                outcome: top.outcome,
                usd: usdShort(top.usd),
              }),
            ]
          : []),
        ...s.consensus.slice(0, 2).map((c) =>
          t("{n} 个聪明钱钱包同向买入 {outcome}，合计 {usd}。", {
            n: c.walletCount,
            outcome: c.outcome,
            usd: usdShort(c.totalUsd),
          }),
        ),
      ]}
      items={[
        closed ? { label: t("状态"), value: t("已结算") } : null,
        closed ? null : priceItem(t, q),
        !q && !closed && s.outcomePrices.length > 0
          ? {
              label: t("现价"),
              value: s.outcomes
                .map((o, i) => `${o} ${priceCents(s.outcomePrices[i])}`)
                .join(" · "),
            }
          : null,
        usdItem(t("24h 成交"), q?.vol24 ?? s.volume24hUsd),
        usdItem(t("总成交"), q?.volTotal),
        usdItem(t("未平仓量"), q?.oi),
        usdItem(t("流动性"), q?.liq ?? s.liquidityUsd),
        category
          ? { label: t("品类"), value: catLabelFineT(t, category, null) }
          : null,
        end != null && Number.isFinite(end)
          ? { label: t("截止"), value: day(end) }
          : null,
        eventSlug
          ? {
              label: t("所属事件"),
              value: (
                <Link
                  href={`/event/${encodeURIComponent(eventSlug)}`}
                  prefetch={false}
                >
                  {q?.eventTitle ?? eventSlug}
                </Link>
              ),
            }
          : null,
      ]}
    >
      <Fills fills={fills} by="wallet" />
    </FactsCard>
  );
}

export function WalletFacts({
  summary: s,
  fills,
}: {
  summary: WalletSeoSummary;
  fills: FillTotals;
}) {
  const { t } = useLang();
  const top = fills.topBuy;
  return (
    <FactsCard
      name={short(s.address)}
      asOf={null}
      lead={[
        ...(s.winRatePct != null && s.settledCount != null
          ? [
              t("Polymarket 钱包 {address}：已结算 {n} 个仓位，胜率 {p}%。", {
                address: s.address,
                n: count(s.settledCount),
                p: Math.round(s.winRatePct),
              }),
            ]
          : [t("Polymarket 钱包 {address}。", { address: s.address })]),
        ...fillLead(t, fills, true),
        ...(top
          ? [
              t("买入最多的是「{title}」的 {outcome}，{usd}。", {
                title: top.title,
                outcome: top.outcome,
                usd: usdShort(top.usd),
              }),
            ]
          : []),
      ]}
      items={[
        s.realizedPnlUsd != null
          ? { label: t("净盈亏"), value: signedUsdShort(s.realizedPnlUsd) }
          : null,
        s.winRatePct != null
          ? { label: t("已结算胜率"), value: `${Math.round(s.winRatePct)}%` }
          : null,
        s.settledCount != null
          ? { label: t("已结算仓位"), value: count(s.settledCount) }
          : null,
        s.roiPct != null
          ? {
              label: "ROI",
              value: `${s.roiPct >= 0 ? "+" : "−"}${Math.abs(Math.round(s.roiPct))}%`,
            }
          : null,
        s.isWhitelist
          ? {
              label: t("聪明钱白名单"),
              value:
                s.score != null
                  ? t("评分 {n}", { n: Math.round(s.score) })
                  : t("在白名单里"),
            }
          : null,
        s.tags.length > 0
          ? {
              label: t("标签"),
              value: s.tags.map((x) => tagLabel(t, x.label)).join(" · "),
            }
          : null,
        s.firstSeenTs != null
          ? { label: t("首次活跃"), value: day(s.firstSeenTs) }
          : null,
      ]}
    >
      <Fills fills={fills} by="market" />
    </FactsCard>
  );
}

export function EventFactsCard({ facts: f }: { facts: EventFacts }) {
  const { t } = useLang();
  const lead = f.markets.find((m) => m.price != null);
  return (
    <FactsCard
      name={f.title}
      asOf={f.asOf}
      lead={[
        ...(lead && f.listed > 1
          ? [
              t("行情快照里有 {n} 个市场，价格最高的是「{title}」，{price}。", {
                n: count(f.listed),
                title: lead.title ?? "",
                price: priceCents(lead.price),
              }),
            ]
          : []),
        ...fillLead(t, f.fills),
      ]}
      items={[
        usdItem(t("24h 成交"), f.vol24),
        usdItem(t("未平仓量"), f.oi),
        usdItem(t("流动性"), f.liq),
        f.category
          ? { label: t("品类"), value: catLabelFineT(t, f.category, null) }
          : null,
        f.endTs != null ? { label: t("截止"), value: day(f.endTs) } : null,
      ]}
    >
      <div>
        <h3>{t("各个市场")}</h3>
        <ul>
          {f.markets.map((m) => (
            <li key={m.conditionId}>
              <Link href={`/market/${m.conditionId}`} prefetch={false}>
                {m.title ?? short(m.conditionId)}
              </Link>
              {m.price != null
                ? ` · ${m.outcome0 ?? "Yes"} ${priceCents(m.price)}`
                : ""}
              {m.vol24 != null
                ? ` · ${t("24h 成交")} ${usdShort(m.vol24)}`
                : ""}
            </li>
          ))}
        </ul>
      </div>
      <Fills fills={f.fills} by="both" />
    </FactsCard>
  );
}
