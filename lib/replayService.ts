import { WHALE_TIER_USD } from "./alert";
import { getAlertConditions } from "./alertConditions";
import type { DB } from "./db";
import { getMarketMeta } from "./gamma";
import { fetchMarketWindow } from "./marketBrief";
import {
  collectOrderMarkers,
  collectReplayMarkers,
  fineRange,
  MARKER_CAP,
  replayRange,
  toReplayTrades,
  type ReplayMarker,
  type ReplayTrade,
} from "./marketReplay";
import { DEFAULT_MARKER_MODE, type MarkerMode } from "./markerModeRules";
import type { OrderRule } from "./orders/feedOrders";
import { fetchPriceSeries } from "./priceHistory";
import {
  FINE_BUCKET_SEC,
  fetchFineSeries,
  type FinePoint,
} from "./priceHistoryV2";
import { createPromiseCache } from "./promiseCache";
import { loadReplayOverlay, type ReplayOverlay } from "./replayOverlay";

// 市场复盘的取数与组装(2026-11-03 从路由里搬出)。站内 /api/market/[cid]/replay
// 与对外 /api/market-card/[cid]/replay 共用这一份:三个上游缓存(全程曲线、
// 1 分钟曲线、大额成交)各只有一份,两条路由看同一个市场不会各打一遍上游。
//
// 两种视图,不带参数 = 近 7 天(有的话):
//   - 7d:Data API 的 1 分钟曲线(4 段并发)+ 这 7 天该市场的全部大额成交
//     (/v2/trades 按市场倒着翻,通常 1–3 页,最多 13 页)+ 本站告警。曲线和
//     成交各自缓存 2 分钟,各自失败:曲线没取到就退回全程并带上原因,成交没
//     取到就只缺空心圈。收盘早于 7 天前的市场没有 1 分钟数据,直接给全程。
//   - full:全程曲线(lib/priceHistory fetchPriceSeries),10 分钟缓存(已结算市场的
//     曲线不可变,重复浏览近乎免费)。2026-12-11 以前是 CLOB 的 10 分钟曲线、一次请求;
//     那天 CLOB 的价格历史下线,改走 v2:起点在 60 天内的曲线 10 分钟一格,更早的整条用
//     30 分钟(90 天内)或 3 小时一格,长于 15 天的切段(最多 8 段,再长一次拿 3 小时的
//     全程)。bucketSec 仍报要的 10 分钟(对外契约的值不变;起点在 60 天内时也正是实际的格)。
// 两种都只用于展示。告警成绩按 lib/priceHistory 的取点规矩另取。
//
// 叠层(第二轮 U10,2026-11-06):两种视图都顺手读三张本地表(分歧轨迹、聪明钱持仓
// 存档、未平仓量,lib/replayOverlay),按这一份的时间窗切好放进 overlay,零上游。
// 读失败只缺叠层,不影响曲线。对外投影(lib/contractViews toMarketReplay)逐字段抄,
// 不带它。
//
// 标记的两种画法(拆单聚合 S19,lib/markerModeRules.ts):不带参数是逐笔,和改动之前逐字节相同;
// 按合单(markers=order)读 10 倍的告警,先归并再截断到同样的上限,「更早的标记」也按归并后的数。

export type ReplayView = "7d" | "full";

/**
 * cost 按要的视图收(不带参数按近 7 天收,哪怕最后退回了全程):全程 1 次上游,
 * 近 7 天 4 段曲线 + 1–3 页成交。两种视图共用一个每分钟预算;perIp 从 30 提到
 * 60,匿名访客(×0.5)每分钟仍能看 5 个市场的近 7 天,而不是 2 个。站内按访客、
 * 对外按 key 计主体预算,全站上限(路由名 market-replay)两边共用。
 */
export const REPLAY_LIMITS = {
  full: { perIp: 60, global: 240, cost: 2 },
  fine: { perIp: 60, global: 240, cost: 6 },
} as const;

export const limitsForView = (asked: ReplayView | null) =>
  asked === "full" ? REPLAY_LIMITS.full : REPLAY_LIMITS.fine;

const FULL_TTL_MS = 600_000;
const FINE_TTL_MS = 120_000;
const FULL_BUCKET_SEC = 600;

interface FineWindow {
  startTs: number;
  endTs: number;
  points: FinePoint[];
  truncated: boolean;
}
interface TradeOverlay {
  trades: ReplayTrade[];
  truncated: boolean;
}

