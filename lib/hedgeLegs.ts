import { ALERT_MARKET_EXPR, type DB } from "./db";
import { esc, usdCompact } from "./tgFormat";
import { logSwitch, onOff } from "./switchLog";

// 跨市场对冲识别(下一轮脑暴 W20):一笔大额买入,同一个钱包之前已经押了它的反向腿,这笔就标
// 「可能是对冲腿」。只展示:不改评分、不改战绩、不拦推送;大额推送里加不加这一行是 /manage 的开关,
// 默认关。
//
// 反向腿只认两种,别的都不判:
//
//   - 同一市场的另一边:买 No 之前已经押了 Yes(或者反过来)。
//   - 同一个互斥事件(负风险盘)里另一个选项的 Yes:几个选项最多一个成真,押了 A 的 Yes 再押 B 的
//     Yes,B 赢 A 就输。押 A 的 No 再押 B 的 Yes 方向是一致的,不算;同一事件但不是负风险盘的(比如
//     「BTC 过 10 万」和「过 12 万」)关系说不清,也不判。
//
// 之前押过从两处看:
//
//   - 本站记下的大额、聪明钱提醒:这笔之前 7 天里同一个钱包的买入(按市场走 idx_alerts_market,
//     再 LIKE 粗筛钱包、逐行核对 proxyWallet)。
//   - 聪明钱池的持仓快照(smart_positions):池里的钱包现在还拿着、而且第一次进场在这笔之前的仓位。
//
// 反向腿至少 $1,000(提醒按成交额,持仓按成本);有好几条取最大的那条。互斥事件里的其他选项从
// market_latest 按 event_slug 找(neg_risk = 1),没进过快照的市场找不到兄弟,只能判同一市场。

export const HEDGE_LOOKBACK_SEC = 7 * 86_400;
export const HEDGE_MIN_LEG_USD = 1_000;
/** 一个互斥事件最多看多少个别的选项(大选这种几十个选项的,只看快照里排前面的)。 */
export const HEDGE_MAX_SIBLINGS = 60;
const PUSH_KEY = "hedge_tag_push";

export type HedgeKind = "same_market" | "neg_risk";

export interface HedgeLeg {
  kind: HedgeKind;
  /** alert = 本站记下的大额买入;holding = 聪明钱池持仓快照里的仓位。 */
  source: "alert" | "holding";
  conditionId: string;
  title: string;
  outcome: string;
  usd: number;
  /** 反向腿的时刻:提醒是成交时刻,持仓是第一次进场。 */
  at: number | null;
}

export interface HedgeInput {
  wallet: string;
  conditionId: string;
  outcomeIndex: number;
  /** 这一笔的成交时刻;只看这之前的反向腿。 */
  ts: number;
  /** 这一笔自己的提醒 id(读已有提醒时用),不拿它当自己的反向腿。 */
  alertId?: number;
}

interface Sibling {
  conditionId: string;
  title: string;
}

function num(v: unknown): number | null {
  const n = typeof v === "string" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) ? n : null;
}

/** 这个市场所在的互斥事件里的别的选项;不是负风险盘或者没进过快照的是空数组。 */
export function negRiskSiblings(db: DB, conditionId: string): Sibling[] {
  const me = db
    .prepare(
      "SELECT event_slug, neg_risk FROM market_latest WHERE condition_id = ?",
    )
    .get(conditionId) as
    | { event_slug: string | null; neg_risk: number }
    | undefined;
  if (!me || me.neg_risk !== 1 || !me.event_slug) return [];
  return (
    db
      .prepare(
        `SELECT condition_id, COALESCE(title, '') AS title FROM market_latest
          WHERE event_slug = ? AND neg_risk = 1 AND condition_id != ?
          ORDER BY rank LIMIT ?`,
      )
      .all(me.event_slug, conditionId, HEDGE_MAX_SIBLINGS) as {
      condition_id: string;
      title: string;
    }[]
  ).map((r) => ({ conditionId: r.condition_id.toLowerCase(), title: r.title }));
}

