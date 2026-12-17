import { createHash } from "crypto";
import {
  formatLagLine,
  formatLargeTradeAlert,
  formatMarketCtxLine,
  formatNewWalletLine,
  formatReturnLine,
  formatSmartTag,
  linksLine,
  walletQualityLines,
  WHALE_TIER_USD,
  type BuyReturn,
  type MarketFees,
  type SmartTagLabel,
  type WalletRecordLabel,
} from "../alert";
import type { TradeMarketContext } from "../gamma";
import { gamePhaseLine } from "../gamePhase";
import { cents, durText, esc, usd } from "../tgFormat";
import type { Trade } from "../types";
import { quoteLines, type QuoteFigures } from "./quotes";

// 合单消息的文案（拆单聚合 S11，规格见设计文档「文案规格」）。纯函数：数据由调用方取好
// （lib/orders/view.ts），这里只排版。
//
// 一条跟进链在每个目标里一条根消息，永远显示这条链此刻的全貌。只有一笔成交的合单，和逐笔路径
// 的大额提醒逐字相同（直接调 formatLargeTradeAlert）；不少于 2 笔时：
//
//   🐳 🏆 🟢买入 $147,933 · Knicks 均价 57¢
//   Knicks vs. Bucks
//   2 笔 · 同一秒 · 进行中
//   投入 $147,933 → 若中净赚 $111,598（+75%）
//
//   资质段（聪明钱标签、📐 战绩行、🆕 新钱包行、名单外钱包的战绩行、做市嫌疑行；S14 的两行在
//   lib/alert.ts 的 walletQualityLines，wallet_stats 里没有这个钱包时首发不写，投递在后台查到后
//   补到消息上，见 ./delivery.ts）
//
//   现价段（S13，离末笔成交超过 60 秒才有；价格行见 ./quotes.ts）：
//   成交于 3 分钟前（只在发送时有，编辑不带）
//   现价 59¢ · 比其均价贵 2¢ · 回报保留 92%
//   现在跟 $100 → 若中净赚 $69
//
//   语境段（赛前赛中、占 24h 量按链的累计算、流动性、距结算；点名补读读到了这个钱包自己的挂单
//   成交时多一行「另有挂单成交 $1,840，未计入」，S15）
//
//   🔗 链接段（多笔时 tx 指向首笔）
//
// 加粗的是第 1 行的金额和市场标题。全小单的链第 1 行用 🧩 和「拆单买入」，状态行末尾加「每笔都
// 低于 $10,000」；之后进来一笔过门槛的成交（锚点），图标换回 💰 或 🐳，那句去掉。
//
// 跟进（S12）：买入链上有卖出时，语境段多一行「已卖出 12%」。反手链（同一市场对立结果上新开的
// 买入链）的根消息第 1 行写「🟢反手买入」，状态行之后多一行「此前买入 Suns $211,140，已卖出 57%」
// （旧链在反手那一刻的样子）；单笔的反手也用这个样子，不和逐笔提醒一样。加码、撤退、清仓是对根
// 消息的回复，内容是那一刻的快照，发出后不再改：
//
//   🐳 🏆 🟢加码 +$152,640 · 累计 $211,140
//   Kings vs. Suns · Suns 均价 75.7¢
//   第 3 次出手 · 距首次提醒 26 分钟
//   投入 $211,140 → 若中净赚 $67,860（+32%）
//
//   🔗 🎯 信号卡 · 0x1234…abcd · 市场
//
//   🔴撤退 · 已卖出 $128,790，约占买入份额的 57%
//   Kings vs. Suns · Suns 卖出均价 81¢，买入均价 75.7¢
//   距首次提醒 3.2 小时
//
//   🔗 🎯 信号卡 · 0x1234…abcd · 市场
//
// 加号后面是读者上次收到通知以来新增的金额，均价和回报行按链的累计算；卖出链的加码写「🔴继续卖出」，
// 没有回报行。卖出份额到九成写「🔴清仓」，超过买入份额（钱包在链开始前就有持仓）写「已全部卖出」。
// 回复离末笔成交超过 60 秒、又读到了盘口时，链接段前面多一段现价（「成交于 N 前」加价格行，加码按
// 这一刻的均价比，撤退、清仓和继续卖出按卖出均价比买一价）；没读到就没有这一段。

