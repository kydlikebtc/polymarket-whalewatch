import { describe, it, expect } from "vitest";
import {
  buyReturn,
  formatAddAlert,
  formatLagLine,
  formatLargeTradeAlert,
  formatMarketMakerLine,
  formatNewWalletLine,
  formatReturnLine,
  formatSmartTag,
  formatWalletRecordLine,
  LAG_NOTE_AFTER_SEC,
  walletQualityLines,
  type MarketFees,
  type WalletRecordLabel,
} from "./alert";
import { takerFeeUsd, type FeeSchedule } from "./fees";
const t = {
  proxyWallet: "0x1234567890abcdef",
  side: "BUY",
  asset: "9",
  conditionId: "0xc",
  size: 100000,
  price: 0.5,
  timestamp: 1700000000,
  title: "Trump & <Biden>",
  slug: "s",
  eventSlug: "e",
  outcome: "Yes",
  outcomeIndex: 0,
  transactionHash: "0xhash",
} as any;
it("escapes HTML and includes notional + links", () => {
  const html = formatLargeTradeAlert(t);
  expect(html).toContain("Trump &amp; &lt;Biden&gt;");
  expect(html).toContain("$50,000");
  expect(html).toContain("polygonscan.com/tx/0xhash");
  expect(html).toContain("polymarket.com/event/e");
});

it("URL-encodes special-character slugs/wallets so an href can never be truncated", () => {
  const html = formatLargeTradeAlert({
    ...t,
    eventSlug: 'weird "slug"?&x',
    proxyWallet: "0xAB CD",
  });
  // The quote/space/ampersand live only percent-encoded inside the URL —
  // a raw `"` here truncates the attribute and 400s the whole message.
  expect(html).toContain(
    'href="https://polymarket.com/event/weird%20%22slug%22%3F%26x"',
  );
  expect(html).toContain('href="https://polymarket.com/profile/0xAB%20CD"');
  // Every href value stays quote-free between its delimiters.
  for (const m of html.matchAll(/href="([^"]*)"/g)) {
    expect(m[1]).not.toContain(" ");
    expect(m[1]).not.toContain('"');
  }
});

describe("🐳/💰 tier by NOTIONAL, not configuration", () => {
  it("a $50k fill leads with 🐳 (fixed cutoff, no tier param to misuse)", () => {
    expect(formatLargeTradeAlert(t).startsWith("🐳 ")).toBe(true);
  });
  it("a $12k fill leads with 💰 even though it cleared the alert threshold", () => {
    const html = formatLargeTradeAlert({ ...t, size: 24000, price: 0.5 });
    expect(html.startsWith("💰 ")).toBe(true);
    expect(html).not.toContain("🐳");
  });
});

describe("headline = decision head (TG 锁屏通知只显示第一行)", () => {
  it("BUY 首行 = tier + 方向 + 加粗金额 + 结果 @ ¢，标题退居第二行", () => {
    // 50,000 shares at 53.2¢ → $26,600
    const html = formatLargeTradeAlert({ ...t, size: 50000, price: 0.532 });
    expect(html.split("\n")[0]).toBe("💰 🟢买入 <b>$26,600</b> · Yes @ 53.2¢");
    expect(html.split("\n")[1]).toBe("<b>Trump &amp; &lt;Biden&gt;</b>");
  });
  it("SELL renders 🔴卖出 and trims a whole-cent price to 50¢", () => {
    const html = formatLargeTradeAlert({ ...t, side: "SELL" });
    expect(html.split("\n")[0]).toBe("🐳 🔴卖出 <b>$50,000</b> · Yes @ 50¢");
  });
});

describe("publicUrl → 推送带站内链接（🎯 信号卡 + 👤 钱包档案）", () => {
  it("链接行含 /market/<cid> 与 /wallet/<addr>；未配置回退 polymarket profile", () => {
    const withUrl = formatLargeTradeAlert(t, null, null, {
      publicUrl: "https://whalewatch.wired.fund",
    });
    expect(withUrl).toContain(
      'href="https://whalewatch.wired.fund/market/0xc"',
    );
    expect(withUrl).toContain(
      'href="https://whalewatch.wired.fund/wallet/0x1234567890abcdef"',
    );
    expect(withUrl).toContain("🎯");
    const noUrl = formatLargeTradeAlert(t);
    expect(noUrl).not.toContain("🎯");
    expect(noUrl).toContain("polymarket.com/profile/0x1234567890abcdef");
  });
});

