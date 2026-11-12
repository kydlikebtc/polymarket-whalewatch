"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import { usdShort } from "../format";
import { useLang } from "../i18n";
import { holderSplit, shareOf, sharePct, type HolderSplit } from "./flowView";

// 多空比那张表里「前 100 名持有人」那一列:点了才读。读的是市场卡持仓透视的同一条接口
// (/api/market/[cid]/holders,一次两个上游请求,同一份 2 分钟缓存、同一档限流),这一页
// 别的数都不打上游。读到的留在这一页的内存里,换看法、排序、筛选都不丢;刷新页面就没了。

export type HoldersEntry =
  | { state: "loading" }
  | { state: "ok"; split: HolderSplit }
  | { state: "error"; limited: boolean; message: string };

/** 这一页读过的持有人:按 conditionId。同一个市场同时只发一次。 */
export function useHolders(): {
  entries: ReadonlyMap<string, HoldersEntry>;
  load: (conditionId: string) => void;
} {
  const [entries, setEntries] = useState<Map<string, HoldersEntry>>(
    () => new Map(),
  );
  const inflight = useRef(new Set<string>());
  const load = useCallback((cid: string) => {
    if (inflight.current.has(cid)) return;
    inflight.current.add(cid);
    setEntries((m) => new Map(m).set(cid, { state: "loading" }));
    void (async () => {
      let next: HoldersEntry;
      try {
        const res = await fetch(`/api/market/${cid}/holders`);
        const j = (await res.json()) as Parameters<typeof holderSplit>[0] & {
          error?: string;
        };
        const split = res.ok && !j.error ? holderSplit(j) : null;
        next = split
          ? { state: "ok", split }
          : {
              state: "error",
              limited: res.status === 429,
              message: j.error ?? `HTTP ${res.status}`,
            };
      } catch (e) {
        next = {
          state: "error",
          limited: false,
          message: e instanceof Error ? e.message : String(e),
        };
      }
      inflight.current.delete(cid);
      setEntries((m) => new Map(m).set(cid, next));
    })();
  }, []);
  return useMemo(() => ({ entries, load }), [entries, load]);
}

/** 排序用:读到了是第一个结果那边的份额,别的是 null(排在最后)。 */
export function holdersShare(e: HoldersEntry | undefined): number | null {
  return e?.state === "ok" ? shareOf(e.split.v0, e.split.v1) : null;
}

/** 导出用:读到了是一边的现值(美元),别的是 null(空格子)。 */
export function holderSide(
  e: HoldersEntry | undefined,
  side: 0 | 1,
): number | null {
  if (e?.state !== "ok") return null;
  return side === 0 ? e.split.v0 : e.split.v1;
}

export function HoldersCell({
  entry,
  onLoad,
  outcome0,
  outcome1,
  locale,
}: {
  entry: HoldersEntry | undefined;
  onLoad: () => void;
  outcome0: string | null;
  outcome1: string | null;
  locale: string;
}) {
  const { t } = useLang();
  if (!entry) {
    return (
      <button
        type="button"
        className="ds-btn ds-btn--sm"
        title={t(
          "读一次 Polymarket 给的每边前 100 名持有人（两次上游请求）。读到的留在这一页上，刷新页面就没了。",
        )}
        onClick={onLoad}
      >
        {t("读取")}
      </button>
    );
  }
  if (entry.state === "loading") {
    return <span className="muted">{t("读取中…")}</span>;
  }
  if (entry.state === "error") {
    return (
      <span className="cell-stack">
        <span className="muted" title={entry.message}>
          {entry.limited ? t("读得太勤了，稍后再试") : t("没读到")}
        </span>
        <button type="button" className="ds-btn ds-btn--sm" onClick={onLoad}>
          {t("重试")}
        </button>
      </span>
    );
  }
  const s = entry.split;
  const time = new Date(s.at * 1000).toLocaleTimeString(locale, {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  return (
    <span
      className="cell-stack"
      title={t(
        "前 100 名持有人按现值：{o0} {v0}（{n0} 个钱包），{o1} {v1}（{n1} 个钱包）。{time} 读的。",
        {
          o0: outcome0 ?? t("第一个结果"),
          v0: usdShort(s.v0),
          n0: s.n0,
          o1: outcome1 ?? t("第二个结果"),
          v1: usdShort(s.v1),
          n1: s.n1,
          time,
        },
      )}
    >
      <span>{sharePct(shareOf(s.v0, s.v1))}</span>
      <span className="cell-sub">
        {usdShort(s.v0)} : {usdShort(s.v1)}
      </span>
    </span>
  );
}
