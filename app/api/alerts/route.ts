import Database from "better-sqlite3";
import { consensusFoldKey } from "../../../lib/outcomeStats";
import { readGamePhases } from "../../../lib/gamePhaseRead";
import { getSmartPoolStatus } from "../../../lib/smartWallets";
import { getTelegramHealth } from "../../../lib/telegramHealth";
import { createBoundedCache } from "../../../lib/boundedCache";
import { detectHedgeLeg, type HedgeLeg } from "../../../lib/hedgeLegs";
import {
  readAlertVerdicts,
  type AlertVerdict,
} from "../../../lib/followVerdict";

// Node runtime is required: better-sqlite3 is a native module and cannot run on
// the Edge runtime. force-dynamic disables caching so each poll reads fresh rows.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type AlertRow = {
  id: number;
  type: string | null;
  dedup_key: string | null;
  payload: string | null;
  created_at: number | null;
};

type TradePayload = {
  proxyWallet?: string;
  conditionId?: string;
  side?: string;
  size?: number;
  price?: number;
  title?: string;
  slug?: string;
  eventSlug?: string;
  outcome?: string;
  outcomeIndex?: number;
  transactionHash?: string;
  timestamp?: number;
};

type AlertView = {
  id: number;
  type: string;
  title: string;
  outcome: string;
  side: string;
  usd: number;
  price: number;
  wallet: string;
  eventSlug: string;
  txHash: string;
  createdAt: number;
  // Escalation fold key (consensus only, null elsewhere). A consensus
  // re-alerts as it grows, and dedup_key carries the wallet count
  // (`consensus:<cid>:<outcome>:<n>`), so dropping the last segment yields a
  // stable per-(market, outcome) identity — no payload re-parse needed. The
  // validation strip folds on it so one consensus counts once.
  foldKey: string | null;
  // Effective-sample-size cluster key = the market (conditionId). Every alert
  // on one market shares that market's single settlement, so they are copies
  // of ONE random draw; the strip's Wilson interval divides by the market
  // count, not the row count (see lib/outcomeStats.clusteredInterval).
  // NOT per-outcome: Yes and No settle in exact opposition, never independent.
  clusterKey: string | null;
  // 体育相位(U13):这条告警入库那一刻(createdAt)在开赛之前("pregame")还是
  // 之后("inplay")。只有体育 / 电竞、且本地缓存里有这个市场的开赛时刻才有值,
  // 其余 null。只读本地缓存,见 lib/gamePhaseRead.ts。
  gamePhase: string | null;
  gameStartTs: number | null;
  // 「可能是对冲腿」(下一轮脑暴 W20,lib/hedgeLegs.ts):这个钱包之前已经押了这笔的反向腿
  // (同一市场的另一边,或同一互斥事件里别的选项的 Yes)。只对大额、聪明钱的买入问,别的是 null。
  hedge: HedgeLeg | null;
  // 跟单结论(Y21,T9,lib/followVerdict.ts):引擎在提醒入库后读一次卖一价下的结论,可跟 / 贵了 /
  // 别追 / 不评。只有大额、聪明钱的买入才可能有;没有这一行(卖出、对冲腿、上线之前的、读晚了的)是 null。
  verdict: AlertVerdict | null;
};

// 投影那一步还不带相位:相位要整批查一次本地缓存,投影完再补。
type AlertBase = Omit<
  AlertView,
  "gamePhase" | "gameStartTs" | "hedge" | "verdict"
>;

// 对冲腿按提醒 id 记 10 分钟:页面 5 秒一轮,一百行每轮重算不值;新进来的行只算一次。
// 判定只看这笔之前的提醒和持仓快照,10 分钟里变的只有快照,够用。
const hedgeCache = createBoundedCache<{ leg: HedgeLeg | null }>(
  10 * 60_000,
  2_000,
);

type HedgeAsk = {
  id: number;
  wallet: string;
  conditionId: string;
  outcomeIndex: number;
  ts: number;
} | null;

const DB_PATH = process.env.DASH_DB ?? "data.sqlite";

