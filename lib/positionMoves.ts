import type { DB } from "./db";
import {
  MOVE_FLOOR_USD,
  MOVE_KINDS,
  type MoveKind,
  type MoveKindFilter,
} from "./holdingsRules";

export { MOVES_VIEW_LIMIT } from "./holdingsRules";
import type {
  SmartPosition,
  SnapshotRun,
  StoredPosition,
} from "./smartPositions";

// 持仓变动流(2026-11-04)。每小时的持仓快照(lib/smartPositions.ts)拍完,和每个
// 钱包上一份持仓比,记下新开、加仓、减仓、清仓。**只是展示**:不发信号、不进策略、
// 不改任何公开数字;以后的个人规则推送和每日动向从 smart_position_moves 取事件。
//
// 难的是「不见了」那一半:一个仓这一轮没出现,可能是卖了,也可能是这一轮没取到、
// 只取到一部分、市场结算后赎回了,或者上游这一次少给了行。规则逐条对应:
//   1. 取数失败的钱包不比(快照那一层本来就沿用它上一轮的行)。
//   2. 只有整本取到的(上游没有下一页)才说「不见了」;上一份不是整本的,新出现的
//      仓只有首次建仓晚于上一份才算新开。
//   3. 上游标成已结算、等赎回的仓(settledKeys)不算清仓;剩下的清仓候选再问一次
//      gamma 市场关了没有,关了是结算,查不到的这一轮不记(exitsUnconfirmed)。
//   4. 上一份至少 WIPE_MIN_POSITIONS 个仓、这次读回来是空的:先不信,行照旧保留,
//      下一轮还是空才认;一轮里一半以上这样的钱包都读空,整轮都不认。
//   5. 仓位变了、最近一次动作却早于上一份快照(LAG_SLACK_SEC 以前):两份读得不
//      一致,不记。新出现的仓也这样判 —— 那说明上一份其实漏了它,上一轮为它记的
//      清仓撤掉(retracted)。
//   6. 新钱包(表里没有它的行,也没有比过的记录)第一轮只存不比。
//
// 金额:变动股数 × 价格(变动后那一行的现价;清仓用变动前那一行的)和成本的变化
// 各算一遍、取大的,不到 MOVE_FLOOR_USD 不记 —— 与持仓榜「成本和现值取大的」
// 同一个意思。成本是上游的 entry_cost_usdc(不含手续费)。

/** 上一份快照往前这么久以内的动作,可能还没进上一份(上游入库有延迟)。 */
export const LAG_SLACK_SEC = 15 * 60;
/** 上一份至少这么多个仓、这次一个都没读到:先不信。 */
export const WIPE_MIN_POSITIONS = 3;
/** 一轮里读空的占「可能读空」的钱包这么大比例、且至少这么多个:整轮读空都不认。 */
export const MASS_WIPE_SHARE = 0.5;
export const MASS_WIPE_MIN = 5;
/** 股数变化小于这个数当没变(浮点误差)。 */
const SIZE_EPS = 0.01;

export const posKey = (conditionId: string, outcomeIndex: number): string =>
  `${conditionId}:${outcomeIndex}`;

/** 一笔变动(入库的样子)。 */
export interface PositionMove {
  /** 这一张快照的时刻:同一轮的变动同一个 ts。 */
  ts: number;
  /** 拿来比的上一份持仓的时刻(那个钱包上一次取到的快照)。 */
  prevTs: number;
  wallet: string;
  conditionId: string;
  outcomeIndex: 0 | 1;
  kind: MoveKind;
  sizeBefore: number;
  sizeAfter: number;
  costBefore: number;
  costAfter: number;
  /** 计价用的价格;null = 上游没给现价,也反推不出来。 */
  price: number | null;
  /** |Δ股数| × price 与 |Δ成本| 取大的。 */
  usd: number;
  outcome: string;
  title: string;
  slug: string;
  eventSlug: string;
  endDate: string | null;
  name: string | null;
}

