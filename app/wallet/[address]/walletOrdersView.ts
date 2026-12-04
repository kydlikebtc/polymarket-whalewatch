import type {
  WalletOrderRow,
  WalletOrders,
} from "../../../lib/orders/walletOrders";
import { count, DASH, priceCents } from "../../format";
import type { TFn } from "../../markets/marketColumns";

// 钱包页「出手记录」（拆单聚合 S20，P18）每一格写什么：规模、过程、结算、点开后的每一次出手、汇总行
// 和完整记录的起点。读法在 lib/orders/walletOrders.ts。文案逐个写成 t("…") 字面量：翻译覆盖率测试
// 只认得字面量。

const MINUS = "−";

/** 「$211,140」：钱包页的金额写到美元。 */
export function usdExact(n: number): string {
  return `$${count(Math.abs(n))}`;
}

/** 「+$67,813」「−$40,000」；四舍五入是 0 的写「$0」。 */
export function signedUsdExact(n: number): string {
  const r = Math.round(n);
  if (r === 0) return "$0";
  return `${r < 0 ? MINUS : "+"}$${count(Math.abs(r))}`;
}

const pct = (f: number): string => `${Math.round(f * 100)}%`;

export interface SizeCell {
  /** 累计金额；现切的前面带「≥」。 */
  amount: string;
  avg: string;
  /** 出手次数和笔数。 */
  count: string;
  /** 链上不止一次出手（加码或撤退）：能点开看每一次。 */
  expandable: boolean;
}

export function sizeCell(r: WalletOrderRow, t: TFn): SizeCell {
  return {
    amount: `${r.atLeast ? "≥" : ""}${usdExact(r.usd)}`,
    avg: t("均价 {p}", { p: priceCents(r.vwap) }),
    count: r.atLeast
      ? t("{n} 次出手 · 看得到 {f} 笔", { n: r.orders, f: r.fills })
      : t("{n} 次出手 · {f} 笔", { n: r.orders, f: r.fills }),
    expandable: r.steps.length > 1,
  };
}

export type ChipVariant = "up" | "down" | "default";

export interface Chip {
  label: string;
  variant: ChipVariant;
}

/**
 * 过程：加码几次、撤退或清仓、反手到哪个结果。颜色是方向的意思（和持仓变动的加仓、减仓一样）：
 * 买入链的加码是接着买（绿），卖出链的加码是接着卖（红），撤退和清仓是卖（红），反手不上色。
 * 现切的合单没有这些记录。
 */
export function processChips(r: WalletOrderRow, t: TFn): Chip[] {
  const out: Chip[] = [];
  if (r.adds > 0) {
    out.push({
      label: t("加码 {n} 次", { n: r.adds }),
      variant: r.side === "SELL" ? "down" : "up",
    });
  }
  if (r.exit === "retreat") out.push({ label: t("撤退"), variant: "down" });
  else if (r.exit === "closeout")
    out.push({ label: t("清仓"), variant: "down" });
  if (r.flipTo != null) {
    out.push({
      label: r.flipTo ? t("反手到 {o}", { o: r.flipTo }) : t("反手"),
      variant: "default",
    });
  }
  return out;
}

export interface ResultCell {
  /** 未结算、命中、失手、平局、已结算。 */
  state: string;
  variant: ChipVariant;
  /** 若中净赚、已实现，或卖出金额；现切的平局不给数。 */
  detail: string | null;
  /** 没结算的灰，结算了按盈亏上色。 */
  detailTone: "up" | "down" | "muted";
}

export function resultCell(r: WalletOrderRow, t: TFn): ResultCell {
  const state =
    r.result === "hit"
      ? t("命中")
      : r.result === "miss"
        ? t("失手")
        : r.result === "push"
          ? t("平局")
          : r.result === "settled"
            ? t("已结算")
            : t("未结算");
  const variant: ChipVariant =
    r.result === "hit" ? "up" : r.result === "miss" ? "down" : "default";
  if (r.side === "SELL") {
    return {
      state,
      variant,
      detail: t("卖出 {usd}", {
        usd: `${r.atLeast ? "≥" : ""}${usdExact(r.usd)}`,
      }),
      detailTone: "muted",
    };
  }
  if (r.pnl == null)
    return { state, variant, detail: null, detailTone: "muted" };
  // 现切的只算看得到的成交：看不见的成交都是低于 $1 买的，若中、命中只会更多，失手只会亏得更多。
  const bound = !r.atLeast ? "" : r.result === "miss" ? "≤" : "≥";
  const v = `${bound}${signedUsdExact(r.pnl)}`;
  if (r.result === "open") {
    return {
      state,
      variant,
      detail: t("若中 {v}", { v }),
      detailTone: "muted",
    };
  }
  return {
    state,
    variant,
    detail: t("已实现 {v}", { v }),
    detailTone: Math.round(r.pnl) < 0 ? "down" : "up",
  };
}

