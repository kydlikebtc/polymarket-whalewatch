import { afterEach, describe, expect, it, vi } from "vitest";
import {
  composeWalletPnl,
  fetchPnlHistory,
  fetchProfileStats,
  maxDrawdown,
  parseProfileStats,
  parseUserPnl,
  readPnl,
  type PnlPoint,
} from "./walletPnl";

// 原样线上行(2026-11-03 抓取)。
// 0xf031…c80c,interval=1m 的最后一个点(此刻点,时间不在整天上)和第一个点。
const LIVE_F031_NOW = {
  timestamp: 1793685358,
  source_block: 96653268,
  realized_market_pnl: 11013006.29056,
  realized_lp_pnl: 0.0,
  realized_combo_pnl: 0.0,
  unrealized_pnl: -27537.537089,
  fees_refunded: 0.0,
  maker_rebate: 386422.6453,
  taker_rebate: 32899.703,
  reward_income: 86942.5182,
  yield_income: 3212.6273,
  referral_income: 0.0,
  deposits: null,
  withdrawals: null,
  realized_pnl: 11013006.29056,
  wallet_income: 509477.4938,
  position_pnl: 10985468.753471,
  settled_pnl: 11522483.78436,
  economic_pnl: 11494946.247271,
  trade_pnl: 11142789.191471,
  sponsored_income: 90155.1455,
  fees: -157320.438,
  fees_paid: -157320.438,
  cashflow_net: null,
  volume: 384470954.460423,
  volume_usdc: 159612985.542511,
  trade_count: 303130,
};
const LIVE_F031_OCT04 = {
  timestamp: 1791158400,
  source_block: 94968166,
  realized_market_pnl: 5354059.558641,
  realized_lp_pnl: 0.0,
  realized_combo_pnl: 0.0,
  unrealized_pnl: -600473.905321,
  fees_refunded: 0.0,
  maker_rebate: 326166.4198,
  taker_rebate: 8520.7908,
  reward_income: 24547.5949,
  yield_income: 1607.8848,
  referral_income: 0.0,
  deposits: null,
  withdrawals: null,
  realized_pnl: 5354059.558641,
  wallet_income: 360842.6903,
  position_pnl: 4753585.65332,
  settled_pnl: 5714902.248941,
  economic_pnl: 5114428.34362,
  trade_pnl: 4808619.55888,
  sponsored_income: 26155.4797,
  fees: -55033.90556,
  fees_paid: -55033.90556,
  cashflow_net: null,
  volume: 271131949.44147,
  volume_usdc: 109523873.346633,
  trade_count: 265056,
};
// 0x85f0…3f67 的第一个点:手续费有退还(fees ≠ fees_paid)。
const LIVE_85F0_FIRST = {
  timestamp: 1775260800,
  source_block: 85070381,
  realized_market_pnl: 0.0,
  realized_lp_pnl: 0.0,
  realized_combo_pnl: 0.0,
  unrealized_pnl: -2327.829848,
  fees_refunded: 3466.480858,
  maker_rebate: 0.0,
  taker_rebate: 0.0,
  reward_income: 0.0,
  yield_income: 0.0,
  referral_income: 0.0,
  deposits: null,
  withdrawals: null,
  realized_pnl: 0.0,
  wallet_income: 0.0,
  position_pnl: -2327.829848,
  settled_pnl: 0.0,
  economic_pnl: -2327.829848,
  trade_pnl: -1436.717516,
  sponsored_income: 0.0,
  fees: -4357.59319,
  fees_paid: -891.112332,
  cashflow_net: null,
  volume: 209022.99,
  volume_usdc: 43575.9319,
  trade_count: 8,
};
// 月成交榜第一(0xfe78…0319)2026-05-27 的点:返佣和奖励占得多,手续费退还大。
const LIVE_FE78_MAY27 = {
  timestamp: 1779840000,
  source_block: 87485873,
  realized_market_pnl: 1938189.964693,
  realized_lp_pnl: 0.0,
  realized_combo_pnl: 0.0,
  unrealized_pnl: 8519.101511,
  fees_refunded: 2672331.764382,
  maker_rebate: 202221.1727,
  taker_rebate: 0.0,
  reward_income: 121709.535,
  yield_income: 0.0,
  referral_income: 0.0,
  deposits: null,
  withdrawals: null,
  realized_pnl: 1938189.964693,
  wallet_income: 323930.7077,
  position_pnl: 1946709.066204,
  settled_pnl: 2262120.672393,
  economic_pnl: 2270639.773904,
  trade_pnl: 2284131.027629,
  sponsored_income: 121709.535,
  fees: -3009753.725807,
  fees_paid: -337421.961425,
  cashflow_net: null,
  volume: 199382683.760593,
  volume_usdc: 91987959.404428,
  trade_count: 457972,
};
// 0xf031…c80c 的 /v2/user-stats。
const LIVE_F031_STATS = {
  data: {
    proxy_wallet: "0xf0318c32136c2db7fec88b84869aee6a1106c80c",
    trades: 1186,
    biggest_win: 1409061.71218,
    views: 173481,
    join_date: 1769123843,
    all_time_pnl: { ...LIVE_F031_OCT04, timestamp: 1792774160 },
  },
};

