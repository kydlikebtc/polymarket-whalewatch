import { describe, expect, it } from "vitest";
import { FLOW_FLOOR_USD, FLOW_SETTLE_SEC } from "../../lib/flowBuckets";
import { HOLDERS_PER_SIDE } from "../../lib/marketHolders";
import { SWEEP_STEP_SEC } from "../../lib/marketSnapshot";
import { HOURLY_OI_PER_PASS, HOURLY_OI_TOP } from "../../lib/seriesOi";
import type { SeriesStatus, SweepWindow } from "../../lib/seriesStatus";
import {
  WIPEOUT_BACKFILL_SEC,
  WIPEOUT_MIN_VOLUME_USD,
  WIPEOUT_STEP_SEC,
} from "../../lib/settleWipeout";
import {
  agoText,
  boardsLine,
  clarifyLine,
  durationText,
  flowLine,
  gateView,
  kalshiLine,
  oiLine,
  ratioText,
  rewardsBooksLine,
  rewardsLine,
  sweepLine,
  upstreamLine,
  usdCompact,
  utcStamp,
  windowLine,
  windowName,
  wipeoutLine,
  yieldLine,
} from "./seriesView";

const win = (over: Partial<SweepWindow>): SweepWindow => ({
  hours: 24,
  expected: 288,
  complete: 288,
  partial: 0,
  missed: 0,
  ratio: 1,
  avgMs: 4000,
  maxMs: 9000,
  ...over,
});

describe("usdCompact", () => {
  it("按量级缩写;没有读数是「—」,不是 $0", () => {
    expect(usdCompact(323_549_729)).toBe("$323.5M");
    expect(usdCompact(512_000_000)).toBe("$512M");
    expect(usdCompact(1_234_000_000)).toBe("$1.23B");
    expect(usdCompact(2_000_000_000)).toBe("$2B");
    expect(usdCompact(84_400)).toBe("$84K");
    expect(usdCompact(512.4)).toBe("$512");
    expect(usdCompact(0)).toBe("$0");
    expect(usdCompact(null)).toBe("—");
    expect(usdCompact(undefined)).toBe("—");
  });
});

describe("ratioText", () => {
  it("99% 以上留两位,以下留一位,一律往下取", () => {
    expect(ratioText(1)).toBe("100%");
    expect(ratioText(856 / 864)).toBe("99.07%");
    expect(ratioText(0.99)).toBe("99.00%");
    // 855 / 864 = 98.958…%:不能写成 99.0%。
    expect(ratioText(855 / 864)).toBe("98.9%");
    expect(ratioText(10 / 12)).toBe("83.3%");
    expect(ratioText(0)).toBe("0.0%");
    expect(ratioText(null)).toBe("—");
  });
});

describe("时间和耗时", () => {
  it("utcStamp 是 UTC 的月-日 时:分", () => {
    expect(utcStamp(Date.UTC(2026, 10, 10, 3, 5, 59) / 1000)).toBe(
      "11-10 03:05",
    );
    expect(utcStamp(Date.UTC(2027, 0, 2, 23, 0) / 1000)).toBe("01-02 23:00");
  });

  it("durationText / agoText", () => {
    expect(durationText(850)).toBe("850 毫秒");
    expect(durationText(4321)).toBe("4.3 秒");
    expect(durationText(4000)).toBe("4 秒");
    expect(durationText(null)).toBe("—");
    expect(agoText(40)).toBe("刚刚");
    expect(agoText(7 * 60)).toBe("7 分钟前");
    expect(agoText(3.5 * 3600)).toBe("3.5 小时前");
    expect(agoText(3 * 86_400)).toBe("3 天前");
  });
});

