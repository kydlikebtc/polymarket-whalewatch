"use client";

import type { MoveKind } from "../../lib/holdingsRules";
import type { MoveView } from "../../lib/positionMoves";
import { fmtSignedUsdCompact, MarketSlugActions, Tag } from "../ui";

// 持仓变动的格子(/holdings「变动」页和钱包档案的「持仓时间线」共用,2026-11-06 从
// MovesSection 拆出来)。只认 MoveView 的字段:钱包那一格各页自己画。

export type TFn = (
  zh: string,
  params?: Record<string, string | number>,
) => string;

export const usd = (n: number): string =>
  fmtSignedUsdCompact(Math.abs(n)).slice(1);
export const price = (p: number | null): string =>
  p == null ? "—" : p.toFixed(3);

// 股数的紧凑写法:12.5k / 1.2m;一千以下取整。
export function shares(n: number): string {
  const abs = Math.abs(n);
  if (abs >= 1_000_000) return `${(abs / 1_000_000).toFixed(1)}m`;
  if (abs >= 1_000) return `${(abs / 1_000).toFixed(abs >= 10_000 ? 0 : 1)}k`;
  return String(Math.round(abs));
}

export function ago(tsSec: number, t: TFn): string {
  const mins = Math.max(0, Math.round((Date.now() / 1000 - tsSec) / 60));
  if (mins < 60) return t("{n} 分钟前", { n: mins });
  const h = mins / 60;
  if (h < 48) return t("{n} 小时前", { n: Math.round(h) });
  return t("{n} 天前", { n: Math.round(h / 24) });
}

// 逐个写成字面量:翻译覆盖率测试只认得 t("…") 字面量。
export const kindName = (k: MoveKind, t: TFn): string =>
  k === "open"
    ? t("新开")
    : k === "add"
      ? t("加仓")
      : k === "reduce"
        ? t("减仓")
        : t("清仓");
export const isBuy = (k: MoveKind) => k === "open" || k === "add";

export function KindCell({ m, t }: { m: MoveView; t: TFn }) {
  const gapHours = Math.round((m.ts - m.prevTs) / 3600);
  return (
    <div>
      <Tag variant={isBuy(m.kind) ? "up" : "down"}>{kindName(m.kind, t)}</Tag>
      {m.bothSides && (
        <span
          className="muted"
          style={{ display: "block", fontSize: "var(--t-sm)" }}
          title={t(
            "同一小时里，这个钱包在这个市场的另一边也有变动，常见于拆分、合并或换边。",
          )}
        >
          {t("两边都有变动")}
        </span>
      )}
      {gapHours >= 2 && (
        <span
          className="muted"
          style={{ display: "block", fontSize: "var(--t-sm)" }}
          title={t(
            "这个钱包中间有几轮没取到，这一笔是和它上一次取到的那张快照比的。",
          )}
        >
          {t("与 {n} 小时前那张比", { n: gapHours })}
        </span>
      )}
    </div>
  );
}

export function PriceCell({ m, t }: { m: MoveView; t: TFn }) {
  // 新开 / 加仓:主行是加进来那部分的均价;减仓 / 清仓只有现价(清仓是上一张的)。
  const main =
    isBuy(m.kind) && m.tradePrice != null
      ? `@${m.tradePrice.toFixed(3)}`
      : price(m.price);
  const sub =
    isBuy(m.kind) && m.tradePrice != null
      ? m.price != null
        ? t("现价 {p}", { p: price(m.price) })
        : null
      : m.kind === "exit"
        ? t("上一张快照的现价")
        : t("快照时的现价");
  return (
    <div>
      <span style={{ display: "block" }}>{main}</span>
      {sub && (
        <span
          className="muted"
          style={{ display: "block", fontSize: "var(--t-sm)" }}
        >
          {sub}
        </span>
      )}
    </div>
  );
}

export function MarketCell({ m, t }: { m: MoveView; t: TFn }) {
  return (
    <td className="cell-wrap" style={{ maxWidth: 380 }}>
      <div>
        {m.eventSlug ? (
          <a
            href={`https://polymarket.com/event/${m.eventSlug}`}
            target="_blank"
            rel="noreferrer"
          >
            {m.title || m.conditionId}
          </a>
        ) : (
          m.title || m.conditionId
        )}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            flexWrap: "wrap",
            gap: "var(--s-2)",
            marginTop: "var(--s-1)",
            fontSize: "var(--t-sm)",
            color: "var(--ww-text-muted)",
          }}
        >
          <Tag>{m.outcome || "—"}</Tag>
          {m.endDate && <span>{t("{date} 结束", { date: m.endDate })}</span>}
          <span>
            <MarketSlugActions
              slug={m.slug}
              eventSlug={m.eventSlug}
              conditionId={m.conditionId}
            />
          </span>
        </div>
      </div>
    </td>
  );
}
