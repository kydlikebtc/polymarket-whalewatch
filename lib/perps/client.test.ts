import { describe, expect, it } from "vitest";
import {
  epochSec,
  intervalSec,
  parseInstrumentInfo,
  parseInstrumentStat,
  fetchPerpsFundingHistory,
  fetchPerpsPositionsAll,
  fetchPerpsTickers,
  fetchPerpsWins,
  parseFundingPoint,
  parseWinRow,
  getPerpsJson,
  num,
  parsePosition,
  parseStats,
  parseTicker,
  PerpsHttpError,
  PerpsRateLimited,
  perpsApiUrl,
  rowsOf,
  totalOf,
  type PerpsFetcher,
} from "./client";

// tickers 的第一行是运行机上探针 perps-loop 12-17 读到的原样（外层是 89 行的数组）。仓位行的字段按文档写，
// 外层按运行机读到的 {instrument_id, symbol, timestamp, total, entries}。
const TICKER = {
  instrument_id: 1,
  symbol: "SP500-USD",
  index_price: "7127.55861",
  mark_price: "7133.4",
  last_price: "7136.7",
  mid_price: "7134.4",
  open_interest: "148.31898",
  long_count: 210,
  short_count: 80,
  funding_rate: "0.00002122",
  next_funding: 1797526800000,
  timestamp: 1797523273897,
};
const POSITION = {
  rank: 1,
  account: "0xAbC",
  side: "long",
  size: "76.6",
  entry_price: "6001.2",
  notional: "460735",
  unrealized_pnl: "-120.5",
  leverage: "25",
};

const json = (
  body: unknown,
  status = 200,
  headers: Record<string, string> = {},
) => new Response(JSON.stringify(body), { status, headers });

describe("解析", () => {
  it("数字和时间戳宽松", () => {
    expect(num("1.5")).toBe(1.5);
    expect(num("")).toBeNull();
    expect(num("x")).toBeNull();
    expect(num(Infinity)).toBeNull();
    expect(epochSec(1765980000000)).toBe(1765980000);
    expect(epochSec(1765980000)).toBe(1765980000);
    expect(epochSec("2025-12-17T14:00:00Z")).toBe(1765980000);
    expect(epochSec(null)).toBeNull();
  });
  it("外层：数组、data、rows、data.data 都认；total 也找 data.total", () => {
    expect(rowsOf([TICKER])).toHaveLength(1);
    expect(rowsOf({ data: [TICKER] })).toHaveLength(1);
    expect(rowsOf({ total: 3, rows: [POSITION] })).toHaveLength(1);
    expect(rowsOf({ data: { positions: [POSITION] } })).toHaveLength(1);
    const real = {
      instrument_id: 7,
      symbol: "BTC-USD",
      timestamp: 1797523273897,
      total: 841,
      entries: [POSITION],
    };
    expect(rowsOf(real)).toHaveLength(1);
    expect(totalOf(real)).toBe(841);
    expect(rowsOf({ ok: true })).toBeNull();
    expect(totalOf({ total: 302, data: [] })).toBe(302);
    expect(totalOf({ data: { total: "7", rows: [] } })).toBe(7);
  });
  it("tickers 一行：未平仓美元 = 合约数 × 标记价，下次结算换成秒", () => {
    const t = parseTicker(TICKER)!;
    expect(t.instrumentId).toBe(1);
    expect(t.symbol).toBe("SP500-USD");
    expect(t.openInterestUsd).toBeCloseTo(148.31898 * 7133.4);
    expect(t.fundingRate).toBe(0.00002122);
    expect(t.nextFundingSec).toBe(1797526800);
    expect(t.atSec).toBe(1797523273);
    expect(parseTicker({ symbol: "X" })).toBeNull();
    expect(
      parseTicker({ ...TICKER, mark_price: null })!.openInterestUsd,
    ).toBeNull();
  });
  it("仓位一行：地址小写，方向从 side 或带符号的数量来，读不到给 null", () => {
    const p = parsePosition(POSITION)!;
    expect(p).toEqual({
      rank: 1,
      account: "0xabc",
      side: "long",
      size: 76.6,
      entryPrice: 6001.2,
      notional: 460735,
      unrealizedPnl: -120.5,
      leverage: 25,
    });
    const s = parsePosition({ account: "0x1", size: "-3" })!;
    expect(s.side).toBe("short");
    expect(s.size).toBe(3);
    expect(s.leverage).toBeNull();
    expect(parsePosition({ size: 1 })).toBeNull();
  });
  it("exchange-stats", () => {
    const s = parseStats({
      volume: "465197970",
      open_interest: 31373297,
      fees: "170342",
    });
    expect([s.volume, s.openInterest, s.fees]).toEqual([
      465197970, 31373297, 170342,
    ]);
    expect(parseStats("x").volume).toBeNull();
  });
});

