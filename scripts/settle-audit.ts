// 只读审计:每一笔 status='open' 的纸面仓位,在当前缓存 meta 下会得到什么结算
// 判定 —— 逐仓打印 hold / stuck / settle 与原因。
//
// 为什么需要它(2026-09-28):cs2-eye-k271(BO3)巨鲸档仓位在市场终局两天后仍
// open,而 /api/follow、/api/record、日志都推不出「为什么」。这个脚本把结算循环
// 用的同一份判定(lib/settlementExit.resolveSettlementExit)直接跑在库上,答案
// 就在输出里:outcome_index 是什么、缓存 meta 长什么样、判定落在哪一支。
//
// 只读承诺:默认模式用 better-sqlite3 的 readonly 连接打开库,文件必须已存在
// (fileMustExist)——**不走 lib/db.openDb**,那条路径会建库、建表、跑版本迁移,
// 指向一个写错的路径会静默造出一个空库并报「全部正常」。`--refresh` 需要写
// market_meta 缓存,用可写连接但同样要求文件已存在,且只经 getMarketMeta 写
// (与引擎同一函数、同一 TTL 规则:closed 行永久命中,不会重拉)。
//
// 用法(容器内,DASH_DB 已由 compose 注入):
//   docker exec polymarket-whalewatch npx tsx scripts/settle-audit.ts
//   docker exec polymarket-whalewatch npx tsx scripts/settle-audit.ts --all          # 连正常持仓也列
//   docker exec polymarket-whalewatch npx tsx scripts/settle-audit.ts --refresh      # 缓存缺失/过期的 cid 走 gamma 补一次
//   docker exec polymarket-whalewatch npx tsx scripts/settle-audit.ts --cid 0x0d97…  # 只看某个市场(也支持 --cid=…)
// 本地:DASH_DB=/path/to/data.sqlite npx tsx scripts/settle-audit.ts
import Database from "better-sqlite3";
import type { DB } from "../lib/db";
import { getMarketMeta, type MarketMeta } from "../lib/gamma";
import {
  isSyntheticConditionId,
  PRICE_UNUSABLE_REMEDY,
  resolveSettlementExit,
} from "../lib/settlementExit";

const USAGE =
  "用法:npx tsx scripts/settle-audit.ts [--all] [--refresh] [--cid <conditionId>]";

interface Args {
  showAll: boolean;
  refresh: boolean;
  onlyCid: string | null;
}

function parseArgs(argv: string[]): Args {
  const out: Args = { showAll: false, refresh: false, onlyCid: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--all") out.showAll = true;
    else if (a === "--refresh") out.refresh = true;
    else if (a === "--help" || a === "-h") {
      console.log(USAGE);
      process.exit(0);
    } else if (a.startsWith("--cid=")) out.onlyCid = a.slice("--cid=".length);
    else if (a === "--cid") {
      const v = argv[i + 1];
      if (v == null || v.startsWith("--")) {
        console.error(`--cid 缺少值。${USAGE}`);
        process.exit(2);
      }
      out.onlyCid = v;
      i++;
    } else {
      console.error(`未知参数 ${a}。${USAGE}`);
      process.exit(2);
    }
  }
  if (out.onlyCid != null) out.onlyCid = out.onlyCid.trim().toLowerCase();
  return out;
}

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

const ago = (nowSec: number, ts: number | null): string =>
  ts == null ? "—" : `${((nowSec - ts) / 3600).toFixed(1)}h前`;

function openReadonlyOrWritable(dbPath: string, writable: boolean): DB {
  try {
    return new Database(
      dbPath,
      writable
        ? { fileMustExist: true }
        : { readonly: true, fileMustExist: true },
    );
  } catch (e) {
    console.error(
      `[settle-audit] 打不开库 ${dbPath}(${e instanceof Error ? e.message : String(e)});` +
        " 请确认 DASH_DB 指向现有的 data.sqlite,本脚本不会新建库。",
    );
    process.exit(2);
  }
}

