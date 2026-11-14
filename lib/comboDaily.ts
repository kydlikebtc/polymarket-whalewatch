import { comboHead } from "./comboFills";
import { COMBO_KEEP_DAYS } from "./comboRules";
import type { DB } from "./db";

// 组合单每天的笔数和金额(图表化 V27,2026-11-14):/combos 指标条下面那两格柱子的数。零上游,
// 只读本地 combo_fills(引擎每分钟收一次 ≥ $1,000 的组合单成交,留 COMBO_KEEP_DAYS 天),
// 按 UTC 日数买入:笔数、金额、几个钱包。和指标条的「近 24 小时」同一个口径(只数买入,收录门槛
// 以上),不跟页面的筛选走。
//
//   - 从库里最早一笔买入那天(最多往回 COMBO_KEEP_DAYS 天)画到今天,每天一格;那天没有买入是 0。
//   - 第一天和今天都只收了一部分(第一天是开始收或被清理切了一半,今天还没过完):partial,
//     画浅,读数是下限。
//   - 引擎停了的日子也读成少,这里分不出来,页面的口径里说了。
//
// 只是展示:不进战绩、信号和告警。

export interface ComboDaily {
  /** 每一格的 UTC 日(YYYY-MM-DD),连续;没有买入是空的。 */
  days: string[];
  /** 买入笔数。 */
  fills: number[];
  /** 买入金额(整美元)。 */
  usd: number[];
  /** 买入的钱包数(去重)。 */
  wallets: number[];
  /** 只收了一部分的格(第一天、今天):下标。 */
  partial: number[];
}

const DAY = 86_400;
const dayOf = (sec: number): string =>
  new Date(sec * 1000).toISOString().slice(0, 10);

export function readComboDaily(db: DB, nowSec: number): ComboDaily {
  const today = Math.floor(nowSec / DAY);
  const floor = today - (COMBO_KEEP_DAYS - 1);
  const rows = db
    .prepare(
      `SELECT CAST(ts / 86400 AS INTEGER) AS d, COUNT(*) AS n, SUM(usd) AS usd,
              COUNT(DISTINCT wallet) AS w
         FROM combo_fills
        WHERE side = 'BUY' AND ts >= ? AND ts < ?
        GROUP BY d`,
    )
    .all(floor * DAY, (today + 1) * DAY) as {
    d: number;
    n: number;
    usd: number;
    w: number;
  }[];
  if (rows.length === 0) {
    return { days: [], fills: [], usd: [], wallets: [], partial: [] };
  }
  const first = rows.reduce((m, r) => Math.min(m, r.d), today);
  const len = today - first + 1;
  const fills = new Array<number>(len).fill(0);
  const usd = new Array<number>(len).fill(0);
  const wallets = new Array<number>(len).fill(0);
  for (const r of rows) {
    const i = r.d - first;
    fills[i] = r.n;
    usd[i] = Math.round(r.usd);
    wallets[i] = r.w;
  }
  const days = Array.from({ length: len }, (_, i) => dayOf((first + i) * DAY));
  const partial = len === 1 ? [0] : [0, len - 1];
  return { days, fills, usd, wallets, partial };
}

// 页面每 60 秒拉一次 /api/combos:按库里组合单的变化(comboHead)和今天记一份。
let memo: { key: string; value: ComboDaily } | null = null;

export function readComboDailyCached(db: DB, nowSec: number): ComboDaily {
  const key = `${db.name}|${comboHead(db)}|${Math.floor(nowSec / DAY)}`;
  if (memo?.key === key) return memo.value;
  const value = readComboDaily(db, nowSec);
  memo = { key, value };
  return value;
}
