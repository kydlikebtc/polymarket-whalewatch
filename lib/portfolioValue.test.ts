import { beforeEach, describe, expect, it, vi } from "vitest";

// 钱包总资产(/v2/value,第二轮 U8)。钉三件事:只认问的那个钱包的回包(逗号分隔几个
// 钱包时上游照样回 200,value 是 0);value 必须是有限非负数;拿不到就抛错,让路由
// 降级成 null 且不缓存。测试里不打上游。

const { fetchMock } = vi.hoisted(() => ({ fetchMock: vi.fn() }));
vi.mock("./fetchWithRetry", () => ({ fetchWithRetry: fetchMock }));

import { fetchPortfolioValue, parsePortfolioValue } from "./portfolioValue";

const W = `0x${"ab".repeat(20)}`;
const W_UPPER = `0x${"AB".repeat(20)}`;
const W2 = `0x${"cd".repeat(20)}`;
// 11-06 线上回包的形状(带 nocache 实测),地址换成了假的。
const LIVE = { data: { proxy_wallet: W, value: 6591646.2575 } };

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

describe("parsePortfolioValue", () => {
  it("官方形状:取 value;地址大小写不同也认;0 是合法的值", () => {
    expect(parsePortfolioValue(LIVE, W)).toBe(6591646.2575);
    expect(parsePortfolioValue(LIVE, W_UPPER)).toBe(6591646.2575);
    expect(
      parsePortfolioValue({ data: { proxy_wallet: W_UPPER, value: 0 } }, W),
    ).toBe(0);
  });

  it("value 是数字字符串也认;空串、负数、NaN、Infinity、别的类型不认", () => {
    const v = (value: unknown) =>
      parsePortfolioValue({ data: { proxy_wallet: W, value } }, W);
    expect(v("1234.5")).toBe(1234.5);
    expect(v("")).toBeNull();
    expect(v("  ")).toBeNull();
    expect(v("abc")).toBeNull();
    expect(v(-1)).toBeNull();
    expect(v(Number.NaN)).toBeNull();
    expect(v(Number.POSITIVE_INFINITY)).toBeNull();
    expect(v(null)).toBeNull();
    expect(v(true)).toBeNull();
  });

  it("钱包对不上 = null(包括逗号分隔几个钱包时回的那串拼接地址)", () => {
    expect(
      parsePortfolioValue({ data: { proxy_wallet: W2, value: 5 } }, W),
    ).toBeNull();
    expect(
      parsePortfolioValue(
        { data: { proxy_wallet: `${W},${W2}`, value: 0 } },
        W,
      ),
    ).toBeNull();
  });

  it("形状不对 = null", () => {
    for (const raw of [
      null,
      undefined,
      "x",
      {},
      { data: null },
      { data: "x" },
      { data: [] },
      { value: 5 },
      { data: { value: 5 } },
    ]) {
      expect(parsePortfolioValue(raw, W)).toBeNull();
    }
  });
});

describe("fetchPortfolioValue", () => {
  beforeEach(() => {
    fetchMock.mockReset();
  });

  it("一次一个钱包(小写)、每次一个新的 _cb;回美元和读到的时刻", async () => {
    fetchMock.mockImplementation(async () => json(LIVE));
    const v = await fetchPortfolioValue(W_UPPER, 1_793_800_000);
    expect(v).toEqual({ value: 6591646.2575, at: 1_793_800_000 });
    await fetchPortfolioValue(W, 1_793_800_060);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const urls = fetchMock.mock.calls.map((c) => new URL(String(c[0])));
    expect(urls[0].origin + urls[0].pathname).toBe(
      "https://data-api.polymarket.com/v2/value",
    );
    expect(urls[0].searchParams.get("user")).toBe(W);
    expect(urls[0].searchParams.get("_cb")).toMatch(/^[0-9a-z]+$/);
    expect(urls[1].searchParams.get("_cb")).not.toBe(
      urls[0].searchParams.get("_cb"),
    );
    // 不带 condition(会去掉组合单那一项)。
    expect(urls[0].searchParams.has("condition")).toBe(false);
  });

  it("上游非 2xx、回包认不出:抛错(路由降级成 null、不缓存)", async () => {
    fetchMock.mockImplementationOnce(async () => json({ error: "x" }, 500));
    await expect(fetchPortfolioValue(W)).rejects.toThrow(/500/);
    fetchMock.mockImplementationOnce(async () =>
      json({ data: { proxy_wallet: `${W},${W2}`, value: 0 } }),
    );
    await expect(fetchPortfolioValue(W)).rejects.toThrow(/unexpected body/);
  });

  it("地址不合法:不打上游直接抛", async () => {
    await expect(fetchPortfolioValue("0x1234")).rejects.toThrow(/bad wallet/);
    await expect(fetchPortfolioValue(`${W},${W2}`)).rejects.toThrow(
      /bad wallet/,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
