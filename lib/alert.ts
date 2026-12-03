import type { Trade } from "./types";
import type { TradeMarketContext } from "./gamma";
import { gamePhaseLine } from "./gamePhase";
import { notionalUsd } from "./trades";
import {
  cents,
  durText,
  esc,
  short,
  urlSeg,
  usd,
  usdCompact,
} from "./tgFormat";

// FIXED notional tier for the leading emoji: the first character of the
// message must encode trade SIZE, not configuration. (The old `tier` param
// leaked conditions.minUsd here — minUsd=$10k showed 💰 for a $500k fill,
// minUsd≥$50k made everything 🐳.) Matches the dashboard's 🐳 cutoff
// (app/trades/page.tsx / app/alerts/page.tsx) and the glossary entry.
export const WHALE_TIER_USD = 50_000;

// The slice of a smart-wallet tag the alert label renders. Structurally
// satisfied by smartWallets.SmartTag; winRate/netPnl optional so legacy
// score-only callers/tests still typecheck. Values may be null — each null
// segment is simply omitted from the label.
export interface SmartTagLabel {
  score: number | null;
  winRate?: number | null;
  netPnl?: number | null; // net P/L (realized + unrealized)
}

// Standalone credentials line: "🏆 聪明钱 72分 · 胜率68% · 盈$1.2M" (null
// segments omitted — an all-null tag degrades to the bare "🏆 聪明钱"). Used
// as its own message line; the headline carries only a compact 🏆 marker so
// the decision head stays scannable.
export function formatSmartTag(
  smart: SmartTagLabel | null | undefined,
): string {
  if (!smart) return "";
  const parts: string[] = [];
  if (smart.score != null) parts.push(`${Math.round(smart.score)}分`);
  if (smart.winRate != null)
    parts.push(`胜率${Math.round(smart.winRate * 100)}%`);
  if (smart.netPnl != null) {
    parts.push(
      smart.netPnl < 0
        ? `亏${usdCompact(-smart.netPnl)}`
        : `盈${usdCompact(smart.netPnl)}`,
    );
  }
  return parts.length > 0 ? `🏆 聪明钱 ${parts.join(" · ")}` : "🏆 聪明钱";
}

// "占24h量 18% · 流动性 $229,073 · 距结算 5h" — whichever parts are known.
// Returns null when the context carries nothing displayable.
export function formatMarketCtxLine(
  ctx: TradeMarketContext | null | undefined,
): string | null {
  if (!ctx) return null;
  const parts: string[] = [];
  if (ctx.impact24h != null) {
    const pct = ctx.impact24h * 100;
    parts.push(`占24h量 ${pct >= 10 ? pct.toFixed(0) : pct.toFixed(1)}%`);
  }
  if (ctx.liquidity != null) parts.push(`流动性 ${usdCompact(ctx.liquidity)}`);
  if (ctx.hoursToEnd != null) {
    parts.push(
      ctx.hoursToEnd < 48
        ? `距结算 ${Math.round(ctx.hoursToEnd)}h`
        : `距结算 ${Math.round(ctx.hoursToEnd / 24)}天`,
    );
  }
  return parts.length > 0 ? parts.join(" · ") : null;
}

// S1 同轮合计：同一轮抓到的、同一钱包同一结果同一方向的几笔成交合成一条推送。
// 标题行写合计金额、均价（合计金额 ÷ 合计份额）和笔数，图标按合计判断。
export interface TradeGroupTotals {
  fills: number; // 笔数；不到 2 笔时标题行和单笔完全一样
  usd: number; // 合计金额（各笔 size × price 之和）
  shares: number; // 合计份额
}