const fullCache = createPromiseCache<{ t: number; p: number }[]>(FULL_TTL_MS);
// 一条 7 天曲线约 1 万个点,缓存条数设上限,免得浏览过的市场把内存越堆越多。
const fineCache = createPromiseCache<FineWindow>(FINE_TTL_MS, 32);
const tradesCache = createPromiseCache<TradeOverlay>(FINE_TTL_MS, 64);

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** 叠层读失败只记日志,曲线照给。 */
function overlayFor(
  db: DB,
  conditionId: string,
  window: { startTs: number; endTs: number },
  meta: {
    curveOutcome: string | null;
    otherOutcome: string | null;
    binary: boolean;
  },
): ReplayOverlay | null {
  try {
    return loadReplayOverlay(db, conditionId, { ...window, ...meta });
  } catch (e) {
    console.warn(`[replay] overlay failed: ${errText(e)}`);
    return null;
  }
}

/** 复盘的响应体(站内页面与对外投影共用)。价格一律是 outcomeIndex 0 的坐标。 */
export interface MarketReplayBody {
  conditionId: string;
  /** outcomeIndex 0 的结果名(曲线画的就是它)。 */
  outcome: string | null;
  binary: boolean;
  closed: boolean;
  /** 已收盘时 outcomeIndex 0 的结算价;未收盘或读不出为 null。 */
  resolutionPrice: number | null;
  /** 这个市场有没有近 7 天的 1 分钟数据(收盘早于 7 天前就没有)。 */
  fineAvailable: boolean;
  view: ReplayView;
  /** 要的是近 7 天、但 1 分钟曲线没取到而退回全程时的原因。 */
  fineError: string | null;
  bucketSec: number;
  startTs: number;
  endTs: number;
  series: { t: number; p: number }[];
  seriesTruncated: boolean;
  markers: ReplayMarker[];
  /** 近 7 天视图:比窗口更早、没画出来的本站告警条数。 */
  earlierMarkers: number;
  markersCapped: boolean;
  /** 大额成交(空心圈);全程视图或没取到时为 null。 */
  trades: ReplayTrade[] | null;
  tradesTruncated: boolean;
  tradesError: string | null;
  tradeFloorUsd: number | null;
  tradeTiersUsd: number[] | null;
  /** 叠层(分歧轨迹、聪明钱持仓、未平仓量);读失败为 null。站内专用。 */
  overlay: ReplayOverlay | null;
  /**
   * 按合单画(markers=order)时才有:合单怎么归并(间隔读合单引擎的配置),页面的口径标签用。
   * 站内专用,对外投影不带。
   */
  orderRule?: OrderRule;
}

export type ReplayResult =
  | {
      ok: true;
      body: MarketReplayBody;
      /** 有一部分没取到(曲线退回全程或缺了成交):这份别让人缓存,下次要能重试。 */
      degraded: boolean;
    }
  | { ok: false; status: 404; error: string };

/**
 * 两种画法的标记:逐笔是改动之前那一套(上限按读出来的条数判断),按合单见 collectOrderMarkers。
 */
function markersFor(
  db: DB,
  conditionId: string,
  opts: { nowSec: number; outcomeCount: number; newest?: boolean },
  mode: MarkerMode,
): { markers: ReplayMarker[]; capped: boolean; rule: OrderRule | null } {
  if (mode === "order") return collectOrderMarkers(db, conditionId, opts);
  const markers = collectReplayMarkers(db, conditionId, opts);
  return { markers, capped: markers.length >= MARKER_CAP, rule: null };
}

/**
 * 一次复盘。cid 已校验过格式;asked = null 表示没带 view 参数;markers 是标记的画法(默认逐笔)。
 */
