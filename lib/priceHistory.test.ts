import { describe, it, expect, vi, afterEach } from "vitest";
import {
  createPriceReaders,
  fetchGridWindow,
  fetchMinuteMarks,
  fetchPriceAt,
  fetchPriceSeries,
  MAX_SERIES_CHUNKS,
  MINUTE_MARKS_SEC,
  PERMANENT_GRID_SEC,
  pickGrid,
  pickMinuteMarks,
  planChunks,
  seriesStep,
} from "./priceHistory";

// /v2/prices-history 桩(2026-12-11 起本站的历史价都从这里读;CLOB 的 /prices-history 已下线):
// { data: [{timestamp, price, resolution_seconds}], pagination }。
const DAY = 86_400;
const row = (t: number, p: number, rps = 60) => ({
  timestamp: t,
  price: p,
  resolution_seconds: rps,
});
const page = (rows: unknown[], next: string | null = null) => ({
  data: rows,
  pagination: { has_more: next != null, limit: 10_000, next_cursor: next },
});
const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body });
const stubRows = (rows: ReturnType<typeof row>[]) => {
  const fetchMock = vi.fn().mockResolvedValue(ok(page(rows)));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
};
const asked = (fetchMock: ReturnType<typeof vi.fn>) =>
  fetchMock.mock.calls.map((c) => new URL(String(c[0])).searchParams);

afterEach(() => {
  vi.unstubAllGlobals();
});

// 「现在」离目标一天:窗口在 7 天内,走 1 分钟网格,带 end。
const NOW = 2_000_000_000;
const T = NOW - DAY;

describe("pickGrid(按窗口多老挑 v2 还留着的最细网格)", () => {
  it("要 1 分钟:7 天内 1 分钟,60 天内 5 分钟,90 天内 30 分钟,再早 3 小时", () => {
    expect(pickGrid(60, NOW - 3_600, NOW)).toBe(60);
    expect(pickGrid(60, NOW - 7 * DAY, NOW)).toBe(60);
    expect(pickGrid(60, NOW - 7 * DAY - 1, NOW)).toBe(300);
    expect(pickGrid(60, NOW - 60 * DAY, NOW)).toBe(300);
    expect(pickGrid(60, NOW - 61 * DAY, NOW)).toBe(1_800);
    expect(pickGrid(60, NOW - 91 * DAY, NOW)).toBe(PERMANENT_GRID_SEC);
  });

  it("要 10 分钟:不会挑得比要的更细;窗口在未来按 0 天算", () => {
    expect(pickGrid(600, NOW - DAY, NOW)).toBe(600);
    expect(pickGrid(600, NOW - 70 * DAY, NOW)).toBe(1_800);
    expect(pickGrid(600, NOW + 3_600, NOW)).toBe(600);
    expect(pickGrid(86_400, NOW, NOW)).toBe(86_400);
  });
});

describe("planChunks(显式窗口每次最多 15 天,也不超过半页行数)", () => {
  it("短窗口一段;尾巴到现在的那段不带 end", () => {
    expect(planChunks(NOW - 6 * 3_600, NOW - 3_600, 600, NOW)).toEqual([
      { start: NOW - 6 * 3_600, end: NOW - 3_600 },
    ]);
    expect(planChunks(NOW - 6 * 3_600, NOW, 600, NOW)).toEqual([{ start: NOW - 6 * 3_600, end: null }]);
    expect(planChunks(NOW - 6 * 3_600, NOW + 3_600, 600, NOW)).toEqual([{ start: NOW - 6 * 3_600, end: null }]);
  });

  it("40 天、30 分钟网格切三段(15 + 15 + 10 天);1 分钟网格每段 5000 行", () => {
    const s = NOW - 50 * DAY;
    expect(planChunks(s, s + 40 * DAY, 1_800, NOW)).toEqual([
      { start: s, end: s + 15 * DAY },
      { start: s + 15 * DAY, end: s + 30 * DAY },
      { start: s + 30 * DAY, end: s + 40 * DAY },
    ]);
    const m = planChunks(NOW - 7 * DAY, NOW - DAY, 60, NOW)!;
    expect(m.map((c) => (c.end ?? NOW) - c.start)).toEqual([300_000, 218_400]);
  });

  it("段数超过上限给 null(改用永久网格一次拿全程);空窗口、未来的窗口给空数组", () => {
    expect(planChunks(NOW - 200 * DAY, NOW, 1_800, NOW)).toBeNull();
    expect(MAX_SERIES_CHUNKS).toBe(8);
    expect(planChunks(NOW - DAY, NOW - DAY, 600, NOW)).toEqual([]);
    expect(planChunks(NOW + 10, NOW + 3_600, 600, NOW)).toEqual([]);
  });
});