describe("轮次", () => {
  it("sweepLine", () => {
    expect(
      sweepLine({
        ts: 0,
        startedAt: 20,
        ms: 4321,
        pages: 10,
        listed: 1000,
        stored: 982,
        complete: true,
        error: null,
      }),
    ).toBe("1,000 个市场 · 10 页 · 4.3 秒");
  });

  it("windowLine:完整的写在前面,没读完的和没跑的跟在括号里", () => {
    expect(windowLine(win({}))).toBe("288 / 288 轮完整");
    expect(windowLine(win({ complete: 285, partial: 1, missed: 2 }))).toBe(
      "285 / 288 轮完整（1 轮没读完，2 轮没跑）",
    );
    expect(windowLine(win({ complete: 280, missed: 8 }))).toBe(
      "280 / 288 轮完整（8 轮没跑）",
    );
    expect(windowLine(win({ expected: 0, complete: 0, ratio: null }))).toBe(
      "还没有过完的一轮",
    );
  });

  it("windowName", () => {
    expect(windowName(24)).toBe("近 24 小时");
    expect(windowName(72)).toBe("近 3 天");
  });
});

describe("gateView", () => {
  it("四种结论各有一句话", () => {
    expect(gateView({ days: 0, ratio: null, verdict: "none" }, 3)).toEqual({
      tone: "idle",
      label: "还没开始",
      text: "还没有过完的一轮。",
    });
    expect(
      gateView({ days: 3.04, ratio: 856 / 864, verdict: "ok" }, 3),
    ).toEqual({
      tone: "ok",
      label: "已达标",
      text: "已连续记录 3 天，近 3 天完整率 99.07%。",
    });
    expect(gateView({ days: 1.24, ratio: 1, verdict: "short" }, 3)).toEqual({
      tone: "wait",
      label: "还在攒",
      text: "已记录 1.2 天，完整率 100%，还差 1.8 天。",
    });
    expect(
      gateView({ days: 2.5, ratio: 0.972, verdict: "incomplete" }, 3),
    ).toEqual({
      tone: "warn",
      label: "完整率不够",
      text: "已记录 2.5 天，完整率 97.2%，低于 99%。看一下不完整的轮次报的是什么错。",
    });
  });
});

describe("upstreamLine", () => {
  it("两个标签合计,限流和出错单独数", () => {
    expect(
      upstreamLine([
        { label: "globalOi", calls: 144, rateLimited: 0, errors: 1 },
        { label: "marketSnapshot", calls: 2880, rateLimited: 2, errors: 0 },
      ]),
    ).toBe(
      "近 24 小时问了上游 3,024 次（globalOi 144 次，marketSnapshot 2,880 次），被限流 2 次，出错 1 次。",
    );
    expect(upstreamLine([])).toBe("近 24 小时还没有这条循环的上游调用记录。");
  });
});

describe("oiLine", () => {
  const NOW = 1_800_000_000;
  const oi = (over: Partial<SeriesStatus["oi"]>): SeriesStatus["oi"] => ({
    top: 480,
    readThisHour: 120,
    readLastHour: 478,
    lastReadAt: NOW - 200,
    ...over,
  });
  const HOW =
    "读的是成交前 500 名里存历史的市场，每 5 分钟一批 60 个，从排名靠前的读起。";

  it("这一小时读了多少、上一小时读了多少、最近一次在多久以前", () => {
    expect(oiLine(oi({}), NOW)).toBe(
      `逐小时未平仓量：这一小时已读 120 / 480 个市场，上一小时读到 478 个。最近一次读数：3 分钟前。${HOW}`,
    );
  });

  it("上一小时没有读数、一次都还没读到,照实写", () => {
    expect(
      oiLine(oi({ readThisHour: 0, readLastHour: 0, lastReadAt: null }), NOW),
    ).toBe(
      `逐小时未平仓量：这一小时已读 0 / 480 个市场，上一小时没有读数。还没有读到过。${HOW}`,
    );
  });

  it("总表里没有该读的市场", () => {
    expect(oiLine(oi({ top: 0, readThisHour: 0 }), NOW)).toBe(
      `逐小时未平仓量：总表里现在没有该读的市场。${HOW}`,
    );
  });

  it("文案里的 500、5 分钟、60 和代码里的常量是同一个数", () => {
    expect(HOURLY_OI_TOP).toBe(500);
    expect(SWEEP_STEP_SEC).toBe(5 * 60);
    expect(HOURLY_OI_PER_PASS).toBe(60);
  });
});

