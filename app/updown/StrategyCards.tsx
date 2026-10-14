"use client";

import type { ReactNode } from "react";
import { useLang } from "../i18n";
import { Tag } from "../ui";
import { fmtPct, fmtSignedUsd, fmtUsd, toneOf } from "./format";
import { StrategyTags } from "./StrategyList";
import { ciLabel, reversalTooltip, type StrategyRow } from "./strategyRows";

// 卡宽固定 320px、flex-wrap 左对齐平铺(同策略中心:1fr 列宽会让同一片卡在不同容器
// 宽度下差出 100px)。minHeight 只是地板,取正常卡的实测高度:标题条 + 三行指标 + 动作行,
// 反转率副行按两行计 —— 真实数据的触发轮数是三四位数,「(1234) · 95%CI 12.5–13.9%」在
// 140px 的半列里必然折行(1280 宽实测:副行一行时 284px、两行时 302px)。取 302 让空卡
// (虚线等待态)与正常卡无论副行几行都同高、一排对齐;标题标签换行时卡自然长高而不裁内容。
const CARD_WIDTH = 320;
const CARD_MIN_HEIGHT = 302;

/**
 * 单个指标块:12px 大写小标 · 15px 值 · 12px 副行(版式同策略中心的 Metric,那边是
 * 模块私有,这里本地一份;详情弹窗的战绩全景也用它)。值行不换行、超长省略,副行可换行。
 */
export function Metric({
  label,
  value,
  sub,
  title,
}: {
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  /** 悬停说明(整块的 title)。 */
  title?: string;
}) {
  return (
    <div style={{ minWidth: 0 }} title={title}>
      <div className="metric__label">
        <span
          style={{
            minWidth: 0,
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
          }}
        >
          {label}
        </span>
      </div>
      <div
        className="metric__value"
        style={{
          whiteSpace: "nowrap",
          overflow: "hidden",
          textOverflow: "ellipsis",
        }}
      >
        {value}
      </div>
      {sub != null ? <div className="metric__sub">{sub}</div> : null}
    </div>
  );
}

/** 卡片视图:一组(同一周期)一片卡,一条策略一张。 */
export function StrategyCards({
  rows,
  onOpen,
}: {
  rows: StrategyRow[];
  onOpen: (key: string) => void;
}) {
  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: "var(--s-4)" }}>
      {rows.map((row) => (
        <StrategyCard key={row.key} row={row} onOpen={onOpen} />
      ))}
    </div>
  );
}

function StrategyCard({
  row,
  onOpen,
}: {
  row: StrategyRow;
  onOpen: (key: string) => void;
}) {
  const { t } = useLang();
  const s = row.empty ? null : row.stats;
  const dash = <span className="muted">—</span>;
  return (
    <div
      className="ds-card"
      style={{
        width: CARD_WIDTH,
        minHeight: CARD_MIN_HEIGHT,
        display: "flex",
        flexDirection: "column",
        // 卡内是一叠 1px 分格的横条,圆角要把每一条的边裁齐。
        overflow: "hidden",
        // 领先卡:蓝描边 + 蓝调抬升阴影;空卡:虚线 + 浅灰底 + 无阴影(同策略中心)。
        ...(row.leading
          ? {
              borderColor: "var(--ww-link-border)",
              boxShadow: "var(--shadow-card-leading)",
            }
          : null),
        ...(row.empty
          ? {
              borderStyle: "dashed",
              borderColor: "var(--ww-border-dashed)",
              background: "var(--ww-surface-muted)",
              boxShadow: "none",
            }
          : null),
      }}
    >
      <div
        style={{
          padding: "var(--s-3)",
          display: "flex",
          alignItems: "center",
          gap: "var(--s-2)",
          flexWrap: "wrap",
          borderBottom: "1px solid var(--ww-border)",
        }}
      >
        <strong style={{ fontSize: "var(--t-lg)", fontWeight: 600 }}>
          {row.coin.toUpperCase()}
        </strong>
        <Tag>{row.duration}</Tag>
        <StrategyTags row={row} />
      </div>
      {s == null ? (
        // 还没有一轮结算:六个指标位不摊成六个「—」(同策略中心空档),一句等待态就够。
        <div
          style={{
            flex: 1,
            padding: "var(--s-7) var(--s-3)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            textAlign: "center",
            fontSize: 15,
          }}
        >
          {t("等待首轮结算")}
        </div>
      ) : (
        <div
          style={{
            padding: "var(--s-3)",
            display: "grid",
            gridTemplateColumns: "1fr 1fr",
            gap: "var(--s-2) var(--s-4)",
          }}
        >
          <Metric
            label={t("净盈亏")}
            value={
              <span className={toneOf(s.pnlNet)}>{fmtSignedUsd(s.pnlNet)}</span>
            }
          />
          {/* 副行:括号里是触发轮数(反转率的分母)+ Wilson 区间;整句说明放 title。 */}
          <Metric
            label={t("反转率")}
            value={s.reversalRate == null ? dash : fmtPct(s.reversalRate)}
            sub={
              s.reversalRate == null
                ? undefined
                : [`(${s.nTrigger})`, ciLabel(s.reversalLo, s.reversalHi)]
                    .filter(Boolean)
                    .join(" · ")
            }
            title={reversalTooltip(s, t) ?? undefined}
          />
          <Metric label={t("触发率")} value={fmtPct(s.triggerRate)} />
          <Metric
            label={t("平均每轮")}
            value={
              s.avgPnl == null ? (
                dash
              ) : (
                <span className={toneOf(s.avgPnl)}>
                  {fmtSignedUsd(s.avgPnl)}
                </span>
              )
            }
          />
          <Metric
            label={t("平均滑点")}
            value={s.avgSlippage == null ? dash : fmtUsd(s.avgSlippage, 3)}
          />
          <Metric
            label={t("已结算 · 剔除")}
            value={`${row.n} · ${row.nVoid}`}
          />
        </div>
      )}
      {/* 卡底动作行:右端蓝色文字入口(不是描边按钮),marginTop:auto 压到卡底。 */}
      <div
        style={{
          marginTop: "auto",
          padding: "10px var(--s-3)",
          borderTop: "1px solid var(--ww-border)",
          display: "flex",
          alignItems: "center",
        }}
      >
        <button
          type="button"
          onClick={() => onOpen(row.key)}
          style={{
            marginLeft: "auto",
            appearance: "none",
            border: 0,
            background: "none",
            padding: 0,
            color: "var(--ww-link)",
            font: "400 var(--t-base)/1.5 var(--ww-font)",
            cursor: "pointer",
          }}
        >
          {t("查看详情")} →
        </button>
      </div>
    </div>
  );
}
