"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { HedgeSample } from "../../lib/hedgeLegs";
import { Tag } from "../ui";
import { usdShort } from "../format";
import { SectionHead } from "./bits";
import { legParts, pushStateText, sampleSummary } from "./hedgeTagView";
import { sectionView } from "./sectionGate";
import { authHeaders } from "./shared";

// 「推送管道 → Telegram」里的「对冲腿」卡片(下一轮脑暴 W20,lib/hedgeLegs.ts):一笔大额买入,同一个
// 钱包之前已经押了反向腿,就标「可能是对冲腿」。/alerts 页一直标;Telegram 大额提醒加不加这一行是这里的
// 开关,默认关。抽查只读本地库。

interface Payload {
  push: boolean;
  sampleSize: number;
  sample: HedgeSample;
}

const stamp = (sec: number) =>
  new Date(sec * 1000).toISOString().slice(5, 16).replace("T", " ");
// 市场名和反向腿可能很长:这两格换行,不撑出横向滚动。
const WRAP = { whiteSpace: "normal", minWidth: 200 } as const;
const short = (w: string) => `${w.slice(0, 6)}…${w.slice(-4)}`;

export default function HedgeTagCard({ token }: { token: string }) {
  const [data, setData] = useState<Payload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const alive = useRef(true);

  const call = useCallback(
    async (init?: RequestInit) => {
      const res = await fetch("/api/admin/hedge-tag", {
        ...init,
        headers: { ...authHeaders(token), ...(init?.headers ?? {}) },
      });
      const body = (await res.json()) as Partial<Payload> & {
        error?: string;
      };
      if (!res.ok || !body.sample)
        throw new Error(body.error ?? `HTTP ${res.status}`);
      return body as Payload;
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
    const next = !data.push;
    setBusy(true);
    setMsg(null);
    try {
      const body = await call({
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ push: next }),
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

  return (
    <section
      className="ds-card"
      style={{ padding: "var(--s-5)", marginBottom: "var(--s-5)" }}
    >
      <SectionHead
        title="对冲腿 · 大额买入前已经押了反向腿"
        hint="反向腿只认两种：同一市场的另一边；同一个互斥事件（负风险盘）里别的选项的 Yes。看这笔之前 7 天本站记下的大额、聪明钱买入，和聪明钱池现在的持仓；反向腿至少 $1,000。只展示，不改评分、战绩，不拦推送。"
      />
      {view.kind === "loading" && <div className="ds-empty">正在抽查…</div>}
      {view.kind === "error" && (
        <div className="ds-empty">加载失败：{view.message}</div>
      )}
      {ready && (
        <>
          <div className="manage-switch-grid">
            <div className="manage-switch" data-on={ready.push}>
              <div className="manage-switch__head">
                <span className="ds-label">
                  Telegram 大额提醒加「可能是对冲腿」
                </span>
                <Tag variant={ready.push ? "up" : "default"}>
                  {ready.push ? "开" : "关"}
                </Tag>
              </div>
              <div className="manage-switch__state">
                {pushStateText(ready.push)}
              </div>
              <div className="ds-hint">
                默认关。打开前先看下面的抽查：标得太多（比如一大半）说明这一行对读者没有区分度。
              </div>
              <div className="manage-switch__actions">
                <button className="ds-btn" disabled={busy} onClick={flip}>
                  {busy ? "提交中…" : ready.push ? "关掉这一行" : "打开这一行"}
                </button>
                {msg && <span className="ds-hint">{msg}</span>}
              </div>
            </div>
          </div>
          <div className="ds-hint" style={{ marginTop: "var(--s-3)" }}>
            {sampleSummary(ready.sample)}
          </div>
          {ready.sample.examples.length > 0 && (
            <div className="ds-table-wrap" style={{ marginTop: "var(--s-2)" }}>
              <table className="ds-table ds-table--compact">
                <thead>
                  <tr>
                    <th>这笔买入</th>
                    <th>时间（UTC）</th>
                    <th>钱包</th>
                    <th className="is-right">金额</th>
                    <th>反向腿</th>
                  </tr>
                </thead>
                <tbody>
                  {ready.sample.examples.map((x) => {
                    const leg = legParts(x.leg);
                    return (
                      <tr key={x.alertId}>
                        <td style={WRAP}>
                          {x.title}「{x.outcome}」
                        </td>
                        <td className="num" data-label="时间（UTC）">
                          {stamp(x.at)}
                        </td>
                        <td className="num" data-label="钱包">
                          <a href={`/wallet/${x.wallet}`}>{short(x.wallet)}</a>
                        </td>
                        <td className="is-right num" data-label="金额">
                          {usdShort(x.usd)}
                        </td>
                        <td style={WRAP} data-label="反向腿">
                          <div className="cell-stack cell-stack--start">
                            <span>{leg.where}</span>
                            <span className="ds-hint">{leg.how}</span>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </section>
  );
}
