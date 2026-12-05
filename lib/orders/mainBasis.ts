import type { DB } from "../db";
import { formatRecordLine, walletSignalRecord } from "../signalRecord";
import { getOrderEngineConfig, type MainBasis } from "./config";
import { walletOrderSignalRecord } from "./recordLayers";

// 主口径（闸门 B 之后，开发文档「统计口径 · 闸门 B 之后」）：已发布的战绩用哪种口径。开关是合单引擎
// 配置的 mainBasis，默认逐笔，运营者在管理页翻（确认框写明闸门 B 的读数），随时能切回。
//
// 管两处，别的都不动：
// - 推送里「📐 该钱包 30d 信号」那一行（逐笔推送 lib/alertEngine.ts、合单推送 ./view.ts）。逐笔时
//   和原来同一个调用、同一行字；合单时标签写「该钱包按合单」，读数是钱包页三层表里合单那一行。合单层
//   读失败时回落到逐笔那一行（标签照旧写「该钱包」，不会把逐笔的数写成合单）。
// - 钱包页、/record 三层并排表里哪一行标「主口径」（两个站内接口只在切到合单时多一个 mainBasis 字段，
//   逐笔时逐字节不变）。
//
// 不管的：对外契约（/api/record 等）的命中率、共识推送的类型战绩、质量行、资金流分档的默认口径
// （那是页面上各自的切换，和闸门 B 无关）。

/** 推送里的钱包战绩行；没有已结算样本时是 null（和 formatRecordLine 一样）。 */
export function walletRecordLineFor(
  db: DB,
  wallet: string,
  nowSec: number,
  basis: MainBasis,
): string | null {
  if (basis === "order") {
    try {
      return formatRecordLine(
        "该钱包按合单",
        walletOrderSignalRecord(db, wallet, nowSec),
      );
    } catch (e) {
      console.warn("[orders] order-basis record read failed:", e);
    }
  }
  return formatRecordLine("该钱包", walletSignalRecord(db, wallet, { nowSec }));
}

/** 同上，主口径从配置里读（每条推送读一次 config，一行 SELECT）。 */
export function pushRecordLine(
  db: DB,
  wallet: string,
  nowSec: number,
): string | null {
  return walletRecordLineFor(
    db,
    wallet,
    nowSec,
    getOrderEngineConfig(db).mainBasis,
  );
}

/** 两个站内战绩接口加的字段：只在切到合单时出现，逐笔时整份响应逐字节不变。 */
export function mainBasisField(db: DB): { mainBasis?: "order" } {
  return getOrderEngineConfig(db).mainBasis === "order"
    ? { mainBasis: "order" }
    : {};
}
