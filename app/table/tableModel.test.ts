import { describe, expect, it } from "vitest";
import {
  csvFields,
  csvMatrix,
  EMPTY_PREFS,
  nextSort,
  parseColumnPrefs,
  parseDensity,
  sinkRows,
  sortRows,
  toggleColumn,
  visibleKeys,
  type ColumnChoice,
  type CsvColumnLike,
} from "./tableModel";

describe("sinkRows", () => {
  const rows = [
    { id: "a", idle: true },
    { id: "b", idle: false },
    { id: "c", idle: true },
    { id: "d", idle: false },
  ];
  const ids = (out: { id: string }[]) => out.map((r) => r.id).join("");

  it("沉底的行放到最后,两组各自保持原先后", () => {
    expect(ids(sinkRows(rows, (r) => r.idle))).toBe("bdac");
  });

  it("不给 sink 原样返回(新数组)", () => {
    const out = sinkRows(rows, undefined);
    expect(ids(out)).toBe("abcd");
    expect(out).not.toBe(rows);
  });
});

describe("sortRows", () => {
  const rows = [
    { id: "a", v: 3 },
    { id: "b", v: null },
    { id: "c", v: 10 },
    { id: "d", v: 3 },
    { id: "e", v: undefined },
    { id: "f", v: -1 },
  ];
  const ids = (out: { id: string }[]) => out.map((r) => r.id).join("");

  it("降序:大的在前,没有读数的在最后,同值保持原先后", () => {
    expect(ids(sortRows(rows, (r) => r.v, "desc"))).toBe("cadfbe");
  });

  it("升序:没有读数的仍然在最后,不是最小", () => {
    expect(ids(sortRows(rows, (r) => r.v, "asc"))).toBe("fadcbe");
  });

  it("NaN 当没有读数", () => {
    expect(
      ids(
        sortRows(
          [
            { id: "x", v: Number.NaN },
            { id: "y", v: 1 },
          ],
          (r) => r.v,
          "asc",
        ),
      ),
    ).toBe("yx");
  });

  it("字符串不分大小写", () => {
    const s = [
      { id: "1", v: "banana" },
      { id: "2", v: "Apple" },
      { id: "3", v: null },
      { id: "4", v: "cherry" },
    ];
    expect(ids(sortRows(s, (r) => r.v, "asc"))).toBe("2143");
    expect(ids(sortRows(s, (r) => r.v, "desc"))).toBe("4123");
  });

  it("不改原数组", () => {
    const before = ids(rows);
    sortRows(rows, (r) => r.v, "desc");
    expect(ids(rows)).toBe(before);
  });
});

describe("nextSort", () => {
  it("换列用那一列的默认方向,同列再点反过来", () => {
    expect(nextSort({ key: "vol", dir: "desc" }, "price")).toEqual({
      key: "price",
      dir: "desc",
    });
    expect(nextSort({ key: "vol", dir: "desc" }, "name", "asc")).toEqual({
      key: "name",
      dir: "asc",
    });
    expect(nextSort({ key: "vol", dir: "desc" }, "vol")).toEqual({
      key: "vol",
      dir: "asc",
    });
    expect(nextSort({ key: "vol", dir: "asc" }, "vol")).toEqual({
      key: "vol",
      dir: "desc",
    });
  });
});

