import { DURATIONS, marketTypeKey } from "../../lib/updown/slugs";
import type { Duration } from "../../lib/updown/types";

// /manage 涨跌模拟「策略开关」矩阵的纯逻辑(与渲染分开,才测得动 —— updownSessionView 同一纪律)。
// 一条策略 = 币种 × 周期,键 = slugs.marketTypeKey(`btc_5m`)。每格两个互相独立的开关,设置里各存一组
// 「关掉的键」:录制 → disabledKeys,露出 → hiddenKeys;[] = 全开 / 全露出。除 switchMatrix 外,下面的函数
// 都对「一组关掉的键」通用,两组各调各的。矩阵的行跟着币种输入框走(parseCoinsText),保存时每组发
// offKeysFor(币种, 草稿里那组键)。

/** 币种输入框 → 币种列表:按逗号 / 空白切分、去空白、小写、去重;保存与矩阵的行用同一份。 */
export function parseCoinsText(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.split(/[\s,]+/)) {
    const c = raw.trim().toLowerCase();
    if (c && !out.includes(c)) out.push(c);
  }
  return out;
}

export interface SwitchCell {
  duration: Duration;
  key: string;
  /** true = 录制(不在 disabledKeys 里)。 */
  recording: boolean;
  /** true = 对公众露出(不在 hiddenKeys 里)。 */
  visible: boolean;
}

export interface SwitchRow {
  coin: string;
  cells: SwitchCell[];
}

/** 矩阵:行 = 币种(输入顺序),列 = 5m / 15m;不在对应那组键里的开关开着,所以新加的币两个开关都默认开。 */
export function switchMatrix(
  coins: readonly string[],
  disabledKeys: readonly string[],
  hiddenKeys: readonly string[],
): SwitchRow[] {
  const off = new Set(disabledKeys);
  const hidden = new Set(hiddenKeys);
  return coins.map((coin) => ({
    coin,
    cells: DURATIONS.map((duration) => {
      const key = marketTypeKey(coin, duration);
      return { duration, key, recording: !off.has(key), visible: !hidden.has(key) };
    }),
  }));
}

/** 一格开 / 关之后的那组键(新数组,不改入参):关 = 加键,开 = 去键,重复操作幂等。 */
export function toggleSwitch(
  offKeys: readonly string[],
  key: string,
  on: boolean,
): string[] {
  if (on) return offKeys.filter((k) => k !== key);
  return offKeys.includes(key) ? [...offKeys] : [...offKeys, key];
}

/** 一行(一个币的 5m + 15m)在这组键上全开 / 全关,别的币不动。 */
export function setCoinSwitches(
  offKeys: readonly string[],
  coin: string,
  on: boolean,
): string[] {
  return DURATIONS.reduce<string[]>(
    (keys, d) => toggleSwitch(keys, marketTypeKey(coin, d), on),
    [...offKeys],
  );
}

/**
 * 保存时发出去的一组键:只留还在币种列表里的币的键(币种删掉,它的键随之丢掉),按 coins × [5m, 15m]
 * 排序、去重 —— 与服务端 settings.normalizeStrategyKeys 的结果一致。
 */
export function offKeysFor(
  coins: readonly string[],
  offKeys: readonly string[],
): string[] {
  const off = new Set(offKeys);
  return coins.flatMap((c) =>
    DURATIONS.map((d) => marketTypeKey(c, d)).filter((k) => off.has(k)),
  );
}

/** 矩阵标题旁的计数:这组键关掉 off 条 / 共 total 条,只数币种列表里的,共 = 币种数 × 2。 */
export function switchSummary(
  coins: readonly string[],
  offKeys: readonly string[],
): { off: number; total: number } {
  return {
    off: offKeysFor(coins, offKeys).length,
    total: coins.length * DURATIONS.length,
  };
}
