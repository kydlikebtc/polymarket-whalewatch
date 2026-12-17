import type { DB } from "./db";
import { getMarketMeta } from "./gamma";
import { buildMarketHolders } from "./holdersService";
import { buildMarketBook } from "./marketBook";
import {
  composePretrade,
  type MarketPretrade,
  type PretradeLive,
} from "./marketPretrade";

// 市场筹码条的取数(T11)。站内 /api/market/[cid]/pretrade 和对外
// /api/market-card/[cid]/pretrade 共用:本地读数现读,持有人名单和盘口走各自的共享缓存
// (lib/holdersService.ts 2 分钟、lib/marketBook.ts 15 秒),和市场卡 03、10 段看同一份。
//
// 单独成文件:路由测试 mock 的是 holdersService / marketBook 的导出,从这里 import 才
// 走得到 mock。

export async function buildMarketPretrade(
  db: DB,
  conditionId: string,
  opts: { live: boolean; nowSec?: number },
): Promise<MarketPretrade | { error: string; status: number }> {
  const meta = (await getMarketMeta(db, [conditionId]))[conditionId];
  if (!meta) return { error: "market not found", status: 404 };
  const live: PretradeLive = {};
  if (opts.live) {
    const [holders, book] = await Promise.all([
      buildMarketHolders(db, conditionId).catch((e: unknown) => {
        console.warn(
          "[pretrade] holders failed:",
          e instanceof Error ? e.message : String(e),
        );
        return null;
      }),
      meta.closed
        ? Promise.resolve(undefined)
        : buildMarketBook(db, conditionId, 0)
            .then((r) => ("error" in r ? null : r))
            .catch((e: unknown) => {
              console.warn(
                "[pretrade] book failed:",
                e instanceof Error ? e.message : String(e),
              );
              return null;
            }),
    ]);
    live.holders = holders;
    live.book = book;
  }
  return composePretrade(
    db,
    conditionId,
    { outcomes: meta.outcomes, closed: meta.closed === true },
    live,
    opts.nowSec ?? Math.floor(Date.now() / 1000),
  );
}
