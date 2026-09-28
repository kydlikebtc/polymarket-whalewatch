import type { MarketMeta } from "./gamma";

// 结算判定 —— runFollowCycle 结算段的纯逻辑,从循环体里抽出来才测得动。
//
// 背景(2026-09-28):cs2-eye-k271(BO3)巨鲸档仓位在市场 09-26 14:45 链上终局、
// gamma 与本地缓存都已 closed + 终局价、同市场早期赢家档当日 15:32 已结算的
// 情况下仍永久 open;公开数据集里同类滞留还有十余笔(08-27 起)。结算循环里
// `exit == null` 与 `!m` 两处 continue 完全静默,线上日志推不出任何原因 ——
// 排查只能靠猜。这里把每一种「没结算」都变成可枚举的判定,并给 outcome_index
// 不可用的行一条按 outcome 名兜底的路。
//
// 三类结果:
//   settle —— 该结算且能结算(exit 已定,via 标明是按 index 还是按名兜底);
//   hold   —— 正常等待:meta 缺失(不知道就不结算)/ 市场未 closed / UMA 争议中;
//   stuck  —— 市场已终局却结算不了:outcome_index 不可用且按名也对不上,或该
//             位 outcomePrices 不是有限数。每轮重试,但必须在日志里点名。
//
// 纪律不变的部分:
//   - umaDisputed 严格 === true 才算争议,null(未知)照常结算(fail-open,与
//     lib/gamma isSettled / alertOutcomes 同一条线);
//   - index 可用时一律按 index 结算,哪怕它与 outcome 名指向不同下标 —— 不改
//     既有语义,只在 note 里把不一致说出来;
//   - 按名兜底只在 index 不可用(NULL / 非整数 / 越界)时启用,匹配忽略首尾空白。

export interface SettlementRow {
  id: number;
  condition_id: string;
  outcome: string | null;
  outcome_index: number | null;
}

export type SettlementVerdict =
  | {
      kind: "settle";
      exit: number;
      index: number;
      via: "index" | "outcome_name";
      /** 兜底 / 不一致的说明,调用方原样进日志;正常路径无此字段。 */
      note?: string;
    }
  | { kind: "hold"; reason: "meta_missing" | "market_open" | "uma_disputed" }
  | {
      kind: "stuck";
      reason: "outcome_index_unusable" | "price_unusable";
      detail: string;
    };

function findOutcomeIndex(outcomes: string[], outcome: string | null): number {
  if (outcome == null) return -1;
  const want = outcome.trim();
  if (want === "") return -1;
  return outcomes.findIndex((o) => String(o).trim() === want);
}

export function resolveSettlementExit(
  row: SettlementRow,
  meta: MarketMeta | null | undefined,
): SettlementVerdict {
  if (!meta) return { kind: "hold", reason: "meta_missing" };
  if (!meta.closed) return { kind: "hold", reason: "market_open" };
  if (meta.umaDisputed === true)
    return { kind: "hold", reason: "uma_disputed" };
  const prices = Array.isArray(meta.outcomePrices) ? meta.outcomePrices : [];
  const outcomes = Array.isArray(meta.outcomes) ? meta.outcomes : [];
  const idx = row.outcome_index;
  const idxUsable =
    typeof idx === "number" &&
    Number.isInteger(idx) &&
    idx >= 0 &&
    idx < prices.length;
  const nameIdx = findOutcomeIndex(outcomes, row.outcome);
  if (idxUsable) {
    const exit = prices[idx];
    if (exit == null || !Number.isFinite(exit)) {
      return {
        kind: "stuck",
        reason: "price_unusable",
        detail: `outcomePrices[${idx}]=${String(exit)}(outcomePrices=${JSON.stringify(prices)})`,
      };
    }
    if (nameIdx >= 0 && nameIdx !== idx) {
      return {
        kind: "settle",
        exit,
        index: idx,
        via: "index",
        note:
          `outcome 名「${row.outcome}」在 gamma outcomes 中是 index ${nameIdx},` +
          `与 outcome_index=${idx} 不一致,按 index 结算`,
      };
    }
    return { kind: "settle", exit, index: idx, via: "index" };
  }
  if (nameIdx < 0) {
    return {
      kind: "stuck",
      reason: "outcome_index_unusable",
      detail:
        `outcome_index=${String(idx)} 不可用(outcomePrices 长度 ${prices.length}),` +
        `且 outcome=「${row.outcome ?? ""}」在 gamma outcomes=${JSON.stringify(outcomes)} 中找不到`,
    };
  }
  const exit = prices[nameIdx];
  if (exit == null || !Number.isFinite(exit)) {
    return {
      kind: "stuck",
      reason: "price_unusable",
      detail:
        `outcome_index=${String(idx)} 不可用,按 outcome 名定位到 index ${nameIdx},` +
        `但 outcomePrices[${nameIdx}]=${String(exit)}`,
    };
  }
  return {
    kind: "settle",
    exit,
    index: nameIdx,
    via: "outcome_name",
    note:
      `outcome_index=${String(idx)} 不可用,按 outcome 名「${row.outcome}」` +
      `定位到 gamma outcomes index ${nameIdx}`,
  };
}

