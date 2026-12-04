import { openDb, type DB } from "../../db";
import { collectFirehoseEvidence } from "../../discovery";
import { DEFAULT_DISAGREEMENT, detectDisagreement } from "../../disagreement";
import { parseStrategyForTest } from "../../follow";
import {
  DETECTORS,
  type DetectorCtx,
  type FollowCandidate,
} from "../../followCandidate";
import type { SmartTag } from "../../smartWallets";
import type { Trade } from "../../types";

// 巨鲸档候选的回放样本(拆单聚合 S25,P23 验收 1):一段确定的成交流,按策略循环的节奏(每 5 分钟
// 一轮、近 6 小时的窗口)喂给种子里 source 是 heavy 或 confluence 的每一档的检测器,记下每一轮的
// 候选。只用 P23 之前就有的接口,所以在改动前的代码上也跑得动:改动前(88aa86f)跑出来的存成
// heavyWindow.golden.json,改动后的测试对着它逐字段比(lib/sourceHeavy.order.test.ts)。
//
// 成交流:2026-11-20 12:00 UTC 前 6 小时到后 1 小时,30 个假钱包、8 个假市场。单笔金额从 $2k
// 到 $250k 都有,三成的出手拆成 2 到 5 笔(相邻 10 到 150 秒);另外写死几个场景:一张 3 万拆成
// 3 笔、一张 6 万拆成 3 笔(验收 2 那种)、单笔 7 万、单笔 16 万、同一笔成交重复出现两次、做市商
// 的大单、名单外钱包的大单、两个聪明钱各买 6 千跟在一笔巨鲸后面(信号共振)。钱包:20 个在聪明钱
// 池里(分数 55 到 95,两个没分),1 个做市商,其余不在池里。全是假的。

/** 起点:2026-11-20 12:00:00 UTC。回放从这一刻起每 5 分钟一轮,共 12 轮。 */
export const HEAVY_WINDOW_T0 = Date.UTC(2026, 10, 20, 12, 0, 0) / 1000;
const ROUND_SEC = 300;
const WINDOW_SEC = 6 * 3600;
export const HEAVY_WINDOW_ROUNDS = 12;

