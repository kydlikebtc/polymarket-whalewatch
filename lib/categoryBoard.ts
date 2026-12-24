import { canonicalCategory } from "./categoryTaxonomy";
import { isDefaultRow } from "./boardLists";
import {
  CATEGORY_SETTLED_DAYS,
  CATEGORY_SETTLED_ROWS,
  CATEGORY_SMART_ROWS,
  categorySlug,
  findCategory,
} from "./categoryRules";
import type { DB } from "./db";
import { categoriesFor, type EventCategory } from "./eventCategory";
import {
  emptyCategoryTrend,
  readCategoryTrends,
  type CategoryTrend,
} from "./kpiTrend";
import { buildMarketsBoard } from "./marketsBoard";
import { readSweepRows } from "./overview";
import { FLAT_PRICE_DIFF } from "./overviewRules";
import { categoryTotals, DAY_SEC, HOUR_SEC } from "./seriesRollup";
import { readWipeoutCoverage, type WipeoutGap } from "./settleWipeout";
import { FILTER_CAT_OTHER, filterCatKey } from "./siteFilterRules";
import {
  loadHoldingsAggregate,
  STALE_AFTER_SEC as HOLDINGS_STALE_SEC,
} from "./smartPositions";

// 品类看板的读取层(Coinglass 方向第三期 ② G23,2026-11-11)。
//
// /category 是一张品类的表,/category/[slug] 是一个品类自己的一页。这里一次算出两样东西:
//
//   - 每个品类一行(CategoryStat):市场数和事件数、24h 成交和未平仓量(和 24 小时前那个
//     整点比)、24 小时涨跌家数、近 24 个整点小时的大单、聪明钱池在这个品类的持仓、
//     二级品类、成交最大的市场。品类表和品类页的指标条读的都是它。
//   - 每个品类自己的两张小榜(CategoryDetail):聪明钱押得最重的几个市场、近 7 天结算的
//     市场。只有品类页要。
//
// 品类页上的异动榜、放量榜、热力图、未来 24 小时和总表预览不在这里:它们跟着全局筛选的
// 时间窗和最小金额走,页面直接拿 /api/overview?cat=…(lib/overview.ts),和首页选了这个
// 品类时是同一份数。
//
// 全部读本地表,零上游:行情快照(market_latest、series_sweep)、分品类的整点合计
// (series_cat_1h)、大单小时桶(总表那一层读)、聪明钱持仓快照(smart_positions)、
// 结算清零记录(settle_wipeout)和事件分类缓存(event_category)。路由把结果缓存半分钟。
//
// 口径上要记住的几件事:
//   - 市场数、事件数、24h 成交、未平仓量和二级品类加的是这一轮快照见到的市场(和整点拍
//     分品类合计时读的是同一批,lib/overview.ts 的 readSweepRows),连总表默认不显示的
//     (24h 成交不到 $1k、短周期盘)也在内,和首页的品类资金分布是同一种数法。
//     未平仓量是事件的(gamma 给的),同一个事件只算一次;一个事件的市场都在同一个
//     品类、同一个二级品类里(分类是按事件查的),所以按二级加起来也不会重复。
//   - 「较 24 小时前」和 24 小时前那个整点拍下的同一种合计比(series_cat_1h)。最近一轮
//     快照没读完、那个整点没拍到、那时还没有这个品类,都是 null,不拿别的时刻的数凑。
//   - 涨跌家数只数默认会显示的市场,和首页指标条、总表合计条同一种数法。
//   - 大单是总表那一层的大单净流用的同一份小时桶(近 24 个整点小时、单笔 $2,000 以上,
//     只加读全了的小时),这里把这个品类的市场的买卖合计和笔数加起来。净流不加:每个
//     市场的净流是朝它自己第一个结果的方向,不同市场的加在一起没有意思。只算还在快照里
//     的市场,所以各品类加起来比首页指标条上全站的大单少。
//   - 聪明钱持仓是最新一张持仓快照里池内钱包的仓位市值(两边都算,两边仓位差不多大的
//     对冲钱包不算进任何一边,和 /holdings 一样),快照超过 3 小时没更新就不给。市场的
//     品类按事件分类缓存查:本站从没给这个事件查过分类的(从没进过行情快照),哪个品类
//     都不算,不归到「其他」。
//   - 指标条下面的小走势(24h 成交、未平仓量、大单)见 lib/kpiTrend.ts 的 readCategoryTrends。
//   - 近期结算是结算清零记录(lib/settleWipeout.ts):累计成交 $100,000 以上、一边
//     结成 1 一边结成 0 的市场,结算以后读一次输的一边的持有人。人数、成本是上游前 100 名
//     持有人里的,capped 表示名单满了,只是下限;成本只覆盖查得到成本的那些人。品类同样
//     按事件分类缓存查,查不到的不算。
//
// 只是展示和研究读数:不写任何表,不进告警、战绩、评分、信号总线和推送。

