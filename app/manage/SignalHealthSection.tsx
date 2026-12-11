"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Bucket, SignalHealthReport } from "../../lib/signalHealth";
import { Tag } from "../ui";
import { SectionHead } from "./bits";
import { sectionView } from "./sectionGate";
import { authHeaders, timeText } from "./shared";
import {
  belowLines,
  bucketExcessText,
  centsText,
  excessRateText,
  headline,
  hitText,
  priceLabel,
  priceOutside,
  sizeLabel,
  sizeOutside,
  suggestionLines,
  typeLabel,
  VERDICT_TEXT,
  verdictTone,
  zText,
} from "./signalHealthView";

// 「阈值重推 → 信号健康度」(下一轮脑暴 W8,2026-12-11,lib/signalHealth.ts)。上面一张表:每类告警
// 近 30 天按成交价调整的命中和 1 小时 markout,和前 90 天比,掉到基线以下标红(引擎每 6 小时判一次,
// 同时给运维出口推通知)。下面「阈值建议」:大额告警近 90 天按单笔金额、按价格分档,只建议,不改配置。

function BucketTable({
  title,
  rows,
  label,
  outside,
}: {
  title: string;
  rows: Bucket[];
  label: (b: Bucket) => string;
  /** 整档已经在现在的门槛外面(门槛提高以前留下的告警):不算建议,只标一下。 */
  outside?: (b: Bucket) => boolean;
}) {
  if (rows.length === 0) return null;
  return (
    <div className="ds-table-wrap" style={{ marginBottom: "var(--s-3)" }}>
      <table className="ds-table ds-table--compact">
        <thead>
          <tr>
            <th>{title}</th>
            <th className="is-right">已结算</th>
            <th className="is-right">每条超额</th>
            <th className="is-right">1 小时 markout</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((b) => (
            <tr key={`${b.lo}`}>
              <td>
                {label(b)}
                {b.weak ? (
                  <>
                    {" "}
                    <Tag variant="down">显著为负</Tag>
                  </>
                ) : null}
                {outside?.(b) ? (
                  <>
                    {" "}
                    <span className="faint">现门槛外</span>
                  </>
                ) : null}
              </td>
              <td className="is-right" data-label="已结算">
                {b.n}
              </td>
              <td className="is-right" data-label="每条超额">
                {bucketExcessText(b)}
              </td>
              <td className="is-right" data-label="1 小时 markout">
                {centsText(b.markout)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function SignalHealthSection({ token }: { token: string }) {
  const [report, setReport] = useState<SignalHealthReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const alive = useRef(true);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/signal-health", {
        headers: authHeaders(token),
      });
      const body = (await res.json()) as {
        report?: SignalHealthReport;
        error?: string;
      };
      if (!alive.current) return;
      if (!res.ok || !body.report) {
        setError(body.error ?? `HTTP ${res.status}`);
        return;
      }
      setReport(body.report);
      setError(null);
    } catch (e) {
      if (alive.current) setError(e instanceof Error ? e.message : String(e));
    }
  }, [token]);

  useEffect(() => {
    alive.current = true;
    void load();
    return () => {
      alive.current = false;
    };
  }, [load]);

  const view = sectionView(report, error);

  return (
    <>
      <section
        id="signal-health"
        className="ds-card"
        style={{ padding: "var(--s-5)", marginBottom: "var(--s-5)" }}
      >
        <SectionHead
          title="🩺 信号健康度"
          hint="每类告警近 30 天按成交价调整的命中（和推送页脚同一个算法）和 1 小时 markout，跟它自己前 90 天比。比市场同价位预期差出 2 倍运气尺度、或者比前 90 天低出 2 倍标准误就标红，引擎每 6 小时判一次，掉下去和恢复各给运维出口推一条。"
        />
        {view.kind === "loading" && (
          <div className="ds-empty">正在读取信号健康度…</div>
        )}
        {view.kind === "error" && (
          <div className="ds-empty">加载失败：{view.message}</div>
        )}
        {view.kind === "ready" && (
          <>
            <p
              style={{ margin: "0 0 var(--s-4)", lineHeight: "var(--lh-snug)" }}
            >
              <b>{headline(view.data)}</b>
            </p>
            {belowLines(view.data).length > 0 ? (
              <ul style={{ margin: "0 0 var(--s-4)", paddingLeft: "1.2em" }}>
                {belowLines(view.data).map((l) => (
                  <li key={l} style={{ lineHeight: "var(--lh-snug)" }}>
                    {l}
                  </li>
                ))}
              </ul>
            ) : null}
            <div className="ds-table-wrap">
              <table className="ds-table ds-table--compact">
                <thead>
                  <tr>
                    <th>告警类型</th>
                    <th>判定</th>
                    <th className="is-right">近 30 天命中</th>
                    <th className="is-right">每条超额</th>
                    <th className="is-right">前 90 天每条超额</th>
                    <th className="is-right">1 小时 markout</th>
                    <th className="is-right">前 90 天 markout</th>
                  </tr>
                </thead>
                <tbody>
                  {view.data.health.map((h) => {
                    const tone = verdictTone(h.verdict);
                    const since = view.data.state[h.type]?.since ?? null;
                    return (
                      <tr key={h.type}>
                        <td>{typeLabel(h.type)}</td>
                        <td className="cell-wrap" data-label="判定">
                          <div>
                            {tone === "bad" ? (
                              <Tag variant="down">
                                {VERDICT_TEXT[h.verdict]}
                              </Tag>
                            ) : tone === "ok" ? (
                              <Tag>{VERDICT_TEXT[h.verdict]}</Tag>
                            ) : (
                              <span className="faint">
                                {VERDICT_TEXT[h.verdict]}
                              </span>
                            )}
                            {since != null && h.verdict === "below" ? (
                              <div className="ds-hint">
                                从 {timeText(since)} 起
                              </div>
                            ) : null}
                          </div>
                        </td>
                        <td className="is-right" data-label="近 30 天命中">
                          <div>
                            {hitText(h.current)}
                            <div className="ds-hint">{zText(h.current)}</div>
                          </div>
                        </td>
                        <td className="is-right" data-label="每条超额">
                          {excessRateText(h.current)}
                        </td>
                        <td className="is-right" data-label="前 90 天每条超额">
                          <div>
                            {excessRateText(h.baseline)}
                            <div className="ds-hint">
                              {h.baseline.settled} 条
                            </div>
                          </div>
                        </td>
                        <td className="is-right" data-label="1 小时 markout">
                          <div>
                            {centsText(h.current.markout)}
                            <div className="ds-hint">
                              {h.current.markoutN} 条
                            </div>
                          </div>
                        </td>
                        <td className="is-right" data-label="前 90 天 markout">
                          <div>
                            {centsText(h.baseline.markout)}
                            <div className="ds-hint">
                              {h.baseline.markoutN} 条
                            </div>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="note-strip">
              <div>
                超额 = 命中数 − 市场同价位预期（买入按成交价、卖出按 1 −
                成交价），共识的升级提醒并成一条；运气尺度是「市场定价是对的」时命中数的标准差。markout
                是告警后 1
                小时的价减告警时的价，按方向（买入看涨、卖出看跌），单位 ¢。
              </div>
              <div>
                {view.data.run
                  ? `引擎上一次判定 ${timeText(view.data.run.at)}，每 6 小时一次；这张表是打开页面时现算的。`
                  : "引擎还没判过（启动 15 分钟后第一次）；这张表是打开页面时现算的。"}
              </div>
            </div>
          </>
        )}
      </section>

      {view.kind === "ready" && (
        <section
          id="threshold-suggestion"
          className="ds-card"
          style={{ padding: "var(--s-5)", marginBottom: "var(--s-5)" }}
        >
          <SectionHead
            title="🎚 阈值建议"
            hint={`大额告警近 ${view.data.suggestion.days} 天已结算的 ${view.data.suggestion.settled} 条，按单笔金额、按价格分档。只建议，不改配置：要改去「下游管线 → Telegram」的提醒规则。`}
          />
          <ul style={{ margin: "0 0 var(--s-4)", paddingLeft: "1.2em" }}>
            {suggestionLines(view.data.suggestion).map((l) => (
              <li key={l} style={{ lineHeight: "var(--lh-snug)" }}>
                {l}
              </li>
            ))}
          </ul>
          <BucketTable
            title="单笔金额"
            rows={view.data.suggestion.size}
            label={sizeLabel}
            outside={(b) => sizeOutside(view.data.suggestion, b)}
          />
          <BucketTable
            title="成交价"
            rows={view.data.suggestion.price}
            label={priceLabel}
            outside={(b) => priceOutside(view.data.suggestion, b)}
          />
          <div className="note-strip">
            <div>
              显著为负 = 至少 30 条已结算、超额 ≤ −2
              倍运气尺度。只在最低的几档、价格两头显著为负时建议改门槛；分档本身就是多重比较，一档刚好过线时先多看一周。
            </div>
          </div>
        </section>
      )}
    </>
  );
}