describe("flowLine", () => {
  const H = Date.UTC(2026, 10, 10, 2, 0, 0) / 1000;
  const flow = (over: Partial<SeriesStatus["flow"]>): SeriesStatus["flow"] => ({
    firstHour: H - 30 * 3600,
    lastRunAt: H + 4_500,
    lastSettled: { ts: H, fills: 1284, usd: 18_400_000 },
    expected: 24,
    settled: 24,
    ...over,
  });
  const HEAD = "大单资金流（单笔 $2,000 以上的成交按小时汇总）：";

  it("最近定稿的小时和近 24 个小时读全了几个", () => {
    expect(flowLine(flow({}))).toBe(
      `${HEAD}最近定稿的是 11-10 02:00 UTC 开始的那一小时，1,284 笔、$18.4M。近 24 个小时里读全了 24 个。`,
    );
  });

  it("有没读全的小时就说几个、为什么", () => {
    expect(flowLine(flow({ settled: 21 }))).toBe(
      `${HEAD}最近定稿的是 11-10 02:00 UTC 开始的那一小时，1,284 笔、$18.4M。近 24 个小时里读全了 21 个，3 个没读全（成交太密、窗口盖不住，或者引擎那会儿停着）。`,
    );
  });

  it("还没有定稿的小时", () => {
    expect(
      flowLine(
        flow({ firstHour: H, lastSettled: null, expected: 0, settled: 0 }),
      ),
    ).toBe(`${HEAD}还没有定稿的小时（一小时过完再等 10 分钟才定稿）。`);
  });

  it("还没有记录", () => {
    expect(
      flowLine(
        flow({
          firstHour: null,
          lastRunAt: null,
          lastSettled: null,
          expected: 0,
          settled: 0,
        }),
      ),
    ).toBe(
      `${HEAD}还没有记录。引擎启动后的第一轮共识检测之后开始，之后每 5 分钟重算一次。`,
    );
  });

  it("文案里的 $2,000、10 分钟和代码里的常量是同一个数", () => {
    expect(FLOW_FLOOR_USD).toBe(2_000);
    expect(FLOW_SETTLE_SEC).toBe(10 * 60);
  });
});