export async function buildMarketReplay(
  db: DB,
  conditionId: string,
  asked: ReplayView | null,
  nowSec: number,
  markerMode: MarkerMode = DEFAULT_MARKER_MODE,
): Promise<ReplayResult> {
  const meta = (await getMarketMeta(db, [conditionId]))[conditionId];
  const token = meta?.clobTokenIds?.[0] ?? null;
  if (!token) {
    return {
      ok: false,
      status: 404,
      error: "该市场的 token 元数据不可用,无法取曲线",
    };
  }
  const outcomeCount = meta?.outcomes?.length ?? 2;
  const closed = meta?.closed === true;
  const endDateRaw = meta?.endDate ? Date.parse(meta.endDate) / 1000 : null;
  const endDateSec = Number.isFinite(endDateRaw) ? endDateRaw : null;
  const resolutionPrice =
    closed &&
    typeof meta?.outcomePrices?.[0] === "number" &&
    Number.isFinite(meta.outcomePrices[0])
      ? meta.outcomePrices[0]
      : null;
  const fine = fineRange(nowSec, { closed, endDateSec });
  const base = {
    conditionId,
    outcome: meta?.outcomes?.[0] ?? null,
    binary: outcomeCount === 2,
    closed,
    resolutionPrice,
    fineAvailable: fine != null,
  };

  let fineError: string | null = null;
  if (asked !== "full" && fine) {
    const floorUsd = getAlertConditions(db).minUsd;
    const [seriesR, tradesR] = await Promise.allSettled([
      fineCache(conditionId, async () => {
        const s = await fetchFineSeries(
          token,
          fine.startTs,
          fine.endTs >= nowSec ? null : fine.endTs,
          { nowSec },
        );
        return { ...fine, ...s };
      }),
      tradesCache(`${conditionId}:${floorUsd}`, async () => {
        const w = await fetchMarketWindow(conditionId, {
          minUsd: floorUsd,
          sinceSec: fine.startTs,
        });
        return {
          trades: toReplayTrades(w.trades, { outcomeCount, ...fine }),
          truncated: w.truncated,
        };
      }),
    ]);
    if (seriesR.status === "fulfilled") {
      const win = seriesR.value;
      const inWin = (ts: number) => ts >= win.startTs && ts <= win.endTs;
      // 最新的 MARKER_CAP 条里分出窗口内的和更早的:更早的只报个数,页面
      // 提示去全程看。
      const {
        markers: all,
        capped,
        rule,
      } = markersFor(
        db,
        conditionId,
        { nowSec, outcomeCount, newest: true },
        markerMode,
      );
      const markers = all.filter((m) => inWin(m.ts));
      const trades =
        tradesR.status === "fulfilled"
          ? tradesR.value.trades.filter((x) => inWin(x.ts))
          : null;
      const tradesError =
        tradesR.status === "rejected" ? errText(tradesR.reason) : null;
      if (tradesError) {
        console.warn(`[replay] trades failed: ${tradesError}`);
      }
      // 新市场不满 7 天:横轴从第一个点起,不留一大片空白。
      const first = Math.min(
        win.points[0]?.t ?? Infinity,
        markers[0]?.ts ?? Infinity,
        trades?.[0]?.ts ?? Infinity,
      );
      const startTs = Number.isFinite(first)
        ? Math.max(win.startTs, first)
        : win.startTs;
      return {
        ok: true,
        degraded: tradesError != null,
        body: {
          ...base,
          view: "7d",
          fineError: null,
          bucketSec: FINE_BUCKET_SEC,
          startTs,
          endTs: win.endTs,
          series: win.points,
          seriesTruncated: win.truncated,
          markers,
          earlierMarkers: all.filter((m) => m.ts < win.startTs).length,
          markersCapped: capped,
          trades,
          tradesTruncated:
            tradesR.status === "fulfilled" && tradesR.value.truncated,
          tradesError,
          tradeFloorUsd: floorUsd,
          tradeTiersUsd:
            floorUsd < WHALE_TIER_USD ? [floorUsd, WHALE_TIER_USD] : [floorUsd],
          overlay: overlayFor(
            db,
            conditionId,
            { startTs, endTs: win.endTs },
            {
              curveOutcome: base.outcome,
              otherOutcome: meta?.outcomes?.[1] ?? null,
              binary: base.binary,
            },
          ),
          // 逐笔画法不带这一项:响应和改动之前逐字节相同。
          ...(rule ? { orderRule: rule } : {}),
        },
      };
    }
    fineError = errText(seriesR.reason);
    console.warn(`[replay] fine series failed, serving full: ${fineError}`);
  }

  const { markers, capped, rule } = markersFor(
    db,
    conditionId,
    { nowSec, outcomeCount },
    markerMode,
  );
  const { startTs, endTs } = replayRange(markers, nowSec, {
    closed,
    endDateSec,
  });
  const series = await fullCache(conditionId, () =>
    fetchPriceSeries(token, startTs, endTs),
  );
  return {
    ok: true,
    degraded: fineError != null,
    body: {
      ...base,
      view: "full",
      fineError,
      bucketSec: FULL_BUCKET_SEC,
      startTs,
      endTs,
      series: [...series].sort((a, b) => a.t - b.t),
      seriesTruncated: false,
      markers,
      earlierMarkers: 0,
      markersCapped: capped,
      trades: null,
      tradesTruncated: false,
      tradesError: null,
      tradeFloorUsd: null,
      tradeTiersUsd: null,
      overlay: overlayFor(
        db,
        conditionId,
        { startTs, endTs },
        {
          curveOutcome: base.outcome,
          otherOutcome: meta?.outcomes?.[1] ?? null,
          binary: base.binary,
        },
      ),
      ...(rule ? { orderRule: rule } : {}),
    },
  };
}
