"use client";

import {
  SETTLE_QUIET_RECHECK_MIN,
  SETTLE_STALE_AFTER_MIN,
  SETTLE_TICK_MIN,
} from "../../lib/holdingsRules";
import type {
  HoldingSettlement,
  SettlementOverview,
} from "../../lib/holdingsSettlement";
import { Tag } from "../ui";

// 持仓榜上前列市场的 UMA 结算进度(第二轮 U6,2026-11-04)。数据是引擎每 10 分钟查好
// 存在本地的(lib/holdingsSettlement.ts),页面只读。只标挑战期、被质疑、UMA 投票和
// 已结算;还没人提议的不标 —— 那是大多数市场的常态,标出来只是噪音。

type TFn = (zh: string, params?: Record<string, string | number>) => string;

function clock(sec: number, lang: string): string {
  return new Date(sec * 1000).toLocaleString(lang === "en" ? "en-US" : "zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function verdictText(s: HoldingSettlement, t: TFn): string {
  if (s.verdict == null) return "—";
  if (s.verdict.kind === "split") return t("五五开");
  return s.verdictOutcome ?? t("第 {n} 个结果", { n: s.verdict.index + 1 });
}

/**
 * 提议(或终局)和人多的那一边比(人多的一边见 lib/settlementAlign:两边人数一样多时
 * 为 null);五五开、读不出提议或没有人多的一边时不比。
 */
function alignText(
  s: HoldingSettlement,
  majorIndex: 0 | 1 | null,
  t: TFn,
): string | null {
  if (majorIndex == null || s.verdict?.kind !== "outcome") return null;
  return s.verdict.index === majorIndex
    ? t("落在人多的那一边")
    : t("落在人少的那一边");
}

/**
 * 市场格里的一枚结算标记;还没人提议、上游没有记录的不标。悬停说明一句一行,
 * 中英文都不用拼分隔符。
 */
export function SettlementMark({
  s,
  majorIndex,
  t,
  lang,
}: {
  s: HoldingSettlement;
  majorIndex: 0 | 1 | null;
  t: TFn;
  lang: string;
}) {
  const v = verdictText(s, t);
  const align = alignText(s, majorIndex, t);
  const since = t("本站 {time} 起看到这个状态", {
    time: clock(s.phaseSince, lang),
  });
  if (s.phase === "resolved") {
    return (
      <span title={[align, since].filter(Boolean).join("\n")}>
        {t("链上已结算：{v}", { v })}
      </span>
    );
  }
  let label: string;
  let tip: string;
  let warn = false;
  if (s.phase === "proposed") {
    label = t("挑战期 · 提议 {v}", { v });
    tip =
      s.expectedAt != null
        ? t(
            "已有人提议结果，挑战期内还能被质疑；上游预计 {time} 结算（估计，不是保证）。",
            { time: clock(s.expectedAt, lang) },
          )
        : t("已有人提议结果，挑战期内还能被质疑。");
  } else if (s.phase === "challenged") {
    label = t("被质疑 · 等重新提议");
    tip = t("提议（{v}）被质疑了，等有人重新提议。", { v });
    warn = true;
  } else if (s.phase === "disputed") {
    label = t("UMA 投票中");
    tip = t("重新提议（{v}）又被质疑，交给 UMA 投票裁决。", { v });
    warn = true;
  } else {
    return null;
  }
  return (
    <span
      style={{ display: "inline-flex", gap: "var(--s-1)", flexWrap: "wrap" }}
      title={[tip, align, since].filter(Boolean).join("\n")}
    >
      <Tag variant={warn ? "warn" : "default"}>{label}</Tag>
      {s.phase === "proposed" && s.contested && <Tag>{t("重新提议")}</Tag>}
      {s.extendedReview && <Tag variant="warn">{t("超时复核中")}</Tag>}
    </span>
  );
}

/** 表格底下的一条:前列市场的结算进度总览;太久没查成功另起一条琥珀。 */
export function SettlementNote({
  o,
  t,
  lang,
}: {
  o: SettlementOverview;
  t: TFn;
  lang: string;
}) {
  const c = o.counts;
  const lead = t(
    "UMA 结算进度：持仓榜前 {n} 个市场，引擎每 {tick} 分钟看一轮（还没到结束时间的每 {quiet} 分钟查一次）",
    { n: o.topMarkets, tick: SETTLE_TICK_MIN, quiet: SETTLE_QUIET_RECHECK_MIN },
  );
  return (
    <>
      {o.stale && o.checkedAt != null ? (
        <div className="note-strip note-strip--warn">
          {t(
            "结算进度最近一次查到是 {time}，超过 {m} 分钟没更新，市场上的结算标记可能是旧的。",
            { time: clock(o.checkedAt, lang), m: SETTLE_STALE_AFTER_MIN },
          )}
        </div>
      ) : null}
      <div className="note-strip">
        {o.checkedAt == null
          ? `${lead} · ${t("还没查过，引擎启动约 5 分钟后查第一轮")}`
          : `${lead} · ${t(
              "挑战期 {a} · 被质疑 {b} · UMA 投票 {c} · {time} 查询",
              {
                a: c.proposed,
                b: c.challenged,
                c: c.disputed,
                time: clock(o.checkedAt, lang),
              },
            )}`}
        <div>
          {t(
            "提议不是结果：挑战期内可被质疑，战绩和结算判定都不看它；预计结算时间是上游估计。",
          )}
        </div>
      </div>
    </>
  );
}
