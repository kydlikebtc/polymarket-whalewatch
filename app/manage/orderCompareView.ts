import type { CompareChannel, OrderCompareReport } from "../../lib/discovery";
import type {
  PoolOrderStyle,
  StyleCompareReport,
} from "../../lib/walletFingerprint";
import { count, money, utcStamp } from "./orderCalibrationView";

// 「合单校准」分区两张对照卡片的纯展示逻辑(拆单聚合 S25,P23;和渲染分开,才测得动):发现通道
// 的拆单、内幕两条通道按单笔和按合单各判一次;风格表的「重锤」按单笔和按合单各判一次。只是并排
// 摆出来,证据表、入池判定和风格标签都不按这里改。

const DAY = 86_400;

export const CHANNEL_LABEL: Record<CompareChannel, string> = {
  splitter: "拆单",
  insider: "内幕",
};

/** 两种判法的口径,通道名下面一种一行。 */
export const CHANNEL_RULES: Record<CompareChannel, readonly [string, string]> =
  {
    splitter: [
      "按单笔：至少 3 笔、每笔低于 $10,000、净买至少 $5,000",
      "按合单：至少 3 张、每张低于 $10,000，净买的条件不变",
    ],
    insider: [
      "按单笔：名单外钱包一笔不少于 $5,000、价格 50¢–90¢",
      "按合单：名单外钱包一张合单合计不少于 $5,000、均价 50¢–90¢",
    ],
  };

export function discoveryCompareEmpty(r: OrderCompareReport): boolean {
  return r.channels.every((c) => c.byFill + c.byOrder === 0);
}

export function discoveryCompareEmptyText(): string {
  return "还没有数据：近 30 天拆单、内幕两条通道两种判法都还没判过任何（钱包、市场）。引擎每 5 分钟跑一轮发现通道，判过的会记在这里。";
}

/** 读数从什么时候起、按什么规则切的合单。 */
export function discoveryCompareLedger(r: OrderCompareReport): string {
  const head =
    r.since == null
      ? "还没开始记录"
      : r.since > r.nowSec - r.windowDays * DAY
        ? `从 ${utcStamp(r.since)} UTC 起记录（还不满 ${r.windowDays} 天）`
        : `近 ${r.windowDays} 天`;
  return `${head} · 合单：相邻成交间隔不超过 ${r.rule.gapSec} 秒、首尾不超过 ${Math.round(r.rule.maxSpanSec / 60)} 分钟`;
}

/** 一条通道的五格:按单笔判过、按合单判过、两种都过,以及由此减出来的只有按单笔、只有按合单。 */
export function channelCells(c: OrderCompareReport["channels"][number]): {
  byFill: string;
  byOrder: string;
  both: string;
  fillOnly: string;
  orderOnly: string;
} {
  return {
    byFill: count(c.byFill),
    byOrder: count(c.byOrder),
    both: count(c.both),
    fillOnly: count(c.byFill - c.both),
    orderOnly: count(c.byOrder - c.both),
  };
}

/** 「只有按单笔才过」一行的读数:几笔几张、平均每笔、平均每张。 */
export function fillOnlyLines(row: OrderCompareReport["fillOnly"][number]): {
  shape: string;
  avg: string;
} {
  return {
    shape: `${count(row.fills)} 笔 → ${count(row.orders)} 张`,
    avg: `每笔 ${money(row.avgFillUsd)} · 每张 ${money(row.avgOrderUsd)}`,
  };
}

export function discoveryCompareNote(r: OrderCompareReport): string {
  return `两种判法在同一个 6 小时窗口上判，只记至少一种判过的（钱包、市场）；哪一轮判过就记过，旗子只升不降。拆单按合单判过的一定按单笔也判过，所以拆单只会有「只有按单笔才过」。内幕两种判法都不查钱包年龄，按单笔判过的数会比证据表里的内幕行多。按最后一笔买入的时间留 ${r.windowDays} 天。证据表和入池判定不读这里。`;
}

// ---------------------------------------------------------------------------
// 风格标签

export function styleCompareEmptyText(): string {
  return "还没有数据：池内还没有钱包在近 90 天有 5 条以上的大额、聪明钱提醒。";
}

export function styleCompareLedger(r: StyleCompareReport): string {
  return `近 ${r.windowDays} 天 · 风格表里的钱包 ${count(r.wallets)} 个（提醒至少 ${r.minAlerts} 条） · 合单：相邻间隔不超过 ${r.rule.gapSec} 秒、首尾不超过 ${Math.round(r.rule.maxSpanSec / 60)} 分钟`;
}

/** 「重锤」两种口径各判了几个。 */
export function hammerSummary(r: StyleCompareReport): string {
  const h = r.hammer;
  return `「重锤」（金额中位数不少于 ${money(r.hammerUsd)}）：按单笔 ${count(h.byFill)} 个，按合单 ${count(h.byOrder)} 个，两种都判的 ${count(h.both)} 个；判得不一样的 ${count(r.differs)} 个。`;
}

/** 判得不一样的钱包一行:哪一种判了「重锤」。 */
export function hammerVerdict(s: PoolOrderStyle): string {
  if (s.hammerByOrder && !s.hammerByFill) return "只有按合单是重锤";
  if (s.hammerByFill && !s.hammerByOrder) return "只有按单笔是重锤";
  return s.hammerByFill ? "两种都是" : "两种都不是";
}

/** 提醒数和合单数,带合单数占提醒数的比例。 */
export function dropText(s: PoolOrderStyle): string {
  const share =
    s.alerts > 0 ? ` · ${((s.orders / s.alerts) * 100).toFixed(0)}%` : "";
  return `${count(s.alerts)} 条 → ${count(s.orders)} 张${share}`;
}

export function medianText(s: PoolOrderStyle): string {
  return `每条 ${money(s.medUsd)} · 每张 ${money(s.medOrderUsd)}`;
}

export function styleCompareNote(r: StyleCompareReport): string {
  return `读风格表的同一批行（池内钱包近 ${r.windowDays} 天的大额、聪明钱提醒），按战绩页合单层的规则折成合单：引擎记的按合单（合计含门槛以下的成交），归不到的现切，首尾相接的并进引擎的合单。提醒数是风格表的数，同一笔成交的大额、聪明钱两条各算一条，所以合单数比提醒数少的那一截，有的是拆单折掉的，有的是这种重复。风格标签照旧按单笔的中位数判，这里只是并排摆出来。`;
}