describe("列的显示与本机记录", () => {
  const cols: ColumnChoice[] = [
    { key: "market", locked: true },
    { key: "price" },
    { key: "vol" },
    { key: "vol7d", defaultHidden: true },
  ];

  it("没有记录:默认显示的列都在,默认藏的不在", () => {
    expect(visibleKeys(cols, EMPTY_PREFS)).toEqual(["market", "price", "vol"]);
  });

  it("藏一列、显示一列,顺序按列定义", () => {
    let p = toggleColumn(cols, EMPTY_PREFS, "price");
    expect(p).toEqual({ shown: [], hidden: ["price"] });
    p = toggleColumn(cols, p, "vol7d");
    expect(p).toEqual({ shown: ["vol7d"], hidden: ["price"] });
    expect(visibleKeys(cols, p)).toEqual(["market", "vol", "vol7d"]);
  });

  it("改回默认的列从记录里拿掉(以后默认变了跟着走)", () => {
    let p = toggleColumn(cols, EMPTY_PREFS, "price");
    p = toggleColumn(cols, p, "price");
    expect(p).toEqual(EMPTY_PREFS);
    p = toggleColumn(cols, toggleColumn(cols, EMPTY_PREFS, "vol7d"), "vol7d");
    expect(p).toEqual(EMPTY_PREFS);
  });

  it("锁住的列藏不掉;不认识的列不记", () => {
    expect(toggleColumn(cols, EMPTY_PREFS, "market")).toEqual(EMPTY_PREFS);
    expect(toggleColumn(cols, EMPTY_PREFS, "nope")).toEqual(EMPTY_PREFS);
    expect(visibleKeys(cols, { shown: [], hidden: ["market", "vol"] })).toEqual(
      ["market", "price"],
    );
  });

  it("次要的列:窄屏默认不显示,宽屏照常;默认藏的列两档都藏", () => {
    const withMinor: ColumnChoice[] = [
      ...cols,
      { key: "liq", minor: true },
      { key: "spread", minor: true, defaultHidden: true },
    ];
    expect(visibleKeys(withMinor, EMPTY_PREFS)).toEqual([
      "market",
      "price",
      "vol",
      "liq",
    ]);
    expect(visibleKeys(withMinor, EMPTY_PREFS, true)).toEqual([
      "market",
      "price",
      "vol",
    ]);
  });

  it("窄屏勾上次要的列记成「显示」,去掉回到默认;记下来的选择两档屏宽都认", () => {
    const withMinor: ColumnChoice[] = [...cols, { key: "liq", minor: true }];
    // 手机上勾上:记进 shown,手机和电脑都显示。
    let p = toggleColumn(withMinor, EMPTY_PREFS, "liq", true);
    expect(p).toEqual({ shown: ["liq"], hidden: [] });
    expect(visibleKeys(withMinor, p, true)).toContain("liq");
    expect(visibleKeys(withMinor, p, false)).toContain("liq");
    // 手机上再去掉:回到手机的默认,记录清空。
    expect(toggleColumn(withMinor, p, "liq", true)).toEqual(EMPTY_PREFS);
    // 电脑上去掉:记进 hidden,手机上也不显示;手机上再勾回来,两边都显示。
    p = toggleColumn(withMinor, EMPTY_PREFS, "liq", false);
    expect(p).toEqual({ shown: [], hidden: ["liq"] });
    expect(visibleKeys(withMinor, p, true)).not.toContain("liq");
    p = toggleColumn(withMinor, p, "liq", true);
    expect(p).toEqual({ shown: ["liq"], hidden: [] });
    expect(visibleKeys(withMinor, p, false)).toContain("liq");
  });

  it("正在按它排序的那一列一直显示:默认藏着的、访客去掉的、窄屏的次要列都一样", () => {
    const withMinor: ColumnChoice[] = [...cols, { key: "liq", minor: true }];
    // 默认藏着的列(带着 ?sort=vol7d 的链接打开):显示,位置按列定义。
    expect(visibleKeys(withMinor, EMPTY_PREFS, false, "vol7d")).toEqual([
      "market",
      "price",
      "vol",
      "vol7d",
      "liq",
    ]);
    // 访客自己去掉的列。
    const hidden = { shown: [], hidden: ["price"] };
    expect(visibleKeys(withMinor, hidden, false, "price")).toContain("price");
    expect(visibleKeys(withMinor, hidden, false, "vol")).not.toContain("price");
    // 窄屏上默认不显示的次要列。
    expect(visibleKeys(withMinor, EMPTY_PREFS, true)).not.toContain("liq");
    expect(visibleKeys(withMinor, EMPTY_PREFS, true, "liq")).toContain("liq");
  });

  it("排序的那一列只是这一刻显示,不改记着的列设置;不认识的排序键不添列", () => {
    const prefs = { shown: [], hidden: ["price"] };
    visibleKeys(cols, prefs, false, "price");
    expect(prefs).toEqual({ shown: [], hidden: ["price"] });
    // 换一列排序:它回到原来藏着的样子。
    expect(visibleKeys(cols, prefs, false, "vol")).toEqual(["market", "vol"]);
    expect(visibleKeys(cols, EMPTY_PREFS, false, "nope")).toEqual([
      "market",
      "price",
      "vol",
    ]);
    expect(visibleKeys(cols, EMPTY_PREFS, false, null)).toEqual(
      visibleKeys(cols, EMPTY_PREFS),
    );
  });

  it("以后新加的列照它自己的默认,不被旧记录藏掉", () => {
    const more = [...cols, { key: "oi" }];
    expect(visibleKeys(more, { shown: ["vol7d"], hidden: ["price"] })).toEqual([
      "market",
      "vol",
      "vol7d",
      "oi",
    ]);
  });

  it("parseColumnPrefs:坏的、形状不对的一律当没存", () => {
    expect(parseColumnPrefs(null)).toEqual(EMPTY_PREFS);
    expect(parseColumnPrefs("")).toEqual(EMPTY_PREFS);
    expect(parseColumnPrefs("{oops")).toEqual(EMPTY_PREFS);
    expect(parseColumnPrefs("[1,2]")).toEqual(EMPTY_PREFS);
    expect(parseColumnPrefs('"x"')).toEqual(EMPTY_PREFS);
    expect(
      parseColumnPrefs('{"shown":["a","a",3],"hidden":"b","x":1}'),
    ).toEqual({ shown: ["a"], hidden: [] });
  });

  it("parseDensity:只认 cozy,其余都是紧凑", () => {
    expect(parseDensity("cozy")).toBe("cozy");
    expect(parseDensity("compact")).toBe("compact");
    expect(parseDensity(null)).toBe("compact");
    expect(parseDensity("huge")).toBe("compact");
  });
});

