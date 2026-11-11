import { describe, expect, it } from "vitest";
import { FLOW_FLOOR_USD, FLOW_LARGE_USD, FLOW_MID_USD } from "./flowBuckets";
import {
  DEFAULT_FEED_MIN_USD,
  FEED_MIN_USD_CHOICES,
  MOVER_WINDOWS,
} from "./overviewRules";
import {
  activeFilterDims,
  clearFilterDims,
  DEFAULT_FILTER_MIN_USD,
  DEFAULT_FILTER_WINDOW,
  DEFAULT_SITE_FILTER,
  FILTER_CAT_MAX_LEN,
  FILTER_DIMS,
  FILTER_MIN_USD_CHOICES,
  FILTER_PARAM,
  FILTER_RESET_QUERY,
  FILTER_WINDOW_HOURS,
  FILTER_WINDOWS,
  filterCatKey,
  filterFromSearch,
  flowParamsFromSearch,
  matchesFilterCat,
  parseFilterCat,
  parseFilterMinUsd,
  parseFilterWindow,
  parseStoredFilter,
  sameFilter,
  siteFilterEntries,
  storedFilter,
  type FilterDim,
  type SiteFilter,
} from "./siteFilterRules";

const q = (s: string): URLSearchParams => new URLSearchParams(s);
/** 把 siteFilterEntries 的结果拼成查询串(null 的不写),和页面的做法一样。 */
const toQuery = (entries: Array<[string, string | null]>): string => {
  const p = new URLSearchParams();
  for (const [k, v] of entries) if (v != null && v !== "") p.set(k, v);
  return p.toString();
};

describe("全局筛选有哪几档", () => {
  it("最小金额的三档就是资金流小时桶存下来的三条线(每一档都是实数)", () => {
    expect([...FILTER_MIN_USD_CHOICES]).toEqual([
      FLOW_FLOOR_USD,
      FLOW_MID_USD,
      FLOW_LARGE_USD,
    ]);
    // 第一档是本站记大单的下限,所以默认值就是「不筛」。
    expect(DEFAULT_FILTER_MIN_USD).toBe(FLOW_FLOOR_USD);
    // 鲸鱼动作流的金额档是同一份,不另起一套。
    expect(FEED_MIN_USD_CHOICES).toBe(FILTER_MIN_USD_CHOICES);
    expect(DEFAULT_FEED_MIN_USD).toBe(DEFAULT_FILTER_MIN_USD);
  });

  it("时间窗的每一档都是异动榜的一个窗口,小时数对得上", () => {
    expect([...FILTER_WINDOWS]).toEqual(["1h", "4h", "24h", "7d"]);
    for (const w of FILTER_WINDOWS) {
      expect(MOVER_WINDOWS).toContain(w);
    }
    expect(FILTER_WINDOW_HOURS).toEqual({
      "1h": 1,
      "4h": 4,
      "24h": 24,
      "7d": 168,
    });
    expect(FILTER_WINDOWS).toContain(DEFAULT_FILTER_WINDOW);
  });

  it("四样的参数名各不相同,默认值全是「不筛」", () => {
    expect(new Set(FILTER_DIMS.map((d) => FILTER_PARAM[d])).size).toBe(
      FILTER_DIMS.length,
    );
    expect(DEFAULT_SITE_FILTER).toEqual({
      cat: null,
      win: "24h",
      min: 2000,
      watch: false,
    });
    expect(activeFilterDims(DEFAULT_SITE_FILTER, FILTER_DIMS)).toEqual([]);
  });
});

describe("一样一样地读", () => {
  it("时间窗:只认那四档", () => {
    expect(parseFilterWindow("4h")).toBe("4h");
    expect(parseFilterWindow("7d")).toBe("7d");
    for (const bad of ["", "5m", "30m", "1H", "24", "1w", null, undefined]) {
      expect(parseFilterWindow(bad)).toBeNull();
    }
  });

  it("最小金额:只认那三档,数字和字符串都行", () => {
    expect(parseFilterMinUsd("10000")).toBe(10_000);
    expect(parseFilterMinUsd(50_000)).toBe(50_000);
    expect(parseFilterMinUsd("2000")).toBe(2000);
    for (const bad of [
      "",
      "5000",
      "10k",
      "1e4x",
      "-2000",
      0,
      null,
      undefined,
    ]) {
      expect(parseFilterMinUsd(bad)).toBeNull();
    }
  });

  it("品类:去空白、截到上限;空的和 all 都是不筛", () => {
    expect(parseFilterCat("  Pop Culture ")).toBe("Pop Culture");
    expect(parseFilterCat("other")).toBe("other");
    expect(parseFilterCat("")).toBeNull();
    expect(parseFilterCat("   ")).toBeNull();
    expect(parseFilterCat("all")).toBeNull();
    expect(parseFilterCat(null)).toBeNull();
    expect(parseFilterCat("x".repeat(200))).toHaveLength(FILTER_CAT_MAX_LEN);
  });

  it("没有品类的市场归在「其他」;cat 是 null 就都算", () => {
    expect(filterCatKey("Sports")).toBe("Sports");
    expect(filterCatKey("")).toBe("other");
    expect(filterCatKey(null)).toBe("other");
    expect(matchesFilterCat("Sports", null)).toBe(true);
    expect(matchesFilterCat(null, null)).toBe(true);
    expect(matchesFilterCat("Sports", "Sports")).toBe(true);
    expect(matchesFilterCat("Sports", "Politics")).toBe(false);
    expect(matchesFilterCat(null, "other")).toBe(true);
    expect(matchesFilterCat("", "other")).toBe(true);
    expect(matchesFilterCat("Sports", "other")).toBe(false);
    // 品类名分大小写:gamma 的名字首字母大写,「other」撞不上。
    expect(matchesFilterCat("Other", "other")).toBe(false);
  });
});

