"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { LiveEdgeReport } from "../../lib/liveEdge";
import { usdShort } from "../format";
import { SectionHead } from "./bits";
import {
  liveEdgeCells,
  liveEdgeHeadline,
  sportsStatusLine,
} from "./liveEdgeView";
import { sectionView } from "./sectionGate";
import { authHeaders } from "./shared";

// 「阈值重推 → 信号健康度」里的「赛中快手」回看卡（Y14 / T39，lib/liveEdge.ts）：比分变化后 30 秒内下大单多的钱包
// 准不准。比分流官方说明仅供参考、可能延迟：只回看，不做实时点名，不进任何推送和公开页面。

function Stack({ v }: { v: { main: string; sub: string } }) {
  return (
    <div className="cell-stack">
      <span>{v.main}</span>
      {v.sub && <span className="ds-hint">{v.sub}</span>}
    </div>
  );
}

export default function LiveEdgeCard({ token }: { token: string }) {
  const [report, setReport] = useState<LiveEdgeReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);

  const load = useCallback(
    async (fresh = false) => {
      setBusy(true);
      try {
        const res = await fetch(
          `/api/admin/live-edge${fresh ? "?fresh=1" : ""}`,
          { headers: authHeaders(token) },
        );
        const body = (await res.json()) as {
          report?: LiveEdgeReport;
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
      } finally {
        if (alive.current) setBusy(false);
      }
    },
    [token],
  );

  useEffect(() => {
    alive.current = true;
    void load();
    return () => {
      alive.current = false;
    };
  }, [load]);

  const view = sectionView(report, error);
  const ready = view.kind === "ready" ? view.data : null;
  const nowSec = Math.floor(Date.now() / 1000);

  return (
    <section
      id="live-edge"
      className="ds-card"
      style={{ padding: "var(--s-5)", marginBottom: "var(--s-5)" }}
    >
      <SectionHead
        title="赛中快手 · 比分变化后马上下大单的钱包"
        hint="最近 30 天（比分只留 30 天）录到比分的比赛里，本站记下的大额、聪明钱成交，在一次比分变化之后 30 秒内的算「比分变化后」。这类成交不少于 10 笔的钱包列出来：押中率和市场当时给的胜率（买 = 成交价，卖 = 1 − 成交价）比，差值是超额；区间按市场聚簇，不到 20 个市场写样本不足。比分来自 Polymarket 的比分推送，官方说明仅供参考、可能延迟或有误：只回看，不做实时点名，不进推送和公开页面。"
      />
      {view.kind === "loading" && <div className="ds-empty">正在回看…</div>}
      {view.kind === "error" && (
        <div className="ds-empty">加载失败：{view.message}</div>
      )}
      {ready && (
        <>
          <p style={{ margin: "0 0 var(--s-2)" }}>{liveEdgeHeadline(ready)}</p>
          <p className="ds-hint" style={{ margin: "0 0 var(--s-3)" }}>
            {sportsStatusLine(ready.status, nowSec)}
          </p>
          <div className="ds-table-wrap">
            <table className="ds-table ds-table--compact">
              <thead>
                <tr>
                  <th>钱包</th>
                  <th className="is-right">比分变化后的大单</th>
                  <th className="is-right">押中</th>
                  <th className="is-right">市场给的胜率</th>
                  <th className="is-right">超额</th>
                  <th>结论</th>
                </tr>
              </thead>
              <tbody>
                {[
                  { key: "all", label: "全部「比分变化后」", s: ready.tagged },
                  {
                    key: "fast",
                    label: `列出的钱包合起来（${ready.fastWallets} 个）`,
                    s: ready.fast,
                  },
                ].map((row) => {
                  const c = liveEdgeCells(row.s);
                  return (
                    <tr key={row.key}>
                      <td>{row.label}</td>
                      <td
                        className="is-right num"
                        data-label="比分变化后的大单"
                      >
                        <Stack v={c.trades} />
                      </td>
                      <td className="is-right num" data-label="押中">
                        <Stack v={c.win} />
                      </td>
                      <td className="is-right num" data-label="市场给的胜率">
                        {c.implied}
                      </td>
                      <td className="is-right num" data-label="超额">
                        {c.edge}
                      </td>
                      <td data-label="结论">{c.verdict}</td>
                    </tr>
                  );
                })}
                {ready.wallets.map((w) => {
                  const c = liveEdgeCells(w);
                  return (
                    <tr key={w.wallet}>
                      <td className="num">
                        <a href={`/wallet/${w.wallet}`}>
                          {w.wallet.slice(0, 6)}…{w.wallet.slice(-4)}
                        </a>
                        <span className="ds-hint">
                          {` · 这些比赛里大单 ${w.allTrades} 笔 · ${usdShort(w.usd)}`}
                        </span>
                      </td>
                      <td
                        className="is-right num"
                        data-label="比分变化后的大单"
                      >
                        <Stack v={c.trades} />
                      </td>
                      <td className="is-right num" data-label="押中">
                        <Stack v={c.win} />
                      </td>
                      <td className="is-right num" data-label="市场给的胜率">
                        {c.implied}
                      </td>
                      <td className="is-right num" data-label="超额">
                        {c.edge}
                      </td>
                      <td data-label="结论">{c.verdict}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {ready.fastWallets > ready.wallets.length && (
            <div className="ds-hint" style={{ marginTop: "var(--s-2)" }}>
              只列这类大单最多的 {ready.wallets.length} 个钱包。
            </div>
          )}
          <div style={{ marginTop: "var(--s-3)" }}>
            <button
              className="ds-btn"
              disabled={busy}
              onClick={() => void load(true)}
            >
              {busy ? "正在重算…" : "重算一次"}
            </button>
            <span className="ds-hint" style={{ marginLeft: "var(--s-2)" }}>
              平时记 10 分钟。
            </span>
          </div>
        </>
      )}
    </section>
  );
}
