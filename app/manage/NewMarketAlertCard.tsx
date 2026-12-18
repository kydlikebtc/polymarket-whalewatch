"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { NewMarketAdminView } from "../api/admin/new-market-alerts/route";
import { Tag } from "../ui";
import { SectionHead } from "./bits";
import { authHeaders } from "./shared";

// 「阈值重推 → 信号健康度」里的「新盘雷达」卡（Y13，T36，lib/newMarkets.ts、lib/newMarketAlerts.ts）：新盘 WebSocket
// 连接的状态（引擎每分钟写一次）、「新盘首批大单」提醒的站点开关（config new_market_alerts，默认关）、开着提醒的用户、
// 每 5 分钟那一轮上一次的结果。

export default function NewMarketAlertCard({ token }: { token: string }) {
  const [data, setData] = useState<NewMarketAdminView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const alive = useRef(true);

  const call = useCallback(
    async (body?: { open: boolean }) => {
      setBusy(true);
      setMsg(null);
      try {
        const res = await fetch("/api/admin/new-market-alerts", {
          method: body ? "POST" : "GET",
          headers: body
            ? { ...authHeaders(token), "content-type": "application/json" }
            : authHeaders(token),
          body: body ? JSON.stringify(body) : undefined,
        });
        const j = (await res.json()) as NewMarketAdminView & { error?: string };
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
      id="new-markets"
      className="ds-card"
      style={{ padding: "var(--s-5)", marginBottom: "var(--s-5)" }}
    >
      <SectionHead
        title="新盘雷达"
        hint="引擎单独开一条市场 WebSocket（打开扩展事件）：new_market 记进新盘表并跟一小时价格，market_resolved 让结算进度和结算清零早一点跑。这条连接失败不影响成交采集；环境变量 NEW_MARKETS_WS=0 关掉它。付费用户在个人页「监控规则」里可以开「新盘首批大单」提醒：新盘上线 24 小时内出现够他门槛（默认 $10,000）的大单就通知，同一个新盘一次，每 5 分钟看一轮，零上游。"
      />
      {!data && !error && <div className="ds-empty">正在读取…</div>}
      {!data && error && <div className="ds-empty">加载失败：{error}</div>}
      {data && <FeedLine feed={data.feed} nowSec={data.nowSec} />}
      {data && (
        <div className="manage-switch-grid">
          <div className="manage-switch" data-on={data.open}>
            <div className="manage-switch__head">
              <span className="ds-label">开放新盘首批大单提醒</span>
              <Tag variant={data.open ? "up" : "default"}>
                {data.open ? "开" : "关"}
              </Tag>
            </div>
            <div className="manage-switch__state">
              开着提醒的 {data.users} 人（{data.rules} 条规则）。
            </div>
            <div className="ds-hint">
              {run
                ? `上一轮 ${new Date(run.at * 1000).toLocaleString("zh-CN", { hour12: false })}：${run.skipped === "switch_off" ? "开关关着，只挪了游标" : run.skipped === "first_run" ? "第一次跑，只挪了游标" : `看了 ${run.scanned} 条新告警，落在新盘上的 ${run.hits} 笔，${run.rules} 条规则，发出 ${run.notices} 条`}。`
                : "还没跑过。"}
              默认关。关着时只挪游标（打开后不补发之前的），用户也不能新开这条提醒（已经开着的保留设置，不再发，已排队的也不发）。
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

function FeedLine({
  feed,
  nowSec,
}: {
  feed: NewMarketAdminView["feed"];
  nowSec: number;
}) {
  if (!feed)
    return (
      <p className="ds-hint">
        连接：引擎没开这条连接（还没写过状态；或设了 NEW_MARKETS_WS=0）。
      </p>
    );
  const stale = nowSec - feed.at > 300;
  const ago = (ms: number | null) => {
    if (ms == null) return "没有";
    const s = Math.max(0, Math.round(nowSec - ms / 1000));
    return s < 120
      ? `${s} 秒前`
      : s < 7200
        ? `${Math.round(s / 60)} 分钟前`
        : `${Math.round(s / 3600)} 小时前`;
  };
  return (
    <p className="ds-hint" style={{ marginBottom: "var(--s-4)" }}>
      连接：
      <Tag variant={stale ? "down" : feed.connected ? "up" : "default"}>
        {stale ? "状态过旧" : feed.connected ? "连着" : "断开，重连中"}
      </Tag>{" "}
      收到 {feed.msgs.toLocaleString("en-US")} 帧（解析 {feed.parsed}，跳过{" "}
      {feed.skipped.toLocaleString("en-US")}），新盘 {feed.newMarkets} 个（存下{" "}
      {feed.stored}，短周期盘只计数 {feed.shortSkipped}），结算 {feed.resolved}{" "}
      个（结算进度提前查 {feed.settleNudges} 次、叫醒结算清零{" "}
      {feed.wipeoutWakes} 次），正在跟价格的 {feed.tracked} 个，重连{" "}
      {feed.reconnects} 次，错误 {feed.errors} 次。最后一个新盘{" "}
      {ago(feed.lastNewMarketMs)}，最后一帧 {ago(feed.lastMsgMs)}
      {feed.lastClose
        ? `；上次断开 code=${feed.lastClose.code ?? "-"}${feed.lastClose.reason ? ` ${feed.lastClose.reason}` : ""}`
        : ""}
      。
    </p>
  );
}