async function main() {
  const { showAll, refresh, onlyCid } = parseArgs(process.argv.slice(2));
  const dbPath = process.env.DASH_DB ?? "data.sqlite";
  const db = openReadonlyOrWritable(dbPath, refresh);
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
      `db: ${dbPath} (${refresh ? "可写,只经 getMarketMeta 写 market_meta" : "readonly"})`,
    );
    console.log(
      `open positions: ${rows.length}${onlyCid ? ` · filtered to cid ${onlyCid}: ${targets.length}` : ""} · mode: ${refresh ? "refresh(缓存缺失/过期走 gamma)" : "cached-only(零上游)"}`,
    );
    if (targets.length === 0) {
      if (onlyCid) {
        console.log(
          "该 cid 没有 status='open' 的仓位。若页面上仍显示待结算,请查:SELECT id, strategy_id, status, outcome, outcome_index, exit_ts FROM follow_positions WHERE condition_id = '<cid>'",
        );
      }
      return;
    }

    const cids = [...new Set(targets.map((r) => r.condition_id))];
    const metaByCid: Record<string, MarketMeta> = {};
    const cacheByCid = new Map<string, CacheRow>();
    const parseFailed = new Set<string>();
    const sel = db.prepare(
      "SELECT meta_json, fetched_at FROM market_meta WHERE condition_id = ?",
    );
    if (refresh) {
      // 与引擎同一函数、同一缓存规则:closed 行永久命中,open 行按 TTL 刷新。
      Object.assign(metaByCid, await getMarketMeta(db, cids));
    }
    // 缓存行再读一遍(refresh 后也重读),v / fetched 才反映库里现在的样子。
    for (const cid of cids) {
      const c = sel.get(cid) as CacheRow | undefined;
      if (!c) continue;
      cacheByCid.set(cid, c);
      if (!c.meta_json) continue;
      try {
        metaByCid[cid] = JSON.parse(c.meta_json) as MarketMeta;
      } catch {
        parseFailed.add(cid);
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
      const synthetic = isSyntheticConditionId(r.condition_id);
      let metaLine: string;
      if (cachedMeta) {
        metaLine =
          `closed=${cachedMeta.closed} umaDisputed=${String(cachedMeta.umaDisputed)} v=${String(cachedMeta.v ?? "?")} ` +
          `outcomes=${JSON.stringify(cachedMeta.outcomes)} outcomePrices=${JSON.stringify(cachedMeta.outcomePrices)} ` +
          `fetched=${ago(nowSec, cache?.fetched_at ?? null)}`;
      } else if (parseFailed.has(r.condition_id)) {
        metaLine = `(缓存行存在但 meta_json 不可解析,fetched=${ago(nowSec, cache?.fetched_at ?? null)};引擎下一轮会重拉)`;
      } else if (cache) {
        metaLine = "(缓存行存在但 meta_json 为空;引擎下一轮会重拉)";
      } else {
        metaLine = `(无缓存行${synthetic ? ";cid 形如组合盘 0x…000,gamma 永远查不到" : ""})`;
      }
      const verdictLine =
        v.kind === "settle"
          ? `SETTLE exit=${v.exit} index=${v.index} via=${v.via}${v.note ? ` · ${v.note}` : ""}`
          : v.kind === "hold"
            ? `HOLD ${v.reason}${v.reason === "meta_missing" && synthetic ? "(组合盘,永远查不到)" : ""}`
            : `STUCK ${v.reason} · ${v.detail}${v.reason === "price_unusable" ? ` · ${PRICE_UNUSABLE_REMEDY}` : ""}`;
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
      [
        "读法:",
        "  SETTLE            = 下一轮结算循环就会平仓(via=outcome_name 说明 outcome_index 坏了,按名兜底)",
        "  HOLD/market_open  = 正常持仓",
        "  HOLD/meta_missing = gamma 查不到该市场;组合盘(cid 形如 0x…000)永远查不到,存量需人工处置",
        "  STUCK/outcome_index_unusable = index 不可用且 outcome 名在 gamma outcomes 里也找不到,按 detail 修那一行",
        `  STUCK/price_unusable         = closed 市场的赔付数组坏值;${PRICE_UNUSABLE_REMEDY}`,
      ].join("\n"),
    );
  } finally {
    db.close();
  }
}

main().catch((e) => {
  console.error("[settle-audit] failed:", e);
  process.exit(1);
});
