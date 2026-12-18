"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { HolderCommentAdminView } from "../api/admin/holder-comment-alerts/route";
import { Tag } from "../ui";
import { SectionHead } from "./bits";
import { authHeaders } from "./shared";

// 「阈值重推 → 信号健康度」里的「持仓者发言」卡（Y15，T37，lib/holderComments.ts、lib/holderCommentAlerts.ts）：
// 评论循环上一轮的结果（引擎每 10 分钟写一次）、库里存了多少条、「持仓者发言」提醒的站点开关（config
// holder_comment_alerts，默认关）、开着提醒的用户。

const DROP_LABELS: Record<string, string> = {
  no_wallet: "没有交易钱包",
  short: "太短",
  link: "带链接",
  reported: "被举报",
  dup: "重复",
  not_holder: "持仓不够",
};

export default function HolderCommentCard({ token }: { token: string }) {
  const [data, setData] = useState<HolderCommentAdminView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const alive = useRef(true);

  const call = useCallback(
    async (body?: { open: boolean }) => {
      setBusy(true);
      setMsg(null);
      try {
        const res = await fetch("/api/admin/holder-comment-alerts", {
          method: body ? "POST" : "GET",
          headers: body
            ? { ...authHeaders(token), "content-type": "application/json" }
            : authHeaders(token),
          body: body ? JSON.stringify(body) : undefined,
        });
        const j = (await res.json()) as HolderCommentAdminView & {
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

  const last = data?.lastRun;
  return (
    <section
      id="holder-comments"
      className="ds-card"
      style={{ padding: "var(--s-5)", marginBottom: "var(--s-5)" }}
    >
      <SectionHead
        title="持仓者发言"
        hint="未平仓量前 50 的市场所在的事件，引擎每小时读一次 Polymarket 评论区（gamma /comments，只要持有人、带持仓），作者在聪明钱池里或持仓 ≥ $1,000 的留下，去掉太短、带链接、重复、被举报 3 次以上的。每 10 分钟一轮，一轮最多 25 个事件；环境变量 HOLDER_COMMENTS=0 关掉。/voices 和市场卡读它。付费用户可以开「持仓者发言」提醒（作者持仓够门槛，或只看聪明钱），每轮之后看一次，零上游。"
      />
      {!data && !error && <div className="ds-empty">正在读取…</div>}
      {!data && error && <div className="ds-empty">加载失败：{error}</div>}
      {data && <RunLine data={data} />}
      {data && (
        <div className="manage-switch-grid">
          <div className="manage-switch" data-on={data.open}>
            <div className="manage-switch__head">
              <span className="ds-label">开放持仓者发言提醒</span>
              <Tag variant={data.open ? "up" : "default"}>
                {data.open ? "开" : "关"}
              </Tag>
            </div>
            <div className="manage-switch__state">
              开着提醒的 {data.users} 人（{data.rules} 条规则）。
            </div>
            <div className="ds-hint">
              {last
                ? `上一轮 ${new Date(last.at * 1000).toLocaleString("zh-CN", { hour12: false })}：${last.skipped === "switch_off" ? "开关关着，只挪了游标" : last.skipped === "first_run" ? "第一次跑，只挪了游标" : `看了 ${last.scanned} 条新发言，${last.rules} 条规则，发出 ${last.notices} 条`}。`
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

function RunLine({ data }: { data: HolderCommentAdminView }) {
  const r = data.run;
  if (!r)
    return (
      <p className="ds-hint">
        评论区读取：还没跑过（引擎没开这条循环，或设了 HOLDER_COMMENTS=0）。库里{" "}
        {data.stored.total.toLocaleString("en-US")} 条。
      </p>
    );
  const drops = Object.entries(r.dropped)
    .filter(([, n]) => n > 0)
    .map(([k, n]) => `${DROP_LABELS[k] ?? k} ${n}`)
    .join("、");
  const at = (s: number) =>
    new Date(s * 1000).toLocaleString("zh-CN", { hour12: false });
  return (
    <p className="ds-hint" style={{ marginBottom: "var(--s-4)" }}>
      评论区读取：
      <Tag variant={data.stale ? "down" : "up"}>
        {data.stale ? "状态过旧" : "正常"}
      </Tag>{" "}
      上一轮 {at(r.startedAt)}：这一小时该读 {r.scope} 个事件，还没读 {r.due}{" "}
      个，问了 {r.asked} 个（失败 {r.failed}
      {r.aborted ? "，收手了" : ""}），问事件编号 {r.idLookups} 个；新评论{" "}
      {r.seen} 条，存下 {r.stored} 条{drops ? `，去掉 ${drops}` : ""}；用时{" "}
      {(r.ms / 1000).toFixed(1)} 秒。最近一次读到{" "}
      {r.lastOkAt ? at(r.lastOkAt) : "没有"}
      {r.error ? `；最后的错误：${r.error}` : ""}。库里{" "}
      {data.stored.total.toLocaleString("en-US")} 条，最近 24 小时存下{" "}
      {data.stored.day.toLocaleString("en-US")} 条。
    </p>
  );
}
