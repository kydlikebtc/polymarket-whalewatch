import { describe, expect, it } from "vitest";
import {
  buyReturn,
  formatLargeTradeAlert,
  type SmartTagLabel,
  type WalletRecordLabel,
} from "../alert";
import type { TradeMarketContext } from "../gamma";
import { fakeTxHash, fakeWallet } from "./fixtures/dec03";
import {
  exitHeadText,
  firstFillTrade,
  flipPrevLine,
  formatOrderAdd,
  formatOrderExit,
  formatOrderFold,
  formatOrderRoot,
  isSingleFill,
  isStaticRoot,
  makerFillsText,
  ORDER_TITLE_MAX,
  orderDurText,
  orderStateLine,
  sinceFirstText,
  soldShareText,
  type OrderChainView,
  type OrderMessageExtras,
} from "./format";
import { quoteFigures, type BookReading } from "./quotes";

// 合单消息的文案（拆单聚合 S11，「文案规格」）。案例 A 的数字取自夹具：同一秒的两笔
// 18,090.09 + 241,441.19 份（$147,933），之后 22,900.21 和 172,492.67 份，四笔都是 57¢，
// 首笔到末笔 42 秒，合计 $259,307。

const WALLET = fakeWallet(5);
const T0 = 1_796_264_212;

const fill = (size: number, price = 0.57) => ({ size, price });
const OPEN_FILLS = [fill(18_090.09), fill(241_441.19)];
const FINAL_FILLS = [...OPEN_FILLS, fill(22_900.21), fill(172_492.67)];
const sum = (fs: readonly { size: number; price: number }[]) => ({
  usd: fs.reduce((a, f) => a + f.size * f.price, 0),
  shares: fs.reduce((a, f) => a + f.size, 0),
});

function view(over: Partial<OrderChainView> = {}): OrderChainView {
  const fills = over.fillList ?? OPEN_FILLS;
  const s = sum(fills);
  return {
    rootId: 7,
    rev: 3,
    wallet: WALLET,
    asset: "61872865",
    side: "BUY",
    conditionId: "0xc0ffee",
    outcome: "Knicks",
    outcomeIndex: 0,
    title: "Knicks vs. Bucks",
    slug: "knicks-bucks",
    eventSlug: "nba-nyk-mil",
    orders: 1,
    fills: fills.length,
    usd: s.usd,
    shares: s.shares,
    firstTs: T0,
    lastTs: T0,
    first: {
      ts: T0,
      size: fills[0].size,
      price: fills[0].price,
      tx: fakeTxHash(31),
    },
    open: true,
    smallOnly: false,
    fillList: fills,
    exitUsd: 0,
    exitShares: 0,
    flip: null,
    ...over,
  };
}

const SMART: SmartTagLabel = { score: 72, winRate: 0.68, netPnl: 1_200_000 };
const RECORD: WalletRecordLabel = {
  winRate: 0.68,
  settledCount: 41,
  truncated: false,
  isMarketMaker: false,
};
const NO_FEES = { feesEnabled: false, feeSchedule: null };
const CTX: TradeMarketContext = {
  impact24h: 0.18,
  liquidityShare: null,
  liquidity: 229_073,
  volume24hr: null,
  hoursToEnd: 5,
  category: "Sports",
};

function extras(
  v: OrderChainView,
  over: Partial<OrderMessageExtras> = {},
): OrderMessageExtras {
  return {
    smart: SMART,
    walletRecord: RECORD,
    ctx: CTX,
    ret: buyReturn(v.fillList, NO_FEES),
    minUsd: 10_000,
    ...over,
  };
}

describe("orderDurText", () => {
  it.each([
    [0, "同一秒"],
    [0.4, "同一秒"],
    [1, "1 秒"],
    [42, "42 秒"],
    [59, "59 秒"],
    [60, "1 分"],
    [180, "3 分"],
    [185, "3 分 5 秒"],
    [3599, "59 分 59 秒"],
    [3600, "1 小时"],
    [5400, "1.5 小时"],
    [-5, "同一秒"],
  ])("%s 秒写成「%s」", (sec, text) => {
    expect(orderDurText(sec)).toBe(text);
  });
});

