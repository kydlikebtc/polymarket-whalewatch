"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { PositionExitStatus } from "../../lib/myPositions";
import { Tag } from "../ui";
import { SectionHead } from "./bits";
import { authHeaders } from "./shared";

// 「阈值重推 → 信号健康度」里的「聪明钱减仓提醒」卡（Y16，T15，lib/myPositions.ts）：站点开关
// （config my_position_exit，默认关）、开着提醒的用户和钱包、每小时那一轮上一次的结果。

export default function MyPositionExitCard({ token }: { token: string }) {
  const [data, setData] = useState<PositionExitStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const alive = useRef(true);

  const call = useCallback(
    async (body?: { open: boolean }) => {
      setBusy(true);
      setMsg(null);
      try {
        const res = await fetch("/api/admin/my-positions", {
          method: body ? "POST" : "GET",
          headers: body
            ? { ...authHeaders(token), "content-type": "application/json" }
            : authHeaders(token),
          body: body ? JSON.stringify(body) : undefined,
        });
        const j = (await res.json()) as PositionExitStatus & { error?: string };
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
      id="my-position-exit"
      className="ds-card"
      style={{ padding: "var(--s-5)", marginBottom: "var(--s-5)" }}
    >
      <SectionHead
        title="聪明钱减仓提醒（我的持仓）"
        hint="用户在个人页「我的持仓」贴上钱包（每人 3 个）以后可以开这条提醒：他持有的市场里，聪明钱在他那一边的持仓 24 小时少了超过设定比例（默认 30%）就通知他。付费档可用。开了的用户的钱包每小时读一次持仓，全站最多 200 个，超出的按开提醒的先后排队。"
      />
      {!data && !error && <div className="ds-empty">正在读取…</div>}
      {!data && error && <div className="ds-empty">加载失败：{error}</div>}
      {data && (
        <div className="manage-switch-grid">
          <div className="manage-switch" data-on={data.open}>
            <div className="manage-switch__head">
              <span className="ds-label">开放聪明钱减仓提醒</span>
              <Tag variant={data.open ? "up" : "default"}>
                {data.open ? "开" : "关"}
              </Tag>
            </div>
            <div className="manage-switch__state">
              开着提醒的 {data.users} 人、{data.wallets} 个钱包（{data.rules}{" "}
              条规则）；每小时最多读 {data.cap} 个
              {data.queued ? `，${data.queued} 个在排队` : ""}。
            </div>
            <div className="ds-hint">
              {run
                ? `上一轮 ${new Date(run.at * 1000).toLocaleString("zh-CN", { hour12: false })}：${run.skipped ? "开关关着，没跑" : `读了 ${run.read} / ${run.wallets} 个钱包，失败 ${run.failed} 个，发出 ${run.notices} 条`}。`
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