describe("wipeoutLine", () => {
  const NOW = Date.UTC(2026, 10, 10, 6, 0, 0) / 1000;
  const wipeout = (
    over: Partial<SeriesStatus["wipeout"]>,
  ): SeriesStatus["wipeout"] => ({
    lastRunAt: NOW - 90,
    since: NOW - 24 * 3600,
    gaps: 0,
    lastGap: null,
    markets24h: 212,
    unreadable24h: 0,
    cost24h: 18_400_000,
    withHolders24h: 205,
    lastClosedAt: NOW - 7 * 60,
    ...over,
  });
  const HEAD =
    "结算清零记录（累计成交 $100,000 以上的市场结算后，输的一侧按份额排的前 100 名持有人）：";
  const TAIL = "每 10 分钟查一次新结算的市场。";

  it("近 24 小时记了几个、清零了多少成本,最近一个是多久以前结算的,记录从哪里记起", () => {
    expect(wipeoutLine(wipeout({}), NOW)).toBe(
      `${HEAD}近 24 小时结算的市场记了 212 个，名单里清零的建仓成本合计 $18.4M。` +
        `最近记到的一个：7 分钟前结算。记录从 11-09 06:00 UTC 之后结算的市场记起。${TAIL}`,
    );
  });

  it("有没读到名单的市场就说几个", () => {
    expect(wipeoutLine(wipeout({ unreadable24h: 2 }), NOW)).toContain(
      "名单里清零的建仓成本合计 $18.4M，其中 2 个没读到名单。",
    );
  });

  it("中间有没列到的一段就说有几段、最近是哪一段", () => {
    expect(
      wipeoutLine(
        wipeout({
          since: NOW - 30 * 86_400,
          gaps: 2,
          lastGap: { from: NOW - 5 * 86_400, to: NOW - 86_400 - 1800 },
        }),
        NOW,
      ),
    ).toContain(
      "记录从 10-11 06:00 UTC 之后结算的市场记起，中间有 2 段没列到（最近一段是 11-05 06:00 到 11-09 05:30 UTC 之间结算的：引擎停得太久，结算列表翻不到那么早）。",
    );
  });

  it("近 24 小时没有记到的;表里一行都还没有", () => {
    expect(
      wipeoutLine(wipeout({ markets24h: 0, cost24h: 0 }), NOW + 3 * 86_400),
    ).toBe(
      `${HEAD}近 24 小时结算的市场里还没有记到的。最近记到的一个：3 天前结算。` +
        `记录从 11-09 06:00 UTC 之后结算的市场记起。${TAIL}`,
    );
    expect(
      wipeoutLine(
        wipeout({ markets24h: 0, cost24h: 0, lastClosedAt: null }),
        NOW,
      ),
    ).toBe(
      `${HEAD}近 24 小时结算的市场里还没有记到的。` +
        `记录从 11-09 06:00 UTC 之后结算的市场记起。${TAIL}`,
    );
  });

  it("还没跑过", () => {
    expect(
      wipeoutLine(
        wipeout({
          lastRunAt: null,
          since: null,
          markets24h: 0,
          cost24h: 0,
          lastClosedAt: null,
        }),
        NOW,
      ),
    ).toBe(
      `${HEAD}还没跑过。引擎启动后十来分钟内跑第一轮，往回补 24 小时，之后每 10 分钟查一次新结算的市场。`,
    );
  });

  it("文案里的 $100,000、前 100 名、10 分钟、24 小时和代码里的常量是同一个数", () => {
    expect(WIPEOUT_MIN_VOLUME_USD).toBe(100_000);
    expect(HOLDERS_PER_SIDE).toBe(100);
    expect(WIPEOUT_STEP_SEC).toBe(10 * 60);
    expect(WIPEOUT_BACKFILL_SEC).toBe(24 * 3600);
  });
});