/** 二级品类的一行。 */
export interface CategorySub {
  /** gamma 的二级标签;'' = 上游没给二级。 */
  name: string;
  markets: number;
  vol24: number | null;
  /** 24 小时前那个整点同一个二级品类的 24h 成交;没有参照是 null。 */
  vol24Ref: number | null;
}

/** 品类里 24h 成交最大的市场(默认会显示的里面)。 */
export interface CategoryTopMarket {
  conditionId: string;
  title: string | null;
  eventSlug: string | null;
  outcome0: string | null;
  /** 第一个结果的价格,0–1。 */
  price: number | null;
  vol24: number | null;
}

/** 一个品类的一行:品类表的一行,也是品类页的指标条。 */
export interface CategoryStat {
  /** 筛选里的品类名:gamma 的品类名,上游没给品类的是 FILTER_CAT_OTHER。 */
  key: string;
  /** 品类页地址里的名字(lib/categoryRules.ts 的 categorySlug)。 */
  slug: string;
  /** 这一轮快照见到的市场(连默认不显示的也在内)和事件。 */
  markets: number;
  events: number;
  /** 默认会显示的市场(不是短周期盘、24h 成交够 $1k):榜单和总表从这些里排。 */
  shown: number;
  vol24: number | null;
  /** 24 小时前那个整点这个品类的 24h 成交合计;没有参照是 null。 */
  vol24Ref: number | null;
  /** 事件未平仓量之和(同一个事件只算一次);一个读数都没有是 null。 */
  oi: number | null;
  oiRef: number | null;
  /** 默认会显示的市场里,24 小时价格涨的、跌的、持平(±0.5¢ 以内)的各几个。 */
  breadth: { up: number; down: number; flat: number };
  /** 近 24 个整点小时里单笔 $2,000 以上的主动成交:买卖合计、笔数;一个市场都没有读数是 null。 */
  whale: { usd: number; fills: number } | null;
  /** 聪明钱池在这个品类的持仓:市值合计、几个钱包、几个市场;持仓快照没有或太旧是 null。 */
  smart: { usd: number; wallets: number; markets: number } | null;
  /** 二级品类,按 24h 成交从大到小。 */
  subs: CategorySub[];
  top: CategoryTopMarket | null;
}

export interface CategoryBoard {
  nowSec: number;
  /** 行情快照的状态,和总表(lib/marketsBoard.ts)同一个意思。 */
  asOf: number | null;
  stale: boolean;
  partial: boolean;
  /** 「较 24 小时前」和哪个整点比;没有参照是 null。 */
  refAt: number | null;
  /** 大单看的是近几个整点小时、单笔多少美元起、读全了几个小时(同总表)。 */
  flowWindowHours: number;
  flowMinUsd: number;
  flowHours: number;
  /** 聪明钱持仓快照的时刻;没有或超过 3 小时是 null。 */
  smartAt: number | null;
  /** 这一轮快照里全部市场的市场数和 24h 成交合计(算占比用);没有快照是 0 和 null。 */
  markets: number;
  vol24: number | null;
  /** 快照里有市场的品类,按 24h 成交从大到小。 */
  rows: CategoryStat[];
}