const NOW = 1793700000;
const WALLET = "0xf0318c32136c2db7fec88b84869aee6a1106c80c";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("parseUserPnl", () => {
  it("线上点:字段映射,按时间排好,出入金是 null 不当 0", () => {
    const parsed = parseUserPnl({
      data: {
        proxy_wallet: WALLET,
        interval: "all",
        fidelity: "1d",
        source_fidelity: "1d",
        points: [LIVE_F031_NOW, LIVE_F031_OCT04],
      },
    });
    expect(parsed?.skipped).toBe(0);
    const [first, last] = parsed!.points;
    expect(first.ts).toBe(1791158400);
    expect(last).toMatchObject({
      ts: 1793685358,
      realizedMarket: 11013006.29056,
      unrealized: -27537.537089,
      positionPnl: 10985468.753471,
      tradePnl: 11142789.191471,
      economicPnl: 11494946.247271,
      walletIncome: 509477.4938,
      makerRebate: 386422.6453,
      feesPaid: -157320.438,
      deposits: null,
      withdrawals: null,
    });
  });

  it("上游的分项关系在原样行上成立(这是页面拆解表的依据)", () => {
    for (const row of [
      LIVE_F031_NOW,
      LIVE_F031_OCT04,
      LIVE_85F0_FIRST,
      LIVE_FE78_MAY27,
    ]) {
      const p = parseUserPnl({ data: { points: [row] } })!.points[0];
      const sum =
        p.realizedMarket! + p.realizedLp! + p.realizedCombo! + p.unrealized!;
      expect(p.positionPnl).toBeCloseTo(sum, 4);
      // 主页口径 = 持仓盈亏 − AMM 做市 − fees_paid(加回手续费净支出)
      expect(p.tradePnl).toBeCloseTo(
        p.positionPnl! - p.realizedLp! - p.feesPaid!,
        4,
      );
      expect(p.economicPnl).toBeCloseTo(p.positionPnl! + p.walletIncome!, 4);
      expect(p.walletIncome).toBeCloseTo(
        p.makerRebate! +
          p.takerRebate! +
          p.rewardIncome! +
          p.yieldIncome! +
          p.referralIncome!,
        4,
      );
    }
  });

  it("坏点跳过并计数;同一时刻只留一个;结构不对返回 null", () => {
    const parsed = parseUserPnl({
      data: {
        points: [
          LIVE_F031_OCT04,
          { ...LIVE_F031_OCT04 },
          { timestamp: "x" },
          null,
          { ...LIVE_F031_NOW, trade_pnl: "11142789" },
        ],
      },
    });
    expect(parsed?.points.map((p) => p.ts)).toEqual([1791158400]);
    expect(parsed?.skipped).toBe(3);
    expect(parseUserPnl({ data: null })).toBeNull();
    expect(parseUserPnl({ data: { points: "nope" } })).toBeNull();
    expect(parseUserPnl(null)).toBeNull();
  });
});