/** 这一笔的反向腿(最大的那条);没有是 null。只对买入问。 */
export function detectHedgeLeg(db: DB, input: HedgeInput): HedgeLeg | null {
  const wallet = input.wallet.toLowerCase();
  const cid = input.conditionId.toLowerCase();
  if (!wallet || !cid) return null;
  const siblings = negRiskSiblings(db, cid);
  const sibTitle = new Map(siblings.map((s) => [s.conditionId, s.title]));
  const opposes = (legCid: string, legIdx: number): HedgeKind | null => {
    if (legCid === cid)
      return legIdx !== input.outcomeIndex ? "same_market" : null;
    if (sibTitle.has(legCid) && legIdx === 0 && input.outcomeIndex === 0)
      return "neg_risk";
    return null;
  };

  let best: HedgeLeg | null = null;
  const consider = (leg: HedgeLeg) => {
    if (leg.usd < HEDGE_MIN_LEG_USD) return;
    if (!best || leg.usd > best.usd) best = leg;
  };

  // ① 本站提醒:这个市场和兄弟市场上,这之前 7 天这个钱包的大额买入。
  const sel = db.prepare(
    `SELECT id, payload, created_at FROM alerts
      WHERE ${ALERT_MARKET_EXPR} = ? AND created_at >= ? AND created_at <= ?
        AND type IN ('large', 'smart') AND payload LIKE ?`,
  );
  // created_at 是入库时刻,比成交晚几十秒;上限放宽 10 分钟,再按成交时刻严格比。
  const from = input.ts - HEDGE_LOOKBACK_SEC;
  for (const marketCid of [cid, ...siblings.map((s) => s.conditionId)]) {
    const rows = sel.all(marketCid, from, input.ts + 600, `%${wallet}%`) as {
      id: number;
      payload: string | null;
      created_at: number;
    }[];
    for (const r of rows) {
      if (r.id === input.alertId || !r.payload) continue;
      let p: Record<string, unknown>;
      try {
        p = JSON.parse(r.payload) as Record<string, unknown>;
      } catch {
        continue;
      }
      if (
        typeof p.proxyWallet !== "string" ||
        p.proxyWallet.toLowerCase() !== wallet
      )
        continue;
      if (p.side !== "BUY") continue;
      const idx = num(p.outcomeIndex);
      if (idx == null) continue;
      const at = num(p.timestamp) ?? r.created_at;
      if (at >= input.ts || at < from) continue;
      const kind = opposes(marketCid, idx);
      if (!kind) continue;
      const price = num(p.price) ?? 0;
      consider({
        kind,
        source: "alert",
        conditionId: marketCid,
        title: String(p.title ?? sibTitle.get(marketCid) ?? ""),
        outcome: String(p.outcome ?? ""),
        usd: (num(p.size) ?? 0) * price,
        at,
      });
    }
  }

  // ② 聪明钱池的持仓快照:现在还拿着、第一次进场在这笔之前。
  const held = db
    .prepare(
      `SELECT condition_id, outcome_index, COALESCE(outcome, '') AS outcome, COALESCE(title, '') AS title,
              cost_usd, first_entry_at
         FROM smart_positions WHERE wallet = ?`,
    )
    .all(wallet) as {
    condition_id: string;
    outcome_index: number;
    outcome: string;
    title: string;
    cost_usd: number;
    first_entry_at: number | null;
  }[];
  for (const h of held) {
    if (h.first_entry_at == null || h.first_entry_at >= input.ts) continue;
    const legCid = h.condition_id.toLowerCase();
    const kind = opposes(legCid, h.outcome_index);
    if (!kind) continue;
    consider({
      kind,
      source: "holding",
      conditionId: legCid,
      title: h.title || sibTitle.get(legCid) || "",
      outcome: h.outcome,
      usd: h.cost_usd,
      at: h.first_entry_at,
    });
  }
  return best;
}

