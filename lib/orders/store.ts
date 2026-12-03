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

export type OrderMode = "shadow" | "live";
export type CloseReason = "gap" | "span" | "restart" | "switch";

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
  /** 归并键：小写的钱包、代币、方向（同 sessionize 的 orderKey）。 */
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

interface OrderRow {
  id: number;
  root_id: number;
  seq: number;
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
  anchored_usd: number;
  mode: string;
}

interface ChainRow {
  root_id: number;
  wallet: string;
  asset: string;
  side: string;
  tracking_until: number;
  orders: number;
  fills: number;
  usd: number;
  shares: number;
  vwap: number | null;
  anchored_usd: number;
  known_usd: number | null;
}

const liveOrder = (r: OrderRow): LiveOrder => ({
  id: r.id,
  rootId: r.root_id,
  seq: r.seq,
  key: chainKey(r.wallet, r.asset, r.side),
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

// 成交写进 order_fills，成功写进的才加进合单和链的合计。在调用方的事务里跑。
function insertFills(
  db: DB,
  orderId: number,
  rootId: number,
  fills: readonly EngineFill[],
  nowSec: number,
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
  db.prepare(
    `UPDATE order_chains SET
       fills = fills + ?, usd = usd + ?, shares = shares + ?,
       vwap = CASE WHEN shares + ? > 0 THEN (usd + ?) / (shares + ?) ELSE NULL END,
       anchored_usd = anchored_usd + ?, rev = rev + 1, updated_at = ?
     WHERE root_id = ?`,
  ).run(n, usd, shares, shares, usd, shares, anchoredUsd, nowSec, rootId);
  return n;
}

const getOrder = (db: DB, id: number) =>
  db.prepare("SELECT * FROM orders WHERE id = ?").get(id) as
    | OrderRow
    | undefined;
const getChain = (db: DB, rootId: number) =>
  db.prepare("SELECT * FROM order_chains WHERE root_id = ?").get(rootId) as
    | ChainRow
    | undefined;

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
}

/**
 * 一张触发了的合单（或挂到活跃链上的成交）落库。一个立即事务里依次：
 * 1. 去掉已经在库里的成交；一笔新的都没有时，这些成交所在的合单还开着就接管它，否则什么都不做；
 * 2. 找同键、时间接得上、还开着的合单，有就把成交并进去；
 * 3. 否则同键有活跃的链就作为链上的下一张（role = add），没有就作为根开一条新链，写 open 事件。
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
        };
      };

      if (chainRow) {
        const seq = chainRow.orders;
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
        };
      }

      const r = insertOrder.run(...orderValues(null, 0, "root"));
      if (r.changes !== 1) return adoptByOpenKey();
      const id = Number(r.lastInsertRowid);
      db.prepare("UPDATE orders SET root_id = id WHERE id = ?").run(id);
      const trackingUntil = nowSec + input.trackHours * 3600;
      db.prepare(
        `INSERT INTO order_chains (root_id, wallet, asset, side, condition_id, orders, tracking_until, mode, updated_at)
         VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)`,
      ).run(
        id,
        wallet,
        head.asset,
        head.side,
        head.conditionId,
        trackingUntil,
        input.mode,
        nowSec,
      );
      const inserted = insertFills(db, id, id, fresh, nowSec);
      const row = getOrder(db, id)!;
      // 影子运行时没人收到通知；「读者已知」记的是这一刻按合单规则会写进首条通知的金额。
      db.prepare(
        "UPDATE order_chains SET known_usd = ?, known_tier = ?, last_notify_at = ? WHERE root_id = ?",
      ).run(row.usd, tierOf(row.usd), nowSec, id);
      db.prepare(
        `INSERT OR IGNORE INTO order_events
           (root_id, order_id, kind, seq, usd, anchored_usd, known_before, tier, payload, mode, push_state, created_at)
         VALUES (?, ?, 'open', 0, ?, ?, NULL, ?, ?, ?, '', ?)`,
      ).run(
        id,
        id,
        row.usd,
        row.anchored_usd,
        tierOf(row.usd),
        JSON.stringify({
          ...orderSnapshot(row),
          smallOnly: input.smallOnly,
          smart: input.smart,
        }),
        input.mode,
        nowSec,
      );
      return {
        order: liveOrder(row),
        chain: { rootId: id, key: liveOrder(row).key, trackingUntil },
        inserted,
        created: true,
        opened: true,
        open: true,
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
      const inserted = insertFills(db, row.id, row.root_id, fills, nowSec);
      return {
        open: true,
        inserted,
        order: liveOrder(getOrder(db, orderId)!),
      };
    })
    .immediate();
}

/**
 * 逐笔规则晚一轮才认可的成交：库里那一笔标成锚点，合单和链的锚点金额跟着加，合单不再算全小单。
 * 返回真改了的笔数；不在库里、或者早就是锚点的不算。
 */
export function markAnchored(
  db: DB,
  keys: readonly string[],
  nowSec: number,
): number {
  if (keys.length === 0) return 0;
  return db
    .transaction(() => {
      let n = 0;
      const sel = db.prepare(
        "SELECT order_id, root_id, usd FROM order_fills WHERE dedup_key = ? AND anchored = 0",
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
          | { order_id: number; root_id: number; usd: number }
          | undefined;
        if (!f) continue;
        upFill.run(k);
        upOrder.run(f.usd, f.order_id);
        upChain.run(f.usd, nowSec, f.root_id);
        n++;
      }
      return n;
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
      db.prepare(
        "UPDATE orders SET state = 'closed', close_reason = ?, closed_at = ?, rev = rev + 1 WHERE id = ? AND state = 'open'",
      ).run(reason, nowSec, orderId);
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
          chain: chain
            ? {
                orders: chain.orders,
                fills: chain.fills,
                usd: chain.usd,
                shares: chain.shares,
                vwap: chain.vwap,
              }
            : null,
        }),
        row.mode,
        nowSec,
      );
      return { status: "closed" };
    })
    .immediate();
}

// ---------------------------------------------------------------- 保留期

/** order_fills 留多少天（合单、链、事件一直留）。 */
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
  const removed = db
    .prepare("DELETE FROM order_fills WHERE ts < ?")
    .run(nowSec - ORDER_FILLS_KEEP_DAYS * 86_400).changes;
  db.prepare("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)").run(
    PRUNE_DAY_KEY,
    today,
  );
  return removed;
}
