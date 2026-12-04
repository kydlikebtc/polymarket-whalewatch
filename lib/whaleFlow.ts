import type { DB } from "./db";
import { DEFAULT_FLOW_BASIS, type FlowBasis } from "./flowBasisRules";
import { FLOW_FLOOR_USD, FLOW_HOUR_LINES } from "./flowBuckets";
import { orderRuleOf } from "./orders/feedOrders";
import { HOUR_SEC } from "./seriesRollup";
import {
  FILTER_MIN_USD_CHOICES,
  FILTER_WINDOW_HOURS,
  FILTER_WINDOWS,
  type FilterWindow,
} from "./siteFilterRules";
import {
  WHALE_FLOW_STALE_SEC,
  WHALE_GRID_HOURS,
  WHALE_TIER_FLOORS,
} from "./whaleFlowRules";

export { WHALE_FLOW_STALE_SEC, WHALE_GRID_HOURS, WHALE_TIER_FLOORS };

// 鲸鱼排行页上的两块大单面板(Coinglass 方向第三期 ⑥b,2026-11-11)的读取层:
//   - G22 大单金额分档:1h、4h、24h、7 日里,单笔 $2k–10k、$10k–50k、$50k–100k、
//     $100k–1M、≥$1M 各几笔、多少钱。
//   - G9 鲸鱼时段热力:一周 7 天 × 24 小时,每一格是这个钟点的大单金额。按哪个时区折是
//     访客自己的事,所以这里给的是一小时一个数,页面在浏览器里折(app/whales/whaleFlowView.ts)。
//
// 只读 series_flow_hour(lib/flowBuckets.ts 每小时一行的全站合计:fills / usd 是单笔
// ≥ $2,000 的全部,另有 $10k、$50k、$100k、$1M 四条线),一次最多 672 行,不碰逐市场的
// series_flow_1h。全站 = 所有市场,连不在快照字典里的小市场和短周期涨跌盘都在(和首页
// 指标条的「24h 大单」同一份)。
//
// 口径:
//   - 只算读全了的整点小时(through 到了整点 + 1 小时);没读全的小时不拿来冒充一小时,
//     也不当 0:这一段的数是下限,页面写「≥」和读到了几个小时。
//   - 两块面板都到「最近一个读全了的整点小时」为止(end)。每个整点过后要等下一轮(5 分钟
//     以内)才读全上一小时,这几分钟里 end 还是上一个整点:写出来的时段是完整的,页面写着
//     是哪一段。end 离现在超过 90 分钟就是资金流小时桶停了(stale)。
//   - 分五档要 $100k、$1M 两条线:这两条是 ⑥b 才开始记的,更早的小时(补列时只补得出
//     $10k、$50k)不算进分档,算在 before 里,页面说本站从哪个小时起才分。热力格只要
//     $2k、$10k、$50k 三条线,老的小时也都有。
//   - 按合单(拆单聚合 S24,P22,只在 basis=order 时多给一块 order):同一钱包、同一结果、
//     同一方向的几笔并成一张,按合计分五档,整张归到首笔所在的小时(series_flow_hour 的
//     ord_* 列)。只算读全了、分过合单的整点小时;ord_* 是 NULL 的小时(P22 上线以前,
//     或者那一轮成交窗口截断了)在「本站从哪个小时起按合单分」以前的算 before,以后的算
//     missing,两样都让数成为下限,和上一条的 $100k、$1M 两条线同一个写法。热力格不分口径。
//
// 只是展示和研究读数:不进告警、战绩、评分、信号和推送。

/** 一档(或合计):笔数和金额(美元)。 */
export interface WhaleTierSum {
  fills: number;
  usd: number;
}

export interface WhaleTierWindow {
  /** 这个时间窗几个整点小时。 */
  hours: number;
  /** 其中读全了、分了档的。 */
  read: number;
  /** 本站开始分档(或开始有大单读数)以前的小时。 */
  before: number;
  /** 开始分档以后没读全的小时(引擎停过、成交窗口没盖住):有它们时数是下限。 */
  missing: number;
  /** 五档,顺序同 WHALE_TIER_FLOORS(lib/whaleFlowRules.ts)。 */
  tiers: WhaleTierSum[];
  /** 合计:单笔 ≥ $2,000。 */
  total: WhaleTierSum;
}

export interface WhaleFlowHours {
  /** 第一个小时的开始(秒);一小时一格,从旧到新,一共 WHALE_GRID_HOURS 格。 */
  from: number;
  /**
   * 每小时单笔不小于 $2k、$10k、$50k(FILTER_MIN_USD_CHOICES)的买卖合计,美元;
   * 这一小时没读全是 null。
   */
  byFloor: (number | null)[][];
}