export async function GET() {
  try {
    // Read-only: the dashboard never writes. fileMustExist:false lets us return
    // an empty result instead of throwing when the worker hasn't created the db.
    const db = new Database(DB_PATH, { readonly: true, fileMustExist: false });
    try {
      const rows = db
        .prepare(
          "SELECT id, type, dedup_key, payload, created_at FROM alerts ORDER BY created_at DESC LIMIT 100",
        )
        .all() as AlertRow[];

      const asks: HedgeAsk[] = [];
      const views: AlertBase[] = rows.map((row) => {
        let p: TradePayload & { totalNetUsd?: number; avgBuyPrice?: number } =
          {};
        try {
          p = row.payload
            ? (JSON.parse(row.payload) as TradePayload & {
                totalNetUsd?: number;
                avgBuyPrice?: number;
              })
            : {};
        } catch {
          p = {};
        }
        const type = row.type ?? "large";
        // Consensus/cohort payloads are group aggregates, not single fills —
        // cohort(同批出生,2026-08-28)的 payload 字段名与 ConsensusGroup 对齐,
        // 投影分支完全共用;fold 键同样剥掉尾段 walletCount(升级行折叠)。
        const canHedge =
          (type === "large" || type === "smart") &&
          p.side === "BUY" &&
          typeof p.proxyWallet === "string" &&
          typeof p.conditionId === "string" &&
          typeof p.outcomeIndex === "number";
        asks.push(
          canHedge
            ? {
                id: row.id,
                wallet: p.proxyWallet!,
                conditionId: p.conditionId!,
                outcomeIndex: p.outcomeIndex!,
                ts:
                  typeof p.timestamp === "number"
                    ? p.timestamp
                    : (row.created_at ?? 0),
              }
            : null,
        );
        if (type === "consensus" || type === "cohort") {
          return {
            id: row.id,
            type,
            title: p.title ?? "(未知市场)",
            outcome: p.outcome ?? "",
            side: "BUY",
            usd: typeof p.totalNetUsd === "number" ? p.totalNetUsd : 0,
            // The group's usd-weighted average buy price — the "entry" that
            // the validation loop and follow-through badges measure against.
            price: typeof p.avgBuyPrice === "number" ? p.avgBuyPrice : 0,
            wallet: "",
            eventSlug: p.eventSlug ?? "",
            txHash: "",
            createdAt: row.created_at ?? 0,
            foldKey: consensusFoldKey(row.dedup_key),
            clusterKey: p.conditionId ?? null,
          };
        }
        const size = typeof p.size === "number" ? p.size : 0;
        const price = typeof p.price === "number" ? p.price : 0;
        return {
          id: row.id,
          type,
          title: p.title ?? "(未知市场)",
          outcome: p.outcome ?? "",
          side: p.side ?? "",
          usd: size * price,
          price,
          wallet: p.proxyWallet ?? "",
          eventSlug: p.eventSlug ?? p.slug ?? "",
          txHash: p.transactionHash ?? "",
          createdAt: row.created_at ?? 0,
          // Single fills are independent decisions — never folded.
          foldKey: null,
          // ...but they are NOT independent OBSERVATIONS when they land on the
          // same market: one settlement grades them all. Folding would delete
          // real signals from the count; clustering keeps the count honest and
          // only widens the interval.
          clusterKey: p.conditionId ?? null,
        };
      });

      // 体育相位按入库时刻判(大额 = 成交时刻,共识 / 同批 = 检测到的那一轮)。
      const phases = readGamePhases(
        db,
        views.map((v) => ({
          conditionId: v.clusterKey,
          eventSlug: v.eventSlug,
          ts: v.createdAt,
        })),
      );
      const hedges = asks.map((a) => {
        if (!a) return null;
        const key = String(a.id);
        const hit = hedgeCache.get(key);
        if (hit) return hit.leg;
        let leg: HedgeLeg | null = null;
        try {
          leg = detectHedgeLeg(db, { ...a, alertId: a.id });
        } catch (e) {
          // 老库缺表(market_latest / smart_positions)时只是不标,别的照常。
          console.warn(
            "[/api/alerts] hedge lookup failed:",
            e instanceof Error ? e.message : e,
          );
        }
        hedgeCache.set(key, { leg });
        return leg;
      });
      let verdicts = new Map<number, AlertVerdict>();
      try {
        verdicts = readAlertVerdicts(
          db,
          views.map((v) => v.id),
        );
      } catch (e) {
        // 老库没有 follow_verdicts 表时只是不带结论。
        console.warn(
          "[/api/alerts] verdict lookup failed:",
          e instanceof Error ? e.message : e,
        );
      }
      const alerts: AlertView[] = views.map((v, i) => ({
        ...v,
        gamePhase: phases[i]?.phase ?? null,
        gameStartTs: phases[i]?.startTs ?? null,
        hedge: hedges[i],
        verdict: verdicts.get(v.id) ?? null,
      }));

      // smartOnly feedback for the ConditionsPanel: whitelist size + 24h 🏆
      // alert count (each null when its table is missing — see the helper).
      const pool = getSmartPoolStatus(db);

      // Push-channel health (same pattern as the smart-pool status): the
      // engine's send wrapper keeps consecutive-failure counters in the config
      // table; null = unknown (missing table on a cold db).
      const telegramHealth = getTelegramHealth(db);

      return Response.json({
        count: alerts.length,
        alerts,
        ...pool,
        telegramHealth,
      });
    } finally {
      db.close();
    }
  } catch (error) {
    // Missing db / missing table / parse issues degrade gracefully to empty.
    console.error("[/api/alerts] failed to read alerts:", error);
    return Response.json({
      count: 0,
      alerts: [],
      smartWalletCount: null,
      smartAlerts24h: null,
      telegramHealth: null,
    });
  }
}
