import type { DB } from "../db";

// 合单的相对大小（拆单聚合 S29，P27）：每张合单两个倍数，只显示，不进推送、触发和评分。
//
// - 相对钱包：这张合单的金额 ÷ 这个钱包近 90 天合单金额的中位数（合单引擎记的 orders，影子和正式
//   都算，买卖都算，不含这张）。不到 5 张写「—」（walletOrders 给出有几张，页面写原因）。
//   「不含这张」：知道合单号的去掉那一张；钱包页一行是一条跟进链，去掉整条链；成交页在页面上现切的合单
//   没有合单号，去掉同一个市场、时间段和它重叠的引擎合单。
// - 相对市场：这张合单的金额 ÷ market_latest.vol24（全市场快照里这个市场最近的一行，按市场看，不分
//   结果）。快照超过 30 分钟写「—」（stale），没有这个市场写「—」（missing）。
// - 不读盘口深度：只有推送时读过盘口的合单才有，混着用两种合单不可比。
// - 不加新表：钱包的合单金额每次按需从 orders 读，进程内按钱包缓存 10 分钟。

export const RELATIVE_RULES = {
  /** 钱包中位数往回看几天。 */
  windowDays: 90,
  /** 钱包至少几张合单（不含这张）才算倍数。 */
  minOrders: 5,
  /** 行情快照最多多旧还用。 */
  snapshotMaxAgeSec: 30 * 60,
  /** 倍数到这么多倍加粗。 */
  boldX: 10,
  /** 钱包合单金额在进程里缓存多久。 */
  cacheMs: 10 * 60_000,
} as const;

/** 三处接口的新参数：只有 relative=1 才算，别的值和不带一样（响应逐字节不变）。 */
export const RELATIVE_PARAM = "relative";
export function relativeOn(raw: string | null): boolean {
  return raw === "1";
}

/** 一张合单的两个倍数。 */
export interface RelativeSize {
  /** 金额 ÷ 钱包近 90 天合单金额的中位数；不到 minOrders 张是 null。 */
  wallet: number | null;
  /** 算中位数用了几张（不含这张）。 */
  walletOrders: number;
  /** 金额 ÷ 市场 24 小时成交量（0–1 以上都可能）；读不到是 null。 */
  market: number | null;
  /** market 是 null 的原因：快照超过 30 分钟，或者快照里没有这个市场。 */
  marketNote: "stale" | "missing" | null;
}