describe("yieldLine", () => {
  const NOW = Date.UTC(2026, 10, 11, 9, 10, 0) / 1000;
  type Run = NonNullable<SeriesStatus["yieldRun"]>;
  const run = (over: Partial<Run> = {}): Run => ({
    startedAt: NOW - 240,
    ms: 48_300,
    events: 150,
    eventsRead: 150,
    groups: 163,
    sumFailed: 0,
    candidates: 300,
    books: 297,
    emptyBooks: 2,
    bookFailed: 3,
    noToken: 0,
    ladderEvents: 0,
    ladderRead: 0,
    ladderShared: 0,
    ladders: 0,
    ladderInversions: 0,
    ladderFailed: 0,
    timedOut: false,
    error: null,
    lastOkAt: NOW - 240,
    ...over,
  });
  const HEAD = "尾盘年化、加总偏离和阶梯盘（/yield，每 10 分钟一轮）：";

  it("最近一轮:什么时候、花了多久、读了几个事件和盘口", () => {
    expect(yieldLine(run(), NOW)).toBe(
      `${HEAD}最近一轮 11-11 09:06 UTC（4 分钟前），花了 48.3 秒；` +
        "负风险事件读到 150 / 150 个，记下 163 组加总；" +
        "尾盘市场的卖一盘口读到 297 / 300 个（2 个没人挂卖单），3 个没读到；" +
        "阶梯盘没有要读的事件。",
    );
    expect(
      yieldLine(
        run({
          ladderEvents: 60,
          ladderRead: 50,
          ladderShared: 150,
          ladders: 41,
          ladderInversions: 3,
          ladderFailed: 1,
        }),
        NOW,
      ),
    ).toContain(
      "阶梯盘 41 条（另外问的事件读到 50 / 60 个，借用加总那一步的 150 个），盘口倒挂 3 对，1 批没读到。",
    );
  });

  it("没读到的批、超时、这一轮一样都没读到,都说出来", () => {
    expect(
      yieldLine(
        run({
          eventsRead: 0,
          groups: 0,
          sumFailed: 15,
          books: 0,
          emptyBooks: 0,
          bookFailed: 300,
          timedOut: true,
          lastOkAt: NOW - 3600,
        }),
        NOW,
      ),
    ).toBe(
      `${HEAD}最近一轮 11-11 09:06 UTC（4 分钟前），花了 48.3 秒；` +
        "负风险事件读到 0 / 150 个，记下 0 组加总，15 批没读到；" +
        "尾盘市场的卖一盘口读到 0 / 300 个，300 个没读到；阶梯盘没有要读的事件；超过 4 分半没读完，后面的这一轮没读。" +
        "这一轮一样都没读到，上一次跑成是 11-11 08:10 UTC。",
    );
  });

  it("还没跑过;快照停了没有要读的", () => {
    expect(yieldLine(null, NOW)).toBe(
      `${HEAD}还没跑过。引擎启动后十来分钟内跑第一轮。`,
    );
    expect(
      yieldLine(
        run({
          events: 0,
          eventsRead: 0,
          groups: 0,
          candidates: 0,
          books: 0,
          emptyBooks: 0,
          bookFailed: 0,
          lastOkAt: null,
        }),
        NOW,
      ),
    ).toBe(
      `${HEAD}最近一轮 11-11 09:06 UTC（4 分钟前），花了 48.3 秒；` +
        "没有要读的负风险事件（行情快照最近两轮一行都没有）；没有要读盘口的尾盘市场；阶梯盘没有要读的事件。还没跑成过一轮。",
    );
  });
});

describe("boardsLine", () => {
  const NOW = Date.UTC(2026, 10, 11, 9, 10, 0) / 1000;
  type Run = NonNullable<SeriesStatus["boardsRun"]>;
  const run = (over: Partial<Run> = {}): Run => ({
    startedAt: NOW - 240,
    ms: 1_840,
    ok: ["day", "week", "month", "all"],
    failed: [],
    rows: 400,
    error: null,
    lastOkAt: NOW - 240,
    ...over,
  });
  const HEAD = "官方盈利榜（/whales 的四张官方榜，每 10 分钟一轮）：";

  it("最近一轮:读到了哪几张、共几行", () => {
    expect(boardsLine(run(), NOW)).toBe(
      `${HEAD}最近一轮 11-11 09:06 UTC（4 分钟前），花了 1.8 秒；` +
        "读到日榜、周榜、月榜、总榜，共 400 行。",
    );
  });

  it("有几张没读到:说这一轮没读到哪几张", () => {
    expect(
      boardsLine(
        run({ ok: ["day", "all"], failed: ["week", "month"], rows: 200 }),
        NOW,
      ),
    ).toBe(
      `${HEAD}最近一轮 11-11 09:06 UTC（4 分钟前），花了 1.8 秒；` +
        "读到日榜、总榜，共 200 行；周榜、月榜这一轮没读到。",
    );
  });

  it("一张都没读到:说上一次读到是什么时候,或者还没读到过", () => {
    const none = {
      ok: [],
      failed: ["day", "week", "month", "all"],
      rows: 0,
    } as const;
    expect(
      boardsLine(
        run({
          ...none,
          failed: [...none.failed],
          ok: [],
          lastOkAt: NOW - 3600,
        }),
        NOW,
      ),
    ).toBe(
      `${HEAD}最近一轮 11-11 09:06 UTC（4 分钟前），花了 1.8 秒；` +
        "一张都没读到。上一次读到是 11-11 08:10 UTC。",
    );
    expect(
      boardsLine(
        run({ ...none, failed: [...none.failed], ok: [], lastOkAt: null }),
        NOW,
      ),
    ).toBe(
      `${HEAD}最近一轮 11-11 09:06 UTC（4 分钟前），花了 1.8 秒；` +
        "一张都没读到。还没读到过。",
    );
  });

  it("还没跑过", () => {
    expect(boardsLine(null, NOW)).toBe(
      `${HEAD}还没跑过。引擎启动后十来分钟内跑第一轮。`,
    );
  });
});

