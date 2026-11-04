// 「提议落在人多 / 人少的那一边」的纯判定。持仓榜的结算标记(客户端)和个人规则的
// 结算事件(服务端)共用,所以放在 lib 里、什么都不 import。

/** 持仓榜一行里一边的最少字段;行里各边已按人数从多到少排好(smartPositions.compareSides)。 */
export interface SideHeadcount {
  outcomeIndex: 0 | 1;
  walletCount: number;
}

/**
 * 人多的那一边是哪个结果;两边人数一样多时没有「人多的一边」,回 null(不比)。
 * 只有一边有人持仓时,就是那一边。
 */
export function majorSideIndex(
  sides: readonly SideHeadcount[],
): 0 | 1 | null {
  const [top, next] = sides;
  if (top == null) return null;
  if (next != null && next.walletCount >= top.walletCount) return null;
  return top.outcomeIndex;
}
