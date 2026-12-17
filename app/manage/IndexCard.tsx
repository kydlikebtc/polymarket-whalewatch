"use client";

import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import type { IndexStatus } from "../../lib/indices";
import { INDEX_BY_ID } from "../../lib/indexLabels";
import { Tag } from "../ui";
import { SectionHead } from "./bits";
import { indexCursorText, indexValueText } from "./indexView";
import { authHeaders } from "./shared";

// 「阈值重推 → 信号健康度」里的「指数」卡（Y27，T16，lib/indices.ts）：四个指数各自定稿到哪天、最近 14 天的
// 全站值（没有行的天写「—」）、已定稿的天数，和「新钱包押冷门数」的公开开关（config index_fresh_public，默认关）。

export default function IndexCard({ token }: { token: string }) {
  const [data, setData] = useState<IndexStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const alive = useRef(true);

  const call = useCallback(
    async (body?: { open: boolean }) => {
      setBusy(true);
      setMsg(null);
      try {
        const res = await fetch("/api/admin/indices", {
          method: body ? "POST" : "GET",
          headers: body
            ? { ...authHeaders(token), "content-type": "application/json" }
            : authHeaders(token),
          body: body ? JSON.stringify(body) : undefined,
        });
        const j = (await res.json()) as IndexStatus & { error?: string };
        if (!alive.current) return;
        if (!res.ok || !Array.isArray(j.lines))
          throw new Error(j.error ?? `HTTP ${res.status}`);
        setData(j);
        setError(null);
        if (body) setMsg(j.freshPublic ? "已公开" : "已收回");
      } catch (e) {
        if (alive.current) {
          const text = e instanceof Error ? e.message : String(e);
          if (body) setMsg(`提交失败：${text}`);
          else setError(text);
        }
      } finally {
        if (alive.current) setBusy(false);
      }
    },
    [token],
  );

  useEffect(() => {
    alive.current = true;
    void call();
    return () => {
      alive.current = false;
    };
  }, [call]);

  return (
    <section
      id="indices"
      className="ds-card"
      style={{ padding: "var(--s-5)", marginBottom: "var(--s-5)" }}
    >
      <SectionHead
        title="指数（每天定稿）"
        hint="四个指数每个 UTC 日定稿一次，之后不改：聪明钱买入占比、鲸鱼净流入、结算清零额（下限，第二天 08:10 定稿）、新钱包押冷门数。读不到的那天没有行，不是 0。首次运行从数据最早的那天回填。"
      />
      {!data && !error && <div className="ds-empty">正在读取…</div>}
      {!data && error && <div className="ds-empty">加载失败：{error}</div>}
      {data && (
        <>
          <div className="ds-table-wrap">
            <table className="ds-table ds-table--compact">
              <thead>
                <tr>
                  <th>指数</th>
                  <th>定稿到</th>
                  <th className="is-right">已定稿</th>
                  <th className="is-right">最近一天</th>
                  <th>最近 14 天</th>
                </tr>
              </thead>
              <tbody>
                {data.lines.map((l) => {
                  const def = INDEX_BY_ID.get(l.id)!;
                  const last = l.recent[l.recent.length - 1];
                  return (
                    <tr key={l.id}>
                      <td>{l.name}</td>
                      <td data-label="定稿到">
                        {indexCursorText(l.cursor, l.lastFreezable)}
                      </td>
                      <td className="is-right num" data-label="已定稿">
                        {l.rows} 天
                      </td>
                      <td className="is-right num" data-label="最近一天">
                        {indexValueText(def, last?.value ?? null)}
                      </td>
                      <td className="num" data-label="最近 14 天">
                        <span style={{ whiteSpace: "normal" }}>
                          {l.recent.map((d, i) => (
                            <Fragment key={d.day}>
                              {i > 0 ? " · " : ""}
                              <span style={{ whiteSpace: "nowrap" }}>
                                {indexValueText(
                                  { ...def, compact: true },
                                  d.value,
                                )}
                              </span>
                            </Fragment>
                          ))}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div
            className="manage-switch-grid"
            style={{ marginTop: "var(--s-4)" }}
          >
            <div className="manage-switch" data-on={data.freshPublic}>
              <div className="manage-switch__head">
                <span className="ds-label">公开「新钱包押冷门数」</span>
                <Tag variant={data.freshPublic ? "up" : "default"}>
                  {data.freshPublic ? "开" : "关"}
                </Tag>
              </div>
              <div className="ds-hint">
                默认关。关着时这个指数照常定稿，只在这里看；打开后才出现在指数页、站点地图和数据接口里。
              </div>
              <div className="manage-switch__actions">
                <button
                  className="ds-btn"
                  disabled={busy}
                  onClick={() => void call({ open: !data.freshPublic })}
                >
                  {busy ? "提交中…" : data.freshPublic ? "收回" : "公开"}
                </button>
                <button
                  className="ds-btn"
                  disabled={busy}
                  onClick={() => void call()}
                >
                  重新读取
                </button>
                {msg && <span className="ds-hint">{msg}</span>}
              </div>
            </div>
          </div>
        </>
      )}
    </section>
  );
}
