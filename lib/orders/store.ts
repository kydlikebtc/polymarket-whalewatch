import { createHash } from "crypto";
import type { DB } from "../db";
import { tierOf } from "./tiers";

// 合单引擎的库操作（拆单聚合 S10）。每一样写入都在一个立即事务里做完，两个引擎进程对着同一个库
// 也不会重复：
// - 一张合单落库前先找同键、时间接得上、还没收单的合单，有就接管，没有才插入；open_key 唯一
//   是第二道保险（撞上了同样接管）。
// - order_fills 的主键挡住重复的成交，合单和链的合计只在插入成功时才加。
// - 收单是条件更新：库里那一行还开着、并且按库里的末笔时间也该收了，才收；写 final 事件时
//   (root_id, kind, seq) 唯一，重复写什么都不发生。
// 这里不判规则（能不能进合单、该不该触发），只照引擎的决定落库。
//
// 合单推送（S11）开着时：全小单推送关着，全小单的根合单的 open 事件记 held，不推；链上第一次进来
// 逐笔规则认可过的成交（锚点）时改回空，由投递当作首发发出。收单让链的版本号加一，原地编辑的
// 消息据此知道要改成「已收单」。推送开关翻动时，另一种模式的活跃链全部结束、还开着的合单收单，
// 原因都记 switch（endOtherModeChains）。
//
// 跟进（S12）：买入链上同一代币的卖出记成链上的卖出合单（role = exit，persistExit），金额进链的
// exit_usd、exit_shares，不进同向累计；同一市场对立结果上新开的买入链用 flip_of 指回旧链，首条事件
// 写 flip（不是 open），两条链互相指向。加码、撤退、清仓的判定在 ./follow.ts。
//
// 点名补读（S15）回来的成交走 appendRereadFills：抓取下限以下的吃单成交计入合计（source 记
// reread），不改首末时间、不算锚点；挂单成交落库（taker、counted 都是 0）不计入。挑哪些行在
// ./reread.ts。

export type OrderMode = "shadow" | "live";
/** 收单原因；closed_out 是清仓之后链结束、链上还开着的合单跟着收（S12）。 */
export type CloseReason = "gap" | "span" | "restart" | "switch" | "closed_out";

/** 引擎手里的一笔成交（已经过了能不能进合单的判断）。 */
export interface EngineFill {
  /** 去重键，算法同 lib/trades.ts 的 dedupKey，和 alerts.dedup_key 对得上。 */
  key: string;
  /** 小写。 */
  wallet: string;
  asset: string;
  side: "BUY" | "SELL";
  conditionId: string;
  outcome: string;
  outcomeIndex: number;
  title: string;
  slug: string;
  eventSlug: string;
  ts: number;
  size: number;
  price: number;
  usd: number;
  tx: string;
  /**
   * 引擎第一次抓到它的时刻（延迟读数用）。引擎这一次开始抓之前就发生的成交（启动时回看、重启补回来的）
   * 是 null：那时引擎没在跑，抓到的时刻量的是停机多久，不是成交流的延迟。
   */
  caughtAt: number | null;
  /** 逐笔规则认可了这一笔（alerts 里有一行）。 */
  anchored: boolean;
}

/** 内存里一张还没收单的合单。 */
export interface LiveOrder {
  id: number;
  rootId: number;
  seq: number;
  /**
   * 归并键：小写的钱包、代币、方向（同 sessionize 的 orderKey）。买入链上的卖出合单（role = exit）
   * 用 exitOrderKey(rootId)：它只接这条链上的卖出，和同键的卖出链分开。
   */
  key: string;
  firstTs: number;
  lastTs: number;
}

/** 内存里一条活跃的跟进链。 */
export interface LiveChain {
  rootId: number;
  key: string;
  trackingUntil: number;
}

const chainKey = (wallet: string, asset: string, side: string) =>
  `${wallet.toLowerCase()}:${asset}:${side}`;

/** 买入链上卖出合单的归并键（内存里还开着的合单按它找）。 */
export const exitOrderKey = (rootId: number): string => `exit:${rootId}`;

// SQLite 历来一条语句最多 999 个参数；分块查。
const IN_CHUNK = 900;

/** 这些去重键里哪些已经在 order_fills 里了。 */
export function knownFillKeys(db: DB, keys: readonly string[]): Set<string> {
  const out = new Set<string>();
  for (let i = 0; i < keys.length; i += IN_CHUNK) {
    const chunk = keys.slice(i, i + IN_CHUNK);
    if (chunk.length === 0) continue;
    const rows = db
      .prepare(
        `SELECT dedup_key FROM order_fills WHERE dedup_key IN (${chunk.map(() => "?").join(",")})`,
      )
      .all(...chunk) as { dedup_key: string }[];
    for (const r of rows) out.add(r.dedup_key);
  }
  return out;
}

/** 触发条件的快照按内容存一份，返回它的哈希。 */
export function saveParams(db: DB, params: unknown, nowSec: number): string {
  const json = JSON.stringify(params);
  const hash = createHash("sha256").update(json).digest("hex").slice(0, 16);
  db.prepare(
    "INSERT OR IGNORE INTO order_params (hash, json, created_at) VALUES (?, ?, ?)",
  ).run(hash, json, nowSec);
  return hash;
}

export interface OrderRow {
  id: number;
  root_id: number;
  seq: number;
  role: string;
  flip_of: number | null;
  wallet: string;
  asset: string;
  side: string;
  first_ts: number;
  last_ts: number;
  state: string;
  fills: number;
  usd: number;
  shares: number;
  vwap: number | null;
  anchored: number;
  anchored_usd: number;
  /** 没有一笔单独过门槛、合计过门槛触发的，之后也没进来锚点成交（S17）。 */
  small_only: number;
  mode: string;
}