describe("分区版式（与 bot 卡片同原则:空行隔段,一行一事实）", () => {
  it("聪明钱凭据与 📐 战绩行同区,上下文独立区,链接行 🔗 收尾", () => {
    const html = formatLargeTradeAlert(
      t,
      { score: 72, winRate: 0.68, netPnl: 1_200_000 },
      {
        impact24h: 0.42,
        liquidity: 88000,
        hoursToEnd: 26,
        liquidityShare: null,
        volume24hr: null,
        category: null,
      },
      {
        publicUrl: "https://whalewatch.wired.fund",
        recordLine: "📐 该钱包 30d 信号:12/18 中 · 剔除运气后至少 44%",
      },
    );
    const blocks = html.split("\n\n");
    expect(blocks.length).toBeGreaterThanOrEqual(4);
    // 块1:决策头+标题;块2:凭据+战绩;块3:上下文;末块:🔗 链接。
    expect(blocks[0]).toContain("🟢买入");
    expect(blocks[1]).toContain("🏆 聪明钱");
    expect(blocks[1]).toContain("📐 该钱包 30d");
    expect(blocks[2]).toContain("占24h量");
    expect(blocks[blocks.length - 1]).toContain("🔗");
  });
  it("burstNote 归入上下文区（不悬在链接后）", () => {
    const html = formatLargeTradeAlert(t, null, null, {
      burstNote: "⏳ 该钱包本轮在此市场另有 2 笔，冷却 30 分钟内仅入库",
    });
    const blocks = html.split("\n\n");
    const linkIdx = blocks.findIndex((b) => b.includes("🔗"));
    const burstIdx = blocks.findIndex((b) => b.includes("⏳"));
    expect(burstIdx).toBeGreaterThanOrEqual(0);
    expect(burstIdx).toBeLessThan(linkIdx);
  });
});

describe("体育相位行(U13)", () => {
  const ctx = {
    impact24h: 0.42,
    liquidity: 88000,
    hoursToEnd: 26,
    liquidityShare: null,
    volume24hr: null,
    category: null,
  };
  it("按成交时刻判,单独一行排在市场数字前,与它们同区", () => {
    // t.timestamp = 1700000000;开赛在 2.5 小时之后。
    const html = formatLargeTradeAlert(t, null, {
      ...ctx,
      gamePhase: { phase: "pregame", startTs: 1700000000 + 9000 },
    });
    const blocks = html.split("\n\n");
    const context = blocks.find((b) => b.includes("占24h量"))!;
    expect(context.split("\n")[0]).toBe(
      "🏟 赛前 2.5 小时 · 开赛 11-15 00:43 UTC",
    );
  });
  it("赛中写开赛多久", () => {
    const html = formatLargeTradeAlert(t, null, {
      ...ctx,
      gamePhase: { phase: "inplay", startTs: 1700000000 - 40 * 60 },
    });
    expect(html).toContain("🏟 赛中 40 分钟 · 开赛");
  });
  it("没有相位(非体育、老告警)就没有这一行", () => {
    expect(formatLargeTradeAlert(t, null, ctx)).not.toContain("🏟");
    expect(
      formatLargeTradeAlert(t, null, { ...ctx, gamePhase: null }),
    ).not.toContain("🏟");
  });
});

