import type { DB } from "../db";
import { hasFreshWalletStats, WALLET_STATS_TTL_SEC } from "../walletStats";

// 名单外钱包的战绩（拆单聚合 S14，设计文档「钱包质量行」）在后台查。合单推送的首发发出去时，钱包
// 不在聪明钱名单里、wallet_stats 里又没有它 24 小时内查过的一行，就把它排上；投递每次调用 Telegram
// 之前和每轮的最后各看一次队列：
//
// - 同一时刻最多查 1 个钱包，每 5 分钟最多开始 20 个。排了 30 分钟还没轮到的放弃，等这个钱包下次
//   出手（下一条首发）再排。轮到谁：先挑首发没带这一行、等着补的（按排上的先后），只刷新缓存的（首发
//   已经带了）排在后面，额度先给规格要的那部分。
// - 查用 getWalletStats（worker 传进来）：结果写回 wallet_stats，24 小时内不重查。轮到时那一行已经
//   新鲜了（别处刚查过）就不查、不占额度，直接当查到。
// - 查不到（返回没有、抛错，或者 2 分钟没回来）这一行就不出现，不写「未知」，也不重试，等它下次
//   出手。
// - 查到的钱包交回投递，连同排着、查着的这段时间里首发没带战绩行的每条链：投递把链的 rev 加一（进行
//   中的合单下一次编辑自然带上），已经收单、或者根消息定型（单笔）的补一次静默编辑（./delivery.ts）。
//   首发已经带了（那一行过了 24 小时，照样显示）的链不交回：只刷新缓存，不改消息。
// - 首发渲染以后、排队之前那一行刚写上（别处刚查过、或者这个钱包上一次查询刚回来）：不再查，直接把
//   链交回。
//
// 队列只在内存里：重启丢了只是少补几行，等钱包下次出手再查。合单推送关掉时投递调 clear()：排着的
// 不再查，查着的那个回来以后也不交回。

/** 每个窗口里最多开始查几个钱包。 */
export const WALLET_LOOKUPS_PER_WINDOW = 20;
/** 额度的窗口（秒）。 */
export const WALLET_LOOKUP_WINDOW_SEC = 5 * 60;
/** 排了这么久还没轮到就放弃（秒）。 */
export const WALLET_LOOKUP_GIVE_UP_SEC = 30 * 60;
/** 一次查询这么久没回来就不等了，让出位置（秒；getWalletStats 每次请求自己有 8 秒超时，这是兜底）。 */
export const WALLET_LOOKUP_TIMEOUT_SEC = 120;

/** 查一个钱包、结果写回 wallet_stats；返回查到了没有。 */
export type WalletLookup = (wallet: string) => Promise<boolean>;

/** 一个查到了的钱包，和等着补上这一行的链。 */
export interface WalletLookupFound {
  wallet: string;
  roots: number[];
}

export interface WalletLookupTick {
  /** 这一轮开始查的（不算新鲜得不用查的）。 */
  started: number;
  /** 排了 30 分钟、这一轮放弃的。 */
  expired: number;
}

interface Entry {
  /** 排上的时刻。 */
  since: number;
  roots: Set<number>;
}

interface Running {
  wallet: string;
  entry: Entry;
  startedAt: number;
}

export interface WalletLookupQueueOptions {
  perWindow?: number;
  windowSec?: number;
  giveUpSec?: number;
  timeoutSec?: number;
  /** wallet_stats 多久之内算新鲜，默认 getWalletStats 的 24 小时。 */
  freshSec?: number;
}

export class WalletLookupQueue {
  /** 排着的，按排上的先后（Map 保留插入顺序）。 */
  private readonly queue = new Map<string, Entry>();
  private running: Running | null = null;
  /** 窗口里开始查的时刻（秒，可以带小数）。 */
  private readonly starts: number[] = [];
  private found: WalletLookupFound[] = [];
  private readonly perWindow: number;
  private readonly windowSec: number;
  private readonly giveUpSec: number;
  private readonly timeoutSec: number;
  private readonly freshSec: number;

  constructor(
    private readonly db: DB,
    private readonly lookup: WalletLookup,
    opts: WalletLookupQueueOptions = {},
  ) {
    this.perWindow = opts.perWindow ?? WALLET_LOOKUPS_PER_WINDOW;
    this.windowSec = opts.windowSec ?? WALLET_LOOKUP_WINDOW_SEC;
    this.giveUpSec = opts.giveUpSec ?? WALLET_LOOKUP_GIVE_UP_SEC;
    this.timeoutSec = opts.timeoutSec ?? WALLET_LOOKUP_TIMEOUT_SEC;
    this.freshSec = opts.freshSec ?? WALLET_STATS_TTL_SEC;
  }