describe("fetchPriceAt", () => {
  it("问 v2:token_id、目标前后 30 分钟、1 分钟网格(窗口在 7 天内)", async () => {
    const fetchMock = stubRows([row(T, 0.5)]);
    await fetchPriceAt("tok", T, { nowSec: NOW });
    const url = new URL(String(fetchMock.mock.calls[0][0]));
    expect(`${url.host}${url.pathname}`).toBe("data-api.polymarket.com/v2/prices-history");
    expect(url.searchParams.get("token_id")).toBe("tok");
    expect(url.searchParams.get("start")).toBe(String(T - 1_800));
    expect(url.searchParams.get("end")).toBe(String(T + 1_800));
    expect(url.searchParams.get("bucket_seconds")).toBe("60");
  });

  it("窗口越老网格越粗:10 天前 5 分钟,70 天前 30 分钟,120 天前 3 小时", async () => {
    const fetchMock = stubRows([]);
    for (const days of [10, 70, 120]) await fetchPriceAt("tok", NOW - days * DAY, { nowSec: NOW });
    expect(asked(fetchMock).map((q) => q.get("bucket_seconds"))).toEqual(["300", "1800", "10800"]);
  });

  it("取现价(窗口的尾巴在现在之后):不带 end,末尾那行最新成交点参赛", async () => {
    const fetchMock = stubRows([row(NOW - 120, 0.4), row(NOW - 60, 0.41), row(NOW - 5, 0.47, 0)]);
    expect(await fetchPriceAt("tok", NOW, { nowSec: NOW })).toBe(0.47);
    expect(asked(fetchMock)[0].has("end")).toBe(false);
    expect(asked(fetchMock)[0].get("start")).toBe(String(NOW - 1_800));
  });

  it("默认取距 targetTs 最近的点(可以在 targetTs 之后)", async () => {
    stubRows([row(T - 20, 0.4), row(T + 10, 0.6)]);
    expect(await fetchPriceAt("tok", T, { nowSec: NOW })).toBe(0.6);
  });

  it("atOrBefore:只在 t <= targetTs 的点里取最近的(防前视偏差);t == targetTs 可用", async () => {
    stubRows([row(T - 50, 0.35), row(T - 20, 0.4), row(T + 10, 0.6)]);
    expect(await fetchPriceAt("tok", T, { atOrBefore: true, nowSec: NOW })).toBe(0.4);
    stubRows([row(T, 0.55), row(T + 10, 0.6)]);
    expect(await fetchPriceAt("tok", T, { atOrBefore: true, nowSec: NOW })).toBe(0.55);
  });

  it("atOrBefore:全部点都在 targetTs 之后 → null(默认行为则仍取最近点)", async () => {
    const rows = [row(T + 10, 0.6), row(T + 20, 0.7)];
    stubRows(rows);
    expect(await fetchPriceAt("tok", T, { atOrBefore: true, nowSec: NOW })).toBeNull();
    stubRows(rows);
    expect(await fetchPriceAt("tok", T, { nowSec: NOW })).toBe(0.6);
  });

  it("坏行(价格不是有限数、不在 0–1、缺字段)跳过;窗口外的点不参赛;没点是 null", async () => {
    stubRows([
      { timestamp: T - 10, price: Number.NaN, resolution_seconds: 60 },
      row(T - 15, 1.4),
      { timestamp: T - 5 } as ReturnType<typeof row>,
      row(T - 1_900, 0.9),
      row(T - 40, 0.42),
    ]);
    expect(await fetchPriceAt("tok", T, { atOrBefore: true, nowSec: NOW })).toBe(0.42);
    stubRows([]);
    expect(await fetchPriceAt("tok", T, { nowSec: NOW })).toBeNull();
  });

  it("上游非 2xx 抛错(调用方都兜住、下轮再试),错误里带状态码", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 410, json: async () => ({}) }));
    await expect(fetchPriceAt("tok", T, { nowSec: NOW })).rejects.toThrow("fetchPriceAt 410");
  });

  it("有下一页就跟 cursor(同样的参数),cursor 卡住当没取到", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(ok(page([row(T - 60, 0.3)], "c1")))
      .mockResolvedValueOnce(ok(page([row(T + 5, 0.31)])));
    vi.stubGlobal("fetch", fetchMock);
    expect(await fetchPriceAt("tok", T, { nowSec: NOW })).toBe(0.31);
    expect(asked(fetchMock)[1].get("cursor")).toBe("c1");
    expect(asked(fetchMock)[1].get("token_id")).toBe("tok");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(ok(page([row(T, 0.3)], "stuck"))));
    await expect(fetchPriceAt("tok", T, { nowSec: NOW })).rejects.toThrow("paging did not finish");
  });
});

