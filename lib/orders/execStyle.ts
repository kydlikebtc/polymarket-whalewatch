import type { DB } from "../db";

// 执行方式标签（拆单聚合 S31，P29）：给一张合单打一个描述性的标签，说它是怎么成交的。只是描述：进钱包页
// 的画像和成交页点开以后的一行，不进评分、触发和推送，也不存表（现算）。
//
// 判法（先判前面的，判中就停）：
//   1. 挂单为主：点名补读（P13）读到的挂单成交金额占这张合单（吃单 + 挂单）的一半以上。没有读完的补读
//      的合单不判这一类（看不到挂单那一半）。
//   2. 一口吃完：吃单成交不超过 2 笔，或者首末笔相隔不超过 5 秒。
//   3. 均匀拆单：吃单成交至少 4 笔，每笔金额的变异系数不超过 0.2，相邻两笔间隔的变异系数不超过 0.5。
//   4. 都不是：混合。
// 变异系数 = 总体标准差 ÷ 平均数。阈值写在 EXEC_STYLE_RULES，以后按 /manage「合单校准」里的分布卡片调。

export const EXEC_STYLE_RULES = {
  /** 挂单成交金额占比超过它就是「挂单为主」（要有读完的补读）。 */
  makerShare: 0.5,
  /** 吃单成交不超过几笔算「一口吃完」。 */
  sweepMaxFills: 2,
  /** 或者首末笔相隔不超过几秒算「一口吃完」。 */
  sweepMaxSpanSec: 5,
  /** 「均匀拆单」至少几笔吃单成交。 */
  evenMinFills: 4,
  /** 「均匀拆单」每笔金额的变异系数上限。 */
  evenMaxUsdCv: 0.2,
  /** 「均匀拆单」相邻间隔的变异系数上限。 */
  evenMaxGapCv: 0.5,
  /** 钱包页画像看近几天的合单。 */
  walletDays: 90,
  /** 管理页分布卡片看近几天的合单。 */
  cardDays: 7,
} as const;

/** 接口参数（/api/wallet/{address}）：只有 exec=1 才算，别的值和不带一样。 */
export const EXEC_PARAM = "exec";
export function execOn(raw: string | null): boolean {
  return raw === "1";
}

export type ExecStyle = "maker" | "sweep" | "even" | "mixed";

export const EXEC_STYLES: readonly ExecStyle[] = [
  "maker",
  "sweep",
  "even",
  "mixed",
];

export const EXEC_STYLE_LABEL: Record<ExecStyle, string> = {
  maker: "挂单为主",
  sweep: "一口吃完",
  even: "均匀拆单",
  mixed: "混合",
};

export interface ExecFill {
  ts: number;
  usd: number;
}

/** 点名补读读到的挂单成交；没有读完的补读是 null。 */
export interface ExecReread {
  makerUsd: number;
}

/** 变异系数（总体标准差 ÷ 平均数）；不到 2 个数或平均数不是正数时是 null。 */
export function cv(xs: readonly number[]): number | null {
  if (xs.length < 2) return null;
  const mean = xs.reduce((s, x) => s + x, 0) / xs.length;
  if (!(mean > 0)) return null;
  const v = xs.reduce((s, x) => s + (x - mean) ** 2, 0) / xs.length;
  return Math.sqrt(v) / mean;
}

/**
 * 一张合单的执行方式。takerFills 是它的吃单成交（含点名补读补上的抓取下限以下的吃单），顺序不限；
 * reread 是读完的补读（没有、没读完、失败都传 null）。一笔吃单都没有、也判不成挂单为主的，是 null。
 */
export function execStyle(
  takerFills: readonly ExecFill[],
  reread: ExecReread | null,
): ExecStyle | null {
  const R = EXEC_STYLE_RULES;
  const takerUsd = takerFills.reduce((s, f) => s + f.usd, 0);
  if (reread != null && reread.makerUsd > 0) {
    const share = reread.makerUsd / (takerUsd + reread.makerUsd);
    if (share > R.makerShare) return "maker";
  }
  if (takerFills.length === 0) return null;
  const sorted = [...takerFills].sort((a, b) => a.ts - b.ts);
  const span = sorted[sorted.length - 1].ts - sorted[0].ts;
  if (sorted.length <= R.sweepMaxFills || span <= R.sweepMaxSpanSec) {
    return "sweep";
  }
  if (sorted.length >= R.evenMinFills) {
    const usdCv = cv(sorted.map((f) => f.usd));
    const gaps = sorted.slice(1).map((f, i) => f.ts - sorted[i].ts);
    const gapCv = cv(gaps);
    if (
      usdCv != null &&
      usdCv <= R.evenMaxUsdCv &&
      gapCv != null &&
      gapCv <= R.evenMaxGapCv
    ) {
      return "even";
    }
  }
  return "mixed";
}

