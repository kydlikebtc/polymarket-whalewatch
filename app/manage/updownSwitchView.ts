import { DURATIONS, marketTypeKey } from "../../lib/updown/slugs";
import type { Duration } from "../../lib/updown/types";

// /manage 涨跌模拟「策略开关」矩阵的纯逻辑(与渲染分开,才测得动 —— updownSessionView 同一纪律)。
// 一条策略 = 币种 × 周期,键 = slugs.marketTypeKey(`btc_5m`);设置里只存关掉的键(disabledKeys),[] = 全开。
// 矩阵的行跟着币种输入框走(parseCoinsText),保存时发 disabledKeysFor(币种, 草稿里关掉的键)。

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
  /** true = 启用(不在 disabledKeys 里)。 */
  on: boolean;
}

export interface SwitchRow {
  coin: string;
  cells: SwitchCell[];
}

/** 矩阵:行 = 币种(输入顺序),列 = 5m / 15m;不在 disabledKeys 里的格开着,所以新加的币默认启用。 */
export function switchMatrix(
  coins: readonly string[],
  disabledKeys: readonly string[],
): SwitchRow[] {
  const off = new Set(disabledKeys);
  return coins.map((coin) => ({
    coin,
    cells: DURATIONS.map((duration) => {
      const key = marketTypeKey(coin, duration);
      return { duration, key, on: !off.has(key) };
    }),
  }));
}

/** 一格开 / 关之后的 disabledKeys(新数组,不改入参):关 = 加键,开 = 去键,重复操作幂等。 */
export function toggleSwitch(
  disabledKeys: readonly string[],
  key: string,
  on: boolean,
): string[] {
  if (on) return disabledKeys.filter((k) => k !== key);
  return disabledKeys.includes(key) ? [...disabledKeys] : [...disabledKeys, key];
}

/** 一行(一个币的 5m + 15m)全开 / 全关,别的币不动。 */
export function setCoinSwitches(
  disabledKeys: readonly string[],
  coin: string,
  on: boolean,
): string[] {
  return DURATIONS.reduce<string[]>(
    (keys, d) => toggleSwitch(keys, marketTypeKey(coin, d), on),
    [...disabledKeys],
  );
}

/**
 * 保存时发出去的 disabledKeys:只留还在币种列表里的币的键(币种删掉,它的键随之丢掉),按 coins × [5m, 15m]
 * 排序、去重 —— 与服务端 settings 归一化的结果一致。
 */
export function disabledKeysFor(
  coins: readonly string[],
  disabledKeys: readonly string[],
): string[] {
  return switchMatrix(coins, disabledKeys)
    .flatMap((r) => r.cells)
    .filter((c) => !c.on)
    .map((c) => c.key);
}

/** 矩阵标题旁的「已关闭 off / 共 total 条」:只数币种列表里的,共 = 币种数 × 2。 */
export function switchSummary(
  coins: readonly string[],
  disabledKeys: readonly string[],
): { off: number; total: number } {
  return {
    off: disabledKeysFor(coins, disabledKeys).length,
    total: coins.length * DURATIONS.length,
  };
}
