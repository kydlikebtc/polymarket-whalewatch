import type { DB } from "./db";
import { parseFeeSchedule } from "./fees";
import { gammaJsonArray, gammaNumber, parseGammaTs } from "./gamma";
import {
  fetchGammaPage,
  isRow,
  KEYSET_MAX_LIMIT,
  type GammaFetcher,
  type GammaRow,
} from "./gammaClient";
import { LATEST_FRESH_SEC } from "./marketSnapshot";
import { feePerShare, NEG_SUM_EVENTS_MAX, type FeeInput } from "./yieldRules";

// 负风险事件的价格加总(/yield 的加总偏离表,Coinglass 方向第三期 ④ G17,2026-11-11)。
//
// 负风险事件 = 一个事件下几个互斥的结果,至多一个是 Yes(谁会当选、哪支队夺冠)。列出来
// 的结果里有一个赢,一整套 Yes 到结算就正好值 $1,所以每个结果的 Yes 按卖一各买一股的总价
// 低于 $1,或者按买一各卖一股的总收入高于 $1,才有偏离可言。以后还能加选项的事件
// (negRiskAugmented)不保证这一点,页面上标出来。
//
// 行情快照只有 24h 成交前 1,000 的市场,一个事件的小结果多半不在里面,加不出整套;所以这
// 里另外问 gamma 的 /events(一次 10 个事件,内嵌每个结果的买一卖一、展示价、手续费)。
// 读哪些事件:行情快照里最近两轮见到的负风险市场所属的事件,按事件的 24h 成交从大到小
// 取前 150 个。每 10 分钟一轮,一轮 15 次请求(gamma /events 的上限是每 10 秒 500 次)。
//
// 口径(2026-11-11 探过 gamma 的事件行):
//   - 一个事件里按 negRiskMarketID 分组,一组是一套互斥的结果;没有这个字段的归到 ''。
//   - 进加总的是没结束、已开放的结果。还没开放的占位选项(active = false)不加,记个数;
//     已经结束的结果不加(结算成 No 的不值钱);有一个结束的结果结算成了 Yes,这一组已经
//     有了答案,不记。少于两个结果的组不记。
//   - 卖一加总:每个结果都在收单、都有卖一才算,否则是 null(缺一个就买不齐)。
//   - 买一加总:没有买一(或不收单)的结果按 0 算:卖不掉,留在手里也不会是负的,所以这个
//     数是卖齐能收到的下限。
//   - 展示价加总:每个结果都有展示价才算。
//   - 手续费:每个结果按自己的费率,一股 费率 × p × (1 − p),卖出按同一个公式;有一个结果
//     开了收费、费率却读不懂,那一边的手续费就是 null。
//   - 允许以后再加选项的事件(negRiskAugmented)照算,另外标出来:以后加进来的选项赢了,
//     现在这一套就落空,一整套不一定值 $1。
//
// 只是展示和研究读数:不写 alerts,不进战绩、评分、信号总线和推送。

/** 上游计量标签(运营页的计量表按它分)。 */
export const NEG_SUM_LABEL = "negRiskSums";
/** 一次问 gamma 几个事件:一个结果约 6 KB,十个事件一两 MB。 */
export const NEG_SUM_CHUNK = 10;
/** 这么久没再读到的行删掉(掉出前 150 的事件、一直读不到的事件)。 */
export const NEG_SUM_KEEP_SEC = 2 * 3600;
/** 一次请求最多等多久(大事件一页几 MB)。 */
const NEG_SUM_TIMEOUT_MS = 20_000;

/** neg_risk_sum 的一行:一个事件里的一组互斥结果。 */
export interface NegRiskGroup {
  eventSlug: string;
  /** gamma 的 negRiskMarketID;没有是 ''。 */
  grp: string;
  title: string | null;
  augmented: boolean;
  /** 进了加总的结果(没结束、已开放)。 */
  markets: number;
  /** 其中买一、卖一都有、在收单的。 */
  quoted: number;
  /** 还没开放的占位选项(不加进来)。 */
  inactive: number;
  mid: number | null;
  ask: number | null;
  bid: number | null;
  feeAsk: number | null;
  feeBid: number | null;
  leadLabel: string | null;
  leadPrice: number | null;
  /** 事件的 24h 成交和未平仓量(gamma 给的,整个事件一个数)。 */
  vol24: number | null;
  oi: number | null;
  endTs: number | null;
}

const str = (v: unknown): string | null =>
  typeof v === "string" && v.trim() !== "" ? v.trim() : null;
const unit = (v: unknown): number | null => {
  const n = gammaNumber(v);
  return n != null && n >= 0 && n <= 1 ? n : null;
};
const nonNeg = (v: unknown): number | null => {
  const n = gammaNumber(v);
  return n != null && n >= 0 ? n : null;
};
/** 加总落到百万分之一:0.1 + 0.2 这种浮点尾巴不进库。 */
const tidy = (v: number | null): number | null =>
  v == null ? null : Math.round(v * 1e6) / 1e6;

