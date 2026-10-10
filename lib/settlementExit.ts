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
//             位 outcomePrices 不是 [0,1] 内的有限数。保持 open,但必须点名。
//
// 纪律:
//   - umaDisputed 严格 === true 才算争议,null(未知)照常结算(fail-open,与
//     lib/gamma isSettled / alertOutcomes 同一条线);
//   - index 是否可用以 gamma `outcomes` 的长度为界(outcomes 缺失才退到
//     outcomePrices 长度):index 落在 outcomes 内就算可用,该位没有价 → stuck/
//     price_unusable,**不**退到按名兜底 —— outcomePrices 被截短时,按名会在
//     一次性写入上做出一次不可逆的错误结算;
//   - index 可用时一律按 index 结算,哪怕它与 outcome 名指向不同下标 —— 不改
//     既有语义,只在 note 里把不一致说出来;
//   - 按名兜底是对一次性写入的一次放宽(fail-open),边界收得很紧:只在 index
//     不可用(NULL / 非整数 / 越界)时启用;严格等值匹配,只去首尾空白;找不到
//     就进 stuck(fail-closed),绝不模糊匹配;
//   - 结算价必须是 [0,1] 内的有限数:gamma 对 closed 市场给的是赔付比例,越界
//     就是形状坏了,归 price_unusable。

export interface SettlementRow {
  id: number;
  condition_id: string;
  outcome: string | null;
  outcome_index: number | null;
}

export type StuckReason = "outcome_index_unusable" | "price_unusable";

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
  | { kind: "stuck"; reason: StuckReason; detail: string };

/**
 * 「A AND B」组合盘的 conditionId 不是真 CTF 条件(真 conditionId 是 keccak256,
 * 0x + 64 位 hex):2026-09 公开数据集里四笔实测形如 `0x03f2a12b…923b` 后接 28 个
 * 0(共 64 字符),gamma 两遍扫描永远查不到,持仓永远无法经结算循环平仓。
 * 只认这一个特征(末尾一长串 0,真 keccak 出现的概率是 16^-16 量级),**不**要求
 * 完整 hex 形状 —— 单元测试与回放夹具用 "c1" 这类短 id,它们不是组合盘。
 */
export function isSyntheticConditionId(cid: string): boolean {
  return /0{16,}$/.test(cid);
}

const fmtPrices = (prices: unknown[]): string =>
  `[${prices.map(String).join(",")}]`;

function findOutcomeIndex(outcomes: string[], outcome: string | null): number {
  if (outcome == null) return -1;
  const want = outcome.trim();
  if (want === "") return -1;
  return outcomes.findIndex((o) => String(o).trim() === want);
}

/** 该位赔付不可用的原因;null = 可用。 */
function payoutProblem(prices: unknown[], i: number): string | null {
  const p = prices[i];
  if (typeof p !== "number" || !Number.isFinite(p)) {
    return `outcomePrices[${i}]=${String(p)}(outcomePrices=${fmtPrices(prices)})`;
  }
  if (p < 0 || p > 1) {
    return `outcomePrices[${i}]=${p} 不在 [0,1] 内(outcomePrices=${fmtPrices(prices)})`;
  }
  return null;
}

export function resolveSettlementExit(
  row: SettlementRow,
  meta: MarketMeta | null | undefined,
): SettlementVerdict {
  if (!meta) return { kind: "hold", reason: "meta_missing" };
  if (!meta.closed) return { kind: "hold", reason: "market_open" };
  if (meta.umaDisputed === true)
    return { kind: "hold", reason: "uma_disputed" };
  const prices: unknown[] = Array.isArray(meta.outcomePrices)
    ? meta.outcomePrices
    : [];
  const outcomes = Array.isArray(meta.outcomes) ? meta.outcomes : [];
  if (prices.length === 0) {
    return {
      kind: "stuck",
      reason: "price_unusable",
      detail: `gamma outcomePrices 为空(outcomes=${JSON.stringify(outcomes)})`,
    };
  }
  const bound = outcomes.length > 0 ? outcomes.length : prices.length;
  const idx = row.outcome_index;
  const idxUsable =
    typeof idx === "number" && Number.isInteger(idx) && idx >= 0 && idx < bound;
  const nameIdx = findOutcomeIndex(outcomes, row.outcome);
  if (idxUsable) {
    const problem = payoutProblem(prices, idx);
    if (problem)
      return { kind: "stuck", reason: "price_unusable", detail: problem };
    const exit = prices[idx] as number;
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
        `outcome_index=${String(idx)} 不可用(gamma outcomes 长度 ${outcomes.length}` +
        `,outcomePrices 长度 ${prices.length}),且 outcome=「${row.outcome ?? ""}」` +
        `在 gamma outcomes=${JSON.stringify(outcomes)} 中找不到`,
    };
  }
  const problem = payoutProblem(prices, nameIdx);
  if (problem) {
    return {
      kind: "stuck",
      reason: "price_unusable",
      detail: `outcome_index=${String(idx)} 不可用,按 outcome 名定位到 index ${nameIdx},但 ${problem}`,
    };
  }
  return {
    kind: "settle",
    exit: prices[nameIdx] as number,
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
  reason: StuckReason;
  detail: string;
}