describe("请求", () => {
  it("429 抛 PerpsRateLimited 不重试；别的非 2xx 抛 PerpsHttpError", async () => {
    let calls = 0;
    const f: PerpsFetcher = async () => {
      calls++;
      return json({ error: "slow down" }, 429, { "retry-after": "12" });
    };
    await expect(getPerpsJson(perpsApiUrl("tickers"), f)).rejects.toMatchObject(
      {
        name: "PerpsRateLimited",
        route: "tickers",
        retryAfterSec: 12,
      },
    );
    expect(calls).toBe(1);
    await expect(
      getPerpsJson(perpsApiUrl("largest-positions"), async () =>
        json({ error: "client_error" }, 400),
      ),
    ).rejects.toBeInstanceOf(PerpsHttpError);
    expect(new PerpsRateLimited("x", null).message).toBe("perps x 429");
  });
  it("tickers 地址和解析", async () => {
    const urls: string[] = [];
    const r = await fetchPerpsTickers({
      fetcher: async (u) => {
        urls.push(u);
        return json({ data: [TICKER, { bad: 1 }] });
      },
    });
    expect(urls).toEqual([
      "https://api.perpetuals.polymarket.com/v1/info/tickers",
    ]);
    expect(r.rows).toHaveLength(1);
    expect(r.rawRows).toBe(2);
  });
  it("仓位翻页：按 offset 读到 total、一页不满或页数上限为止，同账户同方向只算一次", async () => {
    const all = Array.from({ length: 25 }, (_, i) => ({
      ...POSITION,
      rank: i + 1,
      account: `0x${i}`,
    }));
    const urls: string[] = [];
    const fetcher: PerpsFetcher = async (u) => {
      urls.push(u);
      const q = new URL(u).searchParams;
      const limit = Number(q.get("limit"));
      const offset = Number(q.get("offset") ?? 0);
      // 第二页和第一页重叠一行（翻页期间名次变了）
      const from = offset === 0 ? 0 : offset - 1;
      return json({
        instrument_id: 7,
        symbol: "X",
        timestamp: 1,
        total: 25,
        entries: all.slice(from, from + limit),
      });
    };
    const r = await fetchPerpsPositionsAll(7, { fetcher, pageSize: 10 });
    expect(urls[0]).toBe(
      "https://api.perpetuals.polymarket.com/v1/info/largest-positions?instrument_id=7&limit=10",
    );
    expect(urls[1]).toContain("offset=10");
    expect(r.pages).toBe(3);
    expect(r.rows).toHaveLength(25);
    expect(r.truncated).toBe(false);
    const capped = await fetchPerpsPositionsAll(7, {
      fetcher,
      pageSize: 10,
      maxPages: 2,
    });
    expect(capped.truncated).toBe(true);
  });
});