/** 聪明钱在一个市场一边的人头和市值。 */
export interface CategorySmartSide {
  outcome: string;
  wallets: number;
  usd: number;
}

export interface CategorySmartMarket {
  conditionId: string;
  title: string;
  eventSlug: string;
  /** 人多的那一边(同人数比市值)。 */
  lead: CategorySmartSide;
  /** 另一边;没有池内钱包是 null。 */
  other: CategorySmartSide | null;
  /** 两边仓位差不多大、不算进任何一边的钱包数。 */
  hedged: number;
}

/** 近期结算的一行(settle_wipeout)。 */
export interface CategorySettled {
  conditionId: string;
  title: string | null;
  eventSlug: string | null;
  eventTitle: string | null;
  closedAt: number;
  /** 结成 1 的那个结果。 */
  winner: string | null;
  /** 累计成交(美元)。 */
  vol: number | null;
  /** 输的一边的持有人数(上游前 100 名);null = 名单没读到,不是没人。 */
  holders: number | null;
  /** 名单满了(100 人):人数、成本都只是下限。 */
  capped: boolean;
  /** 输的一边查得到成本的那些人的建仓成本合计;一个都查不到是 null。 */
  cost: number | null;
  /** cost 覆盖了整个输的一边:名单没满,每个人都查得到成本。 */
  costComplete: boolean;
}

export interface CategoryDetail {
  key: string;
  slug: string;
  /** 这一轮快照里没有这个品类的市场时,数全是 0 和 null。 */
  stat: CategoryStat;
  /** 聪明钱押得最重的几个市场(和 /holdings 一样的排法);持仓快照没有或太旧是 null。 */
  smart: { total: number; markets: CategorySmartMarket[] } | null;
  settled: {
    /** 近 24 小时、近 7 天本站记下了这个品类几个结算。 */
    day: number;
    week: number;
    /** 最新的几个。 */
    rows: CategorySettled[];
    /** 结算记录从哪个结算时刻开始;还没跑过是 null。 */
    since: number | null;
    /** 近 7 天里没列到的几段(lib/settleWipeout.ts 的 readWipeoutCoverage)。 */
    gaps: WipeoutGap[];
  };
  /** 指标条下面的小走势(lib/kpiTrend.ts 的 readCategoryTrends)。 */
  trend: CategoryTrend;
}

/** 一次读库得到的全部东西:品类表,和每个品类的那两张小榜。 */
export interface CategorySource {
  board: CategoryBoard;
  /** 按品类名(筛选里的那个名字)。快照、持仓、结算记录里出现过的品类都有。 */
  details: Map<string, CategoryDetail>;
}

/** /api/category?slug=… 的响应:品类表加上地址里那个品类;没有这个品类,detail 是 null。 */
export interface CategoryPage extends CategoryBoard {
  detail: CategoryDetail | null;
}

/** 一次 IN 查询最多带几个事件。 */
const IN_CHUNK = 500;

const addNullable = (a: number | null, b: number | null): number | null =>
  b == null ? a : (a ?? 0) + b;
const round0 = (v: number | null): number | null =>
  v == null ? null : Math.round(v);

function emptyStat(key: string): CategoryStat {
  return {
    key,
    slug: categorySlug(key),
    markets: 0,
    events: 0,
    shown: 0,
    vol24: null,
    vol24Ref: null,
    oi: null,
    oiRef: null,
    breadth: { up: 0, down: 0, flat: 0 },
    whale: null,
    smart: null,
    subs: [],
    top: null,
  };
}

const catKey = (category: string): string =>
  category === "" ? FILTER_CAT_OTHER : category;