/** 每组最多点名这么多仓;超出用 +N 收口 —— 一轮一行,不刷屏。 */
const MAX_LISTED = 8;
const AUDIT_HINT = "逐仓核查:npx tsx scripts/settle-audit.ts";
/**
 * closed 市场的缓存行永不刷新(lib/gamma getMarketMeta),所以 price_unusable
 * 不会自愈 —— 「每轮重试」只是重读同一份坏缓存。处置办法必须写在日志里。
 */
export const PRICE_UNUSABLE_REMEDY =
  "closed 行缓存永不刷新,处置:DELETE FROM market_meta WHERE condition_id = '<cid>',下一轮自动重拉";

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
  const byReason = new Map<StuckReason, SettlementStall[]>();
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
    const remedy =
      reason === "price_unusable" ? ` · ${PRICE_UNUSABLE_REMEDY}` : "";
    return `${reason}(${rows.length})=${ids} detail: ${rows[0].detail}${remedy}`;
  });
  return (
    `[follow] 结算滞留 · ${stalls.length} 仓所在市场已终局却未能平仓: ` +
    `${groups.join("; ")} · ${AUDIT_HINT}`
  );
}

/**
 * meta 缺失汇总行:gamma 两遍扫描(open + closed=true)都没有这个市场,本轮无法
 * 判定。偶发 = 上游抖动,下轮自愈;持续出现要么是 gamma 真的没有这个市场,要么
 * 是 conditionId 本身不对 —— 组合盘另有 formatSyntheticLine,不进这里。
 */
export function formatMetaMissingLine(
  rows: { id: number; conditionId: string }[],
): string | null {
  if (rows.length === 0) return null;
  return (
    `[follow] meta 缺失 · ${rows.length} 仓本轮无法判定结算(gamma 两遍扫描都未返回;` +
    `偶发是上游抖动,持续出现需核查 conditionId): ` +
    `${listIds(rows, (r) => `#${r.id} ${cidPrefix(r.conditionId)}`)} · ${AUDIT_HINT}`
  );
}

/**
 * 组合盘存量仓汇总行:这些仓永远结算不了,是待人工处置的存量,不是故障信号。
 * 调用方用 createLogThrottle 限到每小时一行(集合变化时立刻再打一行)。
 */
export function formatSyntheticLine(
  rows: { id: number; conditionId: string }[],
): string | null {
  if (rows.length === 0) return null;
  return (
    `[follow] 组合盘仓位 · ${rows.length} 仓的 conditionId 形如 0x…000(「A AND B」组合盘),` +
    `gamma 永远无此市场,无法经结算循环平仓;开仓侧已拦截新候选,存量需人工处置` +
    `(核对 polymarket 结果后手动结算或删除): ` +
    `${listIds(rows, (r) => `#${r.id} ${cidPrefix(r.conditionId)}`)} · ${AUDIT_HINT}`
  );
}

/**
 * 日志限流:同一个 key 每 intervalSec 最多放行一次,key 变了立刻放行。
 * 给「持续存在、每轮都会碰到」的状态用,避免一个永久条件每 5 分钟刷一行。
 */
export function createLogThrottle(intervalSec: number) {
  let lastKey = "";
  let lastTs = Number.NEGATIVE_INFINITY;
  return {
    shouldLog(key: string, nowSec: number): boolean {
      if (key !== lastKey || nowSec - lastTs >= intervalSec) {
        lastKey = key;
        lastTs = nowSec;
        return true;
      }
      return false;
    },
    reset(): void {
      lastKey = "";
      lastTs = Number.NEGATIVE_INFINITY;
    },
  };
}