describe("parseProfileStats", () => {
  it("线上 user-stats:注册日期、最大单笔、浏览量、市场数;all_time_pnl 不用", () => {
    expect(parseProfileStats(LIVE_F031_STATS)).toEqual({
      joinDate: 1769123843,
      biggestWin: 1409061.71218,
      views: 173481,
      marketsTraded: 1186,
    });
  });

  it("data:null 是「没有这个用户」;join_date 为 null 是正常状态", () => {
    expect(parseProfileStats({ data: null })).toBeNull();
    expect(
      parseProfileStats({
        data: { trades: 0, biggest_win: 0, views: 0, join_date: null },
      }),
    ).toEqual({ joinDate: null, biggestWin: 0, views: 0, marketsTraded: 0 });
  });
});

describe("maxDrawdown", () => {
  const pts = (vs: (number | null)[]) =>
    vs.map((v, i) => ({ ts: 1000 + i * 86_400, v }));

  it("取到它之前最高点的最大距离,记下高点、低点和有没有收复", () => {
    expect(maxDrawdown(pts([0, 100, 50, 120, 30, 60]))).toEqual({
      amount: 90,
      peakTs: 1000 + 3 * 86_400,
      peakValue: 120,
      troughTs: 1000 + 4 * 86_400,
      troughValue: 30,
      recoveredTs: null,
    });
    const healed = maxDrawdown(pts([10, -40, 5, 10, 12]));
    expect(healed).toMatchObject({
      amount: 50,
      peakValue: 10,
      troughValue: -40,
      recoveredTs: 1000 + 3 * 86_400,
    });
  });

  it("跳过 null;一路涨或只有一个点没有回撤;第一个点之前不假设从 0 开始", () => {
    expect(maxDrawdown(pts([null, 5, null, 3]))).toMatchObject({
      amount: 2,
      peakValue: 5,
      troughValue: 3,
    });
    expect(maxDrawdown(pts([1, 2, 3]))).toBeNull();
    expect(maxDrawdown(pts([7]))).toBeNull();
    expect(maxDrawdown(pts([]))).toBeNull();
    // 一开始就是负的、一路往下:从第一个点算,不是从 0 算
    expect(maxDrawdown(pts([-10, -30]))).toMatchObject({ amount: 20 });
  });
});

describe("readPnl", () => {
  it("线上钱包:返佣奖励占 4% 和 14%,都是靠买卖本身", () => {
    expect(
      readPnl(
        LIVE_F031_NOW.position_pnl,
        LIVE_F031_NOW.wallet_income,
        LIVE_F031_NOW.economic_pnl,
      ),
    ).toEqual({
      reading: "trading_led",
      incentiveShare: expect.closeTo(0.0443, 4),
    });
    expect(
      readPnl(
        LIVE_FE78_MAY27.position_pnl,
        LIVE_FE78_MAY27.wallet_income,
        LIVE_FE78_MAY27.economic_pnl,
      ).incentiveShare,
    ).toBeCloseTo(0.1427, 4);
  });

  it("一半以上来自返佣奖励 / 持仓亏损靠返佣转正 / 全口径亏损 / 没覆盖不判断", () => {
    expect(readPnl(400, 600, 1000)).toEqual({
      reading: "incentive_led",
      incentiveShare: 0.6,
    });
    expect(readPnl(-200, 500, 300)).toEqual({
      reading: "incentive_rescued",
      incentiveShare: 1,
    });
    expect(readPnl(-500, 100, -400).reading).toBe("losing");
    expect(readPnl(null, null, null).reading).toBeNull();
    expect(readPnl(100, null, 100).reading).toBeNull();
    // 全口径亏损时,分项没覆盖也照样是亏损
    expect(readPnl(null, null, -1).reading).toBe("losing");
  });
});