/** 市场标题超过这么多字符时截断（根消息控制在 1,200 字符以内）。 */
export const ORDER_TITLE_MAX = 120;
/** 挂单成交（S15）不到这么多美元就不写那一行（四舍五入后会写成 $0）。 */
export const ORDER_MAKER_LINE_MIN_USD = 1;

/** 一条跟进链此刻的样子，根消息按它渲染。 */
export interface OrderChainView {
  rootId: number;
  /** 链的版本号：成交、锚点、收单都会让它加一。 */
  rev: number;
  /** 小写。 */
  wallet: string;
  asset: string;
  side: "BUY" | "SELL";
  conditionId: string;
  outcome: string;
  outcomeIndex: number;
  title: string;
  slug: string;
  eventSlug: string;
  /** 链上几次出手（几张合单）。 */
  orders: number;
  /** 计入主金额的成交笔数、金额、份额（链的同向累计）。 */
  fills: number;
  usd: number;
  shares: number;
  /** 链上首笔和末笔成交的时间。 */
  firstTs: number;
  lastTs: number;
  /** 首笔成交：单笔时就是那一笔；多笔时 tx 链接指向它，赛前赛中也按它判。 */
  first: { ts: number; size: number; price: number; tx: string };
  /** 链上还有没收单的合单。 */
  open: boolean;
  /** 链上没有一笔逐笔规则认可过的成交（全小单）。 */
  smallOnly: boolean;
  /** 计入主金额的每一笔（回报行用）。 */
  fillList: readonly { size: number; price: number }[];
  /** 买入链上卖出的累计（S12）；没有卖出是 0。 */
  exitUsd: number;
  exitShares: number;
  /** 反手链：旧链在反手那一刻的样子；不是反手链是 null。 */
  flip: OrderFlipInfo | null;
  /**
   * 点名补读（S15）读到的这个钱包自己的挂单成交（链上同向的合单），落库但不计入合计；没有是 0，
   * 不给也当 0。
   */
  makerUsd?: number;
}

/** 反手链的旧链（S12），取自新链首条事件（flip）的快照。 */
export interface OrderFlipInfo {
  /** 旧链的根编号。 */
  flipOf: number;
  outcome: string;
  /** 旧链的买入累计。 */
  usd: number;
  shares: number;
  exitShares: number;
}

/** 加码事件的快照（order_events 的 add 那一行）。 */
export interface OrderAddSnapshot {
  /** 这一刻链的同向累计。 */
  usd: number;
  /** 读者此前已知的累计；加号后面是两者之差。 */
  knownBefore: number;
  shares: number;
  /** 链上几次出手、几笔。 */
  orders: number;
  fills: number;
  /** 距首次提醒多少秒。 */
  sinceFirstSec: number;
}

/** 撤退、清仓事件的快照（order_events 的 exit 那一行）。 */
export interface OrderExitSnapshot {
  /** 50 撤退，90 清仓。 */
  level: number;
  exitUsd: number;
  exitShares: number;
  /** 买入的份额和金额（比例的分母、买入均价）。 */
  shares: number;
  usd: number;
  sinceFirstSec: number;
}

/** 排版要用、但得查库或上游的几样。 */
export interface OrderMessageExtras {
  smart?: SmartTagLabel | null;
  /** 钱包在 wallet_stats 里的那一行（名单内外都给，S4、S14）。 */
  walletRecord?: WalletRecordLabel | null;
  /** 📐 该钱包的 30 天信号战绩行。 */
  recordLine?: string;
  walletAgeDays?: number | null;
  /** 市场语境，金额按链的累计算；gamePhase 按首笔成交的时刻判。 */
  ctx?: TradeMarketContext | null;
  /** 回报行（只对买入）。 */
  ret?: BuyReturn | null;
  /** 发送时刻减末笔成交时间；只在发送时给，编辑时不给（编辑不提醒读者，这一行会过时）。 */
  lagSec?: number;
  /** 现价段的价格行（S13）；没给、没读到，或者市场已经关了，就没有价格行。 */
  quote?: QuoteFigures | null;
  /** 市场的手续费（「现在跟 $100」用）；null 是市场资料没查到。 */
  fees?: MarketFees | null;
  /** 市场已经关了（已结算或停止交易）：不写现价段。 */
  marketClosed?: boolean;
  publicUrl?: string;
  /** 逐笔规则的门槛，全小单那句「每笔都低于 $10,000」用。 */
  minUsd: number;
  /**
   * 「🧭 跟单参考」一行（Y21 T10，lib/followVerdict.ts 的 orderVerdictLine）：开关开着、这条链已经有结论时才有。
   * 首发时结论多半还没下，之后随下一次编辑补上；补不上就一直没有。
   */
  verdictLine?: string;
}

