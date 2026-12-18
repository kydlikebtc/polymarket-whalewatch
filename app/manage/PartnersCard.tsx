"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { SectionHead } from "./bits";
import { sectionView } from "./sectionGate";
import { authHeaders } from "./shared";

// 「下游管线 → 管线总览」里的「合作方」卡(Builder 合作包,Y32,T25,lib/partners.ts):给一把 API key
// 挂一个合作方,存它自己的下单链接参数。发给这把 key 的 Webhook 和实时流多一个 links.trade(带它的
// 参数),它的小组件 /embed/smart-money/…?partner=<id> 的下单按钮也用它的参数。不影响本站别处的链接。

type Pairs = [string, string][];

interface PartnerView {
  id: number;
  keyId: number;
  keyLabel: string | null;
  name: string;
  params: Pairs;
  source: string | null;
  note: string | null;
  createdAt: number;
  updatedAt: number;
  example: string | null;
  widget: string;
}

interface Payload {
  partners: PartnerView[];
  keys: { id: number; label: string }[];
  dropped?: string[];
}

interface Draft {
  id: number | null;
  keyId: string;
  name: string;
  link: string;
  note: string;
}

const EMPTY: Draft = { id: null, keyId: "", name: "", link: "", note: "" };

const pairsText = (p: Pairs) => p.map(([k, v]) => `${k}=${v}`).join("&");

export default function PartnersCard({ token }: { token: string }) {
  const [data, setData] = useState<Payload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const alive = useRef(true);

  const call = useCallback(
    async (path: string, init?: RequestInit) => {
      const res = await fetch(path, {
        ...init,
        headers: { ...authHeaders(token), ...(init?.headers ?? {}) },
      });
      const body = (await res.json()) as Partial<Payload> & {
        error?: string;
      };
      if (!res.ok || !body.partners)
        throw new Error(body.error ?? `HTTP ${res.status}`);
      return body as Payload;
    },
    [token],
  );

  const load = useCallback(async () => {
    try {
      const body = await call("/api/admin/partners");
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

  const run = async (path: string, init: RequestInit, done: string) => {
    setBusy(true);
    setMsg(null);
    try {
      const body = await call(path, init);
      if (!alive.current) return;
      setData(body);
      setDraft(EMPTY);
      const dropped = body.dropped ?? [];
      setMsg(
        dropped.length > 0
          ? `${done}；丢掉了不合规的参数：${dropped.join("、")}`
          : done,
      );
    } catch (e) {
      if (alive.current)
        setMsg(`没有成功：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      if (alive.current) setBusy(false);
    }
  };

  const save = () =>
    run(
      "/api/admin/partners",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          id: draft.id,
          keyId: Number(draft.keyId),
          name: draft.name,
          link: draft.link.trim() === "" ? null : draft.link,
          note: draft.note.trim() === "" ? null : draft.note,
        }),
      },
      "已保存",
    );

  const remove = (id: number) =>
    run(`/api/admin/partners?id=${id}`, { method: "DELETE" }, "已删掉");

  const view = sectionView(data, error);
  const ready = view.kind === "ready" ? view.data : null;

  return (
    <section
      className="ds-card"
      style={{ padding: "var(--s-5)", marginTop: "var(--s-5)" }}
    >
      <SectionHead
        title="合作方 · 下单链接记在对方自己的参数上"
        hint="给一把 API key 挂一个合作方（下单机器人、交易终端），贴一个带它自己 builder 码或推荐参数的 Polymarket 分享链接。发给这把 key 的 Webhook 和实时流会多一个 links.trade（带它的参数）；它的小组件 /embed/smart-money/<conditionId>?partner=<编号> 的下单按钮也用它的参数。没挂合作方的 key 收到的东西不变，本站别处的链接也不变。"
      />
      {view.kind === "loading" && <div className="ds-empty">正在读取…</div>}
      {view.kind === "error" && (
        <div className="ds-empty">加载失败：{view.message}</div>
      )}
      {ready && (
        <>
          {ready.partners.length === 0 ? (
            <div className="ds-empty">还没有合作方。</div>
          ) : (
            <div className="table-wrap">
              <table className="ds-table">
                <thead>
                  <tr>
                    <th>编号</th>
                    <th>合作方</th>
                    <th>API key</th>
                    <th>下单链接参数</th>
                    <th>小组件</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {ready.partners.map((p) => (
                    <tr key={p.id}>
                      <td data-label="编号">#{p.id}</td>
                      <td data-label="合作方">
                        {p.name}
                        {p.note && <div className="ds-hint">{p.note}</div>}
                      </td>
                      <td data-label="API key">
                        #{p.keyId} {p.keyLabel ?? "（已吊销）"}
                      </td>
                      <td data-label="下单链接参数">
                        {p.params.length > 0 ? (
                          <code>{pairsText(p.params)}</code>
                        ) : (
                          <span className="ds-hint">不带参数</span>
                        )}
                      </td>
                      <td data-label="小组件">
                        <code>{p.widget}</code>
                      </td>
                      <td>
                        <button
                          className="ds-btn"
                          disabled={busy}
                          onClick={() =>
                            setDraft({
                              id: p.id,
                              keyId: String(p.keyId),
                              name: p.name,
                              link: p.source ?? "",
                              note: p.note ?? "",
                            })
                          }
                        >
                          改
                        </button>{" "}
                        <button
                          className="ds-btn"
                          disabled={busy}
                          onClick={() => remove(p.id)}
                        >
                          删
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div
            className="manage-switch"
            style={{
              marginTop: "var(--s-4)",
              display: "grid",
              gap: "var(--s-2)",
            }}
          >
            <span className="ds-label">
              {draft.id == null ? "新加一个合作方" : `改合作方 #${draft.id}`}
            </span>
            <select
              className="ds-input"
              value={draft.keyId}
              onChange={(e) =>
                setDraft((d) => ({ ...d, keyId: e.target.value }))
              }
            >
              <option value="">选一把 API key…</option>
              {ready.keys.map((k) => (
                <option key={k.id} value={k.id}>
                  #{k.id} {k.label}
                </option>
              ))}
            </select>
            <input
              className="ds-input"
              placeholder="合作方名字（小组件署名旁边会写）"
              value={draft.name}
              onChange={(e) =>
                setDraft((d) => ({ ...d, name: e.target.value }))
              }
            />
            <input
              className="ds-input ds-input--mono"
              placeholder="https://polymarket.com/…?…（它的分享链接；不填 = 不带参数）"
              value={draft.link}
              onChange={(e) =>
                setDraft((d) => ({ ...d, link: e.target.value }))
              }
            />
            <input
              className="ds-input"
              placeholder="备注（可不填）"
              value={draft.note}
              onChange={(e) =>
                setDraft((d) => ({ ...d, note: e.target.value }))
              }
            />
            <div className="manage-switch__actions">
              <button
                className="ds-btn"
                disabled={
                  busy || draft.keyId === "" || draft.name.trim() === ""
                }
                onClick={save}
              >
                {busy ? "提交中…" : "保存"}
              </button>
              {draft.id != null && (
                <button
                  className="ds-btn"
                  disabled={busy}
                  onClick={() => setDraft(EMPTY)}
                >
                  取消
                </button>
              )}
              {msg && <span className="ds-hint">{msg}</span>}
            </div>
          </div>
        </>
      )}
    </section>
  );
}
