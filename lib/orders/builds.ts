import type { DB } from "../db";
import { ACCUM_TIERS } from "../accumAlerts";
import { EXIT_RETREAT_PCT } from "./follow";
import { readWalletFoldedOrders, type WalletFoldedOrder } from "./recordLayers";

// 建仓层（拆单聚合 S27，P25）：同一钱包在同一结果代币上跨小时、跨天的买入合单串成一次建仓，给出
// 累计金额、均价、次数、首末时间和「还在加」。
//
// - 合单的来源：引擎记的 orders（影子和正式都算），加上大额、聪明钱提醒里归不到引擎合单、按阶段 3
//   衔接规则现切的段（lib/orders/recordLayers.ts 的 readWalletFoldedOrders）。引擎记的合单不管有没有
//   提醒行都算（全小单的合单、撤退单没有提醒行）。
// - 归并键是钱包、结果代币，只串买入。同一个键上相邻两张买入合单，后一张首笔距前一张末笔不超过
//   gapSec（48 小时），而且并进去以后从首笔到末笔不超过 maxSpanSec（14 天），就算同一次建仓。
// - 中间有卖出（同一个键上的卖出合单）累计到这次建仓买入份额的 exitPct（50%，P10 的「撤退」线）以上，
//   建仓在那里断开，后面的买入算新的一次。
// - 「还在加」：最后一张买入合单的末笔在 gapSec 以内，而且没有撤退断开。
// - 均价是全部买入合单的金额加权（Σ金额 ÷ Σ份额）；次数是买入合单的张数。跟进链（P10）只是展示上的
//   分组，建仓不看链。
// - 有现切的段时金额是下限（只看得到过门槛的成交），atLeast。
//
// 管理页「建仓层和拆单累计」对照（loadBuildCompare）：近 30 天每条拆单累计提醒落在哪一次建仓里，
// 分三类：建仓里有单笔 ≥ $10,000 的合单（大小混合）、建仓全是小单、找不到对应的建仓。再数建仓层多
// 看到、拆单累计没提醒的建仓（累计过拆单累计的第一档）。
//
// 只是展示：只读，不写任何表，不碰上游，不改拆单累计的规则和推送。

export const BUILD_RULES = {
  /** 相邻两张买入合单之间（前一张末笔到后一张首笔）最长多久还算同一次建仓。 */
  gapSec: 48 * 3600,
  /** 一次建仓从首笔起最长多久。 */
  maxSpanSec: 14 * 86_400,
  /** 卖出份额累计到买入份额的百分之几就断开（P10 的撤退线）。 */
  exitPct: EXIT_RETREAT_PCT,
  /** 钱包页往回看几天（和出手记录一样）：末笔在窗口里的建仓都列。 */
  windowDays: 90,
  /** 钱包页最多列几次建仓。 */
  maxRows: 100,
  /** 点开一次建仓最多列几张合单，多出来的只给个数。 */
  maxMembers: 30,
  /** 对照卡片往回看几天。 */
  compareDays: 30,
  /** 「大小混合」的线：单笔不小于它（和拆单累计「每一笔都不到 $10k」是同一条线）。 */
  bigFillUsd: 10_000,
  /** 建仓层多看到的建仓从多少起算：拆单累计的第一档。 */
  compareTierUsd: ACCUM_TIERS[0],
} as const;

export type BuildRules = typeof BUILD_RULES;

/** 拼建仓用的一张合单。 */
export interface BuildOrderInput {
  key: string;
  /** 引擎记的、并进了现切段的，还是现切的。 */
  source: "engine" | "joined" | "alerts";
  wallet: string;
  asset: string;
  side: "BUY" | "SELL";
  firstTs: number;
  lastTs: number;
  usd: number;
  shares: number;
  /** 这张合单里最大的一笔；不知道是 0。 */
  maxFillUsd: number;
  /** 落在这张里的一行提醒（取名字用）；没有是 null。 */
  rowId?: number | null;
}

