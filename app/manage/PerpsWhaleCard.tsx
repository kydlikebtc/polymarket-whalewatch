"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { PerpsWhaleAdminView } from "../api/admin/perps-whale/route";
import { Tag } from "../ui";
import { SectionHead } from "./bits";
import { authHeaders } from "./shared";

// 「阈值重推 → 信号健康度」里的「永续大户动作推送」卡（Y8，T30，lib/perps/whaleAlerts.ts、falseCheck.ts）：
// 站点开关（config perps_whale_alerts，默认关）、开着提醒的用户、上一轮的结果，以及关口 P2 的误报核对。

const OUTCOME: Record<string, string> = {
  false: "误报",
  ok: "属实",
  failed: "读失败",
  skipped: "放弃",
};
const time = (sec: number) =>
  new Date(sec * 1000).toLocaleString("zh-CN", { hour12: false });
const usd = (n: number | null) =>
  n == null ? "—" : `$${Math.round(n).toLocaleString("en-US")}`;
const short = (a: string) =>
  a.length > 12 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a;

export default function PerpsWhaleCard({ token }: { token: string }) {
  const [data, setData] = useState<PerpsWhaleAdminView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const alive = useRef(true);

  const call = useCallback(
    async (body?: { open: boolean }) => {
      setBusy(true);
      setMsg(null);
      try {
        const res = await fetch("/api/admin/perps-whale", {
          method: body ? "POST" : "GET",
          headers: body
            ? { ...authHeaders(token), "content-type": "application/json" }
            : authHeaders(token),
          body: body ? JSON.stringify(body) : undefined,
        });
        const j = (await res.json()) as PerpsWhaleAdminView & {
          error?: string;
        };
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
  const p2 = data?.p2;
  const rate =
    p2?.rate == null ? "—" : `${(Math.round(p2.rate * 1000) / 10).toFixed(1)}%`;
  return (
    <section
      id="perps-whale"
      className="ds-card"
      style={{ padding: "var(--s-5)", marginBottom: "var(--s-5)" }}
    >
      <SectionHead
        title="永续大户动作推送"
        hint="永续大户的开仓、加仓、减仓、平仓、反手（每 5 分钟两轮仓位比出来）推给三处：个人页「监控规则」里开了提醒的付费用户、勾了「永续大户动作」的 Telegram 目标、建了这一类路由的 Discord 频道（频道只发每轮 ≥ $250k 的前 10 条）。关口 P2 先核对平仓事件靠不靠得住。"
      />
      {!data && !error && <div className="ds-empty">正在读取…</div>}
      {!data && error && <div className="ds-empty">加载失败：{error}</div>}
      {data && p2 && (
        <div className="manage-switch-grid">
          <div className="manage-switch" data-on={data.open}>
            <div className="manage-switch__head">
              <span className="ds-label">开放永续大户动作推送</span>
              <Tag variant={data.open ? "up" : "default"}>
                {data.open ? "开" : "关"}
              </Tag>
            </div>
            <div className="manage-switch__state">
              开着提醒的 {data.users} 人（{data.rules} 条规则）。
              {data.onAt ? `最近一次打开于 ${time(data.onAt)}。` : ""}
            </div>
            <div className="ds-hint">
              {run
                ? `上一轮 ${time(run.at)}：${run.skipped === "switch_off" ? "开关关着，只把游标挪到最新" : run.skipped === "first" ? "第一次跑，只记下游标" : run.skipped === "no_events" ? "没有新事件" : `${run.events} 条事件、${run.rules} 条规则，命中 ${run.matched}（超过一人一轮 10 条丢掉 ${run.capped}），发出 ${run.notices} 条；Telegram ${run.channelEvents ? `${run.channelEvents} 条合成一条（${run.telegram === "sent" ? "已发" : run.telegram === "failed" ? "发送失败" : "没有目标"}）` : "没有够格的"}`}。`
                : "还没跑过。"}
              默认关。关着时不发任何永续内容，打开后也不补发之前的事件；关掉以后已经排队的也不再发。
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
          <div className="manage-switch" data-on={p2.verdict === "ready"}>
            <div className="manage-switch__head">
              <span className="ds-label">关口 P2：平仓误报核对</span>
              <Tag
                variant={
                  p2.verdict === "ready"
                    ? "up"
                    : p2.verdict === "high"
                      ? "down"
                      : "default"
                }
              >
                {p2.verdict === "ready"
                  ? "可以开"
                  : p2.verdict === "high"
                    ? "误报偏多"
                    : "样本不够"}
              </Tag>
            </div>
            <div className="manage-switch__state">
              近 7 天核对 {p2.samples}/{p2.minSamples} 个，误报{" "}
              {p2.falsePositives} 个，误报率 {rate}（门槛低于 {p2.maxRate * 100}
              %）。
            </div>
            <div className="ds-hint">
              每轮新出的平仓事件随机抽最多 2 个、每小时最多 20 个，10
              分钟后重读这个账户：同一品种同方向还持有就是误报。读失败{" "}
              {p2.failed} 个、预算不够放弃 {p2.skipped} 个，都不进分母；还在等的{" "}
              {p2.pending} 个。读账户和钱包页共用每分钟 30 次，这一分钟已用{" "}
              {data.portfolioUsedThisMinute} 次，核对只用前 20 次。
            </div>
            {p2.recent.length > 0 && (
              <table className="ds-table ds-table--compact">
                <thead>
                  <tr>
                    <th>平仓时刻</th>
                    <th>品种</th>
                    <th>账户</th>
                    <th>名义价值</th>
                    <th>结果</th>
                  </tr>
                </thead>
                <tbody>
                  {p2.recent.map((r) => (
                    <tr key={`${r.closeTs}-${r.symbol}-${r.account}`}>
                      <td>{time(r.closeTs)}</td>
                      <td>
                        {r.symbol} {r.side === "short" ? "空头" : "多头"}
                      </td>
                      <td>{short(r.account)}</td>
                      <td>{usd(r.notional)}</td>
                      <td>{r.outcome ? OUTCOME[r.outcome] : "等核对"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
