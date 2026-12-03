import { describe, it, expect, vi, afterEach } from "vitest";
import {
  fetchMinuteMarks,
  fetchPriceAt,
  fetchPriceSeries,
  MINUTE_MARKS_SEC,
  pickMinuteMarks,
  seriesStep,
} from "./priceHistory";

// CLOB prices-history 桩:{history:[{t,p}]}(实测形状,见 priceHistory.ts 注释)。
const stubHistory = (points: { t: number; p: number }[]) => {
  const fetchMock = vi.fn().mockResolvedValue({
    ok: true,
    json: async () => ({ history: points }),
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("fetchPriceAt", () => {
  it("默认取距 targetTs 最近的点(可以在 targetTs 之后)——现有行为不变", async () => {
    stubHistory([
      { t: 980, p: 0.4 },
      { t: 1010, p: 0.6 }, // 距离 10 < 20 → 最近
    ]);
    expect(await fetchPriceAt("tok", 1000)).toBe(0.6);
  });

  it("atOrBefore:只在 t <= targetTs 的点里取最近的(防前视偏差)", async () => {
    // 形成后价格通常朝进场方向移动:取"之后的最近点"会系统性低估延迟成本。
    stubHistory([
      { t: 950, p: 0.35 },
      { t: 980, p: 0.4 }, // ≤1000 中最近 → 应选它
      { t: 1010, p: 0.6 }, // 之后的点更近,但必须被排除
    ]);
    expect(await fetchPriceAt("tok", 1000, { atOrBefore: true })).toBe(0.4);
  });

  it("atOrBefore:t == targetTs 的点可用(≤ 含等号)", async () => {
    stubHistory([
      { t: 1000, p: 0.55 },
      { t: 1010, p: 0.6 },
    ]);
    expect(await fetchPriceAt("tok", 1000, { atOrBefore: true })).toBe(0.55);
  });

  it("atOrBefore:全部点都在 targetTs 之后 → null(默认行为则仍取最近点)", async () => {
    const points = [
      { t: 1010, p: 0.6 },
      { t: 1020, p: 0.7 },
    ];
    stubHistory(points);
    expect(await fetchPriceAt("tok", 1000, { atOrBefore: true })).toBeNull();
    stubHistory(points);
    expect(await fetchPriceAt("tok", 1000)).toBe(0.6);
  });

  it("坏点(p 非有限数/字段缺失)照旧被跳过", async () => {
    stubHistory([
      { t: 990, p: Number.NaN },
      { t: 960, p: 0.42 },
    ]);
    expect(await fetchPriceAt("tok", 1000, { atOrBefore: true })).toBe(0.42);
  });
});

describe("fetchPriceSeries", () => {
  it("默认按 10 分钟一个点问;给 fidelityMin 就按它问", async () => {
    const fetchMock = stubHistory([{ t: 1000, p: 0.5 }]);
    await fetchPriceSeries("tok", 1000, 4600);
    await fetchPriceSeries("tok", 1000, 4600, 1);
    const urls = fetchMock.mock.calls.map((c) => new URL(String(c[0])));
    expect(urls.map((u) => u.searchParams.get("fidelity"))).toEqual(["10", "1"]);
    expect(urls[1].searchParams.get("startTs")).toBe("1000");
    expect(urls[1].searchParams.get("endTs")).toBe("4600");
  });
});

describe("seriesStep(一段价格点的粒度)", () => {
  it("只数 [start, end] 里的点(endTs 之后补的现价点不算),顺序不论,间隔取中位数", () => {
    const pts = [
      { t: 1_180, p: 0.5 },
      { t: 1_000, p: 0.5 },
      { t: 1_060, p: 0.5 },
      { t: 1_120, p: 0.5 },
      { t: 1_300, p: 0.5 }, // 间隔 120
      { t: 9_999, p: 0.6 }, // endTs 之后
      { t: 900, p: 0.4 }, // startTs 之前
    ];
    // 间隔 60、60、60、120 → 中位数 60
    expect(seriesStep(pts, 1_000, 1_300)).toEqual({ points: 5, medianStepSec: 60 });
    // 偶数个间隔取中间两个的平均:60、120 → 90
    const three = [1_300, 1_120, 1_180].map((t) => ({ t, p: 0.5 }));
    expect(seriesStep(three, 1_000, 1_300)).toEqual({ points: 3, medianStepSec: 90 });
  });

  it("不到两个点:间隔是 null;不是有限数的时间不算", () => {
    expect(seriesStep([], 0, 100)).toEqual({ points: 0, medianStepSec: null });
    expect(seriesStep([{ t: 50, p: 0.5 }, { t: Number.NaN, p: 0.5 }], 0, 100)).toEqual({
      points: 1,
      medianStepSec: null,
    });
  });
});

describe("pickMinuteMarks(成交后 1、5、15 分钟的价格,可跟性报告)", () => {
  const FILL = 1_000_030; // 成交在整分之后 30 秒
  // 一分钟一个点,从成交前 3 分钟到成交后 17 分钟;价格每分钟涨 1¢。
  const grid = (from = FILL - 210, to = FILL + 1_050) => {
    const out: { t: number; p: number }[] = [];
    for (let t = from; t <= to; t += 60) out.push({ t, p: Number((0.5 + (t - from) / 6_000).toFixed(4)) });
    return out;
  };

  it("取每个标记时刻之前最近的点(不前视)", () => {
    const pts = grid();
    const at = (t: number) => pts.filter((x) => x.t <= t).at(-1)?.p ?? null;
    expect(MINUTE_MARKS_SEC).toEqual([60, 300, 900]);
    expect(pickMinuteMarks(pts, FILL)).toEqual([at(FILL + 60), at(FILL + 300), at(FILL + 900)]);
    // 点刚好落在标记时刻上:用它(≤ 含等号)
    const exact = [...pts, { t: FILL + 300, p: 0.99 }];
    expect(pickMinuteMarks(exact, FILL)[1]).toBe(0.99);
  });

  it("标记时刻之前 2 分钟内没有点:那个标记留空(null,不是 0),别的照取", () => {
    // 去掉 FILL+780 到 FILL+900 之间的点(15 分钟标记往前 2 分钟内一个都没有)
    const pts = grid().filter((x) => !(x.t > FILL + 780 && x.t <= FILL + 900));
    const out = pickMinuteMarks(pts, FILL);
    expect(out[0]).not.toBeNull();
    expect(out[1]).not.toBeNull();
    expect(out[2]).toBeNull();
  });

  it("这一段不是一分钟粒度(十分钟一个点):三个标记全部留空,不拿粗点冒充", () => {
    const coarse: { t: number; p: number }[] = [];
    for (let t = FILL - 600; t <= FILL + 1_200; t += 600) coarse.push({ t, p: 0.5 });
    expect(pickMinuteMarks(coarse, FILL)).toEqual([null, null, null]);
    expect(pickMinuteMarks([], FILL)).toEqual([null, null, null]);
    // 间隔中位数 90 秒还算,91 秒不算
    const every = (step: number) => {
      const out: { t: number; p: number }[] = [];
      for (let t = FILL - 120; t <= FILL + 960; t += step) out.push({ t, p: 0.5 });
      return out;
    };
    expect(pickMinuteMarks(every(90), FILL)[2]).toBe(0.5);
    expect(pickMinuteMarks(every(91), FILL)).toEqual([null, null, null]);
  });

  it("价格不在 (0, 1] 里(0、大于 1)、或不是有限数的点不用", () => {
    const pts = grid().map((x) => (x.t > FILL + 840 && x.t <= FILL + 900 ? { ...x, p: 1.2 } : x));
    const out = pickMinuteMarks(pts, FILL);
    // 15 分钟标记往前最近的点坏了,退一格用前一分钟的点
    expect(out[2]).toBe(grid().filter((x) => x.t <= FILL + 840).at(-1)?.p);
    expect(pickMinuteMarks([{ t: FILL + 60, p: Number.NaN }], FILL)).toEqual([null, null, null]);
    // 价格是 0 的点也不用(存成 0 分不出是真价格还是没取到):1 分钟标记退一格
    const zero = grid().map((x) => (x.t === FILL + 30 ? { ...x, p: 0 } : x));
    expect(pickMinuteMarks(zero, FILL)[0]).toBe(grid().find((x) => x.t === FILL - 30)?.p);
  });

  it("fetchMinuteMarks:一次请求,fidelity=1,从成交前 2 分钟到最后一个标记后 1 分钟", async () => {
    const fetchMock = stubHistory(grid());
    const out = await fetchMinuteMarks("tok", FILL);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const url = new URL(String(fetchMock.mock.calls[0][0]));
    expect(url.pathname).toBe("/prices-history");
    expect(url.searchParams.get("market")).toBe("tok");
    expect(url.searchParams.get("fidelity")).toBe("1");
    expect(url.searchParams.get("startTs")).toBe(String(FILL - 120));
    expect(url.searchParams.get("endTs")).toBe(String(FILL + 960));
    expect(out).toEqual(pickMinuteMarks(grid(), FILL));
    expect(out.every((p) => typeof p === "number")).toBe(true);
  });
});
