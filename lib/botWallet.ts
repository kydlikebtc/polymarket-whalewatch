import { rateLimit, type ExpensiveLimits } from "./apiGuard";
import { lookupWallets, type WalletLocal } from "./bigWinners";
import { createBoundedCache } from "./boundedCache";
import { scoreBand } from "./cardPublicView";
import { VIEW_NOTICE } from "./contractViews";
import type { DB } from "./db";
import { evaluateHealth } from "./health";
import { getEngineStart, getHeartbeats } from "./heartbeat";
import { fetchCurrentHoldings, type HoldingsSummary } from "./holdings";
import { effectiveTierFor, entitlementFor } from "./planEntitlements";
import { ROW_MAX_AGE_SEC } from "./smartPositions";
import { cents, esc, escAttr, short, urlSeg, usdCompact } from "./tgFormat";
import { getUser } from "./users";
import {
  getWalletPnlView,
  WALLET_PNL_LIMITS,
  type WalletPnlResult,
} from "./walletPnlService";
import {
  getWalletStats,
  WALLET_PROFILE_LIMITS,
  type WalletStats,
} from "./walletStats";
import { profileUrl } from "./polymarketLinks";

// Telegram 钱包卡(第二轮 N4,2026-11-04)。私聊 bot 发一个钱包地址(或它的 Polymarket
// 主页链接),回一张卡:本站的评分档、已结算战绩、盈亏拆解、当前大仓。
//
// 取数全部复用网站的共享服务,不另起一份:
//   - 评分档和池内身份:lookupWallets(本地,零上游,三张读物榜同一份);
//   - 已结算战绩:getWalletStats(24 小时 SQLite 缓存,与档案页、自测、Discord /wallet 共用);
//   - 盈亏拆解:getWalletPnlView(按钱包缓存 10 分钟,与档案页、对外钱包卡共用);
//   - 当前大仓:/v2/positions 一页(60 秒缓存);没取实时的时候退回池内持仓快照。
// 限流走同一只桶、同一份额度:wallet-profile(战绩和实时持仓)、wallet-pnl(盈亏拆解)。
// 绑定了网站账户的 Telegram 用 user:<id> 那份预算(和网页共用,按会员档的倍率),没绑的按
// tg:<chatId>、匿名倍率计。限流 ≠ 无数据:预算用完或引擎不健康时只读本地缓存,卡照回,
// 写明哪一段这次没取(与档案页的降级档同一条纪律)。
//
// 只展示,不是信号:卡上不列本站对这个钱包报过的告警 —— 免费档看公开信号有延迟,bot 不分
// 档位,不能从这里绕过去。