describe("T27 品种信息和 24 小时统计的解析（按文档）", () => {
  it("结算间隔：1h / 8h / 30m / 秒数；认不出来是 null", () => {
    expect(intervalSec("1h")).toBe(3600);
    expect(intervalSec("8H")).toBe(28_800);
    expect(intervalSec("30m")).toBe(1800);
    expect(intervalSec(3600)).toBe(3600);
    expect(intervalSec("hourly")).toBeNull();
    expect(intervalSec(0)).toBeNull();
    expect(intervalSec(null)).toBeNull();
  });

  it("品种信息：品类小写、分档按下限排好、坏档丢掉；没有 id 或 symbol 的整行不要", () => {
    const i = parseInstrumentInfo({
      instrument_id: 7,
      symbol: "NVDA-USDC",
      category: "Equity",
      display_symbol: "NVDA-USD",
      max_leverage: "10",
      risk_tiers: [
        { lower_bound: "500000", max_leverage: 5 },
        { lower_bound: "0", max_leverage: 10 },
        { lower_bound: "x", max_leverage: 3 },
      ],
      close_only: true,
    })!;
    expect(i).toMatchObject({
      instrumentId: 7,
      category: "equity",
      displaySymbol: "NVDA-USD",
      maxLeverage: 10,
      closeOnly: true,
      isolatedOnly: null,
      settled: false,
      fundingIntervalSec: null,
    });
    expect(i.riskTiers).toEqual([
      { lowerBound: 0, maxLeverage: 10 },
      { lowerBound: 500_000, maxLeverage: 5 },
    ]);
    expect(parseInstrumentInfo({ symbol: "X" })).toBeNull();
    expect(parseInstrumentInfo({ instrument_id: 1 })).toBeNull();
  });

  it("24 小时统计：open_price 为 0 当没有；成交额读不到是 null", () => {
    expect(
      parseInstrumentStat({ instrument_id: 1, volume: "5", open_price: "0" }),
    ).toEqual({
      instrumentId: 1,
      volume24h: 5,
      open24h: null,
    });
    expect(parseInstrumentStat({ instrument_id: 2 })).toEqual({
      instrumentId: 2,
      volume24h: null,
      open24h: null,
    });
  });
});

