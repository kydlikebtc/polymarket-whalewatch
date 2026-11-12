import type { ViewerTier } from "./planEntitlements";

// 总表「导出 CSV」的纯规则(Coinglass 方向第四期 G31,2026-11-12)。
//
// 导出的是这张表此刻的样子:页面筛选之后的全部行(不只是先画出来的那一截),按现在的
// 排序,现在显示的列。CSV 在浏览器里生成 —— 表里的数本来就在页面上,服务端不用再算一遍,
// 只读本机自选的筛选(自选从不离开这台设备)也照样算进去。
//
// 谁能导出是服务端说了算:layout 按会话 cookie 解出这个访客此刻的有效档位(到期感知,
// effectiveTierFor),付费会员和 dev 能导出,匿名和免费账户看得到按钮、点了是一句说明。
// 表里的数都是公开页面上的,这道门是会员权益,不是访问控制;要按程序批量取数,走数据接口
// (docs/api-access.md §23)。
//
// 格式:UTF-8 带 BOM(Excel 打开中文不乱码)、逗号分隔、CRLF 换行、RFC 4180 转义。数是
// 原始读数,不是格子里那串「57.3¢」「$1.2M」:价格和价格变化是 0–1 的小数,金额是美元,
// 比例是小数(0.12 = 12%),时间是 UTC ISO 8601。没有读数是空格子,不是 0。

export type CsvValue = string | number | null | undefined;

/** 文本格以这几个字符开头时,Excel、Numbers、WPS 会当公式算(CSV 注入)。 */
const FORMULA_START = /^[=+\-@\t\r]/;

/**
 * 一格。数字原样(不是有限数就留空;小数留 12 位有效数字,去掉浮点运算的尾巴,
 * 71073.45999999999 写成 71073.46);文本先挡公式(以 = + - @ 制表符或回车开头的,前面
 * 加一个单引号,表格软件就当文本显示),再按 RFC 4180 转义(含逗号、引号、换行的加引号,
 * 引号翻倍)。市场名和钱包名是别人起的,什么开头都有可能。
 */
export function csvCell(v: CsvValue): string {
  if (v == null) return "";
  if (typeof v === "number") {
    if (!Number.isFinite(v)) return "";
    return Number.isInteger(v) ? String(v) : String(Number(v.toPrecision(12)));
  }
  const s = FORMULA_START.test(v) ? `'${v}` : v;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** BOM:没有它,Excel 按本地编码读,中文全是乱码。 */
export const CSV_BOM = "﻿";

/** 表头一行加上每一行 → 一份 CSV 文本(带 BOM,CRLF 换行,末尾也有一个换行)。 */
export function buildCsv(
  header: readonly string[],
  rows: readonly (readonly CsvValue[])[],
): string {
  const lines = [header.map(csvCell).join(",")];
  for (const row of rows) lines.push(row.map(csvCell).join(","));
  return CSV_BOM + lines.join("\r\n") + "\r\n";
}

/** unix 秒 → UTC ISO 8601(到秒);没有读数是 null。 */
export function isoTime(sec: number | null | undefined): string | null {
  if (sec == null || !Number.isFinite(sec)) return null;
  return new Date(sec * 1000).toISOString().replace(".000Z", "Z");
}

/**
 * 文件名:whalewatch-<表名>-<UTC 年月日-时分>.csv。表名只留小写字母、数字和连字符,
 * 别的字符换成连字符(表名是代码里写的,不是访客输入的,这里只是兜底)。
 */
export function csvFileName(base: string, nowMs: number): string {
  const safe =
    base
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, "-")
      .replace(/^-+|-+$/g, "") || "table";
  const d = new Date(nowMs);
  const pad = (n: number) => String(n).padStart(2, "0");
  const stamp =
    `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}` +
    `-${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}`;
  return `whalewatch-${safe}-${stamp}Z.csv`;
}

/** 哪几档能导出。 */
export const CSV_EXPORT_TIERS: readonly ViewerTier[] = ["paid", "dev"];

/**
 * 这个访客能不能导出。tier 是到期感知的有效档位(没登录是 anon)。非公开部署(本地开发)
 * 一律能导出,和数据接口、管理令牌在本地的行为一致。
 */
export function csvExportAllowed(
  tier: ViewerTier,
  publicDeployment: boolean,
): boolean {
  if (!publicDeployment) return true;
  return CSV_EXPORT_TIERS.includes(tier);
}
