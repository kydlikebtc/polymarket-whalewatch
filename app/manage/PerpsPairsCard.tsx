"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { PerpsPairsAdminView } from "../api/admin/perps-pairs/route";
import { Tag } from "../ui";
import { SectionHead } from "./bits";
import { authHeaders } from "./shared";

// 「阈值重推 → 信号健康度」里的「预测盘和永续配对」卡（Y11，T33，lib/perps/pairs.ts）：
// 关键词规则配出来的和手工加的配对、手工删掉的、以及永续大户地址和预测盘钱包的重合数（只报数，不下结论）。

type Op = "add" | "remove" | "reset";

const KIND: Record<string, string> = {
  crypto: "加密",
  macro: "宏观",
  preipo: "Pre-IPO",
};
const pct = (n: number, d: number) =>
  d > 0 ? `${(Math.round((n / d) * 1000) / 10).toFixed(1)}%` : "—";

export default function PerpsPairsCard({ token }: { token: string }) {
  const [data, setData] = useState<PerpsPairsAdminView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [eventSlug, setEventSlug] = useState("");
  const [perpSlug, setPerpSlug] = useState("");
  const alive = useRef(true);

  const call = useCallback(
    async (body?: { op: Op; eventSlug: string; perpSlug: string }) => {
      setBusy(true);
      setMsg(null);
      try {
        const res = await fetch("/api/admin/perps-pairs", {
          method: body ? "POST" : "GET",
          headers: body
            ? { ...authHeaders(token), "content-type": "application/json" }
            : authHeaders(token),
          body: body ? JSON.stringify(body) : undefined,
        });
        const j = (await res.json()) as PerpsPairsAdminView & {
          error?: string;
        };
        if (!alive.current) return;
        if (!res.ok || !Array.isArray(j.pairs))
          throw new Error(j.error ?? `HTTP ${res.status}`);
        setData(j);
        setError(null);
        if (body)
          setMsg(
            body.op === "add"
              ? "已加上（两边都在库里才会显示）"
              : body.op === "remove"
                ? "已删掉"
                : "已撤销手工记录",
          );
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

  const r = data?.research;
  const manual = data
    ? [
        ...data.override.add.map((p) => ({ ...p, op: "加" })),
        ...data.override.remove.map((p) => ({ ...p, op: "删" })),
      ]
    : [];
  return (
    <section
      id="perps-pairs"
      className="ds-card"
      style={{ padding: "var(--s-5)", marginBottom: "var(--s-5)" }}
    >
      <SectionHead
        title="预测盘和永续配对"
        hint="预测盘事件和同一标的的永续互相挂链接：事件页显示「同一标的的永续」，永续品种页显示「相关的预测盘事件」。配对先按关键词规则（BTC/ETH/SOL、原油、黄金、标普、Pre-IPO 公司名），这里可以手工加、删。"
      />
      {!data && !error && <div className="ds-empty">正在读取…</div>}
      {!data && error && <div className="ds-empty">加载失败：{error}</div>}
      {data && r && (
        <>
          <div className="manage-switch-grid">
            <div className="manage-switch">
              <div className="manage-switch__head">
                <span className="ds-label">地址重合（调研）</span>
                <Tag>只报数</Tag>
              </div>
              <div className="manage-switch__state">
                永续大户账户 {r.perpsAccounts} 个，其中在预测盘钱包表里的{" "}
                {r.inWallets} 个（{pct(r.inWallets, r.perpsAccounts)}
                ），在聪明钱池里的 {r.inPool} 个（
                {pct(r.inPool, r.perpsAccounts)}）。
              </div>
              <div className="ds-hint">
                永续账户取最新一轮仓位和最近一天的周盈亏榜；预测盘钱包表共{" "}
                {r.walletsTotal} 个，聪明钱池共 {r.poolTotal}{" "}
                个。地址相同不等于同一个人（预测盘用的是代理钱包），这里不下结论，只看数够不够做后续。
              </div>
            </div>
            <div className="manage-switch">
              <div className="manage-switch__head">
                <span className="ds-label">手工加一对</span>
              </div>
              <div className="pair-admin-form">
                <input
                  className="ds-input"
                  placeholder="预测盘事件 slug"
                  value={eventSlug}
                  onChange={(e) => setEventSlug(e.target.value.trim())}
                />
                <input
                  className="ds-input"
                  placeholder="永续品种 slug（如 btc-usd）"
                  value={perpSlug}
                  onChange={(e) => setPerpSlug(e.target.value.trim())}
                />
              </div>
              <div className="manage-switch__actions">
                <button
                  className="ds-btn"
                  disabled={busy || !eventSlug || !perpSlug}
                  onClick={() => void call({ op: "add", eventSlug, perpSlug })}
                >
                  {busy ? "提交中…" : "加上"}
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
          <h4
            className="ds-label"
            style={{ margin: "var(--s-4) 0 var(--s-2)" }}
          >
            当前配对 {data.pairs.length} 对
          </h4>
          {data.pairs.length === 0 ? (
            <div className="ds-empty">
              还没有配对：库里的预测盘事件没有一个对得上永续品种。
            </div>
          ) : (
            <table className="ds-table ds-table--compact">
              <thead>
                <tr>
                  <th>预测盘事件</th>
                  <th>永续品种</th>
                  <th>来源</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {data.pairs.map((p) => (
                  <tr key={`${p.eventSlug}|${p.perpSlug}`}>
                    <td>
                      <a href={`/event/${encodeURIComponent(p.eventSlug)}`}>
                        {p.eventTitle}
                      </a>
                    </td>
                    <td>
                      <a href={`/perps/${encodeURIComponent(p.perpSlug)}`}>
                        {p.perpDisplay}
                      </a>
                    </td>
                    <td>
                      {p.source === "manual"
                        ? "手工"
                        : `规则 · ${p.kind ? KIND[p.kind] : ""}`}
                    </td>
                    <td>
                      <button
                        className="ds-btn ds-btn--sm"
                        disabled={busy}
                        onClick={() =>
                          void call({
                            op: "remove",
                            eventSlug: p.eventSlug,
                            perpSlug: p.perpSlug,
                          })
                        }
                      >
                        删
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {manual.length > 0 && (
            <>
              <h4
                className="ds-label"
                style={{ margin: "var(--s-4) 0 var(--s-2)" }}
              >
                手工记录 {manual.length} 条
              </h4>
              <table className="ds-table ds-table--compact">
                <thead>
                  <tr>
                    <th>动作</th>
                    <th>预测盘事件 slug</th>
                    <th>永续品种 slug</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {manual.map((p) => (
                    <tr key={`${p.op}|${p.eventSlug}|${p.perpSlug}`}>
                      <td>{p.op}</td>
                      <td>{p.eventSlug}</td>
                      <td>{p.perpSlug}</td>
                      <td>
                        <button
                          className="ds-btn ds-btn--sm"
                          disabled={busy}
                          onClick={() =>
                            void call({
                              op: "reset",
                              eventSlug: p.eventSlug,
                              perpSlug: p.perpSlug,
                            })
                          }
                        >
                          撤销
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
        </>
      )}
    </section>
  );
}
