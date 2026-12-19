import type { DB } from "../db";
import { FALLBACK_SAMPLES, type PlaySamples } from "./playground";

// API 试用台（Z11）的路径参数例子：从本地库里挑真实的值，打开页面就能直接点「发送」。每一项单独查、查不到
// （表还没有、没有行、格式不对）就用兜底值，页面不会因为缺一张表打不开。零上游。

const CID_RE = /^0x[0-9a-f]{64}$/;
const ADDRESS_RE = /^0x[0-9a-f]{40}$/;
const SLUG_RE = /^[A-Za-z0-9][A-Za-z0-9-]{0,199}$/;
const ID_RE = /^\d{1,15}$/;

export function readPlaygroundSamples(db: DB): PlaySamples {
  const pick = (re: RegExp, ...sqls: string[]): string | null => {
    for (const sql of sqls) {
      try {
        const row = db.prepare(sql).get() as { v: unknown } | undefined;
        const v = row?.v == null ? "" : String(row.v).toLowerCase();
        if (re.test(v)) return v;
      } catch {
        // 表还没建（新库）或列名不同：试下一条。
      }
    }
    return null;
  };
  const conditionId = pick(
    CID_RE,
    "SELECT condition_id AS v FROM market_latest ORDER BY rank LIMIT 1",
  );
  return {
    conditionId: conditionId ?? FALLBACK_SAMPLES.conditionId,
    rewardConditionId:
      pick(
        CID_RE,
        "SELECT condition_id AS v FROM rewards_latest ORDER BY rate DESC LIMIT 1",
      ) ??
      conditionId ??
      FALLBACK_SAMPLES.rewardConditionId,
    address:
      pick(
        ADDRESS_RE,
        "SELECT address AS v FROM smart_wallets ORDER BY score DESC LIMIT 1",
        "SELECT wallet AS v FROM wallet_stats ORDER BY realized_pnl DESC LIMIT 1",
      ) ?? FALLBACK_SAMPLES.address,
    slug:
      pick(
        SLUG_RE,
        "SELECT event_slug AS v FROM market_latest WHERE event_slug IS NOT NULL AND event_slug != '' ORDER BY rank LIMIT 1",
        "SELECT event_slug AS v FROM series_market WHERE event_slug IS NOT NULL AND event_slug != '' ORDER BY updated_at DESC LIMIT 1",
      ) ?? FALLBACK_SAMPLES.slug,
    // 单张合单的端点要连 order_chains 才查得到（没有链的合单回 404），所以只挑有链的。
    orderId:
      pick(
        ID_RE,
        "SELECT o.id AS v FROM orders o JOIN order_chains c ON c.root_id = o.root_id ORDER BY o.id DESC LIMIT 1",
      ) ?? FALLBACK_SAMPLES.orderId,
  };
}
