import { describe, it, expect, vi } from "vitest";
import { openDb } from "./db";
import {
  fetchEventCategories,
  fetchMarketMeta,
  fetchNegRiskFlags,
  getEventCategories,
  readEventCategories,
  getMarketMeta,
  isSettled,
  marketStartTs,
  parseGammaTs,
  parseUmaDisputed,
  tradeMarketContext,
  type MarketMeta,
} from "./gamma";
import { resetGammaFallbackLog } from "./gammaClient";

// Live-shape gamma row: liquidity as string, stringified JSON arrays.
const gammaRow = (cid: string, over: Record<string, unknown> = {}) => ({
  conditionId: cid,
  volume24hr: 627072.18,
  liquidity: "229073.1289",
  liquidityNum: 229073.1289,
  endDate: "2026-07-03T22:00:00Z",
  closed: false,
  category: null,
  outcomes: '["Yes", "No"]',
  outcomePrices: '["0.905", "0.095"]',
  // 实测形状:与 outcomes 对齐的 stringified JSON 数组(token id 是十进制长串)。
  clobTokenIds: '["111000111", "222000222"]',
  ...over,
});

const meta = (cid: string, over: Partial<MarketMeta> = {}): MarketMeta => ({
  conditionId: cid,
  volume24hr: 100_000,
  liquidity: 50_000,
  endDate: "2026-07-03T22:00:00Z",
  closed: false,
  category: "Sports",
  outcomes: ["Yes", "No"],
  outcomePrices: [0.9, 0.1],
  clobTokenIds: ["tok-yes", "tok-no"],
  feesEnabled: false,
  feeType: null,
  feeSchedule: null,
  umaDisputed: false,
  gameStartTime: null,
  eventStartTime: null,
  ...over,
});

// gamma keyset 版的响应形状(2026-11-04 实测):一个对象,行在 markets / events
// 底下,还有下一页时带 next_cursor。取数先走 keyset,裸数组会被当成「形状认不
// 出」而改走旧路由,所以正常路径的桩都用这个。
const keyset = (rows: unknown[], kind: "markets" | "events" = "markets") => ({
  ok: true,
  status: 200,
  json: async () => ({ [kind]: rows }),
});

describe("isSettled", () => {
  it("closed 且未争议 → 已结算", () => {
    expect(isSettled(meta("0xc1", { closed: true }))).toBe(true);
  });

  it("未 closed → 未结算(不看价格)", () => {
    expect(
      isSettled(meta("0xc1", { closed: false, outcomePrices: [1, 0] })),
    ).toBe(false);
  });

  it("争议中的 closed 市场不算结算 —— 赎回被卡住,仓位可能还真在", () => {
    expect(isSettled(meta("0xc1", { closed: true, umaDisputed: true }))).toBe(
      false,
    );
  });

  it("umaDisputed 未知(null)按未争议处理 —— 与 alertOutcomes 同一条 fail-open 纪律", () => {
    expect(isSettled(meta("0xc1", { closed: true, umaDisputed: null }))).toBe(
      true,
    );
  });

  it("meta 缺失 → 未结算(不知道就不敢宣布归零)", () => {
    expect(isSettled(null)).toBe(false);
    expect(isSettled(undefined)).toBe(false);
  });
});