describe("formatSmartTag（独立凭据行）", () => {
  it("renders score · win rate · realized pnl when all present", () => {
    expect(
      formatSmartTag({ score: 72, winRate: 0.68, netPnl: 1_200_000 }),
    ).toBe("🏆 聪明钱 72分 · 胜率68% · 盈$1.2M");
  });
  it("omits null segments individually", () => {
    expect(formatSmartTag({ score: null, winRate: 0.68, netPnl: null })).toBe(
      "🏆 聪明钱 胜率68%",
    );
    expect(formatSmartTag({ score: 82 })).toBe("🏆 聪明钱 82分");
  });
  it("degrades to the bare label when every segment is null", () => {
    expect(formatSmartTag({ score: null, winRate: null, netPnl: null })).toBe(
      "🏆 聪明钱",
    );
  });
  it("a negative realized pnl reads 亏, not 盈", () => {
    expect(formatSmartTag({ score: null, netPnl: -250_000 })).toBe(
      "🏆 聪明钱 亏$250K",
    );
  });
  it("no tag at all renders nothing", () => {
    expect(formatSmartTag(undefined)).toBe("");
    expect(formatSmartTag(null)).toBe("");
  });
  it("聪明钱：首行带 🏆 标记，凭据独立成行（首行不再拥挤）", () => {
    const html = formatLargeTradeAlert(t, {
      score: 72,
      winRate: 0.68,
      netPnl: 1_200_000,
    });
    const lines = html.split("\n");
    expect(lines[0]).toBe("🐳 🏆 🟢买入 <b>$50,000</b> · Yes @ 50¢");
    expect(lines[1]).toBe("<b>Trump &amp; &lt;Biden&gt;</b>");
    // 凭据在第二个分区（头块后隔一个空行）。
    const blocks = html.split("\n\n");
    expect(blocks[1]).toBe("🏆 聪明钱 72分 · 胜率68% · 盈$1.2M");
  });
});

describe("S1 同轮合计的标题行", () => {
  it("两笔以上：合计金额、均价（合计金额 ÷ 合计份额）和笔数，图标按合计", () => {
    const html = formatLargeTradeAlert(
      { ...t, size: 40000, price: 0.6 },
      null,
      null,
      {
        group: { fills: 3, usd: 61_000, shares: 110_000 },
      },
    );
    const lines = html.split("\n");
    expect(lines[0]).toBe("🐳 🟢买入 <b>$61,000</b> · Yes 均价 55.5¢ · 3 笔");
    expect(lines[1]).toBe("<b>Trump &amp; &lt;Biden&gt;</b>");
    // tx 链接仍是传进来的那一笔（引擎传组的首笔）。
    expect(html).toContain("polygonscan.com/tx/0xhash");
  });
  it("卖出的组同样写合计、均价和笔数", () => {
    const html = formatLargeTradeAlert({ ...t, side: "SELL" }, null, null, {
      group: { fills: 2, usd: 30_000, shares: 60_000 },
    });
    expect(html.split("\n")[0]).toBe(
      "💰 🔴卖出 <b>$30,000</b> · Yes 均价 50¢ · 2 笔",
    );
  });
  it("只有一笔的组和不传组完全一样", () => {
    expect(
      formatLargeTradeAlert(t, null, null, {
        group: { fills: 1, usd: 50_000, shares: 100_000 },
      }),
    ).toBe(formatLargeTradeAlert(t));
  });
});

describe("S2 冷却期内的加码", () => {
  const add = {
    t: { ...t, title: "Kings vs. Suns", outcome: "Suns" },
    addUsd: 143_640,
    cumUsd: 202_140,
    cumShares: 267_000,
    sincePrevSec: 26 * 60,
    windowHours: 6,
    smart: true,
  };
  it("买入：🟢加码，加号后面是本轮的合计，累计、均价和图标按累计", () => {
    expect(formatAddAlert(add, { publicUrl: "https://ww.example" })).toBe(
      "🐳 🏆 🟢加码 <b>+$143,640</b> · 近 6 小时累计 $202,140\n" +
        "<b>Kings vs. Suns</b> · Suns 均价 75.7¢\n" +
        "距上一笔 26 分钟\n\n" +
        '🔗 <a href="https://ww.example/market/0xc">🎯 信号卡</a> · ' +
        '<a href="https://ww.example/wallet/0x1234567890abcdef">0x1234…cdef</a> · ' +
        '<a href="https://polymarket.com/event/e">市场</a> · ' +
        '<a href="https://polygonscan.com/tx/0xhash">tx</a>',
    );
  });
  it("卖出：🔴继续卖出；累计不到 5 万用 💰；不是聪明钱就没有 🏆", () => {
    const html = formatAddAlert({
      ...add,
      t: { ...add.t, side: "SELL" },
      addUsd: 31_200,
      cumUsd: 46_500,
      cumShares: 93_000,
      smart: false,
    });
    expect(html.split("\n")[0]).toBe(
      "💰 🔴继续卖出 <b>+$31,200</b> · 近 6 小时累计 $46,500",
    );
    expect(html).toContain("polymarket.com/profile/0x1234567890abcdef");
    expect(html).not.toContain("🎯");
  });
  it("市场标题和结果名照样转义；超过一小时的间隔写小时", () => {
    const html = formatAddAlert({
      ...add,
      t: { ...t, outcome: "<Yes>" },
      sincePrevSec: 2.5 * 3600,
    });
    expect(html.split("\n")[1]).toBe(
      "<b>Trump &amp; &lt;Biden&gt;</b> · &lt;Yes&gt; 均价 75.7¢",
    );
    expect(html.split("\n")[2]).toBe("距上一笔 2.5 小时");
  });
});

