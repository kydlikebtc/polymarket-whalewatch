import type { DB } from "./db";
import { dataApiV2Url } from "./dataApiV2";
import { fetchWithRetry } from "./fetchWithRetry";
import { mapLimit } from "./mapLimit";
import {
  HOLDERS_PER_SIDE,
  NEG_RISK_NO_BURN_ADDRESS,
  parseHoldersBody,
  sidePrice,
  type RawHolder,
  type RawHolderGroup,
} from "./marketHolders";
import { LATEST_FRESH_SEC } from "./marketSnapshot";
import { clusteredInterval } from "./outcomeStats";
import { hourOf } from "./seriesRollup";
import { MARKET_MAKER_MIN_MARKETS } from "./walletStats";

// 做市商库存偏斜(下一轮脑暴 W19,2026-12-11)。
//
// 做市商的仓位多半是被动成交堆出来的:别人卖给它,它就多了一堆;它自己不一定看好那一边。
// 一个市场里已识别的做市商合起来净多哪一边、多多少,就是它们的「库存偏斜」。这里每小时给
// 成交前 50 名的市场各问一次 /v2/holders(每边按股数前 100 名,带盈亏那一版),数出其中
// 「已识别做市商」两边各持多少股,存进 mm_inventory,一个市场一小时一行:
//
//   - 已识别做市商 = wallet_stats 里做过的市场数到了做市线(MARKET_MAKER_MIN_MARKETS,
//     1,000)的钱包。本站没读过档案的钱包认不出来,所以这是下限;每边只看前 100 名,名单外
//     的小仓也数不到。负风险盘 No 一侧的销毁地址不是持有人,不数。
//   - 净持仓按股数算:outcome 0 的股数 − outcome 1 的股数(一股 Yes 加一股 No 合起来就是
//     $1,两边都拿的部分对冲掉了)。正数 = 净多 outcome 0(通常是 Yes)。折成美元按多的那一边
//     的现价(持有人行里现值 ÷ 股数的中位数;读不到用快照价)。
//   - 一个市场里一个做市商都没有,也写一行(mm_wallets = 0):「读过、没有」和「没读过」
//     不是一回事。
//
// 用到的地方,全是读本地表:
//   - 市场卡「做市商库存」那一行(/api/market/[cid]/mm-skew):最近 3 小时里的读数,
//     和 24 小时前那一小时比;
//   - /manage「阈值重推 → 持仓信号验证」的回看卡(/api/admin/mm-lead):做市商偏向一边以后,
//     24 小时后价格是往它多的那边走(领先),还是往反方向走(被动接盘、被吃),还是没动。
//
// 只是展示和研究读数:不写 alerts,不进战绩、评分、信号总线和任何推送。**不打心跳。**
//
// 怎么摊开:每 10 分钟一轮,一轮最多问 25 个这一小时还没读的市场(2 路并发),一小时 6 轮,
// 平时前两轮就读完;一个市场一小时最多问 2 次;一轮失败满 4 次就收手。一小时 50 次请求,
// 离 Data API 的总上限(800 次 / 10 秒)差得很远。

export const MM_INV_LABEL = "mmInventory";
/** 读成交排名在这以内的市场。 */
export const MM_INV_TOP = 50;
export const MM_INV_PER_PASS = 25;
export const MM_INV_CONCURRENCY = 2;
export const MM_INV_MAX_TRIES = 2;
export const MM_INV_ABORT_AFTER = 4;
export const MM_INV_BUDGET_MS = 60_000;
/** 循环的步长:每 10 分钟一轮。 */
export const MM_INV_STEP_SEC = 600;
export const MM_INV_KEEP_DAYS = 90;
export const MM_INV_RUN_KEY = "mm_inventory_run";
/** 过了这么久没读到过就在 /manage 标旧(两小时)。 */
export const MM_INV_STALE_AFTER_SEC = 2 * 3600;
/** 市场卡只用这么新的读数。 */
export const MM_SKEW_FRESH_SEC = 3 * 3600;
/** 净持仓折成美元不到这么多,市场卡写「大致持平」。 */
export const MM_FLAT_USD = 1_000;
/** 回看只取净持仓至少这么多的读数。 */
export const MM_LEAD_MIN_USD = 5_000;
/** 回看:24 小时后的价格变化在这以内算没动(±0.5¢,和告警验证同一条死区)。 */
export const MM_LEAD_DEAD_BAND = 0.005;
/** 回看:读数时的价格在这以外的不取(快结算了,价格只会往 0 或 1 走)。 */
export const MM_LEAD_PRICE_MIN = 0.03;
export const MM_LEAD_PRICE_MAX = 0.97;
/** 回看看最近几天。 */
export const MM_LEAD_DAYS = 30;
/** 回看结论至少要这么多个市场,不够写「样本不足」。 */
export const MM_LEAD_MIN_MARKETS = 30;
/** 每个市场存几个做市商的明细(按净持仓从大到小)。 */
export const MM_TOP_WALLETS = 5;

