"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { OrderCompareReport } from "../../lib/discovery";
import { WalletLink } from "../ui";
import { SectionHead } from "./bits";
import { shortWallet } from "./gateBView";
import {
  CHANNEL_LABEL,
  CHANNEL_RULES,
  channelCells,
  discoveryCompareEmpty,
  discoveryCompareEmptyText,
  discoveryCompareLedger,
  discoveryCompareNote,
  fillOnlyLines,
} from "./orderCompareView";
import { sectionView } from "./sectionGate";
import { authHeaders } from "./shared";

// 「合单校准」分区的「发现通道:按单笔和按合单」卡片(拆单聚合 S25,P23):拆单、内幕两条通道按
// 单笔、按合单各判一次的并列读数,近 30 天每条通道三个数,外加「只有按单笔才过」的前 20 行。只读;
// 证据表和入池判定都不按这里改。

/** 一格里上下几行:包成一块,手机上折成卡片时整块靠在标签右边。 */
function Stack({
  lines,
  start = false,
}: {
  lines: readonly string[];
  start?: boolean;
}) {
  return (
    <span className={start ? "cell-stack cell-stack--start" : "cell-stack"}>
      {lines.map((line, i) =>
        i === 0 ? (
          <span key={i}>{line}</span>
        ) : (
          <span key={i} className="ds-hint">
            {line}
          </span>
        ),
      )}
    </span>
  );
}

export default function DiscoveryCompareCard({ token }: { token: string }) {
  const [report, setReport] = useState<OrderCompareReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const alive = useRef(true);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/discovery-compare", {
        headers: authHeaders(token),
      });
      const body = (await res.json()) as {
        report?: OrderCompareReport;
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

  const download = async () => {
    setActionMsg(null);
    try {
      const res = await fetch("/api/admin/discovery-compare?download=1", {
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
        )?.[1] ?? "discovery-compare.json";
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
  const empty = ready != null && discoveryCompareEmpty(ready);

  return (
    <section
      className="ds-card"
      style={{ padding: "var(--s-5)", marginBottom: "var(--s-5)" }}
    >
      <SectionHead
        title="发现通道：按单笔和按合单"
        hint="拆单、内幕两条通道在同一个窗口上按单笔、按合单各判一次的并列读数。只是记录：证据表和入池判定都不按这里改，按合单判过也不新增证据行。只读本地的并列读数，不调上游。"
      />
      <div className="filter-bar">
        <button
          className="ds-btn"
          disabled={report == null}
          title="两条通道的三个数和「只有按单笔才过」的前 20 行都在这份 JSON 里"
          onClick={() => void download()}
        >
          ↓ 下载报告 JSON
        </button>
        {ready && (
          <span className="ds-hint">{discoveryCompareLedger(ready)}</span>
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
        <div className="ds-empty">正在读发现通道的并列读数…</div>
      )}
      {view.kind === "error" && (
        <div className="ds-empty">加载失败：{view.message}</div>
      )}
      {ready && empty && (
        <div className="ds-empty">{discoveryCompareEmptyText()}</div>
      )}
      {ready && !empty && (
        <>
          <div className="ds-table-wrap">
            <table className="ds-table ds-table--compact">
              <thead>
                <tr>
                  <th>通道</th>
                  <th className="is-right">按单笔判过</th>
                  <th className="is-right">按合单判过</th>
                  <th className="is-right">两种都过</th>
                  <th className="is-right">只有按单笔</th>
                  <th className="is-right">只有按合单</th>
                </tr>
              </thead>
              <tbody>
                {ready.channels.map((c) => {
                  const cells = channelCells(c);
                  return (
                    <tr key={c.channel}>
                      <td className="cell-wrap" data-label="通道">
                        <Stack
                          start
                          lines={[
                            CHANNEL_LABEL[c.channel],
                            ...CHANNEL_RULES[c.channel],
                          ]}
                        />
                      </td>
                      <td className="is-right" data-label="按单笔判过">
                        {cells.byFill}
                      </td>
                      <td className="is-right" data-label="按合单判过">
                        {cells.byOrder}
                      </td>
                      <td className="is-right" data-label="两种都过">
                        {cells.both}
                      </td>
                      <td className="is-right" data-label="只有按单笔">
                        {cells.fillOnly}
                      </td>
                      <td className="is-right" data-label="只有按合单">
                        {cells.orderOnly}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {ready.fillOnly.length > 0 && (
            <div className="ds-table-wrap" style={{ marginTop: "var(--s-4)" }}>
              <div className="card-bar">
                <span className="ds-label">只有按单笔才过</span>
                <span className="ds-hint">
                  笔数比张数多得最多的在前，最多 20 行
                </span>
              </div>
              <table className="ds-table ds-table--compact">
                <thead>
                  <tr>
                    <th>钱包</th>
                    <th>通道</th>
                    <th>市场</th>
                    <th className="is-right">笔数 → 张数</th>
                    <th className="is-right">平均金额</th>
                  </tr>
                </thead>
                <tbody>
                  {ready.fillOnly.map((r) => {
                    const l = fillOnlyLines(r);
                    return (
                      <tr key={`${r.address}:${r.channel}:${r.conditionId}`}>
                        <td data-label="钱包">
                          <WalletLink address={r.address}>
                            {shortWallet(r.address)}
                          </WalletLink>
                        </td>
                        <td data-label="通道">{CHANNEL_LABEL[r.channel]}</td>
                        <td className="cell-wrap" data-label="市场">
                          <Stack
                            start
                            lines={[
                              r.title ?? r.conditionId,
                              ...(r.outcome ? [r.outcome] : []),
                            ]}
                          />
                        </td>
                        <td className="is-right" data-label="笔数 → 张数">
                          {l.shape}
                        </td>
                        <td className="is-right" data-label="平均金额">
                          {l.avg}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          <div className="note-strip">{discoveryCompareNote(ready)}</div>
        </>
      )}
    </section>
  );
}