/** mulberry32:够用的确定性随机数。 */
function rng(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const heavyWallet = (n: number): string =>
  `0xa23${String(n).padStart(37, "0")}`;
const cid = (m: number): string => `0xc23${String(m).padStart(61, "0")}`;

/** 聪明钱池:1–20 在池里(17、18 没分),21 是做市商,22–30 不在池里。 */
export function heavyWindowSmart(): Map<string, SmartTag> {
  const out = new Map<string, SmartTag>();
  for (let n = 1; n <= 20; n++) {
    out.set(heavyWallet(n), {
      score: n === 17 || n === 18 ? null : 55 + ((n * 7) % 41),
      winRate: 0.6,
      netPnl: 100_000,
      isWhitelist: true,
    });
  }
  out.set(heavyWallet(21), {
    score: 90,
    winRate: 0.6,
    netPnl: 100_000,
    isWhitelist: true,
    isMarketMaker: true,
  });
  return out;
}

/** 固定的成交流(同一个种子每次一样),按成交时间排好。 */
export function heavyWindowTrades(): Trade[] {
  const r = rng(23);
  const out: Trade[] = [];
  let tx = 0;
  const push = (o: {
    w: number;
    m: number;
    ts: number;
    usd: number;
    side: "BUY" | "SELL";
    outcome: number;
    price: number;
    hash?: string;
  }): void => {
    out.push({
      proxyWallet: heavyWallet(o.w),
      side: o.side,
      asset: `23${o.m}${o.outcome}`,
      conditionId: cid(o.m),
      size: o.usd / o.price,
      price: o.price,
      timestamp: o.ts,
      title: `Heavy window market ${o.m}`,
      slug: `heavy-window-${o.m}`,
      eventSlug: `heavy-window-e${o.m}`,
      outcome: o.outcome === 0 ? "Yes" : "No",
      outcomeIndex: o.outcome,
      transactionHash: o.hash ?? `0xa2${String(++tx).padStart(62, "0")}`,
    });
  };
  const from = HEAVY_WINDOW_T0 - WINDOW_SEC;
  const to = HEAVY_WINDOW_T0 + HEAVY_WINDOW_ROUNDS * ROUND_SEC;
  const sizeOf = (): number => {
    const u = r();
    if (u < 0.55) return 2_000 + Math.floor(r() * 8_000);
    if (u < 0.8) return 10_000 + Math.floor(r() * 30_000);
    if (u < 0.95) return 40_000 + Math.floor(r() * 60_000);
    return 100_000 + Math.floor(r() * 150_000);
  };
  // 260 次出手:一半撒在整段里,一半压在回放的这一小时前后(新鲜度窗口里才有候选)。
  for (let i = 0; i < 260; i++) {
    const start =
      i % 2 === 0
        ? from + Math.floor(r() * (to - from))
        : HEAVY_WINDOW_T0 -
          1800 +
          Math.floor(r() * (to - HEAVY_WINDOW_T0 + 1800));
    const w = 1 + Math.floor(r() * 30);
    const m = 1 + Math.floor(r() * 8);
    const side = r() < 0.75 ? "BUY" : "SELL";
    const outcome = r() < 0.6 ? 0 : 1;
    const price = Math.round((0.08 + r() * 0.84) * 1000) / 1000;
    const total = sizeOf();
    const n = r() < 0.3 ? 2 + Math.floor(r() * 4) : 1;
    let ts = start;
    for (let k = 0; k < n; k++) {
      push({ w, m, ts, usd: Math.round(total / n), side, outcome, price });
      ts += 10 + Math.floor(r() * 140);
    }
  }
  // 写死的场景,都在回放的第 3 轮(T0 + 600)之前不久。
  const s = HEAVY_WINDOW_T0 + 420;
  // 验收 2 那种:一个聪明钱 6 万拆成 3 笔,各 2 万,相邻 40 秒。
  for (let k = 0; k < 3; k++)
    push({
      w: 3,
      m: 1,
      ts: s + k * 40,
      usd: 20_000,
      side: "BUY",
      outcome: 0,
      price: 0.4,
    });
  // 3 万拆成 3 笔(不过 5 万线)。
  for (let k = 0; k < 3; k++)
    push({
      w: 4,
      m: 2,
      ts: s + k * 30,
      usd: 10_000,
      side: "BUY",
      outcome: 1,
      price: 0.55,
    });
  // 单笔 7 万,后面两个聪明钱各买 6 千(信号共振:巨鲸族 + 共识族,三个不同钱包)。
  push({ w: 5, m: 3, ts: s, usd: 70_000, side: "BUY", outcome: 0, price: 0.3 });
  push({
    w: 6,
    m: 3,
    ts: s + 60,
    usd: 6_000,
    side: "BUY",
    outcome: 0,
    price: 0.31,
  });
  push({
    w: 7,
    m: 3,
    ts: s + 90,
    usd: 6_000,
    side: "BUY",
    outcome: 0,
    price: 0.31,
  });
  // 单笔 16 万(超级巨鲸),同一笔成交重复出现一次(翻页边界重发)。
  push({
    w: 8,
    m: 4,
    ts: s + 30,
    usd: 160_000,
    side: "BUY",
    outcome: 1,
    price: 0.62,
    hash: "0xa2dup",
  });
  push({
    w: 8,
    m: 4,
    ts: s + 30,
    usd: 160_000,
    side: "BUY",
    outcome: 1,
    price: 0.62,
    hash: "0xa2dup",
  });
  // 做市商和名单外钱包的大单:哪一档都不该有候选。
  push({
    w: 21,
    m: 5,
    ts: s + 10,
    usd: 90_000,
    side: "BUY",
    outcome: 0,
    price: 0.5,
  });
  push({
    w: 25,
    m: 5,
    ts: s + 20,
    usd: 90_000,
    side: "BUY",
    outcome: 1,
    price: 0.5,
  });
  out.sort((a, b) => a.timestamp - b.timestamp);
  return out;
}

/** 回放里比的档:种子里 source 是 heavy 或 confluence 的每一档(按档名)。 */
export function heavyWindowTiers(): {
  name: string;
  paramsJson: string;
  id: number;
}[] {
  const db = openDb(":memory:");
  try {
    return (
      db
        .prepare(
          "SELECT id, name, params_json FROM follow_strategies ORDER BY id",
        )
        .all() as { id: number; name: string; params_json: string }[]
    )
      .filter((r) => {
        const src = (JSON.parse(r.params_json) as { source?: string }).source;
        return src === "heavy" || src === "confluence";
      })
      .map((r) => ({ name: r.name, paramsJson: r.params_json, id: r.id }));
  } finally {
    db.close();
  }
}

/** 每一轮(键是那一刻的 unix 秒)每一档的候选。 */
export type HeavyWindowReplay = Record<
  string,
  Record<string, FollowCandidate[]>
>;

/** 回放:每 5 分钟一轮,窗口是那一刻往前 6 小时里已经发生的成交。 */
export function heavyWindowReplay(): HeavyWindowReplay {
  const trades = heavyWindowTrades();
  const smart = heavyWindowSmart();
  const tiers = heavyWindowTiers();
  const out: HeavyWindowReplay = {};
  for (let i = 0; i < HEAVY_WINDOW_ROUNDS; i++) {
    const nowSec = HEAVY_WINDOW_T0 + i * ROUND_SEC;
    const window = trades.filter(
      (t) => t.timestamp <= nowSec && t.timestamp > nowSec - WINDOW_SEC,
    );
    const ctx: DetectorCtx = {
      smart,
      nowSec,
      contested: detectDisagreement(window, smart, DEFAULT_DISAGREEMENT),
      earlyWinnerWallets: new Set(),
      prevTilt: new Map(),
      skillSmart: new Map(),
      walletAges: {},
    };
    const round: Record<string, FollowCandidate[]> = {};
    for (const tier of tiers) {
      const params = parseStrategyForTest(tier.id, tier.paramsJson);
      if (!params) throw new Error(`档「${tier.name}」解析不了`);
      round[tier.name] = DETECTORS[params.source](window, params, ctx);
    }
    out[String(nowSec)] = round;
  }
  return out;
}

/**
 * 钱包年龄的假表(发现通道的回放用):编号除以 4 余 0 是两天前才出现的新钱包,余 1 是 100 天前,
 * 余 2 是查过、没有更早的记录(null,当新钱包算),余 3 是这一轮没查到(不在表里,下一轮再查)。
 */
export function heavyWindowAges(
  wallets: readonly string[],
): Record<string, number | null> {
  const out: Record<string, number | null> = {};
  for (const w of wallets) {
    const n = Number(w.slice(5));
    if (!Number.isFinite(n)) continue;
    if (n % 4 === 0) out[w] = HEAVY_WINDOW_T0 - 2 * 86_400;
    else if (n % 4 === 1) out[w] = HEAVY_WINDOW_T0 - 100 * 86_400;
    else if (n % 4 === 2) out[w] = null;
  }
  return out;
}

/**
 * 发现通道的回放(拆单聚合 P23,验收 5):同一段成交流按引擎的节奏(每 5 分钟一轮、近 6 小时的窗口)
 * 喂 collectFirehoseEvidence,年龄用上面的假表。只用 P23 之前就有的接口:改动前(88aa86f)跑出来的
 * 证据表存成 heavyWindow.evidence.golden.json,改动后对着它逐行比(lib/discovery.order.test.ts)。
 */
export async function replayHeavyWindowDiscovery(db: DB): Promise<void> {
  const trades = heavyWindowTrades();
  const smart = heavyWindowSmart();
  for (let i = 0; i < HEAVY_WINDOW_ROUNDS; i++) {
    const nowSec = HEAVY_WINDOW_T0 + i * ROUND_SEC;
    const window = trades.filter(
      (t) => t.timestamp <= nowSec && t.timestamp > nowSec - WINDOW_SEC,
    );
    await collectFirehoseEvidence(db, window, smart, {
      nowSec,
      agesFetcher: async (_db, wallets) => heavyWindowAges(wallets),
    });
  }
}
