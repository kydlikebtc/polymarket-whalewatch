import type { DB } from "../db";
import { perpsSlug } from "./board";
import { perpsCategoryOf } from "./categories";

// 预测盘和永续联动（Y11，T33）：同一个标的在两边的页面互相看得到。
//
// 配对 = （预测盘事件, 永续品种）。事件的范围是本站行情快照里的事件（market_latest 的 event_slug / event_title），
// 品种是 perps_instruments 里没下架的。关键词规则自动生成，三类（规格原文）：
//   - crypto：BTC、ETH、SOL 的价格阶梯和涨跌盘 ↔ 同名永续。标题要提到币（全名不分大小写，代号要大写），还要像
//     价格盘（price / above / below / reach / hit / up or down / 美元数字 / ATH）。
//   - preipo：Pre-IPO 永续 ↔ 公司名相同的上市时间、估值类预测盘。公司名用品种的 base_asset / display_symbol
//     （阶段 4 细化文档：不按 symbol，symbol 带 -USDC 之类的后缀），标题还要提到 IPO、上市、估值、市值。
//     Pre-IPO 名单（lib/perps/categories.ts）现在是空的，所以这一类现在配不出东西；名单补上就有。
//   - macro：油（WTI、Brent、crude oil）、金（gold、XAU）、标普（S&P 500、SPX）↔ 同名预测盘，同样要像价格盘；
//     「gold medal」这种不算。
// 管理页可以手工加、手工删，存在 config 的 perps_pairs_override（JSON {add: [...], remove: [...]}，改动记进
// config_history）；手工的优先：手工删掉的自动规则不再出现，手工加的不管规则配不配得上都出现。
//
// 只读本地表，不碰上游。阶梯盘旁边显示永续现价那一条等 T35（阶梯）做完再接。

export const PAIRS_OVERRIDE_KEY = "perps_pairs_override";
/** 一个品种页最多列几个预测盘事件。 */
export const PAIRS_PER_PERP = 12;

export type PairKind = "crypto" | "preipo" | "macro";

export interface PerpsPairInstrument {
  slug: string;
  display: string;
  baseAsset: string | null;
  /** lib/perps/categories.ts 判出来的品类里是不是 Pre-IPO。 */
  preIpo: boolean;
}

export interface PairEvent {
  eventSlug: string;
  title: string;
}

/** 价格盘的样子：价格词、美元数字、涨跌盘。 */
const PRICE_WORDS =
  /\b(price|prices|above|below|reach|reaches|hit|hits|dip|dips|close|closes|settle|settles|end of|high|low|ath|all[- ]time high)\b|up or down|\$\s?\d/i;
const LISTING_WORDS =
  /\b(ipo|ipos|go public|goes public|going public|list|listed|listing|valuation|valued|market cap|market capitalization)\b/i;

interface CryptoRule {
  base: string;
  name: RegExp;
  ticker: RegExp;
}
const CRYPTO: CryptoRule[] = [
  { base: "BTC", name: /\bbitcoin\b/i, ticker: /\bBTC\b/ },
  { base: "ETH", name: /\b(ethereum|ether)\b/i, ticker: /\bETH\b/ },
  { base: "SOL", name: /\bsolana\b/i, ticker: /\bSOL\b/ },
];

interface MacroRule {
  bases: readonly string[];
  words: RegExp;
  not?: RegExp;
}
const MACRO: MacroRule[] = [
  {
    bases: ["WTI", "BRENT", "OIL", "CL", "USOIL", "UKOIL", "CRUDE"],
    words:
      /\b(crude|wti|brent|oil price|price of oil)\b|\boil\b.*\b(price|\$|barrel|above|below)\b/i,
  },
  {
    bases: ["XAU", "GOLD", "PAXG"],
    words: /\bgold\b|\bxau\b/i,
    not: /\bmedals?\b|\bgold(en)? (glove|ball|boot|cup)\b/i,
  },
  {
    bases: ["SPX", "SP500", "SPY", "US500", "ES", "SPX500"],
    words: /s\s?&\s?p\s?500|\bs&p\b|\bspx\b|\bsp500\b/i,
  },
];

