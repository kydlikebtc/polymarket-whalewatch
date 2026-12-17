"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { VerdictRecord } from "../../lib/followVerdict";
import { Tag } from "../ui";
import { SectionHead } from "./bits";
import { verdictPushReady } from "./followVerdictView";
import { authHeaders } from "./shared";

// 「下游管线 → 合单引擎」旁的「跟单参考进推送」开关（Y21 T10，config verdict_push，默认关）。打开以后
// Telegram 大额推送、合单根消息、Discord 大额卡片和个人规则的通知多一行「🧭 跟单参考：…」。打开的条件
// 看「阈值重推 → 信号健康度」的结论战绩：可跟组满 30 个已结算市场、平均回报高于别追组。

export default function VerdictPushCard({ token }: { token: string }) {
  const [push, setPush] = useState<boolean | null>(null);
  const [record, setRecord] = useState<VerdictRecord | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const alive = useRef(true);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/follow-verdict", {
        headers: authHeaders(token),
      });
      const body = (await res.json()) as {
        push?: boolean;
        record?: VerdictRecord;
        error?: string;
      };
      if (!alive.current) return;
      if (!res.ok || body.push == null) {
        setMsg(`加载失败：${body.error ?? `HTTP ${res.status}`}`);
        return;
      }
      setPush(body.push);
      setRecord(body.record ?? null);
    } catch (e) {
      if (alive.current)
        setMsg(`加载失败：${e instanceof Error ? e.message : String(e)}`);
    }
  }, [token]);

  useEffect(() => {
    alive.current = true;
    void load();
    return () => {
      alive.current = false;
    };
  }, [load]);

  const flip = async () => {
    if (push == null) return;
    const next = !push;
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch("/api/admin/follow-verdict", {
        method: "POST",
        headers: {
          ...authHeaders(token),
          "content-type": "application/json",
        },
        body: JSON.stringify({ push: next }),
      });
      const body = (await res.json()) as { push?: boolean; error?: string };
      if (!res.ok || body.push == null)
        throw new Error(body.error ?? `HTTP ${res.status}`);
      if (!alive.current) return;
      setPush(body.push);
      setMsg(body.push ? "已打开" : "已关掉");
    } catch (e) {
      if (alive.current)
        setMsg(`提交失败：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      if (alive.current) setBusy(false);
    }
  };

  const ready = record ? verdictPushReady(record) : null;

  return (
    <section
      id="verdict-push"
      className="ds-card"
      style={{ padding: "var(--s-5)", marginBottom: "var(--s-5)" }}
    >
      <SectionHead
        title="跟单参考进推送"
        hint="打开后，Telegram 大额推送、合单根消息、Discord 大额卡片和个人规则的通知多一行「🧭 跟单参考：可跟 · 现价比鲸鱼均价贵 1¢」（不评不出这一行）。逐笔推送在发之前读一次盘口，最多多等 1.5 秒；合单首发时多半还没有结论，随下一次编辑补上。个人规则可以勾「只收可跟」。关着时消息和以前逐字节一样。"
      />
      {push == null ? (
        <div className="ds-empty">{msg ?? "正在读取…"}</div>
      ) : (
        <div className="manage-switch-grid">
          <div className="manage-switch" data-on={push}>
            <div className="manage-switch__head">
              <span className="ds-label">推送里带「跟单参考」</span>
              <Tag variant={push ? "up" : "default"}>{push ? "开" : "关"}</Tag>
            </div>
            <div className="manage-switch__state">
              {ready ? ready.text : "结论战绩还没读到"}
            </div>
            <div className="ds-hint">
              默认关。打开的条件：结论战绩里「可跟」组满 30
              个已结算市场，平均回报高于「别追」组（每日运维自检会报这一条）。
            </div>
            <div className="manage-switch__actions">
              <button className="ds-btn" disabled={busy} onClick={flip}>
                {busy ? "提交中…" : push ? "关掉" : "打开"}
              </button>
              {msg && <span className="ds-hint">{msg}</span>}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
