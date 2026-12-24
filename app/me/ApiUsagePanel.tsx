"use client";

import { useEffect, useState, type ReactNode } from "react";
import { API_PLAN_LABEL } from "../../lib/apiPlans";
import type { ApiUsageGroup } from "../../lib/apiUsage";
import type { MyUsage, UsagePlanSource } from "../../lib/apiUsageView";
import { FlowBars } from "../charts/FlowBars";
import { count } from "../format";
import { useLang } from "../i18n";

// 个人页「API key」一栏下面的用量(Y30 / T22):最近 30 天每天的调用数按五组堆叠(FlowBars 的
// 堆叠画法,和成交额历史同一种),每把 key 一行写套餐、限速、到期、最后使用、30 天调用数。
// 数据来自 GET /api/me/usage(本人的 key,主人只来自 session)。

const GROUPS: readonly ApiUsageGroup[] = [
  "signals",
  "market",
  "wallet",
  "data",
  "stream",
];

const GROUP_TEXT: Record<ApiUsageGroup, [string, string]> = {
  signals: ["信号", "Signals"],
  market: ["市场", "Markets"],
  wallet: ["钱包", "Wallets"],
  data: ["数据接口", "Data API"],
  stream: ["实时流", "Live stream"],
};

const SEG_CLASSES = GROUPS.map((g) => `api-use-seg api-use-seg--${g}`);

const SOURCE_TEXT: Record<UsagePlanSource, [string, string]> = {
  key: ["指定", "assigned"],
  grant: ["购买", "purchased"],
  member: ["会员折算", "from membership"],
};

const TICK_STEPS = [1, 2, 3, 5, 7, 10, 15] as const;

function dayStart(day: string): number {
  return Math.floor(Date.parse(`${day}T00:00:00Z`) / 1000);
}

export function ApiUsagePanel() {
  const { lang } = useLang();
  const zh = lang === "zh";
  const text = (pair: readonly [string, string]) => (zh ? pair[0] : pair[1]);
  const locale = zh ? "zh-CN" : "en-US";
  const [data, setData] = useState<MyUsage | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let alive = true;
    fetch("/api/me/usage", { cache: "no-store" })
      .then(async (r) => {
        const j = await r.json();
        if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
        if (alive) setData(j as MyUsage);
      })
      .catch(
        (e) => alive && setError(e instanceof Error ? e.message : String(e)),
      );
    return () => {
      alive = false;
    };
  }, []);

  if (error) {
    return (
      <div className="ds-card api-use">
        <p className="ds-hint">
          {text(["用量读取失败：", "Could not load usage: "])}
          {error}
        </p>
      </div>
    );
  }
  if (!data) return null;
  if (data.keys.length === 0) return null;

  const date = (sec: number) =>
    new Date(sec * 1000).toLocaleDateString(locale, {
      year: "numeric",
      month: "numeric",
      day: "numeric",
      timeZone: "UTC",
    });
  const shortDate = (sec: number) =>
    new Date(sec * 1000).toLocaleDateString(locale, {
      month: "numeric",
      day: "numeric",
      timeZone: "UTC",
    });
  const periods = data.days.map((d) => {
    const t0 = dayStart(d.day);
    return {
      t0,
      t1: t0 + 86400,
      buy: d.total,
      sell: null,
      stack: GROUPS.map((g) => d.groups[g]),
    };
  });
  const total = data.days.reduce((s, d) => s + d.total, 0);
  const tip = (i: number): ReactNode => {
    const d = data.days[i];
    return (
      <>
        <div className="lag-tip__value">
          {date(dayStart(d.day))} (UTC) · {count(d.total)}
        </div>
        {GROUPS.filter((g) => d.groups[g] > 0).map((g) => (
          <div key={g} className="ds-hint">
            {text(GROUP_TEXT[g])} {count(d.groups[g])}
          </div>
        ))}
      </>
    );
  };

  return (
    <div className="ds-card api-use">
      <h3 className="api-use__title">
        {text(["最近 30 天的调用", "Calls in the last 30 days"])}
        <span className="ds-hint"> · {count(total)}</span>
      </h3>
      <div className="vol-legend api-use__legend" aria-hidden>
        {GROUPS.map((g) => (
          <span key={g}>
            <span className={`api-use-swatch api-use-seg--${g}`} />
            {text(GROUP_TEXT[g])}
          </span>
        ))}
      </div>
      <FlowBars
        from={periods[0].t0}
        to={periods[periods.length - 1].t1}
        periods={periods}
        oneSided
        stackClasses={SEG_CLASSES}
        ariaLabel={
          zh
            ? `最近 30 天每天的 API 调用数，合计 ${count(total)}。用左右方向键逐天查看。`
            : `API calls per day over the last 30 days, ${count(total)} in all. Use the left and right arrow keys to step through days.`
        }
        axis={(v) => count(v)}
        tickSteps={TICK_STEPS}
        tickLabel={(i) => shortDate(periods[i].t0)}
        tip={tip}
      />
      <div className="api-use__table-wrap">
        <table className="api-use__table">
          <thead>
            <tr>
              <th>Key</th>
              <th>{text(["套餐", "Plan"])}</th>
              <th>{text(["限速", "Rate limit"])}</th>
              <th>{text(["到期", "Until"])}</th>
              <th>{text(["最后使用", "Last used"])}</th>
              <th className="num">{text(["30 天调用", "Calls, 30 d"])}</th>
            </tr>
          </thead>
          <tbody>
            {data.keys.map((k) => (
              <tr key={k.id}>
                <td>
                  <code className="doc-code">{k.label}</code>
                </td>
                <td>
                  {k.plan ? (
                    <>
                      {API_PLAN_LABEL[k.plan.id]}{" "}
                      {/* 自己领的 Free key 不是谁指定的,不写来源。 */}
                      {k.plan.id !== "free" && (
                        <span className="ds-hint">
                          ({text(SOURCE_TEXT[k.plan.source])})
                        </span>
                      )}
                    </>
                  ) : (
                    "—"
                  )}
                </td>
                <td>
                  {k.plan?.ratePerMin != null
                    ? zh
                      ? `每分钟 ${count(k.plan.ratePerMin)} 次`
                      : `${count(k.plan.ratePerMin)} / min`
                    : text(["按接口", "per endpoint"])}
                </td>
                <td>{k.plan?.until != null ? date(k.plan.until) : "—"}</td>
                <td>{k.lastUsedAt != null ? date(k.lastUsedAt) : "—"}</td>
                <td className="num">{count(k.calls30d)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="ds-hint">
        {text([
          "调用数每分钟写一次库，最近一分钟还没算进来；服务重启时最多少记一分钟。日期按 UTC。没有套餐的 key 没有总限速，按各接口原来的限流。",
          "Counts are written once a minute, so the last minute is not in yet, and a restart can lose at most one minute. Days are UTC. Keys without a plan have no overall rate limit; each endpoint keeps its own limit.",
        ])}
      </p>
    </div>
  );
}