describe("读地址栏", () => {
  it("一样都没带:返回 null,页面用本机记着的", () => {
    expect(filterFromSearch(q(""), FILTER_DIMS)).toBeNull();
    // 页面自己的参数不算。
    expect(
      filterFromSearch(q("q=fed&sort=vol24&view=event"), FILTER_DIMS),
    ).toBe(null);
  });

  it("带了一样:这一页读的几样全由地址栏定,没写的是默认", () => {
    expect(filterFromSearch(q("win=4h"), FILTER_DIMS)).toEqual({
      cat: null,
      win: "4h",
      min: 2000,
      watch: false,
    });
    expect(
      filterFromSearch(q("cat=Sports&min=50000&watch=1"), FILTER_DIMS),
    ).toEqual({ cat: "Sports", win: "24h", min: 50_000, watch: true });
  });

  it("这一页不读的那几样不动(不在返回值里)", () => {
    const dims: FilterDim[] = ["cat", "watch"];
    expect(filterFromSearch(q("win=4h&min=10000"), dims)).toBeNull();
    expect(filterFromSearch(q("cat=Sports&win=4h"), dims)).toEqual({
      cat: "Sports",
      watch: false,
    });
  });

  it("认不出来的值回到默认,手改的地址造不出坏状态", () => {
    expect(
      filterFromSearch(q("cat=%20&win=2h&min=123&watch=yes"), FILTER_DIMS),
    ).toEqual(DEFAULT_SITE_FILTER);
  });

  it("cat=all 明说不带筛选:四样都回到默认", () => {
    expect(filterFromSearch(q(FILTER_RESET_QUERY), FILTER_DIMS)).toEqual(
      DEFAULT_SITE_FILTER,
    );
    expect(FILTER_RESET_QUERY).toBe("cat=all");
  });
});

describe("写回地址栏", () => {
  it("等于默认的不写", () => {
    expect(siteFilterEntries(DEFAULT_SITE_FILTER, FILTER_DIMS)).toEqual([
      ["cat", null],
      ["win", null],
      ["min", null],
      ["watch", null],
    ]);
    expect(toQuery(siteFilterEntries(DEFAULT_SITE_FILTER, FILTER_DIMS))).toBe(
      "",
    );
  });

  it("只写这一页读的那几样", () => {
    const f: SiteFilter = {
      cat: "Pop Culture",
      win: "7d",
      min: 10_000,
      watch: true,
    };
    expect(toQuery(siteFilterEntries(f, FILTER_DIMS))).toBe(
      "cat=Pop+Culture&win=7d&min=10000&watch=1",
    );
    expect(toQuery(siteFilterEntries(f, ["win", "min"]))).toBe(
      "win=7d&min=10000",
    );
    expect(toQuery(siteFilterEntries(f, ["cat", "win", "min"]))).toBe(
      "cat=Pop+Culture&win=7d&min=10000",
    );
  });

  it("写出去再读回来是同一组筛选", () => {
    const cases: SiteFilter[] = [
      { cat: "Sports", win: "1h", min: 50_000, watch: true },
      { cat: "other", win: "24h", min: 2000, watch: false },
      { cat: null, win: "4h", min: 2000, watch: false },
      { cat: null, win: "24h", min: 2000, watch: true },
      { cat: "A&B=C #1", win: "7d", min: 10_000, watch: false },
    ];
    for (const f of cases) {
      const back = filterFromSearch(
        q(toQuery(siteFilterEntries(f, FILTER_DIMS))),
        FILTER_DIMS,
      );
      expect({ ...DEFAULT_SITE_FILTER, ...back }).toEqual(f);
    }
  });
});

