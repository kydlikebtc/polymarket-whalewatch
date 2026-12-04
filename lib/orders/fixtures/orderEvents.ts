import { DEFAULT_CONDITIONS } from "../../alertConditions";
import { runAlertCycle } from "../../alertEngine";
import type { DB } from "../../db";
import type { Trade } from "../../types";
import { DEFAULT_ORDER_ENGINE } from "../config";
import { OrderEngine } from "../engine";
import { fakeTxHash, fakeWallet } from "./dec03";

// 合单事件（拆单聚合 S21，P19）的测试场景：一个钱包按轮跑一段假成交流，五种事件都有。
//   市场 1：买 Yes 两笔并成一张（$80,000，open），过了几分钟加码 $60,000（跨 $100,000 档，add），
//           卖出 15 万份（过半，exit 撤退），最后买对立的 No（flip，指回 Yes 那条链）；
//   市场 2：一张卖出链（open，side SELL）；
//   市场 3：一张买入（open）；
//   市场 4：全小单，四笔各 $6,000（open，smallOnly）。
// 每张合单收单时一条 final。

export const ORDER_EVENTS_WALLET = fakeWallet(61);
export const ORDER_EVENTS_T = 1_802_700_000;
export const ORDER_EVENTS_END = ORDER_EVENTS_T + 3400;

const LAG = 5;
const STEP = 4;

const trade = (o: {
  n: number;
  m: number;
  ts: number;
  usd: number;
  price?: number;
  side?: "BUY" | "SELL";
  other?: boolean;
}): Trade => {
  const price = o.price ?? 0.5;
  return {
    proxyWallet: ORDER_EVENTS_WALLET,
    side: o.side ?? "BUY",
    asset: `${o.other ? 7 : 6}${o.m}`,
    conditionId: `0xc6${o.m}`,
    size: o.usd / price,
    price,
    timestamp: o.ts,
    title: `Order market ${o.m}`,
    slug: `om-${o.m}`,
    eventSlug: `oe-${o.m}`,
    outcome: o.other ? "No" : "Yes",
    outcomeIndex: o.other ? 1 : 0,
    transactionHash: fakeTxHash(6100 + o.n),
  };
};

const T = ORDER_EVENTS_T;

export const ORDER_EVENTS_FEED: readonly Trade[] = [
  trade({ n: 1, m: 1, ts: T, usd: 50_000 }),
  trade({ n: 2, m: 1, ts: T + 20, usd: 30_000 }),
  trade({ n: 3, m: 1, ts: T + 400, usd: 60_000 }),
  trade({ n: 4, m: 1, ts: T + 900, usd: 90_000, price: 0.6, side: "SELL" }),
  trade({ n: 5, m: 1, ts: T + 1500, usd: 40_000, other: true }),
  trade({ n: 6, m: 2, ts: T + 2000, usd: 30_000, side: "SELL" }),
  trade({ n: 7, m: 3, ts: T + 2500, usd: 20_000 }),
  trade({ n: 8, m: 4, ts: T + 3000, usd: 6_000 }),
  trade({ n: 9, m: 4, ts: T + 3030, usd: 6_000 }),
  trade({ n: 10, m: 4, ts: T + 3060, usd: 6_000 }),
  trade({ n: 11, m: 4, ts: T + 3090, usd: 6_000 }),
];

/**
 * 另一段成交流（市场 5，三张买入合单，相隔都超过合单的间隔）：推送开着时加码事件原地换掉的场景。
 * $20,000 开链；$10,000 的加码单让链到 $30,000，过 $25,000 档，写一条加码（记在第 2 张）；没有投递，
 * 这条一直待发，$60,000 那张进来时链到 $90,000，过 $50,000 档，同一条原地换成此刻的累计，记在
 * 第 3 张（lib/orders/follow.ts）。
 */
export const ORDER_REWRITE_FEED: readonly Trade[] = [
  trade({ n: 21, m: 5, ts: T, usd: 20_000 }),
  trade({ n: 22, m: 5, ts: T + 150, usd: 10_000 }),
  trade({ n: 23, m: 5, ts: T + 300, usd: 60_000 }),
];
export const ORDER_REWRITE_END = T + 600;

/**
 * 逐笔规则和合单引擎按轮跑这段成交流（不推送）。live 为真时合单推送开着（mode 记 live；没有投递，
 * 事件都停在待发）。onRound 在每一轮引擎跑完之后调，给测试在中途读库（实时流按轮读新事件）。
 * feed 换一段成交流（默认 ORDER_EVENTS_FEED）。
 */
export async function runOrderEvents(
  db: DB,
  opts: {
    live?: boolean;
    until?: number;
    feed?: readonly Trade[];
    onRound?: (nowSec: number) => void | Promise<void>;
  } = {},
): Promise<void> {
  const engine = new OrderEngine({ db });
  engine.start(T - 10, DEFAULT_ORDER_ENGINE.maxSpanSec, T - 10);
  const config = {
    ...DEFAULT_ORDER_ENGINE,
    push: opts.live ? ("on" as const) : ("off" as const),
  };
  const end = opts.until ?? ORDER_EVENTS_END;
  const feed = opts.feed ?? ORDER_EVENTS_FEED;
  for (let now = T - 10; now <= end; now += STEP) {
    const trades = feed
      .filter((t) => t.timestamp + LAG <= now && t.timestamp >= now - 3600)
      .sort((a, b) => b.timestamp - a.timestamp);
    await runAlertCycle({
      db,
      fetchTrades: async () => [...trades],
      conditions: DEFAULT_CONDITIONS,
      getAges: async () => ({}),
      minTimestamp: T - 10,
      nowSec: now,
      onMatched: engine.noteMatched,
    });
    await engine.runRound({
      trades,
      conditions: DEFAULT_CONDITIONS,
      config,
      nowSec: now,
    });
    await opts.onRound?.(now);
  }
}