describe("clarifyLine", () => {
  const NOW = Date.UTC(2026, 11, 11, 9, 10, 0) / 1000;
  type Run = NonNullable<SeriesStatus["clarifyRun"]>;
  const run = (over: Partial<Run> = {}): Run => ({
    startedAt: NOW - 240,
    ms: 640,
    pages: 1,
    read: 100,
    added: 2,
    fresh: 2,
    updated: 0,
    mapped: 2,
    lookedUp: 0,
    pruned: 0,
    primed: false,
    error: null,
    lastOkAt: NOW - 240,
    ...over,
  });
  const HEAD = "结算说明（gamma 上市场贴的说明，每 10 分钟一轮）：";
  const WHEN = "最近一轮 12-11 09:06 UTC（4 分钟前），花了 640 毫秒；";

  it("平常一轮:读了几条、新存几条、对上几条", () => {
    expect(clarifyLine(run(), NOW)).toBe(
      `${HEAD}${WHEN}读了 1 页 100 条，新存 2 条（其中刚贴的 2 条）；新对上市场 2 条。`,
    );
  });

  it("铺底那一轮、按 id 问了 gamma、状态变了的", () => {
    expect(
      clarifyLine(
        run({
          pages: 5,
          read: 500,
          added: 500,
          fresh: 0,
          primed: true,
          updated: 0,
          mapped: 380,
          lookedUp: 20,
        }),
        NOW,
      ),
    ).toBe(
      `${HEAD}${WHEN}读了 5 页 500 条，新存 500 条（第一轮铺底，都不推）；新对上市场 380 条（按 id 问了 gamma 20 个市场）。`,
    );
    expect(
      clarifyLine(run({ added: 0, fresh: 0, updated: 3, mapped: 0 }), NOW),
    ).toBe(`${HEAD}${WHEN}读了 1 页 100 条，新存 0 条，状态或正文变了 3 条。`);
  });

  it("没读到:报错和上一次读到的时刻", () => {
    expect(
      clarifyLine(
        run({
          pages: 0,
          read: 0,
          added: 0,
          fresh: 0,
          mapped: 0,
          error: "page 1: HTTP 503",
          lastOkAt: NOW - 3600,
        }),
        NOW,
      ),
    ).toBe(
      `${HEAD}${WHEN}一页都没读到；出错：page 1: HTTP 503。上一次读到是 12-11 08:10 UTC。`,
    );
    expect(clarifyLine(null, NOW)).toBe(
      `${HEAD}还没跑过。引擎启动后十来分钟内跑第一轮。`,
    );
  });
});