const upper = (s: string | null | undefined) => (s ?? "").trim().toUpperCase();

/** 公司名在标题里：按词边界、不分大小写（SpaceX、OpenAI 这种连写的照样认）。 */
function mentions(title: string, name: string): boolean {
  const n = name.trim();
  if (n.length < 3) return false;
  const esc = n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^A-Za-z0-9])${esc}([^A-Za-z0-9]|$)`, "i").test(title);
}

/** 一个事件标题和一个品种配不配得上；配得上给类别。 */
export function matchPair(
  title: string,
  inst: PerpsPairInstrument,
): PairKind | null {
  const base = upper(inst.baseAsset) || upper(inst.display);
  const disp = upper(inst.display);
  for (const r of CRYPTO) {
    if (base !== r.base && disp !== r.base) continue;
    if (!(r.name.test(title) || r.ticker.test(title))) return null;
    return PRICE_WORDS.test(title) ? "crypto" : null;
  }
  for (const r of MACRO) {
    if (!r.bases.includes(base) && !r.bases.includes(disp)) continue;
    if (!r.words.test(title) || (r.not && r.not.test(title))) return null;
    return PRICE_WORDS.test(title) ? "macro" : null;
  }
  if (inst.preIpo) {
    const names = [inst.baseAsset, inst.display].filter(
      (x): x is string => typeof x === "string" && x.trim().length >= 3,
    );
    if (!names.some((n) => mentions(title, n))) return null;
    return LISTING_WORDS.test(title) ? "preipo" : null;
  }
  return null;
}

// ---------------------------------------------------------------- 手工覆盖

export interface PairRef {
  eventSlug: string;
  perpSlug: string;
}
export interface PairsOverride {
  add: PairRef[];
  remove: PairRef[];
}

const EMPTY_OVERRIDE: PairsOverride = { add: [], remove: [] };
const SLUG_RE = /^[a-z0-9][a-z0-9._-]{0,199}$/;

function cleanRefs(v: unknown): PairRef[] {
  if (!Array.isArray(v)) return [];
  const out: PairRef[] = [];
  const seen = new Set<string>();
  for (const r of v) {
    if (typeof r !== "object" || r === null) continue;
    const o = r as Record<string, unknown>;
    const e =
      typeof o.eventSlug === "string" ? o.eventSlug.trim().toLowerCase() : "";
    const p =
      typeof o.perpSlug === "string" ? o.perpSlug.trim().toLowerCase() : "";
    if (!SLUG_RE.test(e) || !SLUG_RE.test(p)) continue;
    const k = `${e}|${p}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({ eventSlug: e, perpSlug: p });
  }
  return out.slice(0, 500);
}

export function readPairsOverride(db: DB): PairsOverride {
  const row = db
    .prepare("SELECT value FROM config WHERE key = ?")
    .get(PAIRS_OVERRIDE_KEY) as { value: string | null } | undefined;
  if (!row?.value) return EMPTY_OVERRIDE;
  try {
    const j = JSON.parse(row.value) as Record<string, unknown>;
    return { add: cleanRefs(j.add), remove: cleanRefs(j.remove) };
  } catch {
    return EMPTY_OVERRIDE;
  }
}

const key = (r: PairRef) => `${r.eventSlug}|${r.perpSlug}`;

/**
 * 改手工覆盖：add 加一对（同时从 remove 里拿掉），remove 删一对（同时从 add 里拿掉），reset 把这一对的手工
 * 记录清掉（回到规则）。值变了才写，并记进 config_history。
 */