describe("S3 回报换算（buyReturn、formatReturnLine）", () => {
  const noFees: MarketFees = { feesEnabled: false, feeSchedule: null };
  const sched: FeeSchedule = {
    exponent: 1,
    rate: 0.05,
    takerOnly: true,
    rebateRate: 0.2,
  };
  const withFees: MarketFees = { feesEnabled: true, feeSchedule: sched };
  const line = (
    fills: { size: number; price: number }[],
    fees: MarketFees | null | undefined,
  ) => {
    const r = buyReturn(fills, fees);
    return r ? formatReturnLine(r) : null;
  };

  it("验收 1：57¢ 买入 $147,933、不收手续费的市场", () => {
    // 259,531 份 × 57¢ = $147,932.67，净赚 259,531 − 147,932.67 = $111,598.33。
    expect(line([{ size: 259_531, price: 0.57 }], noFees)).toBe(
      "投入 $147,933 → 若中净赚 $111,598（+75%）",
    );
  });

  it("验收 2：收手续费且费率表已知，净赚减去按 takerFeeUsd 算出的手续费", () => {
    // $5,000 买 1 万份 50¢：手续费 5,000 × 0.05 × 0.5 = $125。
    const r = buyReturn([{ size: 10_000, price: 0.5 }], withFees)!;
    expect(r.feeCounted).toBe(true);
    const fee = takerFeeUsd({
      sizeUsd: 5_000,
      price: 0.5,
      feesEnabled: true,
      schedule: sched,
    })!;
    expect(fee).toBeCloseTo(125, 9);
    expect(r.netUsd).toBeCloseTo(10_000 - 5_000 - fee, 9);
    expect(formatReturnLine(r)).toBe("投入 $5,000 → 若中净赚 $4,875（+98%）");
  });

  it("同轮合计：投入和份额按整组加，手续费按每一笔的价格分别算再相加", () => {
    // 40¢ 和 60¢ 各 1,000 份：每笔手续费 400 × 0.05 × 0.6 = 12、600 × 0.05 × 0.4 = 12。
    // 用均价 50¢ 一次算会得到 25，差 1 美元。
    const r = buyReturn(
      [
        { size: 1_000, price: 0.4 },
        { size: 1_000, price: 0.6 },
      ],
      withFees,
    )!;
    expect(r.costUsd).toBeCloseTo(1_000, 9);
    expect(r.netUsd).toBeCloseTo(2_000 - 1_000 - 24, 9);
    expect(formatReturnLine(r)).toBe("投入 $1,000 → 若中净赚 $976（+98%）");
  });

  it("验收 3：费率资料缺失时照写，行尾有「未计手续费」", () => {
    const fills = [{ size: 10_000, price: 0.5 }];
    const want = "投入 $5,000 → 若中净赚 $5,000（+100%）· 未计手续费";
    // 收手续费但费率表取不到。
    expect(line(fills, { feesEnabled: true, feeSchedule: null })).toBe(want);
    // 费率表是没见过的形状（exponent 不是 1）。
    expect(
      line(fills, {
        feesEnabled: true,
        feeSchedule: { ...sched, exponent: 2 },
      }),
    ).toBe(want);
    // 市场资料没查到。
    expect(line(fills, null)).toBe(want);
    expect(line(fills, undefined)).toBe(want);
    // 一组里只要有一笔算不出手续费，整组都不减。
    const r = buyReturn(
      [
        { size: 1_000, price: 0.5 },
        { size: 1_000, price: 1 },
      ],
      withFees,
    )!;
    expect(r.feeCounted).toBe(false);
    expect(r.netUsd).toBeCloseTo(2_000 - 1_500, 9);
  });

  it("验收 4：95¢ 买入的回报率写一位小数", () => {
    // 1 万份 × 95¢ = $9,500，净赚 $500，500 ÷ 9,500 = 5.26%。
    expect(line([{ size: 10_000, price: 0.95 }], noFees)).toBe(
      "投入 $9,500 → 若中净赚 $500（+5.3%）",
    );
  });

  it.each([
    [100, "+10%"], // 刚好 10%：取整数
    [99.9, "+10%"], // 9.99% 按一位小数进到 10.0，写整数
    [99.4, "+9.9%"],
    [5.26, "+0.5%"],
    [0, "+0.0%"],
    [755, "+76%"], // 75.5% 四舍五入
  ])("净回报率的写法：投入 $1,000、净赚 $%s →「%s」", (net, pct) => {
    expect(
      formatReturnLine({ costUsd: 1_000, netUsd: net, feeCounted: true }),
    ).toContain(`（${pct}）`);
  });

  it("价格在 0 和 1 的边上", () => {
    // 1 美元成交：份额等于投入，净赚 0；不收手续费时照写。
    expect(line([{ size: 1_000, price: 1 }], noFees)).toBe(
      "投入 $1,000 → 若中净赚 $0（+0.0%）",
    );
    // 0.1¢ 成交：一百万份只花 $1,000。
    expect(line([{ size: 1_000_000, price: 0.001 }], noFees)).toBe(
      "投入 $1,000 → 若中净赚 $999,000（+99900%）",
    );
  });

  it("0 份额的成交跳过；整组没有投入或者有坏数据时不写这一行", () => {
    expect(
      line(
        [
          { size: 0, price: 0.5 },
          { size: 100, price: 0.5 },
        ],
        noFees,
      ),
    ).toBe("投入 $50 → 若中净赚 $50（+100%）");
    expect(buyReturn([], noFees)).toBeNull();
    expect(buyReturn([{ size: 0, price: 0.5 }], noFees)).toBeNull();
    expect(buyReturn([{ size: 100, price: 0 }], noFees)).toBeNull();
    expect(buyReturn([{ size: 100, price: 1.2 }], noFees)).toBeNull();
    expect(buyReturn([{ size: -5, price: 0.5 }], noFees)).toBeNull();
    expect(buyReturn([{ size: Number.NaN, price: 0.5 }], noFees)).toBeNull();
  });
});