describe("orderStateLine", () => {
  it("一张合单：笔数 · 时长 · 状态", () => {
    expect(orderStateLine(view(), 10_000)).toBe("2 笔 · 同一秒 · 进行中");
    expect(
      orderStateLine(view({ fills: 4, lastTs: T0 + 42, open: false }), 10_000),
    ).toBe("4 笔 · 42 秒 · 已收单");
  });
  it("链上不止一张时先写出手次数；全小单在末尾写门槛", () => {
    expect(
      orderStateLine(
        view({ orders: 3, fills: 9, lastTs: T0 + 185, open: false }),
        10_000,
      ),
    ).toBe("3 次出手 · 9 笔 · 3 分 5 秒 · 已收单");
    expect(
      orderStateLine(
        view({ fills: 9, lastTs: T0 + 185, smallOnly: true }),
        10_000,
      ),
    ).toBe("9 笔 · 3 分 5 秒 · 进行中 · 每笔都低于 $10,000");
  });
});

describe("formatOrderRoot", () => {
  it("案例 A 首发：两笔同一秒、进行中，回报行按两笔算", () => {
    const v = view();
    const lines = formatOrderRoot(v, extras(v)).split("\n");
    expect(lines.slice(0, 4)).toEqual([
      "🐳 🏆 🟢买入 <b>$147,933</b> · Knicks 均价 57¢",
      "<b>Knicks vs. Bucks</b>",
      "2 笔 · 同一秒 · 进行中",
      "投入 $147,933 → 若中净赚 $111,598（+75%）",
    ]);
    expect(lines[5]).toBe("🏆 聪明钱 72分 · 胜率68%（41 场）· 盈$1.2M");
  });

  it("案例 A 定稿：$259,307、4 笔、42 秒、已收单，分段和规格一致", () => {
    const v = view({
      fillList: FINAL_FILLS,
      lastTs: T0 + 42,
      open: false,
      rev: 9,
    });
    const html = formatOrderRoot(
      v,
      extras(v, {
        recordLine:
          "📐 该钱包 30d 信号:9/12 中 · 市场同价位预期 7.1 中 · 超额 +1.9（仍在运气范围内）",
      }),
    );
    expect(html.split("\n\n")).toEqual([
      [
        "🐳 🏆 🟢买入 <b>$259,307</b> · Knicks 均价 57¢",
        "<b>Knicks vs. Bucks</b>",
        "4 笔 · 42 秒 · 已收单",
        "投入 $259,307 → 若中净赚 $195,617（+75%）",
      ].join("\n"),
      [
        "🏆 聪明钱 72分 · 胜率68%（41 场）· 盈$1.2M",
        "📐 该钱包 30d 信号:9/12 中 · 市场同价位预期 7.1 中 · 超额 +1.9（仍在运气范围内）",
      ].join("\n"),
      "占24h量 18% · 流动性 $229K · 距结算 5h",
      `🔗 <a href="https://polymarket.com/profile/${WALLET}">${WALLET.slice(0, 6)}…${WALLET.slice(-4)}</a> · <a href="https://polymarket.com/event/nba-nyk-mil">市场</a> · <a href="https://polygonscan.com/tx/${fakeTxHash(31)}">tx</a>`,
    ]);
  });

  it("「成交于」只在给了 lagSec 且超过 60 秒时出现，位置在资质段和语境段之间", () => {
    const v = view();
    const withLag = formatOrderRoot(v, extras(v, { lagSec: 185 })).split(
      "\n\n",
    );
    expect(withLag[2]).toBe("成交于 3 分钟前");
    expect(withLag[3]).toBe("占24h量 18% · 流动性 $229K · 距结算 5h");
    expect(formatOrderRoot(v, extras(v, { lagSec: 45 }))).not.toContain(
      "成交于",
    );
    expect(formatOrderRoot(v, extras(v))).not.toContain("成交于");
  });

  it("单笔合单和逐笔路径的大额提醒逐字相同（@ 成交价、没有状态行）", () => {
    const v = view({ fillList: [fill(241_441.19)] });
    expect(isSingleFill(v)).toBe(true);
    const x = extras(v, {
      lagSec: 120,
      walletAgeDays: 3,
      recordLine: "📐 该钱包 30d 信号:1/2 中",
      publicUrl: "https://ww.example",
    });
    const html = formatOrderRoot(v, x);
    expect(html).toBe(
      formatLargeTradeAlert(firstFillTrade(v), x.smart, x.ctx, {
        publicUrl: x.publicUrl,
        recordLine: x.recordLine,
        ret: x.ret,
        lagSec: x.lagSec,
        walletRecord: x.walletRecord,
        walletAgeDays: x.walletAgeDays,
      }),
    );
    expect(html.split("\n")[0]).toBe(
      "🐳 🏆 🟢买入 <b>$137,621</b> · Knicks @ 57¢",
    );
    expect(html).not.toContain("笔 ·");
    expect(html).toContain("🆕 新钱包 · 首笔成交 3 天前");
  });

  it("全小单：🧩 拆单买入、状态行带门槛；进来锚点后换回 💰 / 🐳", () => {
    const small = [
      fill(20_000, 0.446),
      fill(30_000, 0.446),
      fill(36_098.65, 0.446),
    ];
    const v = view({
      fillList: small,
      fills: 9,
      lastTs: T0 + 185,
      smallOnly: true,
    });
    const head = formatOrderRoot(v, extras(v, { smart: null })).split("\n");
    expect(head[0]).toBe("🧩 🟢拆单买入 <b>$38,400</b> · Knicks 均价 44.6¢");
    expect(head[2]).toBe("9 笔 · 3 分 5 秒 · 进行中 · 每笔都低于 $10,000");
    const anchored = formatOrderRoot(
      { ...v, smallOnly: false },
      extras(v, { smart: null }),
    ).split("\n");
    expect(anchored[0]).toBe("💰 🟢买入 <b>$38,400</b> · Knicks 均价 44.6¢");
    expect(anchored[2]).toBe("9 笔 · 3 分 5 秒 · 进行中");
  });

  it("卖出：🔴卖出，没有回报行", () => {
    const v = view({ side: "SELL" });
    const lines = formatOrderRoot(v, extras(v, { smart: null })).split("\n");
    expect(lines[0]).toBe("🐳 🔴卖出 <b>$147,933</b> · Knicks 均价 57¢");
    expect(lines[3]).toBe("");
    expect(formatOrderRoot(v, extras(v))).not.toContain("若中净赚");
  });

  it("标题和结果名转义；标题超过 120 字符截断，tx 指向首笔", () => {
    const long = "A<b>&".repeat(40);
    const v = view({ title: long, outcome: "Yes <x>" });
    const html = formatOrderRoot(v, extras(v, { smart: null }));
    const titleLine = html.split("\n")[1];
    const raw = titleLine
      .replace(/^<b>|<\/b>$/g, "")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&amp;/g, "&");
    expect(Array.from(raw)).toHaveLength(ORDER_TITLE_MAX);
    expect(raw.endsWith("…")).toBe(true);
    expect(html).toContain("· Yes &lt;x&gt; 均价");
    expect(html).toContain(`polygonscan.com/tx/${fakeTxHash(31)}`);
  });

  it("根消息在 1,200 字符以内（长标题、全部资质和语境都在时）", () => {
    const v = view({ title: "长".repeat(400), fillList: FINAL_FILLS });
    const html = formatOrderRoot(
      v,
      extras(v, {
        recordLine:
          "📐 该钱包 30d 信号:9/12 中 · 市场同价位预期 7.1 中 · 超额 +1.9（仍在运气范围内）",
        walletAgeDays: 2,
        lagSec: 400,
        publicUrl: "https://ww.example",
      }),
    );
    expect(html.length).toBeLessThan(1_200);
  });
});