interface Leg {
  label: string | null;
  /** 展示价(outcomePrices 的第一个)。 */
  price: number | null;
  /** 卖一,0 < p ≤ 1;没有或不收单是 null。 */
  ask: number | null;
  /** 买一,0 < p < 1;没有或不收单是 null。 */
  bid: number | null;
  fee: FeeInput;
}

interface Group {
  legs: Leg[];
  inactive: number;
  /** 有一个结束的结果结算成了 Yes。 */
  decided: boolean;
}

/** gamma 的一行负风险事件 → 它的几组加总;不是负风险事件、已经结束、凑不成一组,是 []。 */
export function parseNegRiskEvent(row: GammaRow): NegRiskGroup[] {
  const slug = str(row.slug);
  if (!slug || row.closed === true) return [];
  const raw = Array.isArray(row.markets) ? row.markets.filter(isRow) : [];
  const negRisk =
    row.negRisk === true ||
    row.enableNegRisk === true ||
    (raw.length > 0 && raw.every((m) => m.negRisk === true));
  if (!negRisk) return [];

  const groups = new Map<string, Group>();
  const seen = new Set<string>();
  for (const m of raw) {
    if (m.negRisk === false) continue;
    const cid =
      typeof m.conditionId === "string" ? m.conditionId.toLowerCase() : "";
    if (cid) {
      if (seen.has(cid)) continue;
      seen.add(cid);
    }
    const key = str(m.negRiskMarketID) ?? "";
    let g = groups.get(key);
    if (!g) {
      g = { legs: [], inactive: 0, decided: false };
      groups.set(key, g);
    }
    const price = unit(gammaJsonArray(m.outcomePrices)[0]);
    if (m.closed === true) {
      if (price != null && price >= 0.99) g.decided = true;
      continue;
    }
    if (m.active === false) {
      g.inactive++;
      continue;
    }
    const accepting = m.acceptingOrders !== false;
    const ask = unit(m.bestAsk);
    const bid = unit(m.bestBid);
    const schedule = parseFeeSchedule(m.feeSchedule);
    g.legs.push({
      label: str(m.groupItemTitle) ?? str(m.question),
      price,
      ask: accepting && ask != null && ask > 0 ? ask : null,
      bid: accepting && bid != null && bid > 0 && bid < 1 ? bid : null,
      fee: {
        feesEnabled: m.feesEnabled === true,
        feeRate: schedule?.rate ?? null,
        feeExponent: schedule?.exponent ?? null,
      },
    });
  }

  const title = str(row.title);
  const augmented = row.negRiskAugmented === true;
  const vol24 = nonNeg(row.volume24hr);
  const oi = nonNeg(row.openInterest);
  const endTs = parseGammaTs(str(row.endDate));
  const out: NegRiskGroup[] = [];
  for (const [grp, g] of groups) {
    if (g.decided || g.legs.length < 2) continue;
    const legs = g.legs;
    const all = <T>(f: (l: Leg) => T | null): T[] | null => {
      const vs: T[] = [];
      for (const l of legs) {
        const v = f(l);
        if (v == null) return null;
        vs.push(v);
      }
      return vs;
    };
    const sum = (vs: number[] | null): number | null =>
      vs == null ? null : vs.reduce((a, b) => a + b, 0);
    const asks = all((l) => l.ask);
    const prices = all((l) => l.price);
    let lead: Leg | null = null;
    for (const l of legs) {
      if (l.price != null && (lead?.price == null || l.price > lead.price)) {
        lead = l;
      }
    }
    out.push({
      eventSlug: slug,
      grp,
      title,
      augmented,
      markets: legs.length,
      quoted: legs.filter((l) => l.ask != null && l.bid != null).length,
      inactive: g.inactive,
      mid: tidy(sum(prices)),
      ask: tidy(sum(asks)),
      bid: tidy(legs.reduce((a, l) => a + (l.bid ?? 0), 0)),
      feeAsk:
        asks == null
          ? null
          : tidy(sum(all((l) => feePerShare(l.ask as number, l.fee)))),
      feeBid: tidy(
        sum(all((l) => (l.bid == null ? 0 : feePerShare(l.bid, l.fee)))),
      ),
      leadLabel: lead?.label ?? null,
      leadPrice: lead?.price ?? null,
      vol24,
      oi,
      endTs,
    });
  }
  return out;
}

/**
 * 这一轮读哪些事件:行情快照里最近两轮见到的负风险市场(不含短周期盘)所属的事件,
 * 按事件的 24h 成交从大到小。快照停了(最近两轮一行都没有)就是空的。
 */
