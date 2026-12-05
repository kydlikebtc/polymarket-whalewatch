"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { FollowReport } from "../../lib/orders/followReport";
import { Foldable, SectionHead } from "./bits";
import { pct } from "./orderCalibrationView";
import {
  delayCost,
  followEmptyText,
  followHeadline,
  followLedgerText,
  followRetText,
  isEmptyFollow,
  minuteNotice,
  ppText,
  pricedLines,
  retentionGroupLabel,
  retentionLines,
  tierHitLines,
  tierLabel,
  tierSourceText,
  wholeBatchLines,
} from "./orderFollowView";
import { sectionView } from "./sectionGate";
import { authHeaders } from "./shared";

// 「合单校准」分区的「可跟性」卡片（拆单聚合 S8）：晚 1、5、15 分钟跟还剩多少。读 alerts 和
// alert_outcomes 现算，只读，不改任何已发布的数字。

const dash = <span className="faint">—</span>;

/** 一格里上下几行：包成一块，手机上折成卡片时整块靠在标签右边，不被拆成几列。 */
function Stack({
  lines,
  hintFrom = 1,
  start = false,
}: {
  lines: readonly string[];
  hintFrom?: number;
  /** 左对齐的列（文字列）用；数字列靠右。 */
  start?: boolean;
}) {
  return (
    <span className={start ? "cell-stack cell-stack--start" : "cell-stack"}>
      {lines.map((line, i) => (
        <span key={i} className={i >= hintFrom ? "ds-hint" : undefined}>
          {line}
        </span>
      ))}
    </span>
  );
}

