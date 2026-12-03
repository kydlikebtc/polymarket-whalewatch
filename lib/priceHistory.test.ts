import { describe, it, expect, vi, afterEach } from "vitest";
import { fetchPriceAt, fetchPriceSeries, seriesStep } from "./priceHistory";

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
