"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { SectionHead } from "./bits";
import { sectionView } from "./sectionGate";
import { authHeaders } from "./shared";
import {
  boardLines,
  freshnessText,
  VERDICT_TONE,
  type GateDailyResponse,
} from "./switchBoardView";

// 「阈值重推 → 开关总表」（Y2）：默认关的开关和待定的决定一页看全。读引擎每天算好的读数
// （GET /api/admin/gate-daily，lib/gateDaily.ts）和开关改动记录（lib/switchLog.ts）。
// 这一页不放能翻开关的按钮：翻开关仍在原来的卡片上，走原来的确认框；「去哪翻」跳过去。

const TREND_MARK: Record<string, string> = {
  ready: "●",
  wait: "◐",
  thin: "○",
  na: "·",
};

export default function SwitchBoardSection({
  token,
  onJump,
}: {
  token: string;
  onJump: (id: string) => void;
}) {
  const [data, setData] = useState<GateDailyResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const alive = useRef(true);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/gate-daily", {
        headers: authHeaders(token),
      });
      const body = (await res.json()) as GateDailyResponse & {
        error?: string;
      };
      if (!alive.current) return;
      if (!res.ok || !Array.isArray(body.gates)) {
        setError(body.error ?? `HTTP ${res.status}`);
        return;
      }
      setData(body);
      setError(null);
    } catch (e) {
      if (alive.current) setError(e instanceof Error ? e.message : String(e));
    }
  }, [token]);

  useEffect(() => {
    alive.current = true;
    void load();
    return () => {
      alive.current = false;
    };
  }, [load]);

  const view = sectionView(data, error);
  const ready = view.kind === "ready" ? view.data : null;
  const lines = ready ? boardLines(ready) : [];

  return (
    <section
      className="ds-card"
      style={{ padding: "var(--s-5)", marginBottom: "var(--s-5)" }}
    >
      <SectionHead
        title="开关总表"
        hint="默认关的开关和待定的决定，每个一行：打开后改变什么、按什么判断、引擎每天算的读数和结论、上次谁什么时候改的。这一页只看不翻：翻开关点「去哪翻」，在原来的卡片上翻，走原来的确认框。"
      />
      {view.kind === "loading" && <div className="ds-empty">正在读…</div>}
      {view.kind === "error" && (
        <div className="ds-empty">加载失败：{view.message}</div>
      )}
      {ready && (
        <>
          <div className="ds-hint" style={{ marginBottom: "var(--s-3)" }}>
            {freshnessText(ready)}
          </div>
          <div className="ds-table-wrap">
            <table className="ds-table ds-table--compact switch-board-table">
              <thead>
                <tr>
                  <th>开关或决定</th>
                  <th>现在</th>
                  <th>打开后改变什么</th>
                  <th>判断依据</th>
                  <th>读数</th>
                  <th>结论</th>
                  <th>上次改动</th>
                  <th>去哪翻</th>
                </tr>
              </thead>
              <tbody>
                {lines.map((l) => (
                  <tr key={l.id}>
                    <td className="cell-wrap" data-label="开关或决定">
                      {l.label}
                    </td>
                    <td data-label="现在">
                      {l.nowTone ? (
                        <span
                          className={`ds-tag${l.nowTone === "up" ? " ds-tag--up" : ""}`}
                        >
                          {l.now}
                        </span>
                      ) : (
                        <span className="faint">{l.now}</span>
                      )}
                    </td>
                    <td className="cell-wrap" data-label="打开后改变什么">
                      {l.changes}
                    </td>
                    <td className="cell-wrap" data-label="判断依据">
                      <span className="ds-hint">{l.basis}</span>
                    </td>
                    <td className="cell-wrap" data-label="读数">
                      {l.reading ?? (
                        <span className="faint">这一天没有这一行</span>
                      )}
                    </td>
                    <td data-label="结论">
                      <span className="cell-stack">
                        {l.verdict && l.word ? (
                          <span className={`ds-tag ${VERDICT_TONE[l.verdict]}`}>
                            {l.word}
                          </span>
                        ) : (
                          <span className="faint">—</span>
                        )}
                        {l.trend.length > 1 && (
                          <span
                            className="ds-hint"
                            title="最近几天的结论，旧的在左：● 可以开 ◐ 再等 ○ 样本不够 · 读不到"
                          >
                            {l.trend
                              .map((v) => (v ? TREND_MARK[v] : " "))
                              .join("")}
                          </span>
                        )}
                      </span>
                    </td>
                    <td className="cell-wrap" data-label="上次改动">
                      <span className="ds-hint">{l.lastChange}</span>
                    </td>
                    <td className="cell-wrap" data-label="去哪翻">
                      {l.where.sub ? (
                        <button
                          className="ds-btn ds-btn--sm"
                          onClick={() => onJump(l.where.sub as string)}
                        >
                          {l.where.label}
                        </button>
                      ) : (
                        <span className="ds-hint">{l.where.label}</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="note-strip">
            结论四种：可以开（决定写「可以定」）、再等（算得出天数就写天数）、样本不够、读不到。要人看的几项（对冲腿、疑似同一人、网页推送、全站总览外发、大赢家线索、价源切换）读数齐了只写「读数齐了」。「上次改动」只记这张表上线之后的改动。
          </div>
        </>
      )}
    </section>
  );
}
