import { guardExpensive } from "../../../../lib/apiGuard";
import {
  loadAlertFollow,
  type AlertFollowReport,
} from "../../../../lib/alertFollow";
import { openDb } from "../../../../lib/db";
import { createPromiseCache } from "../../../../lib/promiseCache";
import {
  followLiveSummary,
  loadFollowLiveReport,
  type FollowLiveSummary,
} from "../../../../lib/orders/followLive";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// /record 的「看到消息时跟单」（拆单聚合 S26，P24）。站内专用，不进契约：/api/record 不动，面板自己
// 单独来取，失败只影响那一块。按合单推送首发时读到的卖一价买入的命中率和回报、同一批按鲸鱼均价的读数和
// 两者之差、按回报保留率的四组、读数覆盖率（lib/orders/followLive.ts）。只给汇总，不给逐条明细（明细在
// 管理接口 /api/admin/orders/follow-live）。零上游，只读本地台账，整份缓存 60 秒，限流和 /api/record 一样。
// 合单推送从没开过的库也答 200：0 条首发，面板写「合单推送打开之后才有读数」。
// `alerts`（R9，2026-12-24）是逐笔提醒的同一件事：每条大额、聪明钱买入提醒发出后读到的卖一价，近 30 天
// （lib/alertFollow.ts）。

const CACHE_TTL_MS = 60_000;
export type RecordFollowBody = FollowLiveSummary & {
  alerts: AlertFollowReport;
};

const cache = createPromiseCache<RecordFollowBody>(CACHE_TTL_MS);

export async function GET(req: Request) {
  const limited = guardExpensive(
    req,
    "record-follow",
    { perIp: 60, global: 300 },
    {},
  );
  if (limited) return limited;
  try {
    const body = await cache("record-follow", async () => {
      const db = openDb(process.env.DASH_DB ?? "data.sqlite");
      try {
        const nowSec = Math.floor(Date.now() / 1000);
        return {
          ...followLiveSummary(loadFollowLiveReport(db, nowSec)),
          alerts: loadAlertFollow(db, nowSec),
        };
      } finally {
        db.close();
      }
    });
    return Response.json(body, {
      headers: { "Cache-Control": "public, max-age=60" },
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[/api/record/follow] failed:", message);
    return Response.json({ error: message }, { status: 500 });
  }
}