/** 一次建仓。 */
export interface PositionBuild {
  /** build:<第一张合单的 key>。 */
  key: string;
  wallet: string;
  asset: string;
  firstTs: number;
  /** 最后一张买入合单的末笔。 */
  lastTs: number;
  usd: number;
  shares: number;
  /** 金额加权的均价；份额是 0 时是 null。 */
  vwap: number | null;
  /** 买入合单的张数。 */
  orders: number;
  /** 买入合单，按首笔时刻排。 */
  members: BuildOrderInput[];
  /** 建仓期间（断开之前）卖出的份额和金额。 */
  soldShares: number;
  soldUsd: number;
  /** 卖出过了撤退线，建仓在这里断开。 */
  exited: boolean;
  /** 断开的那张卖出合单的末笔；没断开是 null。 */
  exitTs: number | null;
  /** 还在加：最后一张买入合单在 gapSec 以内，而且没有断开。 */
  adding: boolean;
  /** 有现切的段：金额、份额是下限。 */
  atLeast: boolean;
  /** 里面最大的一笔。 */
  maxFillUsd: number;
}

const byTime = (a: BuildOrderInput, b: BuildOrderInput): number =>
  a.firstTs - b.firstTs ||
  a.lastTs - b.lastTs ||
  (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);

/**
 * 把合单串成建仓。纯函数：orders 可以混着不同钱包、不同代币，返回按末笔倒序（一样时按 key）。
 */
export function buildPositions(
  orders: readonly BuildOrderInput[],
  nowSec: number,
  rules: Pick<BuildRules, "gapSec" | "maxSpanSec" | "exitPct"> = BUILD_RULES,
): PositionBuild[] {
  const groups = new Map<string, BuildOrderInput[]>();
  for (const o of orders) {
    const k = `${o.wallet}|${o.asset}`;
    const g = groups.get(k);
    if (g) g.push(o);
    else groups.set(k, [o]);
  }
  const out: PositionBuild[] = [];
  for (const g of groups.values()) {
    g.sort(byTime);
    let cur: PositionBuild | null = null;
    for (const o of g) {
      if (o.side === "SELL") {
        // 卖出只算进还没断开的那一次；建仓之前、断开之后的卖出不看。
        if (cur && !cur.exited) {
          cur.soldShares += o.shares;
          cur.soldUsd += o.usd;
          if (
            cur.shares > 0 &&
            cur.soldShares * 100 >= rules.exitPct * cur.shares
          ) {
            cur.exited = true;
            cur.exitTs = o.lastTs;
          }
        }
        continue;
      }
      if (
        cur &&
        !cur.exited &&
        o.firstTs - cur.lastTs <= rules.gapSec &&
        Math.max(cur.lastTs, o.lastTs) - cur.firstTs <= rules.maxSpanSec
      ) {
        cur.members.push(o);
        cur.lastTs = Math.max(cur.lastTs, o.lastTs);
        cur.usd += o.usd;
        cur.shares += o.shares;
        cur.orders++;
        cur.maxFillUsd = Math.max(cur.maxFillUsd, o.maxFillUsd);
        if (o.source !== "engine") cur.atLeast = true;
        continue;
      }
      cur = {
        key: `build:${o.key}`,
        wallet: o.wallet,
        asset: o.asset,
        firstTs: o.firstTs,
        lastTs: o.lastTs,
        usd: o.usd,
        shares: o.shares,
        vwap: null,
        orders: 1,
        members: [o],
        soldShares: 0,
        soldUsd: 0,
        exited: false,
        exitTs: null,
        adding: false,
        atLeast: o.source !== "engine",
        maxFillUsd: o.maxFillUsd,
      };
      out.push(cur);
    }
  }
  for (const b of out) {
    b.vwap = b.shares > 0 ? b.usd / b.shares : null;
    b.adding = !b.exited && nowSec - b.lastTs <= rules.gapSec;
  }
  out.sort(
    (a, b) =>
      b.lastTs - a.lastTs || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0),
  );
  return out;
}

// ---------------------------------------------------------------------------
// 读库

interface EngineOrderDbRow {
  id: number;
  wallet: string;
  asset: string;
  side: string;
  first_ts: number;
  last_ts: number;
  usd: number;
  shares: number;
  max_fill: number | null;
}

/**
 * 读合单：提醒行折出来的（含衔接），加上引擎记的、没有提醒行的合单。wallet 是 null 时读全站。
 * from 是最早的末笔时刻。
 */