/** 中位数（偶数个取中间两个的平均）；空数组是 null。 */
export function median(xs: readonly number[]): number | null {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** 钱包近 90 天的一张合单。 */
export interface WalletOrderSize {
  id: number;
  rootId: number;
  usd: number;
  conditionId: string;
  firstTs: number;
  lastTs: number;
}

/** 要算倍数的一张合单（或一条链）。 */
export interface RelativeInput {
  wallet: string;
  conditionId: string | null;
  usd: number;
  firstTs: number;
  lastTs: number;
  /** 引擎合单号：去掉这一张。 */
  orderId?: number | null;
  /** 跟进链的根：去掉整条链。 */
  rootId?: number | null;
}

/** 这一行要去掉的那几张合单。 */
function excludes(input: RelativeInput): (o: WalletOrderSize) => boolean {
  if (input.rootId != null) return (o) => o.rootId === input.rootId;
  if (input.orderId != null) return (o) => o.id === input.orderId;
  const cid = input.conditionId?.toLowerCase() ?? null;
  return (o) =>
    cid != null &&
    o.conditionId === cid &&
    o.firstTs <= input.lastTs &&
    o.lastTs >= input.firstTs;
}

/** 相对钱包的倍数（纯函数）。 */
export function relativeToWallet(
  orders: readonly WalletOrderSize[],
  input: RelativeInput,
  minOrders: number = RELATIVE_RULES.minOrders,
): { wallet: number | null; walletOrders: number } {
  const drop = excludes(input);
  const kept = orders.filter((o) => !drop(o)).map((o) => o.usd);
  const m = median(kept);
  return {
    wallet:
      kept.length >= minOrders && m != null && m > 0 ? input.usd / m : null,
    walletOrders: kept.length,
  };
}

/** 相对市场（纯函数）。 */
export function relativeToMarket(
  usd: number,
  snap: { vol24: number | null; seenAt: number } | null,
  nowSec: number,
  maxAgeSec: number = RELATIVE_RULES.snapshotMaxAgeSec,
): { market: number | null; marketNote: RelativeSize["marketNote"] } {
  if (!snap || snap.vol24 == null || !(snap.vol24 > 0)) {
    return { market: null, marketNote: "missing" };
  }
  if (nowSec - snap.seenAt > maxAgeSec) {
    return { market: null, marketNote: "stale" };
  }
  return { market: usd / snap.vol24, marketNote: null };
}

// ---------------------------------------------------------------- 读库

const walletCache = new Map<string, { at: number; rows: WalletOrderSize[] }>();
const CACHE_MAX = 2_000;

/** 只给测试用：清掉进程里的缓存。 */
export function clearRelativeCache(): void {
  walletCache.clear();
}

function walletOrders(
  db: DB,
  wallet: string,
  nowSec: number,
  nowMs: number,
): WalletOrderSize[] {
  const w = wallet.toLowerCase();
  const hit = walletCache.get(w);
  if (hit && nowMs - hit.at < RELATIVE_RULES.cacheMs) return hit.rows;
  const rows = (
    db
      .prepare(
        `SELECT id, COALESCE(root_id, id) AS root, usd, lower(condition_id) AS cid, first_ts, last_ts
           FROM orders WHERE wallet = ? AND last_ts >= ?`,
      )
      .all(w, nowSec - RELATIVE_RULES.windowDays * 86_400) as {
      id: number;
      root: number;
      usd: number;
      cid: string;
      first_ts: number;
      last_ts: number;
    }[]
  ).map((r) => ({
    id: r.id,
    rootId: r.root,
    usd: r.usd,
    conditionId: r.cid,
    firstTs: r.first_ts,
    lastTs: r.last_ts,
  }));
  if (walletCache.size >= CACHE_MAX) walletCache.clear();
  walletCache.set(w, { at: nowMs, rows });
  return rows;
}

function marketSnaps(
  db: DB,
  cids: readonly string[],
): Map<string, { vol24: number | null; seenAt: number }> {
  const out = new Map<string, { vol24: number | null; seenAt: number }>();
  const uniq = [...new Set(cids.map((c) => c.toLowerCase()))];
  for (let i = 0; i < uniq.length; i += 400) {
    const part = uniq.slice(i, i + 400);
    const rows = db
      .prepare(
        `SELECT condition_id AS cid, vol24, seen_at FROM market_latest
          WHERE condition_id IN (${part.map(() => "?").join(",")})`,
      )
      .all(...part) as {
      cid: string;
      vol24: number | null;
      seen_at: number;
    }[];
    for (const r of rows) out.set(r.cid, { vol24: r.vol24, seenAt: r.seen_at });
  }
  return out;
}

/** 一批合单的两个倍数，顺序和输入一样。读不动库就整批抛错，由调用方降级。 */
export function relativeSizes(
  db: DB,
  inputs: readonly RelativeInput[],
  nowSec: number,
  nowMs: number = Date.now(),
): RelativeSize[] {
  const snaps = marketSnaps(
    db,
    inputs.flatMap((i) => (i.conditionId ? [i.conditionId] : [])),
  );
  return inputs.map((i) => {
    const w = relativeToWallet(walletOrders(db, i.wallet, nowSec, nowMs), i);
    const m = relativeToMarket(
      i.usd,
      i.conditionId ? (snaps.get(i.conditionId.toLowerCase()) ?? null) : null,
      nowSec,
    );
    return { ...w, ...m };
  });
}
