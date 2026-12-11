"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { interpolate } from "../../lib/i18n/core";
import type { SameEntityAdminResponse } from "../api/admin/same-entity/route";
import {
  evidenceText,
  groupKind,
  shortAddr,
  totalsText,
} from "../sameEntityView";
import { Tag } from "../ui";
import { SectionHead } from "./bits";
import {
  entityLedger,
  entityRunText,
  publicStateText,
} from "./sameEntityCardView";
import { sectionView } from "./sectionGate";
import { authHeaders } from "./shared";

// 「合单 · 研究读数」里的「疑似同一人」卡片（下一轮脑暴 W18，lib/sameEntity.ts）：把可能是同一个人的
// 钱包聚在一起，附线索，只是线索不是结论。钱包页显不显示是这里的开关，默认关。只读本地的表；入金的链上
// 读数由引擎每 10 分钟按节点预算补一批（lib/sameEntityChain.ts）。

/** 管理页只有中文：t 只做插值。 */
const zh = (s: string, v?: Record<string, string | number>) =>
  interpolate(s, v);
/** 列多少组。 */
const SHOW = 30;
const WRAP = { whiteSpace: "normal", minWidth: 220 } as const;
const LEFT = { textAlign: "left" } as const;

export default function SameEntityCard({ token }: { token: string }) {
  const [data, setData] = useState<SameEntityAdminResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const alive = useRef(true);

  const call = useCallback(
    async (init?: RequestInit) => {
      const res = await fetch("/api/admin/same-entity", {
        ...init,
        headers: { ...authHeaders(token), ...(init?.headers ?? {}) },
      });
      const body = (await res.json()) as Partial<SameEntityAdminResponse> & {
        error?: string;
      };
      if (!res.ok || !body.read)
        throw new Error(body.error ?? `HTTP ${res.status}`);
      return body as SameEntityAdminResponse;
    },
    [token],
  );

  const load = useCallback(async () => {
    try {
      const body = await call();
      if (!alive.current) return;
      setData(body);
      setError(null);
    } catch (e) {
      if (alive.current) setError(e instanceof Error ? e.message : String(e));
    }
  }, [call]);

  useEffect(() => {
    alive.current = true;
    void load();
    return () => {
      alive.current = false;
    };
  }, [load]);

  const flip = async () => {
    if (!data) return;
    const next = !data.public;
    if (
      next &&
      !window.confirm(
        "打开后，钱包页会显示这个钱包所在的组和线索（写明只是线索，不是结论），任何人都看得到。确定打开？",
      )
    )
      return;
    setBusy(true);
    setMsg(null);
    try {
      const body = await call({
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ public: next }),
      });
      if (!alive.current) return;
      setData(body);
      setMsg(next ? "已打开" : "已关掉");
    } catch (e) {
      if (alive.current)
        setMsg(`提交失败：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      if (alive.current) setBusy(false);
    }
  };

  const view = sectionView(data, error);
  const ready = view.kind === "ready" ? view.data : null;
  const shown = ready ? ready.read.clusters.slice(0, SHOW) : [];

  return (
    <section
      className="ds-card"
      style={{ padding: "var(--s-5)", marginBottom: "var(--s-5)" }}
    >
      <SectionHead
        title="疑似同一人"
        hint="把可能是同一个人的钱包聚在一起，附线索，只是线索不是结论。线索有两种：第一笔入金来自同一个普通地址；近 30 天同步出手至少 3 次、2 个市场（上面那张卡）。给超过 8 个钱包打过第一笔、或者发过 2,000 笔以上交易的地址当成服务（交易所、跨链桥、中继）剔掉；超过 12 个钱包的组不列。只有同步出手的组是弱线索。转出去向不用：提现走跨链合约，收款人不在 Polygon 上露面。不进告警、推送和战绩。"
      />
      {view.kind === "loading" && <div className="ds-empty">正在读…</div>}
      {view.kind === "error" && (
        <div className="ds-empty">加载失败：{view.message}</div>
      )}
      {ready && (
        <>
          <div className="filter-bar">
            <span className="ds-hint">{entityLedger(ready.read)}</span>
          </div>
          <div className="ds-hint" style={{ marginBottom: "var(--s-3)" }}>
            {entityRunText(ready.run, ready.rules.passCalls)}
          </div>
          <div className="manage-switch-grid">
            <div className="manage-switch" data-on={ready.public}>
              <div className="manage-switch__head">
                <span className="ds-label">钱包页显示「疑似同一人」</span>
                <Tag variant={ready.public ? "up" : "default"}>
                  {ready.public ? "开" : "关"}
                </Tag>
              </div>
              <div className="manage-switch__state">
                {publicStateText(ready.public)}
              </div>
              <div className="ds-hint">
                默认关。先在下面看几组的线索站不站得住，再决定要不要公开。
              </div>
              <div className="manage-switch__actions">
                <button className="ds-btn" disabled={busy} onClick={flip}>
                  {busy ? "提交中…" : ready.public ? "关掉" : "打开"}
                </button>
                {msg && <span className="ds-hint">{msg}</span>}
              </div>
            </div>
          </div>
          {shown.length === 0 ? (
            <div className="ds-empty" style={{ marginTop: "var(--s-3)" }}>
              还没有聚成组的钱包。链上读数刚开始补，或者近 30
              天的同步出手都不够格。
            </div>
          ) : (
            <div className="ds-table-wrap" style={{ marginTop: "var(--s-3)" }}>
              <table className="ds-table ds-table--compact">
                <thead>
                  <tr>
                    <th>组</th>
                    <th>钱包</th>
                    <th>线索</th>
                    <th>合计</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((c) => (
                    <tr key={c.wallets.join(",")}>
                      <td data-label="组">
                        <div className="cell-stack cell-stack--start">
                          <Tag variant={c.strong ? "warn" : "default"}>
                            {groupKind(c, zh)}
                          </Tag>
                          <span className="ds-hint">
                            {c.wallets.length} 个钱包
                          </span>
                        </div>
                      </td>
                      <td className="num" data-label="钱包">
                        <div className="cell-stack cell-stack--start">
                          {c.wallets.map((w) => (
                            <a key={w} href={`/wallet/${w}`}>
                              {shortAddr(w)}
                            </a>
                          ))}
                        </div>
                      </td>
                      <td style={WRAP} data-label="线索">
                        {/* 包一层：手机上一格折成 flex 的一行，几条线索要上下排、靠左。 */}
                        <div style={LEFT}>
                          {c.evidence.map((e, i) => {
                            const x = evidenceText(e, zh);
                            return (
                              <div
                                key={i}
                                style={{ marginBottom: "var(--s-2)" }}
                              >
                                <div>{x.head}</div>
                                {x.lines.map((l) => (
                                  <div key={l} className="ds-hint">
                                    {l}
                                  </div>
                                ))}
                              </div>
                            );
                          })}
                        </div>
                      </td>
                      <td style={WRAP} data-label="合计">
                        <span className="ds-hint" style={LEFT}>
                          {totalsText(c.totals, c.wallets.length, zh)}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {ready.read.clusters.length > SHOW ? (
                <div
                  className="ds-hint"
                  style={{ padding: "var(--s-2) var(--s-3)" }}
                >
                  一共 {ready.read.clusters.length} 组，只列前 {SHOW}{" "}
                  组（链上线索的在前）。
                </div>
              ) : null}
            </div>
          )}
        </>
      )}
    </section>
  );
}