interface ChainRow {
  root_id: number;
  wallet: string;
  asset: string;
  side: string;
  condition_id: string;
  tracking_until: number;
  orders: number;
  fills: number;
  usd: number;
  shares: number;
  vwap: number | null;
  anchored_usd: number;
  exit_usd: number;
  exit_shares: number;
  known_usd: number | null;
  ended_reason: string | null;
}

const liveOrder = (r: OrderRow): LiveOrder => ({
  id: r.id,
  rootId: r.root_id,
  seq: r.seq,
  key:
    r.role === "exit"
      ? exitOrderKey(r.root_id)
      : chainKey(r.wallet, r.asset, r.side),
  firstTs: r.first_ts,
  lastTs: r.last_ts,
});

const liveChain = (r: ChainRow): LiveChain => ({
  rootId: r.root_id,
  key: chainKey(r.wallet, r.asset, r.side),
  trackingUntil: r.tracking_until,
});

/** 启动时载入：还没收单的合单，和还在跟进期里的链。 */
export function loadLiveState(
  db: DB,
  nowSec: number,
): { orders: LiveOrder[]; chains: LiveChain[] } {
  const orders = (
    db
      .prepare(
        "SELECT * FROM orders WHERE state = 'open' ORDER BY first_ts, id",
      )
      .all() as OrderRow[]
  ).map(liveOrder);
  const chains = (
    db
      .prepare(
        "SELECT * FROM order_chains WHERE ended_reason IS NULL AND tracking_until > ? ORDER BY root_id",
      )
      .all(nowSec) as ChainRow[]
  ).map(liveChain);
  return { orders, chains };
}

/** 两张合单的时间能不能接上：同一秒一定接上；否则相邻不超过间隔、整张不超过最长时长。 */
export function fitsWindow(
  o: { firstTs: number; lastTs: number },
  ts: number,
  gapSec: number,
  maxSpanSec: number,
): boolean {
  if (ts === o.lastTs || ts === o.firstTs) return true;
  const first = Math.min(o.firstTs, ts);
  const last = Math.max(o.lastTs, ts);
  if (last - first > maxSpanSec) return false;
  if (ts > o.lastTs) return ts - o.lastTs <= gapSec;
  if (ts < o.firstTs) return o.firstTs - ts <= gapSec;
  return true;
}

// 成交写进 order_fills，成功写进的才加进合单和链的合计。在调用方的事务里跑。买入链上的卖出合单
// （exit）的成交只进合单自己的合计和链的卖出累计（exit_usd、exit_shares），不进链的同向累计，也不放出
// 压着的首发。
function insertFills(
  db: DB,
  orderId: number,
  rootId: number,
  fills: readonly EngineFill[],
  nowSec: number,
  exit = false,
): number {
  const ins = db.prepare(
    `INSERT OR IGNORE INTO order_fills
       (dedup_key, order_id, root_id, ts, usd, size, price, tx, anchored, taker, counted, source, caught_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1, 'feed', ?)`,
  );
  let n = 0;
  let usd = 0;
  let shares = 0;
  let anchored = 0;
  let anchoredUsd = 0;
  let firstTs = Infinity;
  let lastTs = -Infinity;
  let minPrice = Infinity;
  let maxPrice = -Infinity;
  for (const f of fills) {
    const r = ins.run(
      f.key,
      orderId,
      rootId,
      f.ts,
      f.usd,
      f.size,
      f.price,
      f.tx,
      f.anchored ? 1 : 0,
      f.caughtAt,
    );
    if (r.changes !== 1) continue;
    n++;
    usd += f.usd;
    shares += f.size;
    if (f.anchored) {
      anchored++;
      anchoredUsd += f.usd;
    }
    firstTs = Math.min(firstTs, f.ts);
    lastTs = Math.max(lastTs, f.ts);
    minPrice = Math.min(minPrice, f.price);
    maxPrice = Math.max(maxPrice, f.price);
  }
  if (n === 0) return 0;
  db.prepare(
    `UPDATE orders SET
       fills = fills + ?, usd = usd + ?, shares = shares + ?,
       vwap = CASE WHEN shares + ? > 0 THEN (usd + ?) / (shares + ?) ELSE NULL END,
       anchored = anchored + ?, anchored_usd = anchored_usd + ?,
       small_only = CASE WHEN anchored + ? > 0 THEN 0 ELSE small_only END,
       first_ts = MIN(first_ts, ?), last_ts = MAX(last_ts, ?),
       min_price = MIN(COALESCE(min_price, ?), ?), max_price = MAX(COALESCE(max_price, ?), ?),
       rev = rev + 1
     WHERE id = ?`,
  ).run(
    n,
    usd,
    shares,
    shares,
    usd,
    shares,
    anchored,
    anchoredUsd,
    anchored,
    firstTs,
    lastTs,
    minPrice,
    minPrice,
    maxPrice,
    maxPrice,
    orderId,
  );
  if (exit) {
    db.prepare(
      `UPDATE order_chains SET
         exit_usd = exit_usd + ?, exit_shares = exit_shares + ?, rev = rev + 1, updated_at = ?
       WHERE root_id = ?`,
    ).run(usd, shares, nowSec, rootId);
    return n;
  }
  db.prepare(
    `UPDATE order_chains SET
       fills = fills + ?, usd = usd + ?, shares = shares + ?,
       vwap = CASE WHEN shares + ? > 0 THEN (usd + ?) / (shares + ?) ELSE NULL END,
       anchored_usd = anchored_usd + ?, rev = rev + 1, updated_at = ?
     WHERE root_id = ?`,
  ).run(n, usd, shares, shares, usd, shares, anchoredUsd, nowSec, rootId);
  if (anchored > 0) releaseHeld(db, rootId);
  return n;
}