describe("formatOrderFold", () => {
  it("一轮里超出首发预算的合单合成一条", () => {
    expect(
      formatOrderFold(
        [
          { usd: 12_000, title: "B" },
          { usd: 84_000, title: "Lakers <vs> Kings" },
          { usd: 30_000, title: "C" },
        ],
        10_000,
      ),
    ).toBe(
      "📦 本轮另有 3 张合单 ≥$10,000，最大 $84,000（Lakers &lt;vs&gt; Kings），明细已全部入库",
    );
  });
});

// 跟进（S12）的几种文案。案例 C 的链：三次出手合计 $211,140（278,953.4 份，均价 75.7¢），读者此前
// 已知首发的 $58,500。
const C_FILLS = [
  fill(78_000, 0.75),
  fill(12_000, 0.75),
  fill(86_290.57, 0.76),
  fill(102_709.43, 0.76),
];
const NL = "\n";
const BLOCK = "\n\n";

describe("跟进的小工具", () => {
  it("soldShareText：往下取整；超过买入份额写「已全部卖出」；没有卖出是 null", () => {
    expect(soldShareText(57_000, 100_000)).toBe("已卖出 57%");
    expect(soldShareText(89_600, 100_000)).toBe("已卖出 89%");
    expect(soldShareText(120_000, 100_000)).toBe("已全部卖出");
    expect(soldShareText(0, 100_000)).toBeNull();
    expect(soldShareText(10, 0)).toBeNull();
  });
  it("sinceFirstText：不到一分钟写秒，之后同 durText", () => {
    expect(sinceFirstText(44)).toBe("44 秒");
    expect(sinceFirstText(1_552)).toBe("26 分钟");
    expect(sinceFirstText(11_520)).toBe("3.2 小时");
  });
  it("flipPrevLine：旧链的结果、买入累计、卖出比例", () => {
    expect(
      flipPrevLine({
        flipOf: 3,
        outcome: "Suns",
        usd: 211_140,
        shares: 278_953.4,
        exitShares: 159_010,
      }),
    ).toBe("此前买入 Suns $211,140，已卖出 57%");
    expect(
      flipPrevLine({
        flipOf: 3,
        outcome: "<b>",
        usd: 50_000,
        shares: 100_000,
        exitShares: 0,
      }),
    ).toBe("此前买入 &lt;b&gt; $50,000");
  });
  it("exitHeadText：撤退、清仓，超过买入份额时不写比例", () => {
    const e = {
      level: 50,
      exitUsd: 34_200,
      exitShares: 57_000,
      shares: 100_000,
      usd: 50_000,
      sinceFirstSec: 60,
    };
    const money = (n: number) => `$${n}`;
    expect(exitHeadText(e, money)).toEqual({
      label: "撤退",
      amount: "已卖出 $34200",
      share: "约占买入份额的 57%",
    });
    expect(
      exitHeadText({ ...e, level: 90, exitShares: 130_000 }, money),
    ).toEqual({ label: "清仓", amount: "已全部卖出 $34200", share: null });
  });
});