describe("S3 回报行和成交距今在推送里的位置", () => {
  const ret = buyReturn([{ size: 100_000, price: 0.5 }], {
    feesEnabled: false,
    feeSchedule: null,
  });

  it("回报行紧跟市场标题；卖出即使传了也不写", () => {
    const buy = formatLargeTradeAlert(t, null, null, { ret });
    expect(buy.split("\n").slice(0, 3)).toEqual([
      "🐳 🟢买入 <b>$50,000</b> · Yes @ 50¢",
      "<b>Trump &amp; &lt;Biden&gt;</b>",
      "投入 $50,000 → 若中净赚 $50,000（+100%）",
    ]);
    const sell = formatLargeTradeAlert({ ...t, side: "SELL" }, null, null, {
      ret,
    });
    expect(sell).not.toContain("投入");
    expect(sell).toBe(formatLargeTradeAlert({ ...t, side: "SELL" }));
  });

  it("不传回报、成交距今不超过 60 秒时，和改动前逐字相同", () => {
    expect(
      formatLargeTradeAlert(t, null, null, {
        ret: null,
        lagSec: LAG_NOTE_AFTER_SEC,
      }),
    ).toBe(formatLargeTradeAlert(t));
  });

  it("验收 5：离成交 3 分钟写「成交于 3 分钟前」，单独成段，在资质段和语境段之间", () => {
    const html = formatLargeTradeAlert(
      t,
      { score: 72, winRate: 0.68, netPnl: 1_200_000 },
      {
        impact24h: 0.18,
        liquidity: 229073,
        hoursToEnd: 5,
        liquidityShare: null,
        volume24hr: null,
        category: null,
      },
      { ret, lagSec: 180 },
    );
    const blocks = html.split("\n\n");
    expect(blocks).toHaveLength(5);
    expect(blocks[0].split("\n")[2]).toBe(
      "投入 $50,000 → 若中净赚 $50,000（+100%）",
    );
    expect(blocks[1]).toBe("🏆 聪明钱 72分 · 胜率68% · 盈$1.2M");
    expect(blocks[2]).toBe("成交于 3 分钟前");
    expect(blocks[3]).toBe("占24h量 18% · 流动性 $229K · 距结算 5h");
    expect(blocks[4].startsWith("🔗 ")).toBe(true);
  });

  it("没有资质段时，成交距今紧跟第一段", () => {
    const blocks = formatLargeTradeAlert(t, null, null, {
      lagSec: 2.5 * 3600,
    }).split("\n\n");
    expect(blocks[1]).toBe("成交于 2.5 小时前");
    expect(blocks[2].startsWith("🔗 ")).toBe(true);
  });

  it.each([
    [0, null],
    [59, null],
    [60, null], // 刚好 60 秒：不写
    [61, "成交于 1 分钟前"],
    [180, "成交于 3 分钟前"],
    [3599, "成交于 60 分钟前"],
    [3600, "成交于 1 小时前"],
    [-5, null], // 时钟回拨
    [Number.NaN, null],
  ])("formatLagLine(%s) → %s", (sec, want) => {
    expect(formatLagLine(sec)).toBe(want);
  });
});