/**
 * 单笔合单：链上只有一张合单、一笔成交（买入链上的卖出合单不算）。它的消息和逐笔路径的大额提醒逐字
 * 相同；买入链上没有卖出时之后也不编辑（isStaticRoot）。
 */
export const isSingleFill = (v: OrderChainView): boolean =>
  v.orders === 1 && v.fills === 1;

/** 根消息上「已卖出 57%」那一行：只对买入链，没有卖出是 null。 */
export const rootSoldText = (v: OrderChainView): string | null =>
  v.side === "SELL" ? null : soldShareText(v.exitShares, v.shares);

/** 挂单成交那一行（S15）：「另有挂单成交 $1,840，未计入」；没有（不到 1 美元）是 null。 */
export function makerFillsText(
  v: Pick<OrderChainView, "makerUsd">,
  money: (n: number) => string = usd,
): string | null {
  const m = v.makerUsd ?? 0;
  return m >= ORDER_MAKER_LINE_MIN_USD
    ? `另有挂单成交 ${money(m)}，未计入`
    : null;
}

/**
 * 根消息定型、之后不编辑：单笔合单，买入链上也没有卖出，也没有补读到的挂单成交。单笔的买入链卖出
 * 以后，根消息多一行「已卖出 57%」（S12）；补读到挂单成交以后多一行「另有挂单成交」（S15），都和多笔
 * 的一样照常编辑。
 */
export const isStaticRoot = (v: OrderChainView): boolean =>
  isSingleFill(v) && rootSoldText(v) == null && makerFillsText(v) == null;

/**
 * 卖出占买入份额的比例那句：「已卖出 57%」，超过买入份额写「已全部卖出」；没有卖出是 null。百分比
 * 往下取整（89.6% 写 89%，不写成清仓那一级的 90%）。
 */
export function soldShareText(
  exitShares: number,
  boughtShares: number,
): string | null {
  if (!(exitShares > 0) || !(boughtShares > 0)) return null;
  const ratio = exitShares / boughtShares;
  if (ratio > 1 + 1e-9) return "已全部卖出";
  return `已卖出 ${Math.floor(ratio * 100 + 1e-6)}%`;
}

/** 距首次提醒多久：不到一分钟写「42 秒」，之后沿用 durText（「26 分钟」「3.2 小时」）。 */
export function sinceFirstText(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  return s < 60 ? `${s} 秒` : durText(s);
}

/** 反手链的那一行：「此前买入 Suns $211,140，已卖出 57%」。 */
export function flipPrevLine(
  f: OrderFlipInfo,
  money: (n: number) => string = usd,
  label: (s: string) => string = esc,
): string {
  const sold = soldShareText(f.exitShares, f.shares);
  const outcome = f.outcome ? `${label(f.outcome)} ` : "";
  return `此前买入 ${outcome}${money(f.usd)}${sold ? `，${sold}` : ""}`;
}

/** 链的首笔成交，按逐笔路径的成交形状给出（单笔文案和链接段用）。 */
export function firstFillTrade(v: OrderChainView): Trade {
  return {
    proxyWallet: v.wallet,
    side: v.side,
    asset: v.asset,
    conditionId: v.conditionId,
    size: v.first.size,
    price: v.first.price,
    timestamp: v.first.ts,
    title: v.title,
    slug: v.slug,
    eventSlug: v.eventSlug,
    outcome: v.outcome,
    outcomeIndex: v.outcomeIndex,
    transactionHash: v.first.tx,
  };
}

/** 合单的时长：0 秒写「同一秒」，不到一分钟写「42 秒」，不到一小时写「3 分 5 秒」，更长沿用 durText。 */
export function orderDurText(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  if (s === 0) return "同一秒";
  if (s < 60) return `${s} 秒`;
  if (s < 3600) {
    const m = Math.floor(s / 60);
    const r = s % 60;
    return r === 0 ? `${m} 分` : `${m} 分 ${r} 秒`;
  }
  return durText(s);
}