export interface StepLine {
  /** 这张合单是什么：首发、加单（之后同向的合单）、卖出（撤退单）。 */
  role: string;
  when: string;
  amount: string;
  fills: string;
  avg: string;
  /**
   * 加码提醒发在这一次上（可能是还在成交的首发）：标「加码」，颜色和过程列的「加码 N 次」一样。
   * 没有是 null。
   */
  mark: Chip | null;
}

/** 点开一行看到的每一次出手；时刻的写法由页面给。 */
export function stepLines(
  r: WalletOrderRow,
  t: TFn,
  clock: (sec: number) => string,
): StepLine[] {
  // 标记不进身份那一格：那一格宽度一样，金额那一列才对得齐。
  const mark: Chip = {
    label: t("加码"),
    variant: r.side === "SELL" ? "down" : "up",
  };
  return r.steps.map((s) => ({
    role:
      s.role === "root" ? t("首发") : s.role === "exit" ? t("卖出") : t("加单"),
    when: clock(s.firstTs),
    amount: usdExact(s.usd),
    // 英文没有复数规则，一笔单独一个键（和成交页的「1 笔」一样）。
    fills: s.fills === 1 ? t("1 笔") : t("{n} 笔", { n: s.fills }),
    avg: priceCents(s.vwap),
    mark: s.alerted ? mark : null,
  }));
}

/** 列满了：只列最近的 n 行，汇总四个数也只算这些行。 */
export function cappedNote(n: number, t: TFn): string {
  return t("只列最近的 {n} 行，汇总也只算这些。", { n });
}

/** 没列出来的出手。 */
export function moreStepsText(n: number, t: TFn): string | null {
  if (n <= 0) return null;
  return n === 1 ? t("另有 1 次出手") : t("另有 {n} 次出手", { n });
}

export interface SummaryItem {
  key: "orders" | "hitRate" | "avg" | "multi";
  label: string;
  value: string;
  /** 跟在数后面的小字。 */
  note: string | null;
}

/**
 * 汇总行的四个数，都由列出来的行算（lib/orders/walletOrders.ts 的 summarizeWalletOrders）。有现切的
 * 行时金额和多笔占比是下限，带「≥」。命中率不到 minSamples 张写样本不足，旁边注明并排口径。
 */
export function summaryItems(o: WalletOrders, t: TFn): SummaryItem[] {
  const s = o.summary;
  const ge = s.atLeast ? "≥" : "";
  const hit =
    s.samples >= o.rules.minSamples && s.hitRate != null
      ? t("{p}（{n} 张）", { p: pct(s.hitRate), n: s.samples })
      : t("样本不足（{n} 张）", { n: s.samples });
  return [
    { key: "orders", label: t("出手次数"), value: count(s.orders), note: null },
    {
      key: "hitRate",
      label: t("合单命中率"),
      value: hit,
      note: t("并排口径，不进战绩"),
    },
    {
      key: "avg",
      label: t("平均每次出手"),
      value: s.avgUsd == null ? DASH : `${ge}${usdExact(s.avgUsd)}`,
      note: null,
    },
    {
      key: "multi",
      label: t("多笔合单占比"),
      value: s.multiShare == null ? DASH : `${ge}${pct(s.multiShare)}`,
      note: null,
    },
  ];
}

/** 区块顶部的一句：完整记录从哪一天起（读引擎起点），引擎没记过的怎么切。 */
export function sinceNote(
  since: number | null,
  t: TFn,
  date: (sec: number) => string,
): string {
  // 两句各写成一整条：中英文句间的空格不一样，拼起来会少一个。
  if (since == null) {
    return t(
      "合单引擎现在关着。引擎没记过的大额成交（引擎上线之前、关着或出错的时段）按本站告警现切：只看得到过门槛的成交，只有规模和结算，金额前带「≥」。",
    );
  }
  return t(
    "完整记录从 {date} 起，那一刻合单引擎开始记。引擎没记过的大额成交（引擎上线之前、关着或出错的时段）按本站告警现切：只看得到过门槛的成交，只有规模和结算，金额前带「≥」。",
    { date: date(since) },
  );
}