// 链上进来了锚点成交：压着的全小单首发（open，或者反手链的 flip）改回空，下一次投递当作首发发出。
function releaseHeld(db: DB, rootId: number): void {
  db.prepare(
    "UPDATE order_events SET push_state = '' WHERE root_id = ? AND kind IN ('open', 'flip') AND push_state = 'held'",
  ).run(rootId);
}

const getOrder = (db: DB, id: number) =>
  db.prepare("SELECT * FROM orders WHERE id = ?").get(id) as
    | OrderRow
    | undefined;
const getChain = (db: DB, rootId: number) =>
  db.prepare("SELECT * FROM order_chains WHERE root_id = ?").get(rootId) as
    | ChainRow
    | undefined;

// 链上下一张合单的序号（同向的和卖出的共用一个序号）。
const nextOrderSeq = (db: DB, rootId: number): number =>
  (
    db
      .prepare(
        "SELECT COALESCE(MAX(seq), -1) + 1 AS n FROM orders WHERE root_id = ?",
      )
      .get(rootId) as { n: number }
  ).n;

const orderSnapshot = (o: OrderRow) => ({
  orderId: o.id,
  seq: o.seq,
  fills: o.fills,
  usd: o.usd,
  shares: o.shares,
  vwap: o.vwap,
  anchoredUsd: o.anchored_usd,
  firstTs: o.first_ts,
  lastTs: o.last_ts,
  durationSec: o.last_ts - o.first_ts,
});

// 合单对象（拆单聚合 S21，./object.ts）要的两份快照：每个事件写下时一起记进载荷的 chain 和 order，
// 对外的四条路径都从这里读事件那一刻的样子。之前写下的事件没有它们，读的时候缺的写 null，不按现在
// 的库现算。

/** 链在事件那一刻的合计：同向的合单数、笔数、金额、份额、均价和首末笔，买入链上卖出的金额和份额。 */
export interface EventChainSnapshot {
  orders: number;
  fills: number;
  usd: number;
  shares: number;
  vwap: number | null;
  exitUsd: number;
  exitShares: number;
  /** 同向合单（不含买入链上的卖出）里最早一笔、最晚一笔的成交时刻。 */
  firstTs: number | null;
  lastTs: number | null;
}

/** 引起这次事件的那张合单在那一刻的样子。 */
export interface EventOrderSnapshot {
  usd: number;
  shares: number;
  vwap: number | null;
  fills: number;
  firstTs: number;
  lastTs: number;
  state: string;
  smallOnly: boolean;
}

/** 在调用方的事务里读；链不在库里是 null。 */
export function eventChainSnapshot(
  db: DB,
  rootId: number,
): EventChainSnapshot | null {
  const c = getChain(db, rootId);
  if (!c) return null;
  const span = db
    .prepare(
      "SELECT MIN(first_ts) AS f, MAX(last_ts) AS l FROM orders WHERE root_id = ? AND role != 'exit'",
    )
    .get(rootId) as { f: number | null; l: number | null };
  return {
    orders: c.orders,
    fills: c.fills,
    usd: c.usd,
    shares: c.shares,
    vwap: c.vwap,
    exitUsd: c.exit_usd,
    exitShares: c.exit_shares,
    firstTs: span.f,
    lastTs: span.l,
  };
}

/** 在调用方的事务里读；合单不在库里是 null。 */
export function eventOrderSnapshot(
  db: DB,
  orderId: number,
): EventOrderSnapshot | null {
  const o = getOrder(db, orderId);
  if (!o) return null;
  return {
    usd: o.usd,
    shares: o.shares,
    vwap: o.vwap,
    fills: o.fills,
    firstTs: o.first_ts,
    lastTs: o.last_ts,
    state: o.state,
    smallOnly: o.small_only === 1,
  };
}

export interface PersistInput {
  /** 这张合单的成交，按成交时间排好。已经在库里的会被跳过。 */
  fills: readonly EngineFill[];
  /** 触发的时刻（引擎时钟）。 */
  nowSec: number;
  gapSec: number;
  maxSpanSec: number;
  trackHours: number;
  /** 没有一笔单独过门槛、合计过门槛触发的。 */
  smallOnly: boolean;
  /** 触发时钱包在聪明钱名单里。 */
  smart: boolean;
  mode: OrderMode;
  /**
   * 新开链时首条先压着（全小单推送关着时的全小单根合单）：读者已知的金额留空，链上第一次进来锚点
   * 成交才算对读者开口（./follow.ts）；正式模式下首条事件同时记 held，先不推。
   */
  holdOpen?: boolean;
  /**
   * 只往活跃的链上挂（引擎把成交挂到它内存里的活跃链上时）：库里同键已经没有活跃的链（别的进程刚
   * 让它清仓结束了）、也没有能接管的合单时什么都不写，返回 null，不拿这笔成交开新链。
   */
  chainOnly?: boolean;
  paramsHash: string | null;
  ruleVersion: number;
}

export interface PersistResult {
  order: LiveOrder;
  /** 这张合单所在的链（还在跟进期里时）；链已经过了跟进期是 null。 */
  chain: LiveChain | null;
  /** 这一次新写进 order_fills 的笔数。 */
  inserted: number;
  /** 新插了一行 orders（不是接管已有的）。 */
  created: boolean;
  /** 新开了一条链，写了 open 事件。 */
  opened: boolean;
  /** 合单在库里还开着。接管到一张已收单的（同一秒开张的那种）时为 false。 */
  open: boolean;
  /** 新开的链是反手：旧链的根编号。 */
  flipOf: number | null;
}

