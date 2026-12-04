// 「加码」的档位和「要不要再通知一次」的判断。逐笔路径（冷却期内补发的加码）和之后的
// 合单引擎共用这一个函数，两边对同一笔累计给出同一个结论。

// 档位：2.5 万、5 万、10 万、25 万、50 万、100 万美元，再往上每翻一倍算一档。
export const DEFAULT_TIERS_USD: readonly number[] = [
  25_000, 50_000, 100_000, 250_000, 500_000, 1_000_000,
];

// 跨档之外的第二条路：累计翻倍，并且至少多出这么多。
export const ADD_DOUBLE_MIN_USD = 25_000;
// 不管走哪条路，累计都至少要比读者已知的金额多出 25%。
export const ADD_MIN_RATIO = 1.25;

/**
 * 金额落在第几档：低于第一档是 0，到第一档是 1，依次往上；过了最后一档之后，
 * 每翻一倍再加一档（100 万是 6，200 万是 7，400 万是 8）。
 * 非正数和非有限值一律算 0 档。
 */
export function tierOf(
  usd: number,
  tiers: readonly number[] = DEFAULT_TIERS_USD,
): number {
  if (!Number.isFinite(usd) || usd <= 0 || tiers.length === 0) return 0;
  let tier = 0;
  while (tier < tiers.length && usd >= tiers[tier]) tier++;
  if (tier < tiers.length) return tier;
  let top = tiers[tiers.length - 1];
  while (usd >= top * 2) {
    top *= 2;
    tier++;
  }
  return tier;
}

/**
 * 第几档的门槛金额（tierOf 的反过来）：1 档是第一个档位，过了最后一档之后每档翻一倍。
 * 0 档（还没到第一档）和不是正整数的编号没有门槛，返回 null。
 */
export function tierUsdOf(
  tier: number,
  tiers: readonly number[] = DEFAULT_TIERS_USD,
): number | null {
  if (!Number.isInteger(tier) || tier <= 0 || tiers.length === 0) return null;
  if (tier <= tiers.length) return tiers[tier - 1];
  return tiers[tiers.length - 1] * 2 ** (tier - tiers.length);
}

/**
 * 读者上次收到通知时的累计是 known，现在累计到 cum，要不要再通知一次：
 *
 *   cum >= 1.25 × known
 *   并且（跨过了下一档，或者 cum >= 2 × known 且多出至少 2.5 万美元）
 */
export function shouldNotifyAdd(
  known: number,
  cum: number,
  tiers: readonly number[] = DEFAULT_TIERS_USD,
): boolean {
  if (!(cum >= ADD_MIN_RATIO * known)) return false;
  if (tierOf(cum, tiers) > tierOf(known, tiers)) return true;
  return cum >= 2 * known && cum - known >= ADD_DOUBLE_MIN_USD;
}

export interface LedgerStep {
  ts: number; // 成交时间（unix 秒）
  usd: number; // 这一行的金额
}

/**
 * 逐笔路径没有记录哪些行推送过，读者已知的金额只能按规则推算：按成交时间重放同键的
 * 账本行，同一秒的行并成一步，第一步的金额算读者已知；之后每一步累计一次，
 * shouldNotifyAdd 成立就把已知推进到当时的累计。
 *
 * 返回推算出的已知金额和账本的累计；没有行时返回 null（调用方据此不发加码）。
 * 冷却过后重新推送的成交不会被算成已知，所以偶尔会多补一条，这是已知的取舍：
 * 消息里的金额都直接取自账本，不受推算影响。
 */
export function replayKnownUsd(
  rows: readonly LedgerStep[],
  tiers: readonly number[] = DEFAULT_TIERS_USD,
): { known: number; cum: number } | null {
  const valid = rows.filter(
    (r) => Number.isFinite(r.ts) && Number.isFinite(r.usd),
  );
  if (valid.length === 0) return null;
  const sorted = [...valid].sort((a, b) => a.ts - b.ts);
  const steps: number[] = [];
  let lastTs: number | null = null;
  for (const r of sorted) {
    if (r.ts === lastTs) steps[steps.length - 1] += r.usd;
    else {
      steps.push(r.usd);
      lastTs = r.ts;
    }
  }
  let known = steps[0];
  let cum = steps[0];
  for (let i = 1; i < steps.length; i++) {
    cum += steps[i];
    if (shouldNotifyAdd(known, cum, tiers)) known = cum;
  }
  return { known, cum };
}