export function readBuildOrders(
  db: DB,
  wallet: string | null,
  from: number,
): BuildOrderInput[] {
  const folded = readWalletFoldedOrders(db, wallet, from);
  const seen = new Set<number>();
  const maxFillOf = db.prepare(
    "SELECT MAX(usd) AS m FROM order_fills WHERE order_id = ?",
  );
  const out: BuildOrderInput[] = [];
  const push = (f: WalletFoldedOrder, maxFill: number) => {
    // 载荷里缺了代币的行说不出是哪个结果，进不了建仓。
    if (f.asset.startsWith("row:")) return;
    out.push({
      key: f.key,
      source: f.source,
      wallet: f.wallet,
      asset: f.asset,
      side: f.side,
      firstTs: f.firstTs,
      lastTs: f.lastTs,
      usd: f.usd,
      shares: f.shares,
      maxFillUsd: maxFill,
      rowId: f.rowIds[0] ?? null,
    });
  };
  for (const f of folded) {
    if (f.lastTs < from) continue;
    let maxFill = f.maxRowUsd;
    if (f.orderId != null) {
      seen.add(f.orderId);
      const m = maxFillOf.get(f.orderId) as { m: number | null } | undefined;
      maxFill = Math.max(maxFill, m?.m ?? 0);
    }
    push(f, maxFill);
  }
  // 引擎记的、没有提醒行的合单（全小单、撤退单、门槛以下的加单）。
  const sql = `SELECT o.id, o.wallet, o.asset, o.side, o.first_ts, o.last_ts, o.usd, o.shares,
                      (SELECT MAX(f.usd) FROM order_fills f WHERE f.order_id = o.id) AS max_fill
                 FROM orders o
                WHERE ${wallet == null ? "" : "o.wallet = ? AND "}o.fired_at >= ? AND o.last_ts >= ?
                ORDER BY o.first_ts, o.id`;
  // 合单触发不早于首笔，首笔离末笔不超过引擎的最长时长（远小于一天）：fired_at 的下界只为走索引。
  const firedFrom = from - 86_400;
  const rows = (
    wallet == null
      ? db.prepare(sql).all(firedFrom, from)
      : db.prepare(sql).all(wallet.toLowerCase(), firedFrom, from)
  ) as EngineOrderDbRow[];
  for (const o of rows) {
    if (seen.has(o.id)) continue;
    out.push({
      key: `order:${o.id}`,
      source: "engine",
      wallet: o.wallet.toLowerCase(),
      asset: o.asset,
      side: o.side === "SELL" ? "SELL" : "BUY",
      firstTs: o.first_ts,
      lastTs: o.last_ts,
      usd: o.usd,
      shares: o.shares,
      maxFillUsd: o.max_fill ?? 0,
    });
  }
  return out;
}

/** 一个结果代币的名字和市场。 */
export interface AssetMeta {
  title: string;
  outcome: string | null;
  outcomeIndex: number | null;
  conditionId: string | null;
  slug: string | null;
  eventSlug: string | null;
}

const str = (v: unknown): string | null =>
  typeof v === "string" && v.trim() !== "" ? v : null;

/** 代币的名字：先看引擎记的合单，再看这次建仓里一行提醒的载荷（按行号取）。 */
export function assetMetaReader(db: DB): (b: PositionBuild) => AssetMeta {
  const fromOrders = db.prepare(
    `SELECT title, outcome, outcome_index, condition_id, slug, event_slug
       FROM orders WHERE wallet = ? AND asset = ? ORDER BY id DESC LIMIT 1`,
  );
  const fromAlert = db.prepare("SELECT payload FROM alerts WHERE id = ?");
  const cache = new Map<string, AssetMeta>();
  // (wallet, asset) 走 idx_orders_key。
  return (b) => {
    const key = `${b.wallet}|${b.asset}`;
    const rowId = rowOf(b);
    const hit = cache.get(key);
    if (hit) return hit;
    let meta: AssetMeta = {
      title: "",
      outcome: null,
      outcomeIndex: null,
      conditionId: null,
      slug: null,
      eventSlug: null,
    };
    const o = fromOrders.get(b.wallet, b.asset) as
      | {
          title: string | null;
          outcome: string | null;
          outcome_index: number | null;
          condition_id: string;
          slug: string | null;
          event_slug: string | null;
        }
      | undefined;
    if (o) {
      meta = {
        title: o.title ?? "",
        outcome: o.outcome,
        outcomeIndex: o.outcome_index,
        conditionId: o.condition_id.toLowerCase(),
        slug: o.slug,
        eventSlug: o.event_slug,
      };
    } else if (rowId != null) {
      const r = fromAlert.get(rowId) as { payload: string } | undefined;
      let p: Record<string, unknown> | null = null;
      try {
        p = r ? (JSON.parse(r.payload) as Record<string, unknown>) : null;
      } catch {
        p = null;
      }
      if (p) {
        meta = {
          title: str(p.title) ?? "",
          outcome: str(p.outcome),
          outcomeIndex:
            typeof p.outcomeIndex === "number" ? p.outcomeIndex : null,
          conditionId: str(p.conditionId)?.toLowerCase() ?? null,
          slug: str(p.slug),
          eventSlug: str(p.eventSlug),
        };
      }
    }
    cache.set(key, meta);
    return meta;
  };
}