describe("formatOrderAdd", () => {
  it("案例 C：「加码 +$152,640 · 累计 $211,140」，第 3 次出手，回报行按这一刻的累计，链接不带 tx", () => {
    const v = view({
      fillList: C_FILLS,
      orders: 3,
      outcome: "Suns",
      title: "Kings vs. Suns",
    });
    const html = formatOrderAdd(
      v,
      {
        usd: v.usd,
        knownBefore: 58_500,
        shares: v.shares,
        orders: 3,
        fills: 4,
        sinceFirstSec: 1_552,
      },
      extras(v, { publicUrl: "https://ww.example" }),
    );
    const [head, links] = html.split(BLOCK);
    expect(head.split(NL)).toEqual([
      "🐳 🏆 🟢加码 <b>+$152,640</b> · 累计 $211,140",
      "<b>Kings vs. Suns</b> · Suns 均价 75.7¢",
      "第 3 次出手 · 距首次提醒 26 分钟",
      expect.stringMatching(/^投入 \$211,140 → 若中净赚 /),
    ]);
    expect(links).toContain("信号卡");
    expect(links).not.toContain(">tx<");
  });
  it("卖出链写「继续卖出」，没有回报行；只有一张合单时写笔数", () => {
    const v = view({ side: "SELL" });
    const html = formatOrderAdd(
      v,
      {
        usd: 140_000,
        knownBefore: 60_000,
        shares: 250_000,
        orders: 1,
        fills: 5,
        sinceFirstSec: 42,
      },
      extras(v, { ret: null }),
    );
    expect(html.split(NL).slice(0, 3)).toEqual([
      "🐳 🏆 🔴继续卖出 <b>+$80,000</b> · 累计 $140,000",
      "<b>Knicks vs. Bucks</b> · Knicks 均价 56¢",
      "5 笔 · 距首次提醒 42 秒",
    ]);
    expect(html).not.toContain("若中净赚");
  });
});