/** 一轮里「该结算却结算不了」的仓,进汇总日志与 FollowCycleResult.stuck。 */
export interface SettlementStall {
  id: number;
  conditionId: string;
  outcome: string | null;
  outcomeIndex: number | null;
  reason: "outcome_index_unusable" | "price_unusable";
  detail: string;
}

/** 每组最多点名这么多仓;超出用 +N 收口 —— 一轮一行,不刷屏。 */
const MAX_LISTED = 8;
const AUDIT_HINT = "逐仓核查:npx tsx scripts/settle-audit.ts";

const cidPrefix = (cid: string): string =>
  cid.length > 12 ? `${cid.slice(0, 12)}…` : cid;

function listIds<T extends { id: number }>(
  rows: T[],
  render: (r: T) => string,
): string {
  const shown = rows.slice(0, MAX_LISTED).map(render);
  const more = rows.length - shown.length;
  return `[${shown.join(", ")}${more > 0 ? `, +${more}` : ""}]`;
}

/**
 * 结算滞留汇总行(closed 市场仍 open 的仓)。null = 本轮无滞留,不打。
 * 按原因分组,每仓列 id / cid 前缀 / index / outcome;每组附第一仓的 detail,
 * 足够运营者直接 `SELECT … WHERE id = ?` 去看那一行。
 */
export function formatSettlementStallLine(
  stalls: SettlementStall[],
): string | null {
  if (stalls.length === 0) return null;
  const byReason = new Map<string, SettlementStall[]>();
  for (const s of stalls) {
    const arr = byReason.get(s.reason) ?? [];
    arr.push(s);
    byReason.set(s.reason, arr);
  }
  const groups = [...byReason.entries()].map(([reason, rows]) => {
    const ids = listIds(
      rows,
      (r) =>
        `#${r.id} ${cidPrefix(r.conditionId)} idx=${String(r.outcomeIndex)} outcome=${r.outcome ?? ""}`,
    );
    return `${reason}(${rows.length})=${ids} detail: ${rows[0].detail}`;
  });
  return (
    `[follow] 结算滞留 · ${stalls.length} 仓所在市场已终局却未能平仓(每轮重试): ` +
    `${groups.join("; ")} · ${AUDIT_HINT}`
  );
}

/**
 * meta 缺失汇总行:gamma 两遍扫描(open + closed=true)都没有这个市场,本轮无法
 * 判定。偶发 = 上游抖动,下轮自愈;持续出现 = gamma 根本没有这个市场(实测:
 * 「A AND B」组合盘的 conditionId 形如 0x…0000000000,永远查不到),需要人工处置。
 */
export function formatMetaMissingLine(
  rows: { id: number; conditionId: string }[],
): string | null {
  if (rows.length === 0) return null;
  return (
    `[follow] meta 缺失 · ${rows.length} 仓本轮无法判定结算(gamma 两遍扫描都未返回;` +
    `持续出现多半是 gamma 没有这个市场,如组合盘): ` +
    `${listIds(rows, (r) => `#${r.id} ${cidPrefix(r.conditionId)}`)} · ${AUDIT_HINT}`
  );
}
