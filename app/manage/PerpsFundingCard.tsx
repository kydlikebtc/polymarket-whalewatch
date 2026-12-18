"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { PerpsFundingStatus } from "../../lib/perps/funding";
import { Tag } from "../ui";
import { SectionHead } from "./bits";
import { authHeaders } from "./shared";

// 「阈值重推 → 信号健康度」里的「永续资金费率提醒」卡（Y7，T28，lib/perps/funding.ts）：站点开关
// （config perps_funding_alerts，默认关）、开着提醒的用户、每小时那一轮上一次的结果。

export default function PerpsFundingCard({ token }: { token: string }) {
  const [data, setData] = useState<PerpsFundingStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const alive = useRef(true);

  const call = useCallback(
    async (body?: { open: boolean }) => {
      setBusy(true);
      setMsg(null);
      try {
        const res = await fetch("/api/admin/perps-funding", {
          method: body ? "POST" : "GET",
          headers: body
            ? { ...authHeaders(token), "content-type": "application/json" }
            : authHeaders(token),
          body: body ? JSON.stringify(body) : undefined,
        });
        const j = (await res.json()) as PerpsFundingStatus & { error?: string };
        if (!alive.current) return;
        if (!res.ok || j.open == null)
          throw new Error(j.error ?? `HTTP ${res.status}`);
        setData(j);
        setError(null);
        if (body) setMsg(j.open ? "已打开" : "已关掉");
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

  const run = data?.lastRun;
  return (
    <section
      id="perps-funding"
      className="ds-card"
      style={{ padding: "var(--s-5)", marginBottom: "var(--s-5)" }}
    >
      <SectionHead
        title="永续资金费率提醒"
        hint="付费用户在个人页「监控规则」里可以开这条提醒：某个永续品种每期资金费率的绝对值超过他设的门槛（默认 0.05%，可以只看几个品种）就通知，同一品种 6 小时内只通知一次。每小时判断一轮，只读本站的永续行情，零上游。"
      />
      {!data && !error && <div className="ds-empty">正在读取…</div>}
      {!data && error && <div className="ds-empty">加载失败：{error}</div>}
      {data && (
        <div className="manage-switch-grid">
          <div className="manage-switch" data-on={data.open}>
            <div className="manage-switch__head">
              <span className="ds-label">开放永续资金费率提醒</span>
              <Tag variant={data.open ? "up" : "default"}>
                {data.open ? "开" : "关"}
              </Tag>
            </div>
            <div className="manage-switch__state">
              开着提醒的 {data.users} 人（{data.rules} 条规则）。
            </div>
            <div className="ds-hint">
              {run
                ? `上一轮 ${new Date(run.at * 1000).toLocaleString("zh-CN", { hour12: false })}：${run.skipped === "switch_off" ? "开关关着，没跑" : run.skipped === "stale" ? "永续行情 15 分钟没更新，没判断" : `${run.instruments} 个品种、${run.rules} 条规则，超过门槛 ${run.over} 次（冷却中 ${run.cooled}），发出 ${run.notices} 条`}。`
                : "还没跑过。"}
              默认关。关着时每小时那一轮不跑，用户也不能新开这条提醒（已经开着的保留设置，不再发）。
            </div>
            <div className="manage-switch__actions">
              <button
                className="ds-btn"
                disabled={busy}
                onClick={() => void call({ open: !data.open })}
              >
                {busy ? "提交中…" : data.open ? "关掉" : "打开"}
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
      )}
    </section>
  );
}
