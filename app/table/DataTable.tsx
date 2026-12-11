"use client";

import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { buildCsv, csvFileName } from "../../lib/tableCsv";
import { AmountBar, ShareBar, SignedBar, SplitBar } from "../charts/Bars";
import { columnScale } from "../charts/barGeometry";
import { count } from "../format";
import { useLang } from "../i18n";
import { useSession } from "../session";
import { Segmented } from "../ui";
import {
  columnsKey,
  csvMatrix,
  DENSITY_KEY,
  EMPTY_PREFS,
  nextSort,
  parseColumnPrefs,
  parseDensity,
  sinkRows,
  sortRows,
  toggleColumn,
  visibleKeys,
  type ColumnCsv,
  type ColumnPrefs,
  type Density,
  type SortDir,
  type SortState,
  type SortValue,
} from "./tableModel";

// 共用总表(Coinglass 方向第二期,2026-11-10)。行情类页面的大表都用它:全市场总表先用,
// 以后的榜单、品类页、事件表照着拼。模型(排序、列、行高)在 ./tableModel,有测试;这里只摆。
//
// 它管的事:
//   - 点表头排序。排序是页面的状态(页面把它写进地址栏),这里只负责排和画箭头;
//     没有读数的行永远排在最后。
//   - 表头和第一列固定:表在自己的框里上下左右滚(.dt__scroll),不跟着页面滚。右边
//     还有没露出来的列时,框的右沿有一道渐暗的边。换了排序,框滚回顶上。
//   - 「列」:访客勾掉或勾上的列记在这台设备上(localStorage),每张表各记各的。
//     正在按它排序的那一列一直显示(不改记着的设置),在「列」里是勾着、点不动的。
//   - 行高:紧凑是默认,「舒适」记在这台设备上,所有总表共用一个设置。
//   - 行数多的时候先画前 cap 行,其余点一下再画;排序和页面上的合计始终按全部行算。
//   - 手机上不横向滚动:每行折成一张卡片(globals.css 的 .dt 一节),排序改用下拉;
//     标了 minor 的列在手机上默认不显示(卡片每多一格就多一截高度),「列」里可以勾上。
//   - 「导出 CSV」(2026-11-12,G31):这张表现在的样子 —— 页面筛过的全部行(不只是先画的
//     那一截)、现在的排序、现在显示的列,在浏览器里生成。每一列写什么见 DataColumn.csv;
//     会员才能导出(useSession().csvExport,layout 按档位算),别人点了是一句说明。
//   - 单元格图(2026-11-13,图表化 V4):给了 DataColumn.bar 的列,格子里的数下面画一根细条
//     (CellBar)。金额和正负条的刻度按全部的行算,换排序、点「显示其余」都不改条的长短。
//
// 它不管的事:筛选、拉数据、「—」的图例(页面通过 toolbar 和 footer 放进来)。

/**
 * 单元格图(图表化 V4):数下面一根细条,帮眼睛在一列里比大小。条是 aria-hidden,读屏读上面
 * 的数;value 是 null 的格子不画条(没读数不是 0)。
 *   - amount:金额(灰),刻度是表里全部的行(页面筛过的,不只是先画的那一截)里最大的那个。
 *   - signed:正负(涨绿跌红),以中线为 0,刻度是全部的行里绝对值最大的;neutral 时两边都是
 *     灰的(正负不说涨跌,比如加总偏离)。
 *   - share:0–1 的份额或概率(灰),刻度固定;mid 在 50% 处留一道缺口。
 *   - split:两边各占多少。outcome 是两个结果(身份色 1、2,第一个结果在左),trade 是买和卖
 *     (绿、红)。两边都是 0 不画。
 * partial 的条画浅:这一格的数只读到一部分,是下限。
 */
export type CellBar<R> =
  | {
      kind: "amount" | "signed";
      value: (row: R) => number | null | undefined;
      partial?: (row: R) => boolean;
      neutral?: boolean;
    }
  | {
      kind: "share";
      value: (row: R) => number | null | undefined;
      mid?: boolean;
    }
  | {
      kind: "split";
      value: (row: R) => readonly [number, number] | null | undefined;
      tone?: "outcome" | "trade";
    };

