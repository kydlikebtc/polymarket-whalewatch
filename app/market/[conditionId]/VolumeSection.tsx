"use client";

import { useLang } from "../../i18n";
import { InlineLoadError } from "../../ui";
import {
  useVolumeHistory,
  useVolumeRange,
  VolumeBody,
  volumeCaveatLines,
  volumeNote,
  VolumeRangeSwitch,
} from "../../volumeHistory/VolumeHistory";
import { SectionBar } from "./SectionBar";

// 市场卡第 09 段「成交额历史」(Coinglass 方向第三期 G13,2026-11-11)。这个市场每天单笔 ≥ $2k
// 的成交,按单笔金额分三档,数据在 /api/market/[conditionId]/volume(读市场日聚合,零上游),
// 和 04 未平仓量走势、08 组合单一样打开市场卡就读。图和读法与市场脉搏页、品类页的那一块是
// 同一套(app/volumeHistory/)。
export function VolumeSection({ conditionId }: { conditionId: string }) {
  const { t, lang } = useLang();
  const locale = lang === "en" ? "en-US" : "zh-CN";
  const {
    data: h,
    error,
    retry,
  } = useVolumeHistory(`/api/market/${conditionId}/volume`);
  const { ranges, range, setRange } = useVolumeRange(h);
  const notes = h && h.days.length > 0 ? volumeNote(h, range, t) : [];
  return (
    <section style={{ marginBottom: "var(--s-4)" }}>
      <div className="ds-card" style={{ overflow: "hidden" }}>
        <SectionBar
          n="09"
          title={t("成交额历史")}
          note={t("单笔 ≥$2k · 每天汇总一次 · 只展示")}
        />
        {error != null && (
          <div className="ds-empty" style={{ border: 0, borderRadius: 0 }}>
            <InlineLoadError error={error} center onRetry={retry} />
          </div>
        )}
        {error == null && h == null && (
          <div className="ds-empty" style={{ border: 0, borderRadius: 0 }}>
            {t("加载中…")}
          </div>
        )}
        {h != null && h.days.length === 0 && (
          <div className="ds-empty" style={{ border: 0, borderRadius: 0 }}>
            {h.first == null
              ? t(
                  "还没有汇总：引擎每天 UTC 0 点过后汇总前一天，部署后的第二天起这里就有柱。",
                )
              : t(
                  "本站从 {d} 起每天汇总单笔 ≥$2k 的成交，这个市场还没有过这样的成交。",
                  { d: h.first },
                )}
          </div>
        )}
        {h != null && h.days.length > 0 && (
          <>
            {ranges.length > 1 && (
              <div style={{ padding: "var(--s-3) var(--s-4) 0" }}>
                <VolumeRangeSwitch
                  ranges={ranges}
                  range={range}
                  onChange={setRange}
                />
              </div>
            )}
            <VolumeBody
              h={h}
              range={range}
              title={t("这个市场的成交额历史")}
              locale={locale}
            />
            <div className="note-strip" style={{ marginTop: "var(--s-3)" }}>
              {[...notes, ...volumeCaveatLines("market", t)].map((n) => (
                <div key={n}>{n}</div>
              ))}
            </div>
          </>
        )}
      </div>
    </section>
  );
}