const subKey = (category: string, subcategory: string): string =>
  `${category}\u0000${subcategory}`;

/** 24 小时前那个整点拍的分品类合计(series_cat_1h);那个整点没拍到是 null。 */
function readRef(
  db: DB,
  asOf: number,
): {
  at: number;
  byCat: Map<string, { vol24: number | null; oi: number | null }>;
  bySub: Map<string, number | null>;
} | null {
  const at = Math.round((asOf - DAY_SEC) / HOUR_SEC) * HOUR_SEC;
  const rows = db
    .prepare(
      "SELECT category, subcategory, vol24, oi FROM series_cat_1h WHERE ts = ?",
    )
    .all(at) as {
    category: string;
    subcategory: string;
    vol24: number | null;
    oi: number | null;
  }[];
  if (rows.length === 0) return null;
  const byCat = new Map<string, { vol24: number | null; oi: number | null }>();
  const bySub = new Map<string, number | null>();
  for (const r of rows) {
    const key = catKey(r.category);
    const c = byCat.get(key) ?? { vol24: null, oi: null };
    c.vol24 = addNullable(c.vol24, r.vol24);
    c.oi = addNullable(c.oi, r.oi);
    byCat.set(key, c);
    bySub.set(subKey(r.category, r.subcategory), r.vol24);
  }
  return { at, byCat, bySub };
}

/** 事件分类缓存,分批查(持仓快照里的事件有好几千个)。 */
function eventCategories(
  db: DB,
  slugs: string[],
): Record<string, EventCategory> {
  const uniq = [...new Set(slugs.filter((s) => s !== ""))];
  const out: Record<string, EventCategory> = {};
  for (let i = 0; i < uniq.length; i += IN_CHUNK) {
    Object.assign(out, categoriesFor(db, uniq.slice(i, i + IN_CHUNK)));
  }
  return out;
}

interface SettledDbRow {
  conditionId: string;
  closedAt: number;
  title: string | null;
  eventSlug: string | null;
  eventTitle: string | null;
  winner: string | null;
  vol: number | null;
  holders: number | null;
  capped: number;
  cost: number | null;
  costHolders: number | null;
  known: string | null;
  category: string | null;
}