/**
 * 一张触发了的合单（或挂到活跃链上的成交）落库。一个立即事务里依次：
 * 1. 去掉已经在库里的成交；一笔新的都没有时，这些成交所在的合单还开着就接管它，否则什么都不做；
 * 2. 找同键、时间接得上、还开着的合单，有就把成交并进去；
 * 3. 否则同键有活跃的链就作为链上的下一张（role = add），没有就作为根开一条新链，写 open 事件。
 *    买入的根合单开链时，同一钱包在同一市场的对立结果上有活跃的买入链，就是反手：flip_of 指回那条
 *    链，首条事件写 flip，旧链记下新链（flip_root_id），两条链互相指向。
 */
export function persistOrder(
  db: DB,
  input: PersistInput,
): PersistResult | null {
  const { fills, nowSec, gapSec, maxSpanSec } = input;
  if (fills.length === 0) return null;
  const head = fills[0];
  const wallet = head.wallet.toLowerCase();
  return db
    .transaction((): PersistResult | null => {
      const known = knownFillKeys(
        db,
        fills.map((f) => f.key),
      );
      const fresh = fills.filter((f) => !known.has(f.key));
      if (fresh.length === 0) {
        // 别的进程已经把这些成交落了库：那张合单还开着就接管，好接着往里并。
        const last = fills[fills.length - 1];
        const row = db
          .prepare(
            "SELECT o.* FROM order_fills f JOIN orders o ON o.id = f.order_id WHERE f.dedup_key = ?",
          )
          .get(last.key) as OrderRow | undefined;
        if (!row || row.state !== "open") return null;
        const chain = getChain(db, row.root_id);
        return {
          order: liveOrder(row),
          chain:
            chain && chain.tracking_until > nowSec ? liveChain(chain) : null,
          inserted: 0,
          created: false,
          opened: false,
          open: true,
          flipOf: null,
        };
      }
      let firstTs = Infinity;
      let lastTs = -Infinity;
      for (const f of fresh) {
        firstTs = Math.min(firstTs, f.ts);
        lastTs = Math.max(lastTs, f.ts);
      }

      // 接管：同键、还开着、时间接得上的合单。
      const candidates = db
        .prepare(
          `SELECT * FROM orders
            WHERE wallet = ? AND asset = ? AND side = ? AND state = 'open'
              AND last_ts >= ? AND first_ts <= ?
            ORDER BY last_ts DESC`,
        )
        .all(
          wallet,
          head.asset,
          head.side,
          firstTs - gapSec,
          lastTs + gapSec,
        ) as OrderRow[];
      const takeOver = candidates.find((o) =>
        fresh.every((f) =>
          fitsWindow(
            { firstTs: o.first_ts, lastTs: o.last_ts },
            f.ts,
            gapSec,
            maxSpanSec,
          ),
        ),
      );
      if (takeOver) {
        const inserted = insertFills(
          db,
          takeOver.id,
          takeOver.root_id,
          fresh,
          nowSec,
        );
        const row = getOrder(db, takeOver.id)!;
        const chain = getChain(db, row.root_id);
        return {
          order: liveOrder(row),
          chain:
            chain && chain.tracking_until > nowSec ? liveChain(chain) : null,
          inserted,
          created: false,
          opened: false,
          open: true,
          flipOf: null,
        };
      }

      const chainRow = db
        .prepare(
          `SELECT * FROM order_chains
            WHERE wallet = ? AND asset = ? AND side = ? AND ended_reason IS NULL AND tracking_until > ?
            ORDER BY root_id DESC LIMIT 1`,
        )
        .get(wallet, head.asset, head.side, nowSec) as ChainRow | undefined;
      const openKey = `${wallet}:${head.asset}:${head.side}:${firstTs}`;
      const insertOrder = db.prepare(
        `INSERT OR IGNORE INTO orders
           (open_key, root_id, seq, role, wallet, asset, side, condition_id, outcome, outcome_index,
            title, slug, event_slug, first_ts, last_ts, small_only, state, fired_at, mode, smart,
            params_hash, rule_version)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?, ?, ?)`,
      );
      const orderValues = (
        rootId: number | null,
        seq: number,
        role: "root" | "add",
      ) =>
        [
          openKey,
          rootId,
          seq,
          role,
          wallet,
          head.asset,
          head.side,
          head.conditionId,
          head.outcome,
          head.outcomeIndex,
          head.title,
          head.slug,
          head.eventSlug,
          firstTs,
          lastTs,
          input.smallOnly ? 1 : 0,
          nowSec,
          input.mode,
          input.smart ? 1 : 0,
          input.paramsHash,
          input.ruleVersion,
        ] as const;

      // open_key 撞上了：同一秒开张的那张已经在库里（别的进程刚写的，或者已经收单了），并进去。
      const adoptByOpenKey = (): PersistResult => {
        const row = db
          .prepare("SELECT * FROM orders WHERE open_key = ?")
          .get(openKey) as OrderRow;
        const inserted = insertFills(db, row.id, row.root_id, fresh, nowSec);
        const after = getOrder(db, row.id)!;
        const chain = getChain(db, after.root_id);
        return {
          order: liveOrder(after),
          chain:
            chain && chain.tracking_until > nowSec ? liveChain(chain) : null,
          inserted,
          created: false,
          opened: false,
          open: after.state === "open",
          flipOf: null,
        };
      };

      if (chainRow) {
        // 链上的卖出合单（exit）也占一个序号：final 事件按 (root_id, seq) 唯一。
        const seq = nextOrderSeq(db, chainRow.root_id);
        const r = insertOrder.run(...orderValues(chainRow.root_id, seq, "add"));
        if (r.changes !== 1) return adoptByOpenKey();
        const id = Number(r.lastInsertRowid);
        db.prepare(
          "UPDATE order_chains SET orders = orders + 1, rev = rev + 1, updated_at = ? WHERE root_id = ?",
        ).run(nowSec, chainRow.root_id);
        const inserted = insertFills(db, id, chainRow.root_id, fresh, nowSec);
        const row = getOrder(db, id)!;
        return {
          order: liveOrder(row),
          chain: liveChain(chainRow),
          inserted,
          created: true,
          opened: false,
          open: true,
          flipOf: null,
        };
      }

      if (input.chainOnly) return null;
      const r = insertOrder.run(...orderValues(null, 0, "root"));
      if (r.changes !== 1) return adoptByOpenKey();
      const id = Number(r.lastInsertRowid);
      db.prepare("UPDATE orders SET root_id = id WHERE id = ?").run(id);
      const trackingUntil = nowSec + input.trackHours * 3600;
      // 反手：同一钱包在同一市场的对立结果上有活跃的买入链（卖出链不算）。
      const prev =
        head.side === "BUY"
          ? (db
              .prepare(
                `SELECT * FROM order_chains
                  WHERE wallet = ? AND condition_id = ? AND asset != ? AND side = 'BUY'
                    AND ended_reason IS NULL AND tracking_until > ?
                  ORDER BY root_id DESC LIMIT 1`,
              )
              .get(wallet, head.conditionId, head.asset, nowSec) as
              | ChainRow
              | undefined)
          : undefined;
      db.prepare(
        `INSERT INTO order_chains (root_id, wallet, asset, side, condition_id, flip_asset, orders, tracking_until, mode, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`,
      ).run(
        id,
        wallet,
        head.asset,
        head.side,
        head.conditionId,
        prev?.asset ?? null,
        trackingUntil,
        input.mode,
        nowSec,
      );
      const inserted = insertFills(db, id, id, fresh, nowSec);
      const row = getOrder(db, id)!;
      let prevOutcome: string | null = null;
      if (prev) {
        db.prepare("UPDATE orders SET flip_of = ? WHERE id = ?").run(
          prev.root_id,
          id,
        );
        db.prepare(
          "UPDATE order_chains SET flip_root_id = ?, flipped_at = ?, flip_asset = ? WHERE root_id = ?",
        ).run(id, nowSec, head.asset, prev.root_id);
        prevOutcome =
          (
            db
              .prepare("SELECT outcome FROM orders WHERE id = ?")
              .get(prev.root_id) as { outcome: string | null } | undefined
          )?.outcome ?? null;
      }
      // 影子运行时没人收到通知；「读者已知」记的是这一刻按合单规则会写进首条通知的金额。首条压着的
      // （全小单推送关着时的全小单链）留空，第一次进来锚点成交时才记（./follow.ts）。
      const held = !!input.holdOpen && row.anchored === 0;
      db.prepare(
        "UPDATE order_chains SET known_usd = ?, known_tier = ?, last_notify_at = ? WHERE root_id = ?",
      ).run(
        held ? null : row.usd,
        held ? null : tierOf(row.usd),
        held ? null : nowSec,
        id,
      );
      db.prepare(
        `INSERT OR IGNORE INTO order_events
           (root_id, order_id, kind, seq, usd, anchored_usd, known_before, tier, payload, mode, push_state, created_at)
         VALUES (?, ?, ?, 0, ?, ?, NULL, ?, ?, ?, ?, ?)`,
      ).run(
        id,
        id,
        prev ? "flip" : "open",
        row.usd,
        row.anchored_usd,
        tierOf(row.usd),
        JSON.stringify({
          ...orderSnapshot(row),
          // 合单对象（S21）：开链这一刻的链就是这张根合单。
          chain: eventChainSnapshot(db, id),
          order: eventOrderSnapshot(db, id),
          smallOnly: input.smallOnly,
          smart: input.smart,
          // 首条压着（S16 的延迟出口和 X 据此找链对读者开口的那张合单：压着的链放出来时是第一张
          // 进来锚点成交的合单，不是根合单）。
          held: held && input.mode === "live",
          ...(prev
            ? {
                flipOf: prev.root_id,
                prev: {
                  outcome: prevOutcome,
                  usd: prev.usd,
                  shares: prev.shares,
                  exitUsd: prev.exit_usd,
                  exitShares: prev.exit_shares,
                },
              }
            : {}),
        }),
        input.mode,
        held && input.mode === "live" ? "held" : "",
        nowSec,
      );
      return {
        order: liveOrder(row),
        chain: { rootId: id, key: liveOrder(row).key, trackingUntil },
        inserted,
        created: true,
        opened: true,
        open: true,
        flipOf: prev?.root_id ?? null,
      };
    })
    .immediate();
}