describe("S4 胜率带场数（wallet_stats 同一行）", () => {
  const smart = { score: 72, winRate: 0.68, netPnl: 1_200_000 };
  const row = (over: Partial<WalletRecordLabel> = {}): WalletRecordLabel => ({
    winRate: 0.68,
    settledCount: 41,
    truncated: false,
    isMarketMaker: false,
    ...over,
  });

  // 验收 1：四种情况各一个用例。
  it.each([
    ["41 场", row(), "🏆 聪明钱 72分 · 胜率68%（41 场）· 盈$1.2M"],
    [
      "3 场",
      row({ winRate: 0.67, settledCount: 3 }),
      "🏆 聪明钱 72分 · 胜率样本不足（3 场）· 盈$1.2M",
    ],
    [
      "截断",
      row({ winRate: null, settledCount: 1000, truncated: true }),
      "🏆 聪明钱 72分 · 已结算 1,000+ 场 · 盈$1.2M",
    ],
    ["没有这一行", null, "🏆 聪明钱 72分 · 胜率68% · 盈$1.2M"],
  ])("验收 1：%s", (_name, record, want) => {
    expect(formatSmartTag(smart, record)).toBe(want);
  });

  it("胜率和场数都取这一行，不和名单里的胜率混用", () => {
    expect(formatSmartTag(smart, row({ winRate: 0.6 }))).toBe(
      "🏆 聪明钱 72分 · 胜率60%（41 场）· 盈$1.2M",
    );
    // 名单里没有胜率，这一行有：照样写这一行的。
    expect(formatSmartTag({ ...smart, winRate: null }, row())).toBe(
      "🏆 聪明钱 72分 · 胜率68%（41 场）· 盈$1.2M",
    );
  });

  it.each([
    [5, "胜率68%（5 场）"], // 刚好 5 场：写胜率
    [4, "胜率样本不足（4 场）"],
    [0, "胜率样本不足（0 场）"],
    [1240, "胜率68%（1,240 场）"],
  ])("场数边界：%s 场 →「%s」", (n, seg) => {
    const winRate = n === 0 ? null : 0.68;
    expect(
      formatSmartTag(
        { score: null, netPnl: null },
        row({ winRate, settledCount: n }),
      ),
    ).toBe(`🏆 聪明钱 ${seg}`);
  });

  it("截断时写读到的场数加「+」", () => {
    expect(
      formatSmartTag(
        { score: 72 },
        row({ winRate: null, settledCount: 1020, truncated: true }),
      ),
    ).toBe("🏆 聪明钱 72分 · 已结算 1,020+ 场");
  });

  it("做市钱包那一行、截断却没有场数：和没有这一行一样", () => {
    const unchanged = "🏆 聪明钱 72分 · 胜率68% · 盈$1.2M";
    expect(
      formatSmartTag(
        smart,
        row({ winRate: null, settledCount: 0, isMarketMaker: true }),
      ),
    ).toBe(unchanged);
    expect(
      formatSmartTag(
        smart,
        row({ winRate: null, settledCount: 0, truncated: true }),
      ),
    ).toBe(unchanged);
  });

  it("标签以场数收尾时没有多余的点；没有标签就没有这一行", () => {
    expect(formatSmartTag({ score: 72, winRate: 0.68 }, row())).toBe(
      "🏆 聪明钱 72分 · 胜率68%（41 场）",
    );
    expect(formatSmartTag(null, row())).toBe("");
  });

  it("推送里：标签带场数，其余逐字不变", () => {
    const withRow = formatLargeTradeAlert(t, smart, null, {
      walletRecord: row(),
    });
    expect(withRow).toBe(
      formatLargeTradeAlert(t, smart).replace(
        "胜率68% · 盈",
        "胜率68%（41 场）· 盈",
      ),
    );
  });

  it("回报行的「未计手续费」也按同样的写法接在括号后面", () => {
    expect(
      formatReturnLine({ costUsd: 1_000, netUsd: 500, feeCounted: false }),
    ).toBe("投入 $1,000 → 若中净赚 $500（+50%）· 未计手续费");
  });
});

