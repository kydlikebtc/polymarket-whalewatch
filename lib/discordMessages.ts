import { cents, durText, short } from "./tgFormat";
import { phaseTextZh, type GamePhaseFact } from "./gamePhase";
import { SIGNAL_DISCLAIMER } from "./signalPush";
import type { composePulseMessage, composeScorecardMessage, composeWeeklyMessage } from "./tgContent";
import type { DigestSeg, DigestView } from "./smartMoneyDigest";
import { WHALE_TIER_USD } from "./alert";
import { exitHeadText, flipPrevLine, isSingleFill, makerFillsText, orderStateLine, rootSoldText, sinceFirstText, type OrderAddSnapshot, type OrderChainView, type OrderExitSnapshot, type OrderMessageExtras } from "./orders/format";
import { quoteLines } from "./orders/quotes";
import { formatLagLine } from "./alert";
import { profileUrl } from "./polymarketLinks";

// Discord presentation only. Event identity, routing and the TG/inbox copy stay separate.
// Fit complete blocks before adding the footer: a long title must never remove the
// denominator, source link or disclosure, or leave half a Markdown link behind.
type Payload = Record<string, unknown>;
export interface DiscordMessageContext {
  emittedAt: number;
  publicUrl: string;
  url: string | null;
  linkLabel?: string;
}
const number = (v: unknown): number | null => typeof v === "number" && Number.isFinite(v) ? v : null;
const string = (v: unknown): string => typeof v === "string" ? v : "";
const record = (v: unknown): Payload => v != null && typeof v === "object" && !Array.isArray(v) ? v as Payload : {};
const join = (parts: (string | null | false)[]) => parts.filter(Boolean).join(" · ");
const price = (v: unknown): string | null => { const n = number(v); return n != null && n >= 0 && n <= 1 ? cents(n) : null; };