export interface PrevBook {
  /** 表里这份持仓的快照时刻(行上的 fetched_at)。 */
  fetchedAt: number;
  /** 那一次整本取到(没有下一页)。不知道的按 false。 */
  complete: boolean;
  positions: SmartPosition[];
}

export interface NextBook {
  fetchedAt: number;
  complete: boolean;
  positions: SmartPosition[];
  /** 上游标成已结算、等赎回的仓(posKey)。 */
  settledKeys: ReadonlySet<string>;
}

export interface WalletDiff {
  prevTs: number;
  /** 新开 / 加仓 / 减仓,和还要问市场关了没有的清仓候选(kind exit)。都已过金额门槛。 */
  moves: PositionMove[];
  /** 新出现、但最近一次动作早于上一份快照的仓:上一份漏了它。 */
  reappeared: { conditionId: string; outcomeIndex: 0 | 1 }[];
  /** 仓位变了、最近一次动作却早于上一份快照:读得不一致,不记。 */
  inconsistent: number;
}

const markPrice = (p: SmartPosition): number | null =>
  p.curPrice ?? (p.size > 0 ? p.valueUsd / p.size : null);

/** 变动金额:|Δ股数| × 价格 与 |Δ成本| 取大的。 */
export function moveUsd(
  dSize: number,
  price: number | null,
  dCost: number,
): number {
  return Math.max(Math.abs(dSize) * (price ?? 0), Math.abs(dCost));
}

function makeMove(
  kind: MoveKind,
  wallet: string,
  ts: number,
  prevTs: number,
  before: SmartPosition | null,
  after: SmartPosition | null,
): PositionMove {
  const head = (after ?? before) as SmartPosition;
  const sizeBefore = before?.size ?? 0;
  const sizeAfter = after?.size ?? 0;
  const costBefore = before?.costUsd ?? 0;
  const costAfter = after?.costUsd ?? 0;
  // 清仓:仓已经不在了,用上一份里的现价。
  const price = markPrice(head);
  return {
    ts,
    prevTs,
    wallet,
    conditionId: head.conditionId,
    outcomeIndex: head.outcomeIndex,
    kind,
    sizeBefore,
    sizeAfter,
    costBefore,
    costAfter,
    price,
    usd: moveUsd(sizeAfter - sizeBefore, price, costAfter - costBefore),
    outcome: head.outcome || before?.outcome || "",
    title: head.title || before?.title || "",
    slug: head.slug || before?.slug || "",
    eventSlug: head.eventSlug || before?.eventSlug || "",
    endDate: head.endDate ?? before?.endDate ?? null,
    name: after?.name ?? before?.name ?? null,
  };
}

/**
 * 纯函数:一个钱包的上一份持仓 → 这一份,比出变动(规则见文件头 2、3 的前半、5)。
 * 清仓候选原样带出来,问市场关了没有是调用方的事。
 */
export function diffWalletBook(
  wallet: string,
  prev: PrevBook,
  next: NextBook,
): WalletDiff {
  const out: WalletDiff = {
    prevTs: prev.fetchedAt,
    moves: [],
    reappeared: [],
    inconsistent: 0,
  };
  // 早于这个时刻的动作,上一份里一定已经有了。
  const quietBefore = prev.fetchedAt - LAG_SLACK_SEC;
  const before = new Map(
    prev.positions.map((p) => [posKey(p.conditionId, p.outcomeIndex), p]),
  );
  const seen = new Set<string>();
  for (const n of next.positions) {
    const key = posKey(n.conditionId, n.outcomeIndex);
    seen.add(key);
    const p = before.get(key);
    const quiet = n.lastEventAt != null && n.lastEventAt < quietBefore;
    if (!p) {
      if (quiet) {
        out.reappeared.push({
          conditionId: n.conditionId,
          outcomeIndex: n.outcomeIndex,
        });
        continue;
      }
      const newSince =
        n.firstEntryAt != null && n.firstEntryAt > prev.fetchedAt;
      if (!prev.complete && !newSince) continue;
      const m = makeMove(
        "open",
        wallet,
        next.fetchedAt,
        prev.fetchedAt,
        null,
        n,
      );
      if (m.usd >= MOVE_FLOOR_USD) out.moves.push(m);
      continue;
    }
    const dSize = n.size - p.size;
    if (Math.abs(dSize) < Math.max(SIZE_EPS, p.size * 1e-6)) continue;
    const m = makeMove(
      dSize > 0 ? "add" : "reduce",
      wallet,
      next.fetchedAt,
      prev.fetchedAt,
      p,
      n,
    );
    if (m.usd < MOVE_FLOOR_USD) continue;
    if (quiet) {
      out.inconsistent++;
      continue;
    }
    out.moves.push(m);
  }
  if (next.complete) {
    for (const [key, p] of before) {
      if (seen.has(key) || next.settledKeys.has(key)) continue;
      const m = makeMove(
        "exit",
        wallet,
        next.fetchedAt,
        prev.fetchedAt,
        p,
        null,
      );
      if (m.usd >= MOVE_FLOOR_USD) out.moves.push(m);
    }
  }
  return out;
}