// Sectioned layout, same principles as the bot's 🎯 card (blank lines are
// Telegram's only grouping primitive; one fact per line; bold anchors):
//   block 1  decision head + title (lock-screen preview reads line 1 alone)
//   block 2  smart credentials + the wallet's 📐 track record (when either)
//   block 3  market context + operational notes (burst folding)
//   block 4  🔗 links — signal card + dossier deep links when a public
//            deployment URL is configured, polymarket profile as fallback
// With `opts.group` (S1, two fills or more) `t` is the group's FIRST fill: its
// timestamp judges 赛前/赛中 and its tx is the one linked; the head carries
// the group's total, average price and fill count instead of one fill's.
export function formatLargeTradeAlert(
  t: Trade,
  smart?: SmartTagLabel | null,
  ctx?: TradeMarketContext | null,
  opts: {
    publicUrl?: string;
    recordLine?: string;
    burstNote?: string;
    group?: TradeGroupTotals;
  } = {},
): string {
  const group =
    opts.group && opts.group.fills > 1 && opts.group.shares > 0
      ? opts.group
      : null;
  const n = group ? group.usd : notionalUsd(t);
  const tag = formatSmartTag(smart);
  const whale = n >= WHALE_TIER_USD ? "🐳" : "💰";
  const side = t.side === "SELL" ? "🔴卖出" : "🟢买入";
  const price = group
    ? `均价 ${cents(group.usd / group.shares)} · ${group.fills} 笔`
    : `@ ${cents(t.price)}`;
  const blocks: string[] = [];

  blocks.push(
    `${whale} ${tag ? "🏆 " : ""}${side} <b>${usd(n)}</b> · ${esc(t.outcome)} ${price}\n` +
      `<b>${esc(t.title)}</b>`,
  );

  const cred: string[] = [];
  if (tag) cred.push(tag);
  if (opts.recordLine) cred.push(opts.recordLine);
  if (cred.length > 0) blocks.push(cred.join("\n"));

  const context: string[] = [];
  // 体育相位(U13)单独一行、排在市场数字前:「赛前 / 赛中」是读这笔钱的第一层语境,
  // 和「占 24h 量」挤在一行会被读成又一个百分比。按成交时刻判,不是推送时刻。
  const phaseLine = gamePhaseLine(ctx?.gamePhase, t.timestamp);
  if (phaseLine) context.push(phaseLine);
  const ctxLine = formatMarketCtxLine(ctx);
  if (ctxLine) context.push(ctxLine);
  if (opts.burstNote) context.push(opts.burstNote);
  if (context.length > 0) blocks.push(context.join("\n"));

  blocks.push(linksLine(t, opts.publicUrl));

  return blocks.join("\n\n");
}

// 🔗 links block shared by the large-trade push and the 加码 push: signal card
// (public deployment only), wallet, market, tx of the given fill.
function linksLine(t: Trade, publicUrl?: string): string {
  const walletHref = publicUrl
    ? `${publicUrl}/wallet/${urlSeg(t.proxyWallet.toLowerCase())}`
    : `https://polymarket.com/profile/${urlSeg(t.proxyWallet)}`;
  const links: string[] = [];
  if (publicUrl) {
    links.push(
      `<a href="${publicUrl}/market/${urlSeg(t.conditionId)}">🎯 信号卡</a>`,
    );
  }
  links.push(`<a href="${walletHref}">${short(t.proxyWallet)}</a>`);
  links.push(
    `<a href="https://polymarket.com/event/${urlSeg(t.eventSlug)}">市场</a>`,
  );
  links.push(
    `<a href="https://polygonscan.com/tx/${urlSeg(t.transactionHash)}">tx</a>`,
  );
  return `🔗 ${links.join(" · ")}`;
}

// S2 冷却期内的加码：一组成交被冷却压住、但同键（钱包、结果代币、方向）近几小时的
// 累计跨过了下一档时，补发的一条独立消息。这时还没有消息编号，不能回复。
export interface AddAlertInput {
  t: Trade; // 本轮这一组的首笔：市场、结果、方向、钱包和 tx 链接都取它
  addUsd: number; // 加号后面的数：本轮这一组的合计
  cumUsd: number; // 同键窗口内的账本行加上这一组
  cumShares: number; // cumUsd 对应的份额，均价 = cumUsd ÷ cumShares
  sincePrevSec: number; // 这一组的首笔离同键上一笔多久
  windowHours: number; // 「近 N 小时累计」的 N
  smart: boolean; // 聪明钱加 🏆
}

//   🐳 🏆 🟢加码 +$143,640 · 近 6 小时累计 $202,140
//   Kings vs. Suns · Suns 均价 75.7¢
//   距上一笔 26 分钟
//
//   🔗 🎯 信号卡 · 0x1234…abcd · 市场 · tx
// 卖出的组第 1 行写「🔴继续卖出」。图标和均价都按累计算；加粗的是加号金额和市场标题。
export function formatAddAlert(
  a: AddAlertInput,
  opts: { publicUrl?: string } = {},
): string {
  const whale = a.cumUsd >= WHALE_TIER_USD ? "🐳" : "💰";
  const side = a.t.side === "SELL" ? "🔴继续卖出" : "🟢加码";
  const avg =
    a.cumShares > 0
      ? ` · ${esc(a.t.outcome)} 均价 ${cents(a.cumUsd / a.cumShares)}`
      : "";
  const head =
    `${whale} ${a.smart ? "🏆 " : ""}${side} <b>+${usd(a.addUsd)}</b> · 近 ${a.windowHours} 小时累计 ${usd(a.cumUsd)}\n` +
    `<b>${esc(a.t.title)}</b>${avg}\n` +
    `距上一笔 ${durText(a.sincePrevSec)}`;
  return [head, linksLine(a.t, opts.publicUrl)].join("\n\n");
}
