"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Tag } from "../ui";
import { SectionHead } from "./bits";
import { sectionView } from "./sectionGate";
import { authHeaders } from "./shared";

// 「下游管线 → 管线总览」里的「推荐链接」卡（Y26，T5，lib/polymarketLinks.ts）：贴一个 Polymarket 的
// 分享链接，站内页面和推送里所有去 Polymarket 的链接都带上其中的查询参数。预测盘和永续各一组。
// 不填就不带，链接和以前一模一样。

type Pairs = [string, string][];
type Kind = "prediction" | "perps";

interface Payload {
  prediction: Pairs;
  perps: Pairs;
  source: Partial<Record<Kind, string>>;
  updatedAt: number | null;
  examples: { market: string; profile: string; perps: string };
  dropped?: string[];
}

const KINDS: { kind: Kind; label: string; hint: string }[] = [
  {
    kind: "prediction",
    label: "预测盘",
    hint: "市场页和个人主页的链接带这一组。从 Polymarket 的分享按钮复制链接贴进来。",
  },
  {
    kind: "perps",
    label: "永续",
    hint: "永续页面的链接带这一组（永续页面上线后才用得上）。",
  },
];

const stamp = (sec: number) =>
  new Date(sec * 1000).toISOString().slice(0, 16).replace("T", " ") + " UTC";

const pairsText = (p: Pairs) => p.map(([k, v]) => `${k}=${v}`).join("&");

export default function ReferralCard({ token }: { token: string }) {
  const [data, setData] = useState<Payload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<Record<Kind, string>>({
    prediction: "",
    perps: "",
  });
  const [busy, setBusy] = useState<Kind | null>(null);
  const [msg, setMsg] = useState<Partial<Record<Kind, string>>>({});
  const alive = useRef(true);

  const call = useCallback(
    async (init?: RequestInit) => {
      const res = await fetch("/api/admin/referral", {
        ...init,
        headers: { ...authHeaders(token), ...(init?.headers ?? {}) },
      });
      const body = (await res.json()) as Partial<Payload> & {
        error?: string;
      };
      if (!res.ok || !body.examples)
        throw new Error(body.error ?? `HTTP ${res.status}`);
      return body as Payload;
    },
    [token],
  );

  const load = useCallback(async () => {
    try {
      const body = await call();
      if (!alive.current) return;
      setData(body);
      setError(null);
    } catch (e) {
      if (alive.current) setError(e instanceof Error ? e.message : String(e));
    }
  }, [call]);

  useEffect(() => {
    alive.current = true;
    void load();
    return () => {
      alive.current = false;
    };
  }, [load]);

  const save = async (kind: Kind, link: string | null) => {
    setBusy(kind);
    setMsg((m) => ({ ...m, [kind]: undefined }));
    try {
      const body = await call({
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ kind, link }),
      });
      if (!alive.current) return;
      setData(body);
      setDraft((d) => ({ ...d, [kind]: "" }));
      const dropped = body.dropped ?? [];
      setMsg((m) => ({
        ...m,
        [kind]:
          link == null
            ? "已清掉"
            : dropped.length > 0
              ? `已保存；丢掉了不合规的参数：${dropped.join("、")}`
              : "已保存",
      }));
    } catch (e) {
      if (alive.current)
        setMsg((m) => ({
          ...m,
          [kind]: `没有保存：${e instanceof Error ? e.message : String(e)}`,
        }));
    } finally {
      if (alive.current) setBusy(null);
    }
  };

  const view = sectionView(data, error);
  const ready = view.kind === "ready" ? view.data : null;

  return (
    <section
      className="ds-card"
      style={{ padding: "var(--s-5)", marginTop: "var(--s-5)" }}
    >
      <SectionHead
        title="推荐链接 · 去 Polymarket 的链接带上推荐参数"
        hint="站内页面、Telegram、Discord 里所有去 Polymarket 的链接都由同一处生成。这里贴一个分享链接，只取其中的查询参数（参数名和值只能是字母、数字、下划线、连字符，各不超过 64 个字符，其余丢弃）。不填就不带，链接和以前一模一样。引擎最多 60 秒后用上新参数。"
      />
      {view.kind === "loading" && <div className="ds-empty">正在读取…</div>}
      {view.kind === "error" && (
        <div className="ds-empty">加载失败：{view.message}</div>
      )}
      {ready && (
        <>
          <div className="manage-switch-grid">
            {KINDS.map(({ kind, label, hint }) => {
              const pairs = ready[kind];
              const on = pairs.length > 0;
              return (
                <div key={kind} className="manage-switch" data-on={on}>
                  <div className="manage-switch__head">
                    <span className="ds-label">{label}</span>
                    <Tag variant={on ? "up" : "default"}>
                      {on ? "已填" : "未填"}
                    </Tag>
                  </div>
                  <div className="manage-switch__state">
                    {on ? <code>{pairsText(pairs)}</code> : "不带参数"}
                  </div>
                  <div className="ds-hint">{hint}</div>
                  <input
                    className="ds-input ds-input--mono"
                    style={{ width: "100%", marginTop: "var(--s-2)" }}
                    placeholder="https://polymarket.com/…?…"
                    value={draft[kind]}
                    onChange={(e) =>
                      setDraft((d) => ({ ...d, [kind]: e.target.value }))
                    }
                  />
                  <div className="manage-switch__actions">
                    <button
                      className="ds-btn"
                      disabled={busy != null || draft[kind].trim() === ""}
                      onClick={() => save(kind, draft[kind])}
                    >
                      {busy === kind ? "提交中…" : "保存"}
                    </button>
                    {on && (
                      <button
                        className="ds-btn"
                        disabled={busy != null}
                        onClick={() => save(kind, null)}
                      >
                        清掉
                      </button>
                    )}
                    {msg[kind] && <span className="ds-hint">{msg[kind]}</span>}
                  </div>
                </div>
              );
            })}
          </div>
          <div className="ds-hint" style={{ marginTop: "var(--s-3)" }}>
            现在生成的链接：<code>{ready.examples.market}</code>
            {" · "}
            <code>{ready.examples.perps}</code>
            {ready.updatedAt != null && (
              <> · 上次改动 {stamp(ready.updatedAt)}</>
            )}
          </div>
        </>
      )}
    </section>
  );
}