const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;
const PROFILE_URL_RE =
  /^(?:https?:\/\/)?(?:www\.)?polymarket\.com\/profile\/(0x[0-9a-fA-F]{40})(?:[/?#]\S*)?$/i;
const HANDLE_URL_RE = /^(?:https?:\/\/)?(?:www\.)?polymarket\.com\/@[\w.-]+/i;

/** 钱包地址,或 polymarket.com/profile/0x… 主页链接 → 小写地址;别的(包括 @用户名)→ null。 */
export function parseWalletInput(raw: string): string | null {
  const t = raw.trim();
  if (ADDRESS_RE.test(t)) return t.toLowerCase();
  const m = PROFILE_URL_RE.exec(t);
  return m ? m[1].toLowerCase() : null;
}

/** polymarket.com/@用户名:换成地址要再问一次上游,这里不问,回一句怎么拿地址。 */
export function isProfileHandle(raw: string): boolean {
  return HANDLE_URL_RE.test(raw.trim());
}

// ---------------------------------------------------------------- 限流主体

export interface BotSubject {
  /** 限流桶的主体键:user:<id>(绑定了网站账户)或 tg:<chatId>。 */
  key: string;
  /** 乘在每个主体的额度上,与网页同一张表(planEntitlements)。 */
  multiplier: number;
}

/**
 * 这个 Telegram 私聊该扣哪份预算。chat id 绑定了一个没暂停的网站账户 → user:<id>,
 * 和网页同一只桶,按会员档的倍率(档位过 effectiveTierFor,过期按 free);否则
 * tg:<chatId>,匿名倍率。
 */
export function telegramSubject(db: DB, chatId: number, nowSec: number): BotSubject {
  const row = db
    .prepare("SELECT id FROM users WHERE tg_chat_id = ?")
    .get(String(chatId)) as { id: number } | undefined;
  const user = row ? getUser(db, row.id) : null;
  if (user && user.status === "active") {
    return {
      key: `user:${user.id}`,
      multiplier: entitlementFor(db, effectiveTierFor(user, nowSec)).budgetMultiplier,
    };
  }
  return {
    key: `tg:${chatId}`,
    multiplier: entitlementFor(db, "anon").budgetMultiplier,
  };
}

/** 两层都扣、不短路(与 guardExpensive 同一条):全站那层要看得到被个人那层拒掉的请求。 */
function charge(
  route: string,
  limits: ExpensiveLimits,
  subject: BotSubject,
  nowMs: number,
): boolean {
  const cost = Math.max(1, Math.floor(limits.cost ?? 1));
  const mine = rateLimit(
    `${route}:${subject.key}`,
    Math.max(1, Math.floor(limits.perIp * subject.multiplier)),
    60_000,
    nowMs,
    cost,
  );
  const all = rateLimit(`${route}:__all__`, limits.global, 60_000, nowMs, cost);
  return mine && all;
}

// ---------------------------------------------------------------- 取数

/** 卡上列几个大仓。 */
export const CARD_POSITIONS_SHOWN = 3;
/** 实时持仓取一页:按现值降序,够排出大仓和一个合计。 */
const LIVE_ROWS = 100;
const holdingsCache = createBoundedCache<HoldingsSummary>(60_000, 200);

export interface CardPosition {
  conditionId: string;
  title: string;
  outcome: string;
  valueUsd: number;
  avgPrice: number | null;
  curPrice: number | null;
  /** 浮动盈亏(现值 − 成本);不知道就是 null。 */
  pnlUsd: number | null;
}

export interface CardHoldings {
  /** live = 刚从 /v2/positions 取的;snapshot = 池内钱包每小时的持仓快照。 */
  source: "live" | "snapshot";
  asOf: number;
  count: number;
  totalValue: number;
  /** 仓多到一页装不下,count 和 totalValue 只算了市值最大的那部分。 */
  truncated: boolean;
  top: CardPosition[];
}

/** 一段这次没取实时的原因。 */
export type CardGap = "budget" | "unhealthy" | "failed";

export interface WalletCard {
  address: string;
  /** Polymarket 上的显示名(池内快照或大赢家榜上看到过的);没有就是 null。 */
  name: string | null;
  local: WalletLocal;
  stats: WalletStats | null;
  /** 战绩和实时持仓这次只读了本地:查询预算用完,或采集引擎状态异常。 */
  localOnly: Exclude<CardGap, "failed"> | null;
  pnl: WalletPnlResult | null;
  pnlGap: CardGap | null;
  holdings: CardHoldings | null;
  /** 实时持仓取了但上游没答上(退回了快照,或什么都没有)。 */
  holdingsFailed: boolean;
  builtAt: number;
}

export interface WalletCardDeps {
  subject: BotSubject;
  nowSec?: number;
  /** 省略 = 按心跳现算(evaluateHealth)。不健康时一个上游请求都不打。 */
  healthOk?: boolean;
  /** 战绩缓存没命中时怎么取(省略 = getWalletStats 的默认 fetcher)。 */
  statsFetcher?: (wallet: string) => Promise<WalletStats>;
  getPnl?: (address: string) => Promise<WalletPnlResult>;
  fetchHoldings?: (address: string) => Promise<HoldingsSummary>;
}

function knownName(db: DB, address: string): string | null {
  const fromPositions = db
    .prepare(
      `SELECT name FROM smart_positions WHERE wallet = ? AND name IS NOT NULL AND name != ''
       ORDER BY fetched_at DESC LIMIT 1`,
    )
    .get(address) as { name: string } | undefined;
  if (fromPositions) return fromPositions.name;
  const fromWins = db
    .prepare(
      `SELECT name FROM big_win_sightings WHERE wallet = ? AND name IS NOT NULL AND name != ''
       ORDER BY first_seen_at DESC LIMIT 1`,
    )
    .get(address) as { name: string } | undefined;
  return fromWins?.name ?? null;
}

/** 池内持仓快照里这个钱包的仓(零上游);不在快照里就是 null。 */
export function snapshotHoldings(db: DB, address: string): CardHoldings | null {
  const head = db
    .prepare("SELECT MAX(fetched_at) AS ts FROM smart_positions")
    .get() as { ts: number | null };
  if (head.ts == null) return null;
  const rows = db
    .prepare(
      `SELECT condition_id, outcome, title, size, cost_usd, cur_price, value_usd, fetched_at
         FROM smart_positions WHERE wallet = ? AND fetched_at >= ?
        ORDER BY value_usd DESC, condition_id, outcome_index`,
    )
    .all(address, head.ts - ROW_MAX_AGE_SEC) as {
    condition_id: string;
    outcome: string | null;
    title: string | null;
    size: number;
    cost_usd: number;
    cur_price: number | null;
    value_usd: number;
    fetched_at: number;
  }[];
  if (rows.length === 0) return null;
  const book = db
    .prepare("SELECT complete FROM smart_positions_wallets WHERE wallet = ?")
    .get(address) as { complete: number } | undefined;
  return {
    source: "snapshot",
    asOf: Math.max(...rows.map((r) => r.fetched_at)),
    count: rows.length,
    totalValue: rows.reduce((s, r) => s + r.value_usd, 0),
    truncated: book != null && book.complete === 0,
    top: rows.slice(0, CARD_POSITIONS_SHOWN).map((r) => ({
      conditionId: r.condition_id,
      title: r.title ?? "",
      outcome: r.outcome ?? "",
      valueUsd: r.value_usd,
      avgPrice: r.size > 0 ? r.cost_usd / r.size : null,
      curPrice: r.cur_price,
      pnlUsd: r.value_usd - r.cost_usd,
    })),
  };
}

function liveHoldings(h: HoldingsSummary, nowSec: number): CardHoldings {
  return {
    source: "live",
    asOf: nowSec,
    count: h.count,
    totalValue: h.totalValue,
    truncated: h.truncated,
    top: h.holdings.slice(0, CARD_POSITIONS_SHOWN).map((x) => ({
      conditionId: x.conditionId,
      title: x.title,
      outcome: x.outcome,
      valueUsd: x.currentValue,
      avgPrice: x.avgPrice,
      curPrice: x.curPrice,
      pnlUsd: x.cashPnl,
    })),
  };
}

async function cachedHoldings(
  address: string,
  fetchHoldings: (address: string) => Promise<HoldingsSummary>,
): Promise<HoldingsSummary> {
  const hit = holdingsCache.get(address);
  if (hit) return hit;
  // 失败不进缓存:一次上游抖动不该把这个钱包钉成「没有仓」一分钟(档案页 loadHoldings 同纪律)。
  const fresh = await fetchHoldings(address);
  holdingsCache.set(address, fresh);
  return fresh;
}

/**
 * 组一张钱包卡。address 须已小写。不会抛:每一段失败都落成那一段的缺口,卡照回。
 */
export async function loadWalletCard(
  db: DB,
  address: string,
  deps: WalletCardDeps,
): Promise<WalletCard> {
  const nowSec = deps.nowSec ?? Math.floor(Date.now() / 1000);
  const nowMs = nowSec * 1000;
  const healthOk =
    deps.healthOk ??
    evaluateHealth(getHeartbeats(db), nowSec, getEngineStart(db)).ok;
  const local = lookupWallets(db, [address], nowSec).get(address)!;
  const name = knownName(db, address);

  // 引擎不健康时不扇出上游(Discord /wallet 同一条);健康才扣预算。
  const profileOk =
    healthOk && charge("wallet-profile", WALLET_PROFILE_LIMITS, deps.subject, nowMs);
  const localOnly: WalletCard["localOnly"] = profileOk
    ? null
    : healthOk
      ? "budget"
      : "unhealthy";
  const pnlOk =
    healthOk && charge("wallet-pnl", WALLET_PNL_LIMITS, deps.subject, nowMs);

  const readLocal = () => Promise.reject(new Error("wallet card reads local cache only"));
  const statsP = getWalletStats(
    db,
    [address],
    profileOk
      ? deps.statsFetcher
        ? { fetcher: deps.statsFetcher, nowSec }
        : { nowSec }
      : // 只读本地:不进共享的在途表,免得同一刻别人的实时请求搭上这个立刻拒掉的 promise。
        { ttlSec: Number.MAX_SAFE_INTEGER, fetcher: readLocal, nowSec, inFlight: new Map() },
  ).then(
    (r) => r[address] ?? null,
    (e) => {
      console.warn("[bot wallet] stats failed:", e);
      return null;
    },
  );
  const pnlP: Promise<{ pnl: WalletPnlResult | null; gap: CardGap | null }> = pnlOk
    ? (deps.getPnl ?? getWalletPnlView)(address).then(
        (pnl) => ({ pnl, gap: null }),
        (e) => {
          console.warn("[bot wallet] pnl failed:", e);
          return { pnl: null, gap: "failed" as const };
        },
      )
    : Promise.resolve({ pnl: null, gap: healthOk ? ("budget" as const) : ("unhealthy" as const) });
  const holdingsP: Promise<{ holdings: CardHoldings | null; failed: boolean }> = profileOk
    ? cachedHoldings(
        address,
        deps.fetchHoldings ?? ((a) => fetchCurrentHoldings(a, { maxRows: LIVE_ROWS })),
      ).then(
        (h) => ({ holdings: liveHoldings(h, nowSec), failed: false }),
        (e) => {
          console.warn("[bot wallet] holdings failed, falling back to the pool snapshot:", e);
          return { holdings: snapshotHoldings(db, address), failed: true };
        },
      )
    : Promise.resolve({ holdings: snapshotHoldings(db, address), failed: false });

  const [stats, pnl, holdings] = await Promise.all([statsP, pnlP, holdingsP]);
  return {
    address,
    name,
    // 做市判断以拿到的战绩为准:lookupWallets 读的是取之前的缓存行,第一次查的钱包那里还没有。
    local: stats ? { ...local, isMarketMaker: stats.isMarketMaker } : local,
    stats,
    localOnly,
    pnl: pnl.pnl,
    pnlGap: pnl.gap,
    holdings: holdings.holdings,
    holdingsFailed: holdings.failed,
    builtAt: nowSec,
  };
}

// ---------------------------------------------------------------- 排版

const BAND: Record<"high" | "mid" | "low", string> = { high: "高档", mid: "中档", low: "低档" };

const signed = (n: number): string =>
  `${n > 0 ? "+" : n < 0 ? "-" : ""}${usdCompact(Math.abs(n))}`;
const pct = (v: number): string => `${(v * 100).toFixed(1)}%`;
const day = (sec: number): string => new Date(sec * 1000).toISOString().slice(5, 10);
const stamp = (sec: number): string => {
  const iso = new Date(sec * 1000).toISOString();
  return `${iso.slice(5, 10)} ${iso.slice(11, 16)}`;
};

function clip(s: string, max: number): string {
  const chars = Array.from(s.trim());
  return chars.length > max ? `${chars.slice(0, max - 1).join("")}…` : chars.join("");
}

function standing(local: WalletLocal): string {
  const band = scoreBand(local.score);
  const score =
    local.score != null && band
      ? `评分 ${Math.round(local.score)}（${BAND[band]}）`
      : "评分还没算出来";
  const lines = [
    local.status === "whitelist"
      ? `🏆 本站白名单 · ${score}`
      : local.status === "pool"
        ? `聪明钱池内 · ${score}`
        : local.status === "candidate"
          ? "候选：30 天内有入池证据，还没进池"
          : "不在本站的聪明钱池里",
  ];
  if (local.isMarketMaker) lines.push("做市机器人（交易过 1000 个以上市场），胜率不适用");
  return lines.join("\n");
}

const GAP_TEXT: Record<CardGap, string> = {
  budget: "查询预算用完了",
  unhealthy: "采集引擎状态异常",
  failed: "上游没答上",
};

function statsBlock(c: WalletCard): string {
  const s = c.stats;
  const lines = ["<b>已结算战绩</b>"];
  if (!s) {
    lines.push(
      c.localOnly
        ? `这次没取实时（${GAP_TEXT[c.localOnly]}），本地缓存里还没有这个钱包的战绩`
        : "战绩暂时取不到（上游没答上），稍后再发一次地址",
    );
    return lines.join("\n");
  }
  if (s.settledCount === 0) {
    lines.push("还没有已结算的市场");
  } else if (s.isMarketMaker) {
    lines.push(`已结算 ${s.settledCount} 个市场 · 做市机器人，胜率和 ROI 不适用`);
  } else if (s.truncated) {
    lines.push(`已结算 ${s.settledCount} 个市场以上 · 样本截断，胜率和 ROI 不算`);
  } else {
    const parts = [`已结算 ${s.settledCount} 个市场`];
    if (s.winRate != null) parts.push(`胜率 ${pct(s.winRate)}`);
    if (s.roi != null) parts.push(`ROI ${s.roi >= 0 ? "+" : ""}${pct(s.roi)}`);
    lines.push(parts.join(" · "));
  }
  lines.push(
    s.netPnl != null
      ? `净盈亏 <b>${signed(s.netPnl)}</b>（主页口径，评分用的就是它）`
      : "净盈亏：上游没给",
  );
  return lines.join("\n");
}

function readingText(p: WalletPnlResult): string | null {
  const l = p.latest;
  switch (p.reading) {
    case "trading_led":
      return p.incentiveShare != null
        ? `盈利主要来自买卖本身，返佣和奖励只占 ${Math.round(p.incentiveShare * 100)}%。`
        : "盈利来自买卖本身，没有返佣和奖励。";
    case "incentive_led":
      return `一半以上的盈利来自返佣和奖励（${Math.round((p.incentiveShare ?? 0) * 100)}%），不是买卖本身。`;
    case "incentive_rescued":
      return l?.positionPnl != null && l.walletIncome != null
        ? `买卖本身是亏的（${signed(l.positionPnl)}），靠返佣和奖励（${signed(l.walletIncome)}）才转正。`
        : "买卖本身是亏的，靠返佣和奖励才转正。";
    case "losing":
      return "全口径是亏损的。";
    default:
      return null;
  }
}

function pnlBlock(c: WalletCard): string {
  const p = c.pnl;
  if (!p) {
    return [
      "<b>盈亏拆解</b>",
      c.pnlGap === "failed"
        ? "这次没取到：官方盈亏接口没答上，稍后再试"
        : c.pnlGap === "unhealthy"
          ? `这次没取（${GAP_TEXT.unhealthy}）`
          : `这次没取（${GAP_TEXT.budget}），一分钟后再发一次地址`,
    ].join("\n");
  }
  const l = p.latest;
  if (!l || p.pointCount === 0) {
    return ["<b>盈亏拆解</b>", "官方盈亏曲线里没有这个钱包的数据"].join("\n");
  }
  const lines = [
    `<b>盈亏拆解</b>（官方曲线，截至 ${day(l.ts)}${p.stale ? "，后面还没更新" : ""}）`,
  ];
  const top: string[] = [];
  if (l.economicPnl != null) top.push(`全口径 <b>${signed(l.economicPnl)}</b>`);
  if (l.tradePnl != null) top.push(`主页口径 ${signed(l.tradePnl)}`);
  if (top.length > 0) lines.push(top.join(" · "));
  const parts: string[] = [];
  if (l.positionPnl != null) parts.push(`买卖与持仓 ${signed(l.positionPnl)}`);
  if (l.walletIncome != null) parts.push(`返佣与奖励 ${signed(l.walletIncome)}`);
  if (l.feesNet != null) parts.push(`手续费净支出 ${usdCompact(l.feesNet)}`);
  if (parts.length > 0) lines.push(parts.join(" · "));
  const reading = readingText(p);
  if (reading) lines.push(reading);
  if (p.drawdown) {
    const d = p.drawdown;
    lines.push(
      `最大回撤 ${usdCompact(d.amount)}（${day(d.peakTs)} → ${day(d.troughTs)}，` +
        `${d.recoveredTs != null ? `${day(d.recoveredTs)} 收复` : "还没收复"}）`,
    );
  }
  lines.push("全口径扣了手续费、算上返佣和奖励；只展示，评分仍按主页口径");
  return lines.join("\n");
}

function holdingsBlock(c: WalletCard, base: string): string {
  const h = c.holdings;
  if (!h) {
    const why = c.holdingsFailed
      ? "实时持仓这次没取到（上游没答上）"
      : c.localOnly
        ? `实时持仓这次没取（${GAP_TEXT[c.localOnly]}）`
        : null;
    return [
      "<b>当前大仓</b>",
      why ? `${why}，池内持仓快照里也没有这个钱包` : "池内持仓快照里没有这个钱包",
    ].join("\n");
  }
  if (h.count === 0) return ["<b>当前大仓</b>", "没有还开着的仓"].join("\n");
  const scope =
    h.source === "live"
      ? `实时，${h.truncated ? `只取了市值最大的 ${h.count} 个仓` : `共 ${h.count} 个仓`} · 现值 ${usdCompact(h.totalValue)}`
      : `池内持仓快照 ${stamp(h.asOf)} UTC，${h.truncated ? `只拍了市值最大的 ${h.count} 个仓` : `共 ${h.count} 个仓`} · 现值 ${usdCompact(h.totalValue)}`;
  const lines = [`<b>当前大仓</b>（${scope}）`];
  if (h.source === "snapshot" && c.holdingsFailed) {
    lines.push("实时持仓这次没取到（上游没答上），下面是快照");
  }
  h.top.forEach((x, i) => {
    const title = esc(clip(x.title || x.conditionId.slice(0, 10), 70));
    const named =
      base && x.conditionId
        ? `<a href="${base}/market/${urlSeg(x.conditionId)}">${title}</a>`
        : title;
    lines.push(`${i + 1}. ${named} — ${esc(clip(x.outcome || "?", 30))}`);
    const facts = [`现值 ${usdCompact(x.valueUsd)}`];
    if (x.avgPrice != null && x.curPrice != null) {
      facts.push(`均价 ${cents(x.avgPrice)} → 现价 ${cents(x.curPrice)}`);
    }
    if (x.pnlUsd != null) facts.push(`浮动 ${signed(x.pnlUsd)}`);
    lines.push(`   ${facts.join(" · ")}`);
  });
  return lines.join("\n");
}

/** 钱包卡的 Telegram HTML。 */
export function formatWalletCardTg(
  c: WalletCard,
  opts: { publicUrl?: string } = {},
): string {
  const base = (opts.publicUrl ?? "").trim().replace(/\/+$/, "");
  const who = c.name ? esc(clip(c.name, 40)) : esc(short(c.address));
  const blocks = [
    [`👛 <b>钱包 ${who}</b>`, `<code>${esc(c.address)}</code>`, standing(c.local)].join("\n"),
    statsBlock(c),
    pnlBlock(c),
    holdingsBlock(c, base),
  ];
  const tail: string[] = [];
  const links: string[] = [];
  if (base) links.push(`<a href="${base}/wallet/${urlSeg(c.address)}">完整档案</a>`);
  links.push(`<a href="${escAttr(profileUrl(c.address))}">Polymarket</a>`);
  tail.push(`🔗 ${links.join(" · ")}`);
  if (c.localOnly === "budget") {
    tail.push("⏳ 查询预算用完：这次只读了本地缓存，一分钟后再发一次地址可以取实时数据");
  } else if (c.localOnly === "unhealthy") {
    tail.push("⚠️ 采集引擎状态异常：这次只读了本地缓存，数据可能旧");
  }
  tail.push(VIEW_NOTICE);
  blocks.push(tail.join("\n"));
  return blocks.join("\n\n");
}