describe("fetchMarketMeta", () => {
  it("normalizes live field shapes (string liquidity, stringified arrays)", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      keyset([
        gammaRow("0xc1", {
          // 第五批赛前/滚球巨鲸 phase 护栏的原始字段形状:gameStartTime 空格
          // 分隔 + "+00"、eventStartTime 标准 ISO —— 原样保留,不在 normalize
          // 里解析(解析统一走 parseGammaTs/marketStartTs)。
          gameStartTime: "2026-09-23 08:00:00+00",
          eventStartTime: "2026-09-23T08:00:00Z",
        }),
      ]),
    );
    vi.stubGlobal("fetch", fetchMock);
    const out = await fetchMarketMeta(["0xc1"]);
    const m = out["0xc1"];
    expect(m.liquidity).toBeCloseTo(229073.1289);
    expect(m.outcomes).toEqual(["Yes", "No"]);
    expect(m.outcomePrices).toEqual([0.905, 0.095]);
    // 反向对照档(2026-08-13)靠它定位对面 outcome 的 token —— 与 outcomes
    // 同一响应、同一对齐,零新增上游调用。
    expect(m.clobTokenIds).toEqual(["111000111", "222000222"]);
    expect(m.closed).toBe(false);
    expect(m.gameStartTime).toBe("2026-09-23 08:00:00+00");
    expect(m.eventStartTime).toBe("2026-09-23T08:00:00Z");
    const url = fetchMock.mock.calls[0][0] as string;
    expect(url).toContain("/markets/keyset?");
    expect(url).toContain("condition_ids=0xc1");
    // keyset 默认只回 20 行:按标识查也要把 limit 写出来。
    expect(url).toContain("limit=100");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("采集费率与 UMA 争议字段（同一响应免费带回，零新增上游调用）", async () => {
    // 实测形状(2026-08-04):72/100 头部市场 feesEnabled=true,7 个品类。
    const fetchMock = vi.fn().mockResolvedValue(
      keyset([
        gammaRow("0xc1", {
          feesEnabled: true,
          feeType: "sports_fees_v2",
          feeSchedule: {
            exponent: 1,
            rate: 0.05,
            takerOnly: true,
            rebateRate: 0.15,
          },
          umaResolutionStatuses: '["proposed"]',
        }),
      ]),
    );
    vi.stubGlobal("fetch", fetchMock);
    const m = (await fetchMarketMeta(["0xc1"]))["0xc1"];
    expect(m.feesEnabled).toBe(true);
    expect(m.feeType).toBe("sports_fees_v2");
    expect(m.feeSchedule).toEqual({
      exponent: 1,
      rate: 0.05,
      takerOnly: true,
      rebateRate: 0.15,
    });
    expect(m.umaDisputed).toBe(false);
  });

  it("费率字段缺失的市场诚实置空（免费市场 feesEnabled=false）", async () => {
    const fetchMock = vi.fn().mockResolvedValue(keyset([gammaRow("0xc1")]));
    vi.stubGlobal("fetch", fetchMock);
    const m = (await fetchMarketMeta(["0xc1"]))["0xc1"];
    expect(m.feesEnabled).toBe(false);
    expect(m.feeSchedule).toBeNull();
    expect(m.umaDisputed).toBeNull(); // 字段缺席 = 未知,不是"没争议"
    // 字段缺席(gammaRow 默认行不带这两个字段)→ null。
    expect(m.gameStartTime).toBeNull();
    expect(m.eventStartTime).toBeNull();
  });

  it("clobTokenIds 缺失/坏形状 → [](反向翻转侧按元素数校验,fail-closed)", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      keyset([
        gammaRow("0xc1", { clobTokenIds: undefined }),
        gammaRow("0xc2", { clobTokenIds: "不是 JSON" }),
      ]),
    );
    vi.stubGlobal("fetch", fetchMock);
    const out = await fetchMarketMeta(["0xc1", "0xc2"]);
    expect(out["0xc1"].clobTokenIds).toEqual([]);
    expect(out["0xc2"].clobTokenIds).toEqual([]);
  });

  it("keeps successful chunks when another chunk fails (independent failure)", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const ids = Array.from({ length: 25 }, (_, i) => `0xc${i}`);
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(keyset(ids.slice(0, 20).map((c) => gammaRow(c))))
      // Non-transient failure on keyset AND on the legacy fallback (a 5xx
      // would be retried first): the chunk is skipped, the others kept.
      .mockResolvedValueOnce({ ok: false, status: 400 })
      .mockResolvedValueOnce({ ok: false, status: 400 })
      // closed=true retry sweep for the failed chunk's ids — also empty here.
      .mockResolvedValue(keyset([]));
    vi.stubGlobal("fetch", fetchMock);
    const out = await fetchMarketMeta(ids);
    expect(Object.keys(out)).toHaveLength(20); // chunk 1 kept, chunk 2 skipped
    warnSpy.mockRestore();
  });

  it("retries a transient 5xx chunk and recovers it instead of skipping", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, status: 502 })
      .mockResolvedValueOnce(keyset([gammaRow("0xc1")]));
    vi.stubGlobal("fetch", fetchMock);
    const out = await fetchMarketMeta(["0xc1"]);
    expect(out["0xc1"]).toBeDefined(); // recovered on retry, not skipped
    expect(fetchMock).toHaveBeenCalledTimes(2);
    warnSpy.mockRestore();
  });

  it("finds SETTLED markets via the closed=true second sweep (plain query excludes them)", async () => {
    // Verified live: /markets?condition_ids= returns 0 rows for a closed
    // market unless closed=true is passed — the settlement backfill depends
    // on this second sweep.
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(keyset([])) // open sweep: not found
      .mockResolvedValueOnce(
        keyset([
          gammaRow("0xsettled", { closed: true, outcomePrices: '["1", "0"]' }),
        ]),
      );
    vi.stubGlobal("fetch", fetchMock);
    const out = await fetchMarketMeta(["0xsettled"]);
    expect(out["0xsettled"]?.closed).toBe(true);
    expect(out["0xsettled"]?.outcomePrices).toEqual([1, 0]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1][0]).toContain("/markets/keyset?");
    expect(fetchMock.mock.calls[1][0]).toContain("closed=true");
  });

  it("keyset 不通时改走旧的 /markets(同样的参数),元数据照样拿到", async () => {
    resetGammaFallbackLog();
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const fetchMock = vi.fn(async (url: string) =>
      url.includes("/markets/keyset")
        ? { ok: false, status: 404, json: async () => ({}) }
        : { ok: true, status: 200, json: async () => [gammaRow("0xc1")] },
    );
    vi.stubGlobal("fetch", fetchMock);
    const out = await fetchMarketMeta(["0xc1"]);
    expect(out["0xc1"]?.outcomes).toEqual(["Yes", "No"]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1][0]).toBe(
      "https://gamma-api.polymarket.com/markets?condition_ids=0xc1&limit=100",
    );
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining("fell back to the deprecated /markets"),
    );
    warnSpy.mockRestore();
  });

  it("chunks large id sets into multiple requests", async () => {
    const ids = Array.from({ length: 25 }, (_, i) => `0xc${i}`);
    const fetchMock = vi
      .fn()
      .mockResolvedValue(keyset(ids.map((c) => gammaRow(c))));
    vi.stubGlobal("fetch", fetchMock);
    await fetchMarketMeta(ids);
    expect(fetchMock).toHaveBeenCalledTimes(2); // 20 + 5
  });
});

