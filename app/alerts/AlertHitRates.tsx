"use client";

import { useMemo } from "react";
import type { SummaryAlert, SummaryOutcome } from "../../lib/outcomeStats";
import { RateBars, type RateBarGroup } from "../charts/RateBars";
import { count, DASH } from "../format";
import { Panel } from "../home/Panel";
import { useLang } from "../i18n";
import { HIT_MIN_CLUSTERS, hitGroups, type HitMark } from "./alertHitView";

// /alerts 的告警命中率条(图表化 V28,2026-11-13):页上那条「信号验证」的 10 分钟、1 小时、
// 24 小时方向命中,按告警类型拆开画成条,须线是按市场数聚簇的 95% 区间,整列对着 50% 的虚线
// (方向猜对的比例在 50% 附近,说明和抛硬币差不多)。样本和算法都和那条一样,读数在
// ./alertHitView.ts(有测试)。只是展示。

const SHADE: Record<HitMark, 1 | 2 | 3> = { dir10m: 1, dir1h: 2, dir24h: 3 };

const pct = (v: number | null): string =>
  v == null ? DASH : `${Math.round(v * 100)}%`;

export function AlertHitRates({
  alerts,
  outcomes,
  typeName,
}: {
  alerts: readonly SummaryAlert[];
  outcomes: Record<number, SummaryOutcome>;
  /** 类型 → 中文名(未经 t)。 */
  typeName: Record<string, string>;
}) {
  const { t } = useLang();
  const groups = useMemo(
    () => hitGroups(alerts, outcomes, Object.keys(typeName)),
    [alerts, outcomes, typeName],
  );
  if (groups.length === 0) return null;

  const markName: Record<HitMark, string> = {
    dir10m: t("10 分钟"),
    dir1h: t("1 小时"),
    dir24h: t("24 小时"),
  };
  const rows: RateBarGroup[] = groups.map((g) => {
    const name = g.key === "all" ? t("全部") : t(typeName[g.key] ?? g.key);
    return {
      key: g.key,
      label: name,
      sub: g.bars.every((b) => b.small) ? t("样本不足") : undefined,
      bars: g.bars.map((b) => ({
        key: b.mark,
        value: b.rate,
        lo: b.lo,
        hi: b.hi,
        shade: SHADE[b.mark],
        faded: b.small,
        text:
          b.total === 0
            ? `${markName[b.mark]} ${DASH}`
            : t("{mark} {rate} · {n} 条", {
                mark: markName[b.mark],
                rate: pct(b.rate),
                n: count(b.total),
              }),
        sr:
          b.total === 0
            ? t("{name}，{mark}：还没有能评的", {
                name,
                mark: markName[b.mark],
              })
            : t(
                "{name}，{mark}：方向对了 {hits}/{n}（{rate}），95% 区间 {lo}–{hi}，{m} 个市场{small}",
                {
                  name,
                  mark: markName[b.mark],
                  hits: count(b.hits),
                  n: count(b.total),
                  rate: pct(b.rate),
                  lo: pct(b.lo),
                  hi: pct(b.hi),
                  m: count(b.clusters),
                  small: b.small ? t("，样本不足") : "",
                },
              ),
        title:
          b.total === 0
            ? undefined
            : t("方向对了 {hits}/{n}，95% 区间 {lo}–{hi}，{m} 个市场", {
                hits: count(b.hits),
                n: count(b.total),
                lo: pct(b.lo),
                hi: pct(b.hi),
                m: count(b.clusters),
              }),
      })),
    };
  });

  return (
    <Panel
      actions
      title={t("告警命中率")}
      className="al-hits"
      caveat={
        <>
          <p>
            {t(
              "和上面那条「信号验证」同一批样本、同一个算法：列表里这些告警，按公开市价看告警之后 10 分钟、1 小时、24 小时价格往告警的方向走了没有（买入看涨、卖出看跌），±0.5¢ 以内算平局，不进分母；同一个共识升级重发的几条只算一条。不是你的成交。",
            )}
          </p>
          <p>
            {t(
              "须线是 95% 区间，按市场数算（同一个市场的几条告警共用一次结果）；不到 {n} 个市场的画浅，算样本不足。虚线是 50%：方向猜对的比例落在虚线附近，说明这类告警和抛硬币差不多。",
              { n: HIT_MIN_CLUSTERS },
            )}
          </p>
          <p>{t("后续价格是打开页面以后陆续算出来的，条会跟着长。")}</p>
        </>
      }
      note={
        <div className="al-hits__key">
          {(["dir10m", "dir1h", "dir24h"] as const).map((m) => (
            <span key={m}>
              <span className="al-hits__sw" data-shade={SHADE[m]} aria-hidden />
              {markName[m]}
            </span>
          ))}
          <span>{t("须线 = 95% 区间")}</span>
          <span>{t("虚线 = 50%")}</span>
        </div>
      }
    >
      <RateBars
        groups={rows}
        refValue={0.5}
        ariaLabel={t("各类告警 10 分钟、1 小时、24 小时后的方向命中率")}
      />
    </Panel>
  );
}