/** 按合单的大单金额分档(只在 basis=order 时有)。 */
export interface WhaleFlowOrder {
  /**
   * 合单的归并规则:合单引擎此刻的配置(页面的口径标签写间隔)。小时桶是按当时的配置切的,
   * 中途改过配置的话,更早的小时用的是旧的那一份。
   */
  rule: { gapSec: number; maxSpanSec: number };
  /** 本站从哪个小时起按合单分;null = 还没有。 */
  since: number | null;
  /**
   * 每个时间窗一份,形状和 windows 一样,只是这里的 fills 是合单张数、一档按合单的合计分,
   * before 是 since 以前的小时。end 是 null 时是 null。
   */
  windows: Record<FilterWindow, WhaleTierWindow> | null;
}

export interface WhaleFlow {
  /** 最近一个读全了的整点小时的结束时刻;null = 还没有读全的小时。 */
  end: number | null;
  /** end 离现在超过 90 分钟。 */
  stale: boolean;
  /** 本站最早的一个大单小时;null = 还没有。 */
  since: number | null;
  /** 本站从哪个小时起分五档;null = 还没有。 */
  tiersSince: number | null;
  /** 大单金额分档,每个时间窗一份;end 是 null 时是 null。 */
  windows: Record<FilterWindow, WhaleTierWindow> | null;
  /** 鲸鱼时段热力:end 往前 4 周,一小时一格;end 是 null 时是 null。 */
  hours: WhaleFlowHours | null;
  /** 按合单的分档:只在 basis=order 时有,不带 basis 的响应里没有这一项。 */
  order?: WhaleFlowOrder;
}

interface HourRow {
  ts: number;
  through: number;
  fills: number;
  usd: number;
  fills_10k: number | null;
  usd_10k: number | null;
  fills_50k: number | null;
  usd_50k: number | null;
  fills_100k: number | null;
  usd_100k: number | null;
  fills_1m: number | null;
  usd_1m: number | null;
}

/** 一小时的五条线(含 $2,000 那条):[笔数, 金额];这一小时没分档是 null。 */
function linesOf(r: HourRow): WhaleTierSum[] | null {
  const out: WhaleTierSum[] = [{ fills: r.fills, usd: r.usd }];
  for (const l of FLOW_HOUR_LINES) {
    const fills = r[`fills_${l.key}`];
    const usd = r[`usd_${l.key}`];
    if (fills == null || usd == null) return null;
    out.push({ fills, usd });
  }
  return out;
}

/** 单笔不小于 floor 的金额:$2,000 是 usd,别的是那条线的列;没有这条线是 null。 */
function usdAtFloor(r: HourRow, floor: number): number | null {
  if (floor === FLOW_FLOOR_USD) return r.usd;
  const line = FLOW_HOUR_LINES.find((l) => l.usd === floor);
  return line ? r[`usd_${line.key}`] : null;
}

const isWhole = (r: HourRow): boolean => r.through >= r.ts + HOUR_SEC;

/**
 * 相邻两条线相减就是一档;最后一档就是最后那条线。一档里没有成交时金额写 0(老的小时补的
 * 线是逐行四舍五入再加的,和 usd 可能差一两美元,不让它冒出一档「0 笔 $1」)。
 */
export function tiersOfLines(lines: WhaleTierSum[]): WhaleTierSum[] {
  return lines.map((l, i) => {
    const next = lines[i + 1];
    const fills = next ? l.fills - next.fills : l.fills;
    const usd = next ? l.usd - next.usd : l.usd;
    return fills > 0
      ? { fills, usd: Math.max(0, usd) }
      : { fills: Math.max(0, fills), usd: 0 };
  });
}

export function readWhaleFlow(
  db: DB,
  nowSec: number,
  basis: FlowBasis = DEFAULT_FLOW_BASIS,
): WhaleFlow {
  const head = db
    .prepare(
      `SELECT ts FROM series_flow_hour WHERE through >= ts + ${HOUR_SEC}
        ORDER BY ts DESC LIMIT 1`,
    )
    .get() as { ts: number } | undefined;
  const since = (
    db.prepare("SELECT MIN(ts) AS t FROM series_flow_hour").get() as {
      t: number | null;
    }
  ).t;
  const tiersSince = (
    db
      .prepare(
        `SELECT MIN(ts) AS t FROM series_flow_hour
          WHERE fills_100k IS NOT NULL AND fills_1m IS NOT NULL`,
      )
      .get() as { t: number | null }
  ).t;
  if (!head) {
    return {
      end: null,
      stale: false,
      since,
      tiersSince,
      windows: null,
      hours: null,
      ...(basis === "order" ? { order: readWhaleFlowOrder(db, null) } : {}),
    };
  }
  const end = head.ts + HOUR_SEC;
  const from = end - WHALE_GRID_HOURS * HOUR_SEC;
  const rows = db
    .prepare(
      `SELECT ts, through, fills, usd, fills_10k, usd_10k, fills_50k, usd_50k,
              fills_100k, usd_100k, fills_1m, usd_1m
         FROM series_flow_hour WHERE ts >= ? AND ts < ?`,
    )
    .all(from, end) as HourRow[];
  const byTs = new Map(rows.map((r) => [r.ts, r]));

  const windows = tierWindows(
    end,
    (h) => {
      const r = byTs.get(h);
      return r && isWhole(r) ? linesOf(r) : null;
    },
    tiersSince,
  );

  const byFloor = FILTER_MIN_USD_CHOICES.map((floor) => {
    const out: (number | null)[] = [];
    for (let h = from; h < end; h += HOUR_SEC) {
      const r = byTs.get(h);
      out.push(r && isWhole(r) ? usdAtFloor(r, floor) : null);
    }
    return out;
  });

  return {
    end,
    stale: nowSec - end > WHALE_FLOW_STALE_SEC,
    since,
    tiersSince,
    windows,
    hours: { from, byFloor },
    ...(basis === "order" ? { order: readWhaleFlowOrder(db, end) } : {}),
  };
}