function text(value: unknown, max = 160): string {
  const plain = string(value).replace(/\b(?:https?:\/\/|www\.)\S+/gi, "[链接省略]").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  const chars = Array.from(plain);
  return (chars.length > max ? chars.slice(0, max - 1).join("") + "…" : plain)
    .replace(/[\\*_`~|<>\[\]()#]/g, "\\$&").replace(/@/g, "@\u200b");
}

function money(value: unknown, signed = false): string | null {
  const n = number(value);
  if (n == null) return null;
  const abs = Math.abs(n);
  const sign = n < 0 ? "-" : signed && n > 0 ? "+" : "";
  const compact = (amount: number) => amount.toFixed(1).replace(/\.0$/, "");
  if (abs >= 999950) return `${sign}$${compact(abs / 1_000_000)}M`;
  if (abs >= 1000) return `${sign}$${compact(abs / 1000)}K`;
  if (abs > 0 && abs < 0.01) return `${sign}<$0.01`;
  return `${sign}$${abs.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
}

function link(label: string, href: string | null): string {
  if (!href || href.length > 400) return label;
  try {
    const url = new URL(href);
    if (!["https:", "http:"].includes(url.protocol) || url.username || url.password) return label;
    return `[${label}](<${url.href.replace(/[<>]/g, c => c === "<" ? "%3C" : "%3E")}>)`;
  } catch { return label; }
}
const market = (ctx: DiscordMessageContext, id: string) => ctx.publicUrl && id ? `${ctx.publicUrl}/market/${encodeURIComponent(id)}` : null;
const wallet = (ctx: DiscordMessageContext, address: string) => link(text(address.length > 12 ? short(address) : address, 32), ctx.publicUrl
  ? `${ctx.publicUrl}/wallet/${encodeURIComponent(address)}` : profileUrl(address));
const title = (value: unknown) => `**${text(value) || "未命名市场"}**`;

// 体育相位那一行，at 是判赛前赛中的时刻；开赛时刻用 Discord 的本地时间标记，读者看到的是自己时区。
const phaseLine = (fact: GamePhaseFact | null | undefined, at: number) => fact ? `${phaseTextZh(fact, at)} · 开赛 <t:${fact.startTs}:f>` : "";

// 大额提醒的市场语境：占 24h 量、流动性、距结算。
function largeFacts(marketCtx: unknown): string {
  const c = record(marketCtx);
  const impact = number(c.impact24h), liquidity = money(c.liquidity), hours = number(c.hoursToEnd);
  return join([impact != null ? `占 24h 量 ${Math.round(impact * 100)}%` : null, liquidity ? `流动性 ${liquidity}` : null, hours != null && hours >= 0 ? `距结算 ${hours < 48 ? `${Math.round(hours)}h` : `${Math.round(hours / 24)}天`}` : null]);
}

function finish(blocks: string[], ctx: DiscordMessageContext, scope?: string, disclaimer = SIGNAL_DISCLAIMER): string {
  const at = Number.isSafeInteger(ctx.emittedAt) && ctx.emittedAt >= 0 ? `记录 <t:${ctx.emittedAt}:f>` : null;
  const footer = [scope ? `口径：${scope}` : null, join([ctx.url ? link(ctx.linkLabel ?? "查看市场", ctx.url) : null, at]), disclaimer].filter(Boolean).join("\n");
  const budget = 1800 - footer.length - 2;
  const body: string[] = [];
  for (const block of blocks.filter(Boolean)) {
    const next = [...body, block].join("\n\n");
    if (next.length > budget - 24) { body.push("… 更多明细见详情"); break; }
    body.push(block);
  }
  return `${body.join("\n\n")}\n\n${footer}`;
}

export function composeDiscordAlert(p: Payload, opts: {
  kind: "large" | "consensus" | "cohort";
  smart: boolean;
  usd: number | null;
  walletCount: number | null;
  wallets: string[];
  /** 体育相位(U13),按告警入库时刻(ctx.emittedAt)判;没有就不出那一行。 */
  gamePhase?: GamePhaseFact | null;
  /** 只对 large:标题下面多一行(单笔合单的买入链卖出以后的「已卖出 57%」)。 */
  note?: string | null;
  /** 只对 large:标题那一段之后的现价段(有延迟的路由的合单卡片,S16)。 */
  price?: string | null;
  /** 只对 large:「🧭 跟单参考」一行(Y21 T10),跟在现价段后面;开关关着、没有结论时不给。 */
  verdictLine?: string | null;
}, ctx: DiscordMessageContext): string {
  const outcome = text(p.outcome, 64);
  const amount = money(opts.usd);
  const quote = price(p.avgBuyPrice) ?? price(p.price);
  const phase = phaseLine(opts.gamePhase, ctx.emittedAt);
  if (opts.kind === "large") {
    const action = p.side === "SELL" ? "卖出" : p.side === "BUY" ? "买入" : "方向待确认";
    const icon = opts.smart ? "🏆" : (opts.usd ?? 0) >= 50000 ? "🐳" : "💰";
    const head = join([`${opts.smart ? "聪明钱 · " : ""}${action}${amount ? ` ${amount}` : ""}`, outcome ? `${outcome}${quote ? ` @ ${quote}` : ""}` : quote ? `成交价 ${quote}` : null]);
    return finish([`${icon} **${head}**\n${title(p.title)}${opts.note ? `\n${opts.note}` : ""}`, opts.price ?? "", opts.verdictLine ?? "", phase, largeFacts(p.marketCtx), opts.wallets[0] ? `钱包 ${wallet(ctx, opts.wallets[0])}` : ""], ctx);
  }

  const count = opts.walletCount;
  const label = opts.kind === "consensus" ? "🔥 聪明钱共识" : "🐣 同批新钱包";
  const head = `${label}${count != null ? ` · ${count} 钱包` : ""}${outcome ? `买入 ${outcome}` : ""}`;
  const first = number(p.firstTs), last = number(p.lastTs);
  const timing = first != null && last != null && last >= first ? `集中于 ${durText(last - first)}内` : null;
  const facts = join([amount ? `净买 **${amount}**` : null, quote ? `均价 **${quote}**` : null, timing]);
  const roster = Array.isArray(p.wallets) ? p.wallets.slice(0, 3).flatMap(w => {
    const r = record(w), address = typeof w === "string" ? w : string(r.wallet);
    if (!address) return [];
    const net = money(r.netUsd), at = price(r.avgBuyPrice), winRate = number(r.winRate);
    return [join([wallet(ctx, address), net ? `净买 ${net}${at ? ` @ ${at}` : ""}` : null, winRate != null && winRate >= 0 && winRate <= 1 ? `胜率 ${Math.round(winRate * 100)}%` : null])];
  }) : [];
  if (count != null && count > roster.length && roster.length) roster.push(`另有 ${count - roster.length} 个钱包，详见市场`);
  let coverage: string | undefined;
  let ages = "";
  if (opts.kind === "cohort") {
    const span = number(p.birthSpanHours), young = number(p.youngestAgeDays), old = number(p.oldestAgeDays);
    ages = join([span != null ? `出生跨度 ${span.toFixed(1)}h` : null, young != null && old != null ? `钱包年龄 ${young.toFixed(1)}–${old.toFixed(1)} 天` : null]);
    const known = number(p.ageKnown), total = number(p.groupSize);
    coverage = known != null && total != null ? `年龄已知 ${known}/${total}（敞口过线钱包）；缓存覆盖，未知不计` : "钱包年龄来自缓存，未知不计";
  }
  return finish([`**${head}**\n${title(p.title)}`, facts, phase, ages, ...roster], ctx, coverage);
}

/**
 * 个人规则的研究读数(第二轮 N1:持仓变动、结算进度、组合单、大赢家)。不是信号,所以尾巴
 * 不用信号那句免责,由调用方给。正文逐行装,装不下停在「更多明细见详情」,不切半行;
 * 行里的「YYYY-MM-DD HH:MM UTC」换成 Discord 的本地时间。
 */
export function composeDiscordResearch(r: { head: string; title: string; lines: string[]; disclaimer: string }, ctx: DiscordMessageContext): string {
  const body: string[] = [];
  let used = 0;
  for (const line of r.lines.map(l => text(l, 240)).filter(Boolean)) {
    if (used + line.length + 1 > 1000) { body.push("… 更多明细见详情"); break; }
    body.push(line.replace(/(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}) UTC/g, (m, d: string, t: string) => {
      const sec = Date.parse(`${d}T${t}:00Z`) / 1000;
      return Number.isSafeInteger(sec) ? `<t:${sec}:f>` : m;
    }));
    used += line.length + 1;
  }
  return finish([`**${text(r.head, 64)}**\n${title(r.title)}`, body.join("\n")], ctx, undefined, r.disclaimer);
}

export function composeDiscordDiscovery(address: string, source: string | null, ctx: DiscordMessageContext): string {
  const reasons: Record<string, string> = { "discovered:echo": "共识同行", "discovered:splitter": "拆单建仓", "discovered:insider": "新钱包行为", "discovered:early_winner": "早期赢家" };
  const reason = source && Object.hasOwn(reasons, source) ? reasons[source] : "钱包入池";
  return finish([`🔭 **聪明钱发现 · ${reason}**`, `钱包 **${text(address.length > 12 ? short(address) : address, 32)}**`, "已加入观察池，可查看历史成交与持仓。"], { ...ctx, linkLabel: "查看钱包" });
}

export function composeDiscordStrategy(s: Payload, settled: boolean, ctx: DiscordMessageContext): string {
  const outcome = text(s.outcome, 64) || "方向待确认";
  const entry = price(s.entry_price), exit = price(s.exit_price), size = money(s.size_usd);
  const strategy = text(s.strategy_name, 64);
  if (settled) {
    const pnl = money(s.realized_pnl, true);
    const result = s.won === 1 ? "命中" : s.won === 0 ? "未命中" : number(s.realized_pnl) === 0 ? "持平" : "结果待确认";
    const icon = s.won === 1 ? "✅" : s.won === 0 ? "❌" : "➖";
    return finish([`${icon} **模拟结算 · ${result}${pnl ? ` · ${pnl}` : ""}**\n${title(s.title)}`, `策略 ${strategy || "未命名"}\n${outcome}${entry && exit ? ` · ${entry} → ${exit}` : entry ? ` · 入场 ${entry}` : ""}${size ? ` · 模拟本金 ${size}` : ""}`], ctx);
  }
  const ref = number(s.reference_price), emitted = number(s.emitted_at), formed = number(s.formation_ts);
  const chase = ref != null && ref > 0 && ref <= 1 && number(s.entry_price) != null
    ? `参考价 ${price(ref)} · 入场价差 ${Number(s.entry_price) >= ref ? "+" : "-"}${cents(Math.abs(Number(s.entry_price) - ref))}` : null;
  return finish([`📡 **模拟入场${strategy ? ` · ${strategy}` : ""}**\n${title(s.title)}`, join([`买入 **${outcome}${entry ? ` @ ${entry}` : ""}**`, size ? `模拟本金 **${size}**` : null]), join([money(s.total_net_usd) ? `触发金额 ${money(s.total_net_usd)}` : null, number(s.wallet_count) != null ? `${s.wallet_count} 钱包` : null]), join([chase, emitted != null && formed != null && emitted >= formed ? `信号延迟 ${durText(emitted - formed)}` : null])], ctx);
}

type Pulse = Parameters<typeof composePulseMessage>[0];
type Scorecard = Parameters<typeof composeScorecardMessage>[0];
type Weekly = Parameters<typeof composeWeeklyMessage>[0];

export function composeDiscordPulse(p: Pulse, ctx: DiscordMessageContext): string {
  const rows = p.top.slice(0, 3).map((r, i) => `${i + 1}. ${link(text(r.title || r.conditionId, 90), market(ctx, r.conditionId))}\n${join([`异常分 ${Math.round(r.score)}`, `成交 ${money(r.volumeUsd)}`, r.volRatio != null ? `量能 ×${r.volRatio.toFixed(1)}` : null, `单边 ${Math.round(r.oneSidedPct)}%`])}`);
  const divergence = p.divergences.slice(0, 2).map(r => `**小单 / 鲸鱼分歧**\n${text(r.title || r.conditionId, 90)}\n小单 ${text(r.smallTopOutcome, 48)} ${money(r.smallNetUsd)} · 鲸鱼 ${text(r.whaleTopOutcome, 48)} ${money(r.whaleNetUsd)}`);
  return finish([`📊 **市场脉搏 · ${text(p.day)}（UTC 日）**\n异常市场 Top ${rows.length}`, ...rows, ...divergence], { ...ctx, linkLabel: "完整榜单" }, "已收盘 UTC 日汇总，非交易信号；小单 $2K–10K，鲸鱼 ≥$50K");
}

export function composeDiscordScorecard(p: Scorecard, ctx: DiscordMessageContext): string {
  const rate = p.settled > 0 ? `${Math.round(p.wins / p.settled * 100)}%` : "—";
  const rows = p.rows.slice(0, 6).map(r => `${r.won ? "✅" : "❌"} ${text(r.title, 110)}${price(r.entryPrice) ? ` · 告警价 ${price(r.entryPrice)}` : ""}`);
  return finish([`📋 **每日战报 · ${text(p.day)}（UTC 日）**\n命中 **${p.wins}/${p.settled} · ${rate}**`, ...rows], { ...ctx, linkLabel: "查看战绩" }, "本站告警台账（大额/共识）昨日回填结算部分，非策略纸面战绩");
}

export function composeDiscordWeekly(p: Weekly, ctx: DiscordMessageContext): string {
  const rate = p.winRatePct == null ? "—" : `${p.winRatePct.toFixed(0)}%`;
  const draws = Math.max(0, p.settled - p.wins - p.losses);
  const rows = p.rows.slice(0, 8).map(r => join([`**${text(r.name, 64)}**`, `${r.settled} 笔`, money(r.pnlUsd, true), r.roiPct != null ? `ROI ${r.roiPct > 0 ? "+" : ""}${r.roiPct.toFixed(1)}%` : null]));
  return finish([`📊 **策略周报 · ${text(p.weekLabel)}**\n纸面盈亏 **${money(p.pnlUsd, true)}** · 胜率 **${rate}**\n${p.settled} 笔结算 · ${p.wins} 盈 / ${p.losses} 亏${draws ? ` / ${draws} 平` : ""}`, ...rows], { ...ctx, linkLabel: "策略战绩" }, "纸面模拟，零真实资金；含协议 taker 费与订单簿滑点建模；胜率剔除平局");
}

/**
 * 每日聪明钱动向(第二轮 N2)。内容是 digestView 给的那几段(不带行内链接、每段 2 行 ——
 * 一条消息装不下十几条市场链接);链接只留尾巴上那一个。研究读数,不是信号,尾巴用
 * 调用方给的那句免责。
 */
export function composeDiscordMoves(v: DigestView, opts: { span: string; label: string; disclaimer: string }, ctx: DiscordMessageContext): string {
  // text() 会去掉首尾空白;一行由几段拼起来,段与段之间的空格要留着。
  const seg = (s: DigestSeg) => {
    const raw = typeof s === "string" ? s : s.text;
    const body = typeof s === "string" || !s.href ? text(raw, 240) : link(text(raw, 90), s.href);
    return `${/^\s/.test(raw) ? " " : ""}${body}${/\s$/.test(raw) ? " " : ""}`;
  };
  const blocks = v.blocks.map(b => [`**${text(b.title, 64)}**`, ...b.lines.map(l => l.map(seg).join(""))].join("\n"));
  return finish([`🧭 **聪明钱动向 · ${text(v.label)}${text(opts.span)}**\n${text(opts.label, 64)}`, ...blocks], { ...ctx, linkLabel: "查看持仓变动" }, text(v.scope, 400), opts.disclaimer);
}

/**
 * 全站总览(G29,每 4 小时一条)。内容是 overviewView 给的三段(不带行内链接:一条消息装不下十个
 * 市场链接);链接只留尾巴上那一个(首页总览)。行情读数,不是信号,尾巴用调用方给的那句免责。
 */
export function composeDiscordOverview(v: DigestView, opts: { subline: string; disclaimer: string }, ctx: DiscordMessageContext): string {
  const seg = (s: DigestSeg) => {
    const raw = typeof s === "string" ? s : s.text;
    const body = typeof s === "string" || !s.href ? text(raw, 240) : link(text(raw, 90), s.href);
    return `${/^\s/.test(raw) ? " " : ""}${body}${/\s$/.test(raw) ? " " : ""}`;
  };
  const blocks = v.blocks.map(b => [`**${text(b.title, 64)}**`, ...b.lines.map(l => l.map(seg).join(""))].join("\n"));
  return finish([`🛰 **${text(v.label)}**\n${text(opts.subline, 80)}`, ...blocks], { ...ctx, linkLabel: "查看首页总览" }, text(v.scope, 400), opts.disclaimer);
}

/**
 * 合单消息（拆单聚合 S11），沿用 Discord 大额提醒（composeDiscordAlert 的 large）的样子。只有一笔成交
 * 时直接交给它，和这一笔在逐笔路径上的 Discord 提醒逐字相同（记录时刻同样是成交时刻）。多笔的第 1
 * 行把「@ 成交价」换成「均价」，市场标题下加一行状态（笔数、时长、进行中或已收单），全小单用 🧩 和
 * 「拆单买入」；之后是体育相位、市场语境、钱包，和大额提醒一样。大额提醒没有回报行、资质段和
 * 「成交于」，这里也不写。投递时按链此刻的样子渲染，之后原地编辑。
 *
 * 跟进（S12）：买入链上有卖出时状态行后面多一行「已卖出 57%」（单笔的仍是大额提醒的样子，这一行在
 * 标题下面）；反手链第 1 行写「反手买入」（单笔也是，写「@ 成交价」），状态行后面一行「此前买入 Suns
 * $211.1K，已卖出 57%」。点名补读（S15）读到这个钱包自己的挂单成交时，「已卖出」前面多一行「另有挂单
 * 成交 $1.8K，未计入」（单笔的同样在标题下面）。
 */
/**
 * 现价段（S13）的 Discord 写法，只有有延迟的路由的合单卡片带（S16，由调用方传给 composeDiscordOrder、
 * composeDiscordOrderAdd）：「成交于 N 前」在最前面，之后是价格行（金额用 K/M）。市场已经关了没有价格行；
 * 没给 lagSec、也没读到盘口是 null。实时路由的消息不带（投递时按缓存渲染，不读盘口；之后原地编辑，这几行
 * 会过时）。
 */
export function discordPriceBlock(x: Pick<OrderMessageExtras, "quote" | "marketClosed" | "lagSec">): string | null {
  const lag = x.lagSec == null ? null : formatLagLine(x.lagSec);
  const lines = [...(lag ? [lag] : []), ...(x.marketClosed ? [] : quoteLines(x.quote, n => money(n) ?? ""))];
  return lines.length > 0 ? lines.join("\n") : null;
}

// priceBlock：有延迟的路由的合单卡片（S16）在标题那一段之后带现价段（discordPriceBlock），实时路由不带。
export function composeDiscordOrder(v: OrderChainView, x: OrderMessageExtras, ctx: DiscordMessageContext, priceBlock: string | null = null): string {
  const smart = x.smart != null;
  const single = isSingleFill(v);
  const sold = rootSoldText(v);
  // 点名补读（S15）读到的挂单成交，写在「已卖出」之前，和 Telegram 同一个顺序。
  const maker = makerFillsText(v, n => money(n) ?? "");
  if (single && !v.flip) {
    const note = [maker, sold].filter((s): s is string => s != null).join("\n") || null;
    return composeDiscordAlert(
      { side: v.side, outcome: v.outcome, price: v.first.price, title: v.title, marketCtx: x.ctx ?? undefined },
      { kind: "large", smart, usd: v.usd, walletCount: 1, wallets: [v.wallet], gamePhase: x.ctx?.gamePhase ?? null, note, price: priceBlock, verdictLine: x.verdictLine ?? null },
      { ...ctx, emittedAt: v.first.ts },
    );
  }
  const sell = v.side === "SELL";
  const action = v.flip ? (v.smallOnly ? "反手拆单买入" : "反手买入") : v.smallOnly ? (sell ? "拆单卖出" : "拆单买入") : sell ? "卖出" : "买入";
  const icon = orderIcon(v, v.usd, smart);
  const outcome = text(v.outcome, 64);
  const quote = v.fills === 1 ? price(v.first.price) : v.shares > 0 ? price(v.usd / v.shares) : null;
  const avg = quote ? `${v.fills === 1 ? "@" : "均价"} ${quote}` : null;
  const head = join([`${smart ? "聪明钱 · " : ""}${action} ${money(v.usd) ?? ""}`.trim(), outcome ? `${outcome}${avg ? ` ${avg}` : ""}` : avg]);
  const lines = [`${icon} **${head}**`, title(v.title)];
  if (!single) lines.push(text(orderStateLine(v, x.minUsd, n => money(n) ?? ""), 240));
  if (v.flip) lines.push(text(flipPrevLine(v.flip, n => money(n) ?? "", s => s), 240));
  if (maker) lines.push(maker);
  if (sold) lines.push(sold);
  // 赛前赛中按首笔成交的时刻判（单笔时就是那一笔的成交时刻，和逐笔路径一样）。
  return finish([lines.join("\n"), priceBlock ?? "", x.verdictLine ?? "", phaseLine(x.ctx?.gamePhase, v.first.ts), largeFacts(x.ctx), `钱包 ${wallet(ctx, v.wallet)}`], ctx);
}

// 合单和跟进回复第 1 行的图标：聪明钱 🏆，全小单 🧩，按金额 🐳 或 💰（同大额提醒的分界）。
function orderIcon(v: OrderChainView, usd: number, smart: boolean): string {
  return smart ? "🏆" : v.smallOnly ? "🧩" : usd >= WHALE_TIER_USD ? "🐳" : "💰";
}

/**
 * 「加码」回复（拆单聚合 S12），挂在这条链在本频道的根消息下面，内容是事件那一刻的快照、发出后不改：
 * 第 1 行「加码 +$152.6K · 累计 $211.1K」（卖出链写「继续卖出」），之后标题、均价和出手次数、距首次
 * 提醒，钱包。和 Discord 的大额提醒一样不写回报行。
 */
export function composeDiscordOrderAdd(v: OrderChainView, e: OrderAddSnapshot, x: Pick<OrderMessageExtras, "smart">, ctx: DiscordMessageContext, priceBlock: string | null = null): string {
  const smart = x.smart != null;
  const plus = money(Math.max(0, e.usd - e.knownBefore)) ?? "";
  const head = `${smart ? "聪明钱 · " : ""}${v.side === "SELL" ? "继续卖出" : "加码"} +${plus} · 累计 ${money(e.usd) ?? ""}`;
  const avg = e.shares > 0 ? price(e.usd / e.shares) : null;
  const outcome = text(v.outcome, 64);
  const facts = join([outcome ? `${outcome}${avg ? ` 均价 ${avg}` : ""}` : avg ? `均价 ${avg}` : null, e.orders > 1 ? `第 ${e.orders} 次出手` : `${e.fills} 笔`, `距首次提醒 ${sinceFirstText(e.sinceFirstSec)}`]);
  // priceBlock：有延迟的路由的加码卡片（S16）带现价段，实时路由的回复不带。
  return finish([`${orderIcon(v, e.usd, smart)} **${head}**\n${title(v.title)}\n${facts}`, priceBlock ?? "", `钱包 ${wallet(ctx, v.wallet)}`], ctx);
}

/** 「撤退」「清仓」回复（拆单聚合 S12）：卖出金额和占买入份额的比例、两边的均价、距首次提醒，钱包。 */
export function composeDiscordOrderExit(v: OrderChainView, e: OrderExitSnapshot, ctx: DiscordMessageContext): string {
  const h = exitHeadText(e, n => money(n) ?? "");
  const outcome = text(v.outcome, 64);
  const sellAvg = e.exitShares > 0 ? price(e.exitUsd / e.exitShares) : null;
  const buyAvg = e.shares > 0 ? price(e.usd / e.shares) : null;
  const avgs = [sellAvg ? `卖出均价 ${sellAvg}` : null, buyAvg ? `买入均价 ${buyAvg}` : null].filter(Boolean).join("，");
  const facts = join([[outcome, avgs].filter(Boolean).join(" ") || null, `距首次提醒 ${sinceFirstText(e.sinceFirstSec)}`]);
  return finish([`🔴 **${h.label} · ${h.amount}${h.share ? `，${h.share}` : ""}**\n${title(v.title)}\n${facts}`, `钱包 ${wallet(ctx, v.wallet)}`], ctx);
}