const clip = (s: string, max: number): string => {
  const chars = Array.from(s);
  return chars.length > max ? `${chars.slice(0, max - 1).join("")}…` : s;
};

/**
 * 状态行：「4 笔 · 42 秒 · 已收单」，链上不止一张时「3 次出手 · 9 笔 · …」。money 写全小单那句的
 * 门槛，默认是 Telegram 的写法（$10,000），Discord 传自己的（$10K）。
 */
export function orderStateLine(
  v: OrderChainView,
  minUsd: number,
  money: (n: number) => string = usd,
): string {
  const parts: string[] = [];
  if (v.orders > 1) parts.push(`${v.orders} 次出手`);
  parts.push(`${v.fills} 笔`);
  parts.push(orderDurText(v.lastTs - v.firstTs));
  parts.push(v.open ? "进行中" : "已收单");
  if (v.smallOnly) parts.push(`每笔都低于 ${money(minUsd)}`);
  return parts.join(" · ");
}

/** 现价段的价格行：市场已经关了、没读到的都是空的。 */
const priceLines = (
  x: Pick<OrderMessageExtras, "quote" | "marketClosed">,
): string[] => (x.marketClosed ? [] : quoteLines(x.quote));

/**
 * 回复的现价段：读到了才有，「成交于 N 前」在最前面（回复都是发送，lagSec 由调用方给）。
 */
function replyPriceBlock(
  x: Pick<OrderMessageExtras, "quote" | "marketClosed" | "lagSec">,
): string | null {
  const lines = priceLines(x);
  if (lines.length === 0) return null;
  const lag = x.lagSec == null ? null : formatLagLine(x.lagSec);
  return [...(lag ? [lag] : []), ...lines].join("\n");
}

/** 一条链的根消息（Telegram HTML）。 */
export function formatOrderRoot(
  v: OrderChainView,
  x: OrderMessageExtras,
): string {
  const t = firstFillTrade(v);
  const sold = rootSoldText(v);
  const maker = makerFillsText(v);
  if (isSingleFill(v) && !v.flip) {
    // 补读到挂单成交、卖出以后，语境段末尾多一行「另有挂单成交」「已卖出 57%」，和多笔的根消息同一个
    // 位置。
    const notes = [maker, sold].filter((s): s is string => s != null);
    return formatLargeTradeAlert(t, x.smart, x.ctx, {
      publicUrl: x.publicUrl,
      recordLine: x.recordLine,
      ret: x.ret,
      lagSec: x.lagSec,
      walletRecord: x.walletRecord,
      walletAgeDays: x.walletAgeDays,
      burstNote: notes.length > 0 ? notes.join("\n") : undefined,
      quoteLines: priceLines(x),
      verdictLine: x.verdictLine,
    });
  }

  const tag = formatSmartTag(x.smart, x.walletRecord);
  const icon = v.smallOnly ? "🧩" : v.usd >= WHALE_TIER_USD ? "🐳" : "💰";
  const sell = v.side === "SELL";
  const side = v.flip
    ? v.smallOnly
      ? "🟢反手拆单买入"
      : "🟢反手买入"
    : v.smallOnly
      ? sell
        ? "🔴拆单卖出"
        : "🟢拆单买入"
      : sell
        ? "🔴卖出"
        : "🟢买入";
  // 多笔写均价，单笔（只有反手链会走到这里）写「@ 成交价」。
  const avg =
    v.fills === 1
      ? ` @ ${cents(v.first.price)}`
      : v.shares > 0
        ? ` 均价 ${cents(v.usd / v.shares)}`
        : "";
  const blocks: string[] = [];

  const head = [
    `${icon} ${tag ? "🏆 " : ""}${side} <b>${usd(v.usd)}</b> · ${esc(v.outcome)}${avg}`,
    `<b>${esc(clip(v.title, ORDER_TITLE_MAX))}</b>`,
  ];
  if (!isSingleFill(v)) head.push(orderStateLine(v, x.minUsd));
  if (v.flip) head.push(flipPrevLine(v.flip));
  if (x.ret && !sell) head.push(formatReturnLine(x.ret));
  blocks.push(head.join("\n"));

  // 资质段的顺序固定：聪明钱标签、战绩行、新钱包行、名单外钱包的战绩行、做市嫌疑行（同逐笔路径）。
  const cred: string[] = [];
  if (tag) cred.push(tag);
  if (x.recordLine) cred.push(x.recordLine);
  const newWallet = formatNewWalletLine(x.walletAgeDays);
  if (newWallet) cred.push(newWallet);
  cred.push(...walletQualityLines(x.walletRecord, x.smart != null));
  if (cred.length > 0) blocks.push(cred.join("\n"));

  // 现价段：「成交于 N 前」（只在发送时）和价格行（S13）。
  const lagLine = x.lagSec == null ? null : formatLagLine(x.lagSec);
  const price = [
    ...(lagLine ? [lagLine] : []),
    ...priceLines(x),
    ...(x.verdictLine ? [x.verdictLine] : []),
  ];
  if (price.length > 0) blocks.push(price.join("\n"));

  const context: string[] = [];
  const phaseLine = gamePhaseLine(x.ctx?.gamePhase, v.first.ts);
  if (phaseLine) context.push(phaseLine);
  const ctxLine = formatMarketCtxLine(x.ctx);
  if (ctxLine) context.push(ctxLine);
  if (maker) context.push(maker);
  if (sold) context.push(sold);
  if (context.length > 0) blocks.push(context.join("\n"));

  blocks.push(linksLine(t, x.publicUrl));
  return blocks.join("\n\n");
}