  /**
   * 首发发出去之后：wallet_stats 里没有这个钱包 24 小时内的一行就排上，返回 true。rootId 是首发没带
   * 战绩行、查到后要补上的链；首发已经带了（那一行过了 24 小时）的传 null，只刷新缓存。已经在排、在查
   * 的只记下这条链（查到时一起补）。那一行已经新鲜的不排，返回 false；这时首发没带的（渲染以后这一行
   * 才写上）直接把链交回。
   */
  enqueue(wallet: string, rootId: number | null, nowSec: number): boolean {
    const w = wallet.toLowerCase();
    const remember = (roots: Set<number>) => {
      if (rootId != null) roots.add(rootId);
    };
    if (this.running?.wallet === w) {
      remember(this.running.entry.roots);
      return true;
    }
    const queued = this.queue.get(w);
    if (queued) {
      remember(queued.roots);
      return true;
    }
    if (hasFreshWalletStats(this.db, w, nowSec, this.freshSec)) {
      if (rootId != null) this.found.push({ wallet: w, roots: [rootId] });
      return false;
    }
    const roots = new Set<number>();
    remember(roots);
    this.queue.set(w, { since: nowSec, roots });
    return true;
  }

  /**
   * 合单推送关掉时清空：排着的不再查，查到了还没取走的不交回，正在查的那个回来以后也不交回（它写回
   * wallet_stats 照旧）。窗口里开始过的记录留着，再打开时额度照算。
   */
  clear(): void {
    this.queue.clear();
    this.found = [];
    this.running?.entry.roots.clear();
  }

  /** 查到了的钱包和它们的链，取走就清空。 */
  takeFound(): WalletLookupFound[] {
    const out = this.found;
    this.found = [];
    return out;
  }

  /** 排着的个数（不算正在查的）。 */
  get queued(): number {
    return this.queue.size;
  }

  /** 正在查的钱包；没有是 null。 */
  get inFlight(): string | null {
    return this.running?.wallet ?? null;
  }

  /**
   * 投递每次调用 Telegram 之前和每轮的最后各调一次：丢掉排了 30 分钟的；正在查的超过 2 分钟没回来
   * 就不等了；没在查、窗口里开始的又不到 20 个时，开始查下一个（不等它查完，查完的下一轮由 takeFound
   * 取走）：等着补这一行的先查，只刷新缓存的排在后面。轮到的钱包那一行已经新鲜的直接当查到，接着看
   * 下一个。nowSec 可以带小数：投递传查询真正开始的时刻，额度的窗口按它算。
   */
  tick(nowSec: number): WalletLookupTick {
    let expired = 0;
    for (const [w, e] of this.queue) {
      if (nowSec - e.since >= this.giveUpSec) {
        this.queue.delete(w);
        expired++;
      }
    }
    if (this.running && nowSec - this.running.startedAt >= this.timeoutSec) {
      console.warn(
        `[orders] wallet lookup for ${this.running.wallet} not back after ${this.timeoutSec}s — moving on`,
      );
      this.running = null;
    }
    while (
      this.starts.length > 0 &&
      nowSec - this.starts[0] >= this.windowSec
    ) {
      this.starts.shift();
    }
    let started = 0;
    while (!this.running && this.queue.size > 0) {
      const [w, entry] = this.next();
      if (hasFreshWalletStats(this.db, w, nowSec, this.freshSec)) {
        this.queue.delete(w);
        this.hand(w, entry);
        continue;
      }
      if (this.starts.length >= this.perWindow) break;
      this.queue.delete(w);
      this.starts.push(nowSec);
      started++;
      this.start(w, entry, nowSec);
    }
    return { started, expired };
  }

  // 下一个轮到的：首发没带这一行、等着补的先（按排上的先后），都没有时才轮到只刷新缓存的。
  private next(): [string, Entry] {
    for (const kv of this.queue) {
      if (kv[1].roots.size > 0) return kv;
    }
    return this.queue.entries().next().value as [string, Entry];
  }

  private start(wallet: string, entry: Entry, nowSec: number): void {
    const run: Running = { wallet, entry, startedAt: nowSec };
    this.running = run;
    let lookup: Promise<boolean>;
    try {
      lookup = Promise.resolve(this.lookup(wallet));
    } catch (e) {
      lookup = Promise.reject(e);
    }
    lookup
      .then(
        (ok) => ok === true,
        (e) => {
          console.warn(`[orders] wallet lookup failed for ${wallet}:`, e);
          return false;
        },
      )
      .then((ok) => {
        // 超时以后才回来的也算：wallet_stats 已经写上了，补上这一行没有坏处。
        if (ok) this.hand(wallet, entry);
        if (this.running === run) this.running = null;
      });
  }

  // 查到了：把等着补这一行的链交回投递（只刷新缓存的没有链，不交）。
  private hand(wallet: string, entry: Entry): void {
    if (entry.roots.size > 0) {
      this.found.push({ wallet, roots: [...entry.roots] });
    }
  }
}
