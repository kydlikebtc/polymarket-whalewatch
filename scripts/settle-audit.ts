// 只读审计:每一笔 status='open' 的纸面仓位,在当前缓存 meta 下会得到什么结算
// 判定 —— 逐仓打印 hold / stuck / settle 与原因,零写入(默认零上游)。
//
// 为什么需要它(2026-09-28):cs2-eye-k271(BO3)巨鲸档仓位在市场终局两天后仍
// open,而 /api/follow、/api/record、日志都推不出「为什么」。这个脚本把结算循环
// 用的同一份判定(lib/settlementExit.resolveSettlementExit)直接跑在库上,答案
// 就在输出里:outcome_index 是什么、缓存 meta 长什么样、判定落在哪一支。
//
// 用法(容器内,DASH_DB 已由 compose 注入):
//   docker exec polymarket-whalewatch npx tsx scripts/settle-audit.ts
//   docker exec polymarket-whalewatch npx tsx scripts/settle-audit.ts --all        # 连正常持仓也列
//   docker exec polymarket-whalewatch npx tsx scripts/settle-audit.ts --refresh    # 缓存缺失/过期的 cid 走 gamma 补一次(与引擎同一函数,会写缓存)
//   docker exec polymarket-whalewatch npx tsx scripts/settle-audit.ts --cid 0x0d97…  # 只看某个市场
// 本地:DASH_DB=/path/to/data.sqlite npx tsx scripts/settle-audit.ts
import { openDb } from "../lib/db";
import { getMarketMeta, type MarketMeta } from "../lib/gamma";
import { resolveSettlementExit } from "../lib/settlementExit";

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(name);
const opt = (name: string): string | null => {
  const i = args.indexOf(name);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : null;
};
const showAll = flag("--all");
const refresh = flag("--refresh");
const onlyCid = opt("--cid")?.toLowerCase() ?? null;

interface OpenRow {
  id: number;
  strategy_id: number;
  strategy: string | null;
  condition_id: string;
  outcome: string | null;
  outcome_index: number | null;
  asset: string | null;
  title: string | null;
  entry_ts: number | null;
  entry_price: number | null;
  size_usd: number | null;
}

interface CacheRow {
  meta_json: string | null;
  fetched_at: number | null;
}

/** 组合盘(「A AND B」)的 conditionId 实测形如 0x…0000000000,gamma 永远查不到。 */
const looksSynthetic = (cid: string): boolean => /0{16,}$/.test(cid);

const ago = (nowSec: number, ts: number | null): string =>
  ts == null ? "—" : `${((nowSec - ts) / 3600).toFixed(1)}h前`;

