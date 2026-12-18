"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { LadderAlertStatus } from "../../lib/ladderAlerts";
import { Tag } from "../ui";
import { SectionHead } from "./bits";
import { authHeaders } from "./shared";

// 「阈值重推 → 信号健康度」里的「阶梯倒挂提醒」卡（Y12，T35，lib/ladderAlerts.ts）：站点开关
// （config ladder_alerts，默认关）、开着提醒的用户、每 10 分钟那一轮上一次的结果。

export default function LadderAlertCard({ token }: { token: string }) {
  const [data, setData] = useState<LadderAlertStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const alive = useRef(true);

  const call = useCallback(
    async (body?: { open: boolean }) => {
      setBusy(true);
      setMsg(null);
      try {
        const res = await fetch("/api/admin/ladder-alerts", {
          method: body ? "POST" : "GET",
          headers: body
            ? { ...authHeaders(token), "content-type": "application/json" }
            : authHeaders(token),
          body: body ? JSON.stringify(body) : undefined,
        });
        const j = (await res.json()) as LadderAlertStatus & { error?: string };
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
      id="ladder-alerts"
      className="ds-card"
      style={{ padding: "var(--s-5)", marginBottom: "var(--s-5)" }}
    >
      <SectionHead
        title="阶梯倒挂提醒"
        hint="付费用户在个人页「监控规则」里可以开这条提醒：门槛阶梯里出现盘口倒挂、扣掉两边吃单手续费后每股差额超过他设的值（默认 1¢）就通知，同一条阶梯 3 小时内只通知一次。随收益循环每 10 分钟判断一轮，只读本站的阶梯读数（/yield 的阶梯倒挂表），零上游。"
      />
      {!data && !error && <div className="ds-empty">正在读取…</div>}
      {!data && error && <div className="ds-empty">加载失败：{error}</div>}
      {data && (
        <div className="manage-switch-grid">
          <div className="manage-switch" data-on={data.open}>
            <div className="manage-switch__head">
              <span className="ds-label">开放阶梯倒挂提醒</span>
              <Tag variant={data.open ? "up" : "default"}>
                {data.open ? "开" : "关"}
              </Tag>
            </div>
            <div className="manage-switch__state">
              开着提醒的 {data.users} 人（{data.rules} 条规则）。
            </div>
            <div className="ds-hint">
              {run
                ? `上一轮 ${new Date(run.at * 1000).toLocaleString("zh-CN", { hour12: false })}：${run.skipped === "switch_off" ? "开关关着，没跑" : run.skipped === "no_reading" ? "30 分钟内没有阶梯读数，没判断" : `${run.ladders} 条门槛阶梯、${run.rules} 条规则，超过门槛 ${run.over} 次（冷却中 ${run.cooled}），发出 ${run.notices} 条`}。`
                : "还没跑过。"}
              默认关。关着时那一轮不跑，用户也不能新开这条提醒（已经开着的保留设置，不再发，已排队的也不发）。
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
