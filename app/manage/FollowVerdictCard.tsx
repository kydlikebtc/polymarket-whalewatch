"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { VerdictRecord } from "../../lib/followVerdict";
import { SectionHead } from "./bits";
import {
  bucketText,
  invertedLine,
  thresholdLine,
  verdictRow,
} from "./followVerdictView";
import { sectionView } from "./sectionGate";
import { authHeaders } from "./shared";

// 「阈值重推 → 信号健康度」里的「结论战绩」卡（跟单结论 Y21，T9，lib/followVerdict.ts）：四种结论各自
// 的样本、胜率，和在记录的卖一价买入、拿到结算的平均回报（按市场聚簇的区间）。「别追」比「可跟」赚得
// 多就直接标出来。结论只在 /alerts 显示，不进推送和战绩页。

export default function FollowVerdictCard({ token }: { token: string }) {
  const [record, setRecord] = useState<VerdictRecord | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);

  const load = useCallback(
    async (fresh = false) => {
      setBusy(true);
      try {
        const res = await fetch(
          `/api/admin/follow-verdict${fresh ? "?fresh=1" : ""}`,
          { headers: authHeaders(token) },
        );
        const body = (await res.json()) as {
          record?: VerdictRecord;
          error?: string;
        };
        if (!alive.current) return;
        if (!res.ok || !body.record) {
          setError(body.error ?? `HTTP ${res.status}`);
          return;
        }
        setRecord(body.record);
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

  const view = sectionView(record, error);
  const ready = view.kind === "ready" ? view.data : null;
  const inverted = ready ? invertedLine(ready) : null;

  return (
    <section
      id="follow-verdict"
      className="ds-card"
      style={{ padding: "var(--s-5)", marginBottom: "var(--s-5)" }}
    >
      <SectionHead
        title="结论战绩 · 跟单参考（可跟 / 贵了 / 别追）"
        hint="大额、聪明钱买入提醒入库后不久读一次卖一价，按规则下结论（/alerts 每行的「跟单参考」）。结算后按「在记录的卖一价买入、拿到结算」算每 1 美元回报，扣吃单费；不评的也记。胜率只算结算价不是 0.5 的。区间按市场聚簇；不到 30 个市场写样本不足。只是读数，不进推送、战绩页和对外接口。"
      />
      {view.kind === "loading" && <div className="ds-empty">正在读取…</div>}
      {view.kind === "error" && (
        <div className="ds-empty">加载失败：{view.message}</div>
      )}
      {ready && (
        <>
          <p style={{ margin: "0 0 var(--s-3)" }}>{thresholdLine(ready)}</p>
          {inverted && (
            <div
              className="ds-callout ds-callout--warn"
              style={{ marginBottom: "var(--s-3)" }}
            >
              {inverted}
            </div>
          )}
          <div className="ds-table-wrap">
            <table className="ds-table ds-table--compact">
              <thead>
                <tr>
                  <th>结论</th>
                  <th className="is-right">下过</th>
                  <th className="is-right">已结算</th>
                  <th className="is-right">胜率</th>
                  <th className="is-right">平均回报</th>
                </tr>
              </thead>
              <tbody>
                {ready.groups.map((g) => {
                  const c = verdictRow(g);
                  return (
                    <tr key={g.verdict}>
                      <td>{c.label}</td>
                      <td className="is-right num" data-label="下过">
                        {c.total}
                      </td>
                      <td className="is-right num" data-label="已结算">
                        {c.settled}
                      </td>
                      <td className="is-right num" data-label="胜率">
                        {c.win}
                      </td>
                      <td className="is-right num" data-label="平均回报">
                        <div className="cell-stack">
                          <span>{c.ret}</span>
                          {c.sub && <span className="ds-hint">{c.sub}</span>}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {ready.thresholds && (
            <div className="ds-hint" style={{ marginTop: "var(--s-2)" }}>
              推导依据（追价 = 5 分钟后的价 − 鲸鱼价，「5 分钟后跟」每 1
              美元净回报）：
              {ready.thresholds.buckets.map(bucketText).join("；")}
            </div>
          )}
          <div style={{ marginTop: "var(--s-3)" }}>
            <button
              className="ds-btn"
              disabled={busy}
              onClick={() => void load(true)}
            >
              {busy ? "读取中…" : "重新读取"}
            </button>
          </div>
        </>
      )}
    </section>
  );
}