export interface DataColumn<R> {
  key: string;
  /** 表头,已经过 t()。 */
  label: string;
  /** 表头的悬停说明:这一列的口径。 */
  tip?: string;
  /** 「列」菜单、手机卡片和排序下拉里用的名字;缺省同 label。 */
  menuLabel?: string;
  align?: "right";
  /** 给了就能排序。 */
  sortValue?: (row: R) => SortValue;
  /** 第一次点这一列时的方向;缺省降序(数字列先看大的)。 */
  firstDir?: SortDir;
  render: (row: R) => ReactNode;
  /** 不能藏的列(第一列)。 */
  locked?: boolean;
  /** 默认不显示,要在「列」里勾上。 */
  defaultHidden?: boolean;
  /** 次要的列:手机上默认不显示,宽屏照常(见 tableModel 的 ColumnChoice.minor)。 */
  minor?: boolean;
  /** 手机卡片里:head 是卡头(不带小标,占满一行),wide 带小标、占两格宽。 */
  card?: "head" | "wide";
  /** 这一列至少多宽(像素)。 */
  minWidth?: number;
  /** 内容可以换行(市场名)。 */
  wrap?: boolean;
  /**
   * 导出 CSV 时这一列写什么(原始读数,格式见 lib/tableCsv.ts)。不给就用 sortValue;
   * 给数组是拆成几列(市场名之外再给 conditionId),false 是不导出。没有 sortValue 也没给
   * 这一项的列不导出。
   */
  csv?: ColumnCsv<R>;
  /** 格子里的数下面画一根细条(见 CellBar)。 */
  bar?: CellBar<R>;
}

/** 格子里的东西:有 bar 的列在数下面加一根细条;scale 是这一列的刻度(金额、正负条)。 */
function cellContent<R>(
  c: DataColumn<R>,
  row: R,
  scale: number | undefined,
): ReactNode {
  const body = c.render(row);
  const b = c.bar;
  if (!b) return body;
  let bar: ReactNode;
  if (b.kind === "split") {
    const v = b.value(row);
    if (v == null) return body;
    bar = <SplitBar a={v[0]} b={v[1]} tone={b.tone} />;
  } else {
    const v = b.value(row);
    if (v == null || !Number.isFinite(v)) return body;
    bar =
      b.kind === "share" ? (
        <ShareBar value={v} mid={b.mid} />
      ) : b.kind === "signed" ? (
        <SignedBar
          value={v}
          maxAbs={scale ?? 0}
          partial={b.partial?.(row)}
          neutral={b.neutral}
        />
      ) : (
        <AmountBar value={v} max={scale ?? 0} partial={b.partial?.(row)} />
      );
  }
  return (
    <div className="cell-chart">
      {body}
      {bar}
    </div>
  );
}

function readLocal(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeLocal(key: string, value: string | null): void {
  try {
    if (value == null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // 存不下(隐私模式等)就只在这一次访问里生效
  }
}

/** 和 globals.css 里把表折成卡片的那条断点是同一个数。 */
const NARROW_QUERY = "(max-width: 640px)";

/** 现在是不是窄屏(表折成了卡片)。服务端和首帧按宽屏算,挂载后跟着窗口走。 */
function useNarrow(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const mq = window.matchMedia(NARROW_QUERY);
      mq.addEventListener("change", onChange);
      return () => mq.removeEventListener("change", onChange);
    },
    () => window.matchMedia(NARROW_QUERY).matches,
    () => false,
  );
}

