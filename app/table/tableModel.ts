import type { CsvValue } from "../../lib/tableCsv";

// 共用总表的模型(纯函数,有测试):排序、哪些列显示、本机记住的列和行高、导出 CSV 的列。
// 组件 DataTable.tsx 只负责摆;页面自己管筛选和 URL。

export type SortDir = "asc" | "desc";
export interface SortState {
  key: string;
  dir: SortDir;
}

export type SortValue = number | string | null | undefined;

/**
 * 排序。没有读数(null / undefined / NaN)的行永远排在最后,不管升序降序:「—」不是
 * 最小的数。数字按大小,字符串按字典序(不分大小写)。同值保持原来的先后(稳定)。
 */
export function sortRows<R>(
  rows: readonly R[],
  value: (row: R) => SortValue,
  dir: SortDir,
): R[] {
  const sign = dir === "asc" ? 1 : -1;
  const keyed = rows.map((row, i) => {
    const v = value(row);
    const missing = v == null || (typeof v === "number" && Number.isNaN(v));
    return { row, i, v: missing ? null : v };
  });
  keyed.sort((a, b) => {
    if (a.v == null || b.v == null) {
      if (a.v == null && b.v == null) return a.i - b.i;
      return a.v == null ? 1 : -1;
    }
    let c: number;
    if (typeof a.v === "number" && typeof b.v === "number") c = a.v - b.v;
    else {
      c = String(a.v).localeCompare(String(b.v), "en", { sensitivity: "base" });
    }
    return c === 0 ? a.i - b.i : c * sign;
  });
  return keyed.map((k) => k.row);
}

/**
 * 沉底:sink 为真的行放到其余行后面,两组各自保持传进来的顺序(先排序,再沉底)。不给
 * sink 原样返回。/whales 官方榜用它把这段时间没有成交的行(赎回或转入的账面盈利)放到最后。
 */
export function sinkRows<R>(
  rows: readonly R[],
  sink?: ((row: R) => boolean) | null,
): R[] {
  if (!sink) return [...rows];
  const top: R[] = [];
  const bottom: R[] = [];
  for (const r of rows) (sink(r) ? bottom : top).push(r);
  return top.concat(bottom);
}

/** 点表头:换一列时用那一列的默认方向,同一列再点就反过来。 */
export function nextSort(
  current: SortState,
  key: string,
  firstDir: SortDir = "desc",
): SortState {
  if (current.key !== key) return { key, dir: firstDir };
  return { key, dir: current.dir === "desc" ? "asc" : "desc" };
}

export interface ColumnChoice {
  key: string;
  /** 不能藏的列(市场名)。 */
  locked?: boolean;
  /** 默认不显示,要在「列」里勾上。 */
  defaultHidden?: boolean;
  /**
   * 次要的列:窄屏(手机,一行折成一张卡片)上默认不显示,宽屏照常。卡片上每多一格就
   * 多一截高度,一千个市场的表在手机上先只放最要紧的几格,其余在「列」里勾上。
   */
  minor?: boolean;
}

/** 这一列在这一档屏宽上默认藏不藏。 */
const hiddenByDefault = (c: ColumnChoice, narrow: boolean): boolean =>
  Boolean(c.defaultHidden) || (narrow && Boolean(c.minor));

/** 本机记住的列:只记访客动过的,新加的列照它自己的默认。 */
export interface ColumnPrefs {
  shown: string[];
  hidden: string[];
}

export const EMPTY_PREFS: ColumnPrefs = { shown: [], hidden: [] };

/** 读本机存的列设置;坏了、不认识的一律当没存。 */
export function parseColumnPrefs(raw: string | null): ColumnPrefs {
  if (!raw) return EMPTY_PREFS;
  try {
    const v = JSON.parse(raw) as unknown;
    if (typeof v !== "object" || v === null) return EMPTY_PREFS;
    const list = (x: unknown): string[] =>
      Array.isArray(x)
        ? [...new Set(x.filter((k): k is string => typeof k === "string"))]
        : [];
    const o = v as { shown?: unknown; hidden?: unknown };
    return { shown: list(o.shown), hidden: list(o.hidden) };
  } catch {
    return EMPTY_PREFS;
  }
}