export type Fetcher = (url: string) => Promise<Response>;

const defaultFetcher: Fetcher = (url) =>
  fetchWithRetry(url, {
    // 不原地重试:失败的留给 10 分钟后的下一轮。
    attempts: 1,
    timeoutMs: 15_000,
    headers: { "User-Agent": "polymarket-whalewatch" },
    label: MM_INV_LABEL,
  });

export interface MmWalletNet {
  wallet: string;
  /** outcome 0 的股数 − outcome 1 的股数;正数 = 净多 outcome 0。 */
  net: number;
}

/** 一个市场一小时的读数(一行 mm_inventory)。 */
export interface MmInventoryRow {
  conditionId: string;
  hour: number;
  readAt: number;
  outcome0: string | null;
  outcome1: string | null;
  price0: number | null;
  price1: number | null;
  /** 每边上游列了几个持有人;到了 100 说明名单外还有人。 */
  holders0: number;
  holders1: number;
  mmWallets: number;
  shares0: number;
  shares1: number;
  top: MmWalletNet[];
}

const num = (v: unknown): number =>
  typeof v === "number" && Number.isFinite(v) ? v : 0;

/** 这些钱包里哪些是已识别的做市商(wallet_stats 的市场数到了做市线)。 */
export function marketMakersAmong(
  db: DB,
  wallets: readonly string[],
): Set<string> {
  const out = new Set<string>();
  const uniq = [...new Set(wallets.map((w) => w.toLowerCase()))];
  // SQLite 的绑定参数有上限:分批问。
  for (let i = 0; i < uniq.length; i += 400) {
    const part = uniq.slice(i, i + 400);
    const rows = db
      .prepare(
        `SELECT wallet FROM wallet_stats
          WHERE markets_traded >= ? AND wallet IN (${part.map(() => "?").join(", ")})`,
      )
      .all(MARKET_MAKER_MIN_MARKETS, ...part) as { wallet: string }[];
    for (const r of rows) out.add(r.wallet.toLowerCase());
  }
  return out;
}

/** 一个市场的持有人读数 → 一行(纯函数;做市商名单由调用方给)。 */
export function inventoryFromHolders(
  conditionId: string,
  groups: readonly RawHolderGroup[],
  makers: ReadonlySet<string>,
  meta: {
    hour: number;
    readAt: number;
    outcome0: string | null;
    outcome1: string | null;
    price0: number | null;
    price1: number | null;
  },
): MmInventoryRow {
  const bySide: [RawHolder[], RawHolder[]] = [[], []];
  const served: [number, number] = [0, 0];
  for (const g of groups) {
    const idx = g.holders.find((h) => h.outcomeIndex != null)?.outcomeIndex;
    if (idx !== 0 && idx !== 1) continue;
    served[idx] = Math.max(served[idx], g.served);
    for (const h of g.holders) {
      if (h.wallet === NEG_RISK_NO_BURN_ADDRESS) continue;
      if (h.outcomeIndex === 0 || h.outcomeIndex === 1)
        bySide[h.outcomeIndex].push(h);
    }
  }
  const perWallet = new Map<string, [number, number]>();
  for (const side of [0, 1] as const) {
    for (const h of bySide[side]) {
      if (!makers.has(h.wallet)) continue;
      const cur = perWallet.get(h.wallet) ?? [0, 0];
      cur[side] += h.shares;
      perWallet.set(h.wallet, cur);
    }
  }
  let shares0 = 0;
  let shares1 = 0;
  const nets: MmWalletNet[] = [];
  for (const [wallet, [s0, s1]] of perWallet) {
    shares0 += s0;
    shares1 += s1;
    nets.push({ wallet, net: s0 - s1 });
  }
  nets.sort(
    (a, b) =>
      Math.abs(b.net) - Math.abs(a.net) || a.wallet.localeCompare(b.wallet),
  );
  return {
    conditionId: conditionId.toLowerCase(),
    hour: meta.hour,
    readAt: meta.readAt,
    outcome0: meta.outcome0,
    outcome1: meta.outcome1,
    price0: sidePrice(bySide[0]) ?? meta.price0,
    price1: sidePrice(bySide[1]) ?? meta.price1,
    holders0: served[0],
    holders1: served[1],
    mmWallets: perWallet.size,
    shares0,
    shares1,
    top: nets.slice(0, MM_TOP_WALLETS),
  };
}