describe("formatOrderExit", () => {
  it("撤退：卖出金额、占买入份额的比例、两边的均价、距首次提醒", () => {
    const v = view({ outcome: "Suns", title: "Kings vs. Suns" });
    const html = formatOrderExit(
      v,
      {
        level: 50,
        exitUsd: 128_790,
        exitShares: 159_010,
        shares: 278_953.4,
        usd: 211_140,
        sinceFirstSec: 11_520,
      },
      { publicUrl: "https://ww.example" },
    );
    expect(html.split(BLOCK)[0].split(NL)).toEqual([
      "🔴撤退 · 已卖出 <b>$128,790</b>，约占买入份额的 57%",
      "<b>Kings vs. Suns</b> · Suns 卖出均价 81¢，买入均价 75.7¢",
      "距首次提醒 3.2 小时",
    ]);
    expect(html).not.toContain(">tx<");
  });
  it("清仓；卖出份额超过买入份额（链开始前就有持仓）写「已全部卖出」", () => {
    const v = view();
    const html = formatOrderExit(
      v,
      {
        level: 90,
        exitUsd: 90_000,
        exitShares: 300_000,
        shares: 259_531.28,
        usd: 147_932.83,
        sinceFirstSec: 600,
      },
      {},
    );
    expect(html.split(NL)[0]).toBe("🔴清仓 · 已全部卖出 <b>$90,000</b>");
  });
});

describe("formatOrderRoot · 跟进", () => {
  it("买入链上有卖出：语境段多一行「已卖出 N%」", () => {
    const v = view({ exitShares: 129_765.64, exitUsd: 80_000 });
    const html = formatOrderRoot(v, extras(v));
    expect(html).toContain(`${NL}已卖出 50%`);
  });
  it("单笔的买入链卖出以后：仍是大额提醒的样子，语境段末尾多一行「已卖出 57%」，之后照常编辑", () => {
    const single = view({ fillList: [fill(100_000, 0.5)] });
    expect(isStaticRoot(single)).toBe(true);
    const v = { ...single, exitShares: 57_000, exitUsd: 34_200 };
    expect(isSingleFill(v)).toBe(true);
    expect(isStaticRoot(v)).toBe(false);
    const x = extras(v, { publicUrl: "https://ww.example" });
    const html = formatOrderRoot(v, x);
    expect(html).toBe(
      formatLargeTradeAlert(firstFillTrade(v), x.smart, x.ctx, {
        publicUrl: x.publicUrl,
        ret: x.ret,
        walletRecord: x.walletRecord,
        burstNote: "已卖出 57%",
      }),
    );
    // 和多笔的根消息同一个位置：语境段的最后一行，后面是链接段。
    expect(html).toContain(`${NL}已卖出 57%${NL}${NL}🔗`);
    expect(html.replace(`${NL}已卖出 57%`, "")).toBe(
      formatOrderRoot(single, x),
    );
    // 卖出链没有「已卖出」这一行，单笔的照旧定型。
    const sell = { ...v, side: "SELL" as const };
    expect(isStaticRoot(sell)).toBe(true);
  });
  it("反手链：「🟢反手买入」，状态行之后一行旧链的样子；单笔也用这个样子（写成交价）", () => {
    const flip = {
      flipOf: 3,
      outcome: "Suns",
      usd: 211_140,
      shares: 278_953.4,
      exitShares: 159_010,
    };
    const multi = view({ flip });
    expect(formatOrderRoot(multi, extras(multi)).split(NL).slice(0, 4)).toEqual(
      [
        "🐳 🏆 🟢反手买入 <b>$147,933</b> · Knicks 均价 57¢",
        "<b>Knicks vs. Bucks</b>",
        "2 笔 · 同一秒 · 进行中",
        "此前买入 Suns $211,140，已卖出 57%",
      ],
    );
    const single = view({ flip, fillList: [fill(70_000, 0.43)] });
    const html = formatOrderRoot(single, extras(single, { smart: null }));
    expect(html.split(NL).slice(0, 3)).toEqual([
      "💰 🟢反手买入 <b>$30,100</b> · Knicks @ 43¢",
      "<b>Knicks vs. Bucks</b>",
      "此前买入 Suns $211,140，已卖出 57%",
    ]);
    // 单笔的反手和逐笔提醒不一样（逐笔路径没有「反手」）。
    expect(html).not.toBe(
      formatLargeTradeAlert(firstFillTrade(single), null, CTX, {
        ret: buyReturn(single.fillList, NO_FEES),
      }),
    );
  });
});