describe("composeWalletPnl", () => {
  const mk = (ts: number, economic: number | null, trade: number | null) =>
    ({
      ...parseUserPnl({ data: { points: [LIVE_F031_NOW] } })!.points[0],
      ts,
      economicPnl: economic,
      tradePnl: trade,
    }) satisfies PnlPoint;

  it("最新点给拆解;手续费净支出取正;曲线保留到美分;高点与离高点多远", () => {
    const pts = parseUserPnl({
      data: { points: [LIVE_F031_OCT04, LIVE_F031_NOW] },
    })!.points;
    const view = composeWalletPnl(
      WALLET,
      pts,
      parseProfileStats(LIVE_F031_STATS),
      NOW,
    );
    expect(view).toMatchObject({
      wallet: WALLET,
      firstTs: 1791158400,
      asOf: 1793685358,
      stale: false,
      pointCount: 2,
      skipped: 0,
      reading: "trading_led",
      drawdown: null,
      peak: { ts: 1793685358, value: 11494946.247271, below: 0 },
      profile: { joinDate: 1769123843, views: 173481 },
    });
    expect(view.latest).toMatchObject({
      positionPnl: 10985468.753471,
      walletIncome: 509477.4938,
      economicPnl: 11494946.247271,
      tradePnl: 11142789.191471,
      feesNet: 157320.438,
      feesRefunded: 0,
      deposits: null,
    });
    expect(view.series).toEqual({
      t: [1791158400, 1793685358],
      economic: [5114428.34, 11494946.25],
      trade: [4808619.56, 11142789.19],
    });
  });

  it("回撤和高点按全口径算;null 留空;最新点太旧标旧;没有点时全空", () => {
    const day = 86_400;
    const pts = [
      mk(NOW - 10 * day, 100, 90),
      mk(NOW - 9 * day, 300, 280),
      mk(NOW - 8 * day, null, 150),
      mk(NOW - 7 * day, 120, 130),
      mk(NOW - 3 * day, 200, 210),
    ];
    const view = composeWalletPnl(WALLET, pts, null, NOW, 2);
    expect(view.drawdown).toMatchObject({
      amount: 180,
      peakValue: 300,
      troughValue: 120,
      recoveredTs: null,
    });
    expect(view.peak).toEqual({ ts: NOW - 9 * day, value: 300, below: 100 });
    expect(view.series.economic).toEqual([100, 300, null, 120, 200]);
    expect(view.stale).toBe(true);
    expect(view.skipped).toBe(2);
    expect(view.profile).toBeNull();

    const empty = composeWalletPnl(WALLET, [], null, NOW);
    expect(empty).toMatchObject({
      firstTs: null,
      asOf: null,
      stale: false,
      pointCount: 0,
      latest: null,
      drawdown: null,
      peak: null,
      reading: null,
    });
  });
});

describe("fetchers", () => {
  const ok = (body: unknown) =>
    new Response(JSON.stringify(body), {
      status: 200,
      headers: { "content-type": "application/json" },
    });

  it("盈亏曲线:interval=all、fidelity=1d、带 _cb;非 2xx 抛错", async () => {
    const fetchMock = vi.fn(async () =>
      ok({ data: { points: [LIVE_F031_NOW] } }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const got = await fetchPnlHistory(WALLET);
    expect(got.points).toHaveLength(1);
    const url = new URL(String((fetchMock.mock.calls[0] as unknown[])[0]));
    expect(url.pathname).toBe("/v2/user-pnl");
    expect(url.searchParams.get("user")).toBe(WALLET);
    expect(url.searchParams.get("interval")).toBe("all");
    expect(url.searchParams.get("fidelity")).toBe("1d");
    expect(url.searchParams.get("_cb")).toBeTruthy();

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("gone", { status: 410 })),
    );
    await expect(fetchPnlHistory(WALLET)).rejects.toThrow("walletPnl 410");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ok({ data: null })),
    );
    await expect(fetchPnlHistory(WALLET)).rejects.toThrow("no points array");
  });

  it("钱包概况:只带 user(这个路由拒收不认识的参数);data:null → null;非 2xx 抛错", async () => {
    const fetchMock = vi.fn(async () => ok(LIVE_F031_STATS));
    vi.stubGlobal("fetch", fetchMock);
    expect(await fetchProfileStats(WALLET)).toMatchObject({ views: 173481 });
    const url = new URL(String((fetchMock.mock.calls[0] as unknown[])[0]));
    expect(url.pathname).toBe("/v2/user-stats");
    expect([...url.searchParams.keys()]).toEqual(["user"]);

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ok({ data: null })),
    );
    expect(await fetchProfileStats(WALLET)).toBeNull();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("no", { status: 400 })),
    );
    await expect(fetchProfileStats(WALLET)).rejects.toThrow(
      "walletProfile 400",
    );
  });
});
