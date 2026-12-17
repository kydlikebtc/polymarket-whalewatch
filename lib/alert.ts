import type { Trade } from "./types";
import type { MarketMeta, TradeMarketContext } from "./gamma";
import { takerFeeUsd } from "./fees";
import { gamePhaseLine } from "./gamePhase";
import { notionalUsd } from "./trades";
import {
  cents,
  durText,
  esc,
  escAttr,
  short,
  urlSeg,
  usd,
  usdCompact,
} from "./tgFormat";
import { marketUrl, profileUrl } from "./polymarketLinks";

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

// S4 胜率带场数：钱包在 wallet_stats 里的那一行（推送路径只读库，不调上游）。
// 胜率和场数必须来自同一行：名单里的胜率是另一次计算的结果，和这一行的场数
// 拼在一起会对不上。
export interface WalletRecordLabel {
  winRate: number | null; // 已结算市场里赢的比例；截断、没有结算或做市钱包时为 null
  settledCount: number; // 已结算场数
  truncated: boolean; // 战绩读到上限被截断：胜率不可算
  isMarketMaker: boolean; // 做过的市场数达到做市线：这一行不给胜率
  // S14 名单外钱包的质量行：净盈亏（wallet_stats.realized_pnl，存的是 trade_pnl，和聪明钱标签
  // 的盈亏同一个口径）和做过的市场数。缺席或 null 是不知道，那一段不写。
  netPnl?: number | null;
  marketsTraded?: number | null;
}

// 不少于这么多场才写胜率，否则写「胜率样本不足（3 场）」。
export const MIN_SETTLED_FOR_WIN_RATE = 5;

// 用「 · 」把几段连起来；前一段以全角括号收尾时省掉点前的空格，
// 「胜率68%（41 场）· 盈$1.2M」。
function joinDots(parts: readonly string[]): string {
  let out = "";
  for (const p of parts) {
    out += out === "" ? p : (out.endsWith("）") ? "· " : " · ") + p;
  }
  return out;
}

// 标签里胜率那一段。有这一行时只用它：截断写「已结算 1,000+ 场」，不足 5 场写
// 「胜率样本不足（3 场）」，否则「胜率68%（41 场）」。没有这一行（或这一行是
// 做市钱包、截断却没有场数这类不给胜率的情况）时和改动前一样，只写名单里的胜率。
function winRateSegment(
  smart: SmartTagLabel,
  record: WalletRecordLabel | null | undefined,
): string | null {
  if (record && !record.isMarketMaker) {
    const n = record.settledCount;
    if (record.truncated) {
      if (n > 0) return `已结算 ${n.toLocaleString("en-US")}+ 场`;
    } else if (n < MIN_SETTLED_FOR_WIN_RATE) {
      return `胜率样本不足（${n} 场）`;
    } else if (record.winRate != null) {
      return `胜率${Math.round(record.winRate * 100)}%（${n.toLocaleString("en-US")} 场）`;
    }
  }
  return smart.winRate != null
    ? `胜率${Math.round(smart.winRate * 100)}%`
    : null;
}

// Standalone credentials line: "🏆 聪明钱 72分 · 胜率68% · 盈$1.2M" (null
// segments omitted — an all-null tag degrades to the bare "🏆 聪明钱"). Used
// as its own message line; the headline carries only a compact 🏆 marker so
// the decision head stays scannable. With the wallet's wallet_stats row (S4)
// the win rate carries its sample: "胜率68%（41 场）".
export function formatSmartTag(
  smart: SmartTagLabel | null | undefined,
  record?: WalletRecordLabel | null,
): string {
  if (!smart) return "";
  const parts: string[] = [];
  if (smart.score != null) parts.push(`${Math.round(smart.score)}分`);
  const win = winRateSegment(smart, record);
  if (win) parts.push(win);
  if (smart.netPnl != null) {
    parts.push(
      smart.netPnl < 0
        ? `亏${usdCompact(-smart.netPnl)}`
        : `盈${usdCompact(smart.netPnl)}`,
    );
  }
  return parts.length > 0 ? `🏆 聪明钱 ${joinDots(parts)}` : "🏆 聪明钱";
}