export default function OrderFollowCard({ token }: { token: string }) {
  const [report, setReport] = useState<FollowReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const alive = useRef(true);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/order-follow", {
        headers: authHeaders(token),
      });
      const body = (await res.json()) as {
        report?: FollowReport;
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

  // 两份报告各一个下载按钮：这张卡的（价格历史上的价）和看到消息时跟单的（拆单聚合 S26：合单推送首发时
  // 读到的卖一价，带逐条明细；/record 的面板只给汇总）。
  const download = async (path: string, fallback: string) => {
    setActionMsg(null);
    try {
      const res = await fetch(`${path}?download=1`, {
        headers: authHeaders(token),
      });
      if (!res.ok) {
        const body = (await res.json()) as { error?: string };
        setActionMsg(body.error ?? `HTTP ${res.status}`);
        return;
      }
      const blob = await res.blob();
      const name =
        (res.headers.get("content-disposition") ?? "").match(
          /filename="([^"]+)"/,
        )?.[1] ?? fallback;
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = name;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setActionMsg(e instanceof Error ? e.message : String(e));
    }
  };

  const view = sectionView(report, error);
  const ready = view.kind === "ready" ? view.data : null;
  const empty = ready != null && isEmptyFollow(ready);
  const notice = ready && !empty ? minuteNotice(ready) : null;
  const min = ready?.rules.minSample ?? 0;
  const stale = ready ? Math.round(ready.rules.staleRetention * 100) : 50;

  return (
    <>
      <section
        className="ds-card"
        style={{ padding: "var(--s-5)", marginBottom: "var(--s-5)" }}
      >
        <SectionHead
          title="可跟性"
          hint="晚 1、5、15 分钟跟，还剩多少：每条买入的大额提醒按各个延迟的价格买入，结算后的命中率和每 1 美元的回报，和同一批按鲸鱼成交价买入的比。只读本地的提醒和回填好的价格，不调上游，不改任何已发布的数字。"
        />
        <div className="filter-bar">
          <button
            className="ds-btn"
            disabled={report == null}
            title="七个延迟档、保留率分组的全部读数和口径都在这份 JSON 里"
            onClick={() =>
              void download("/api/admin/order-follow", "order-follow.json")
            }
          >
            ↓ 下载报告 JSON
          </button>
          <button
            className="ds-btn"
            title="看到消息时跟单：合单推送首发时读到的卖一价加上结算结果，四组读数、读数覆盖率、逐条明细和口径都在这份 JSON 里（/record 的面板只给汇总）"
            onClick={() =>
              void download(
                "/api/admin/orders/follow-live",
                "order-follow-live.json",
              )
            }
          >
            ↓ 下载看到消息时跟单 JSON
          </button>
          {ready && !empty && (
            <span className="ds-hint">{followLedgerText(ready)}</span>
          )}
        </div>
        {actionMsg && (
          <div
            className="ds-callout ds-callout--warn"
            style={{ marginBottom: "var(--s-3)" }}
          >
            {actionMsg}
          </div>
        )}

        {view.kind === "loading" && (
          <div className="ds-empty">正在算可跟性…</div>
        )}
        {view.kind === "error" && (
          <div className="ds-empty">加载失败：{view.message}</div>
        )}
        {ready && empty && (
          <div className="ds-empty">{followEmptyText(ready)}</div>
        )}
        {ready && !empty && (
          <>
            <p
              style={{ margin: "0 0 var(--s-4)", lineHeight: "var(--lh-snug)" }}
            >
              <b>{followHeadline(ready)}</b>
            </p>
            {notice && (
              <div
                className="ds-callout ds-callout--warn"
                style={{ marginBottom: "var(--s-4)" }}
              >
                {notice}
              </div>
            )}

            <div className="ds-table-wrap">
              <table className="ds-table ds-table--compact">
                <thead>
                  <tr>
                    <th>买入价</th>
                    <th className="is-right">有价格的提醒</th>
                    <th className="is-right">命中率</th>
                    <th className="is-right">每 $1 回报</th>
                    <th className="is-right">同一批按鲸鱼价</th>
                    <th className="is-right">晚跟的代价</th>
                    <th className="is-right">保留率中位数</th>
                  </tr>
                </thead>
                <tbody>
                  {ready.tiers.map((t) => {
                    const hit = tierHitLines(t, min);
                    const ret = followRetText(t.atTier);
                    const whole = wholeBatchLines(t);
                    const cost = ppText(delayCost(t));
                    return (
                      <tr key={t.key}>
                        <td>
                          <Stack
                            start
                            lines={[tierLabel(t), tierSourceText(t, ready)]}
                          />
                        </td>
                        <td className="is-right" data-label="有价格的提醒">
                          <Stack lines={pricedLines(t)} />
                        </td>
                        <td className="is-right" data-label="命中率">
                          <Stack lines={[hit.main, ...hit.lines]} />
                        </td>
                        <td className="is-right" data-label="每 $1 回报">
                          {ret ?? dash}
                        </td>
                        <td className="is-right" data-label="同一批按鲸鱼价">
                          {whole ? <Stack lines={whole} /> : dash}
                        </td>
                        <td className="is-right" data-label="晚跟的代价">
                          {cost ?? dash}
                        </td>
                        <td className="is-right" data-label="保留率中位数">
                          {pct(t.medianRetention) ?? dash}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="ds-table-wrap" style={{ marginTop: "var(--s-4)" }}>
              <table className="ds-table ds-table--compact">
                <thead>
                  <tr>
                    <th>回报保留率</th>
                    {(ready.tiers[1]?.retention ?? []).map((g) => (
                      <th key={g.key} className="is-right">
                        {retentionGroupLabel(g.key)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {ready.tiers
                    .filter((t) => t.retention != null)
                    .map((t) => (
                      <tr key={t.key}>
                        <td>{tierLabel(t)}</td>
                        {(t.retention ?? []).map((g) => {
                          const lines = retentionLines(g, min);
                          const label = retentionGroupLabel(g.key);
                          return (
                            <td
                              key={g.key}
                              className="is-right"
                              data-label={label}
                            >
                              {lines ? <Stack lines={lines} /> : dash}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
            <div className="note-strip">
              {`每 1 美元的回报 = 结算价 ÷ 买入价 − 1，不含手续费；「晚跟的代价」是这一档的平均回报减去同一批提醒按鲸鱼成交价买入的。价格历史上的价不是卖一价，真去买还要多付半个价差，所以每一档都偏乐观。那一刻市场已经停止交易的提醒不算进那一档；1 小时、24 小时两档里比赛盘多半已经收盘，只当参考。保留率是若中时每 1 美元的净赚还剩几成，低于 ${stale}% 的就是合单推送里会标「已跑远」的那种；分布按有价格的全部提醒算，各组的命中率和回报只算已结算的。分出输赢的不到 ${min} 条写「样本不足」，不给命中率和回报。「—」是没有读数，不是 0。`}
            </div>
          </>
        )}
      </section>

      {ready && !empty && (
        <section
          className="ds-card"
          style={{ overflow: "hidden", marginBottom: "var(--s-5)" }}
        >
          <Foldable
            storageKey="manageOrderFollowRules"
            title="可跟性的口径（事先定好，不按结果改）"
            summary="读哪些提醒、每一档的价格从哪来、命中和回报怎么算、保留率怎么分组"
            flush
          >
            <ol
              style={{
                margin: 0,
                padding: "var(--s-4) var(--s-4) var(--s-4) 2.4em",
                lineHeight: "var(--lh-note)",
              }}
            >
              {ready.declarations.map((d) => (
                <li key={d} style={{ marginBottom: "var(--s-2)" }}>
                  {d}
                </li>
              ))}
            </ol>
          </Foldable>
        </section>
      )}
    </>
  );
}