/**
 * 往一张还开着的合单里并成交。库里那一行已经收单了（别的进程收的）就什么都不写，返回
 * open = false，由引擎改走别的路。
 */
export function appendFills(
  db: DB,
  orderId: number,
  fills: readonly EngineFill[],
  nowSec: number,
): { open: boolean; inserted: number; order: LiveOrder | null } {
  return db
    .transaction(() => {
      const row = getOrder(db, orderId);
      if (!row || row.state !== "open") {
        return { open: false, inserted: 0, order: null };
      }
      const inserted = insertFills(
        db,
        row.id,
        row.root_id,
        fills,
        nowSec,
        row.role === "exit",
      );
      return {
        open: true,
        inserted,
        order: liveOrder(getOrder(db, orderId)!),
      };
    })
    .immediate();
}

export interface PersistExitInput {
  /** 买入链的根合单编号。 */
  rootId: number;
  /** 这条链的代币上的卖出成交（同一钱包），按成交时间排好。已经在库里的会被跳过。 */
  fills: readonly EngineFill[];
  nowSec: number;
  gapSec: number;
  maxSpanSec: number;
  mode: OrderMode;
  smart: boolean;
  paramsHash: string | null;
  ruleVersion: number;
}

export interface PersistExitResult {
  order: LiveOrder;
  inserted: number;
  /** 新插了一行卖出合单。 */
  created: boolean;
  /** 合单在库里还开着。 */
  open: boolean;
}

