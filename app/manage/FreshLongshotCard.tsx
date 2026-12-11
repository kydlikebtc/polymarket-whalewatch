"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { FreshLongshotReport } from "../../lib/freshLongshots";
import { usdShort } from "../format";
import { SectionHead } from "./bits";
import {
  COHORT_LABEL,
  cohortCells,
  longshotHeadline,
  weeklyText,
  type Stacked,
} from "./freshLongshotView";
import { sectionView } from "./sectionGate";
import { authHeaders } from "./shared";

// 「阈值重推 → 信号健康度」里的「事件前异常押注回看」卡片(下一轮脑暴 W21,lib/freshLongshots.ts):
// 新钱包、短历史钱包大额押 20¢ 以下的结果,之后跳价、押中的有多常见、多准,和老钱包比。
// 只回看,不做实时点名:样例只列成交满 24 小时的,不进任何推送和公开页面。

const WRAP = { whiteSpace: "normal", minWidth: 200 } as const;
const day = (sec: number) =>
  new Date(sec * 1000).toISOString().slice(0, 16).replace("T", " ");
const cents = (p: number | null) =>
  p == null ? "—" : `${(p * 100).toFixed(1)}¢`;

function Stack({ v }: { v: Stacked }) {
  return (
    <div className="cell-stack">
      <span>{v.main}</span>
      {v.sub && <span className="ds-hint">{v.sub}</span>}
    </div>
  );
}

export default function FreshLongshotCard({ token }: { token: string }) {
  const [report, setReport] = useState<FreshLongshotReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);

  const load = useCallback(
    async (fresh = false) => {
      setBusy(true);
      try {
        const res = await fetch(
          `/api/admin/fresh-longshots${fresh ? "?fresh=1" : ""}`,
          { headers: authHeaders(token) },
        );
        const body = (await res.json()) as {
          report?: FreshLongshotReport;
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

  return (
    <section
      className="ds-card"
      style={{ padding: "var(--s-5)", marginBottom: "var(--s-5)" }}
    >
      <SectionHead
        title="事件前异常押注回看 · 新钱包押冷门以后"
        hint="最近 90 天本站记下的大额、聪明钱买入里，成交价 ≤ 20¢ 的。新钱包或短历史 = 这一笔时钱包第一笔活动不到 7 天，或者到现在一共只做过不超过 5 个市场。跳价 = 1 小时或 24 小时后比成交价高 15¢ 以上（只看成交满 24 小时的）；押中 = 市场结算了这一边赢，超额 = 押中率 − 平均成交价。区间按市场聚簇。只回看，不做实时点名，不进推送和公开页面。"
      />
      {view.kind === "loading" && <div className="ds-empty">正在回看…</div>}
      {view.kind === "error" && (
        <div className="ds-empty">加载失败：{view.message}</div>
      )}
      {ready && (
        <>
          <p style={{ margin: "0 0 var(--s-3)" }}>{longshotHeadline(ready)}</p>
          <div className="ds-table-wrap">
            <table className="ds-table ds-table--compact">
              <thead>
                <tr>
                  <th>钱包</th>
                  <th className="is-right">押注</th>
                  <th className="is-right">跳价</th>
                  <th className="is-right">押中</th>
                  <th className="is-right">平均成交价</th>
                  <th className="is-right">超额</th>
                </tr>
              </thead>
              <tbody>
                {(["fresh", "seasoned", "unknown"] as const).map((k) => {
                  const c = cohortCells(ready.cohorts[k]);
                  return (
                    <tr key={k}>
                      <td>{COHORT_LABEL[k]}</td>
                      <td className="is-right num" data-label="押注">
                        <Stack v={c.bets} />
                      </td>
                      <td className="is-right num" data-label="跳价">
                        <Stack v={c.jump} />
                      </td>
                      <td className="is-right num" data-label="押中">
                        <Stack v={c.win} />
                      </td>
                      <td className="is-right num" data-label="平均成交价">
                        {c.entry}
                      </td>
                      <td className="is-right num" data-label="超额">
                        {c.edge}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="ds-hint" style={{ marginTop: "var(--s-2)" }}>
            新钱包或短历史每周几笔（UTC 周一起，最近 12 周）：
            {weeklyText(ready)}
          </div>
          {ready.examples.length > 0 && (
            <>
              <div
                className="ds-label"
                style={{ margin: "var(--s-4) 0 var(--s-2)" }}
              >
                新钱包或短历史里跳了价或押中的（按金额，成交满 24 小时）
              </div>
              <div className="ds-table-wrap">
                <table className="ds-table ds-table--compact">
                  <thead>
                    <tr>
                      <th>市场 · 押的结果</th>
                      <th>成交（UTC）</th>
                      <th className="is-right">金额</th>
                      <th className="is-right">成交价 → 1 小时 / 24 小时</th>
                      <th>结算</th>
                      <th>钱包</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ready.examples.map((x) => (
                      <tr key={x.alertId}>
                        <td style={WRAP}>
                          {x.title}「{x.outcome}」
                        </td>
                        <td className="num" data-label="成交（UTC）">
                          {day(x.at)}
                        </td>
                        <td className="is-right num" data-label="金额">
                          {usdShort(x.usd)}
                        </td>
                        <td
                          className="is-right num"
                          data-label="成交价 → 1 小时 / 24 小时"
                        >
                          {cents(x.price)} → {cents(x.price1h)} /{" "}
                          {cents(x.price24h)}
                        </td>
                        <td data-label="结算">
                          {x.won == null ? "未结算" : x.won ? "押中" : "没中"}
                        </td>
                        <td className="num" data-label="钱包">
                          <a href={`/wallet/${x.wallet}`}>
                            {x.wallet.slice(0, 6)}…{x.wallet.slice(-4)}
                          </a>
                          <span className="ds-hint">
                            {x.ageDays != null ? ` · ${x.ageDays} 天` : ""}
                            {x.markets != null ? ` · ${x.markets} 个市场` : ""}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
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