// S14 名单外钱包的战绩行里胜率那一段：做市钱包没有这一段；截断写「已结算 1,000+ 场」（读到的场数
// 加「+」），不足 5 场写「胜率样本不足（3 场）」，否则「胜率 64%（36 场）」。和聪明钱标签同一套
// 规则，写法照规格带空格。
function walletRecordWinSegment(r: WalletRecordLabel): string | null {
  if (r.isMarketMaker) return null;
  const n = r.settledCount;
  if (r.truncated)
    return n > 0 ? `已结算 ${n.toLocaleString("en-US")}+ 场` : null;
  if (n < MIN_SETTLED_FOR_WIN_RATE) return `胜率样本不足（${n} 场）`;
  return r.winRate != null
    ? `胜率 ${Math.round(r.winRate * 100)}%（${n.toLocaleString("en-US")} 场）`
    : null;
}

// 名单外钱包战绩行的盈亏金额，照规格带一位小数：「$32.7K」「$1.2M」（聪明钱标签的 usdCompact 把 K
// 取整，这一行写的是一个钱包的总盈亏，取整太粗）。正负由前面的「盈」「亏」写出。分界取会进位的那一
// 点：$999.5 起写「$1K」，$999,950 起写「$1M」，不会写出「$1000」「$1000K」。
function pnlAmount(n: number): string {
  const abs = Math.abs(n);
  const one = (x: number) => x.toFixed(1).replace(/\.0$/, "");
  if (abs >= 999_950) return `$${one(abs / 1_000_000)}M`;
  if (abs >= 999.5) return `$${one(abs / 1_000)}K`;
  return `$${Math.round(abs)}`;
}

/**
 * 名单外钱包的战绩行（S14）：「钱包战绩 · 胜率 64%（36 场）· 盈 $32.7K」。胜率和场数、盈亏都取
 * wallet_stats 同一行；没有这一行、或者胜率和盈亏两段都没有时返回 null（不写「未知」）。
 */
export function formatWalletRecordLine(
  record: WalletRecordLabel | null | undefined,
): string | null {
  if (!record) return null;
  const parts: string[] = [];
  const win = walletRecordWinSegment(record);
  if (win) parts.push(win);
  const pnl = record.netPnl;
  if (pnl != null && Number.isFinite(pnl)) {
    parts.push(`${pnl < 0 ? "亏" : "盈"} ${pnlAmount(pnl)}`);
  }
  return parts.length > 0 ? joinDots(["钱包战绩", ...parts]) : null;
}

/**
 * 做市嫌疑行（S14）：「做过 1,240 个市场，疑似做市」。只在这一行标了做市（做过的市场数达到
 * walletStats 的 MARKET_MAKER_MIN_MARKETS，1,000）并且有市场数时写。
 */
export function formatMarketMakerLine(
  record: WalletRecordLabel | null | undefined,
): string | null {
  const n = record?.marketsTraded;
  if (!record?.isMarketMaker || n == null || !Number.isFinite(n)) return null;
  return `做过 ${Math.round(n).toLocaleString("en-US")} 个市场，疑似做市`;
}

/**
 * 资质段末尾的两行（S14），排在新钱包行后面：名单外钱包的战绩行（名单内的钱包不写，聪明钱标签里
 * 已经有胜率和盈利）、做市嫌疑行（名单内外都写）。
 */
export function walletQualityLines(
  record: WalletRecordLabel | null | undefined,
  onList: boolean,
): string[] {
  const lines: string[] = [];
  const recordLine = onList ? null : formatWalletRecordLine(record);
  if (recordLine) lines.push(recordLine);
  const mm = formatMarketMakerLine(record);
  if (mm) lines.push(mm);
  return lines;
}