/**
 * 买入链上同一代币的卖出落库（S12）：并进这条链上还开着、时间接得上的卖出合单，没有就在链上开一张
 * 新的（role = exit，和同向的合单共用序号）。金额只进这张合单自己的合计和链的卖出累计。库里没有
 * 这条链、它不是买入链、已经结束或者过了跟进期时什么都不写，返回 null（引擎改走别的路）；成交都
 * 已经在库里时同样返回 null。
 */
export function persistExit(
  db: DB,
  input: PersistExitInput,
): PersistExitResult | null {
  const { rootId, fills, nowSec, gapSec, maxSpanSec } = input;
  if (fills.length === 0) return null;
  return db
    .transaction((): PersistExitResult | null => {
      const chain = getChain(db, rootId);
      if (
        !chain ||
        chain.side !== "BUY" ||
        chain.ended_reason != null ||
        chain.tracking_until <= nowSec
      ) {
        return null;
      }
      const known = knownFillKeys(
        db,
        fills.map((f) => f.key),
      );
      const fresh = fills.filter((f) => !known.has(f.key));
      if (fresh.length === 0) return null;
      let firstTs = Infinity;
      let lastTs = -Infinity;
      for (const f of fresh) {
        firstTs = Math.min(firstTs, f.ts);
        lastTs = Math.max(lastTs, f.ts);
      }
      const opens = db
        .prepare(
          "SELECT * FROM orders WHERE root_id = ? AND role = 'exit' AND state = 'open' ORDER BY last_ts DESC",
        )
        .all(rootId) as OrderRow[];
      const takeOver = opens.find((o) =>
        fresh.every((f) =>
          fitsWindow(
            { firstTs: o.first_ts, lastTs: o.last_ts },
            f.ts,
            gapSec,
            maxSpanSec,
          ),
        ),
      );
      const adopt = (row: OrderRow): PersistExitResult => {
        const inserted = insertFills(db, row.id, rootId, fresh, nowSec, true);
        const after = getOrder(db, row.id)!;
        return {
          order: liveOrder(after),
          inserted,
          created: false,
          open: after.state === "open",
        };
      };
      if (takeOver) return adopt(takeOver);

      const head = fresh[0];
      const wallet = head.wallet.toLowerCase();
      const openKey = `${wallet}:${head.asset}:${head.side}:${firstTs}:exit:${rootId}`;
      const r = db
        .prepare(
          `INSERT OR IGNORE INTO orders
             (open_key, root_id, seq, role, wallet, asset, side, condition_id, outcome, outcome_index,
              title, slug, event_slug, first_ts, last_ts, small_only, state, fired_at, mode, smart,
              params_hash, rule_version)
           VALUES (?, ?, ?, 'exit', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'open', ?, ?, ?, ?, ?)`,
        )
        .run(
          openKey,
          rootId,
          nextOrderSeq(db, rootId),
          wallet,
          head.asset,
          head.side,
          head.conditionId,
          head.outcome,
          head.outcomeIndex,
          head.title,
          head.slug,
          head.eventSlug,
          firstTs,
          lastTs,
          nowSec,
          input.mode,
          input.smart ? 1 : 0,
          input.paramsHash,
          input.ruleVersion,
        );
      if (r.changes !== 1) {
        // 别的进程刚开了同一张：并进去。
        return adopt(
          db
            .prepare("SELECT * FROM orders WHERE open_key = ?")
            .get(openKey) as OrderRow,
        );
      }
      const id = Number(r.lastInsertRowid);
      const inserted = insertFills(db, id, rootId, fresh, nowSec, true);
      return {
        order: liveOrder(getOrder(db, id)!),
        inserted,
        created: true,
        open: true,
      };
    })
    .immediate();
}

/**
 * 逐笔规则晚一轮才认可的成交：库里那一笔标成锚点，合单和链的锚点金额跟着加，合单不再算全小单。
 * 买入链上的卖出成交只改它自己的卖出合单，不进链的锚点金额。返回真改了的笔数；不在库里、或者早就
 * 是锚点的不算。touched 给了就把改到的链的根编号放进去（引擎据此再判一次跟进）。
 */
export function markAnchored(
  db: DB,
  keys: readonly string[],
  nowSec: number,
  touched?: Set<number>,
): number {
  if (keys.length === 0) return 0;
  return db
    .transaction(() => {
      let n = 0;
      const sel = db.prepare(
        `SELECT f.order_id, f.root_id, f.usd, o.role
           FROM order_fills f JOIN orders o ON o.id = f.order_id
          WHERE f.dedup_key = ? AND f.anchored = 0`,
      );
      const upFill = db.prepare(
        "UPDATE order_fills SET anchored = 1 WHERE dedup_key = ?",
      );
      const upOrder = db.prepare(
        "UPDATE orders SET anchored = anchored + 1, anchored_usd = anchored_usd + ?, small_only = 0, rev = rev + 1 WHERE id = ?",
      );
      const upChain = db.prepare(
        "UPDATE order_chains SET anchored_usd = anchored_usd + ?, rev = rev + 1, updated_at = ? WHERE root_id = ?",
      );
      for (const k of keys) {
        const f = sel.get(k) as
          | { order_id: number; root_id: number; usd: number; role: string }
          | undefined;
        if (!f) continue;
        upFill.run(k);
        upOrder.run(f.usd, f.order_id);
        if (f.role !== "exit") {
          upChain.run(f.usd, nowSec, f.root_id);
          releaseHeld(db, f.root_id);
        }
        touched?.add(f.root_id);
        n++;
      }
      return n;
    })
    .immediate();
}

export interface RereadWrite {
  /** 这张合单所在的链；合单不在库里、或者是买入链上的卖出合单时是 null（什么都没写）。 */
  rootId: number | null;
  /** 新写进去、计入合计的吃单成交。 */
  added: number;
  addedUsd: number;
  /** 新写进去、不计入的挂单成交。 */
  maker: number;
  makerUsd: number;
}

