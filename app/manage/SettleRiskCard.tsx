"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { SettleRiskBacktest } from "../../lib/settleRisk";
import { Tag } from "../ui";
import { SectionHead } from "./bits";
import { authHeaders } from "./shared";
import {
  settleRiskBaseLine,
  settleRiskRunLine,
  settleRiskTierRow,
} from "./settleRiskView";

// 「阈值重推 → 信号健康度」里的「结算风险分回看」卡（Y24，T12，lib/settleRisk.ts）：打过分、现在已经
// 结算的市场，最后一次打分时在哪一档、后来有没有出事；三档各自的出事比例和全体基准。下面是公开开关
// （config settle_risk_public，默认关）：关着时市场卡和跟单结论里都没有这个分数。

interface Payload {
  backtest: SettleRiskBacktest;
  gate: { verdict: "ready" | "wait" | "thin"; text: string };
  public: boolean;
}

const STALE_AFTER_SEC = 90 * 60;

export default function SettleRiskCard({ token }: { token: string }) {
  const [data, setData] = useState<Payload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const alive = useRef(true);

  const load = useCallback(
    async (fresh = false) => {
      setBusy(true);
      try {
        const res = await fetch(
          `/api/admin/settle-risk${fresh ? "?fresh=1" : ""}`,
          { headers: authHeaders(token) },
        );
        const body = (await res.json()) as Partial<Payload> & {
          error?: string;
        };
        if (!alive.current) return;
        if (!res.ok || !body.backtest || !body.gate || body.public == null) {
          setError(body.error ?? `HTTP ${res.status}`);
          return;
        }
        setData({
          backtest: body.backtest,
          gate: body.gate,
          public: body.public,
        });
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

  const flip = async () => {
    if (!data) return;
    const next = !data.public;
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch("/api/admin/settle-risk", {
        method: "POST",
        headers: { ...authHeaders(token), "content-type": "application/json" },
        body: JSON.stringify({ public: next }),
      });
      const body = (await res.json()) as { public?: boolean; error?: string };
      if (!res.ok || body.public == null)
        throw new Error(body.error ?? `HTTP ${res.status}`);
      if (!alive.current) return;
      setData({ ...data, public: body.public });
      setMsg(body.public ? "已打开" : "已关掉");
    } catch (e) {
      if (alive.current)
        setMsg(`提交失败：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      if (alive.current) setBusy(false);
    }
  };

  const nowSec = Math.floor(Date.now() / 1000);
  const run = data
    ? settleRiskRunLine(data.backtest.run, nowSec, STALE_AFTER_SEC)
    : null;

  return (
    <section
      id="settle-risk"
      className="ds-card"
      style={{ padding: "var(--s-5)", marginBottom: "var(--s-5)" }}
    >
      <SectionHead
        title="结算风险分回看（低 / 中 / 高）"
        hint="未平仓量前 500 的市场每 30 分钟按五个因素打分：规则澄清次数、是否正在被质疑（是就直接高）、同品类历史被质疑比例、离结束时间多近、现价下方 5¢ 内的买盘相对持有人中位数有多厚。合计 0–1 低、2–3 中、4 以上高。回看：已结算的市场，结算前一天最后一次打分在哪一档，后来有没有出事（结算被质疑、结算前 24 小时内贴了说明、≥ 90¢ 的一边输了）。出事的不到 30 个写样本不足。"
      />
      {!data && !error && <div className="ds-empty">正在读取…</div>}
      {!data && error && <div className="ds-empty">加载失败：{error}</div>}
      {data && run && (
        <>
          <p
            style={{
              margin: "0 0 var(--s-3)",
              ...(run.stale ? { color: "var(--ww-down)" } : {}),
            }}
          >
            {run.text}
          </p>
          <div className="ds-table-wrap">
            <table className="ds-table ds-table--compact">
              <thead>
                <tr>
                  <th>档位</th>
                  <th className="is-right">回看市场</th>
                  <th className="is-right">出事</th>
                  <th className="is-right">出事比例</th>
                  <th className="is-right">现在</th>
                </tr>
              </thead>
              <tbody>
                {data.backtest.tiers.map((t) => {
                  const c = settleRiskTierRow(t);
                  return (
                    <tr key={t.tier}>
                      <td>{c.label}</td>
                      <td className="is-right num" data-label="回看市场">
                        {c.markets}
                      </td>
                      <td className="is-right num" data-label="出事">
                        {c.troubled}
                      </td>
                      <td className="is-right num" data-label="出事比例">
                        {c.rate}
                      </td>
                      <td className="is-right num" data-label="现在">
                        {data.backtest.current[t.tier].toLocaleString("en-US")}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="ds-hint" style={{ marginTop: "var(--s-2)" }}>
            {settleRiskBaseLine(data.backtest)}
          </div>
          <div
            className="manage-switch-grid"
            style={{ marginTop: "var(--s-4)" }}
          >
            <div className="manage-switch" data-on={data.public}>
              <div className="manage-switch__head">
                <span className="ds-label">公开结算风险分</span>
                <Tag variant={data.public ? "up" : "default"}>
                  {data.public ? "开" : "关"}
                </Tag>
              </div>
              <div className="manage-switch__state">{data.gate.text}</div>
              <div className="ds-hint">
                默认关。打开后市场卡的读数条多一格「结算风险」，跟单结论把高风险市场判成「别追」。打开的条件：出事的市场满
                30 个，高档出事比例至少是基准的两倍（每日运维自检会报这一条）。
              </div>
              <div className="manage-switch__actions">
                <button className="ds-btn" disabled={busy} onClick={flip}>
                  {busy ? "提交中…" : data.public ? "关掉" : "打开"}
                </button>
                <button
                  className="ds-btn"
                  disabled={busy}
                  onClick={() => void load(true)}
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
