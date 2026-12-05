import type { DB } from "../db";
import type { WalletTradesQuery, WalletTradesResult } from "../polymarket";
import { dedupKey, notionalUsd } from "../trades";
import type { Trade } from "../types";
import { pickProbeFills, probeFrom, recordProbeFills } from "./probes";
import { appendRereadFills, type EngineFill } from "./store";

// 点名补读（拆单聚合 S15，设计文档「P13 · S15 点名补读」）。成交流只给抓取下限以上的吃单成交，
// 合单的合计因此漏掉下限以下的小单。合单落库以后，按钱包和时间窗把它所在市场的成交再读一次：
//
// - 每张合单最多两次：触发时一次（fire），收单时一次（close）。时间窗是合单的首笔到末笔之后一个
//   合并间隔（开始读那一刻的首末笔）。买入链上的卖出合单不读（它们不计入主金额）。
// - 一次补读是两个请求：先读连挂单一起的（taker_only=false），再读只要吃单的。行里没有吃单、挂单的
//   标记，后者里没有的就是挂单成交；先读前者，两次之间新到的吃单成交只会出现在后者里，不会被当成
//   挂单。
// - 计入合计的：只要吃单的那份里，同钱包、同代币、同方向，在时间窗里、在提醒条件的价格区间里、
//   低于抓取下限的成交（来源记 reread）。抓取下限以上的不管：那是成交流的事，它们会照常进来、照常
//   改合单的首末时间；补读抢先写了，成交流再来时就被当成重复，合单的末笔时间就不对了。
// - 挂单成交：同钱包、同代币、同方向、在时间窗里的，落库但不计入，消息里多一行「另有挂单成交 $X，
//   未计入」（./format.ts）。上游的页数用完了还有的（截断）分不清吃单和挂单，这一次不写挂单成交。
// - 已经在库里的跳过（appendRereadFills 按去重键）：两次补读读到同一笔、成交流先到了的，都不重复
//   计入。
// - 在后台读，不拖慢这一轮：每轮的最后开始读，结果在之后某一轮的开头落库。每轮最多开始 6 次，同时在
//   读的也不超过 6 次，超出的顺延，收单的那次先读；45 秒没回来就放弃，之后才回来的不要。
// - 收单等补读：合单该收单时（静默超时、满最长时长），收单那一次还没读完就先不收，读完（或者失败、
//   超时）以后的那一轮再收，定稿就是补齐了的合计。推送开关翻动、清仓结束链时的收单不等。
// - 读失败（报错、超时）只记下来，合单照常收单，什么都不补。开关（rereadOnFire）关着时一个请求都
//   不发；关掉的那一刻，排着的不再读，读着的回来以后也不落库（记 dropped）。
// - 两个进程对着同一个库：order_rereads 的主键挡住同一次补读读两遍；另一个进程正在读（running、
//   不到 45 秒）的，这边收单也等它。
// - 试单雷达（S33，./probes.ts）：首发那一张触发时那一次，符合条件的往前多读 5 分钟，算在同一次读里
//   （请求数、每轮上限、超时不变）；原有的读数只看原来的时间窗。

/** 每轮最多开始几次补读；同时在读的也不超过这么多。 */
export const REREADS_PER_ROUND = 6;
/** 一次补读这么久没回来就放弃（秒）。 */
export const REREAD_TIMEOUT_SEC = 45;

export type RereadKind = "fire" | "close";

/** 一次补读要读的：哪个钱包、哪个市场、哪个方向、哪段时间（unix 秒，两端都含）。 */
export interface RereadQuery {
  /** 小写。 */
  wallet: string;
  conditionId: string;
  side: "BUY" | "SELL";
  start: number;
  end: number;
}

/** 一次补读读回来的：只要吃单的那份、连挂单一起的那份，有没有哪一份被页数截断。 */
export interface RereadAnswer {
  taker: readonly Trade[];
  all: readonly Trade[];
  truncated: boolean;
}

/** 读一次（worker 用 rereadVia(getWalletTrades) 拼出来）。 */
export type RereadTrades = (q: RereadQuery) => Promise<RereadAnswer>;