// ---------------------------------------------------------------- 一轮的计划

/** smart_positions_wallets 的一行:表里那份持仓是哪一刻、是不是整本取到的。 */
export interface WalletState {
  fetchedAt: number;
  complete: boolean;
  /** 读空了先不信的那一轮;null = 没有在等确认。 */
  heldAt: number | null;
}

/** 这一轮取到的一个钱包(快照那一层的 WalletBook 加上钱包地址)。 */
export interface FetchedBook {
  wallet: string;
  complete: boolean;
  positions: SmartPosition[];
  settledKeys: readonly string[];
}

export interface WalletPlan {
  wallet: string;
  /** apply = 整钱包替换;hold = 读空了先不信,行和状态照旧。 */
  action: "apply" | "hold";
  /** null = 不比(新钱包,或 hold)。 */
  diff: WalletDiff | null;
  /** 表里那份持仓的时刻;null = 表里没有它。 */
  prevTs: number | null;
}

/**
 * 纯函数:这一轮取到的每个钱包 → 怎么处理(规则见文件头 4、6)。prevRows 是表里
 * 每个钱包现在的行,states 是 smart_positions_wallets。
 */
export function planWallets(
  books: FetchedBook[],
  prevRows: Map<string, StoredPosition[]>,
  states: Map<string, WalletState>,
  ts: number,
): { plans: WalletPlan[]; massWipe: boolean } {
  const isEmpty = (b: FetchedBook) =>
    b.positions.length === 0 && b.settledKeys.length === 0;
  const canWipe = (b: FetchedBook) =>
    (prevRows.get(b.wallet)?.length ?? 0) >= WIPE_MIN_POSITIONS;
  const eligible = books.filter(canWipe);
  const emptied = eligible.filter(isEmpty).length;
  const massWipe =
    emptied >= MASS_WIPE_MIN && emptied >= MASS_WIPE_SHARE * eligible.length;

  const plans = books.map((b): WalletPlan => {
    const rows = prevRows.get(b.wallet) ?? [];
    const st = states.get(b.wallet) ?? null;
    const prevTs =
      st?.fetchedAt ??
      (rows.length > 0 ? Math.max(...rows.map((r) => r.fetchedAt)) : null);
    if (canWipe(b) && isEmpty(b) && (massWipe || st?.heldAt == null)) {
      return { wallet: b.wallet, action: "hold", diff: null, prevTs };
    }
    if (prevTs == null) {
      return { wallet: b.wallet, action: "apply", diff: null, prevTs };
    }
    const diff = diffWalletBook(
      b.wallet,
      { fetchedAt: prevTs, complete: st?.complete ?? false, positions: rows },
      {
        fetchedAt: ts,
        complete: b.complete,
        positions: b.positions,
        settledKeys: new Set(b.settledKeys),
      },
    );
    return { wallet: b.wallet, action: "apply", diff, prevTs };
  });
  return { plans, massWipe };
}

// ---------------------------------------------------------------- 存取