describe("S5 新钱包行", () => {
  it.each([
    [3, "🆕 新钱包 · 首笔成交 3 天前"],
    [3.9, "🆕 新钱包 · 首笔成交 3 天前"],
    [30, "🆕 新钱包 · 首笔成交 30 天前"], // 刚好 30 天：写
    [30.01, null],
    [31, null],
    [1, "🆕 新钱包 · 首笔成交 1 天前"],
    [0.25, "🆕 新钱包 · 首笔成交 6 小时前"],
    [0.0001, "🆕 新钱包 · 首笔成交 1 分钟前"],
    [-0.001, "🆕 新钱包 · 首笔成交 1 分钟前"], // 时钟偏差，按 0 算
    [null, null], // 查过：没有任何成交
    [undefined, null], // 没查到（失败或超时）
    [Number.NaN, null],
  ])("formatNewWalletLine(%s) → %s", (age, want) => {
    expect(formatNewWalletLine(age)).toBe(want);
  });

  it("资质段的顺序：聪明钱标签、战绩行、新钱包行", () => {
    const html = formatLargeTradeAlert(
      t,
      { score: 72, winRate: 0.68, netPnl: 1_200_000 },
      null,
      { recordLine: "📐 该钱包 30d 信号:9/12 中", walletAgeDays: 3 },
    );
    expect(html.split("\n\n")[1]).toBe(
      "🏆 聪明钱 72分 · 胜率68% · 盈$1.2M\n" +
        "📐 该钱包 30d 信号:9/12 中\n" +
        "🆕 新钱包 · 首笔成交 3 天前",
    );
  });

  it("不是聪明钱也写，单独成一个资质段；31 天不写", () => {
    const blocks = formatLargeTradeAlert(t, null, null, {
      walletAgeDays: 3,
    }).split("\n\n");
    expect(blocks[1]).toBe("🆕 新钱包 · 首笔成交 3 天前");
    expect(formatLargeTradeAlert(t, null, null, { walletAgeDays: 31 })).toBe(
      formatLargeTradeAlert(t),
    );
  });
});