describe("fetchNegRiskFlags(未平仓量快照用)", () => {
  // 2026-11-03 线上实测的两个市场:电竞对局是二元盘(negRisk false),
  // 「Balance of Power」是一个事件下几个互斥结果的盘(negRisk true)。
  const BINARY =
    "0xe1842742b4772501d95537dc870a6d7eae64c2d85e1d7281476f20834bc0dc5c";
  const NEG_RISK =
    "0x16c63b7cc37f012b9f59ee164ec03877914c701d06d48291ae8d6fc08a088b0d";

  it("reads the boolean per market, keyed lower-case", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      keyset([
        gammaRow(BINARY, { negRisk: false }),
        gammaRow(NEG_RISK, { negRisk: true }),
      ]),
    );
    vi.stubGlobal("fetch", fetchMock);
    const out = await fetchNegRiskFlags([
      BINARY.toUpperCase().replace("0X", "0x"),
      NEG_RISK,
    ]);
    expect(out).toEqual({ [BINARY]: false, [NEG_RISK]: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("looks for the missing ones again with closed=true", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(keyset([gammaRow(BINARY, { negRisk: false })]))
      .mockResolvedValueOnce(
        keyset([gammaRow(NEG_RISK, { negRisk: true, closed: true })]),
      );
    vi.stubGlobal("fetch", fetchMock);
    const out = await fetchNegRiskFlags([BINARY, NEG_RISK]);
    expect(out).toEqual({ [BINARY]: false, [NEG_RISK]: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const second = fetchMock.mock.calls[1][0] as string;
    expect(second).toContain("closed=true");
    expect(second).toContain(`condition_ids=${NEG_RISK}`);
    expect(second).not.toContain(BINARY);
  });

  it("leaves out markets whose flag is not a boolean: unknown is not false", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      keyset([
        gammaRow(BINARY), // 没有 negRisk 字段
        gammaRow(NEG_RISK, { negRisk: "true" }),
      ]),
    );
    vi.stubGlobal("fetch", fetchMock);
    expect(await fetchNegRiskFlags([BINARY, NEG_RISK])).toEqual({});
    // 两个都没查到,所以 closed=true 又问了一次
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("a failed chunk is skipped, not thrown", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue({ ok: false, status: 400, json: async () => ({}) }),
    );
    expect(await fetchNegRiskFlags([BINARY])).toEqual({});
    warnSpy.mockRestore();
  });
});

describe("getMarketMeta", () => {
  it("caches fetched meta and serves it within the TTL", async () => {
    const db = openDb(":memory:");
    const fetcher = vi.fn(async (ids: string[]) =>
      Object.fromEntries(ids.map((c) => [c, meta(c)])),
    );
    await getMarketMeta(db, ["0xc1"], { fetcher, nowSec: 1000 });
    const second = await getMarketMeta(db, ["0xc1"], {
      fetcher,
      nowSec: 1000 + 100,
    });
    expect(second["0xc1"]).toBeDefined();
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("refreshes an OPEN market after the TTL but keeps a CLOSED one forever", async () => {
    const db = openDb(":memory:");
    const fetcher = vi.fn(async (ids: string[]) =>
      Object.fromEntries(
        ids.map((c) => [c, meta(c, { closed: c === "0xclosed" })]),
      ),
    );
    await getMarketMeta(db, ["0xopen", "0xclosed"], { fetcher, nowSec: 1000 });
    expect(fetcher).toHaveBeenCalledTimes(1);
    await getMarketMeta(db, ["0xopen", "0xclosed"], {
      fetcher,
      nowSec: 1000 + 100_000, // far past the 1h TTL
    });
    expect(fetcher).toHaveBeenCalledTimes(2);
    // Only the open market was refetched.
    expect(fetcher.mock.calls[1][0]).toEqual(["0xopen"]);
  });

  it("schema 版本变更让旧缓存行失效 —— 否则 CLOSED 市场永远拿不到新字段", async () => {
    // closed 市场的缓存"永不过期"是结算回填赖以成立的前提,代价是新增字段
    // 对老行永久为空。版本号是唯一的解法。
    const db = openDb(":memory:");
    db.prepare(
      "INSERT INTO market_meta (condition_id, meta_json, fetched_at) VALUES (?, ?, ?)",
    ).run(
      "0xclosed",
      JSON.stringify({ conditionId: "0xclosed", closed: true }), // 无 v 的老行
      1000,
    );
    const fetcher = vi.fn(async (ids: string[]) =>
      Object.fromEntries(ids.map((c) => [c, meta(c, { closed: true })])),
    );
    const out = await getMarketMeta(db, ["0xclosed"], {
      fetcher,
      nowSec: 1100,
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(out["0xclosed"].feesEnabled).toBe(false);
    // 重取后带上版本号,下一次命中缓存。
    await getMarketMeta(db, ["0xclosed"], { fetcher, nowSec: 1200 });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("META_V=2 的老缓存行(含 closed 永久缓存)因 clobTokenIds 升版重抓一次", async () => {
    // 反向对照档依赖 clobTokenIds 才能翻到对面 token;closed 行缓存永不过期,
    // 不 bump META_V 老行上这个字段永远缺失 —— 这条测试把 2→3 这次具体升版
    // 钉死,防止将来有人加字段却忘了动版本号(那会静默复现同一类 bug)。
    const db = openDb(":memory:");
    db.prepare(
      "INSERT INTO market_meta (condition_id, meta_json, fetched_at) VALUES (?, ?, ?)",
    ).run(
      "0xold",
      JSON.stringify({ conditionId: "0xold", closed: true, v: 2 }), // 上一版形状
      1000,
    );
    const fetcher = vi.fn(async (ids: string[]) =>
      Object.fromEntries(ids.map((c) => [c, meta(c, { closed: true })])),
    );
    const out = await getMarketMeta(db, ["0xold"], { fetcher, nowSec: 1100 });
    expect(fetcher).toHaveBeenCalledTimes(1); // v:2 → stale shape,重抓
    expect(out["0xold"].clobTokenIds).toEqual(["tok-yes", "tok-no"]);
    // 重取后落 v:3,下一次命中永久缓存。
    await getMarketMeta(db, ["0xold"], { fetcher, nowSec: 1200 });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("META_V=3 的老缓存行(含 closed 永久缓存)因开赛时间升版重抓一次", async () => {
    // 赛前/滚球巨鲸的 phase 护栏只认 gameStartTime / eventStartTime;closed 行
    // 缓存永不过期,不 bump 老行上这两个字段永远缺失 —— 钉死 3→4 这次升版。
    const db = openDb(":memory:");
    db.prepare(
      "INSERT INTO market_meta (condition_id, meta_json, fetched_at) VALUES (?, ?, ?)",
    ).run(
      "0xold3",
      JSON.stringify({ conditionId: "0xold3", closed: true, v: 3 }),
      1000,
    );
    const fetcher = vi.fn(async (ids: string[]) =>
      Object.fromEntries(
        ids.map((c) => [
          c,
          meta(c, { closed: true, gameStartTime: "2026-09-23 08:00:00+00" }),
        ]),
      ),
    );
    const out = await getMarketMeta(db, ["0xold3"], { fetcher, nowSec: 1100 });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(out["0xold3"].gameStartTime).toBe("2026-09-23 08:00:00+00");
    await getMarketMeta(db, ["0xold3"], { fetcher, nowSec: 1200 });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("closed 但争议中的市场继续刷新 —— 不享有 immutable 缓存", async () => {
    // 这段逻辑曾被一次「只改文档」的提交静默回退,而 733 个测试无一变红:
    // 它当时零覆盖。争议中的临时结果若被永久缓存,即使 UMA 后来翻案也永不重取。
    const db = openDb(":memory:");
    const fetcher = vi.fn(async (ids: string[]) =>
      Object.fromEntries(
        ids.map((c) => [c, meta(c, { closed: true, umaDisputed: true })]),
      ),
    );
    await getMarketMeta(db, ["0xd"], { fetcher, nowSec: 1000 });
    await getMarketMeta(db, ["0xd"], { fetcher, nowSec: 1000 + 100_000 });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("争议态 TTL 取 min —— 绝不把调用方更短的 ttlSec 拉长", async () => {
    // /api/consensus 用 ttlSec=60 读「现价」,若被争议分支放大到 1800s,
    // 「仍可跟 +1.2¢ / 已跑」会基于半小时前的价格给出结论。
    const db = openDb(":memory:");
    const fetcher = vi.fn(async (ids: string[]) =>
      Object.fromEntries(
        ids.map((c) => [c, meta(c, { closed: false, umaDisputed: true })]),
      ),
    );
    await getMarketMeta(db, ["0xd"], { fetcher, nowSec: 1000, ttlSec: 60 });
    await getMarketMeta(db, ["0xd"], { fetcher, nowSec: 1600, ttlSec: 60 });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("degrades to an empty result when the fetcher throws", async () => {
    const db = openDb(":memory:");
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const out = await getMarketMeta(db, ["0xc1"], {
      fetcher: async () => {
        throw new Error("boom");
      },
      nowSec: 1000,
    });
    expect(out).toEqual({});
    warnSpy.mockRestore();
  });
});

describe("event categories", () => {
  const event = (slug: string, labels: string[]) => ({
    slug,
    tags: labels.map((label) => ({ id: "1", label, slug: label })),
  });

  it("一级取主类、二级按标签序扫白名单(Sports 打败 Soccer/Games,二级捡回 Soccer)", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      keyset(
        [
          event("ev-a", ["Soccer", "Games", "Sports", "FIFA World Cup"]),
          event("ev-b", ["Bitcoin", "Crypto"]),
          event("ev-c", []), // tagless → known-none ""
        ],
        "events",
      ),
    );
    vi.stubGlobal("fetch", fetchMock);
    const out = await fetchEventCategories(["ev-a", "ev-b", "ev-c"]);
    expect(out["ev-a"]).toEqual({ category: "Sports", subcategory: "Soccer" });
    expect(out["ev-b"]).toEqual({ category: "Crypto", subcategory: "Bitcoin" });
    expect(out["ev-c"]).toEqual({ category: "", subcategory: "" });
    const url = fetchMock.mock.calls[0][0] as string;
    expect(url).toContain("/events/keyset?");
    expect(url).toContain("slug=ev-a");
    expect(url).toContain("slug=ev-c");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("二级白名单挡噪音:MLB 实测标签序 ['Sports','Games','MLB','baseball'] 不取 Games", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      keyset(
        [
          // 三个真机实测形态(2026-08-13 gamma 24h 量前 40):
          event("ev-mlb", ["Sports", "Games", "MLB", "baseball"]),
          // 联赛标签(UCL)刻意不进白名单 → 落到 Soccer
          event("ev-ucl", ["UCL", "Soccer", "Sports", "Champions League"]),
          // 电竞:专名在 Esports 前,单遍扫描取到最细的 CS2
          event("ev-cs2", ["CS2", "Sports", "Esports", "counter strike 2"]),
        ],
        "events",
      ),
    );
    vi.stubGlobal("fetch", fetchMock);
    const out = await fetchEventCategories(["ev-mlb", "ev-ucl", "ev-cs2"]);
    expect(out["ev-mlb"]).toEqual({ category: "Sports", subcategory: "MLB" });
    expect(out["ev-ucl"]).toEqual({
      category: "Sports",
      subcategory: "Soccer",
    });
    expect(out["ev-cs2"]).toEqual({ category: "Sports", subcategory: "CS2" });
  });

  it("二级跳过与一级同名的标签;无白名单命中时二级为 ''", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      keyset(
        [
          // 一级已是 Esports,二级不再重复取 Esports → ''
          event("ev-es", ["Esports", "Weekly"]),
          // 没有一级标签:按对照表归(原始标签带出来);对照表里也没有的归「其他」
          event("ev-x", ["Chess", "Board Games"]),
          event("ev-iran", ["Earn 4%", "Iran Regime", "Geopolitics"]),
          event("ev-new", ["Something New"]),
        ],
        "events",
      ),
    );
    vi.stubGlobal("fetch", fetchMock);
    const out = await fetchEventCategories([
      "ev-es",
      "ev-x",
      "ev-iran",
      "ev-new",
    ]);
    expect(out["ev-es"]).toEqual({ category: "Esports", subcategory: "" });
    expect(out["ev-x"]).toEqual({
      category: "Sports",
      subcategory: "",
      raw: "Chess",
    });
    expect(out["ev-iran"]).toEqual({
      category: "World",
      subcategory: "Geopolitics",
      raw: "Iran Regime",
    });
    expect(out["ev-new"]).toEqual({
      category: "",
      subcategory: "",
      raw: "Something New",
    });
  });

  it("getEventCategories 缓存已知结果(含 known-none)且不重复抓取", async () => {
    const db = openDb(":memory:");
    const fetcher = vi.fn().mockResolvedValueOnce({
      "ev-a": { category: "Sports", subcategory: "NBA" },
      "ev-b": { category: "", subcategory: "" },
    });
    const first = await getEventCategories(db, ["ev-a", "ev-b"], { fetcher });
    expect(first).toEqual({
      "ev-a": { category: "Sports", subcategory: "NBA" },
      "ev-b": { category: null, subcategory: null },
    });
    const second = await getEventCategories(db, ["ev-a", "ev-b"], { fetcher });
    expect(second).toEqual(first);
    expect(fetcher).toHaveBeenCalledTimes(1); // both served from cache
  });

  it("失败 chunk 的 slug 不落缓存,下次重试", async () => {
    const db = openDb(":memory:");
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce({}) // chunk failed — slug absent
      .mockResolvedValueOnce({
        "ev-a": { category: "Politics", subcategory: "Geopolitics" },
      });
    const first = await getEventCategories(db, ["ev-a"], { fetcher });
    expect(first["ev-a"]).toEqual({ category: null, subcategory: null });
    const second = await getEventCategories(db, ["ev-a"], { fetcher });
    expect(second["ev-a"]).toEqual({
      category: "Politics",
      subcategory: "Geopolitics",
    });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("懒回填:subcategory 为 NULL 的老缓存行视为 miss 重抓,两列一起升级", async () => {
    const db = openDb(":memory:");
    // 模拟二级上线前的老缓存行:只有一级,subcategory 列(迁移新增)为 NULL。
    db.prepare(
      "INSERT INTO event_category (event_slug, category, fetched_at) VALUES ('ev-old', 'Sports', 100)",
    ).run();
    const fetcher = vi.fn().mockResolvedValueOnce({
      "ev-old": { category: "Sports", subcategory: "NFL" },
    });
    const first = await getEventCategories(db, ["ev-old"], { fetcher });
    expect(first["ev-old"]).toEqual({ category: "Sports", subcategory: "NFL" });
    expect(fetcher).toHaveBeenCalledTimes(1); // NULL 行触发了重抓
    const second = await getEventCategories(db, ["ev-old"], { fetcher });
    expect(second["ev-old"]).toEqual(first["ev-old"]);
    expect(fetcher).toHaveBeenCalledTimes(1); // 回填后不再抓
  });

  it("懒回填重抓失败时降级供老的一级,不清空缓存(下次仍重试)", async () => {
    const db = openDb(":memory:");
    db.prepare(
      "INSERT INTO event_category (event_slug, category, fetched_at) VALUES ('ev-old', 'Crypto', 100)",
    ).run();
    const failing = vi.fn().mockResolvedValue({}); // 每次都失败
    const out = await getEventCategories(db, ["ev-old"], { fetcher: failing });
    // 一级用旧值诚实供数(比 null 更接近事实),二级仍未知。
    expect(out["ev-old"]).toEqual({ category: "Crypto", subcategory: null });
    const again = await getEventCategories(db, ["ev-old"], {
      fetcher: failing,
    });
    expect(again["ev-old"]).toEqual({ category: "Crypto", subcategory: null });
    expect(failing).toHaveBeenCalledTimes(2); // NULL 行每次都重试,不被失败钉死
  });

  it("二级 known-none('')的行不触发懒回填重抓", async () => {
    const db = openDb(":memory:");
    const fetcher = vi.fn().mockResolvedValueOnce({
      "ev-a": { category: "Politics", subcategory: "" },
    });
    await getEventCategories(db, ["ev-a"], { fetcher });
    const second = await getEventCategories(db, ["ev-a"], { fetcher });
    expect(second["ev-a"]).toEqual({ category: "Politics", subcategory: null });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});

describe("parseUmaDisputed 单数字段优先", () => {
  // 实测分布(2026-08-04):300 个 closed 市场单数字段 100% 为 "resolved";
  // 100 个 open 市场里 缺席 88 / "proposed" 10 / "disputed" 2。
  // 真正争议中的形态是 closed=false + 单数 "disputed"。
  it.each([
    ["单数 disputed → 争议中", "disputed", true],
    ["单数 resolved → 已终局", "resolved", false],
    ["单数 proposed → 待过期,未争议", "proposed", false],
  ])("%s", (_n, status, expected) => {
    expect(parseUmaDisputed(status)).toBe(expected);
  });

  it("⚠️ DVM 终裁形态：数组停在 disputed 但单数已 resolved —— 必须判为已终局", () => {
    // 这是本函数最初的 bug:第二次争议升级到 UMA 的 DVM 投票后,仲裁结果
    // 不会再作为一次 "proposed" 追加进数组,数组永远停在 "disputed"。只看
    // 数组末位会把这类【已终局】市场永久判为争议中 —— 仓位永不结算、告警
    // 永不进战绩,且无自愈路径。两个真实市场(均 closed + outcomePrices
    // ["1","0"]):0x99180dac…(infinex 公售)、0x6f4f3632…(伊朗领空)。
    const arr = '["proposed","disputed","proposed","disputed"]';
    expect(parseUmaDisputed("resolved", arr)).toBe(false);
    // 单数缺席时才回退数组 —— 数组本身分不清"争议中"与"争议后已仲裁"。
    expect(parseUmaDisputed(undefined, arr)).toBe(true);
  });

  it("单数字段优先级高于数组，且未观测取值 → null", () => {
    expect(parseUmaDisputed("disputed", '["proposed"]')).toBe(true);
    expect(parseUmaDisputed("resolved", '["disputed"]')).toBe(false);
    expect(parseUmaDisputed("某个新状态", '["disputed"]')).toBeNull();
  });
});

describe("parseUmaDisputed 数组回退（单数字段缺席时）", () => {
  // 数组是字符串化 JSON(不是数组),元素见过 "proposed" / "disputed" / "resolved"。
  // 只在单数字段缺席时使用 —— 它分不清「争议中」与「争议后已仲裁」。
  it.each([
    ['"[]" 尚未提案 → 未争议', "[]", false],
    ["单次提案 → 未争议", '["proposed"]', false],
    ["提案后被争议 → 争议中", '["proposed","disputed"]', true],
    ["末位 resolved → 已终局", '["proposed","disputed","resolved"]', false],
    [
      "争议后重新提案且未再被争议 → 已不在争议中",
      '["proposed","disputed","proposed"]',
      false,
    ],
  ])("%s", (_name, raw, expected) => {
    expect(parseUmaDisputed(undefined, raw)).toBe(expected);
  });

  it("两个字段都缺席 / 坏 JSON / 未观测取值 → null（fail-open）", () => {
    expect(parseUmaDisputed(undefined, undefined)).toBeNull();
    expect(parseUmaDisputed(null, null)).toBeNull();
    expect(parseUmaDisputed(undefined, "不是 JSON")).toBeNull();
    expect(parseUmaDisputed(undefined, '["settled"]')).toBeNull();
    expect(parseUmaDisputed(undefined, '{"a":1}')).toBeNull();
    expect(parseUmaDisputed(undefined, '["proposed", 42]')).toBeNull();
  });

  it("已经是数组的形态也接受（上游若改回真数组不会静默失灵）", () => {
    expect(parseUmaDisputed(undefined, ["proposed", "disputed"])).toBe(true);
  });
});

describe("tradeMarketContext", () => {
  const NOW = Math.floor(Date.parse("2026-07-01T22:00:00Z") / 1000);

  it("computes impact, liquidity share, and hours to end", () => {
    const ctx = tradeMarketContext(20_000, meta("0xc1"), NOW);
    expect(ctx?.impact24h).toBeCloseTo(0.2);
    expect(ctx?.liquidityShare).toBeCloseTo(0.4);
    expect(ctx?.hoursToEnd).toBeCloseTo(48);
  });

  it("returns null hoursToEnd for a closed market and null ctx for missing meta", () => {
    const closed = tradeMarketContext(
      1000,
      meta("0xc1", { closed: true }),
      NOW,
    );
    expect(closed?.hoursToEnd).toBeNull();
    expect(tradeMarketContext(1000, undefined, NOW)).toBeNull();
  });

  it("clamps a past endDate to 0 hours and handles zero volume", () => {
    const past = tradeMarketContext(
      1000,
      meta("0xc1", { endDate: "2026-06-30T00:00:00Z", volume24hr: 0 }),
      NOW,
    );
    expect(past?.hoursToEnd).toBe(0);
    expect(past?.impact24h).toBeNull();
  });
});

describe("readEventCategories(只读)", () => {
  it("命中本地缓存,且绝不触发任何上游请求", () => {
    // 这条是红线测试:X 播报/信号投影都跑在引擎循环里,为一个锦上添花的
    // 话题标签多打一次 gamma,就是拿监控主链路的预算换装饰。
    const db = openDb(":memory:");
    db.prepare(
      "INSERT INTO event_category (event_slug, category, subcategory, fetched_at) VALUES ('ev-a', 'Sports', 'MLB', 100)",
    ).run();
    const out = readEventCategories(db, ["ev-a"]);
    expect(out["ev-a"]).toEqual({ category: "Sports", subcategory: "MLB" });
  });

  it("未缓存的 slug 返回 null/null —— 拿不到就不加标签,不去抓", () => {
    const db = openDb(":memory:");
    const out = readEventCategories(db, ["never-seen"]);
    expect(out["never-seen"]).toEqual({ category: null, subcategory: null });
  });

  it("'' 哨兵(抓过但无该级)转成 null,与 getEventCategories 同口径", () => {
    const db = openDb(":memory:");
    db.prepare(
      "INSERT INTO event_category (event_slug, category, subcategory, fetched_at) VALUES ('ev-b', 'Politics', '', 100)",
    ).run();
    expect(readEventCategories(db, ["ev-b"])).toEqual({
      "ev-b": { category: "Politics", subcategory: null },
    });
  });

  it("老行(subcategory 为 NULL)照样供一级 —— 只读路径不重抓,能给多少给多少", () => {
    const db = openDb(":memory:");
    db.prepare(
      "INSERT INTO event_category (event_slug, category, fetched_at) VALUES ('ev-old', 'Crypto', 100)",
    ).run();
    expect(readEventCategories(db, ["ev-old"])).toEqual({
      "ev-old": { category: "Crypto", subcategory: null },
    });
  });

  it("空/重复 slug 安全:去重且不产生空键", () => {
    const db = openDb(":memory:");
    const out = readEventCategories(db, ["", "ev-a", "ev-a"]);
    expect(Object.keys(out)).toEqual(["ev-a"]);
  });
});

describe("parseGammaTs / marketStartTs(第五批:赛前/滚球按开赛时间)", () => {
  const T = Date.UTC(2026, 8, 23, 8, 0, 0) / 1000;
  it("解析 gamma 空格分隔、+00 结尾的格式", () => {
    expect(parseGammaTs("2026-09-23 08:00:00+00")).toBe(T);
  });
  it("解析标准 ISO", () => {
    expect(parseGammaTs("2026-09-23T08:00:00Z")).toBe(T);
  });
  it("空/坏值 → null", () => {
    expect(parseGammaTs(null)).toBeNull();
    expect(parseGammaTs(undefined)).toBeNull();
    expect(parseGammaTs("")).toBeNull();
    expect(parseGammaTs("not a date")).toBeNull();
  });
  it("gameStartTime 优先,缺失退 eventStartTime,都缺 → null", () => {
    expect(
      marketStartTs({
        gameStartTime: "2026-09-23 08:00:00+00",
        eventStartTime: "2026-09-23T09:00:00Z",
      }),
    ).toBe(T);
    expect(
      marketStartTs({
        gameStartTime: null,
        eventStartTime: "2026-09-23T09:00:00Z",
      }),
    ).toBe(T + 3600);
    expect(
      marketStartTs({ gameStartTime: null, eventStartTime: null }),
    ).toBeNull();
    expect(marketStartTs(undefined)).toBeNull();
  });
});