/**
 * 点名补读回来的成交落库（S15），一个立即事务。counted 是抓取下限以下的吃单成交：计入这张合单和
 * 链的合计（笔数、金额、份额、均价、最高最低价），来源记 reread，抓到的时刻记 nowSec；不改合单的
 * 首末时间，不算锚点，不动全小单的标记。maker 是这个钱包自己的挂单成交：落库，taker、counted 都是
 * 0，不计入任何合计。已经在库里的（成交流先到了、上一次补读读过）跳过。有写进去的就让合单和链的
 * 版本号加一，消息据此重新排版。合单已经收单的照样写（收单之后才回来的补读，消息靠进行中的编辑
 * 补上）。买入链上的卖出合单不补读，这里也不接。
 */
export function appendRereadFills(
  db: DB,
  orderId: number,
  counted: readonly EngineFill[],
  maker: readonly EngineFill[],
  nowSec: number,
): RereadWrite {
  return db
    .transaction((): RereadWrite => {
      const out: RereadWrite = {
        rootId: null,
        added: 0,
        addedUsd: 0,
        maker: 0,
        makerUsd: 0,
      };
      const row = getOrder(db, orderId);
      if (!row || row.role === "exit") return out;
      out.rootId = row.root_id;
      const ins = db.prepare(
        `INSERT OR IGNORE INTO order_fills
           (dedup_key, order_id, root_id, ts, usd, size, price, tx, anchored, taker, counted, source, caught_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 'reread', ?)`,
      );
      let shares = 0;
      let minPrice = Infinity;
      let maxPrice = -Infinity;
      for (const f of counted) {
        const r = ins.run(
          f.key,
          row.id,
          row.root_id,
          f.ts,
          f.usd,
          f.size,
          f.price,
          f.tx,
          1,
          1,
          nowSec,
        );
        if (r.changes !== 1) continue;
        out.added++;
        out.addedUsd += f.usd;
        shares += f.size;
        minPrice = Math.min(minPrice, f.price);
        maxPrice = Math.max(maxPrice, f.price);
      }
      for (const f of maker) {
        const r = ins.run(
          f.key,
          row.id,
          row.root_id,
          f.ts,
          f.usd,
          f.size,
          f.price,
          f.tx,
          0,
          0,
          nowSec,
        );
        if (r.changes !== 1) continue;
        out.maker++;
        out.makerUsd += f.usd;
      }
      if (out.added > 0) {
        db.prepare(
          `UPDATE orders SET
             fills = fills + ?, usd = usd + ?, shares = shares + ?,
             vwap = CASE WHEN shares + ? > 0 THEN (usd + ?) / (shares + ?) ELSE NULL END,
             min_price = MIN(COALESCE(min_price, ?), ?), max_price = MAX(COALESCE(max_price, ?), ?),
             rev = rev + 1
           WHERE id = ?`,
        ).run(
          out.added,
          out.addedUsd,
          shares,
          shares,
          out.addedUsd,
          shares,
          minPrice,
          minPrice,
          maxPrice,
          maxPrice,
          row.id,
        );
        db.prepare(
          `UPDATE order_chains SET
             fills = fills + ?, usd = usd + ?, shares = shares + ?,
             vwap = CASE WHEN shares + ? > 0 THEN (usd + ?) / (shares + ?) ELSE NULL END,
             rev = rev + 1, updated_at = ?
           WHERE root_id = ?`,
        ).run(
          out.added,
          out.addedUsd,
          shares,
          shares,
          out.addedUsd,
          shares,
          nowSec,
          row.root_id,
        );
      } else if (out.maker > 0) {
        db.prepare("UPDATE orders SET rev = rev + 1 WHERE id = ?").run(row.id);
        db.prepare(
          "UPDATE order_chains SET rev = rev + 1, updated_at = ? WHERE root_id = ?",
        ).run(nowSec, row.root_id);
      }
      return out;
    })
    .immediate();
}

export type CloseOutcome =
  | { status: "closed" }
  /** 库里那一行已经不开着了。 */
  | { status: "gone" }
  /** 按库里的首末笔时间还不该收（别的进程刚并进了新成交）；带回库里的时间。 */
  | { status: "fresh"; order: LiveOrder };

/**
 * 收单：在一个立即事务里读库里那一行，decide 按库里的首末笔时间给出收单原因（不该收给 null），
 * 该收就改成 closed，写 final 事件（同一张只写一条）。
 */
export function closeOrder(
  db: DB,
  orderId: number,
  decide: (o: LiveOrder) => CloseReason | null,
  nowSec: number,
): CloseOutcome {
  return db
    .transaction((): CloseOutcome => {
      const row = getOrder(db, orderId);
      if (!row || row.state !== "open") return { status: "gone" };
      const reason = decide(liveOrder(row));
      if (reason == null) return { status: "fresh", order: liveOrder(row) };
      closeOrderRow(db, row, reason, nowSec);
      return { status: "closed" };
    })
    .immediate();
}

/**
 * 收掉库里这一行（调用方的事务里跑，已经确认它还开着，row 是刚读的）：改成 closed，链的版本号加一
 * （原地编辑的消息据此改成「已收单」），写 final 事件（同一张只写一条）。清仓结束链时（./follow.ts）
 * 也用它。收单时还是全小单的根合单在 order_outcomes 里记一行（S17），结果回填循环补结算结果；战绩
 * 归属以收单这一刻为准，之后才进来的锚点不把它挪出去。
 */