describe("S14 名单外钱包的质量行", () => {
  // wallet_stats 的一行：胜率 64%、36 场、盈 $32,700、做过 40 个市场。
  const rec = (over: Partial<WalletRecordLabel> = {}): WalletRecordLabel => ({
    winRate: 0.64,
    settledCount: 36,
    truncated: false,
    isMarketMaker: false,
    netPnl: 32_700,
    marketsTraded: 40,
    ...over,
  });
  const mm = rec({
    winRate: null,
    settledCount: 0,
    isMarketMaker: true,
    netPnl: 1_234_567,
    marketsTraded: 1240,
  });

  it.each([
    ["规格的例子", rec(), "钱包战绩 · 胜率 64%（36 场）· 盈 $32.7K"],
    [
      "不足 5 场",
      rec({ winRate: 0.67, settledCount: 3 }),
      "钱包战绩 · 胜率样本不足（3 场）· 盈 $32.7K",
    ],
    [
      "没有结算过",
      rec({ winRate: null, settledCount: 0 }),
      "钱包战绩 · 胜率样本不足（0 场）· 盈 $32.7K",
    ],
    [
      "刚好 5 场",
      rec({ winRate: 0.6, settledCount: 5 }),
      "钱包战绩 · 胜率 60%（5 场）· 盈 $32.7K",
    ],
    [
      "截断：不写胜率，只写场数",
      rec({ winRate: null, settledCount: 1000, truncated: true }),
      "钱包战绩 · 已结算 1,000+ 场 · 盈 $32.7K",
    ],
    ["亏损", rec({ netPnl: -5_100 }), "钱包战绩 · 胜率 64%（36 场）· 亏 $5.1K"],
    [
      "不到 $1,000",
      rec({ netPnl: 640 }),
      "钱包战绩 · 胜率 64%（36 场）· 盈 $640",
    ],
    [
      "快到 $1M 时进位成 M",
      rec({ netPnl: 999_960 }),
      "钱包战绩 · 胜率 64%（36 场）· 盈 $1M",
    ],
    [
      "快到 $1,000 时进位成 K",
      rec({ netPnl: 999.6 }),
      "钱包战绩 · 胜率 64%（36 场）· 盈 $1K",
    ],
    [
      "亏损快到 $1,000 时也进位成 K",
      rec({ netPnl: -999.5 }),
      "钱包战绩 · 胜率 64%（36 场）· 亏 $1K",
    ],
    [
      "差一点不到 $999.5 的照写整数",
      rec({ netPnl: 999.4 }),
      "钱包战绩 · 胜率 64%（36 场）· 盈 $999",
    ],
    ["不知道盈亏", rec({ netPnl: null }), "钱包战绩 · 胜率 64%（36 场）"],
    ["盈亏缺席", rec({ netPnl: undefined }), "钱包战绩 · 胜率 64%（36 场）"],
    ["做市钱包：没有胜率那一段", mm, "钱包战绩 · 盈 $1.2M"],
    ["做市钱包、不知道盈亏：没有这一行", { ...mm, netPnl: null }, null],
    ["没有这一行", null, null],
  ])("%s", (_name, record, want) => {
    expect(formatWalletRecordLine(record)).toBe(want);
  });

  it.each([
    [1240, true, "做过 1,240 个市场，疑似做市"],
    [1000, true, "做过 1,000 个市场，疑似做市"],
    [999, false, null],
    [40, false, null],
  ])("做过 %s 个市场 →「%s」", (n, isMarketMaker, want) => {
    expect(
      formatMarketMakerLine(rec({ marketsTraded: n, isMarketMaker })),
    ).toBe(want);
  });

  it("做市嫌疑行要有市场数：标了做市却没有市场数、没有这一行都不写", () => {
    expect(formatMarketMakerLine({ ...mm, marketsTraded: null })).toBeNull();
    expect(formatMarketMakerLine(null)).toBeNull();
  });

  it("名单内的钱包不写战绩行（聪明钱标签里已经有），做市嫌疑行名单内外都写", () => {
    expect(walletQualityLines(rec(), false)).toEqual([
      "钱包战绩 · 胜率 64%（36 场）· 盈 $32.7K",
    ]);
    expect(walletQualityLines(rec(), true)).toEqual([]);
    expect(walletQualityLines(mm, false)).toEqual([
      "钱包战绩 · 盈 $1.2M",
      "做过 1,240 个市场，疑似做市",
    ]);
    expect(walletQualityLines(mm, true)).toEqual([
      "做过 1,240 个市场，疑似做市",
    ]);
    expect(walletQualityLines(null, false)).toEqual([]);
  });

  it("推送里：资质段的最后两行，排在新钱包行后面；查不到时没有这一段，也不写「未知」", () => {
    const html = formatLargeTradeAlert(t, null, null, {
      walletRecord: mm,
      walletAgeDays: 3,
    });
    expect(html.split("\n\n")[1].split("\n")).toEqual([
      "🆕 新钱包 · 首笔成交 3 天前",
      "钱包战绩 · 盈 $1.2M",
      "做过 1,240 个市场，疑似做市",
    ]);
    const none = formatLargeTradeAlert(t, null, null, { walletRecord: null });
    expect(none).toBe(formatLargeTradeAlert(t));
    expect(none).not.toContain("未知");
  });

  it("名单内的钱包：标签带场数，不多出战绩行", () => {
    const smart = { score: 72, winRate: 0.68, netPnl: 1_200_000 };
    const html = formatLargeTradeAlert(t, smart, null, { walletRecord: rec() });
    expect(html.split("\n\n")[1]).toBe(
      "🏆 聪明钱 72分 · 胜率64%（36 场）· 盈$1.2M",
    );
  });
});