async function main() {
  const db = openDb(process.env.DASH_DB ?? "data.sqlite");
  try {
    const nowSec = Math.floor(Date.now() / 1000);
    const rows = db
      .prepare(
        `SELECT p.id, p.strategy_id, s.name AS strategy, p.condition_id, p.outcome,
                p.outcome_index, p.asset, p.title, p.entry_ts, p.entry_price, p.size_usd
           FROM follow_positions p
           LEFT JOIN follow_strategies s ON s.id = p.strategy_id
          WHERE p.status = 'open'
          ORDER BY p.id`,
      )
      .all() as OpenRow[];
    const targets = onlyCid
      ? rows.filter((r) => r.condition_id.toLowerCase() === onlyCid)
      : rows;
    console.log(
      `open positions: ${rows.length}${onlyCid ? ` · filtered to cid ${onlyCid}: ${targets.length}` : ""} · mode: ${refresh ? "refresh(缓存缺失/过期走 gamma)" : "cached-only(零上游)"}`,
    );
    if (targets.length === 0) return;

    const cids = [...new Set(targets.map((r) => r.condition_id))];
    let metaByCid: Record<string, MarketMeta> = {};
    const cacheByCid = new Map<string, CacheRow>();
    const sel = db.prepare(
      "SELECT meta_json, fetched_at FROM market_meta WHERE condition_id = ?",
    );
    for (const cid of cids) {
      const c = sel.get(cid) as CacheRow | undefined;
      if (c) cacheByCid.set(cid, c);
    }
    if (refresh) {
      // 与引擎同一函数、同一缓存规则:closed 行永久命中,open 行按 TTL 刷新。
      metaByCid = await getMarketMeta(db, cids);
      // 刷新会写缓存;重读一遍,好让下面打印的 v / fetched 反映刷新后的行。
      for (const cid of cids) {
        const c = sel.get(cid) as CacheRow | undefined;
        if (c) cacheByCid.set(cid, c);
      }
      for (const cid of cids) {
        const c = cacheByCid.get(cid);
        if (!c?.meta_json || metaByCid[cid] == null) continue;
        try {
          metaByCid[cid] = JSON.parse(c.meta_json) as MarketMeta;
        } catch {
          // 坏 JSON 就保留 getMarketMeta 返回的对象。
        }
      }
    } else {
      for (const cid of cids) {
        const c = cacheByCid.get(cid);
        if (!c?.meta_json) continue;
        try {
          metaByCid[cid] = JSON.parse(c.meta_json) as MarketMeta;
        } catch {
          // 坏 JSON 当缺失,下面会以 meta_missing 报出来。
        }
      }
    }

    const counts = new Map<string, number>();
    let printed = 0;
    for (const r of targets) {
      const meta = metaByCid[r.condition_id];
      const v = resolveSettlementExit(
        {
          id: r.id,
          condition_id: r.condition_id,
          outcome: r.outcome,
          outcome_index: r.outcome_index,
        },
        meta,
      );
      const key =
        v.kind === "hold"
          ? `hold/${v.reason}`
          : v.kind === "stuck"
            ? `stuck/${v.reason}`
            : `settle/${v.via}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
      if (!showAll && v.kind === "hold" && v.reason === "market_open") continue;
      printed++;
      const cache = cacheByCid.get(r.condition_id);
      const cachedMeta = meta as (MarketMeta & { v?: number }) | undefined;
      const metaLine = cachedMeta
        ? `closed=${cachedMeta.closed} umaDisputed=${String(cachedMeta.umaDisputed)} v=${String(cachedMeta.v ?? "?")} ` +
          `outcomes=${JSON.stringify(cachedMeta.outcomes)} outcomePrices=${JSON.stringify(cachedMeta.outcomePrices)} ` +
          `fetched=${ago(nowSec, cache?.fetched_at ?? null)}`
        : `(无缓存行${looksSynthetic(r.condition_id) ? ";cid 形如组合盘 0x…000,gamma 永远查不到" : ""})`;
      const verdictLine =
        v.kind === "settle"
          ? `SETTLE exit=${v.exit} index=${v.index} via=${v.via}${v.note ? ` · ${v.note}` : ""}`
          : v.kind === "hold"
            ? `HOLD ${v.reason}`
            : `STUCK ${v.reason} · ${v.detail}`;
      console.log(
        [
          `#${r.id} [${r.strategy ?? "?"}(${r.strategy_id})] ${r.title ?? ""}`,
          `   cid=${r.condition_id} outcome=${JSON.stringify(r.outcome)} outcome_index=${String(r.outcome_index)} asset=${r.asset ?? ""}`,
          `   entry=${r.entry_price ?? "—"} size=$${r.size_usd ?? "—"} opened=${ago(nowSec, r.entry_ts)}`,
          `   meta: ${metaLine}`,
          `   verdict: ${verdictLine}`,
        ].join("\n"),
      );
    }
    console.log(
      `\nsummary: ${[...counts.entries()].map(([k, n]) => `${k}=${n}`).join(" · ")}` +
        (printed === 0 ? "\n(全部为正常持仓;加 --all 逐仓列出)" : ""),
    );
    console.log(
      "读法:SETTLE = 下一轮结算循环就会平仓;HOLD/market_open = 正常持仓;HOLD/meta_missing = gamma 查不到(组合盘则永远查不到);STUCK = 市场已终局却结算不了,按 detail 修数据或修 gamma 形状。",
    );
  } finally {
    db.close();
  }
}

main().catch((e) => {
  console.error("[settle-audit] failed:", e);
  process.exit(1);
});