/** 一次建仓里第一行提醒的行号。 */
const rowOf = (b: PositionBuild): number | null =>
  b.members.find((m) => m.rowId != null)?.rowId ?? null;

/** 钱包页的一次建仓。 */
export interface WalletBuildRow {
  key: string;
  title: string;
  outcome: string | null;
  conditionId: string | null;
  slug: string | null;
  eventSlug: string | null;
  firstTs: number;
  lastTs: number;
  usd: number;
  shares: number;
  vwap: number | null;
  orders: number;
  soldShares: number;
  soldUsd: number;
  exited: boolean;
  adding: boolean;
  atLeast: boolean;
  /** 买入合单，新的在前，最多 maxMembers 张。 */
  members: {
    key: string;
    source: BuildOrderInput["source"];
    firstTs: number;
    lastTs: number;
    usd: number;
    vwap: number | null;
  }[];
  moreMembers: number;
}

export interface WalletBuilds {
  rows: WalletBuildRow[];
  /** 列满了 maxRows 次，更早的没列。 */
  capped: boolean;
  rules: {
    gapSec: number;
    maxSpanSec: number;
    exitPct: number;
    windowDays: number;
    maxRows: number;
  };
}

/** 一个钱包的建仓（末笔在窗口里的），新的在前。读失败时抛错。 */
export function readWalletBuilds(
  db: DB,
  wallet: string,
  nowSec: number,
): WalletBuilds {
  const w = wallet.toLowerCase();
  const since = nowSec - BUILD_RULES.windowDays * 86_400;
  // 末笔在窗口里的建仓，首笔最早可以在 since − maxSpanSec。
  const orders = readBuildOrders(db, w, since - BUILD_RULES.maxSpanSec).filter(
    (o) => o.wallet === w && o.firstTs <= nowSec,
  );
  const builds = buildPositions(orders, nowSec).filter(
    (b) => b.lastTs >= since,
  );
  const metaOf = assetMetaReader(db);
  const rows = builds.slice(0, BUILD_RULES.maxRows).map((b): WalletBuildRow => {
    const m = metaOf(b);
    const members = [...b.members].reverse();
    return {
      key: b.key,
      title: m.title,
      outcome: m.outcome,
      conditionId: m.conditionId,
      slug: m.slug,
      eventSlug: m.eventSlug,
      firstTs: b.firstTs,
      lastTs: b.lastTs,
      usd: b.usd,
      shares: b.shares,
      vwap: b.vwap,
      orders: b.orders,
      soldShares: b.soldShares,
      soldUsd: b.soldUsd,
      exited: b.exited,
      adding: b.adding,
      atLeast: b.atLeast,
      members: members.slice(0, BUILD_RULES.maxMembers).map((o) => ({
        key: o.key,
        source: o.source,
        firstTs: o.firstTs,
        lastTs: o.lastTs,
        usd: o.usd,
        vwap: o.shares > 0 ? o.usd / o.shares : null,
      })),
      moreMembers: Math.max(0, members.length - BUILD_RULES.maxMembers),
    };
  });
  return {
    rows,
    capped: builds.length > rows.length,
    rules: {
      gapSec: BUILD_RULES.gapSec,
      maxSpanSec: BUILD_RULES.maxSpanSec,
      exitPct: BUILD_RULES.exitPct,
      windowDays: BUILD_RULES.windowDays,
      maxRows: BUILD_RULES.maxRows,
    },
  };
}

// ---------------------------------------------------------------------------
// 管理页对照

export interface BuildCompareReport {
  /** 窗口起点（unix 秒）。 */
  since: number;
  /** 窗口里的拆单累计提醒条数。 */
  accumAlerts: number;
  /** 落在有单笔 ≥ bigFillUsd 的建仓里。 */
  mixed: number;
  /** 落在全是小单的建仓里。 */
  smallOnly: number;
  /** 找不到对应的建仓（窗口外、钱包或结果对不上）。 */
  unmatched: number;
  /** 窗口里累计过 compareTierUsd 的建仓数。 */
  builds: number;
  /** 其中拆单累计没提醒的。 */
  buildOnly: number;
  rules: {
    days: number;
    gapSec: number;
    maxSpanSec: number;
    exitPct: number;
    bigFillUsd: number;
    compareTierUsd: number;
  };
}

