// 能力检验（R6，2026-12-24）：一个钱包的成绩，是真有本事，还是运气好？
//
// 办法照 2026 年那篇 Polymarket 交易者研究（SSRN 6617059：把每个人的买卖方向随机打乱一万次，看真实
// 盈亏是不是明显好于随机），再补一道它没有的检验，两道都要过：
//
//   1. 打乱方向：每个事件的盈亏随机取正或取负，重复很多次，看有多少次不低于真实总盈亏。
//   2. 公平价重抽：拿到结算的持仓按买入价重抽输赢（65¢ 买的就按 65% 的机会赢），中途卖掉的随机取
//      正负。只打乱方向会冤枉相反的一头：专买 95¢ 热门、还没输过的钱包，打乱方向看着「不可能是
//      运气」，按价重抽才看得出连赢十几次本来就常见。
//
// 取两道里较差的那个 p 值。同一个事件里的几个持仓一起输赢（同一次随机数），所以把一注拆成很多个
// 市场不会让证据变多；对冲的仓位因此被算得更像运气，方向是保守的。
//
// 纯函数加一个会让出事件循环的跑法（引擎和网站同一个进程，不能一口气占住 CPU）。随机数按钱包
// 地址定种子，同一份持仓重跑结果一样。

export interface AbilityPosition {
  /** 事件（没有事件编号时用市场编号）：同一事件的持仓共用一次随机数。 */
  event: string;
  shares: number;
  /** 买入均价，0 到 1。 */
  avg: number;
  /** 这个持仓的盈亏（美元）：已实现加未实现。 */
  pnl: number;
  /** 拿到了结算（盈亏就等于结算价减买入价）；否则是中途卖掉或者还没结算、按现价算的。 */
  held: boolean;
}

export interface AbilityResult {
  positions: number;
  events: number;
  cost: number;
  pnl: number;
  /** 打乱方向、公平价重抽各自的 p 值，和较大的那个。 */
  pSign: number;
  pFair: number;
  p: number;
  draws: number;
}

export const ABILITY_TEST_RULES = {
  /** 先抽这么多次；p 值已经大于 stopAbove 的不再继续（不可能进名单）。 */
  firstDraws: 1_000,
  draws: 10_000,
  stopAbove: 0.1,
  /** 一口气最多算多少毫秒，然后让出事件循环。 */
  sliceMs: 12,
} as const;