/**
 * 用按钱包读成交的函数（lib/polymarket.ts 的 getWalletTrades）拼出一次补读：先读连挂单一起的，
 * 再读只要吃单的（顺序的道理见文件头）。任何一个请求失败，这一次就算失败。
 */
export function rereadVia(
  get: (q: WalletTradesQuery) => Promise<WalletTradesResult>,
): RereadTrades {
  return async (q) => {
    const base = {
      wallet: q.wallet,
      condition: q.conditionId,
      side: q.side,
      start: q.start,
      end: q.end,
    };
    const all = await get({ ...base, takerOnly: false });
    const taker = await get({ ...base, takerOnly: true });
    return {
      taker: taker.rows,
      all: all.rows,
      truncated: all.truncated || taker.truncated,
    };
  };
}

/** 挑成交要的条件：开始读那一刻的提醒条件和引擎配置（和引擎这一轮用的同一套）。 */
export interface RereadRules {
  /** 抓取下限：引擎的 floorUsd 和逐笔门槛里较小的一个。 */
  floorUsd: number;
  minPrice: number;
  maxPrice: number;
  /** 合并间隔：时间窗是首笔到末笔之后这么多秒。 */
  gapSec: number;
}

/** 一次补读的对象、时间窗和挑成交的条件。 */
export interface RereadWindow {
  orderId: number;
  rootId: number;
  /** 小写。 */
  wallet: string;
  asset: string;
  side: "BUY" | "SELL";
  conditionId: string;
  start: number;
  end: number;
  floorUsd: number;
  minPrice: number;
  maxPrice: number;
}

function toFill(t: Trade, nowSec: number): EngineFill {
  return {
    key: dedupKey(t),
    wallet: t.proxyWallet.toLowerCase(),
    asset: t.asset,
    side: t.side,
    conditionId: t.conditionId,
    outcome: t.outcome,
    outcomeIndex: t.outcomeIndex,
    title: t.title,
    slug: t.slug,
    eventSlug: t.eventSlug,
    ts: t.timestamp,
    size: t.size,
    price: t.price,
    usd: notionalUsd(t),
    tx: t.transactionHash,
    caughtAt: nowSec,
    anchored: false,
  };
}

/**
 * 一次补读读回来的成交里，哪些计入合计（counted）、哪些是挂单成交（maker），规则见文件头。同一笔
 * 只留一次；金额不是正数的行不要。
 */
export function pickRereadFills(
  w: RereadWindow,
  a: RereadAnswer,
  nowSec: number,
): { counted: EngineFill[]; maker: EngineFill[] } {
  const mine = (t: Trade) =>
    t.proxyWallet.toLowerCase() === w.wallet &&
    t.asset === w.asset &&
    t.side === w.side &&
    t.timestamp >= w.start &&
    t.timestamp <= w.end &&
    notionalUsd(t) > 0;
  const takerKeys = new Set(a.taker.map((t) => dedupKey(t)));
  const seen = new Set<string>();
  const counted: EngineFill[] = [];
  for (const t of a.taker) {
    const k = dedupKey(t);
    if (seen.has(k) || !mine(t)) continue;
    if (!(notionalUsd(t) < w.floorUsd)) continue;
    if (t.price < w.minPrice || t.price > w.maxPrice) continue;
    seen.add(k);
    counted.push(toFill(t, nowSec));
  }
  const maker: EngineFill[] = [];
  if (!a.truncated) {
    for (const t of a.all) {
      const k = dedupKey(t);
      if (takerKeys.has(k) || seen.has(k) || !mine(t)) continue;
      seen.add(k);
      maker.push(toFill(t, nowSec));
    }
  }
  return { counted, maker };
}

/**
 * 往前多读了的那一次，原有的读数只看原来的时间窗：首笔之前的行去掉（上游按起点筛过，原来读回来的
 * 本来就没有它们）。截断照旧：多读的几分钟让页数用完的，这一次和原来一样不写挂单成交。
 */
function withinWindow(a: RereadAnswer, start: number): RereadAnswer {
  return {
    taker: a.taker.filter((t) => t.timestamp >= start),
    all: a.all.filter((t) => t.timestamp >= start),
    truncated: a.truncated,
  };
}