export interface MmInventoryRun {
  startedAt: number;
  ms: number;
  hour: number;
  /** 这一小时该读的市场(前 50 名里新鲜、不是短周期盘的)。 */
  scope: number;
  /** 这一轮开始时还没读的。 */
  due: number;
  asked: number;
  stored: number;
  failed: number;
  /** 这一轮存下的里面,有已识别做市商的市场数。 */
  withMm: number;
  aborted: boolean;
  pruned: number;
  error: string | null;
  /** 最近一次存下过读数的时刻。 */
  lastOkAt: number | null;
}

/** 这一小时里每个市场已经问过几次(进程内;重启就清零,最多多问几次)。 */
const tries = new Map<string, { hour: number; n: number }>();

/** 测试用:清掉进程内的次数记录。 */
export function resetMmInventoryState(): void {
  tries.clear();
}

export interface MmInventoryDeps {
  nowSec?: () => number;
  nowMs?: () => number;
  fetcher?: Fetcher;
  perPass?: number;
  budgetMs?: number;
}

interface Candidate {
  cid: string;
  outcome0: string | null;
  outcome1: string | null;
  price: number | null;
  price1: number | null;
}

/** 一轮:读这一小时还没读的市场,存下来,清掉过期的行,记一条运行记录。 */
export async function runMmInventoryPass(
  db: DB,
  deps: MmInventoryDeps = {},
): Promise<MmInventoryRun> {
  const nowSec = deps.nowSec ?? (() => Math.floor(Date.now() / 1000));
  const nowMs = deps.nowMs ?? (() => Date.now());
  const fetcher = deps.fetcher ?? defaultFetcher;
  const perPass = deps.perPass ?? MM_INV_PER_PASS;
  const budgetMs = deps.budgetMs ?? MM_INV_BUDGET_MS;
  const startedMs = nowMs();
  const startSec = nowSec();
  const hour = hourOf(startSec);
  for (const [cid, t] of tries) if (t.hour !== hour) tries.delete(cid);

  const scope = db
    .prepare(
      `SELECT condition_id AS cid, outcome0, outcome1, price, price1 FROM market_latest
        WHERE seen_at >= ? AND short_window = 0 AND rank <= ?
        ORDER BY rank`,
    )
    .all(startSec - LATEST_FRESH_SEC, MM_INV_TOP) as Candidate[];
  const done = new Set(
    (
      db
        .prepare("SELECT condition_id FROM mm_inventory WHERE ts = ?")
        .all(hour) as { condition_id: string }[]
    ).map((r) => r.condition_id),
  );
  const due = scope.filter((c) => !done.has(c.cid.toLowerCase()));
  const batch = due
    .filter((c) => (tries.get(c.cid)?.n ?? 0) < MM_INV_MAX_TRIES)
    .slice(0, perPass);

  const prev = readMmInventoryRun(db);
  const run: MmInventoryRun = {
    startedAt: startSec,
    ms: 0,
    hour,
    scope: scope.length,
    due: due.length,
    asked: 0,
    stored: 0,
    failed: 0,
    withMm: 0,
    aborted: false,
    pruned: 0,
    error: null,
    lastOkAt: prev?.lastOkAt ?? null,
  };
  const read: { c: Candidate; groups: RawHolderGroup[]; at: number }[] = [];
  try {
    await mapLimit(batch, MM_INV_CONCURRENCY, async (c) => {
      if (run.failed >= MM_INV_ABORT_AFTER || nowMs() - startedMs > budgetMs) {
        if (run.failed >= MM_INV_ABORT_AFTER) run.aborted = true;
        return;
      }
      run.asked++;
      const t = tries.get(c.cid);
      if (t) t.n++;
      else tries.set(c.cid, { hour, n: 1 });
      try {
        const res = await fetcher(
          dataApiV2Url("/holders", {
            condition: c.cid,
            include_pnl: true,
            limit: HOLDERS_PER_SIDE,
          }),
        );
        if (!res.ok) throw new Error(`holders ${res.status}`);
        read.push({
          c,
          groups: parseHoldersBody(await res.json()),
          at: nowSec(),
        });
      } catch (e) {
        run.failed++;
        run.error = e instanceof Error ? e.message : String(e);
      }
    });
  } finally {
    const makers = marketMakersAmong(
      db,
      read.flatMap((r) =>
        r.groups.flatMap((g) => g.holders.map((h) => h.wallet)),
      ),
    );
    const rows = read.map((r) =>
      inventoryFromHolders(r.c.cid, r.groups, makers, {
        hour,
        readAt: r.at,
        outcome0: r.c.outcome0,
        outcome1: r.c.outcome1,
        price0: r.c.price,
        price1: r.c.price1,
      }),
    );
    const ins = db.prepare(
      `INSERT OR REPLACE INTO mm_inventory
         (condition_id, ts, read_at, outcome0, outcome1, price0, price1, holders0, holders1,
          mm_wallets, shares0, shares1, top_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    db.transaction(() => {
      for (const r of rows) {
        ins.run(
          r.conditionId,
          r.hour,
          r.readAt,
          r.outcome0,
          r.outcome1,
          r.price0,
          r.price1,
          r.holders0,
          r.holders1,
          r.mmWallets,
          r.shares0,
          r.shares1,
          JSON.stringify(r.top),
        );
      }
      run.pruned = db
        .prepare("DELETE FROM mm_inventory WHERE ts < ?")
        .run(startSec - MM_INV_KEEP_DAYS * 86_400).changes;
    })();
    run.stored = rows.length;
    run.withMm = rows.filter((r) => r.mmWallets > 0).length;
    if (rows.length > 0) run.lastOkAt = startSec;
    run.ms = nowMs() - startedMs;
    db.prepare(
      "INSERT INTO config(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    ).run(MM_INV_RUN_KEY, JSON.stringify(run));
  }
  return run;
}

export function readMmInventoryRun(db: DB): MmInventoryRun | null {
  const row = db
    .prepare("SELECT value FROM config WHERE key = ?")
    .get(MM_INV_RUN_KEY) as { value: string | null } | undefined;
  if (!row?.value) return null;
  try {
    const r = JSON.parse(row.value) as Partial<MmInventoryRun>;
    if (!(num(r.startedAt) > 0)) return null;
    return {
      startedAt: num(r.startedAt),
      ms: num(r.ms),
      hour: num(r.hour),
      scope: num(r.scope),
      due: num(r.due),
      asked: num(r.asked),
      stored: num(r.stored),
      failed: num(r.failed),
      withMm: num(r.withMm),
      aborted: r.aborted === true,
      pruned: num(r.pruned),
      error: typeof r.error === "string" ? r.error : null,
      lastOkAt: num(r.lastOkAt) > 0 ? num(r.lastOkAt) : null,
    };
  } catch {
    return null;
  }
}

/** 有失败、或者收手了:引擎打一行警告。 */
export function mmInventoryNeedsWarn(r: MmInventoryRun): boolean {
  return r.failed > 0 || r.aborted;
}

export function mmInventoryLogLine(r: MmInventoryRun): string {
  return (
    `[mmInventory] hour ${new Date(r.hour * 1000).toISOString().slice(0, 13)}Z: ` +
    `scope ${r.scope}, due ${r.due}, asked ${r.asked}, stored ${r.stored} (with MM ${r.withMm}), ` +
    `failed ${r.failed}${r.aborted ? " (aborted)" : ""}${r.error ? `, last error: ${r.error}` : ""}, ${r.ms} ms`
  );
}

// ---------------------------------------------------------------------------
// 读:市场卡一行、/manage 回看。
// ---------------------------------------------------------------------------

interface StoredRow {
  condition_id: string;
  ts: number;
  read_at: number;
  outcome0: string | null;
  outcome1: string | null;
  price0: number | null;
  price1: number | null;
  holders0: number;
  holders1: number;
  mm_wallets: number;
  shares0: number;
  shares1: number;
  top_json: string | null;
}

export interface MmNet {
  /** 净多哪一边;净持仓折成美元不到 MM_FLAT_USD 是 null(大致持平)。 */
  longIdx: 0 | 1 | null;
  /** 净持仓的股数(绝对值)。 */
  shares: number;
  /** 折成美元:股数 × 多的那一边的现价;价格读不到是 null。 */
  usd: number | null;
}

/** 两边股数 → 净多哪边、多少(纯函数)。 */
export function netOf(
  shares0: number,
  shares1: number,
  price0: number | null,
  price1: number | null,
  flatUsd = MM_FLAT_USD,
): MmNet {
  const net = shares0 - shares1;
  const side: 0 | 1 = net >= 0 ? 0 : 1;
  const price =
    side === 0 ? price0 : (price1 ?? (price0 != null ? 1 - price0 : null));
  const usd = price != null ? Math.abs(net) * price : null;
  const flat = usd != null ? usd < flatUsd : Math.abs(net) === 0;
  return { longIdx: flat ? null : side, shares: Math.abs(net), usd };
}

export interface MmSkew {
  conditionId: string;
  readAt: number;
  outcome0: string | null;
  outcome1: string | null;
  price0: number | null;
  /** 前 100 名持有人里认出了几个做市商。 */
  wallets: number;
  shares0: number;
  shares1: number;
  net: MmNet;
  /** 有一边上游给满了 100 个:名单外还有人,做市商的小仓数不到。 */
  truncated: boolean;
  top: (MmWalletNet & { usd: number | null })[];
  /** 24 小时前那一小时的读数;没读过是 null。 */
  dayAgo: { readAt: number; wallets: number; net: MmNet } | null;
}

function parseTop(s: string | null): MmWalletNet[] {
  if (!s) return [];
  try {
    const v = JSON.parse(s) as unknown;
    if (!Array.isArray(v)) return [];
    return v
      .filter(
        (x): x is MmWalletNet =>
          typeof x === "object" &&
          x != null &&
          typeof (x as MmWalletNet).wallet === "string" &&
          typeof (x as MmWalletNet).net === "number",
      )
      .slice(0, MM_TOP_WALLETS);
  } catch {
    return [];
  }
}

/** 市场卡那一行:最近 3 小时里的最新读数,和 24 小时前那一小时比。没读过是 null。 */
export function readMmSkew(
  db: DB,
  conditionId: string,
  nowSec: number,
): MmSkew | null {
  const cid = conditionId.toLowerCase();
  const r = db
    .prepare(
      `SELECT * FROM mm_inventory WHERE condition_id = ? AND read_at >= ?
        ORDER BY ts DESC LIMIT 1`,
    )
    .get(cid, nowSec - MM_SKEW_FRESH_SEC) as StoredRow | undefined;
  if (!r) return null;
  const ago = db
    .prepare("SELECT * FROM mm_inventory WHERE condition_id = ? AND ts = ?")
    .get(cid, r.ts - 86_400) as StoredRow | undefined;
  const priceOf = (idx: number) =>
    idx === 0
      ? r.price0
      : (r.price1 ?? (r.price0 != null ? 1 - r.price0 : null));
  return {
    conditionId: cid,
    readAt: r.read_at,
    outcome0: r.outcome0,
    outcome1: r.outcome1,
    price0: r.price0,
    wallets: r.mm_wallets,
    shares0: r.shares0,
    shares1: r.shares1,
    net: netOf(r.shares0, r.shares1, r.price0, r.price1),
    truncated: r.holders0 >= HOLDERS_PER_SIDE || r.holders1 >= HOLDERS_PER_SIDE,
    top: parseTop(r.top_json).map((t) => {
      const p = priceOf(t.net >= 0 ? 0 : 1);
      return { ...t, usd: p != null ? Math.abs(t.net) * p : null };
    }),
    dayAgo: ago
      ? {
          readAt: ago.read_at,
          wallets: ago.mm_wallets,
          net: netOf(ago.shares0, ago.shares1, ago.price0, ago.price1),
        }
      : null,
  };
}

export interface MmLeadReport {
  since: number;
  days: number;
  /** 表里一共记了多少行、多少个市场、最早一行的小时(回看能看多远)。 */
  recorded: { rows: number; markets: number; firstAt: number | null };
  /** 取了几个读数(一个市场一天最多一个:那天第一个净持仓够 $5,000 的小时)。 */
  readings: number;
  markets: number;
  /** 24 小时后价格往做市商多的那边走了超过 0.5¢。 */
  same: number;
  /** 往反方向走了超过 0.5¢。 */
  against: number;
  flat: number;
  /** same / (same + against);没有分出方向的是 null。 */
  hitRate: number | null;
  /** 按市场聚簇的 95% 区间。 */
  interval: { lo: number; hi: number } | null;
  /** 平均往做市商多的那边走了几美分(负数 = 往反方向)。 */
  avgTowardCents: number | null;
  enough: boolean;
  minMarkets: number;
  minUsd: number;
}

/**
 * 回看:最近 30 天里,做市商偏向一边(净持仓至少 $5,000)以后 24 小时,价格往哪走。
 * 一个市场一天只取一个读数(那天第一个够线的小时),24 小时后那一小时也读过才算。读数时价格
 * 在 3¢–97¢ 以外的不取。领先 = 往做市商多的那边走;反方向 = 做市商被动接了盘、被吃了。
 */
export function mmLeadReport(
  db: DB,
  nowSec: number,
  days = MM_LEAD_DAYS,
): MmLeadReport {
  const since = nowSec - days * 86_400;
  const rec = db
    .prepare(
      "SELECT COUNT(*) AS rows, COUNT(DISTINCT condition_id) AS markets, MIN(ts) AS firstAt FROM mm_inventory",
    )
    .get() as { rows: number; markets: number; firstAt: number | null };
  const rows = db
    .prepare(
      `SELECT condition_id, ts, price0, price1, shares0, shares1 FROM mm_inventory
        WHERE ts >= ? AND mm_wallets > 0 AND price0 IS NOT NULL ORDER BY condition_id, ts`,
    )
    .all(since) as Pick<
    StoredRow,
    "condition_id" | "ts" | "price0" | "price1" | "shares0" | "shares1"
  >[];
  const later = db.prepare(
    "SELECT price0 FROM mm_inventory WHERE condition_id = ? AND ts = ? AND price0 IS NOT NULL",
  );
  const taken = new Set<string>();
  const markets = new Set<string>();
  let same = 0;
  let against = 0;
  let flat = 0;
  let towardSum = 0;
  for (const r of rows) {
    const p0 = r.price0 as number;
    if (p0 < MM_LEAD_PRICE_MIN || p0 > MM_LEAD_PRICE_MAX) continue;
    const day = `${r.condition_id}:${Math.floor(r.ts / 86_400)}`;
    if (taken.has(day)) continue;
    const net = netOf(
      r.shares0,
      r.shares1,
      r.price0,
      r.price1,
      MM_LEAD_MIN_USD,
    );
    if (net.longIdx == null) continue;
    const next = later.get(r.condition_id, r.ts + 86_400) as
      | { price0: number }
      | undefined;
    if (!next) continue;
    taken.add(day);
    markets.add(r.condition_id);
    const d = next.price0 - p0;
    const toward = net.longIdx === 0 ? d : -d;
    towardSum += toward;
    if (toward > MM_LEAD_DEAD_BAND) same++;
    else if (toward < -MM_LEAD_DEAD_BAND) against++;
    else flat++;
  }
  const readings = same + against + flat;
  const decided = same + against;
  return {
    since,
    days,
    recorded: { rows: rec.rows, markets: rec.markets, firstAt: rec.firstAt },
    readings,
    markets: markets.size,
    same,
    against,
    flat,
    hitRate: decided > 0 ? same / decided : null,
    interval:
      decided > 0 ? clusteredInterval(same, decided, markets.size) : null,
    avgTowardCents: readings > 0 ? (towardSum / readings) * 100 : null,
    enough: markets.size >= MM_LEAD_MIN_MARKETS,
    minMarkets: MM_LEAD_MIN_MARKETS,
    minUsd: MM_LEAD_MIN_USD,
  };
}