export function editPairsOverride(
  db: DB,
  op: "add" | "remove" | "reset",
  ref: PairRef,
  nowSec: number,
): PairsOverride {
  const [r] = cleanRefs([ref]);
  const cur = readPairsOverride(db);
  if (!r) return cur;
  const k = key(r);
  const add = cur.add.filter((x) => key(x) !== k);
  const remove = cur.remove.filter((x) => key(x) !== k);
  if (op === "add") add.push(r);
  if (op === "remove") remove.push(r);
  const next = { add, remove };
  const value = JSON.stringify(next);
  const prev = db
    .prepare("SELECT value FROM config WHERE key = ?")
    .get(PAIRS_OVERRIDE_KEY) as { value: string | null } | undefined;
  if ((prev?.value ?? JSON.stringify(EMPTY_OVERRIDE)) === value) return next;
  db.transaction(() => {
    db.prepare(
      "INSERT INTO config_history (key, value, changed_at) VALUES (?, ?, ?)",
    ).run(PAIRS_OVERRIDE_KEY, value, nowSec);
    db.prepare("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)").run(
      PAIRS_OVERRIDE_KEY,
      value,
    );
  })();
  return next;
}

// ---------------------------------------------------------------- 配对表

export interface PerpsPair {
  eventSlug: string;
  eventTitle: string;
  perpSlug: string;
  perpDisplay: string;
  /** 规则配上的类别；手工加的是 null。 */
  kind: PairKind | null;
  source: "rule" | "manual";
}

interface InstRow {
  symbol: string;
  display_symbol: string | null;
  base_asset: string | null;
  category: string | null;
}

function instruments(db: DB): PerpsPairInstrument[] {
  const rows = db
    .prepare(
      `SELECT symbol, display_symbol, base_asset, category FROM perps_instruments
       WHERE COALESCE(settled, 0) = 0`,
    )
    .all() as InstRow[];
  return rows.map((r) => ({
    slug: perpsSlug(r.symbol),
    display: r.display_symbol ?? r.symbol,
    baseAsset: r.base_asset,
    // 上游品类 pre_ipo（12-18 实读）或兜底名单里的 base_asset。
    preIpo: perpsCategoryOf(r.category, r.base_asset) === "preipo",
  }));
}

function events(db: DB): PairEvent[] {
  return (
    db
      .prepare(
        `SELECT event_slug AS slug, MAX(event_title) AS title FROM market_latest
         WHERE event_slug IS NOT NULL AND event_slug != '' AND event_title IS NOT NULL
         GROUP BY event_slug`,
      )
      .all() as { slug: string; title: string }[]
  ).map((r) => ({ eventSlug: r.slug, title: r.title }));
}

/** 全部配对：规则配上的，去掉手工删的，加上手工加的（手工加的那一对两边都得还在）。 */
export function computePairs(
  db: DB,
  input: {
    events?: readonly PairEvent[];
    instruments?: readonly PerpsPairInstrument[];
    override?: PairsOverride;
  } = {},
): PerpsPair[] {
  const evs = input.events ?? events(db);
  const insts = input.instruments ?? instruments(db);
  const ov = input.override ?? readPairsOverride(db);
  const removed = new Set(ov.remove.map(key));
  const added = new Set(ov.add.map(key));
  const byEvent = new Map(evs.map((e) => [e.eventSlug, e]));
  const byInst = new Map(insts.map((i) => [i.slug, i]));
  const out: PerpsPair[] = [];
  const seen = new Set<string>();
  for (const e of evs)
    for (const i of insts) {
      const kind = matchPair(e.title, i);
      if (!kind) continue;
      const k = `${e.eventSlug}|${i.slug}`;
      if (removed.has(k) || added.has(k)) continue;
      seen.add(k);
      out.push({
        eventSlug: e.eventSlug,
        eventTitle: e.title,
        perpSlug: i.slug,
        perpDisplay: i.display,
        kind,
        source: "rule",
      });
    }
  for (const r of ov.add) {
    const e = byEvent.get(r.eventSlug);
    const i = byInst.get(r.perpSlug);
    if (!e || !i || seen.has(key(r))) continue;
    out.push({
      eventSlug: e.eventSlug,
      eventTitle: e.title,
      perpSlug: i.slug,
      perpDisplay: i.display,
      kind: matchPair(e.title, i),
      source: "manual",
    });
  }
  return out.sort(
    (a, b) =>
      a.perpDisplay.localeCompare(b.perpDisplay) ||
      a.eventTitle.localeCompare(b.eventTitle),
  );
}

// ---------------------------------------------------------------- 两边页面读的