/** 一轮里补读读完、落库的结果（引擎的计数和日志用）。 */
export interface RereadSettled {
  /** 有新成交写进去的链（引擎据此再判一次跟进）。 */
  roots: Set<number>;
  /** 读完的次数（成功、失败、超时都算）。 */
  done: number;
  /** 其中失败、超时的。 */
  failed: number;
  /** 计入合计的小单：笔数、金额。 */
  added: number;
  addedUsd: number;
  /** 落库不计入的挂单成交：笔数、金额。 */
  maker: number;
  makerUsd: number;
}

const emptySettled = (): RereadSettled => ({
  roots: new Set(),
  done: 0,
  failed: 0,
  added: 0,
  addedUsd: 0,
  maker: 0,
  makerUsd: 0,
});

export interface OrderRereadsOptions {
  /** 每轮最多开始几次（同时在读的上限也是它），默认 REREADS_PER_ROUND。 */
  perRound?: number;
  /** 多久没回来就放弃（秒），默认 REREAD_TIMEOUT_SEC。 */
  timeoutSec?: number;
}

interface Job {
  kind: RereadKind;
  window: RereadWindow;
  startedAt: number;
  settled: boolean;
  answer?: RereadAnswer;
  error?: unknown;
  /** 试单雷达（S33）往前多读的起点；没多读是 null。 */
  probeFrom: number | null;
}

const jobKey = (orderId: number, kind: RereadKind) => `${orderId}:${kind}`;

interface OrderRow {
  id: number;
  root_id: number;
  role: string;
  state: string;
  wallet: string;
  asset: string;
  side: string;
  condition_id: string;
  first_ts: number;
  last_ts: number;
}

/**
 * 合单引擎手里的补读（规则见文件头）。引擎每轮：开头 settle（读回来的落库），新落库的合单
 * queueFire，收单之前问 mayClose，最后 startDue（按预算开始读）。状态在内存里，库里的
 * order_rereads 记每一次的结果，也是两个进程之间的锁。
 */
export class OrderRereads {
  /** 等着触发时那一次的合单（按落库的先后）。 */
  private readonly fires: number[] = [];
  /** 该收单了、等着收单那一次开始读的合单（按开始等的先后）。 */
  private readonly closing = new Map<number, number>();
  /** 这个进程在读、或者读回来还没落库的。 */
  private readonly jobs = new Map<string, Job>();
  private readonly perRound: number;
  private readonly timeoutSec: number;

  constructor(
    private readonly db: DB,
    private readonly read: RereadTrades,
    opts: OrderRereadsOptions = {},
  ) {
    this.perRound = Math.max(0, opts.perRound ?? REREADS_PER_ROUND);
    this.timeoutSec = opts.timeoutSec ?? REREAD_TIMEOUT_SEC;
  }

  /** 新落库的合单（触发的、挂到链上的）排上触发时的那一次。 */
  queueFire(orderId: number): void {
    this.fires.push(orderId);
  }

  /** 这个进程正在读的次数。 */
  get inFlight(): number {
    let n = 0;
    for (const j of this.jobs.values()) if (!j.settled) n++;
    return n;
  }

  /** 排着还没开始读的：触发时的、收单时的。 */
  get queued(): { fire: number; close: number } {
    return { fire: this.fires.length, close: this.closing.size };
  }

  /**
   * 读回来的落库（成功的写成交，失败的记 error），超过时限还没回来的放弃（记 timeout，之后回来的
   * 不要）。引擎每轮开头和收单之前各调一次。
   */
  settle(nowSec: number): RereadSettled {
    const out = emptySettled();
    for (const [k, job] of [...this.jobs]) {
      if (!job.settled) {
        if (nowSec - job.startedAt < this.timeoutSec) continue;
        this.jobs.delete(k);
        this.finish(job, "timeout", nowSec);
        out.done++;
        out.failed++;
        console.warn(
          `[orders] reread (${job.kind}) of order #${job.window.orderId} not back after ${this.timeoutSec}s — giving up`,
        );
        continue;
      }
      this.jobs.delete(k);
      out.done++;
      const answer = job.answer;
      if (job.error !== undefined || !answer) {
        this.finish(job, "error", nowSec);
        out.failed++;
        console.warn(
          `[orders] reread (${job.kind}) of order #${job.window.orderId} failed:`,
          job.error,
        );
        continue;
      }
      // 往前多读了（试单雷达，./probes.ts）：原有的读数只看原来的时间窗，多读的那几行另记。
      const own =
        job.probeFrom == null ? answer : withinWindow(answer, job.window.start);
      if (job.probeFrom != null) this.recordProbes(job, answer, nowSec);
      const picked = pickRereadFills(job.window, own, nowSec);
      const w = appendRereadFills(
        this.db,
        job.window.orderId,
        picked.counted,
        picked.maker,
        nowSec,
      );
      this.finish(job, "ok", nowSec, {
        takerRows: own.taker.length,
        allRows: own.all.length,
        added: w.added,
        addedUsd: w.addedUsd,
        maker: w.maker,
        makerUsd: w.makerUsd,
        truncated: own.truncated,
      });
      out.added += w.added;
      out.addedUsd += w.addedUsd;
      out.maker += w.maker;
      out.makerUsd += w.makerUsd;
      if (w.rootId != null && (w.added > 0 || w.maker > 0)) {
        out.roots.add(w.rootId);
      }
    }
    return out;
  }