describe("Z2 开盘时刻、单笔盈利榜、资金费率记录", () => {
  it("品种信息的 opens_at（毫秒）→ 秒；没给是 null", () => {
    // 12-18 实读：H200-USD（id 111）带 opens_at 1797613200000（当天 17:00 UTC），ui_live_time 是 null。
    expect(
      parseInstrumentInfo({
        instrument_id: 111,
        symbol: "H200-USD",
        category: "equity",
        opens_at: 1797613200000,
        ui_live_time: null,
      })?.opensAt,
    ).toBe(1797613200);
    expect(
      parseInstrumentInfo({ instrument_id: 1, symbol: "SP500-USD" })?.opensAt,
    ).toBeNull();
  });

  it("单笔盈利一行：地址小写、盈利是字符串、时间毫秒 → 秒、杠杆可以没有", () => {
    // 12-18 实读的周榜第 1 行（账户换成假的）。
    expect(
      parseWinRow({
        rank: 1,
        account: "0xAbCd",
        instrument_id: 6,
        symbol: "BTC-USD",
        side: "short",
        pnl: "26666.176615889650416983",
        timestamp: 1797380747925,
        leverage: 21,
      }),
    ).toEqual({
      rank: 1,
      account: "0xabcd",
      instrumentId: 6,
      symbol: "BTC-USD",
      side: "short",
      pnl: 26666.176615889650416983,
      at: 1797380747,
      leverage: 21,
    });
    expect(
      parseWinRow({ account: "0x1", side: "long", leverage: null }),
    ).toMatchObject({ rank: null, instrumentId: null, leverage: null });
    expect(parseWinRow({ rank: 1 })).toBeNull();
  });

  it("单笔盈利榜：一次读 limit=100，外层 entries", async () => {
    const urls: string[] = [];
    const r = await fetchPerpsWins("month", {
      fetcher: async (u) => {
        urls.push(u);
        return json({
          window: "month",
          timestamp: 1797611363716,
          entries: [
            { rank: 1, account: "0xA", pnl: "5", side: "long" },
            { rank: 2, account: "0xA", pnl: "4", side: "long" },
          ],
        });
      },
    });
    expect(urls).toEqual([
      "https://api.perpetuals.polymarket.com/v1/info/leaderboard/wins?window=month&limit=100",
    ]);
    // 同一个账户可以占好几行，不去重。
    expect(r.rows.map((x) => x.rank)).toEqual([1, 2]);
    expect(r.total).toBeNull();
  });

  it("资金费率一条：字符串费率、毫秒时刻；时刻或费率读不到的整条不要", () => {
    expect(
      parseFundingPoint({
        funding_rate: "0.0000125",
        timestamp: 1797609600022,
      }),
    ).toEqual({ atMs: 1797609600022, rate: 0.0000125 });
    expect(parseFundingPoint({ funding_rate: "x", timestamp: 1 })).toBeNull();
    expect(parseFundingPoint({ funding_rate: "0.1" })).toBeNull();
  });

  // 假上游：每小时一条（整点后 22 毫秒），新的在前，一页最多 100 条；end_timestamp 往前翻，带 cursor 回 400。
  const H = 3_600_000;
  const NOW_MS = 1797609600022;
  const fundingFake = (oldestMs: number) => {
    const urls: string[] = [];
    const fetcher: PerpsFetcher = async (u) => {
      urls.push(u);
      const q = new URL(u).searchParams;
      if (q.has("cursor")) return json({ error: "client_error" }, 400);
      const start = Number(q.get("start_timestamp") ?? NOW_MS - 24 * H);
      const end = Number(q.get("end_timestamp") ?? NOW_MS);
      const all: { funding_rate: string; timestamp: number }[] = [];
      for (let t = NOW_MS; t >= Math.max(start, oldestMs); t -= H)
        if (t <= end)
          all.push({ funding_rate: String(t / 1e17), timestamp: t });
      return json({ data: all.slice(0, 100), more: all.length > 100 });
    };
    return { urls, fetcher };
  };

  it("资金费率记录：start 不动，end 设成上一页最老一条前 1 毫秒往前翻，读到 30 天（8 页）", async () => {
    const since = NOW_MS - 30 * 24 * H;
    const { urls, fetcher } = fundingFake(0);
    const r = await fetchPerpsFundingHistory(6, since, { fetcher });
    expect(urls[0]).toBe(
      `https://api.perpetuals.polymarket.com/v1/info/funding?instrument_id=6&start_timestamp=${since}`,
    );
    expect(urls[1]).toBe(
      `https://api.perpetuals.polymarket.com/v1/info/funding?instrument_id=6&start_timestamp=${since}&end_timestamp=${NOW_MS - 99 * H - 1}`,
    );
    expect(r.pages).toBe(8);
    expect(r.truncated).toBe(false);
    // 30 天 = 720 小时，加上 since 那一刻本身那一条，共 721 条，新的在前、不重复。
    expect(r.rows).toHaveLength(721);
    expect(r.rows[0].atMs).toBe(NOW_MS);
    expect(r.rows.at(-1)!.atMs).toBe(since);
    expect(new Set(r.rows.map((x) => x.atMs)).size).toBe(721);
  });

  it("资金费率记录：品种上线不满 30 天时读到头就停；到页数上限标 truncated", async () => {
    const young = fundingFake(NOW_MS - 150 * H);
    const r = await fetchPerpsFundingHistory(6, NOW_MS - 30 * 24 * H, {
      fetcher: young.fetcher,
    });
    expect(r.pages).toBe(2);
    expect(r.rows).toHaveLength(151);
    const capped = await fetchPerpsFundingHistory(6, NOW_MS - 30 * 24 * H, {
      fetcher: fundingFake(0).fetcher,
      maxPages: 3,
    });
    expect(capped.pages).toBe(3);
    expect(capped.truncated).toBe(true);
    expect(capped.rows).toHaveLength(300);
  });

  it("资金费率记录：上游不认 end_timestamp（每次给同一页）时第二页就停，不原地打转", async () => {
    let calls = 0;
    const page = Array.from({ length: 100 }, (_, i) => ({
      funding_rate: "0.0001",
      timestamp: NOW_MS - i * H,
    }));
    const r = await fetchPerpsFundingHistory(6, NOW_MS - 30 * 24 * H, {
      fetcher: async () => {
        calls++;
        return json({ data: page, more: true });
      },
    });
    expect(calls).toBe(2);
    expect(r.rows).toHaveLength(100);
  });
});