describe("导出 CSV 的列", () => {
  interface Row {
    cid: string;
    title: string;
    price: number | null;
    end: number | null;
    up: number;
    down: number;
  }
  const rows: Row[] = [
    { cid: "0xa", title: "A", price: 0.5, end: 1794441600, up: 3, down: 1 },
    { cid: "0xb", title: "B", price: null, end: null, up: 0, down: 2 },
  ];
  const columns: CsvColumnLike<Row>[] = [
    {
      label: "市场",
      sortValue: (r) => r.title,
      csv: [
        { label: "市场", value: (r) => r.title },
        { label: "conditionId", value: (r) => r.cid },
      ],
    },
    { label: "价格", sortValue: (r) => r.price },
    {
      label: "截",
      menuLabel: "截止",
      sortValue: (r) => r.end,
      csv: (r) => (r.end == null ? null : `t${r.end}`),
    },
    { label: "走势" },
    { label: "钱包", sortValue: (r) => r.up - r.down, csv: false },
  ];

  it("给了数组拆成几列;给函数是一列(表头用菜单里的名字);不给用排序的数;都没有、或 false 不导出", () => {
    expect(csvFields(columns).map((f) => f.label)).toEqual([
      "市场",
      "conditionId",
      "价格",
      "截止",
    ]);
  });

  it("按给的行和顺序出格子,没有读数是 null", () => {
    expect(csvMatrix(columns, rows)).toEqual({
      header: ["市场", "conditionId", "价格", "截止"],
      rows: [
        ["A", "0xa", 0.5, "t1794441600"],
        ["B", "0xb", null, null],
      ],
    });
    expect(csvMatrix(columns, []).rows).toEqual([]);
  });
});
