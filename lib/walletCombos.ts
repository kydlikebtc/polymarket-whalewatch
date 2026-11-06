import {
  loadWalletComboFills,
  type ComboFillView,
  type ComboResult,
  type LegStatus,
} from "./comboFills";
import { COMBO_KEEP_DAYS, COMBO_MIN_USD } from "./comboRules";
import type { DB } from "./db";

// 钱包档案「这个钱包的组合单」(第二轮 U8,2026-11-06)。**零上游**:读组合单雷达自己
// 收的三张表(combo_fills 留 90 天、combos、combo_legs,lib/comboFills.ts)。雷达只收
// 单笔 ≥ COMBO_MIN_USD 的组合单成交,所以这里是这个钱包的大额组合单,不是它的全部
// 组合单。一个组合单一行(钱包买过两边的分两行):押的哪边、各条腿、收录到的买入和
// 卖出、按它押的那边算的结果。只是展示,不进告警、信号和战绩。

/** 最多读这个钱包多少笔成交(新的在前);再多的只在 fillsCapped 里说一声。 */
export const WALLET_COMBO_FILLS_MAX = 1000;
/** 列表最多几行(按最近一笔成交排)。 */
export const WALLET_COMBOS_LIMIT = 30;
/** 每行最多列几条腿,其余的数一下。 */
export const WALLET_COMBO_LEGS_PREVIEW = 4;

export interface WalletComboLeg {
  question: string;
  outcome: string;
  status: LegStatus;
  slug: string;
  eventSlug: string;
  conditionId: string | null;
}

export interface WalletComboSide {
  fills: number;
  usd: number;
  /** 股数:押的那边赢了每股赔 $1。 */
  size: number;
}

export interface WalletComboRow {
  comboId: string;
  /** 押的哪边:yes = 全中才赔;no = 反过来(不全中就赔);null = 还不知道。 */
  pick: "yes" | "no" | null;
  /** null = 腿还没查到。 */
  legs: WalletComboLeg[] | null;
  /** legs 之外还有几条没列。 */
  moreLegs: number;
  legsTotal: number | null;
  legsResolved: number | null;
  /** 按押的那边算的结果;腿没查到、不知道押哪边、只卖过 = null。 */
  result: ComboResult | null;
  buy: WalletComboSide;
  sell: WalletComboSide;
  /** 收录到的买入的均价(金额 ÷ 股数);没有买入 = null。 */
  avgBuyPrice: number | null;
  /** 腿价乘积(雷达的口径:成交后 30 分钟内查到的全中买单才有)。 */
  legsProduct: number | null;
  firstTs: number;
  lastTs: number;
}

export type WalletComboOutcome = ComboResult | "unknown";

export interface WalletCombos {
  /** 组合单个数(按组合单 × 押的那边算)。 */
  combos: number;
  fills: number;
  buyUsd: number;
  sellUsd: number;
  /** 买入的股数合计:押的那边都赢了能拿的。 */
  buySize: number;
  /** 按行(组合单 × 押的那边)数结果;只卖过、腿没查到或不知道押哪边的算 unknown。 */
  results: Record<WalletComboOutcome, number>;
  rows: WalletComboRow[];
  /** 这个钱包收录的成交里,腿还没查到的笔数。 */
  pendingLegs: number;
  /** 读到 WALLET_COMBO_FILLS_MAX 笔就停了,更早的没算进来。 */
  fillsCapped: boolean;
  firstTs: number | null;
  lastTs: number | null;
  rules: { keepDays: number; collectMinUsd: number; limit: number };
}

const emptySide = (): WalletComboSide => ({ fills: 0, usd: 0, size: 0 });

/** 纯函数:一个钱包的组合单成交(新的在前)→ 档案要的数据。 */
export function buildWalletCombos(
  fills: ComboFillView[],
  opts: { capped?: boolean; limit?: number } = {},
): WalletCombos {
  const limit = opts.limit ?? WALLET_COMBOS_LIMIT;
  const byKey = new Map<string, WalletComboRow>();
  let buyUsd = 0;
  let sellUsd = 0;
  let buySize = 0;
  let pendingLegs = 0;
  let firstTs: number | null = null;
  let lastTs: number | null = null;
  for (const f of fills) {
    if (f.legs == null) pendingLegs++;
    firstTs = firstTs == null ? f.ts : Math.min(firstTs, f.ts);
    lastTs = lastTs == null ? f.ts : Math.max(lastTs, f.ts);
    const key = `${f.comboId}:${f.pick ?? "?"}`;
    let row = byKey.get(key);
    if (!row) {
      const legs = f.legs;
      row = {
        comboId: f.comboId,
        pick: f.pick,
        legs:
          legs == null
            ? null
            : legs.slice(0, WALLET_COMBO_LEGS_PREVIEW).map((l) => ({
                question: l.question,
                outcome: l.outcome,
                status: l.status,
                slug: l.slug,
                eventSlug: l.eventSlug,
                conditionId: l.conditionId,
              })),
        moreLegs:
          legs == null
            ? 0
            : Math.max(0, legs.length - WALLET_COMBO_LEGS_PREVIEW),
        legsTotal: legs == null ? null : legs.length,
        legsResolved: f.legsResolved,
        result: null,
        buy: emptySide(),
        sell: emptySide(),
        avgBuyPrice: null,
        legsProduct: null,
        firstTs: f.ts,
        lastTs: f.ts,
      };
      byKey.set(key, row);
    }
    row.firstTs = Math.min(row.firstTs, f.ts);
    row.lastTs = Math.max(row.lastTs, f.ts);
    const side = f.side === "SELL" ? row.sell : row.buy;
    side.fills++;
    side.usd += f.usd;
    side.size += f.size;
    if (f.side === "SELL") {
      sellUsd += f.usd;
    } else {
      buyUsd += f.usd;
      buySize += f.size;
      // 成交是新的在前:结果和腿价乘积取最新那笔给得出的。
      if (row.result == null && f.result != null) row.result = f.result;
      if (row.legsProduct == null && f.legsProduct != null) {
        row.legsProduct = f.legsProduct;
      }
    }
  }
  const all = [...byKey.values()];
  const results: Record<WalletComboOutcome, number> = {
    open: 0,
    won: 0,
    lost: 0,
    partial: 0,
    unknown: 0,
  };
  for (const r of all) {
    r.avgBuyPrice = r.buy.size > 0 ? r.buy.usd / r.buy.size : null;
    results[r.result ?? "unknown"]++;
  }
  all.sort((a, b) => b.lastTs - a.lastTs || a.comboId.localeCompare(b.comboId));
  return {
    combos: all.length,
    fills: fills.length,
    buyUsd,
    sellUsd,
    buySize,
    results,
    rows: all.slice(0, limit),
    pendingLegs,
    fillsCapped: opts.capped ?? false,
    firstTs,
    lastTs,
    rules: { keepDays: COMBO_KEEP_DAYS, collectMinUsd: COMBO_MIN_USD, limit },
  };
}

/** 读库:钱包档案的「这个钱包的组合单」。 */
export function loadWalletCombos(db: DB, wallet: string): WalletCombos {
  const fills = loadWalletComboFills(db, wallet, WALLET_COMBO_FILLS_MAX + 1);
  const capped = fills.length > WALLET_COMBO_FILLS_MAX;
  return buildWalletCombos(
    capped ? fills.slice(0, WALLET_COMBO_FILLS_MAX) : fills,
    { capped },
  );
}