  /**
   * 收单之前问：这张合单现在能收吗。收单那一次读完了（成功、失败、超时、开关关掉时丢掉的都算），
   * 或者别的进程读着、已经超过时限：能收。还没开始读：排上（这一轮最后按预算开始），先不收。正在
   * 读（这个进程或者别的进程）：先不收。库里那一行已经不开着了（别的进程收了单），或者是买入链上的
   * 卖出合单：能收（不补读，由收单那一步照常处理）。
   */
  mayClose(orderId: number, nowSec: number): boolean {
    if (this.jobs.has(jobKey(orderId, "close"))) return false;
    const o = this.db
      .prepare("SELECT state, role FROM orders WHERE id = ?")
      .get(orderId) as { state: string; role: string } | undefined;
    if (!o || o.state !== "open" || o.role === "exit") {
      this.closing.delete(orderId);
      return true;
    }
    const row = this.db
      .prepare(
        "SELECT status, at FROM order_rereads WHERE order_id = ? AND kind = 'close'",
      )
      .get(orderId) as { status: string; at: number } | undefined;
    if (row) {
      if (row.status === "running" && nowSec - row.at < this.timeoutSec) {
        return false;
      }
      this.closing.delete(orderId);
      return true;
    }
    if (!this.closing.has(orderId)) this.closing.set(orderId, nowSec);
    return false;
  }

  /**
   * 每轮最后：按预算开始读。先读该收单的（按开始等的先后），再读触发时的（按落库的先后）；每轮最多
   * perRound 次，同时在读的也不超过 perRound。没轮到的留到下一轮。返回这一轮开始读的次数。
   */
  startDue(nowSec: number, rules: RereadRules): number {
    let budget = Math.min(this.perRound, this.perRound - this.inFlight);
    let started = 0;
    for (const orderId of [...this.closing.keys()]) {
      if (budget <= 0) break;
      this.closing.delete(orderId);
      if (this.begin(orderId, "close", nowSec, rules)) {
        started++;
        budget--;
      }
    }
    while (budget > 0 && this.fires.length > 0) {
      const orderId = this.fires.shift()!;
      if (this.begin(orderId, "fire", nowSec, rules)) {
        started++;
        budget--;
      }
    }
    return started;
  }

  /**
   * 开关关掉、引擎停下：排着的不再读；在读的、读回来还没落库的记 dropped，回来以后也不落库。
   */
  clear(nowSec: number = Math.floor(Date.now() / 1000)): void {
    this.fires.length = 0;
    this.closing.clear();
    for (const job of this.jobs.values()) this.finish(job, "dropped", nowSec);
    this.jobs.clear();
  }

