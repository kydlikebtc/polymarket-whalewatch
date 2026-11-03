import { WHALE_TIER_USD } from "../../../../../lib/alert";
import { getAlertConditions } from "../../../../../lib/alertConditions";
import { guardExpensive } from "../../../../../lib/apiGuard";
import { subjectFor } from "../../../../../lib/actorGuard";
import { openDb } from "../../../../../lib/db";
import { getMarketMeta } from "../../../../../lib/gamma";
import { fetchMarketWindow } from "../../../../../lib/marketBrief";
import {
  collectReplayMarkers,
  fineRange,
  MARKER_CAP,
  replayRange,
  toReplayTrades,
  type ReplayTrade,
} from "../../../../../lib/marketReplay";
import { fetchPriceSeries } from "../../../../../lib/priceHistory";
import {
  FINE_BUCKET_SEC,
  fetchFineSeries,
  type FinePoint,
} from "../../../../../lib/priceHistoryV2";
import { createPromiseCache } from "../../../../../lib/promiseCache";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 时光机 · 市场复盘(2026-08-28 八件套)。**只在用户点「加载复盘」时**拉取
// (市场卡自身零上游的纪律不被稀释)。标记与区间是纯本地读(lib/marketReplay)。
//
// 两种视图(2026-11-03),?view= 选,不带参数 = 近 7 天(有的话):
//   - 7d:Data API 的 1 分钟曲线(4 段并发)+ 这 7 天该市场的全部大额成交
//     (/v2/trades 按市场倒着翻,通常 1–3 页,最多 13 页)+ 本站告警。曲线和
//     成交各自缓存 2 分钟,各自失败:曲线没取到就退回全程并带上原因,成交没
//     取到就只缺空心圈。收盘早于 7 天前的市场没有 1 分钟数据,直接给全程。
//   - full:CLOB 的 10 分钟曲线,一次请求,10 分钟缓存(已结算市场的曲线不可
//     变,重复浏览近乎免费)。
// 两种都只用于展示,告警成绩仍按 CLOB 价格算。

const CID_RE = /^0x[0-9a-fA-F]{64}$/;
// cost 按要的视图收(不带参数按近 7 天收,哪怕最后退回了全程):全程 1 次上游,
// 近 7 天 4 段曲线 + 1–3 页成交。两种视图共用一个每分钟预算;perIp 从 30 提到
// 60,匿名访客(×0.5)每分钟仍能看 5 个市场的近 7 天,而不是 2 个。
const LIMITS_FULL = { perIp: 60, global: 240, cost: 2 };
const LIMITS_FINE = { perIp: 60, global: 240, cost: 6 };
const FULL_TTL_MS = 600_000;
const FINE_TTL_MS = 120_000;
const FULL_BUCKET_SEC = 600;

type View = "7d" | "full";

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

export async function GET(
  req: Request,
  { params }: { params: Promise<{ conditionId: string }> },
) {
  const { conditionId: raw } = await params;
  const conditionId = String(raw ?? "");
  if (!CID_RE.test(conditionId)) {
    return Response.json({ error: "bad conditionId" }, { status: 400 });
  }
  const asked = new URL(req.url).searchParams.get("view");
  if (asked != null && asked !== "7d" && asked !== "full") {
    return Response.json({ error: "bad view" }, { status: 400 });
  }
  const limits = asked === "full" ? LIMITS_FULL : LIMITS_FINE;
  // guard 前置需要 db(subjectFor 要查 sessions 表定身份),所以 openDb 与
  // guardExpensive/subjectFor 都挪进了这个 try —— 与 /api/wallet-stats 同一
  // 处修复(2026-09-17 最终评审 F4):此前 db 提到 try 外、外层只剩 finally
  // 没有 catch,openDb 或 subjectFor 任一环抛错都会漏成框架 500,而不是这条
  // 路由自己的降级封套。
  try {
    const db = openDb(process.env.DASH_DB ?? "data.sqlite");
    try {
      const limited = guardExpensive(
        req,
        "market-replay",
        limits,
        {},
        undefined,
        subjectFor(req, db, limits),
      );
      if (limited) return limited;
      const nowSec = Math.floor(Date.now() / 1000);
      const meta = (await getMarketMeta(db, [conditionId]))[conditionId];
      const token = meta?.clobTokenIds?.[0] ?? null;
      if (!token) {
        return Response.json(
          { error: "该市场的 token 元数据不可用,无法取曲线" },
          { status: 404 },
        );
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
          const all = collectReplayMarkers(db, conditionId, {
            nowSec,
            outcomeCount,
            newest: true,
          });
          const markers = all.filter((m) => inWin(m.ts));
          const trades =
            tradesR.status === "fulfilled"
              ? tradesR.value.trades.filter((x) => inWin(x.ts))
              : null;
          const tradesError =
            tradesR.status === "rejected" ? errText(tradesR.reason) : null;
          if (tradesError) {
            console.warn(`[/api/market/replay] trades failed: ${tradesError}`);
          }
          // 新市场不满 7 天:横轴从第一个点起,不留一大片空白。
          const first = Math.min(
            win.points[0]?.t ?? Infinity,
            markers[0]?.ts ?? Infinity,
            trades?.[0]?.ts ?? Infinity,
          );
          return Response.json(
            {
              ...base,
              view: "7d" satisfies View,
              fineError: null,
              bucketSec: FINE_BUCKET_SEC,
              startTs: Number.isFinite(first)
                ? Math.max(win.startTs, first)
                : win.startTs,
              endTs: win.endTs,
              series: win.points,
              seriesTruncated: win.truncated,
              markers,
              earlierMarkers: all.filter((m) => m.ts < win.startTs).length,
              markersCapped: all.length >= MARKER_CAP,
              trades,
              tradesTruncated:
                tradesR.status === "fulfilled" && tradesR.value.truncated,
              tradesError,
              tradeFloorUsd: floorUsd,
              tradeTiersUsd:
                floorUsd < WHALE_TIER_USD
                  ? [floorUsd, WHALE_TIER_USD]
                  : [floorUsd],
            },
            {
              headers: {
                // 缺了空心圈的那份别让浏览器存着:下次点要能重新拉。
                "Cache-Control": tradesError
                  ? "no-store"
                  : "public, max-age=60",
              },
            },
          );
        }
        fineError = errText(seriesR.reason);
        console.warn(
          `[/api/market/replay] fine series failed, serving full: ${fineError}`,
        );
      }

      const markers = collectReplayMarkers(db, conditionId, {
        nowSec,
        outcomeCount,
      });
      const { startTs, endTs } = replayRange(markers, nowSec, {
        closed,
        endDateSec,
      });
      const series = await fullCache(conditionId, () =>
        fetchPriceSeries(token, startTs, endTs),
      );
      return Response.json(
        {
          ...base,
          view: "full" satisfies View,
          fineError,
          bucketSec: FULL_BUCKET_SEC,
          startTs,
          endTs,
          series: [...series].sort((a, b) => a.t - b.t),
          seriesTruncated: false,
          markers,
          earlierMarkers: 0,
          markersCapped: markers.length >= MARKER_CAP,
          trades: null,
          tradesTruncated: false,
          tradesError: null,
          tradeFloorUsd: null,
          tradeTiersUsd: null,
        },
        {
          headers: {
            // 近 7 天没取到才退回来的这份别让浏览器存着:下次点要能重试。
            "Cache-Control": fineError ? "no-store" : "public, max-age=300",
          },
        },
      );
    } finally {
      db.close();
    }
  } catch (error) {
    console.error("[/api/market/replay] failed:", error);
    return Response.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 },
    );
  }
}
