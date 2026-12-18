"use client";

import { useId, useState, type ReactNode } from "react";
import {
  activeFilterDims,
  FILTER_CAT_OTHER,
  FILTER_DIMS,
  FILTER_MIN_USD_CHOICES,
  FILTER_WINDOWS,
  type FilterDim,
  type FilterMinUsd,
  type FilterWindow,
  type SiteFilter,
} from "../../lib/siteFilterRules";
import { usdShort } from "../format";
import { useLang } from "../i18n";
import { catLabelFineT, CaveatChip, Segmented } from "../ui";

// 全局筛选条(Coinglass 方向第二期 ⑤,2026-11-11):顶栏下面的一条,品类、时间窗、
// 最小金额、只看自选。行情类页面都放它,读的是同一份状态(./siteFilterStore.ts),
// 所以换一页筛选还在。每一样管什么写在 lib/siteFilterRules.ts 的文件头,每一页照那个
// 意思用;这一页具体哪几块跟着走,由页面写进 caveat(条右边的「筛选管什么」)。
//
// 这个组件只摆:状态、拉数据、往地址栏回写都是页面的事。页面把它放在 <main> 前面。
//
// 手机上收成一行(「筛选」钮 + 现在选的是什么),点开才是那几样控件:四样控件摊开
// 要占小半屏,而大多数时候访客只是来看数的。

export interface FilterCatOption {
  /** gamma 的品类名,或 FILTER_CAT_OTHER。 */
  key: string;
  markets: number;
}