export function closeOrderRow(
  db: DB,
  row: OrderRow,
  reason: CloseReason,
  nowSec: number,
): void {
  db.prepare(
    "UPDATE orders SET state = 'closed', close_reason = ?, closed_at = ?, rev = rev + 1 WHERE id = ? AND state = 'open'",
  ).run(reason, nowSec, row.id);
  if (row.role === "root" && row.small_only === 1) {
    db.prepare(
      "INSERT OR IGNORE INTO order_outcomes (order_id) VALUES (?)",
    ).run(row.id);
  }
  db.prepare(
    "UPDATE order_chains SET rev = rev + 1, updated_at = ? WHERE root_id = ?",
  ).run(nowSec, row.root_id);
  const chain = getChain(db, row.root_id);
  const chainUsd = chain?.usd ?? row.usd;
  db.prepare(
    `INSERT OR IGNORE INTO order_events
       (root_id, order_id, kind, seq, usd, anchored_usd, known_before, tier, payload, mode, push_state, created_at)
     VALUES (?, ?, 'final', ?, ?, ?, ?, ?, ?, ?, '', ?)`,
  ).run(
    row.root_id,
    row.id,
    row.seq,
    chainUsd,
    chain?.anchored_usd ?? row.anchored_usd,
    chain?.known_usd ?? null,
    tierOf(chainUsd),
    JSON.stringify({
      ...orderSnapshot(row),
      reason,
      // 合单对象（S21）：链和这张刚收单的合单在这一刻的样子。
      chain: eventChainSnapshot(db, row.root_id),
      order: eventOrderSnapshot(db, row.id),
    }),
    row.mode,
    nowSec,
  );
}

/**
 * 推送开关翻动（拆单聚合 S11）：另一种模式的活跃链全部结束，链上还开着的合单收单，原因都记
 * switch；之后的成交按新模式开新链。一个立即事务；两个进程各做一遍也只收一次。返回收掉的合单数
 * 和结束的链数。
 */
export function endOtherModeChains(
  db: DB,
  mode: OrderMode,
  nowSec: number,
): { closed: number; ended: number } {
  return db
    .transaction(() => {
      const rows = db
        .prepare(
          "SELECT * FROM orders WHERE state = 'open' AND mode != ? ORDER BY id",
        )
        .all(mode) as OrderRow[];
      for (const r of rows) closeOrderRow(db, r, "switch", nowSec);
      const ended = db
        .prepare(
          `UPDATE order_chains
              SET ended_reason = 'switch', tracking_until = MIN(tracking_until, ?),
                  rev = rev + 1, updated_at = ?
            WHERE mode != ? AND ended_reason IS NULL AND tracking_until > ?`,
        )
        .run(nowSec, nowSec, mode, nowSec).changes;
      return { closed: rows.length, ended };
    })
    .immediate();
}

// ---------------------------------------------------------------- 保留期

/** order_fills 留多少天（合单、链、事件一直留）；点名补读的记录 order_rereads 同样留这么久。 */
export const ORDER_FILLS_KEEP_DAYS = 90;
const PRUNE_DAY_KEY = "order_fills_prune_last_day";

/**
 * 每个 UTC 日清一次 90 天以前的 order_fills，挂在提醒循环每天一次的清理槽里。今天清过了返回
 * null；标记在删完之后才写，删失败下一轮再来。
 */
export function maybePruneOrderFills(db: DB, nowSec: number): number | null {
  const today = new Date(nowSec * 1000).toISOString().slice(0, 10);
  const row = db
    .prepare("SELECT value FROM config WHERE key = ?")
    .get(PRUNE_DAY_KEY) as { value: string | null } | undefined;
  if (row?.value === today) return null;
  const cutoff = nowSec - ORDER_FILLS_KEEP_DAYS * 86_400;
  const removed = db
    .prepare("DELETE FROM order_fills WHERE ts < ?")
    .run(cutoff).changes;
  // 点名补读的记录（S15）跟着成交明细留 90 天（按开始读的时刻）。
  db.prepare("DELETE FROM order_rereads WHERE at < ?").run(cutoff);
  // 合单的对手盘（S28）按读的时刻留 90 天。
  db.prepare("DELETE FROM order_counterparty_reads WHERE read_at < ?").run(
    cutoff,
  );
  db.prepare("DELETE FROM order_counterparties WHERE read_at < ?").run(cutoff);
  // 试单雷达（S33）按试单时刻留 90 天。
  db.prepare("DELETE FROM probe_fills WHERE ts < ?").run(cutoff);
  db.prepare("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)").run(
    PRUNE_DAY_KEY,
    today,
  );
  return removed;
}

/** order_messages 留多少天（S11）：跟进链最长 24 小时，过了就不会再编辑。 */
export const ORDER_MESSAGES_KEEP_DAYS = 30;
const MESSAGES_PRUNE_DAY_KEY = "order_messages_prune_last_day";

/** 每个 UTC 日清一次 30 天以前登记的合单消息编号；今天清过了返回 null。 */
export function maybePruneOrderMessages(db: DB, nowSec: number): number | null {
  const today = new Date(nowSec * 1000).toISOString().slice(0, 10);
  const row = db
    .prepare("SELECT value FROM config WHERE key = ?")
    .get(MESSAGES_PRUNE_DAY_KEY) as { value: string | null } | undefined;
  if (row?.value === today) return null;
  const removed = db
    .prepare("DELETE FROM order_messages WHERE created_at < ?")
    .run(nowSec - ORDER_MESSAGES_KEEP_DAYS * 86_400).changes;
  // 同事件合并的记录（S30）只在消息还能编辑、回复时有用，和消息编号一起清。
  db.prepare("DELETE FROM order_event_merges WHERE merged_at < ?").run(
    nowSec - ORDER_MESSAGES_KEEP_DAYS * 86_400,
  );
  db.prepare("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)").run(
    MESSAGES_PRUNE_DAY_KEY,
    today,
  );
  return removed;
}
