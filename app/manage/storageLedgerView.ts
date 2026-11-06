import type {
  RetentionLine,
  StorageGrowth,
  StorageRun,
} from "../../lib/storageLedger";

// /manage「健康度」页存储台账的文案和格式(第二轮 U18,纯函数,有测试)。组件只负责摆。

const KB = 1024;
const MB = KB * 1024;
const GB = MB * 1024;

const trimZero = (s: string): string => s.replace(/\.0$/, "");

/** 字节 → 「512 B」「3.4 KB」「12 MB」「1.2 GB」:1024 进位,十以下留一位小数。 */
export function bytesText(n: number | null | undefined): string {
  if (n == null) return "—";
  const a = Math.abs(n);
  if (a < KB) return `${n} B`;
  const [v, unit] =
    a < MB ? [n / KB, "KB"] : a < GB ? [n / MB, "MB"] : [n / GB, "GB"];
  const text =
    Math.abs(v) < 10 ? trimZero(v.toFixed(1)) : String(Math.round(v));
  return `${text} ${unit}`;
}

/** 带符号的字节变化:「+3.4 MB」「−512 KB」「0」。 */
export function signedBytes(n: number | null | undefined): string {
  if (n == null) return "—";
  if (n === 0) return "0";
  return n > 0 ? `+${bytesText(n)}` : `−${bytesText(-n)}`;
}

export const rowsText = (n: number | null | undefined): string =>
  n == null ? "—" : n.toLocaleString("en-US");

/** 带符号的行数变化:「+1,234」「−56」「0」。 */
export function signedRows(n: number | null | undefined): string {
  if (n == null) return "—";
  if (n === 0) return "0";
  return n > 0 ? `+${rowsText(n)}` : `−${rowsText(-n)}`;
}

/** 占比;不到 0.1% 写「<0.1%」,不写成 0。 */
export function shareText(s: number | null | undefined): string {
  if (s == null) return "—";
  if (s > 0 && s < 0.001) return "<0.1%";
  return `${trimZero((s * 100).toFixed(1))}%`;
}

/** 天数:两天以上取整,不到两天留一位小数。 */
export function daysText(d: number): string {
  return d >= 2 ? String(Math.round(d)) : trimZero(d.toFixed(1));
}

/** 增速窗口的说法:「近 7 天」;台账还不满 7 天时写实际隔了几天。 */
export function windowLabel(g: StorageGrowth | null): string {
  return g == null ? "近 7 天" : `近 ${daysText(g.days)} 天`;
}

/** 整库平均每天长多少(已用的字节)。 */
export function perDayBytes(g: StorageGrowth): number {
  return g.days > 0 ? Math.round(g.usedBytes / g.days) : 0;
}

/** 保留期:一天的写「24 小时」。 */
export function keepText(days: number): string {
  return days === 1 ? "24 小时" : `${daysText(days)} 天`;
}

/** 最老一行有多老:不到一天写小时。 */
export function ageText(ageDays: number | null): string {
  if (ageDays == null) return "—";
  if (ageDays < 1) return `${trimZero((ageDays * 24).toFixed(1))} 小时`;
  return `${trimZero(ageDays.toFixed(1))} 天`;
}

export interface VerdictView {
  text: string;
  /** 只有超期是要人去看的(琥珀);攒着、攒满、空表都是正常的读数。 */
  warn: boolean;
  /**
   * 超期时标签下面那行:清理挂在哪条循环上。琥珀标签不换行,只放短的「超期 N 天」,
   * 句子放这里(放进标签会把整张表撑宽,手机上卡片出界)。
   */
  note?: string;
}

export function verdictView(l: RetentionLine): VerdictView {
  switch (l.verdict) {
    case "unmeasured":
      return { text: "没量到", warn: false };
    case "empty":
      return { text: "还没有数据", warn: false };
    case "filling":
      return {
        text: `攒了 ${ageText(l.ageDays)}，共 ${keepText(l.keepDays)}`,
        warn: false,
      };
    case "full":
      return { text: "已攒满，按期在清", warn: false };
    case "overdue":
      return {
        text: `超期 ${ageText(l.overdueDays)}`,
        warn: true,
        note: `清理挂在「${l.prunedBy}」上，看它是不是停了`,
      };
  }
}

const ago = (sec: number): string => {
  const d = Math.max(0, sec);
  if (d < 3600) return `${Math.max(1, Math.round(d / 60))} 分钟前`;
  if (d < 86_400) return `${trimZero((d / 3600).toFixed(1))} 小时前`;
  return `${Math.floor(d / 86_400)} 天前`;
};

const msText = (ms: number): string =>
  ms < 1000 ? `${ms} 毫秒` : `${trimZero((ms / 1000).toFixed(1))} 秒`;

/** 卡头那一行:哪天量的、多久以前、量了几张表、花了多久。 */
export function measuredLine(run: StorageRun, nowSec: number): string {
  return `上次测量 ${run.day}（UTC，${ago(nowSec - run.startedAt)}），量了 ${run.tables} 张表，用了 ${msText(run.ms)}。`;
}

/** 磁盘剩不到一成。 */
export function diskLow(run: StorageRun): boolean {
  return (
    run.diskFreeBytes != null &&
    run.diskTotalBytes != null &&
    run.diskTotalBytes > 0 &&
    run.diskFreeBytes / run.diskTotalBytes < 0.1
  );
}