describe("kalshiLine", () => {
  const NOW = Date.UTC(2026, 10, 12, 9, 10, 0) / 1000;
  type Run = NonNullable<SeriesStatus["kalshiRun"]>;
  const run = (over: Partial<Run> = {}): Run => ({
    startedAt: NOW - 240,
    ms: 61_200,
    catalogEvents: 23_456,
    catalogPages: 0,
    catalogListing: false,
    catalogAt: NOW - 3 * 3600,
    pmEvents: 500,
    eventPairs: 131,
    quotedEvents: 131,
    quoteFailed: 0,
    legPairs: 402,
    requests: 9,
    bytes: 1_840_000,
    timedOut: false,
    error: null,
    lastOkAt: NOW - 240,
    ...over,
  });
  const HEAD = "跨平台价差（/compare 的 Kalshi 报价，每 10 分钟一轮）：";

  it("最近一轮:目录、配上几个、读了几个、问了几次", () => {
    expect(kalshiLine(run(), NOW)).toBe(
      `${HEAD}最近一轮 11-12 09:06 UTC（4 分钟前），花了 61.2 秒；` +
        "Kalshi 的目录 23,456 个事件，上一次翻完一遍是 11-12 06:10 UTC；" +
        "Polymarket 的 500 个事件配上 131 个，读了 131 个事件的报价，存下 402 对结果；" +
        "问了 Kalshi 9 次（1.8 MB）。",
    );
  });

  it("目录还在翻:不配对,那句提示不当报错重复说", () => {
    expect(
      kalshiLine(
        run({
          catalogEvents: 9_800,
          catalogPages: 49,
          catalogListing: true,
          catalogAt: null,
          eventPairs: 0,
          quotedEvents: 0,
          legPairs: 0,
          requests: 49,
          error: "目录还没翻完一遍,这一轮不配对",
          lastOkAt: null,
        }),
        NOW,
      ),
    ).toBe(
      `${HEAD}最近一轮 11-12 09:06 UTC（4 分钟前），花了 61.2 秒；` +
        "Kalshi 的目录 9,800 个事件（这一轮翻了 49 页），还没翻完过一遍；翻完一遍才开始配对；" +
        "问了 Kalshi 49 次（1.8 MB）。还没读到过报价。",
    );
  });

  it("没读到的批、超时、报错、这一轮没存下,都说出来;还没跑过", () => {
    expect(
      kalshiLine(
        run({
          catalogPages: 3,
          catalogListing: true,
          quotedEvents: 0,
          legPairs: 0,
          quoteFailed: 7,
          timedOut: true,
          error: "quotes: kalshi /events 429",
          lastOkAt: NOW - 3600,
        }),
        NOW,
      ),
    ).toBe(
      `${HEAD}最近一轮 11-12 09:06 UTC（4 分钟前），花了 61.2 秒；` +
        "Kalshi 的目录 23,456 个事件（这一轮翻了 3 页），上一次翻完一遍是 11-12 06:10 UTC，正在重翻；" +
        "Polymarket 的 500 个事件配上 131 个，读了 0 个事件的报价，存下 0 对结果，7 批没读到；" +
        "问了 Kalshi 9 次（1.8 MB）；超过 4 分半没做完，后面的这一轮没做；第一个报错：quotes: kalshi /events 429。" +
        "这一轮没有存下报价，上一次存下是 11-12 08:10 UTC。",
    );
    expect(kalshiLine(null, NOW)).toBe(
      `${HEAD}还没跑过。引擎启动后十来分钟内跑第一轮。`,
    );
  });
});