/** 推送里的那一行(Telegram HTML)。nowSec 是这笔的成交时刻。 */
export function hedgeNoteLine(leg: HedgeLeg, nowSec: number): string {
  const amount = usdCompact(leg.usd);
  const where =
    leg.kind === "same_market"
      ? `同一市场的另一边「${esc(leg.outcome)}」`
      : `同一互斥事件的「${esc(leg.title)}」${esc(leg.outcome)}`;
  if (leg.source === "holding")
    return `⚖️ 可能是对冲腿：这个钱包还持有${where}（成本 ${amount}）`;
  const ago = leg.at == null ? null : Math.max(0, nowSec - leg.at);
  const when =
    ago == null
      ? "之前"
      : ago < 3600
        ? `${Math.max(1, Math.round(ago / 60))} 分钟前`
        : ago < 86_400
          ? `${Math.round(ago / 3600)} 小时前`
          : `${Math.round(ago / 86_400)} 天前`;
  return `⚖️ 可能是对冲腿：这个钱包 ${when}买过${where} ${amount}`;
}

/** 大额推送加不加「可能是对冲腿」一行(/manage 的开关,默认关)。 */
export function getHedgeTagPush(db: DB): boolean {
  const row = db
    .prepare("SELECT value FROM config WHERE key = ?")
    .get(PUSH_KEY) as { value: string } | undefined;
  return row?.value === "1";
}

export function setHedgeTagPush(db: DB, on: boolean): void {
  logSwitch(db, "hedge_tag", onOff(getHedgeTagPush(db)), onOff(on));
  db.prepare(
    "INSERT INTO config(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
  ).run(PUSH_KEY, on ? "1" : "0");
}

export interface HedgeSampleExample {
  alertId: number;
  at: number;
  wallet: string;
  title: string;
  outcome: string;
  usd: number;
  leg: HedgeLeg;
}

export interface HedgeSample {
  /** 抽查窗口的起点(最近 7 天)。 */
  since: number;
  /** 看了多少笔大额、聪明钱买入(最多 limit 笔,从最新往前)。 */
  checked: number;
  tagged: number;
  byKind: Record<HedgeKind, number>;
  bySource: Record<HedgeLeg["source"], number>;
  /** 最新的几条带标记的,给 /manage 看长什么样。 */
  examples: HedgeSampleExample[];
}

/**
 * /manage 卡片的抽查:最近 7 天最新 limit 笔大额、聪明钱买入里,有多少会被标「可能是对冲腿」。
 * 和 /alerts 页、推送用的是同一个 detectHedgeLeg,只读本地库。
 */
export function sampleHedgeTags(
  db: DB,
  nowSec: number,
  limit = 300,
  exampleMax = 8,
): HedgeSample {
  const since = nowSec - HEDGE_LOOKBACK_SEC;
  const rows = db
    .prepare(
      `SELECT id, payload, created_at FROM alerts
        WHERE created_at >= ? AND type IN ('large', 'smart') AND payload LIKE '%BUY%'
        ORDER BY created_at DESC, id DESC LIMIT ?`,
    )
    .all(since, limit) as {
    id: number;
    payload: string | null;
    created_at: number;
  }[];
  const out: HedgeSample = {
    since,
    checked: 0,
    tagged: 0,
    byKind: { same_market: 0, neg_risk: 0 },
    bySource: { alert: 0, holding: 0 },
    examples: [],
  };
  for (const r of rows) {
    if (!r.payload) continue;
    let p: Record<string, unknown>;
    try {
      p = JSON.parse(r.payload) as Record<string, unknown>;
    } catch {
      continue;
    }
    const idx = num(p.outcomeIndex);
    if (
      p.side !== "BUY" ||
      typeof p.proxyWallet !== "string" ||
      typeof p.conditionId !== "string" ||
      idx == null
    ) {
      continue;
    }
    const ts = num(p.timestamp) ?? r.created_at;
    out.checked += 1;
    const leg = detectHedgeLeg(db, {
      wallet: p.proxyWallet,
      conditionId: p.conditionId,
      outcomeIndex: idx,
      ts,
      alertId: r.id,
    });
    if (!leg) continue;
    out.tagged += 1;
    out.byKind[leg.kind] += 1;
    out.bySource[leg.source] += 1;
    if (out.examples.length < exampleMax) {
      out.examples.push({
        alertId: r.id,
        at: ts,
        wallet: p.proxyWallet.toLowerCase(),
        title: String(p.title ?? ""),
        outcome: String(p.outcome ?? ""),
        usd: (num(p.size) ?? 0) * (num(p.price) ?? 0),
        leg,
      });
    }
  }
  return out;
}