export function FilterBar({
  dims = FILTER_DIMS,
  ready,
  filter,
  onChange,
  onClear,
  cats,
  watchCount,
  caveat,
}: {
  /** 这一页读哪几样;不读的那几样不摆。 */
  dims?: readonly FilterDim[];
  /** 筛选认领过没有(useSiteFilter 的 ready);之前控件是灰的,点不了。 */
  ready: boolean;
  filter: SiteFilter;
  onChange: (p: Partial<SiteFilter>) => void;
  onClear: () => void;
  /** 品类下拉里的选项(按页面想要的顺序);数据还没到是 null。 */
  cats: readonly FilterCatOption[] | null;
  /** 访客有几个自选市场。 */
  watchCount: number;
  /** 这一页上筛选管什么、不管什么:几个 <li>。后面接着每一页都一样的那几条。 */
  caveat?: ReactNode;
}) {
  const { t } = useLang();
  const [open, setOpen] = useState(false);
  const controlsId = useId();
  const has = (d: FilterDim): boolean => dims.includes(d);
  const active = activeFilterDims(filter, dims);

  const catName = (key: string): string =>
    key === FILTER_CAT_OTHER ? t("其他") : catLabelFineT(t, key, null);
  // 逐个写成字面量:翻译覆盖率测试只认得 t("…") 字面量。
  const winLabel: Record<FilterWindow, string> = {
    "1h": "1h",
    "4h": "4h",
    "24h": "24h",
    "7d": t("7 日"),
  };

  // 手机上收起来的时候,这一行说现在选的是什么。
  const summary = [
    has("cat")
      ? filter.cat == null
        ? t("全部品类")
        : catName(filter.cat)
      : null,
    has("win") ? winLabel[filter.win] : null,
    has("min") ? `≥ ${usdShort(filter.min)}` : null,
    has("watch") && filter.watch ? t("自选") : null,
  ]
    .filter(Boolean)
    .join(" · ");

  const catMissing =
    filter.cat != null && !(cats ?? []).some((o) => o.key === filter.cat);

  return (
    // 一个带名字的 section 就是一个区域地标：筛选条在有些页上排在 <main> 外面，不进任何地标的
    // 内容读屏跳不过去（axe 的 region，Z12）。
    <section
      className="gfilter"
      aria-label={t("全局筛选")}
      data-open={open ? "1" : undefined}
    >
      <div className="gfilter__inner">
        <button
          type="button"
          className="ds-btn ds-btn--sm gfilter__toggle"
          aria-expanded={open}
          aria-controls={controlsId}
          onClick={() => setOpen((v) => !v)}
        >
          {t("筛选")}
          {active.length > 0 ? (
            <span className="gfilter__count">{active.length}</span>
          ) : null}
          <span className="ds-btn__caret" aria-hidden />
        </button>
        <span className="gfilter__summary">{summary}</span>

        <fieldset
          id={controlsId}
          className="gfilter__controls"
          disabled={!ready}
        >
          {has("cat") ? (
            <label className="filter-row">
              <span className="filter-row__label">{t("品类")}</span>
              <select
                className="ds-input dt__select"
                value={filter.cat ?? ""}
                onChange={(e) => onChange({ cat: e.target.value || null })}
              >
                <option value="">{t("全部品类")}</option>
                {(cats ?? []).map((o) => (
                  <option key={o.key} value={o.key}>
                    {catName(o.key)} · {o.markets}
                  </option>
                ))}
                {catMissing && filter.cat != null ? (
                  <option value={filter.cat}>
                    {cats == null
                      ? catName(filter.cat)
                      : `${catName(filter.cat)} · 0`}
                  </option>
                ) : null}
              </select>
            </label>
          ) : null}
          {has("win") ? (
            <div className="filter-row">
              <span className="filter-row__label">{t("时间窗")}</span>
              <Segmented<FilterWindow>
                ariaLabel={t("时间窗")}
                options={FILTER_WINDOWS.map((w) => ({
                  label: winLabel[w],
                  value: w,
                }))}
                value={filter.win}
                onChange={(win) => onChange({ win })}
              />
            </div>
          ) : null}
          {has("min") ? (
            <div className="filter-row">
              <span className="filter-row__label">{t("最小金额")}</span>
              <Segmented<FilterMinUsd>
                ariaLabel={t("最小金额")}
                options={FILTER_MIN_USD_CHOICES.map((v) => ({
                  label: `≥ ${usdShort(v)}`,
                  value: v,
                }))}
                value={filter.min}
                onChange={(min) => onChange({ min })}
              />
            </div>
          ) : null}
          {has("watch") ? (
            <button
              type="button"
              className={
                filter.watch
                  ? "ds-btn ds-btn--sm ds-btn--active"
                  : "ds-btn ds-btn--sm"
              }
              aria-pressed={filter.watch}
              title={t("只显示加了星标的市场。自选只存在这台设备的浏览器里。")}
              onClick={() => onChange({ watch: !filter.watch })}
            >
              {watchCount > 0
                ? t("只看自选 {n}", { n: watchCount })
                : t("只看自选")}
            </button>
          ) : null}
        </fieldset>

        <span className="gfilter__aside">
          {active.length > 0 ? (
            <button
              type="button"
              className="filter-clear"
              disabled={!ready}
              onClick={onClear}
            >
              {t("清除筛选")}
            </button>
          ) : null}
          <CaveatChip label={t("筛选管什么")} heading={t("这条筛选管什么")}>
            <ul style={{ margin: 0, paddingLeft: "1.2em" }}>
              {caveat}
              <li>
                {t(
                  "筛选写在地址栏里：把链接发给别人，打开是同一组筛选（「只看自选」看的是对方自己的自选）。它也记在这台设备上：换一页、下次再来还是它。",
                )}
              </li>
              {has("watch") ? (
                <li>
                  {t(
                    "自选只存在这台设备的浏览器里。「只看自选」是在浏览器里筛的，自选的市场不会发给服务器。",
                  )}
                </li>
              ) : null}
              {has("min") ? (
                <li>
                  {t(
                    "最小金额的三档就是本站存下来的三条线（单笔 $2,000、$10,000、$50,000 起），每一档都是实数，不是估的。",
                  )}
                </li>
              ) : null}
            </ul>
          </CaveatChip>
        </span>
      </div>
    </section>
  );
}
