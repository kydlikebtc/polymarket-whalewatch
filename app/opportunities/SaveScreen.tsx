"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { FILTER_CAT_OTHER, type SiteFilter } from "../../lib/siteFilterRules";
import {
  SCREEN_LIMIT,
  SCREEN_NAME_MAX,
  type ScreenPreset,
} from "../../lib/savedScreensRules";
import { useLang } from "../i18n";

// 机会榜的「保存筛选」(Y23 / T14):把当前预设和顶上的筛选条存成一条,个人页「保存的筛选」里打开、改名、
// 删掉,其中两个预设能变成提醒规则。没登录时按钮换成去登录的链接。打开页面时读一次自己的列表(只要条数)。

type State =
  | { kind: "loading" }
  | { kind: "anon" }
  | { kind: "ready"; count: number; limit: number };

export function SaveScreen({
  preset,
  presetLabel,
  filter,
}: {
  preset: ScreenPreset;
  presetLabel: string;
  filter: SiteFilter;
}) {
  const { t } = useLang();
  const [state, setState] = useState<State>({ kind: "loading" });
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    let live = true;
    fetch("/api/me/screens", { cache: "no-store" })
      .then(async (r) => {
        if (!live) return;
        if (r.status === 401) return setState({ kind: "anon" });
        const j = (await r.json()) as { screens?: unknown[]; limit?: number };
        if (!live) return;
        setState(
          r.ok && Array.isArray(j.screens)
            ? {
                kind: "ready",
                count: j.screens.length,
                limit: j.limit ?? SCREEN_LIMIT,
              }
            : { kind: "anon" },
        );
      })
      .catch(() => live && setState({ kind: "anon" }));
    return () => {
      live = false;
    };
  }, []);

  if (state.kind === "loading") return null;
  if (state.kind === "anon") {
    return (
      <Link className="ds-btn ds-btn--sm" href="/login">
        {t("登录后保存这组筛选")}
      </Link>
    );
  }
  const full = state.count >= state.limit;
  const startSave = () => {
    const cat =
      filter.cat == null
        ? ""
        : filter.cat === FILTER_CAT_OTHER
          ? ` · ${t("其他")}`
          : ` · ${filter.cat}`;
    setName(`${presetLabel}${cat}`.slice(0, SCREEN_NAME_MAX));
    setError(null);
    setSaved(false);
    setOpen(true);
  };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await fetch("/api/me/screens", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: "save",
          screen: {
            name,
            preset,
            params: { cat: filter.cat, min: filter.min, watch: filter.watch },
          },
        }),
      });
      const j = (await r.json()) as { error?: string; code?: string };
      if (r.status === 401) {
        setState({ kind: "anon" });
        return;
      }
      if (!r.ok) {
        setError(
          j.code === "limit"
            ? t("最多保存 {n} 条筛选，请先在个人页删掉一条", {
                n: SCREEN_LIMIT,
              })
            : t("没保存上：{e}", { e: j.error ?? `HTTP ${r.status}` }),
        );
        return;
      }
      setState({ ...state, count: state.count + 1 });
      setOpen(false);
      setSaved(true);
    } catch (err) {
      setError(
        t("没保存上：{e}", {
          e: err instanceof Error ? err.message : String(err),
        }),
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="save-screen">
      {open ? (
        <form className="save-screen__form" onSubmit={(e) => void submit(e)}>
          <input
            aria-label={t("筛选名称")}
            className="ds-input save-screen__name"
            required
            maxLength={SCREEN_NAME_MAX}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <button
            className="ds-btn ds-btn--sm ds-btn--primary"
            disabled={busy || !name.trim()}
          >
            {t("保存")}
          </button>
          <button
            type="button"
            className="ds-btn ds-btn--sm"
            onClick={() => setOpen(false)}
          >
            {t("取消")}
          </button>
        </form>
      ) : (
        <button
          type="button"
          className="ds-btn ds-btn--sm"
          disabled={full}
          title={
            full
              ? t("最多保存 {n} 条筛选，请先在个人页删掉一条", {
                  n: SCREEN_LIMIT,
                })
              : undefined
          }
          onClick={startSave}
        >
          {t("保存这组筛选")}
        </button>
      )}
      {saved ? (
        <span className="ds-hint" role="status">
          {t("已保存。")}{" "}
          <Link href="/me?tab=screens">{t("在个人页查看")} →</Link>
        </span>
      ) : full && !open ? (
        <span className="ds-hint">
          {t("已存满 {n} 条。", { n: state.limit })}{" "}
          <Link href="/me?tab=screens">{t("去个人页管理")} →</Link>
        </span>
      ) : null}
      {error ? (
        <span className="ds-hint save-screen__error" role="alert">
          {error}
        </span>
      ) : null}
    </div>
  );
}