describe("挂单成交（S15）", () => {
  const MAKER = "另有挂单成交 $1,840，未计入";
  it("makerFillsText：四舍五入到美元；不到 $1、没有、不给都是 null", () => {
    expect(makerFillsText({ makerUsd: 1_840.44 })).toBe(MAKER);
    expect(makerFillsText({ makerUsd: 1 })).toBe("另有挂单成交 $1，未计入");
    expect(makerFillsText({ makerUsd: 0.99 })).toBeNull();
    expect(makerFillsText({ makerUsd: 0 })).toBeNull();
    expect(makerFillsText({})).toBeNull();
  });
  it("多笔：语境段多一行，在「已卖出」之前；其余不变", () => {
    const base = view({ fillList: FINAL_FILLS, open: false });
    const v = { ...base, makerUsd: 1_840.44 };
    const html = formatOrderRoot(v, extras(v));
    expect(html).toContain(`${NL}${MAKER}${BLOCK}🔗`);
    expect(html.replace(`${NL}${MAKER}`, "")).toBe(
      formatOrderRoot(base, extras(base)),
    );
    const sold = { ...v, exitShares: 129_765.64, exitUsd: 80_000 };
    expect(formatOrderRoot(sold, extras(sold))).toContain(
      `${NL}${MAKER}${NL}已卖出 28%${BLOCK}🔗`,
    );
  });
  it("单笔：仍是大额提醒的样子，这一行在语境段末尾、「已卖出」之前；有了这一行就不再定型", () => {
    const single = view({ fillList: [fill(100_000, 0.5)] });
    const v = { ...single, makerUsd: 1_840.44 };
    expect(isStaticRoot(single)).toBe(true);
    expect(isStaticRoot(v)).toBe(false);
    expect(isStaticRoot({ ...single, makerUsd: 0.4 })).toBe(true);
    const x = extras(v, { publicUrl: "https://ww.example" });
    const alert = (burstNote?: string) =>
      formatLargeTradeAlert(firstFillTrade(v), x.smart, x.ctx, {
        publicUrl: x.publicUrl,
        ret: x.ret,
        walletRecord: x.walletRecord,
        burstNote,
      });
    expect(formatOrderRoot(v, x)).toBe(alert(MAKER));
    expect(formatOrderRoot(v, x).replace(`${NL}${MAKER}`, "")).toBe(
      formatOrderRoot(single, x),
    );
    const sold = { ...v, exitShares: 57_000, exitUsd: 34_200 };
    expect(formatOrderRoot(sold, x)).toBe(alert(`${MAKER}${NL}已卖出 57%`));
  });
});

