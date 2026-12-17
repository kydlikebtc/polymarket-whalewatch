"use client";

import { useCallback, useEffect, useState } from "react";
import {
  SCREEN_NAME_MAX,
  SCREEN_PRESET_LABEL,
  SCREEN_RULE_BLOCKED,
  screenHref,
  screenRuleHref,
  type SavedScreen,
} from "../../lib/savedScreensRules";
import { FILTER_CAT_OTHER } from "../../lib/siteFilterRules";
import { useLang } from "../i18n";

// 个人页「保存的筛选」(Y23 / T14):机会榜上存下来的筛选,打开、改名、删,两个预设能一键预填成监控规则
// (跳到「监控规则」那一栏,用户确认后才保存)。另外两个预设的按钮置灰,写明原因。

type Listing = { screens: SavedScreen[]; limit: number };

async function call<T>(url: string, body?: unknown): Promise<T> {
  const r = await fetch(
    url,
    body
      ? {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        }
      : { cache: "no-store" },
  );
  const j = await r.json();
  if (!r.ok) {
    throw new Error(typeof j.error === "string" ? j.error : `HTTP ${r.status}`);
  }
  return j as T;
}

export function SavedScreensPanel() {
  const { lang } = useLang();
  const zh = lang === "zh";
  const text = (a: string, b: string) => (zh ? a : b);
  const [data, setData] = useState<Listing | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<{ id: number; name: string } | null>(
    null,
  );

  const load = useCallback(async () => {
    try {
      setData(await call<Listing>("/api/me/screens"));
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError("");
    try {
      await fn();
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const date = (sec: number) =>
    new Date(sec * 1000).toLocaleDateString(zh ? "zh-CN" : "en-US");
  const usd = (n: number) => `$${n.toLocaleString("en-US")}`;
  const scope = (s: SavedScreen) =>
    [
      s.params.cat == null
        ? text("全部品类", "All categories")
        : s.params.cat === FILTER_CAT_OTHER
          ? text("其他品类", "Other categories")
          : s.params.cat,
      text(`最小金额 ${usd(s.params.min)}`, `min ${usd(s.params.min)}`),
      s.params.watch ? text("只看自选", "Watchlist only") : "",
    ]
      .filter(Boolean)
      .join(" · ");

  return (
    <section
      style={{ display: "grid", gap: "var(--s-4)" }}
      aria-label={text("保存的筛选", "Saved screens")}
    >
      {error ? (
        <div className="ds-callout ds-callout--warn" role="alert">
          {error}
        </div>
      ) : null}
      {data ? (
        <div className="ds-card" style={{ padding: "var(--s-4)" }}>
          <h3>
            {text(
              `保存的筛选（${data.screens.length} / ${data.limit}）`,
              `Saved screens (${data.screens.length} / ${data.limit})`,
            )}
          </h3>
          <p className="ds-hint">
            {text(
              "在机会榜上点「保存这组筛选」，存下预设和顶上的筛选条。「变成提醒」打开一条预填好的监控规则，检查后点保存才生效。",
              "Use “Save this screen” on the Opportunities page to keep a preset with its filter bar. “Turn into alert” opens a prefilled monitoring rule; it takes effect only after you review and save it.",
            )}
          </p>
          {!data.screens.length ? (
            <p className="ds-empty">
              {text("还没有保存的筛选。", "No saved screens yet.")}{" "}
              <a href="/opportunities">
                {text("去机会榜", "Open Opportunities")} →
              </a>
            </p>
          ) : null}
          {data.screens.map((s) => {
            const ruleHref = screenRuleHref(s);
            const blocked = SCREEN_RULE_BLOCKED[s.preset];
            const blockedText = blocked ? blocked[zh ? 0 : 1] : undefined;
            return (
              <article className="service-row" key={s.id}>
                <div style={{ minWidth: 0 }}>
                  {editing?.id === s.id ? (
                    <form
                      className="save-screen__form"
                      onSubmit={(e) => {
                        e.preventDefault();
                        void act(async () => {
                          await call("/api/me/screens", {
                            action: "save",
                            screen: {
                              id: s.id,
                              name: editing.name,
                              preset: s.preset,
                              params: s.params,
                            },
                          });
                          setEditing(null);
                        });
                      }}
                    >
                      <input
                        className="ds-input save-screen__name"
                        aria-label={text("筛选名称", "Screen name")}
                        required
                        maxLength={SCREEN_NAME_MAX}
                        value={editing.name}
                        onChange={(e) =>
                          setEditing({ id: s.id, name: e.target.value })
                        }
                      />
                      <button
                        className="ds-btn ds-btn--sm ds-btn--primary"
                        disabled={busy || !editing.name.trim()}
                      >
                        {text("保存", "Save")}
                      </button>
                      <button
                        type="button"
                        className="ds-btn ds-btn--sm"
                        onClick={() => setEditing(null)}
                      >
                        {text("取消", "Cancel")}
                      </button>
                    </form>
                  ) : (
                    <strong style={{ overflowWrap: "anywhere" }}>
                      {s.name}
                    </strong>
                  )}
                  <p className="ds-hint">
                    {SCREEN_PRESET_LABEL[s.preset][zh ? 0 : 1]} · {scope(s)} ·{" "}
                    {text(
                      `存于 ${date(s.createdAt)}`,
                      `saved ${date(s.createdAt)}`,
                    )}
                  </p>
                  {!ruleHref && blockedText ? (
                    <p className="ds-hint">{blockedText}</p>
                  ) : null}
                </div>
                <div className="service-links">
                  <a
                    className="ds-btn ds-btn--sm ds-btn--primary"
                    href={screenHref(s.preset, s.params)}
                  >
                    {text("打开", "Open")}
                  </a>
                  {ruleHref ? (
                    <a className="ds-btn ds-btn--sm" href={ruleHref}>
                      {text("变成提醒", "Turn into alert")}
                    </a>
                  ) : (
                    <button
                      type="button"
                      className="ds-btn ds-btn--sm"
                      disabled
                      title={blockedText}
                    >
                      {text("变成提醒", "Turn into alert")}
                    </button>
                  )}
                  <button
                    type="button"
                    className="ds-btn ds-btn--sm"
                    disabled={busy}
                    onClick={() => setEditing({ id: s.id, name: s.name })}
                  >
                    {text("改名", "Rename")}
                  </button>
                  <button
                    type="button"
                    className="ds-btn ds-btn--sm"
                    disabled={busy}
                    onClick={() =>
                      void act(() =>
                        call("/api/me/screens", { action: "delete", id: s.id }),
                      )
                    }
                  >
                    {text("删除", "Delete")}
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      ) : null}
    </section>
  );
}
