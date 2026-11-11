// 全局筛选的规则(Coinglass 方向第二期 ⑤,2026-11-11)。
//
// 行情类页面的顶栏下面有一条筛选:品类、时间窗、最小金额、只看自选。每一页读的是同一份
// 状态:写在地址栏里(发出去的链接打开是同一个视图),也记在这台设备上(换一页、下次再来
// 还是它)。这个文件是那份状态的全部规则:有哪几档、默认是什么、地址栏和本机存的字怎么读
// 怎么写。它不依赖任何别的模块:页面(浏览器)和接口(服务端验参数)读同一份。
//
// 四样各管什么(每一页照这个意思用,不另起一套):
//   品类       列哪些市场:只列这个品类的。
//   只看自选   列哪些市场:只列访客加了星标的。自选只存在访客自己的浏览器里,所以这一条
//              永远在浏览器里筛,市场 id 不发给服务器。
//   时间窗     「变了多少」「加起来多少」看多久:涨跌、大单净流、动作流往回看的时间。
//              自己就按几个时间窗各占一列的读数(总表里的 1h / 4h / 24h / 7 日涨跌)不跟它
//              变:每一列看的还是自己名字里的那一段,只是所选时间窗的那一列默认显示。
//   最小金额   大单从多少钱起算:大单净流只加单笔不小于它的成交,动作流只列金额不小于它的。
//              三档就是资金流小时桶的三条线(lib/flowBuckets.ts),所以每一档都是存下来的
//              实数,不是估的。
//
// 全站的指标(指标条上的全站未平仓量、24h 成交合计这些)不跟筛选走:它们说的是全站。

export const FILTER_DIMS = ["cat", "win", "min", "watch"] as const;
export type FilterDim = (typeof FILTER_DIMS)[number];

/** 时间窗。7d 在页面上写成「7 日」。 */
export const FILTER_WINDOWS = ["1h", "4h", "24h", "7d"] as const;
export type FilterWindow = (typeof FILTER_WINDOWS)[number];
export const DEFAULT_FILTER_WINDOW: FilterWindow = "24h";
/** 每个时间窗是几个小时。 */
export const FILTER_WINDOW_HOURS: Record<FilterWindow, number> = {
  "1h": 1,
  "4h": 4,
  "24h": 24,
  "7d": 168,
};

/** 最小金额(美元)。第一档是本站记大单的下限,所以它也是「不筛」。 */
export const FILTER_MIN_USD_CHOICES = [2_000, 10_000, 50_000] as const;
export type FilterMinUsd = (typeof FILTER_MIN_USD_CHOICES)[number];
export const DEFAULT_FILTER_MIN_USD: FilterMinUsd = 2_000;

/** 上游没给品类的市场归在「其他」。gamma 的品类名首字母大写,撞不上这两个词。 */
export const FILTER_CAT_OTHER = "other";
/** 地址栏里明说「不按品类筛」:带着它的链接打开一定是全部品类,不看本机记着什么。 */
export const FILTER_CAT_ALL = "all";
export const FILTER_CAT_MAX_LEN = 40;

export interface SiteFilter {
  /** gamma 的品类名、FILTER_CAT_OTHER,或 null = 全部品类。 */
  cat: string | null;
  win: FilterWindow;
  min: FilterMinUsd;
  watch: boolean;
}

export const DEFAULT_SITE_FILTER: SiteFilter = {
  cat: null,
  win: DEFAULT_FILTER_WINDOW,
  min: DEFAULT_FILTER_MIN_USD,
  watch: false,
};

/** 地址栏里的参数名。首页的老扫描器参数(app/home/legacyScanLink.ts)里没有这几个。 */
export const FILTER_PARAM: Record<FilterDim, string> = {
  cat: "cat",
  win: "win",
  min: "min",
  watch: "watch",
};

/** 本机记筛选的那个键。 */
export const FILTER_STORE_KEY = "ww.filter";

export function parseFilterWindow(
  raw: string | null | undefined,
): FilterWindow | null {
  return (FILTER_WINDOWS as readonly string[]).includes(raw ?? "")
    ? (raw as FilterWindow)
    : null;
}

export function parseFilterMinUsd(
  raw: string | number | null | undefined,
): FilterMinUsd | null {
  if (raw == null || raw === "") return null;
  const n = typeof raw === "number" ? raw : Number(raw);
  return (FILTER_MIN_USD_CHOICES as readonly number[]).includes(n)
    ? (n as FilterMinUsd)
    : null;
}

/** 品类:去掉首尾空白、截到上限;空的和「all」都是不筛。 */
export function parseFilterCat(raw: string | null | undefined): string | null {
  const cat = (raw ?? "").trim().slice(0, FILTER_CAT_MAX_LEN);
  return cat === "" || cat === FILTER_CAT_ALL ? null : cat;
}

/** 一个市场的品类在筛选里叫什么:没有品类的是「其他」。 */
export const filterCatKey = (category: string | null | undefined): string =>
  category || FILTER_CAT_OTHER;

/** 这个市场在不在选中的品类里;cat 是 null 就都在。 */
export const matchesFilterCat = (
  category: string | null | undefined,
  cat: string | null,
): boolean => cat == null || filterCatKey(category) === cat;

