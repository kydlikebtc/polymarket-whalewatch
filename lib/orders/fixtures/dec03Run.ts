import { DEFAULT_CONDITIONS } from "../../alertConditions";
import { runAlertCycle } from "../../alertEngine";
import type { DB } from "../../db";
import type { Trade } from "../../types";
import { DEFAULT_ORDER_ENGINE } from "../config";
import { OrderEngine } from "../engine";
import { DEC03_ENGINE_FEED } from "./cases";

// 12 月 3 日的整份夹具按轮跑一遍逐笔规则（不推送），engine 为真时合单引擎跟着跑（影子期）。
// 「按订单」视图（P16）和市场卡的合单标记（P17）的验收都在这份库上看案例 A。

/** 成交进上游成交流要晚几秒。 */
const LAG = 5;
/** 一轮几秒。 */
const STEP = 4;
const visible = (feed: readonly Trade[], nowSec: number): Trade[] =>
  feed
    .filter((t) => t.timestamp + LAG <= nowSec && t.timestamp >= nowSec - 3600)
    .sort((a, b) => b.timestamp - a.timestamp);

export const DEC03_FIRST = DEC03_ENGINE_FEED[0].timestamp;
export const DEC03_LAST =
  DEC03_ENGINE_FEED[DEC03_ENGINE_FEED.length - 1].timestamp;
export const DEC03_START = DEC03_FIRST - 10;
export const DEC03_END = DEC03_LAST + 300;
/** 案例 A（钱包 5，Knicks vs. Bucks）首笔的成交时刻。 */
export const CASE_A_FIRST = 1_796_264_212;
/** 案例 A 的市场。 */
export const CASE_A_CID = "0x7544c9c8";

/** 逐笔规则从 DEC03_START 跑到 DEC03_END（不推送）；engine 为真时合单引擎跟着跑（影子期）。 */
export async function runDec03(db: DB, engine: boolean): Promise<void> {
  const eng = engine ? new OrderEngine({ db }) : null;
  eng?.start(DEC03_START, DEFAULT_ORDER_ENGINE.maxSpanSec, DEC03_START);
  for (let now = DEC03_START; now <= DEC03_END; now += STEP) {
    const trades = visible(DEC03_ENGINE_FEED, now);
    await runAlertCycle({
      db,
      fetchTrades: async () => [...trades],
      conditions: DEFAULT_CONDITIONS,
      getAges: async () => ({}),
      minTimestamp: DEC03_START,
      nowSec: now,
      onMatched: eng?.noteMatched,
    });
    await eng?.runRound({
      trades,
      conditions: DEFAULT_CONDITIONS,
      config: DEFAULT_ORDER_ENGINE,
      nowSec: now,
    });
  }
}
