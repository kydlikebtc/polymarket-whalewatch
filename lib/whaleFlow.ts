import type { DB } from "./db";
import { FLOW_FLOOR_USD, FLOW_HOUR_LINES } from "./flowBuckets";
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

export function readWhaleFlow(db: DB, nowSec: number): WhaleFlow {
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
      const r = byTs.get(h);
      const lines = r && isWhole(r) ? linesOf(r) : null;
      if (!lines) {
        if (tiersSince == null || h < tiersSince) w.before += 1;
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
  };
}