/**
 * 读地址栏。dims 是这一页读的那几样。
 *
 * 地址栏里一样都没有:返回 null,页面用本机记着的。只要有一样,这一页读的几样就全由地址栏
 * 定,没写的那几样是默认值:默认值不写进地址栏,所以「没写」就是发链接的人看到的默认。
 * 这一页不读的那几样不动。认不出来的值也回到默认,手改的地址造不出坏状态。
 */
export function filterFromSearch(
  search: URLSearchParams,
  dims: readonly FilterDim[],
): Partial<SiteFilter> | null {
  if (!dims.some((d) => search.has(FILTER_PARAM[d]))) return null;
  const out: Partial<SiteFilter> = {};
  for (const d of dims) {
    const raw = search.get(FILTER_PARAM[d]);
    if (d === "cat") out.cat = parseFilterCat(raw);
    else if (d === "win") {
      out.win = parseFilterWindow(raw) ?? DEFAULT_FILTER_WINDOW;
    } else if (d === "min") {
      out.min = parseFilterMinUsd(raw) ?? DEFAULT_FILTER_MIN_USD;
    } else out.watch = raw === "1";
  }
  return out;
}

/** 写回地址栏的参数:只写这一页读的那几样,等于默认的不写。 */
export function siteFilterEntries(
  f: SiteFilter,
  dims: readonly FilterDim[],
): Array<[key: string, value: string | null]> {
  const out: Array<[string, string | null]> = [];
  for (const d of dims) {
    if (d === "cat") out.push([FILTER_PARAM.cat, f.cat]);
    else if (d === "win") {
      out.push([
        FILTER_PARAM.win,
        f.win === DEFAULT_FILTER_WINDOW ? null : f.win,
      ]);
    } else if (d === "min") {
      out.push([
        FILTER_PARAM.min,
        f.min === DEFAULT_FILTER_MIN_USD ? null : String(f.min),
      ]);
    } else out.push([FILTER_PARAM.watch, f.watch ? "1" : null]);
  }
  return out;
}

/**
 * 一个「不带筛选」的站内链接要加的参数:明说全部品类,别的几样不写就是默认。给必须落在
 * 全部市场上的链接用(顶栏搜索的「看全部 N 个」):不带它的话,打开的是访客记着的筛选。
 */
export const FILTER_RESET_QUERY = `${FILTER_PARAM.cat}=${FILTER_CAT_ALL}`;

/** 读本机存的筛选;坏的、认不出来的那一样回到默认。 */
export function parseStoredFilter(raw: string | null): SiteFilter {
  if (!raw) return DEFAULT_SITE_FILTER;
  try {
    const v = JSON.parse(raw) as unknown;
    if (typeof v !== "object" || v === null || Array.isArray(v)) {
      return DEFAULT_SITE_FILTER;
    }
    const o = v as Record<string, unknown>;
    return {
      cat: typeof o.cat === "string" ? parseFilterCat(o.cat) : null,
      win:
        parseFilterWindow(typeof o.win === "string" ? o.win : null) ??
        DEFAULT_FILTER_WINDOW,
      min:
        parseFilterMinUsd(typeof o.min === "number" ? o.min : null) ??
        DEFAULT_FILTER_MIN_USD,
      watch: o.watch === true,
    };
  } catch {
    return DEFAULT_SITE_FILTER;
  }
}

/** 存进本机的字;全是默认就返回 null(把那个键删掉,不留一条没用的记录)。 */
export function storedFilter(f: SiteFilter): string | null {
  return activeFilterDims(f, FILTER_DIMS).length === 0
    ? null
    : JSON.stringify({ cat: f.cat, win: f.win, min: f.min, watch: f.watch });
}

/** dims 里现在不是默认值的那几样。 */
export function activeFilterDims(
  f: SiteFilter,
  dims: readonly FilterDim[],
): FilterDim[] {
  return dims.filter((d) => f[d] !== DEFAULT_SITE_FILTER[d]);
}

/** 把 dims 里的几样放回默认,别的不动。 */
export function clearFilterDims(
  f: SiteFilter,
  dims: readonly FilterDim[],
): SiteFilter {
  const next: SiteFilter = { ...f };
  for (const d of dims) {
    if (d === "cat") next.cat = DEFAULT_SITE_FILTER.cat;
    else if (d === "win") next.win = DEFAULT_SITE_FILTER.win;
    else if (d === "min") next.min = DEFAULT_SITE_FILTER.min;
    else next.watch = DEFAULT_SITE_FILTER.watch;
  }
  return next;
}

export const sameFilter = (a: SiteFilter, b: SiteFilter): boolean =>
  a.cat === b.cat && a.win === b.win && a.min === b.min && a.watch === b.watch;

/**
 * 接口读 win、min 两个参数(大单净流看多久、多少钱起):没带就是默认;带了但认不出来
 * 返回 null,接口答 400,不悄悄换成默认值。
 */
export function flowParamsFromSearch(
  search: URLSearchParams,
): { win: FilterWindow; min: FilterMinUsd } | null {
  const winRaw = search.get(FILTER_PARAM.win);
  const minRaw = search.get(FILTER_PARAM.min);
  const win =
    winRaw == null ? DEFAULT_FILTER_WINDOW : parseFilterWindow(winRaw);
  const min =
    minRaw == null ? DEFAULT_FILTER_MIN_USD : parseFilterMinUsd(minRaw);
  return win == null || min == null ? null : { win, min };
}