interface AccumDbRow {
  id: number;
  wallet: string;
  condition_id: string;
  outcome_index: number;
  asset: string | null;
  first_ts: number;
  last_ts: number;
}

/**
 * 一条拆单累计提醒对上哪一次建仓：同一钱包、同一结果（有代币比代币，没有比市场和结果序号），提醒
 * 窗口 [first_ts, last_ts] 和建仓 [首笔 − gapSec, 末笔 + gapSec] 有重叠；对上几次取首笔离提醒最近的。
 */
export function matchAccumToBuild(
  a: {
    wallet: string;
    asset: string | null;
    conditionId: string;
    outcomeIndex: number;
    firstTs: number;
    lastTs: number;
  },
  builds: readonly (PositionBuild & {
    conditionId: string | null;
    outcomeIndex: number | null;
  })[],
  gapSec: number = BUILD_RULES.gapSec,
): PositionBuild | null {
  let best: PositionBuild | null = null;
  let bestDist = Infinity;
  for (const b of builds) {
    if (b.wallet !== a.wallet) continue;
    const same =
      a.asset != null
        ? b.asset === a.asset
        : b.conditionId === a.conditionId && b.outcomeIndex === a.outcomeIndex;
    if (!same) continue;
    if (a.lastTs < b.firstTs - gapSec || a.firstTs > b.lastTs + gapSec)
      continue;
    const dist = Math.abs(b.firstTs - a.firstTs);
    if (dist < bestDist) {
      bestDist = dist;
      best = b;
    }
  }
  return best;
}

/** 管理页「建仓层和拆单累计」对照。只读。 */
export function loadBuildCompare(db: DB, nowSec: number): BuildCompareReport {
  const since = nowSec - BUILD_RULES.compareDays * 86_400;
  const accum = db
    .prepare(
      `SELECT id, wallet, condition_id, outcome_index, asset, first_ts, last_ts
         FROM accum_alerts WHERE created_at >= ? AND source = 'window'
        ORDER BY created_at, id`,
    )
    .all(since) as AccumDbRow[];
  const orders = readBuildOrders(
    db,
    null,
    since - BUILD_RULES.maxSpanSec - BUILD_RULES.gapSec,
  ).filter((o) => o.firstTs <= nowSec);
  const metaOf = assetMetaReader(db);
  const builds = buildPositions(orders, nowSec)
    .filter((b) => b.lastTs >= since - BUILD_RULES.gapSec)
    .map((b) => {
      const m = metaOf(b);
      return { ...b, conditionId: m.conditionId, outcomeIndex: m.outcomeIndex };
    });
  // 同一钱包的建仓放一起，配对时只看这个钱包的。
  const byWallet = new Map<string, typeof builds>();
  for (const b of builds) {
    const g = byWallet.get(b.wallet);
    if (g) g.push(b);
    else byWallet.set(b.wallet, [b]);
  }
  let mixed = 0;
  let smallOnly = 0;
  let unmatched = 0;
  const matched = new Set<string>();
  for (const a of accum) {
    const w = a.wallet.toLowerCase();
    const hit = matchAccumToBuild(
      {
        wallet: w,
        asset: a.asset,
        conditionId: a.condition_id.toLowerCase(),
        outcomeIndex: a.outcome_index,
        firstTs: a.first_ts,
        lastTs: a.last_ts,
      },
      byWallet.get(w) ?? [],
    );
    if (!hit) {
      unmatched++;
      continue;
    }
    matched.add(hit.key);
    if (hit.maxFillUsd >= BUILD_RULES.bigFillUsd) mixed++;
    else smallOnly++;
  }
  let tierBuilds = 0;
  let buildOnly = 0;
  for (const b of builds) {
    if (b.lastTs < since || b.usd < BUILD_RULES.compareTierUsd) continue;
    tierBuilds++;
    if (!matched.has(b.key)) buildOnly++;
  }
  return {
    since,
    accumAlerts: accum.length,
    mixed,
    smallOnly,
    unmatched,
    builds: tierBuilds,
    buildOnly,
    rules: {
      days: BUILD_RULES.compareDays,
      gapSec: BUILD_RULES.gapSec,
      maxSpanSec: BUILD_RULES.maxSpanSec,
      exitPct: BUILD_RULES.exitPct,
      bigFillUsd: BUILD_RULES.bigFillUsd,
      compareTierUsd: BUILD_RULES.compareTierUsd,
    },
  };
}