/**
 * 按合单号读库里的成交和补读，现算标签。成交明细已清理（90 天）的合单没有吃单成交，也没有补读，是
 * null。补读：任一种（发出时、收单时）读完（ok）就算有，挂单金额取读完的那几次里最大的。
 */
export function execStylesFor(
  db: DB,
  orderIds: readonly number[],
): Map<number, ExecStyle | null> {
  const out = new Map<number, ExecStyle | null>();
  if (orderIds.length === 0) return out;
  const fills = new Map<number, ExecFill[]>();
  const makers = new Map<number, number>();
  const CHUNK = 500;
  for (let i = 0; i < orderIds.length; i += CHUNK) {
    const ids = orderIds.slice(i, i + CHUNK);
    const marks = ids.map(() => "?").join(", ");
    const rows = db
      .prepare(
        `SELECT order_id AS id, ts, usd FROM order_fills
          WHERE order_id IN (${marks}) AND taker = 1`,
      )
      .all(...ids) as { id: number; ts: number; usd: number }[];
    for (const r of rows) {
      const list = fills.get(r.id) ?? [];
      list.push({ ts: r.ts, usd: r.usd });
      fills.set(r.id, list);
    }
    const rr = db
      .prepare(
        `SELECT order_id AS id, MAX(maker_usd) AS maker FROM order_rereads
          WHERE order_id IN (${marks}) AND status = 'ok' GROUP BY order_id`,
      )
      .all(...ids) as { id: number; maker: number | null }[];
    for (const r of rr) makers.set(r.id, r.maker ?? 0);
  }
  for (const id of orderIds) {
    const m = makers.get(id);
    out.set(
      id,
      execStyle(fills.get(id) ?? [], m == null ? null : { makerUsd: m }),
    );
  }
  return out;
}

export interface ExecStyleShares {
  /** 判出标签的合单数（成交明细已清理的不算）。 */
  orders: number;
  counts: Record<ExecStyle, number>;
  /** 各类占判出的比例；一张都没有时全是 null。 */
  shares: Record<ExecStyle, number | null>;
}

function sharesOf(styles: Iterable<ExecStyle | null>): ExecStyleShares {
  const counts: Record<ExecStyle, number> = {
    maker: 0,
    sweep: 0,
    even: 0,
    mixed: 0,
  };
  let n = 0;
  for (const s of styles) {
    if (s == null) continue;
    counts[s]++;
    n++;
  }
  const shares = Object.fromEntries(
    EXEC_STYLES.map((s) => [s, n > 0 ? counts[s] / n : null]),
  ) as Record<ExecStyle, number | null>;
  return { orders: n, counts, shares };
}

/** 一个钱包近 90 天的合单（影子期和正式、买和卖都算）里四种标签的占比，钱包页出手记录上方那一行。 */
export function walletExecShares(
  db: DB,
  wallet: string,
  nowSec: number,
): ExecStyleShares {
  const ids = (
    db
      .prepare(
        `SELECT id FROM orders WHERE wallet = ? AND first_ts >= ? ORDER BY id`,
      )
      .all(
        wallet.toLowerCase(),
        nowSec - EXEC_STYLE_RULES.walletDays * 86_400,
      ) as { id: number }[]
  ).map((r) => r.id);
  return sharesOf(execStylesFor(db, ids).values());
}

export interface ExecStyleCard extends ExecStyleShares {
  /** 看的窗口起点（秒）。 */
  since: number;
  /** 窗口里的合单总数（含判不出的）。 */
  total: number;
  /** 判不出的（成交明细已清理、一笔吃单都没有）。 */
  unknown: number;
  /** 有读完的补读的合单数（只有它们能判「挂单为主」）。 */
  reread: number;
  rules: typeof EXEC_STYLE_RULES;
}

/** 管理页「合单校准」的执行方式分布卡片：近 7 天全部合单。 */
export function loadExecStyleCard(db: DB, nowSec: number): ExecStyleCard {
  const since = nowSec - EXEC_STYLE_RULES.cardDays * 86_400;
  const ids = (
    db
      .prepare(`SELECT id FROM orders WHERE first_ts >= ? ORDER BY id`)
      .all(since) as { id: number }[]
  ).map((r) => r.id);
  const styles = execStylesFor(db, ids);
  const shares = sharesOf(styles.values());
  const reread = (
    db
      .prepare(
        `SELECT COUNT(DISTINCT r.order_id) AS n FROM order_rereads r
           JOIN orders o ON o.id = r.order_id
          WHERE o.first_ts >= ? AND r.status = 'ok'`,
      )
      .get(since) as { n: number }
  ).n;
  return {
    ...shares,
    since,
    total: ids.length,
    unknown: ids.length - shares.orders,
    reread,
    rules: EXEC_STYLE_RULES,
  };
}