describe("本机记着的那一份", () => {
  it("全是默认就不留记录", () => {
    expect(storedFilter(DEFAULT_SITE_FILTER)).toBeNull();
  });

  it("存下去再读回来是同一组筛选", () => {
    const f: SiteFilter = {
      cat: "Sports",
      win: "4h",
      min: 10_000,
      watch: true,
    };
    expect(parseStoredFilter(storedFilter(f))).toEqual(f);
    const one: SiteFilter = { ...DEFAULT_SITE_FILTER, watch: true };
    expect(parseStoredFilter(storedFilter(one))).toEqual(one);
  });

  it("坏的、认不出来的那一样回到默认,别的照旧", () => {
    expect(parseStoredFilter(null)).toEqual(DEFAULT_SITE_FILTER);
    expect(parseStoredFilter("")).toEqual(DEFAULT_SITE_FILTER);
    expect(parseStoredFilter("{not json")).toEqual(DEFAULT_SITE_FILTER);
    expect(parseStoredFilter("[1,2]")).toEqual(DEFAULT_SITE_FILTER);
    expect(parseStoredFilter('"4h"')).toEqual(DEFAULT_SITE_FILTER);
    expect(parseStoredFilter("null")).toEqual(DEFAULT_SITE_FILTER);
    expect(
      parseStoredFilter(
        JSON.stringify({ cat: 7, win: "2h", min: "10000", watch: "1" }),
      ),
    ).toEqual(DEFAULT_SITE_FILTER);
    expect(
      parseStoredFilter(
        JSON.stringify({ cat: " Sports ", win: "9d", min: 50_000 }),
      ),
    ).toEqual({ cat: "Sports", win: "24h", min: 50_000, watch: false });
    // 以前的版本存过 cat: "all" 也没关系。
    expect(
      parseStoredFilter(JSON.stringify({ cat: "all", win: "1h" })),
    ).toEqual({ ...DEFAULT_SITE_FILTER, win: "1h" });
  });
});

describe("哪几样不是默认、放回默认、是不是同一组", () => {
  const f: SiteFilter = { cat: "Sports", win: "24h", min: 10_000, watch: true };

  it("activeFilterDims 只在给的那几样里数", () => {
    expect(activeFilterDims(f, FILTER_DIMS)).toEqual(["cat", "min", "watch"]);
    expect(activeFilterDims(f, ["win", "min"])).toEqual(["min"]);
    expect(activeFilterDims(f, ["win"])).toEqual([]);
  });

  it("clearFilterDims 只动给的那几样,不改原来的对象", () => {
    expect(clearFilterDims(f, ["cat", "watch"])).toEqual({
      cat: null,
      win: "24h",
      min: 10_000,
      watch: false,
    });
    expect(clearFilterDims(f, FILTER_DIMS)).toEqual(DEFAULT_SITE_FILTER);
    expect(clearFilterDims({ ...f, win: "1h" }, ["win", "min"])).toEqual({
      cat: "Sports",
      win: "24h",
      min: 2000,
      watch: true,
    });
    expect(f.cat).toBe("Sports");
  });

  it("sameFilter 四样都一样才算", () => {
    expect(sameFilter(f, { ...f })).toBe(true);
    expect(sameFilter(f, { ...f, cat: null })).toBe(false);
    expect(sameFilter(f, { ...f, win: "7d" })).toBe(false);
    expect(sameFilter(f, { ...f, min: 2000 })).toBe(false);
    expect(sameFilter(f, { ...f, watch: false })).toBe(false);
  });
});

describe("接口读 win 和 min", () => {
  it("没带就是默认", () => {
    expect(flowParamsFromSearch(q(""))).toEqual({ win: "24h", min: 2000 });
    expect(flowParamsFromSearch(q("cat=Sports"))).toEqual({
      win: "24h",
      min: 2000,
    });
  });

  it("带了就照着来", () => {
    expect(flowParamsFromSearch(q("win=7d&min=50000"))).toEqual({
      win: "7d",
      min: 50_000,
    });
    expect(flowParamsFromSearch(q("min=10000"))).toEqual({
      win: "24h",
      min: 10_000,
    });
  });

  it("带了但认不出来:返回 null(接口答 400,不悄悄换成默认值)", () => {
    expect(flowParamsFromSearch(q("win=2h"))).toBeNull();
    expect(flowParamsFromSearch(q("win="))).toBeNull();
    expect(flowParamsFromSearch(q("min=5000"))).toBeNull();
    expect(flowParamsFromSearch(q("win=4h&min=abc"))).toBeNull();
    expect(flowParamsFromSearch(q("min="))).toBeNull();
  });
});