/**
 * 这一刻显示哪些列(按列定义的顺序)。narrow = 窄屏:次要的列默认不显示。访客自己勾过
 * 或去掉过的列,宽屏窄屏都照他的来。
 *
 * sortKey 是正在按它排序的那一列:它一直显示,不管默认藏不藏、访客去没去掉。行按一个
 * 看不见的数排着,访客看不出这张表为什么是这个顺序(带着 ?sort= 的链接打开时尤其是)。
 * 这只是这一刻的显示,不改访客记着的列设置:换一列排序,它就回到原来藏着的样子。
 */
export function visibleKeys(
  columns: readonly ColumnChoice[],
  prefs: ColumnPrefs,
  narrow = false,
  sortKey: string | null = null,
): string[] {
  const shown = new Set(prefs.shown);
  const hidden = new Set(prefs.hidden);
  return columns
    .filter((c) => {
      if (c.locked) return true;
      if (c.key === sortKey) return true;
      if (hidden.has(c.key)) return false;
      if (shown.has(c.key)) return true;
      return !hiddenByDefault(c, narrow);
    })
    .map((c) => c.key);
}

/**
 * 勾上或去掉一列;回到默认状态的列从记录里拿掉。默认状态按点的那一刻的屏宽算(narrow),
 * 记下来的选择两档屏宽都认。
 */
export function toggleColumn(
  columns: readonly ColumnChoice[],
  prefs: ColumnPrefs,
  key: string,
  narrow = false,
): ColumnPrefs {
  const col = columns.find((c) => c.key === key);
  if (!col || col.locked) return prefs;
  const visible = visibleKeys(columns, prefs, narrow).includes(key);
  const shown = prefs.shown.filter((k) => k !== key);
  const hidden = prefs.hidden.filter((k) => k !== key);
  if (visible) {
    // 要藏:默认显示的列记进 hidden,默认不显示的回到默认就行。
    if (!hiddenByDefault(col, narrow)) hidden.push(key);
  } else if (hiddenByDefault(col, narrow)) {
    shown.push(key);
  }
  return { shown, hidden };
}

export type Density = "compact" | "cozy";

/** 本机记住的行高;没存过或不认识的是紧凑。 */
export function parseDensity(raw: string | null): Density {
  return raw === "cozy" ? "cozy" : "compact";
}

export const DENSITY_KEY = "ww.density";
export const columnsKey = (tableId: string): string => `ww.cols.${tableId}`;

// ------------------------------------------------------------------ CSV 导出

/** CSV 里的一列:表头和每一行写什么(原始读数,见 lib/tableCsv.ts 的格式说明)。 */
export interface CsvField<R> {
  label: string;
  value: (row: R) => CsvValue;
}

/**
 * 一列在 CSV 里怎么写:false 是不导出;一个函数是导成一列(表头同这一列);一组 CsvField
 * 是拆成几列(市场名之外再给 conditionId、两边各一列……)。不给就用排序用的那个数,
 * 连排序的数都没有的列(迷你走势、操作按钮)不导出。
 */
export type ColumnCsv<R> =
  | false
  | ((row: R) => CsvValue)
  | readonly CsvField<R>[];

/** 算 CSV 只用得到列的这几样。 */
export interface CsvColumnLike<R> {
  label: string;
  menuLabel?: string;
  sortValue?: (row: R) => SortValue;
  csv?: ColumnCsv<R>;
}

/** 这几列(按给的顺序)在 CSV 里是哪些列。 */
export function csvFields<R>(
  columns: readonly CsvColumnLike<R>[],
): CsvField<R>[] {
  const out: CsvField<R>[] = [];
  for (const c of columns) {
    const label = c.menuLabel ?? c.label;
    if (c.csv === false) continue;
    if (Array.isArray(c.csv)) out.push(...(c.csv as readonly CsvField<R>[]));
    else if (typeof c.csv === "function") {
      out.push({ label, value: c.csv as (row: R) => CsvValue });
    } else if (c.sortValue) {
      const sv = c.sortValue;
      out.push({ label, value: (row) => sv(row) });
    }
  }
  return out;
}

/** 表头和每一行的格子:按给的列、给的行(已经筛过、排好)。 */
export function csvMatrix<R>(
  columns: readonly CsvColumnLike<R>[],
  rows: readonly R[],
): { header: string[]; rows: CsvValue[][] } {
  const fields = csvFields(columns);
  return {
    header: fields.map((f) => f.label),
    rows: rows.map((row) => fields.map((f) => f.value(row))),
  };
}
