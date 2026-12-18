"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { AiExplainAdminView } from "../../lib/aiExplain";
import { Tag } from "../ui";
import { SectionHead } from "./bits";
import { authHeaders } from "./shared";

// 「阈值重推 → 信号健康度」里的「AI 解读」预览卡（Y18，T41，lib/aiExplain.ts）。没有 ANTHROPIC_API_KEY 时接口答
// 404，这张卡什么都不画（整个功能不出现）。有 key 时：生成开关（默认关）、当天调用次数和花费、每日花费上限、
// 最近 30 条（含数字核对没过的、拒答的、出错的）。解读只按纯文本显示，标「AI 生成」。

const STATUS_LABEL: Record<string, string> = {
  ok: "通过核对",
  rejected: "核对没过，已丢弃",
  refused: "模型拒答",
  error: "调用失败",
  empty: "没有输出",
};

const when = (sec: number) =>
  new Date(sec * 1000).toISOString().slice(5, 16).replace("T", " ");

export default function AiExplainCard({ token }: { token: string }) {
  const [data, setData] = useState<AiExplainAdminView | null>(null);
  const [hidden, setHidden] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [usd, setUsd] = useState("");
  const alive = useRef(true);

  const call = useCallback(
    async (body?: { open: boolean } | { dailyUsd: number }) => {
      setBusy(true);
      try {
        const res = await fetch("/api/admin/ai-explain", {
          method: body ? "POST" : "GET",
          headers: body
            ? { ...authHeaders(token), "content-type": "application/json" }
            : authHeaders(token),
          body: body ? JSON.stringify(body) : undefined,
        });
        if (!alive.current) return;
        if (res.status === 404) {
          setHidden(true);
          return;
        }
        const j = (await res.json()) as AiExplainAdminView & {
          error?: string;
        };
        if (!res.ok || !j.available)
          throw new Error(j.error ?? `HTTP ${res.status}`);
        setData(j);
        setUsd(String(j.caps.usd));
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
    void call();
    return () => {
      alive.current = false;
    };
  }, [call]);

  if (hidden) return null;
  if (!data && !error) return null;
  return (
    <section
      id="ai-explain"
      className="ds-card"
      style={{ padding: "var(--s-5)", marginBottom: "var(--s-5)" }}
    >
      <SectionHead
        title="AI 解读（预览）"
        hint="开着时引擎每 10 分钟看一次：未平仓量前 200 的市场里 1 小时价格变动不少于 15 分的（同一个市场 6 小时一次，一轮最多 5 个），和冻结了的每周周报，调模型写一段中文解读。只给站内的数字，结算说明和持仓者发言当作引用的资料。解读里每个数字都要能在输入里找到，找不到整条丢弃。每天最多 300 次，另有每日花费上限，按最坏情况估，到了停到第二天（UTC）。只在这里预览，不进任何公开页面和推送；预览两周后再决定要不要公开。"
      />
      {error && <div className="ds-empty">加载失败：{error}</div>}
      {data && (
        <>
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              gap: "var(--s-3)",
              alignItems: "center",
              marginBottom: "var(--s-3)",
            }}
          >
            <Tag variant={data.on ? "up" : "default"}>
              {data.on ? "生成开着" : "生成关着"}
            </Tag>
            <button
              className="ds-btn ds-btn--sm"
              disabled={busy}
              onClick={() => void call({ open: !data.on })}
            >
              {data.on ? "关掉" : "打开"}
            </button>
            <span className="ds-hint">
              模型 {data.model} · 今天 {data.today.calls} / {data.caps.calls} 次
              · 花费 ${data.today.usd.toFixed(2)} / ${data.caps.usd}
            </span>
            <form
              style={{
                display: "flex",
                gap: "var(--s-2)",
                alignItems: "center",
              }}
              onSubmit={(e) => {
                e.preventDefault();
                const v = Number(usd);
                if (Number.isFinite(v)) void call({ dailyUsd: v });
              }}
            >
              <label className="ds-hint">
                每日花费上限 $
                <input
                  className="ds-input"
                  style={{ width: 80, marginLeft: 4 }}
                  type="number"
                  min="0"
                  max="1000"
                  step="0.5"
                  value={usd}
                  onChange={(e) => setUsd(e.target.value)}
                />
              </label>
              <button className="ds-btn ds-btn--sm" disabled={busy}>
                保存
              </button>
            </form>
          </div>
          {data.rows.length === 0 ? (
            <div className="ds-empty">还没有解读。</div>
          ) : (
            <ul className="ai-explain__list">
              {data.rows.map((r) => (
                <li key={r.id} className="ai-explain__row">
                  <div className="ai-explain__head">
                    <span className="num muted">{when(r.createdAt)} UTC</span>
                    <Tag>{r.kind === "weekly" ? "周报" : "异动"}</Tag>
                    {r.kind === "move" ? (
                      <a href={`/market/${r.subject}`}>
                        {r.title ?? r.subject.slice(0, 10)}
                      </a>
                    ) : (
                      <a href={`/weekly/${r.subject}`}>{r.title}</a>
                    )}
                    <Tag variant={r.status === "ok" ? "up" : "warn"}>
                      {STATUS_LABEL[r.status] ?? r.status}
                    </Tag>
                    <span className="ds-hint">
                      ${r.costUsd.toFixed(4)} · {r.model}
                    </span>
                  </div>
                  {r.output && (
                    <p
                      className={
                        r.status === "ok"
                          ? "ai-explain__text"
                          : "ai-explain__text ai-explain__text--dropped"
                      }
                    >
                      <Tag>{data.label}</Tag> {r.output}
                    </p>
                  )}
                  {r.reason && <div className="ds-hint">{r.reason}</div>}
                  <details>
                    <summary className="ds-hint">给模型的事实</summary>
                    <ul className="ds-hint">
                      {r.facts.map((f, i) => (
                        <li key={i}>{f}</li>
                      ))}
                    </ul>
                  </details>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