// S5 新钱包：首笔成交不超过这么多天，资质段里多一行。
export const NEW_WALLET_MAX_DAYS = 30;

// 「🆕 新钱包 · 首笔成交 3 天前」；超过 30 天、查不到（null）或者没查到（undefined）
// 时返回 null。不到一天写小时或分钟（沿用 durText）。
export function formatNewWalletLine(
  ageDays: number | null | undefined,
): string | null {
  if (ageDays == null || !Number.isFinite(ageDays)) return null;
  if (ageDays > NEW_WALLET_MAX_DAYS) return null;
  const d = Math.max(0, ageDays);
  const ago = d >= 1 ? `${Math.floor(d)} 天` : durText(d * 86_400);
  return `🆕 新钱包 · 首笔成交 ${ago}前`;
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

// S3 回报换算。一份结果代币命中时兑付 1 美元，所以若中净赚不需要外部数据：
//   投入 = 各笔成交金额之和，份额 = 各笔份额之和
//   手续费 = 各笔按 takerFeeUsd 算出的吃单手续费之和
//   净赚 = 份额 − 投入 − 手续费，净回报率 = 净赚 ÷ 投入
// 逐笔提醒（同轮合计按整组算）、之后的合单消息和「现在跟 $100」共用 buyReturn。
// 只对买入有意义：卖出赚多少取决于当初的买入成本，这里不知道。
export interface BuyReturn {
  costUsd: number; // 投入
  netUsd: number; // 若中净赚
  // 手续费算进去了没有。false：市场收手续费但费率表取不到（或者是没见过的形状），
  // 或者市场资料没查到。这时净赚没减手续费，文案行尾加「未计手续费」。
  feeCounted: boolean;
}

// 市场资料里和手续费有关的两项（MarketMeta 本身就满足）。
export type MarketFees = Pick<MarketMeta, "feesEnabled" | "feeSchedule">;

// `fees` 为 null 或 undefined 表示市场资料没查到。份额为 0 的成交跳过；
// 份额或价格不是有限数、份额为负、价格不在 (0, 1] 里时整体返回 null（不写回报行，
// 坏数据不写一个错数）；投入合计不大于 0 时也返回 null。
export function buyReturn(
  fills: readonly { size: number; price: number }[],
  fees: MarketFees | null | undefined,
): BuyReturn | null {
  let cost = 0;
  let shares = 0;
  let fee = 0;
  let feeCounted = fees != null;
  for (const f of fills) {
    if (
      !Number.isFinite(f.size) ||
      !Number.isFinite(f.price) ||
      f.size < 0 ||
      f.price <= 0 ||
      f.price > 1
    ) {
      return null;
    }
    if (f.size === 0) continue;
    const sizeUsd = f.size * f.price;
    cost += sizeUsd;
    shares += f.size;
    if (fees && feeCounted) {
      const one = takerFeeUsd({
        sizeUsd,
        price: f.price,
        feesEnabled: fees.feesEnabled,
        schedule: fees.feeSchedule,
      });
      if (one == null) feeCounted = false;
      else fee += one;
    }
  }
  if (!(cost > 0)) return null;
  return {
    costUsd: cost,
    netUsd: shares - cost - (feeCounted ? fee : 0),
    feeCounted,
  };
}

// 「投入 $147,933 → 若中净赚 $111,598（+75%）」；手续费没算进去时行尾加
// 「· 未计手续费」。金额四舍五入到整数美元；净回报率取整数，低于 10% 时保留
// 一位小数（95¢ 买入写「+5.3%」）。
export function formatReturnLine(r: BuyReturn): string {
  const net =
    Math.round(r.netUsd) < 0
      ? `-${usd(-r.netUsd)}`
      : usd(Math.max(0, r.netUsd));
  const pct = returnPct((r.netUsd / r.costUsd) * 100);
  const line = `投入 ${usd(r.costUsd)} → 若中净赚 ${net}（${pct}）`;
  return r.feeCounted ? line : joinDots([line, "未计手续费"]);
}

function returnPct(pct: number): string {
  const tenth = Math.round(pct * 10) / 10;
  const abs = Math.abs(tenth);
  // 9.96% 先按一位小数进到 10.0，这时按整数写「10%」，不写「10.0%」。
  const body = abs < 10 ? abs.toFixed(1) : String(Math.abs(Math.round(pct)));
  return `${tenth < 0 ? "-" : "+"}${body}%`;
}

// S3 成交距今：推送时刻离（同轮合计的末笔）成交超过这么多秒，才写「成交于 N 前」。
// 不超过时成交价就是现价，不写。合单消息的现价段用同一个门槛。
export const LAG_NOTE_AFTER_SEC = 60;

// 「成交于 3 分钟前」，不到门槛返回 null。时长沿用 durText 的写法。
export function formatLagLine(lagSec: number): string | null {
  return Number.isFinite(lagSec) && lagSec > LAG_NOTE_AFTER_SEC
    ? `成交于 ${durText(lagSec)}前`
    : null;
}

// Sectioned layout, same principles as the bot's 🎯 card (blank lines are
// Telegram's only grouping primitive; one fact per line; bold anchors):
//   block 1  decision head + title (lock-screen preview reads line 1 alone),
//            then the return line 「投入 … → 若中净赚 …」 on buys (S3)
//   block 2  smart credentials (win rate with its sample, S4) + the
//            wallet's 📐 track record + 🆕 新钱包 (S5) + the off-list
//            wallet's record and the market-maker line (S14), whichever apply
//   block 3  「成交于 3 分钟前」 when the push goes out more than
//            LAG_NOTE_AFTER_SEC after the (last) fill (S3), followed by
//            the order push's price lines (S13, `opts.quoteLines`)
//   block 4  market context + operational notes (burst folding)
//   block 5  🔗 links — signal card + dossier deep links when a public
//            deployment URL is configured, polymarket profile as fallback
// With `opts.group` (S1, two fills or more) `t` is the group's FIRST fill: its
// timestamp judges 赛前/赛中 and its tx is the one linked; the head carries
// the group's total, average price and fill count instead of one fill's.
// `opts.ret` comes from buyReturn over the same fills and is ignored on
// sells; `opts.lagSec` is the push moment minus the last fill's time.
// `opts.walletRecord` is the wallet's wallet_stats row, whatever its age and
// whether or not the wallet is on the smart list: the smart tag's sample (S4),
// or for an off-list wallet 「钱包战绩 · …」, and 「做过 N 个市场，疑似做市」 for
// either (S14); `opts.walletAgeDays` its age, for the 🆕 line. `opts.quoteLines` are the
// 现价段 lines of an order push (lib/orders/quotes.ts); the per-fill path never
// passes them.
export function formatLargeTradeAlert(
  t: Trade,
  smart?: SmartTagLabel | null,
  ctx?: TradeMarketContext | null,
  opts: {
    publicUrl?: string;
    recordLine?: string;
    burstNote?: string;
    group?: TradeGroupTotals;
    ret?: BuyReturn | null;
    lagSec?: number;
    walletRecord?: WalletRecordLabel | null;
    walletAgeDays?: number | null;
    quoteLines?: readonly string[];
    /** 「可能是对冲腿」一行(W20,lib/hedgeLegs.ts 的 hedgeNoteLine);开关关着时不给。 */
    hedgeNote?: string;
    /** 「🧭 跟单参考」一行(Y21 T10,lib/followVerdict.ts 的 verdictPushLine);开关关着、没读到时不给。 */
    verdictLine?: string;
  } = {},
): string {
  const group =
    opts.group && opts.group.fills > 1 && opts.group.shares > 0
      ? opts.group
      : null;
  const n = group ? group.usd : notionalUsd(t);
  const tag = formatSmartTag(smart, opts.walletRecord);
  const whale = n >= WHALE_TIER_USD ? "🐳" : "💰";
  const side = t.side === "SELL" ? "🔴卖出" : "🟢买入";
  const price = group
    ? `均价 ${cents(group.usd / group.shares)} · ${group.fills} 笔`
    : `@ ${cents(t.price)}`;
  const blocks: string[] = [];

  const retLine =
    opts.ret && t.side !== "SELL" ? `\n${formatReturnLine(opts.ret)}` : "";
  blocks.push(
    `${whale} ${tag ? "🏆 " : ""}${side} <b>${usd(n)}</b> · ${esc(t.outcome)} ${price}\n` +
      `<b>${esc(t.title)}</b>${retLine}`,
  );

  // 资质段的顺序固定：聪明钱标签、战绩行、新钱包行、名单外钱包的战绩行、做市嫌疑行（S14，
  // walletRecord 是 wallet_stats 那一行，名单内外都给）。
  const cred: string[] = [];
  if (tag) cred.push(tag);
  if (opts.recordLine) cred.push(opts.recordLine);
  const newWallet = formatNewWalletLine(opts.walletAgeDays);
  if (newWallet) cred.push(newWallet);
  cred.push(...walletQualityLines(opts.walletRecord, smart != null));
  if (cred.length > 0) blocks.push(cred.join("\n"));

  // 单独成段，放在资质段和语境段之间（合单消息里现价段的位置，S13 的价格行跟在它后面）。
  const lagLine = opts.lagSec == null ? null : formatLagLine(opts.lagSec);
  const priceBlock = [
    ...(lagLine ? [lagLine] : []),
    ...(opts.quoteLines ?? []),
    ...(opts.verdictLine ? [opts.verdictLine] : []),
  ];
  if (priceBlock.length > 0) blocks.push(priceBlock.join("\n"));

  const context: string[] = [];
  // 体育相位(U13)单独一行、排在市场数字前:「赛前 / 赛中」是读这笔钱的第一层语境,
  // 和「占 24h 量」挤在一行会被读成又一个百分比。按成交时刻判,不是推送时刻。
  const phaseLine = gamePhaseLine(ctx?.gamePhase, t.timestamp);
  if (phaseLine) context.push(phaseLine);
  const ctxLine = formatMarketCtxLine(ctx);
  if (ctxLine) context.push(ctxLine);
  if (opts.burstNote) context.push(opts.burstNote);
  if (opts.hedgeNote) context.push(opts.hedgeNote);
  if (context.length > 0) blocks.push(context.join("\n"));

  blocks.push(linksLine(t, opts.publicUrl));

  return blocks.join("\n\n");
}

// 🔗 links block shared by the large-trade push and the 加码 push: signal card
// (public deployment only), wallet, market, tx of the given fill. The order
// messages (拆单聚合 S11) use it too, with the chain's first fill; their
// follow-up replies (S12) leave the tx out (withTx false).
export function linksLine(t: Trade, publicUrl?: string, withTx = true): string {
  const walletHref = publicUrl
    ? `${publicUrl}/wallet/${urlSeg(t.proxyWallet.toLowerCase())}`
    : escAttr(profileUrl(t.proxyWallet));
  const links: string[] = [];
  if (publicUrl) {
    links.push(
      `<a href="${publicUrl}/market/${urlSeg(t.conditionId)}">🎯 信号卡</a>`,
    );
  }
  links.push(`<a href="${walletHref}">${short(t.proxyWallet)}</a>`);
  links.push(`<a href="${escAttr(marketUrl(t.eventSlug))}">市场</a>`);
  if (withTx) {
    links.push(
      `<a href="https://polygonscan.com/tx/${urlSeg(t.transactionHash)}">tx</a>`,
    );
  }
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
