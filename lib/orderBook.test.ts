import { afterEach, describe, it, expect, vi } from "vitest";
import {
  fetchAskBook,
  fetchBook,
  parseAskBook,
  parseBook,
  simulateBookBuy,
  bookCapacityUsd,
} from "./orderBook";

// 实测事实(2026-07-31 live curl):CLOB GET /book 返回的 bids/asks 是
// {price:string,size:string}[],且**由外向内排序 —— 最优档在数组末尾**
// (asks 从 0.99 降到 0.61)。解析层必须防御性重排,否则模拟吃单会先吃最差档。

describe("parseAskBook", () => {
  it("实测形状:字符串数字化 + 由外向内(降序)→ 升序重排,最优价在前", () => {
    const book = parseAskBook({
      asks: [
        { price: "0.99", size: "565005" },
        { price: "0.98", size: "756198.62" },
        { price: "0.61", size: "5808.64" },
      ],
    });
    expect(book).not.toBeNull();
    expect(book!.asks.map((l) => l.price)).toEqual([0.61, 0.98, 0.99]);
    expect(book!.asks[0].size).toBeCloseTo(5808.64);
  });

  it("乱序输入同样升序化(不依赖任何来路顺序)", () => {
    const book = parseAskBook({
      asks: [
        { price: "0.5", size: "10" },
        { price: "0.3", size: "10" },
        { price: "0.7", size: "10" },
      ],
    });
    expect(book!.asks.map((l) => l.price)).toEqual([0.3, 0.5, 0.7]);
  });

  it("坏档位剔除:非数字/非正 price/size 不进簿", () => {
    const book = parseAskBook({
      asks: [
        { price: "0.5", size: "10" },
        { price: "abc", size: "10" },
        { price: "0.4", size: "0" },
        { price: "-0.1", size: "5" },
        { price: "0.6" }, // size 缺失
      ],
    });
    expect(book!.asks).toEqual([{ price: 0.5, size: 10 }]);
  });

  it("形状不对(缺 asks / 非对象 / asks 非数组)→ null", () => {
    expect(parseAskBook(null)).toBeNull();
    expect(parseAskBook({})).toBeNull();
    expect(parseAskBook({ asks: "nope" })).toBeNull();
  });

  it("asks 为空数组 → 保留空簿(由模拟层判定不可成交)", () => {
    expect(parseAskBook({ asks: [] })!.asks).toEqual([]);
  });
});

// 和文件头的实测同一个形状:两边都由外向内,最优档在数组末尾(asks 从 0.99 降到 0.61,
// bids 从 0.01 升到 0.59)。
const LIVE_SHAPE = {
  market: "0xc0ffee",
  asset_id: "61872865",
  bids: [
    { price: "0.01", size: "120000" },
    { price: "0.5", size: "3000" },
    { price: "0.59", size: "812.5" },
  ],
  asks: [
    { price: "0.99", size: "565005" },
    { price: "0.98", size: "756198.62" },
    { price: "0.61", size: "5808.64" },
  ],
  last_trade_price: "0.6",
  tick_size: "0.01",
};

describe("parseBook", () => {
  it("两边都数字化、剔除坏档,并按最优在前无条件重排:asks 升序、bids 降序", () => {
    const book = parseBook(LIVE_SHAPE)!;
    expect(book.asks.map((l) => l.price)).toEqual([0.61, 0.98, 0.99]);
    expect(book.bids.map((l) => l.price)).toEqual([0.59, 0.5, 0.01]);
    expect(book.bids[0].size).toBeCloseTo(812.5);
    // 来路顺序反过来也一样。
    const flipped = parseBook({
      bids: [...LIVE_SHAPE.bids].reverse(),
      asks: [...LIVE_SHAPE.asks].reverse(),
    })!;
    expect(flipped).toEqual(book);
    expect(parseBook({ bids: [{ price: "x", size: "1" }], asks: [] })).toEqual({
      asks: [],
      bids: [],
    });
  });

  it("asks 和 parseAskBook 读出来的一样", () => {
    expect(parseBook(LIVE_SHAPE)!.asks).toEqual(parseAskBook(LIVE_SHAPE)!.asks);
  });

  it("任何一边缺失或不是数组 → null;空数组保留空的那一边", () => {
    expect(parseBook(null)).toBeNull();
    expect(parseBook({ asks: [] })).toBeNull();
    expect(parseBook({ bids: [] })).toBeNull();
    expect(parseBook({ bids: "no", asks: [] })).toBeNull();
    expect(parseBook({ bids: [], asks: [] })).toEqual({ asks: [], bids: [] });
  });
});

