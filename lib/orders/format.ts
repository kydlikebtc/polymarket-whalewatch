import { createHash } from "crypto";
import {
  formatLagLine,
  formatLargeTradeAlert,
  formatMarketCtxLine,
  formatNewWalletLine,
  formatReturnLine,
  formatSmartTag,
  linksLine,
  WHALE_TIER_USD,
  type BuyReturn,
  type SmartTagLabel,
  type WalletRecordLabel,
} from "../alert";
import type { TradeMarketContext } from "../gamma";
import { gamePhaseLine } from "../gamePhase";
import { cents, durText, esc, usd } from "../tgFormat";
import type { Trade } from "../types";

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
//   资质段（聪明钱标签、📐 战绩行、🆕 新钱包行）
//
//   成交于 3 分钟前（只在发送时、离末笔成交超过 60 秒才有）
//
//   语境段（赛前赛中、占 24h 量按链的累计算、流动性、距结算）
//
//   🔗 链接段（多笔时 tx 指向首笔）
//
// 加粗的是第 1 行的金额和市场标题。全小单的链第 1 行用 🧩 和「拆单买入」，状态行末尾加「每笔都
// 低于 $10,000」；之后进来一笔过门槛的成交（锚点），图标换回 💰 或 🐳，那句去掉。

/** 市场标题超过这么多字符时截断（根消息控制在 1,200 字符以内）。 */
export const ORDER_TITLE_MAX = 120;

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
}

/** 排版要用、但得查库或上游的几样。 */
export interface OrderMessageExtras {
  smart?: SmartTagLabel | null;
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
  publicUrl?: string;
  /** 逐笔规则的门槛，全小单那句「每笔都低于 $10,000」用。 */
  minUsd: number;
}

/** 单笔合单：链上只有一张合单、一笔成交。它的消息和逐笔路径的大额提醒逐字相同，之后也不编辑。 */
export const isSingleFill = (v: OrderChainView): boolean =>
  v.orders === 1 && v.fills === 1;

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

/** 一条链的根消息（Telegram HTML）。 */
export function formatOrderRoot(
  v: OrderChainView,
  x: OrderMessageExtras,
): string {
  const t = firstFillTrade(v);
  if (isSingleFill(v)) {
    return formatLargeTradeAlert(t, x.smart, x.ctx, {
      publicUrl: x.publicUrl,
      recordLine: x.recordLine,
      ret: x.ret,
      lagSec: x.lagSec,
      walletRecord: x.walletRecord,
      walletAgeDays: x.walletAgeDays,
    });
  }

  const tag = formatSmartTag(x.smart, x.walletRecord);
  const icon = v.smallOnly ? "🧩" : v.usd >= WHALE_TIER_USD ? "🐳" : "💰";
  const sell = v.side === "SELL";
  const side = v.smallOnly
    ? sell
      ? "🔴拆单卖出"
      : "🟢拆单买入"
    : sell
      ? "🔴卖出"
      : "🟢买入";
  const avg = v.shares > 0 ? ` 均价 ${cents(v.usd / v.shares)}` : "";
  const blocks: string[] = [];

  const head = [
    `${icon} ${tag ? "🏆 " : ""}${side} <b>${usd(v.usd)}</b> · ${esc(v.outcome)}${avg}`,
    `<b>${esc(clip(v.title, ORDER_TITLE_MAX))}</b>`,
    orderStateLine(v, x.minUsd),
  ];
  if (x.ret && !sell) head.push(formatReturnLine(x.ret));
  blocks.push(head.join("\n"));

  // 资质段的顺序固定：聪明钱标签、战绩行、新钱包行（同逐笔路径）。
  const cred: string[] = [];
  if (tag) cred.push(tag);
  if (x.recordLine) cred.push(x.recordLine);
  const newWallet = formatNewWalletLine(x.walletAgeDays);
  if (newWallet) cred.push(newWallet);
  if (cred.length > 0) blocks.push(cred.join("\n"));

  // 现价段的位置：这一版只有「成交于 N 前」。
  const lagLine = x.lagSec == null ? null : formatLagLine(x.lagSec);
  if (lagLine) blocks.push(lagLine);

  const context: string[] = [];
  const phaseLine = gamePhaseLine(x.ctx?.gamePhase, v.first.ts);
  if (phaseLine) context.push(phaseLine);
  const ctxLine = formatMarketCtxLine(x.ctx);
  if (ctxLine) context.push(ctxLine);
  if (context.length > 0) blocks.push(context.join("\n"));

  blocks.push(linksLine(t, x.publicUrl));
  return blocks.join("\n\n");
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