export function pickNegRiskEvents(
  db: DB,
  nowSec: number,
  max: number = NEG_SUM_EVENTS_MAX,
): string[] {
  const rows = db
    .prepare(
      `SELECT event_slug AS slug FROM market_latest
        WHERE seen_at >= ? AND neg_risk = 1 AND short_window = 0
          AND event_slug IS NOT NULL
        GROUP BY event_slug
        ORDER BY COALESCE(MAX(event_vol24), -1) DESC, event_slug
        LIMIT ?`,
    )
    .all(nowSec - LATEST_FRESH_SEC, max) as { slug: string }[];
  return rows.map((r) => r.slug);
}

const UPSERT = `
  INSERT OR REPLACE INTO neg_risk_sum
    (event_slug, grp, read_at, title, augmented, markets, quoted, inactive, mid, ask, bid,
     fee_ask, fee_bid, lead_label, lead_price, vol24, oi, end_ts)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;

/** 存一批读到的事件:这几个事件的行换成这一轮的(凑不成组的事件,旧行删掉)。 */
export function storeNegRiskSums(
  db: DB,
  slugs: readonly string[],
  groups: readonly NegRiskGroup[],
  readAt: number,
): void {
  const ins = db.prepare(UPSERT);
  const drop = db.prepare(
    "DELETE FROM neg_risk_sum WHERE event_slug = ? AND read_at < ?",
  );
  db.transaction(() => {
    for (const g of groups) {
      ins.run(
        g.eventSlug,
        g.grp,
        readAt,
        g.title,
        g.augmented ? 1 : 0,
        g.markets,
        g.quoted,
        g.inactive,
        g.mid,
        g.ask,
        g.bid,
        g.feeAsk,
        g.feeBid,
        g.leadLabel,
        g.leadPrice,
        g.vol24 == null ? null : Math.round(g.vol24),
        g.oi == null ? null : Math.round(g.oi),
        g.endTs,
      );
    }
    for (const s of slugs) drop.run(s, readAt);
  })();
}

export interface NegRiskRead {
  /** 这一轮要读的事件。 */
  events: number;
  /** 其中上游答上来的(所在那一批读到了)。 */
  read: number;
  /** 记下的组。 */
  groups: number;
  /** 没读到的批数,和第一个报错。 */
  failed: number;
  error: string | null;
  /** 时间到了,后面的批没读。 */
  timedOut: boolean;
}

export interface NegRiskDeps {
  fetcher?: GammaFetcher;
  nowSec?: () => number;
  nowMs?: () => number;
  /** 这个时刻(毫秒)以后不再发新的请求。 */
  deadlineMs?: number;
  pause?: () => Promise<void>;
  /** 每读到一批就交出去（阶梯盘读数 T34 借用这些事件行，不再问一次 gamma）。 */
  onRows?: (slugs: readonly string[], rows: readonly GammaRow[]) => void;
}

const yieldToLoop = (): Promise<void> =>
  new Promise((resolve) => setImmediate(resolve));
const errText = (e: unknown): string =>
  e instanceof Error ? e.message : String(e);

/**
 * 读一轮:要读的事件分成十个一批问 gamma,一批存一批。从不抛:一批没读到,那几个事件
 * 的旧读数留着(页面只用 30 分钟以内的),最后把两个小时没再读到的行删掉。
 */
export async function readNegRiskSums(
  db: DB,
  slugs: readonly string[],
  deps: NegRiskDeps = {},
): Promise<NegRiskRead> {
  const clock = deps.nowSec ?? (() => Math.floor(Date.now() / 1000));
  const nowMs = deps.nowMs ?? Date.now;
  const pause = deps.pause ?? yieldToLoop;
  const out: NegRiskRead = {
    events: slugs.length,
    read: 0,
    groups: 0,
    failed: 0,
    error: null,
    timedOut: false,
  };
  for (let i = 0; i < slugs.length; i += NEG_SUM_CHUNK) {
    if (deps.deadlineMs != null && nowMs() >= deps.deadlineMs) {
      out.timedOut = true;
      break;
    }
    const chunk = slugs.slice(i, i + NEG_SUM_CHUNK);
    try {
      const { rows } = await fetchGammaPage(
        "events",
        { slug: [...chunk], limit: KEYSET_MAX_LIMIT },
        {
          label: NEG_SUM_LABEL,
          timeoutMs: NEG_SUM_TIMEOUT_MS,
          ...(deps.fetcher ? { fetcher: deps.fetcher } : {}),
        },
      );
      const asked = new Set(chunk);
      const groups = rows
        .filter((r) => typeof r.slug === "string" && asked.has(r.slug))
        .flatMap(parseNegRiskEvent);
      storeNegRiskSums(db, chunk, groups, clock());
      deps.onRows?.(chunk, rows);
      out.read += chunk.length;
      out.groups += groups.length;
    } catch (e) {
      out.failed++;
      out.error ??= errText(e).slice(0, 200);
    }
    await pause();
  }
  try {
    db.prepare("DELETE FROM neg_risk_sum WHERE read_at < ?").run(
      clock() - NEG_SUM_KEEP_SEC,
    );
  } catch (e) {
    out.error ??= `prune failed: ${errText(e)}`;
  }
  return out;
}