  // 开始读一次：库里的合单还开着（不是买入链上的卖出合单），触发时那一次还要收单那一次没排上过；
  // 抢到 order_rereads 那一行（别的进程抢先了就不读）。
  private begin(
    orderId: number,
    kind: RereadKind,
    nowSec: number,
    rules: RereadRules,
  ): boolean {
    const o = this.db
      .prepare(
        `SELECT id, root_id, role, state, wallet, asset, side, condition_id, first_ts, last_ts
           FROM orders WHERE id = ?`,
      )
      .get(orderId) as OrderRow | undefined;
    if (!o || o.role === "exit" || o.state !== "open") return false;
    if (kind === "fire") {
      // 收单那一次已经排上、在读或者读过了：触发时这一次不用了（收单那一次的时间窗更全）。
      if (this.closing.has(orderId)) return false;
      if (this.jobs.has(jobKey(orderId, "close"))) return false;
      const closeRow = this.db
        .prepare(
          "SELECT 1 FROM order_rereads WHERE order_id = ? AND kind = 'close'",
        )
        .get(orderId);
      if (closeRow) return false;
    }
    const w: RereadWindow = {
      orderId: o.id,
      rootId: o.root_id,
      wallet: o.wallet.toLowerCase(),
      asset: o.asset,
      side: o.side === "SELL" ? "SELL" : "BUY",
      conditionId: o.condition_id,
      start: o.first_ts,
      end: o.last_ts + rules.gapSec,
      floorUsd: rules.floorUsd,
      minPrice: rules.minPrice,
      maxPrice: rules.maxPrice,
    };
    const claimed =
      this.db
        .prepare(
          `INSERT OR IGNORE INTO order_rereads (order_id, kind, root_id, status, at, start_ts, end_ts)
           VALUES (?, ?, ?, 'running', ?, ?, ?)`,
        )
        .run(o.id, kind, o.root_id, nowSec, w.start, w.end).changes === 1;
    if (!claimed) return false;
    // 试单雷达：首发那一张触发时那一次，聪明钱池里的钱包、近 30 天没碰过这个市场的，往前多读 5 分钟。
    // 判断出错就不多读，补读照常。
    let from: number | null = null;
    if (kind === "fire") {
      try {
        from = probeFrom(this.db, o);
      } catch (e) {
        console.warn("[orders] probe check failed:", e);
      }
    }
    const job: Job = {
      kind,
      window: w,
      startedAt: nowSec,
      settled: false,
      probeFrom: from,
    };
    this.jobs.set(jobKey(orderId, kind), job);
    let p: Promise<RereadAnswer>;
    try {
      p = Promise.resolve(
        this.read({
          wallet: w.wallet,
          conditionId: w.conditionId,
          side: w.side,
          start: from ?? w.start,
          end: w.end,
        }),
      );
    } catch (e) {
      p = Promise.reject(e);
    }
    p.then(
      (a) => {
        job.answer = a;
        job.settled = true;
      },
      (e: unknown) => {
        job.error = e ?? new Error("reread failed");
        job.settled = true;
      },
    );
    return true;
  }

  // 多读的 5 分钟里挑试单记下；写表出错只记一行日志，补读照常落库。
  private recordProbes(job: Job, answer: RereadAnswer, nowSec: number): void {
    try {
      const w = job.window;
      recordProbeFills(
        this.db,
        {
          orderId: w.orderId,
          rootId: w.rootId,
          wallet: w.wallet,
          asset: w.asset,
          conditionId: w.conditionId,
        },
        pickProbeFills(w, answer.taker),
        nowSec,
      );
    } catch (e) {
      console.warn("[orders] probe fills not recorded:", e);
    }
  }

  // 一次补读有了结论：只改还是 running 的那一行（别的进程不会碰这一行，这里防的是重复收尾）。
  private finish(
    job: Job,
    status: "ok" | "error" | "timeout" | "dropped",
    nowSec: number,
    r?: {
      takerRows: number;
      allRows: number;
      added: number;
      addedUsd: number;
      maker: number;
      makerUsd: number;
      truncated: boolean;
    },
  ): void {
    this.db
      .prepare(
        `UPDATE order_rereads
            SET status = ?, done_at = ?, taker_rows = ?, all_rows = ?, added = ?, added_usd = ?,
                maker = ?, maker_usd = ?, truncated = ?
          WHERE order_id = ? AND kind = ? AND status = 'running'`,
      )
      .run(
        status,
        nowSec,
        r?.takerRows ?? null,
        r?.allRows ?? null,
        r?.added ?? 0,
        r?.addedUsd ?? 0,
        r?.maker ?? 0,
        r?.makerUsd ?? 0,
        r?.truncated ? 1 : 0,
        job.window.orderId,
        job.kind,
      );
  }
}