// 回复的第 1 行图标：按这一刻的累计定，全小单的链用 🧩，聪明钱加 🏆。
function replyIcon(
  v: OrderChainView,
  cumUsd: number,
  x: OrderMessageExtras,
): string {
  const icon = v.smallOnly ? "🧩" : cumUsd >= WHALE_TIER_USD ? "🐳" : "💰";
  return `${icon} ${formatSmartTag(x.smart, x.walletRecord) ? "🏆 " : ""}`;
}

/**
 * 「加码」回复（Telegram HTML）。e 是事件的快照；ret 是按这一刻链上的成交算的回报（只对买入）。
 * 卖出链写「🔴继续卖出」。
 */
export function formatOrderAdd(
  v: OrderChainView,
  e: OrderAddSnapshot,
  x: OrderMessageExtras,
): string {
  const sell = v.side === "SELL";
  const plus = Math.max(0, e.usd - e.knownBefore);
  const avg = e.shares > 0 ? ` 均价 ${cents(e.usd / e.shares)}` : "";
  const head = [
    `${replyIcon(v, e.usd, x)}${sell ? "🔴继续卖出" : "🟢加码"} <b>+${usd(plus)}</b> · 累计 ${usd(e.usd)}`,
    `<b>${esc(clip(v.title, ORDER_TITLE_MAX))}</b> · ${esc(v.outcome)}${avg}`,
    `${e.orders > 1 ? `第 ${e.orders} 次出手` : `${e.fills} 笔`} · 距首次提醒 ${sinceFirstText(e.sinceFirstSec)}`,
  ];
  if (x.ret && !sell) head.push(formatReturnLine(x.ret));
  const price = replyPriceBlock(x);
  return [
    head.join("\n"),
    ...(price ? [price] : []),
    linksLine(firstFillTrade(v), x.publicUrl, false),
  ].join("\n\n");
}

/** 撤退、清仓那句：「🔴撤退 · 已卖出 $128,790，约占买入份额的 57%」。 */
export function exitHeadText(
  e: OrderExitSnapshot,
  money: (n: number) => string,
): { label: string; amount: string; share: string | null } {
  const label = e.level >= 90 ? "清仓" : "撤退";
  const ratio = e.shares > 0 ? e.exitShares / e.shares : null;
  if (ratio != null && ratio > 1 + 1e-9) {
    return { label, amount: `已全部卖出 ${money(e.exitUsd)}`, share: null };
  }
  return {
    label,
    amount: `已卖出 ${money(e.exitUsd)}`,
    share:
      ratio == null
        ? null
        : `约占买入份额的 ${Math.floor(ratio * 100 + 1e-6)}%`,
  };
}