/** 32 位字符串散列（FNV-1a），做随机数的种子。 */
export function seedOf(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** mulberry32：够用、可重放。 */
export function rngOf(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Prepared {
  events: number;
  /** 每个事件的净盈亏。 */
  eventPnl: Float64Array;
  /** 第 i 个事件的持仓在 [start[i], start[i+1])。 */
  start: Int32Array;
  /** 拿到结算的持仓的买入价；中途卖掉的写 -1。 */
  avg: Float64Array;
  /** 随机数小于门槛时的盈亏、不小于时的盈亏。 */
  up: Float64Array;
  down: Float64Array;
  total: number;
  cost: number;
  n: number;
}

export function prepare(positions: readonly AbilityPosition[]): Prepared {
  const by = new Map<string, AbilityPosition[]>();
  for (const p of positions) {
    if (!(p.shares > 0) || !(p.avg > 0 && p.avg < 1)) continue;
    if (!Number.isFinite(p.pnl)) continue;
    const list = by.get(p.event);
    if (list) list.push(p);
    else by.set(p.event, [p]);
  }
  let n = 0;
  for (const l of by.values()) n += l.length;
  const out: Prepared = {
    events: by.size,
    eventPnl: new Float64Array(by.size),
    start: new Int32Array(by.size + 1),
    avg: new Float64Array(n),
    up: new Float64Array(n),
    down: new Float64Array(n),
    total: 0,
    cost: 0,
    n,
  };
  let e = 0;
  let k = 0;
  for (const list of by.values()) {
    out.start[e] = k;
    for (const p of list) {
      const cost = p.shares * p.avg;
      out.cost += cost;
      out.eventPnl[e] += p.pnl;
      out.total += p.pnl;
      if (p.held) {
        out.avg[k] = p.avg;
        out.up[k] = p.shares * (1 - p.avg);
        out.down[k] = -cost;
      } else {
        out.avg[k] = 0.5;
        out.up[k] = Math.abs(p.pnl);
        out.down[k] = -Math.abs(p.pnl);
      }
      k++;
    }
    e++;
  }
  out.start[e] = k;
  return out;
}

/** 抽 draws 次，返回两道检验各有几次不低于真实总盈亏。 */
export function countAtLeast(
  d: Prepared,
  draws: number,
  rng: () => number,
): { sign: number; fair: number } {
  let sign = 0;
  let fair = 0;
  // 浮点误差：恰好相等的一次要算进去。
  const target = d.total - 1e-9 * Math.max(1, d.cost);
  for (let i = 0; i < draws; i++) {
    let s = 0;
    let f = 0;
    for (let e = 0; e < d.events; e++) {
      const u = rng();
      s += u < 0.5 ? d.eventPnl[e] : -d.eventPnl[e];
      for (let k = d.start[e]; k < d.start[e + 1]; k++) {
        f += u < d.avg[k] ? d.up[k] : d.down[k];
      }
    }
    if (s >= target) sign++;
    if (f >= target) fair++;
  }
  return { sign, fair };
}

const yieldLoop = () => new Promise<void>((r) => setImmediate(r));

/** 跑两道检验。空持仓、或者没赚钱的，p 值直接是 1。 */
export async function runAbilityTest(
  wallet: string,
  positions: readonly AbilityPosition[],
  opts: {
    firstDraws?: number;
    draws?: number;
    pause?: () => Promise<void>;
    clock?: () => number;
  } = {},
): Promise<AbilityResult> {
  const d = prepare(positions);
  const base = {
    positions: d.n,
    events: d.events,
    cost: d.cost,
    pnl: d.total,
  };
  if (d.events === 0 || d.total <= 0) {
    return { ...base, pSign: 1, pFair: 1, p: 1, draws: 0 };
  }
  const first = opts.firstDraws ?? ABILITY_TEST_RULES.firstDraws;
  const max = Math.max(first, opts.draws ?? ABILITY_TEST_RULES.draws);
  const pause = opts.pause ?? yieldLoop;
  const clock = opts.clock ?? (() => performance.now());
  const rng = rngOf(seedOf(wallet.toLowerCase()));
  // 一小块的次数按事件数定：一块大约一两毫秒，块之间看表。
  const chunk = Math.max(1, Math.min(200, Math.floor(20_000 / (d.n + 1))));
  let sign = 0;
  let fair = 0;
  let done = 0;
  let t0 = clock();
  const pOf = (hits: number) => (hits + 1) / (done + 1);
  while (done < max) {
    const limit = done < first ? first : max;
    const n = Math.min(chunk, limit - done);
    const c = countAtLeast(d, n, rng);
    sign += c.sign;
    fair += c.fair;
    done += n;
    if (
      done === first &&
      Math.max(pOf(sign), pOf(fair)) > ABILITY_TEST_RULES.stopAbove
    ) {
      break;
    }
    if (clock() - t0 >= ABILITY_TEST_RULES.sliceMs) {
      await pause();
      t0 = clock();
    }
  }
  const pSign = pOf(sign);
  const pFair = pOf(fair);
  return { ...base, pSign, pFair, p: Math.max(pSign, pFair), draws: done };
}

/**
 * 同时检验很多钱包时的名单（Benjamini–Hochberg）：名单里靠运气混进来的比例，长期平均不超过 q。
 * 返回过线的下标集合。
 */
export function passFdr(ps: readonly number[], q: number): Set<number> {
  const order = ps.map((p, i) => ({ p, i })).sort((a, b) => a.p - b.p);
  let last = -1;
  for (let k = 0; k < order.length; k++) {
    if (order[k].p <= ((k + 1) / order.length) * q) last = k;
  }
  return new Set(order.slice(0, last + 1).map((x) => x.i));
}