describe("fetchPriceSeries", () => {
  it("默认 10 分钟网格;给 fidelityMin 就按它挑;点按时间升序", async () => {
    const fetchMock = stubRows([row(NOW - 3_000, 0.52, 600), row(NOW - 3_600, 0.5, 600)]);
    const pts = await fetchPriceSeries("tok", NOW - 6 * 3_600, NOW - 600, 10, { nowSec: NOW });
    await fetchPriceSeries("tok", NOW - 6 * 3_600, NOW - 600, 1, { nowSec: NOW });
    expect(asked(fetchMock).map((q) => q.get("bucket_seconds"))).toEqual(["600", "60"]);
    expect(asked(fetchMock)[0].get("start")).toBe(String(NOW - 6 * 3_600));
    expect(asked(fetchMock)[0].get("end")).toBe(String(NOW - 600));
    expect(pts).toEqual([
      { t: NOW - 3_600, p: 0.5 },
      { t: NOW - 3_000, p: 0.52 },
    ]);
  });

  it("长于 15 天的窗口切段并拼起来;段太多改用 3 小时网格一次拿全程(interval=max),只留窗口里的", async () => {
    // 窗口起点 70 天前:10 分钟网格保留期够不着,挑 30 分钟。
    const s = NOW - 70 * DAY;
    const fetchMock = vi.fn(async (u: string) => {
      const q = new URL(u).searchParams;
      return ok(page([row(Number(q.get("start")), 0.5, 1_800)]));
    });
    vi.stubGlobal("fetch", fetchMock);
    const pts = await fetchPriceSeries("tok", s, s + 40 * DAY, 10, { nowSec: NOW });
    expect(asked(fetchMock).map((q) => [q.get("bucket_seconds"), q.get("start")])).toEqual([
      ["1800", String(s)],
      ["1800", String(s + 15 * DAY)],
      ["1800", String(s + 30 * DAY)],
    ]);
    expect(pts.map((p) => p.t)).toEqual([s, s + 15 * DAY, s + 30 * DAY]);

    const old = NOW - 400 * DAY;
    const maxMock = stubRows([row(old - DAY, 0.1, 10_800), row(old + DAY, 0.2, 10_800), row(NOW - DAY, 0.9, 10_800)]);
    const long = await fetchPriceSeries("tok", old, NOW - 30 * DAY, 10, { nowSec: NOW });
    expect(maxMock).toHaveBeenCalledTimes(1);
    expect(asked(maxMock)[0].get("interval")).toBe("max");
    expect(asked(maxMock)[0].get("bucket_seconds")).toBe("10800");
    expect(asked(maxMock)[0].has("start")).toBe(false);
    expect(long).toEqual([{ t: old + DAY, p: 0.2 }]);
  });

  it("细网格一个点都没有:再用 3 小时网格问一次,不把「这个粒度没了」读成「没成交」", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(ok(page([])))
      .mockResolvedValueOnce(ok(page([row(NOW - 5 * DAY, 0.7, 10_800)])));
    vi.stubGlobal("fetch", fetchMock);
    const pts = await fetchPriceSeries("tok", NOW - 6 * DAY, NOW - 4 * DAY, 10, { nowSec: NOW });
    expect(asked(fetchMock).map((q) => q.get("bucket_seconds"))).toEqual(["600", "10800"]);
    expect(pts).toEqual([{ t: NOW - 5 * DAY, p: 0.7 }]);
    // 两次都没有:空数组(调用方据此写墓碑)
    stubRows([]);
    expect(await fetchPriceSeries("tok", NOW - 6 * DAY, NOW - 4 * DAY, 10, { nowSec: NOW })).toEqual([]);
  });

  it("空窗口、整个在现在之后的窗口:不花请求,给空数组", async () => {
    const fetchMock = stubRows([row(NOW, 0.5)]);
    expect(await fetchPriceSeries("tok", NOW - 10, NOW - 10, 10, { nowSec: NOW })).toEqual([]);
    expect(await fetchPriceSeries("tok", NOW + 60, NOW + 600, 10, { nowSec: NOW })).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("fetchGridWindow:按给的网格问,不挑、不退回", async () => {
    const fetchMock = stubRows([]);
    expect(await fetchGridWindow("tok", NOW - 90 * DAY - 3_600, NOW - 90 * DAY, 60, { nowSec: NOW })).toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(asked(fetchMock)[0].get("bucket_seconds")).toBe("60");
  });
});

describe("createPriceReaders(后台补数共用一条节拍)", () => {
  it("几路并发合计,请求开始时刻至少隔 gapMs", async () => {
    const starts: number[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        starts.push(Date.now());
        return ok(page([row(T, 0.5)]));
      }),
    );
    // 假时钟:用真时钟量,机器一忙、第二个定时器响晚几毫秒,和第三个的间隔就会不到 gapMs。
    vi.useFakeTimers();
    try {
      const readers = createPriceReaders(40);
      const t = Math.floor(Date.now() / 1000) - DAY;
      const all = Promise.all([
        readers.fetchPriceAt("a", t),
        readers.fetchPriceAt("b", t),
        readers.fetchPriceSeries("c", t - 3_600, t),
      ]);
      await vi.advanceTimersByTimeAsync(200);
      await all;
    } finally {
      vi.useRealTimers();
    }
    expect(starts).toHaveLength(3);
    expect([starts[1] - starts[0], starts[2] - starts[1]]).toEqual([40, 40]);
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

  it("fetchMinuteMarks:一次请求,1 分钟网格,从成交前 2 分钟到最后一个标记后 1 分钟", async () => {
    const fetchMock = stubRows(grid().map(({ t, p }) => row(t, p)));
    const out = await fetchMinuteMarks("tok", FILL, { nowSec: FILL + 3_600 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const url = new URL(String(fetchMock.mock.calls[0][0]));
    expect(url.host).toBe("data-api.polymarket.com");
    expect(url.pathname).toBe("/v2/prices-history");
    expect(url.searchParams.get("token_id")).toBe("tok");
    expect(url.searchParams.get("bucket_seconds")).toBe("60");
    expect(url.searchParams.get("start")).toBe(String(FILL - 120));
    expect(url.searchParams.get("end")).toBe(String(FILL + 960));
    expect(out).toEqual(pickMinuteMarks(grid(), FILL));
    expect(out.every((p) => typeof p === "number")).toBe(true);
  });

  it("成交满 7 天以后 v2 不保证 1 分钟网格:改问 5 分钟,三个标记全部留空(不拿粗点冒充)", async () => {
    const coarse: ReturnType<typeof row>[] = [];
    for (let t = FILL - 300; t <= FILL + 1_200; t += 300) coarse.push(row(t, 0.5, 300));
    const fetchMock = stubRows(coarse);
    const out = await fetchMinuteMarks("tok", FILL, { nowSec: FILL + 8 * DAY });
    expect(new URL(String(fetchMock.mock.calls[0][0])).searchParams.get("bucket_seconds")).toBe("300");
    expect(out).toEqual([null, null, null]);
  });
});