/** 「撤退」「清仓」回复（Telegram HTML）；现价段按卖出均价比买一价。 */
export function formatOrderExit(
  v: OrderChainView,
  e: OrderExitSnapshot,
  x: Pick<
    OrderMessageExtras,
    "publicUrl" | "quote" | "marketClosed" | "lagSec"
  >,
): string {
  const h = exitHeadText(e, usd);
  const amount = h.amount.replace(/\$[\d,.]+$/, (m) => `<b>${m}</b>`);
  const sellAvg =
    e.exitShares > 0 ? `卖出均价 ${cents(e.exitUsd / e.exitShares)}` : null;
  const buyAvg = e.shares > 0 ? `买入均价 ${cents(e.usd / e.shares)}` : null;
  const avgs = [sellAvg, buyAvg].filter(Boolean).join("，");
  const head = [
    `🔴${h.label} · ${amount}${h.share ? `，${h.share}` : ""}`,
    `<b>${esc(clip(v.title, ORDER_TITLE_MAX))}</b> · ${esc(v.outcome)}${avgs ? ` ${avgs}` : ""}`,
    `距首次提醒 ${sinceFirstText(e.sinceFirstSec)}`,
  ];
  const price = replyPriceBlock(x);
  return [
    head.join("\n"),
    ...(price ? [price] : []),
    linksLine(firstFillTrade(v), x.publicUrl, false),
  ].join("\n\n");
}

/** 消息正文的哈希（各出口都按不带「成交于」的那个样子记），内容没变就不调编辑接口。 */
export const renderedHash = (text: string): string =>
  createHash("sha256").update(text).digest("hex").slice(0, 16);

/** 一轮里超出首发预算的合单合成一条：「📦 本轮另有 3 张合单 ≥$10,000，最大 $84,000（标题），明细已全部入库」。 */
export function formatOrderFold(
  folded: readonly { usd: number; title: string }[],
  minUsd: number,
): string {
  const top = folded.reduce((a, b) => (b.usd > a.usd ? b : a));
  return `📦 本轮另有 ${folded.length} 张合单 ≥${usd(minUsd)}，最大 ${usd(top.usd)}（${esc(clip(top.title, ORDER_TITLE_MAX))}），明细已全部入库`;
}

/**
 * 同事件合并（S30，P28）的根消息：同一钱包几秒内在同一事件里买入的几张首发合成一条。标题写钱包和事件，
 * 下面每个盘口一行（结果、市场、金额、均价、状态）；合计只写金额，不写合计的均价（不同盘口的价格不能
 * 加权）。资质段取第一条链的（同一个钱包）；没有价格段和市场语境（几个市场各不相同），链接取第一条链的
 * 首笔。legs 按合进来的先后，第一条是消息原本属于的那条链。
 */
export function formatOrderMerged(
  legs: readonly OrderChainView[],
  x: OrderMessageExtras,
  eventTitle: string | null,
): string {
  const lead = legs[0];
  const total = legs.reduce((s, v) => s + v.usd, 0);
  const tag = formatSmartTag(x.smart, x.walletRecord);
  const icon = total >= WHALE_TIER_USD ? "🐳" : "💰";
  const open = legs.some((v) => v.open);
  const head = [
    `${icon} ${tag ? "🏆 " : ""}🟢同事件买入 <b>${usd(total)}</b> · ${legs.length} 个盘口 · ${open ? "进行中" : "已收单"}`,
    `<b>${esc(clip(eventTitle || lead.title, ORDER_TITLE_MAX))}</b>`,
  ];
  const lines = legs.map((v) => {
    const avg =
      v.fills === 1
        ? ` @ ${cents(v.first.price)}`
        : v.shares > 0
          ? ` 均价 ${cents(v.usd / v.shares)}`
          : "";
    const state = isSingleFill(v)
      ? ""
      : ` · ${v.fills} 笔${v.open ? " · 进行中" : ""}`;
    return `• ${esc(v.outcome)} · ${esc(clip(v.title, ORDER_TITLE_MAX))} · <b>${usd(v.usd)}</b>${avg}${state}`;
  });
  const blocks = [head.join("\n"), lines.join("\n")];
  const cred: string[] = [];
  if (tag) cred.push(tag);
  if (x.recordLine) cred.push(x.recordLine);
  const newWallet = formatNewWalletLine(x.walletAgeDays);
  if (newWallet) cred.push(newWallet);
  cred.push(...walletQualityLines(x.walletRecord, x.smart != null));
  if (cred.length > 0) blocks.push(cred.join("\n"));
  blocks.push(linksLine(firstFillTrade(lead), x.publicUrl));
  return blocks.join("\n\n");
}