export interface EventPerp {
  slug: string;
  display: string;
  markPrice: number | null;
  fundingRate: number | null;
  fundingIntervalSec: number | null;
}

/** 预测盘事件页的链接条：这个事件配上的永续品种和现价、资金费率。没有配对是空数组（页面不出链接条）。 */
export function perpsForEvent(db: DB, eventSlug: string): EventPerp[] {
  const slug = eventSlug.trim().toLowerCase();
  const pairs = computePairs(db).filter((p) => p.eventSlug === slug);
  if (!pairs.length) return [];
  const rows = db
    .prepare(
      "SELECT symbol, display_symbol, mark_price, funding_rate, funding_interval_sec FROM perps_instruments",
    )
    .all() as {
    symbol: string;
    display_symbol: string | null;
    mark_price: number | null;
    funding_rate: number | null;
    funding_interval_sec: number | null;
  }[];
  const bySlug = new Map(rows.map((r) => [perpsSlug(r.symbol), r]));
  return pairs.flatMap((p) => {
    const r = bySlug.get(p.perpSlug);
    return r
      ? [
          {
            slug: p.perpSlug,
            display: r.display_symbol ?? r.symbol,
            markPrice: r.mark_price,
            fundingRate: r.funding_rate,
            fundingIntervalSec: r.funding_interval_sec,
          },
        ]
      : [];
  });
}

/** 永续品种页的链接条：配上的预测盘事件（最多 12 个）。 */
export function eventsForPerp(db: DB, perpSlugValue: string): PairEvent[] {
  return computePairs(db)
    .filter((p) => p.perpSlug === perpSlugValue)
    .slice(0, PAIRS_PER_PERP)
    .map((p) => ({ eventSlug: p.eventSlug, title: p.eventTitle }));
}

// ---------------------------------------------------------------- 调研卡

export interface PairsResearch {
  /** 永续大户账户：最新一轮仓位 ∪ 最近一天存的周盈亏榜。 */
  perpsAccounts: number;
  /** 其中在预测盘钱包表（wallet_stats）里的。 */
  inWallets: number;
  /** 其中在聪明钱池（smart_wallets）里的。 */
  inPool: number;
  /** 预测盘钱包表一共几个、聪明钱池一共几个（比例的另一头）。 */
  walletsTotal: number;
  poolTotal: number;
}

/** 地址重合数。只报数量和比例，不下结论：永续地址不一定就是预测盘的代理钱包。 */
export function readPairsResearch(db: DB): PairsResearch {
  const accounts = new Set<string>();
  const round = (
    db.prepare("SELECT MAX(round) AS r FROM perps_positions").get() as {
      r: number | null;
    }
  ).r;
  if (round != null)
    for (const r of db
      .prepare("SELECT DISTINCT account FROM perps_positions WHERE round = ?")
      .all(round) as { account: string }[])
      accounts.add(r.account.toLowerCase());
  try {
    const day = (
      db.prepare("SELECT MAX(day) AS d FROM perps_leaderboard_day").get() as {
        d: string | null;
      }
    ).d;
    if (day)
      for (const r of db
        .prepare("SELECT account FROM perps_leaderboard_day WHERE day = ?")
        .all(day) as { account: string }[])
        accounts.add(r.account.toLowerCase());
  } catch {
    // 没有这张表（旧库）：只用仓位。
  }
  const wallets = new Set(
    (
      db.prepare("SELECT wallet FROM wallet_stats").all() as {
        wallet: string;
      }[]
    ).map((r) => r.wallet.toLowerCase()),
  );
  const pool = new Set(
    (
      db.prepare("SELECT address FROM smart_wallets").all() as {
        address: string;
      }[]
    ).map((r) => r.address.toLowerCase()),
  );
  let inWallets = 0;
  let inPool = 0;
  for (const a of accounts) {
    if (wallets.has(a)) inWallets++;
    if (pool.has(a)) inPool++;
  }
  return {
    perpsAccounts: accounts.size,
    inWallets,
    inPool,
    walletsTotal: wallets.size,
    poolTotal: pool.size,
  };
}