function ColumnMenu<R>({
  columns,
  shown,
  forced,
  dirty,
  onToggle,
  onReset,
}: {
  columns: readonly DataColumn<R>[];
  shown: ReadonlySet<string>;
  /** 正在按它排序的那一列:一直显示,这里勾着、点不动。 */
  forced: string | null;
  dirty: boolean;
  onToggle: (key: string) => void;
  onReset: () => void;
}) {
  const { t } = useLang();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);
  const menuId = useId();

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={ref} className="dt-cols">
      <button
        type="button"
        className="ds-btn ds-btn--sm"
        aria-expanded={open}
        aria-controls={menuId}
        onClick={() => setOpen((v) => !v)}
      >
        {t("列")}
        <span className="ds-btn__caret" aria-hidden />
      </button>
      <div
        id={menuId}
        className="dt-cols__menu"
        role="group"
        aria-label={t("选择显示哪些列")}
        hidden={!open}
      >
        <div className="dt-cols__list">
          {columns
            .filter((c) => !c.locked)
            .map((c) => (
              <label
                key={c.key}
                className="dt-cols__item"
                title={
                  c.key === forced
                    ? t("正在按这一列排序，排着的时候它一直显示。")
                    : undefined
                }
              >
                <input
                  type="checkbox"
                  checked={shown.has(c.key)}
                  disabled={c.key === forced}
                  onChange={() => onToggle(c.key)}
                />
                <span>{c.menuLabel ?? c.label}</span>
              </label>
            ))}
        </div>
        <div className="dt-cols__foot">
          <span>{t("只记在这台设备上")}</span>
          {dirty ? (
            <button type="button" className="filter-clear" onClick={onReset}>
              {t("恢复默认")}
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/**
 * 「导出 CSV」:会员点了直接下载这张表现在的样子;别人点了打开一句说明(登录或开通会员),
 * 和「列」菜单一样点外面或按 Esc 关。
 */
function ExportCsv<R>({
  name,
  columns,
  rows,
}: {
  name: string;
  /** 现在显示的列,按显示的顺序。 */
  columns: readonly DataColumn<R>[];
  /** 筛过、排好的全部行。 */
  rows: readonly R[];
}) {
  const { t } = useLang();
  const { csvExport, signedIn } = useSession();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);
  const noteId = useId();

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const download = (): void => {
    const m = csvMatrix(columns, rows);
    const blob = new Blob([buildCsv(m.header, m.rows)], {
      type: "text/csv;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = csvFileName(name, Date.now());
    document.body.appendChild(a);
    a.click();
    a.remove();
    // 下一轮再收回地址:有的浏览器在 click() 返回之后才开始读它。
    setTimeout(() => URL.revokeObjectURL(url), 0);
  };

  return (
    <div ref={ref} className="dt-export">
      <button
        type="button"
        className="ds-btn ds-btn--sm"
        title={t(
          "导出这张表现在的样子：筛选之后的全部 {n} 行、现在的排序、显示的列",
          { n: count(rows.length) },
        )}
        aria-expanded={csvExport ? undefined : open}
        aria-controls={csvExport ? undefined : noteId}
        disabled={rows.length === 0}
        onClick={() => (csvExport ? download() : setOpen((v) => !v))}
      >
        {t("导出 CSV")}
      </button>
      {csvExport ? null : (
        <div id={noteId} className="dt-export__note" hidden={!open}>
          <p>
            {t(
              "导出 CSV 是会员权益：每张总表都能一键导出当前的筛选、排序和显示的列。",
            )}
          </p>
          <p>
            {signedIn ? (
              <a href="/me?tab=membership">{t("开通会员")} →</a>
            ) : (
              <a href="/login">{t("登录")} →</a>
            )}
          </p>
        </div>
      )}
    </div>
  );
}

export function DataTable<R>({
  id,
  ariaLabel,
  columns,
  rows,
  rowKey,
  sort,
  onSort,
  sinkRow,
  toolbar,
  empty,
  footer,
  cap = 100,
  capNarrow,
  moreNote,
  csvName,
  exportable = true,
}: {
  /** 这张表的名字:本机按它记列设置。 */
  id: string;
  /** 给读屏的表名(已过 t())。 */
  ariaLabel: string;
  columns: readonly DataColumn<R>[];
  /** 筛选之后的行;排序在这里做。 */
  rows: readonly R[];
  rowKey: (row: R) => string;
  sort: SortState;
  onSort: (next: SortState) => void;
  /** 这些行不管按哪一列排都放在最后(组内照样按当前排序)。不给就不沉底。 */
  sinkRow?: (row: R) => boolean;
  /** 工具条左边:页面自己的筛选。 */
  toolbar?: ReactNode;
  /** 一行都没有的时候放什么。必须有话说,不能是空的。 */
  empty: ReactNode;
  /** 表下面的说明条(「—」的图例、口径)。 */
  footer?: ReactNode;
  /** 先画多少行。 */
  cap?: number;
  /** 手机上(表折成了卡片,一行有一屏的三分之一高)先画多少行;不给就和 cap 一样。 */
  capNarrow?: number;
  /** 「显示其余 N 行」旁边那句话;不给就是「排序和上面的合计已经算上全部 N 行」。 */
  moreNote?: ReactNode;
  /** 导出的文件名里这张表叫什么;不给用 id。 */
  csvName?: string;
  /**
   * 有没有「导出 CSV」,默认有。别家的数据不能再分发的表传 false(跨平台价差那页的 Kalshi
   * 报价),按钮就不画。
   */
  exportable?: boolean;
}) {
  const { t } = useLang();
  // 首帧用默认值(服务端渲染没有 localStorage),挂载后再读本机存的。
  const [prefs, setPrefs] = useState<ColumnPrefs>(EMPTY_PREFS);
  const [density, setDensity] = useState<Density>("compact");
  const [showAll, setShowAll] = useState(false);
  const narrow = useNarrow();
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setPrefs(parseColumnPrefs(readLocal(columnsKey(id))));
    setDensity(parseDensity(readLocal(DENSITY_KEY)));
  }, [id]);

  // 滚动框的两个边:横向滚开了没有(第一列右边那条线),右边还有没有没露出来的列(框
  // 右沿那道渐暗的边)。直接改属性,不为它重画整张表。
  const markEdges = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const x = el.scrollLeft > 0 ? "1" : "0";
    if (el.dataset.x !== x) el.dataset.x = x;
    const frame = el.parentElement;
    if (!frame) return;
    const more =
      el.scrollLeft + el.clientWidth < el.scrollWidth - 1 ? "1" : "0";
    if (frame.dataset.more !== more) frame.dataset.more = more;
  }, []);
  // 每次重画之后量一次(列数、行高、行数都会改表宽),窗口变宽变窄时再量。
  useEffect(() => {
    markEdges();
  });
  const isEmpty = rows.length === 0;
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(markEdges);
    ro.observe(el);
    return () => ro.disconnect();
    // 空表没有滚动框;从空变成有行的时候要重新挂上。
  }, [markEdges, isEmpty]);
  // 换了排序:滚回顶上,看见的是新顺序的头几行,不是中间某一段。
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0 });
  }, [sort.key, sort.dir]);

  const savePrefs = (next: ColumnPrefs): void => {
    setPrefs(next);
    const untouched = next.shown.length === 0 && next.hidden.length === 0;
    writeLocal(columnsKey(id), untouched ? null : JSON.stringify(next));
  };
  const changeDensity = (next: Density): void => {
    setDensity(next);
    writeLocal(DENSITY_KEY, next === "compact" ? null : next);
  };

  // 正在按它排序的那一列(要真的是一列能排序的)一直显示。
  const sortedKey = useMemo(
    () =>
      columns.find((c) => c.key === sort.key && c.sortValue != null)?.key ??
      null,
    [columns, sort.key],
  );
  const shownKeys = useMemo(
    () => new Set(visibleKeys(columns, prefs, narrow, sortedKey)),
    [columns, prefs, narrow, sortedKey],
  );
  const shown = useMemo(
    () => columns.filter((c) => shownKeys.has(c.key)),
    [columns, shownKeys],
  );
  const sortable = useMemo(
    () => columns.filter((c) => c.sortValue != null),
    [columns],
  );
  const sorted = useMemo(() => {
    const col = columns.find((c) => c.key === sort.key);
    const ordered = col?.sortValue
      ? sortRows(rows, col.sortValue, sort.dir)
      : [...rows];
    return sinkRow ? sinkRows(ordered, sinkRow) : ordered;
  }, [rows, columns, sort, sinkRow]);
  // 单元格图的刻度:按全部的行算,换排序、点「显示其余」都不改条的长短。
  const barScales = useMemo(() => {
    const m = new Map<string, number>();
    for (const c of columns) {
      const b = c.bar;
      if (b && (b.kind === "amount" || b.kind === "signed")) {
        m.set(c.key, columnScale(b.kind, rows.map(b.value)));
      }
    }
    return m;
  }, [columns, rows]);

  const firstRows = narrow && capNarrow != null ? capNarrow : cap;
  const visible = showAll ? sorted : sorted.slice(0, firstRows);
  const hiddenCount = sorted.length - visible.length;
  const firstKey = shown[0]?.key;
  const dirty = prefs.shown.length > 0 || prefs.hidden.length > 0;

  return (
    <div className="dt" data-density={density}>
      <div className="dt__bar">
        {toolbar}
        <div className="dt__tools">
          {/* 手机上表头不显示(行折成了卡片),排序改用这个下拉。 */}
          <span className="dt__sort">
            <label>
              <span className="filter-row__label">{t("排序")}</span>
              <select
                className="ds-input dt__select"
                value={sort.key}
                onChange={(e) => {
                  const col = sortable.find((c) => c.key === e.target.value);
                  if (col) {
                    onSort({ key: col.key, dir: col.firstDir ?? "desc" });
                  }
                }}
              >
                {sortable.map((c) => (
                  <option key={c.key} value={c.key}>
                    {c.menuLabel ?? c.label}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              className="ds-btn ds-btn--sm"
              onClick={() =>
                onSort({
                  key: sort.key,
                  dir: sort.dir === "desc" ? "asc" : "desc",
                })
              }
            >
              {sort.dir === "desc" ? t("从大到小") : t("从小到大")}
            </button>
          </span>
          <ColumnMenu
            columns={columns}
            shown={shownKeys}
            forced={sortedKey}
            dirty={dirty}
            onToggle={(key) =>
              savePrefs(toggleColumn(columns, prefs, key, narrow))
            }
            onReset={() => savePrefs(EMPTY_PREFS)}
          />
          <span className="dt__density">
            <Segmented<Density>
              ariaLabel={t("行高")}
              options={[
                { label: t("紧凑"), value: "compact" },
                { label: t("舒适"), value: "cozy" },
              ]}
              value={density}
              onChange={changeDensity}
            />
          </span>
          {exportable ? (
            <ExportCsv name={csvName ?? id} columns={shown} rows={sorted} />
          ) : null}
        </div>
      </div>

      {isEmpty ? (
        <div className="dt__empty">{empty}</div>
      ) : (
        <div className="dt__frame">
          <div
            ref={scrollRef}
            className="dt__scroll"
            role="region"
            aria-label={ariaLabel}
            tabIndex={0}
            onScroll={markEdges}
          >
            <table className="ds-table">
              <thead>
                <tr>
                  {shown.map((c) => {
                    const active = sort.key === c.key && c.sortValue != null;
                    const cls = [
                      c.align === "right" ? "is-right" : "",
                      c.key === firstKey ? "dt-first" : "",
                    ]
                      .filter(Boolean)
                      .join(" ");
                    return (
                      <th
                        key={c.key}
                        scope="col"
                        className={cls || undefined}
                        style={
                          c.minWidth ? { minWidth: c.minWidth } : undefined
                        }
                        title={c.tip}
                        aria-sort={
                          active
                            ? sort.dir === "asc"
                              ? "ascending"
                              : "descending"
                            : undefined
                        }
                      >
                        {c.sortValue ? (
                          <button
                            type="button"
                            className="dt-sortbtn"
                            data-active={active}
                            onClick={() =>
                              onSort(
                                nextSort(sort, c.key, c.firstDir ?? "desc"),
                              )
                            }
                          >
                            {c.label}
                            {active ? (
                              <span className="dt-sortbtn__arrow" aria-hidden>
                                {sort.dir === "asc" ? "↑" : "↓"}
                              </span>
                            ) : null}
                          </button>
                        ) : (
                          c.label
                        )}
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {visible.map((row) => (
                  <tr key={rowKey(row)}>
                    {shown.map((c) => {
                      const cls = [
                        c.align === "right" ? "is-right" : "",
                        c.key === firstKey ? "dt-first" : "",
                        c.wrap ? "cell-wrap" : "",
                        c.card === "wide" ? "dt-wide" : "",
                      ]
                        .filter(Boolean)
                        .join(" ");
                      return (
                        <td
                          key={c.key}
                          className={cls || undefined}
                          data-label={
                            c.card === "head"
                              ? undefined
                              : (c.menuLabel ?? c.label)
                          }
                        >
                          {cellContent(c, row, barScales.get(c.key))}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {hiddenCount > 0 ? (
        <div className="note-strip dt__more">
          <button
            type="button"
            className="ds-btn ds-btn--sm"
            onClick={() => setShowAll(true)}
          >
            {t("显示其余 {n} 行", { n: count(hiddenCount) })}
          </button>
          <span>
            {moreNote ??
              t("排序和上面的合计已经算上全部 {n} 行", {
                n: count(sorted.length),
              })}
          </span>
        </div>
      ) : null}
      {footer}
    </div>
  );
}