describe("rewardsLine", () => {
  const NOW = Date.UTC(2026, 11, 18, 17, 30, 0) / 1000;
  type Run = NonNullable<SeriesStatus["rewardsRun"]>;
  const run = (over: Partial<Run> = {}): Run => ({
    startedAt: NOW - 600,
    ms: 15_900,
    pages: 15,
    raw: 7_500,
    kept: 7_258,
    added: 41,
    dropped: 12,
    missing: 0,
    duplicates: 9,
    unreadable: 0,
    complete: true,
    capped: false,
    totalRate: 93_956,
    pruned: 0,
    error: null,
    lastOkAt: NOW - 600,
    lastCompleteAt: NOW - 600,
    ...over,
  });
  const HEAD = "流动性奖励（CLOB 的奖励列表，每 30 分钟一轮）：";

  it("最近一轮:翻了几页、存下多少、合计多少、来去几个", () => {
    expect(rewardsLine(run(), NOW)).toBe(
      `${HEAD}最近一轮 12-18 17:20 UTC（10 分钟前），花了 15.9 秒；` +
        "翻了 15 页，每天 ≥ $1 的市场 7,258 个，合计每天 $94K；新出现 41 个，结束 12 个（跨页重复 9 行）。",
    );
  });

  it("没出现先留着的、读满上限、没读完、报错、一页都没读到、还没跑过", () => {
    expect(rewardsLine(run({ missing: 3, duplicates: 0 }), NOW)).toContain(
      "结束 12 个，这一轮没出现、先留着的 3 个。",
    );
    expect(rewardsLine(run({ capped: true, complete: false }), NOW)).toContain(
      "；读满页数上限还没到 $1/天，后面的没读，这一轮不数没出现的",
    );
    expect(
      rewardsLine(
        run({
          pages: 0,
          kept: 0,
          complete: false,
          error: "rewards page 503",
          lastOkAt: NOW - 7200,
        }),
        NOW,
      ),
    ).toBe(
      `${HEAD}最近一轮 12-18 17:20 UTC（10 分钟前），花了 15.9 秒；一页都没读到；出错：rewards page 503。` +
        "上一次读到是 12-18 15:30 UTC。",
    );
    expect(
      rewardsLine(
        run({ pages: 4, complete: false, error: "rewards page 500" }),
        NOW,
      ),
    ).toContain("；这一轮没读完，不数没出现的；出错：rewards page 500。");
    expect(rewardsLine(null, NOW)).toBe(
      `${HEAD}还没跑过。引擎启动后半小时内跑第一轮。`,
    );
  });
});

describe("rewardsBooksLine", () => {
  const NOW = Date.UTC(2026, 11, 18, 17, 30, 0) / 1000;
  type Run = NonNullable<SeriesStatus["rewardsBooks"]>;
  const run = (over: Partial<Run> = {}): Run => ({
    at: NOW - 540,
    ms: 1_240,
    asked: 200,
    read: 199,
    scored: 196,
    noMid: 3,
    failed: 1,
    error: null,
    top: 100,
    n: 98,
    rho: 0.946,
    passed: true,
    catAsked: 100,
    catLearned: 87,
    ...over,
  });
  const HEAD =
    "奖励估算（每日奖励前 200 的市场的盘口，跟着奖励列表每 30 分钟读一次）：";

  it("读了几本盘口、排名相关多少、显不显示估算、补了几个品类", () => {
    expect(rewardsBooksLine(run(), NOW)).toBe(
      `${HEAD}最近一次 12-18 17:21 UTC（9 分钟前），花了 1.2 秒；` +
        "读到 199/200 本盘口（3 本有一边没人挂单），1 本没读到；" +
        "前 100 个市场上和官方竞争度的排名相关 0.95（98 个），过了门槛，页面显示估算；" +
        "补查 100 个事件的品类，查到 87 个。",
    );
  });

  it("没过门槛、算不出、出错、还没读过", () => {
    expect(
      rewardsBooksLine(
        run({ rho: 0.41, passed: false, catAsked: 0, noMid: 0, failed: 0 }),
        NOW,
      ),
    ).toContain(
      "读到 199/200 本盘口；前 100 个市场上和官方竞争度的排名相关 0.41（98 个），没过门槛（要至少 30 个、相关 ≥ 0.6），页面不显示估算。",
    );
    expect(
      rewardsBooksLine(
        run({
          read: 0,
          scored: 0,
          noMid: 0,
          failed: 200,
          n: 0,
          rho: null,
          passed: false,
          catAsked: 0,
          error: "books HTTP 502",
        }),
        NOW,
      ),
    ).toContain(
      "读到 0/200 本盘口，200 本没读到；排名相关算不出（前 100 个里能比的 0 个），没过门槛（要至少 30 个、相关 ≥ 0.6），页面不显示估算；出错：books HTTP 502。",
    );
    expect(rewardsBooksLine(null, NOW)).toBe(`${HEAD}还没读过。`);
  });
});
