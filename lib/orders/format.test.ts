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
  firstFillTrade,
  formatOrderFold,
  formatOrderRoot,
  isSingleFill,
  ORDER_TITLE_MAX,
  orderDurText,
  orderStateLine,
  type OrderChainView,
  type OrderMessageExtras,
} from "./format";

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