/** 读库:品类表和每个品类的两张小榜。nowSec 由调用方给,便于测试。 */
export function readCategorySource(db: DB, nowSec: number): CategorySource {
  // 大单按默认的口径读(近 24 个整点小时、单笔 $2,000 起):指标条不跟筛选走。
  const board = buildMarketsBoard(db, nowSec, { spark: false });
  const out: CategoryBoard = {
    nowSec,
    asOf: board.asOf,
    stale: board.stale,
    partial: board.partial,
    refAt: null,
    flowWindowHours: board.flowWindowHours,
    flowMinUsd: board.flowMinUsd,
    flowHours: board.flowHours,
    smartAt: null,
    markets: 0,
    vol24: null,
    rows: [],
  };
  const stats = new Map<string, CategoryStat>();
  const statOf = (key: string): CategoryStat => {
    let s = stats.get(key);
    if (!s) {
      s = emptyStat(key);
      stats.set(key, s);
    }
    return s;
  };

  // ---- 快照里的市场
  if (board.asOf != null && board.rows.length > 0) {
    const sweepRows = readSweepRows(db, board.asOf);
    // 最近一轮没读完:这一边的合计可能缺一截,不和 24 小时前比。
    const ref = board.partial ? null : readRef(db, board.asOf);
    out.refAt = ref?.at ?? null;
    let total = 0;
    for (const r of sweepRows) total += r.vol24 ?? 0;
    out.markets = sweepRows.length;
    out.vol24 = Math.round(total);

    for (const t of categoryTotals(sweepRows)) {
      const s = statOf(catKey(t.category));
      s.markets += t.markets;
      s.events += t.events;
      s.vol24 = addNullable(s.vol24, t.vol24);
      s.oi = addNullable(s.oi, t.oi);
      s.subs.push({
        name: t.subcategory,
        markets: t.markets,
        vol24: round0(t.vol24),
        vol24Ref: ref
          ? (ref.bySub.get(subKey(t.category, t.subcategory)) ?? null)
          : null,
      });
    }
    for (const s of stats.values()) {
      s.vol24 = round0(s.vol24);
      s.oi = round0(s.oi);
      const r = ref?.byCat.get(s.key);
      s.vol24Ref = r?.vol24 ?? null;
      s.oiRef = r?.oi ?? null;
      s.subs.sort(
        (a, b) =>
          (b.vol24 ?? -1) - (a.vol24 ?? -1) ||
          (a.name < b.name ? -1 : a.name > b.name ? 1 : 0),
      );
    }

    for (const r of board.rows) {
      const s = statOf(filterCatKey(r.category));
      if (r.flowGross != null) {
        s.whale = {
          usd: (s.whale?.usd ?? 0) + r.flowGross,
          fills: (s.whale?.fills ?? 0) + (r.flowN ?? 0),
        };
      }
      if (!isDefaultRow(r)) continue;
      s.shown += 1;
      if (s.top == null || (r.vol24 ?? 0) > (s.top.vol24 ?? 0)) {
        s.top = {
          conditionId: r.conditionId,
          title: r.title,
          eventSlug: r.eventSlug,
          outcome0: r.outcome0,
          price: r.price,
          vol24: r.vol24,
        };
      }
      if (r.ch24h == null) continue;
      if (r.ch24h > FLAT_PRICE_DIFF) s.breadth.up += 1;
      else if (r.ch24h < -FLAT_PRICE_DIFF) s.breadth.down += 1;
      else s.breadth.flat += 1;
    }
    for (const s of stats.values()) {
      if (s.whale) s.whale.usd = Math.round(s.whale.usd);
    }
  }

  // ---- 小走势:大单只加这一轮快照里的市场,和上面的大单是同一批。
  const marketCategory = new Map<number, string>();
  for (const r of board.asOf == null ? [] : board.rows) {
    if (r.marketId != null)
      marketCategory.set(r.marketId, filterCatKey(r.category));
  }
  const trends = readCategoryTrends(db, nowSec, marketCategory);

  const details = new Map<string, CategoryDetail>();
  const detailOf = (key: string): CategoryDetail => {
    let d = details.get(key);
    if (!d) {
      d = {
        key,
        slug: categorySlug(key),
        stat: stats.get(key) ?? emptyStat(key),
        smart: null,
        settled: { day: 0, week: 0, rows: [], since: null, gaps: [] },
        trend: trends.byKey.get(key) ?? emptyCategoryTrend(trends.from),
      };
      details.set(key, d);
    }
    return d;
  };
  for (const key of stats.keys()) detailOf(key);

  // ---- 聪明钱持仓
  const agg = loadHoldingsAggregate(db);
  const smartFresh =
    agg.snapshotAt != null && nowSec - agg.snapshotAt <= HOLDINGS_STALE_SEC;
  if (smartFresh) {
    out.smartAt = agg.snapshotAt;
    const cats = eventCategories(
      db,
      agg.markets.map((m) => m.eventSlug ?? ""),
    );
    const wallets = new Map<string, Set<string>>();
    const smartOf = (d: CategoryDetail) => {
      if (!d.smart) d.smart = { total: 0, markets: [] };
      if (!d.stat.smart) d.stat.smart = { usd: 0, wallets: 0, markets: 0 };
      return { list: d.smart, sum: d.stat.smart };
    };
    // agg.markets 已经按 /holdings 的排法排好了:人多的一边人数、再看市值。
    for (const m of agg.markets) {
      const c = m.eventSlug ? cats[m.eventSlug] : undefined;
      if (!c) continue;
      const d = detailOf(filterCatKey(c.category));
      const { list, sum } = smartOf(d);
      let set = wallets.get(d.key);
      if (!set) {
        set = new Set();
        wallets.set(d.key, set);
      }
      for (const side of m.sides) {
        sum.usd += side.valueUsd;
        for (const w of side.wallets) set.add(w.wallet);
      }
      sum.markets += 1;
      list.total += 1;
      if (list.markets.length < CATEGORY_SMART_ROWS) {
        const [lead, other] = m.sides;
        list.markets.push({
          conditionId: m.conditionId,
          title: m.title,
          eventSlug: m.eventSlug,
          lead: {
            outcome: lead.outcome,
            wallets: lead.walletCount,
            usd: Math.round(lead.valueUsd),
          },
          other: other
            ? {
                outcome: other.outcome,
                wallets: other.walletCount,
                usd: Math.round(other.valueUsd),
              }
            : null,
          hedged: m.hedged.length,
        });
      }
    }
    for (const d of details.values()) {
      const { sum } = smartOf(d);
      sum.usd = Math.round(sum.usd);
      sum.wallets = wallets.get(d.key)?.size ?? 0;
    }
  }

  // ---- 近期结算
  const coverage = readWipeoutCoverage(db);
  const from = nowSec - CATEGORY_SETTLED_DAYS * DAY_SEC;
  const gaps = coverage.gaps.filter((g) => g.to > from && g.from < nowSec);
  const settled = db
    .prepare(
      `SELECT w.condition_id AS conditionId, w.closed_at AS closedAt, w.title,
              w.event_slug AS eventSlug, w.event_title AS eventTitle,
              w.winner_name AS winner, w.vol, w.holders, w.capped, w.cost,
              w.cost_holders AS costHolders,
              ec.event_slug AS known, ec.category
         FROM settle_wipeout w
         LEFT JOIN event_category ec ON ec.event_slug = w.event_slug
        WHERE w.closed_at > ? AND w.closed_at <= ?
        ORDER BY w.closed_at DESC, w.id DESC`,
    )
    .all(from, nowSec) as SettledDbRow[];
  for (const r of settled) {
    if (r.known == null) continue;
    const s = detailOf(filterCatKey(r.category)).settled;
    s.week += 1;
    if (r.closedAt > nowSec - DAY_SEC) s.day += 1;
    if (s.rows.length >= CATEGORY_SETTLED_ROWS) continue;
    s.rows.push({
      conditionId: r.conditionId,
      title: r.title,
      eventSlug: r.eventSlug,
      eventTitle: r.eventTitle,
      closedAt: r.closedAt,
      winner: r.winner,
      vol: r.vol,
      holders: r.holders,
      capped: r.capped === 1,
      cost: r.cost,
      costComplete:
        r.capped !== 1 &&
        r.holders != null &&
        r.cost != null &&
        r.costHolders === r.holders,
    });
  }
  for (const d of details.values()) {
    d.settled.since = coverage.since;
    d.settled.gaps = gaps;
  }

  out.rows = [...stats.values()]
    .filter((s) => s.markets > 0 || s.shown > 0)
    .sort(
      (a, b) =>
        (b.vol24 ?? -1) - (a.vol24 ?? -1) ||
        (a.key < b.key ? -1 : a.key > b.key ? 1 : 0),
    );
  return { board: out, details };
}

/**
 * 地址里的品类:找到了就带上它那一页的东西,没有这个品类 detail 是 null。归并之前的旧地址
 * (/category/iran)打开的是它现在归到的那个品类。
 */
export function categoryPageOf(
  src: CategorySource,
  slug: string,
): CategoryPage {
  const all = [...src.details.values()];
  return {
    ...src.board,
    detail:
      findCategory(all, slug) ??
      findCategory(
        all,
        categorySlug(canonicalCategory(slug.replaceAll("-", " "))),
      ),
  };
}
