import { csvField } from "../datasetExport";
import type { CycleView, CyclesExportQuery } from "./read";
import type { Side } from "./types";

// /api/updown/cycles.csv 的纯函数部分(止损时点统计批次,2026-10-14):给策略优化拿去本地分析的逐轮明细。
// 表头即首行(不加 # 注释行,pandas / Excel 直接读);列序固定,只许往末尾追加。数字不加引号、
// ASCII 负号(CSV 面向工具,不用页面的 U+2212),最多 6 位小数(抹掉 1.8740000000000001 这类浮点尾巴);
// 字符串按 RFC 4180 转义(复用公开数据集的 csvField);空值一律空串。

export const CYCLES_CSV_COLUMNS: readonly string[] = Object.freeze([
  "cycle_id",
  "variant",
  "coin",
  "duration",
  "window_start_utc",
  "window_start_unix",
  "slug",
  "status",
  "scenario",
  "void_reason",
  "flags",
  "notional",
  "shares",
  "trigger_side",
  "trigger_offset_sec",
  "trigger_up_offset_sec",
  "trigger_down_offset_sec",
  "exec_bid",
  "trigger_bid",
  "avg_price",
  "shares_sold",
  "slippage_usd",
  "fee_usd",
  "proceeds",
  "redeem_usd",
  "pnl_gross",
  "pnl_net",
  "winner",
]);

/** 数字列:null / 非有限 → 空;否则最多 6 位小数、去掉多余的 0(-0 写成 0)。 */
function num(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return "";
  const r = Number(v.toFixed(6));
  return String(r === 0 ? 0 : r);
}

/** 窗口内偏移秒(毫秒精度,与 trigger_offset_sec 列同为 3 位小数)。 */
const offsetSec = (tsMs: number, windowStart: number): number =>
  Math.round(tsMs - windowStart * 1000) / 1000;

function sideOffset(c: CycleView, side: Side): number | null {
  const t = c.triggers.find((x) => x.side === side);
  return t ? offsetSec(t.tsMs, c.windowStart) : null;
}

/**
 * 一轮一行。trigger_side / trigger_offset_sec 是首个触发(偏移优先取 trigger_offset_sec 列,列为空时按
 * triggers[0] 现算);trigger_up / down_offset_sec 是各边自己的触发(没触发留空);exec_bid / trigger_bid /
 * avg_price / shares_sold 取首笔成交(fills 按成交时间升序);其余金额列是整轮合计。flags 用「|」连接。
 */
function rowOf(c: CycleView): string {
  const first = c.triggers[0];
  const fill = c.fills[0];
  return [
    num(c.id),
    csvField(c.variant),
    csvField(c.coin),
    csvField(c.duration),
    new Date(c.windowStart * 1000).toISOString(),
    num(c.windowStart),
    csvField(c.slug),
    csvField(c.status),
    csvField(c.scenario),
    csvField(c.voidReason),
    csvField(c.flags.join("|")),
    num(c.notional),
    num(c.shares),
    csvField(first?.side),
    num(c.triggerOffsetSec ?? (first ? offsetSec(first.tsMs, c.windowStart) : null)),
    num(sideOffset(c, "up")),
    num(sideOffset(c, "down")),
    num(fill?.exec_bid),
    num(fill?.trigger_bid),
    num(fill?.avg_price),
    num(fill?.shares_sold),
    num(c.slippageUsd),
    num(c.feeUsd),
    num(c.proceeds),
    num(c.redeemUsd),
    num(c.pnlGross),
    num(c.pnlNet),
    csvField(c.winner),
  ].join(",");
}

/** 轮列表 → CSV 文本(表头 + 每轮一行,\n 分隔、末尾换行);行序原样(listCyclesForExport 已按新的在前排好)。 */
export function buildCyclesCsv(rows: readonly CycleView[]): string {
  return [CYCLES_CSV_COLUMNS.join(","), ...rows.map(rowOf)].join("\n") + "\n";
}

/** 下载文件名:updown-cycles-<coin|all>-<duration|all>-<days>d.csv(coin 已由 parseUpdownQuery 限为 [a-z0-9]{2,10})。 */
export function cyclesCsvFilename(q: Pick<CyclesExportQuery, "coin" | "duration" | "days">): string {
  return `updown-cycles-${q.coin ?? "all"}-${q.duration ?? "all"}-${q.days}d.csv`;
}