export function loadWalletStates(db: DB): Map<string, WalletState> {
  const rows = db
    .prepare(
      "SELECT wallet, fetched_at, complete, held_at FROM smart_positions_wallets",
    )
    .all() as {
    wallet: string;
    fetched_at: number;
    complete: number;
    held_at: number | null;
  }[];
  return new Map(
    rows.map((r) => [
      r.wallet,
      {
        fetchedAt: r.fetched_at,
        complete: r.complete === 1,
        heldAt: r.held_at,
      },
    ]),
  );
}

export function saveWalletState(db: DB, wallet: string, s: WalletState): void {
  db.prepare(
    "INSERT OR REPLACE INTO smart_positions_wallets (wallet, fetched_at, complete, held_at) VALUES (?, ?, ?, ?)",
  ).run(wallet, s.fetchedAt, s.complete ? 1 : 0, s.heldAt);
}

const MOVE_COLS = `ts, prev_ts, wallet, condition_id, outcome_index, kind,
  size_before, size_after, cost_before, cost_after, price, usd, outcome, title,
  slug, event_slug, end_date, name`;

export function insertMove(db: DB, m: PositionMove): void {
  db.prepare(
    `INSERT OR REPLACE INTO smart_position_moves (${MOVE_COLS})
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    m.ts,
    m.prevTs,
    m.wallet,
    m.conditionId,
    m.outcomeIndex,
    m.kind,
    m.sizeBefore,
    m.sizeAfter,
    m.costBefore,
    m.costAfter,
    m.price,
    m.usd,
    m.outcome,
    m.title,
    m.slug,
    m.eventSlug,
    m.endDate,
    m.name,
  );
}

/** 撤掉上一轮(ts)为这个仓记的清仓:上一份漏了它。返回撤掉的条数(0 或 1)。 */
export function retractExit(
  db: DB,
  wallet: string,
  pos: { conditionId: string; outcomeIndex: number },
  ts: number,
): number {
  return db
    .prepare(
      `DELETE FROM smart_position_moves
       WHERE ts = ? AND wallet = ? AND condition_id = ? AND outcome_index = ? AND kind = 'exit'`,
    )
    .run(ts, wallet, pos.conditionId, pos.outcomeIndex).changes;
}

/**
 * 这个钱包这一轮取到并比过了:它之前记下、这一轮没撤掉的清仓从此不会再撤回,记下确认
 * 的时刻(个人规则的持仓变动事件等这一列非空才推清仓)。要在 retractExit 之后调。
 * 返回确认的条数。
 */
export function confirmExits(db: DB, wallet: string, atSec: number): number {
  return db
    .prepare(
      `UPDATE smart_position_moves SET confirmed_at = ?
       WHERE wallet = ? AND kind = 'exit' AND confirmed_at IS NULL AND ts < ?`,
    )
    .run(atSec, wallet, atSec).changes;
}

/**
 * 没机会再比的清仓也算确认了:钱包的行过了 `purgeBeforeSec` 被清掉(之后再取到就当新钱包,
 * 只存不比),或者钱包已经不在 smart_positions_wallets 里(离开了池子)。快照那一轮清完
 * 行之后调。返回确认的条数。
 */
export function sweepExitConfirmations(
  db: DB,
  atSec: number,
  purgeBeforeSec: number,
): number {
  return db
    .prepare(
      `UPDATE smart_position_moves SET confirmed_at = ?
       WHERE kind = 'exit' AND confirmed_at IS NULL
         AND (ts < ? OR wallet NOT IN (SELECT wallet FROM smart_positions_wallets))`,
    )
    .run(atSec, purgeBeforeSec).changes;
}

// ---------------------------------------------------------------- 读

/** 页面与对外接口看到的一笔变动。 */
export interface MoveView extends PositionMove {
  key: string;
  /** 新开 / 加仓:加进来的股数的均价(Δ成本 ÷ Δ股数,不含手续费);别的为 null。 */
  tradePrice: number | null;
  /** 同一轮里,这个钱包在这个市场的另一边也有变动。 */
  bothSides: boolean;
}

export interface MoveTally {
  moves: number;
  wallets: number;
  usd: number;
}
export type MoveSummary = Record<MoveKind, MoveTally>;

export interface MovesQuery {
  kind: MoveKindFilter;
  /** 只看这个时刻以后的快照(含)。 */
  sinceSec: number;
  minUsd: number;
  /** 搜市场标题、slug、钱包名、地址。 */
  q?: string;
  wallet?: string | null;
  conditionId?: string | null;
  limit: number;
}

export interface MovesResult {
  /** 符合筛选(含 kind)的笔数;moves 只给前 limit 笔。 */
  total: number;
  /** 时间窗、金额、搜索、钱包、市场筛过,不看 kind 的分类合计。 */
  summary: MoveSummary;
  moves: MoveView[];
  /** 表里最早一笔的快照时刻;null = 还没有任何变动记录。 */
  firstTs: number | null;
}

type MoveDbRow = {
  ts: number;
  prev_ts: number;
  wallet: string;
  condition_id: string;
  outcome_index: number;
  kind: string;
  size_before: number;
  size_after: number;
  cost_before: number;
  cost_after: number;
  price: number | null;
  usd: number;
  outcome: string | null;
  title: string | null;
  slug: string | null;
  event_slug: string | null;
  end_date: string | null;
  name: string | null;
};

const asKind = (k: string): MoveKind =>
  (MOVE_KINDS as readonly string[]).includes(k) ? (k as MoveKind) : "add";

/** Δ成本 ÷ Δ股数,只给新开 / 加仓;算出来不在 0–1 之间的当不知道。 */
export function tradePriceOf(
  m: Pick<
    PositionMove,
    "kind" | "sizeBefore" | "sizeAfter" | "costBefore" | "costAfter"
  >,
): number | null {
  if (m.kind !== "open" && m.kind !== "add") return null;
  const dSize = m.sizeAfter - m.sizeBefore;
  const dCost = m.costAfter - m.costBefore;
  if (dSize <= 0 || dCost <= 0) return null;
  const p = dCost / dSize;
  return p > 0 && p <= 1 ? p : null;
}

function fromDb(r: MoveDbRow): PositionMove {
  return {
    ts: r.ts,
    prevTs: r.prev_ts,
    wallet: r.wallet,
    conditionId: r.condition_id,
    outcomeIndex: r.outcome_index === 1 ? 1 : 0,
    kind: asKind(r.kind),
    sizeBefore: r.size_before,
    sizeAfter: r.size_after,
    costBefore: r.cost_before,
    costAfter: r.cost_after,
    price: r.price,
    usd: r.usd,
    outcome: r.outcome ?? "",
    title: r.title ?? "",
    slug: r.slug ?? "",
    eventSlug: r.event_slug ?? "",
    endDate: r.end_date,
    name: r.name,
  };
}

const escapeLike = (s: string): string => s.replace(/[\\%_]/g, (c) => `\\${c}`);

const emptyTally = (): MoveTally => ({ moves: 0, wallets: 0, usd: 0 });

/** 按筛选读变动:新的快照在前,同一张快照里金额大的在前。 */
export function queryMoves(db: DB, q: MovesQuery): MovesResult {
  const where = ["ts >= ?", "usd >= ?"];
  const args: (string | number)[] = [q.sinceSec, q.minUsd];
  if (q.wallet) {
    where.push("wallet = ?");
    args.push(q.wallet.toLowerCase());
  }
  if (q.conditionId) {
    where.push("condition_id = ?");
    args.push(q.conditionId.toLowerCase());
  }
  const needle = (q.q ?? "").trim().toLowerCase();
  if (needle) {
    const pat = `%${escapeLike(needle)}%`;
    where.push(
      `(lower(coalesce(title, '')) LIKE ? ESCAPE '\\' OR lower(coalesce(slug, '')) LIKE ? ESCAPE '\\'
        OR lower(coalesce(name, '')) LIKE ? ESCAPE '\\' OR wallet LIKE ? ESCAPE '\\')`,
    );
    args.push(pat, pat, pat, pat);
  }
  const base = where.join(" AND ");

  const summary = Object.fromEntries(
    MOVE_KINDS.map((k) => [k, emptyTally()]),
  ) as MoveSummary;
  const tallies = db
    .prepare(
      `SELECT kind, COUNT(*) AS n, COUNT(DISTINCT wallet) AS w, SUM(usd) AS usd
       FROM smart_position_moves WHERE ${base} GROUP BY kind`,
    )
    .all(...args) as { kind: string; n: number; w: number; usd: number }[];
  for (const t of tallies) {
    if (!(MOVE_KINDS as readonly string[]).includes(t.kind)) continue;
    summary[t.kind as MoveKind] = { moves: t.n, wallets: t.w, usd: t.usd };
  }
  const total =
    q.kind === "all"
      ? MOVE_KINDS.reduce((s, k) => s + summary[k].moves, 0)
      : summary[q.kind].moves;

  const kindSql = q.kind === "all" ? "" : " AND kind = ?";
  const kindArgs = q.kind === "all" ? [] : [q.kind];
  const rows = (
    db
      .prepare(
        `SELECT ${MOVE_COLS} FROM smart_position_moves WHERE ${base}${kindSql}
         ORDER BY ts DESC, usd DESC, wallet, condition_id, outcome_index LIMIT ?`,
      )
      .all(...args, ...kindArgs, q.limit) as MoveDbRow[]
  ).map(fromDb);

  // 两边同时变动:按这一页的快照时刻范围查一次,不受金额 / 种类筛选影响。
  const both = new Set<string>();
  if (rows.length > 0) {
    const lo = rows[rows.length - 1].ts;
    const hi = rows[0].ts;
    const pairs = db
      .prepare(
        `SELECT ts, wallet, condition_id FROM smart_position_moves
         WHERE ts >= ? AND ts <= ?
         GROUP BY ts, wallet, condition_id HAVING COUNT(DISTINCT outcome_index) > 1`,
      )
      .all(lo, hi) as { ts: number; wallet: string; condition_id: string }[];
    for (const p of pairs) both.add(`${p.ts}:${p.wallet}:${p.condition_id}`);
  }
  const first = db
    .prepare("SELECT MIN(ts) AS ts FROM smart_position_moves")
    .get() as { ts: number | null };

  return {
    total,
    summary,
    moves: rows.map((m) => ({
      ...m,
      key: `${m.ts}:${m.wallet}:${posKey(m.conditionId, m.outcomeIndex)}`,
      tradePrice: tradePriceOf(m),
      bothSides: both.has(`${m.ts}:${m.wallet}:${m.conditionId}`),
    })),
    firstTs: first.ts,
  };
}

/** 最近一次比过的快照时刻(有钱包取到并替换的那一轮);null = 还没有。 */
export function latestComparedAt(db: DB): number | null {
  const r = db
    .prepare("SELECT MAX(fetched_at) AS ts FROM smart_positions_wallets")
    .get() as { ts: number | null };
  return r.ts;
}

/** 站内一笔变动:多两个本站读数,路由在返回前补上。 */
export interface MoveRow extends MoveView {
  score: number | null;
  isWhitelist: boolean;
}

/** GET /api/holdings/moves 的响应(页面与路由共用)。 */
export interface MovesResponse {
  /** 最近一次比过的快照时刻;null = 还没有。 */
  snapshotAt: number | null;
  /** 最近一次比过的快照比 STALE_AFTER_SEC 还旧。 */
  stale: boolean;
  /** 上一轮快照的统计;null = 引擎还没跑过。 */
  run: Omit<SnapshotRun, "firstError"> | null;
  kind: MoveKindFilter;
  hours: number;
  minUsd: number;
  q: string;
  total: number;
  summary: MoveSummary;
  /** 表里最早一笔变动的快照时刻:早于它的没有记录。 */
  firstTs: number | null;
  moves: MoveRow[];
  error?: string;
}