/**
 * 每个时间窗一份分档。linesAt(h) 是这一小时的五条线,没读全、没分档是 null;since 以前的
 * 这种小时算 before,以后的算 missing。
 */
function tierWindows(
  end: number,
  linesAt: (h: number) => WhaleTierSum[] | null,
  since: number | null,
): Record<FilterWindow, WhaleTierWindow> {
  const windows = {} as Record<FilterWindow, WhaleTierWindow>;
  for (const win of FILTER_WINDOWS) {
    const n = FILTER_WINDOW_HOURS[win];
    const w: WhaleTierWindow = {
      hours: n,
      read: 0,
      before: 0,
      missing: 0,
      tiers: WHALE_TIER_FLOORS.map(() => ({ fills: 0, usd: 0 })),
      total: { fills: 0, usd: 0 },
    };
    for (let h = end - n * HOUR_SEC; h < end; h += HOUR_SEC) {
      const lines = linesAt(h);
      if (!lines) {
        if (since == null || h < since) w.before += 1;
        else w.missing += 1;
        continue;
      }
      w.read += 1;
      tiersOfLines(lines).forEach((t, i) => {
        w.tiers[i].fills += t.fills;
        w.tiers[i].usd += t.usd;
      });
      w.total.fills += lines[0].fills;
      w.total.usd += lines[0].usd;
    }
    windows[win] = w;
  }
  return windows;
}

interface OrderHourRow {
  ts: number;
  through: number;
  ord_n: number | null;
  ord_usd: number | null;
  ord_n_10k: number | null;
  ord_usd_10k: number | null;
  ord_n_50k: number | null;
  ord_usd_50k: number | null;
  ord_n_100k: number | null;
  ord_usd_100k: number | null;
  ord_n_1m: number | null;
  ord_usd_1m: number | null;
}

/** 一小时按合单的五条线:[张数, 金额];没读全、或者这一小时没按合单分(NULL)是 null。 */
function orderLinesOf(r: OrderHourRow): WhaleTierSum[] | null {
  if (r.through < r.ts + HOUR_SEC || r.ord_n == null || r.ord_usd == null) {
    return null;
  }
  const out: WhaleTierSum[] = [{ fills: r.ord_n, usd: r.ord_usd }];
  for (const l of FLOW_HOUR_LINES) {
    const fills = r[`ord_n_${l.key}`];
    const usd = r[`ord_usd_${l.key}`];
    if (fills == null || usd == null) return null;
    out.push({ fills, usd });
  }
  return out;
}

/** 按合单的分档:end 是最近一个读全了的整点小时的结束时刻(null = 还没有)。 */
export function readWhaleFlowOrder(db: DB, end: number | null): WhaleFlowOrder {
  const rule = orderRuleOf(db);
  const since = (
    db
      .prepare(
        "SELECT MIN(ts) AS t FROM series_flow_hour WHERE ord_n IS NOT NULL",
      )
      .get() as { t: number | null }
  ).t;
  if (end == null) {
    return { rule: { ...rule }, since, windows: null };
  }
  const longest = Math.max(
    ...FILTER_WINDOWS.map((w) => FILTER_WINDOW_HOURS[w]),
  );
  const rows = db
    .prepare(
      `SELECT ts, through, ord_n, ord_usd, ord_n_10k, ord_usd_10k, ord_n_50k, ord_usd_50k,
              ord_n_100k, ord_usd_100k, ord_n_1m, ord_usd_1m
         FROM series_flow_hour WHERE ts >= ? AND ts < ?`,
    )
    .all(end - longest * HOUR_SEC, end) as OrderHourRow[];
  const byTs = new Map(rows.map((r) => [r.ts, r]));
  return {
    rule: { ...rule },
    since,
    windows: tierWindows(
      end,
      (h) => {
        const r = byTs.get(h);
        return r ? orderLinesOf(r) : null;
      },
      since,
    ),
  };
}