describe("fetchAskBook 和 fetchBook", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const stubFetch = (status: number, body: unknown) => {
    const fn = vi.fn(
      async (_url: string, _init?: RequestInit) =>
        new Response(JSON.stringify(body), { status }),
    );
    vi.stubGlobal("fetch", fn);
    return fn;
  };

  it("fetchAskBook 的行为和改动前相同:同一个地址、请求头,只解析卖盘,非 ok 抛错", async () => {
    const fn = stubFetch(200, LIVE_SHAPE);
    const book = await fetchAskBook("61872865");
    expect(book).toEqual(parseAskBook(LIVE_SHAPE));
    expect(book).not.toHaveProperty("bids");
    expect(fn).toHaveBeenCalledTimes(1);
    const [url, init] = fn.mock.calls[0];
    expect(url).toBe("https://clob.polymarket.com/book?token_id=61872865");
    expect(init?.headers).toEqual({ "User-Agent": "polymarket-whalewatch" });
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    stubFetch(200, { asks: "nope" });
    expect(await fetchAskBook("61872865")).toBeNull();
    stubFetch(404, { error: "No orderbook exists for the requested token id" });
    await expect(fetchAskBook("61872865")).rejects.toThrow("fetchAskBook 404");
  });

  it("fetchBook:同一个地址,两边都解析;非 ok 抛错,形状不对是 null", async () => {
    const fn = stubFetch(200, LIVE_SHAPE);
    expect(await fetchBook("61872865", 1500)).toEqual(parseBook(LIVE_SHAPE));
    const [url, init] = fn.mock.calls[0];
    expect(url).toBe("https://clob.polymarket.com/book?token_id=61872865");
    expect(init?.headers).toEqual({ "User-Agent": "polymarket-whalewatch" });
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    stubFetch(200, { asks: [] });
    expect(await fetchBook("61872865")).toBeNull();
    stubFetch(404, { error: "No orderbook exists for the requested token id" });
    await expect(fetchBook("61872865")).rejects.toThrow("fetchBook 404");
  });
});

describe("simulateBookBuy", () => {
  it("单档吃满:$500 @ 0.61 × 深度足够 → 均价即档价,份额=500/0.61", () => {
    const fill = simulateBookBuy([{ price: 0.61, size: 5808 }], 500);
    expect(fill).not.toBeNull();
    expect(fill!.avgPrice).toBeCloseTo(0.61);
    expect(fill!.filledUsd).toBeCloseTo(500);
    expect(fill!.shares).toBeCloseTo(500 / 0.61);
  });

  it("跨档吃单:先吃最优档再吃次档,均价按耗资加权", () => {
    // 档1: 0.50 × 400 份额 = $200;剩 $300 吃 0.60 档 → 500 份额
    const fill = simulateBookBuy(
      [
        { price: 0.5, size: 400 },
        { price: 0.6, size: 100000 },
      ],
      500,
    );
    const shares = 400 + 300 / 0.6;
    expect(fill!.filledUsd).toBeCloseTo(500);
    expect(fill!.shares).toBeCloseTo(shares);
    expect(fill!.avgPrice).toBeCloseTo(500 / shares); // ≈0.5556,介于两档之间
  });

  it("薄盘部分成交:全簿吃穿仍不够 → filledUsd < 目标,均价按已成交部分", () => {
    const fill = simulateBookBuy(
      [
        { price: 0.4, size: 100 }, // $40
        { price: 0.5, size: 100 }, // $50
      ],
      500,
    );
    expect(fill!.filledUsd).toBeCloseTo(90);
    expect(fill!.shares).toBeCloseTo(200);
    expect(fill!.avgPrice).toBeCloseTo(90 / 200);
  });

  it("空簿 / 非正目标金额 → null", () => {
    expect(simulateBookBuy([], 500)).toBeNull();
    expect(simulateBookBuy([{ price: 0.5, size: 10 }], 0)).toBeNull();
    expect(simulateBookBuy([{ price: 0.5, size: 10 }], -5)).toBeNull();
  });
});

// 容量标尺(第一梯队五件套):带内深度 = 「跟随资金在把价格推出 bestAsk+band
// 之前最多能吃多少美元」。带宽用绝对 cents 而非相对百分比 —— 本仓执行/markout
// 口径全是 cents,且 0-1 概率价上相对带宽在低价端会塌缩。
describe("bookCapacityUsd", () => {
  it("带内深度:只累计 price ≤ bestAsk + band 的档位名义额", () => {
    const asks = [
      { price: 0.5, size: 1000 }, // $500
      { price: 0.51, size: 2000 }, // $1020
      { price: 0.53, size: 500 }, // $265
      { price: 0.56, size: 100 }, // 带外
    ];
    expect(bookCapacityUsd(asks, 1)).toBeCloseTo(1520); // ≤0.51
    expect(bookCapacityUsd(asks, 3)).toBeCloseTo(1785); // ≤0.53
  });

  it("边界档恰在 bestAsk+band 上必须计入(浮点容差)", () => {
    // 0.1 + 1¢ = 0.11,浮点下 0.1+0.01=0.11000000000000001,朴素比较会漏档。
    const asks = [
      { price: 0.1, size: 100 },
      { price: 0.11, size: 100 },
    ];
    expect(bookCapacityUsd(asks, 1)).toBeCloseTo(10 + 11);
  });

  it("band=0 → 仅最优价档(含同价多档)", () => {
    const asks = [
      { price: 0.5, size: 100 },
      { price: 0.5, size: 200 },
      { price: 0.51, size: 100 },
    ];
    expect(bookCapacityUsd(asks, 0)).toBeCloseTo(150);
  });

  it("空簿 / 负带宽 → null(容量未知,不是 0 —— 0 会被当成「真没深度」)", () => {
    expect(bookCapacityUsd([], 1)).toBeNull();
    expect(bookCapacityUsd([{ price: 0.5, size: 10 }], -1)).toBeNull();
  });
});