describe("现价段（S13）", () => {
  const book = (
    asks: { price: number; size: number }[],
    bids: { price: number; size: number }[] = [],
    status: BookReading["status"] = "ok",
  ): BookReading => ({ asset: "61872865", at: T0, status, asks, bids });
  const QUOTE = quoteFigures({
    reading: book(
      [{ price: 0.59, size: 10_000 }],
      [{ price: 0.56, size: 10_000 }],
    ),
    side: "BUY",
    vwap: 0.57,
    fees: NO_FEES,
    staleRetention: 0.5,
  });
  const PRICE = [
    "现价 59¢ · 比其均价贵 2¢ · 回报保留 92%",
    "现在跟 $100 → 若中净赚 $69",
  ];

  it("根消息：资质段和语境段之间，「成交于」在最前面；编辑不带「成交于」，价格行照写", () => {
    const v = view({ fillList: FINAL_FILLS, open: false, lastTs: T0 + 42 });
    const sent = formatOrderRoot(v, extras(v, { lagSec: 185, quote: QUOTE }));
    const blocks = sent.split(BLOCK);
    expect(blocks[2].split(NL)).toEqual(["成交于 3 分钟前", ...PRICE]);
    expect(blocks[3]).toBe("占24h量 18% · 流动性 $229K · 距结算 5h");
    const edit = formatOrderRoot(v, extras(v, { quote: QUOTE })).split(BLOCK);
    expect(edit[2].split(NL)).toEqual(PRICE);
  });

  it("单笔：逐笔提醒的样子，价格行跟在「成交于」后面；没有现价段时和逐笔提醒逐字相同", () => {
    const v = view({ fillList: [fill(241_441.19)] });
    const x = extras(v, { lagSec: 120, quote: QUOTE });
    const html = formatOrderRoot(v, x);
    expect(html).toBe(
      formatLargeTradeAlert(firstFillTrade(v), x.smart, x.ctx, {
        ret: x.ret,
        lagSec: x.lagSec,
        walletRecord: x.walletRecord,
        quoteLines: PRICE,
      }),
    );
    expect(html.split(BLOCK)[2].split(NL)).toEqual([
      "成交于 2 分钟前",
      ...PRICE,
    ]);
    // 逐笔路径不传价格行：和改动前一样。
    expect(
      formatLargeTradeAlert(firstFillTrade(v), x.smart, x.ctx, {
        ret: x.ret,
        lagSec: 120,
        walletRecord: x.walletRecord,
        quoteLines: [],
      }),
    ).toBe(
      formatLargeTradeAlert(firstFillTrade(v), x.smart, x.ctx, {
        ret: x.ret,
        lagSec: 120,
        walletRecord: x.walletRecord,
      }),
    );
  });

  it("市场已经关了、或者读数失败：没有价格行（「成交于」照旧）", () => {
    const v = view({ fillList: FINAL_FILLS });
    const closed = formatOrderRoot(
      v,
      extras(v, { lagSec: 185, quote: QUOTE, marketClosed: true }),
    );
    expect(closed).toContain("成交于 3 分钟前");
    expect(closed).not.toContain("现价");
    const failed = quoteFigures({
      reading: book([], [], "timeout"),
      side: "BUY",
      vwap: 0.57,
      fees: NO_FEES,
      staleRetention: 0.5,
    });
    const timedOut = formatOrderRoot(
      v,
      extras(v, { lagSec: 185, quote: failed }),
    );
    expect(timedOut).toBe(formatOrderRoot(v, extras(v, { lagSec: 185 })));
  });

  it("加码回复：读到了才有现价段，在链接段前面，「成交于」在最前面", () => {
    const v = view({ fillList: FINAL_FILLS, orders: 2 });
    const snap = {
      usd: v.usd,
      knownBefore: 147_933,
      shares: v.shares,
      orders: 2,
      fills: 4,
      sinceFirstSec: 300,
    };
    const html = formatOrderAdd(
      v,
      snap,
      extras(v, { lagSec: 75, quote: QUOTE }),
    );
    const blocks = html.split(BLOCK);
    expect(blocks).toHaveLength(3);
    expect(blocks[1].split(NL)).toEqual(["成交于 1 分钟前", ...PRICE]);
    expect(blocks[2]).toMatch(/^🔗 /);
    // 没读、或者没读到：没有这一段，也不写「成交于」。
    const plain = formatOrderAdd(v, snap, extras(v, { lagSec: 75 }));
    expect(plain.split(BLOCK)).toHaveLength(2);
    expect(plain).not.toContain("成交于");
    const failed = quoteFigures({
      reading: book([], [], "error"),
      side: "BUY",
      vwap: 0.57,
      fees: NO_FEES,
      staleRetention: 0.5,
    });
    expect(
      formatOrderAdd(v, snap, extras(v, { lagSec: 75, quote: failed })),
    ).toBe(plain);
  });

  it("撤退回复：按卖出均价比买一价，只写一行", () => {
    const v = view();
    const sellQuote = quoteFigures({
      reading: book(
        [{ price: 0.57, size: 1_000 }],
        [{ price: 0.55, size: 1_000 }],
      ),
      side: "SELL",
      vwap: 0.6,
      fees: null,
      staleRetention: 0.5,
    });
    const html = formatOrderExit(
      v,
      {
        level: 50,
        exitUsd: 34_200,
        exitShares: 57_000,
        shares: 100_000,
        usd: 50_000,
        sinceFirstSec: 370,
      },
      { lagSec: 70, quote: sellQuote },
    );
    expect(html.split(BLOCK)[1].split(NL)).toEqual([
      "成交于 1 分钟前",
      "现价 55¢ · 比其卖出均价低 5¢",
    ]);
  });
});

describe("跟单参考一行（Y21 T10）", () => {
  const LINE = "🧭 跟单参考：贵了 · 现价比鲸鱼均价贵 2¢";
  it("多笔根消息：跟在现价段末尾；没给时逐字节不变", () => {
    const v = view();
    const off = formatOrderRoot(v, extras(v, { lagSec: 185 }));
    const on = formatOrderRoot(v, {
      ...extras(v, { lagSec: 185 }),
      verdictLine: LINE,
    });
    expect(on).toContain(`成交于 3 分钟前\n${LINE}`);
    expect(on.replace(`\n${LINE}`, "")).toBe(off);
    expect(formatOrderRoot(v, { ...extras(v), verdictLine: undefined })).toBe(
      formatOrderRoot(v, extras(v)),
    );
  });
});
