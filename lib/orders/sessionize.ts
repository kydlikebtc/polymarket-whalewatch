// 合单的归并规则：同一钱包、同一结果代币、同一方向的成交，按成交时间排好，一笔和上一笔
// 相差不超过 gapSec、离这张的首笔不超过 maxSpanSec，就并进当前这张，否则开下一张。同一秒
// 的成交一定在同一张里。纯函数：账本回放（S6）、成交间隔的实测（S7）和合单引擎（S10）
// 用的是同一套归并。

export interface SessionFill {
  wallet: string; // 钱包地址，大小写不论
  asset: string; // 结果代币
  side: "BUY" | "SELL";
  ts: number; // 成交时间（unix 秒）
}

export interface SessionizeOpts {
  /** 相邻两笔最多相差多少秒，刚好等于也算同一张。 */
  gapSec: number;
  /** 从首笔起最多多少秒，刚好等于也算同一张；再往后的成交开下一张。 */
  maxSpanSec: number;
}

export interface Session<F extends SessionFill> {
  /** 归并键：小写的钱包、代币、方向。 */
  key: string;
  /** 这张合单的成交，按成交时间排列；同一秒的保持输入里的先后。 */
  fills: F[];
  firstTs: number;
  lastTs: number;
}

/** 归并键。钱包转小写，和逐笔路径同轮合计的分组键一致。 */
export const orderKey = (f: Pick<SessionFill, "wallet" | "asset" | "side">) =>
  `${f.wallet.toLowerCase()}:${f.asset}:${f.side}`;

/**
 * 把成交切成合单。输入的顺序不论；成交时间不是有限数的成交不进任何一张。
 * 输出按首笔时间排列，同一秒开张的按归并键排，结果和输入顺序无关。
 */
export function sessionize<F extends SessionFill>(
  fills: readonly F[],
  opts: SessionizeOpts,
): Session<F>[] {
  const byKey = new Map<string, F[]>();
  for (const f of fills) {
    if (!Number.isFinite(f.ts)) continue;
    const k = orderKey(f);
    const list = byKey.get(k);
    if (list) list.push(f);
    else byKey.set(k, [f]);
  }
  const out: Session<F>[] = [];
  for (const [key, list] of byKey) {
    // Array.prototype.sort 是稳定排序：同一秒的成交保持输入里的先后。
    list.sort((a, b) => a.ts - b.ts);
    let cur: Session<F> | null = null;
    for (const f of list) {
      if (
        cur != null &&
        (f.ts === cur.lastTs ||
          (f.ts - cur.lastTs <= opts.gapSec &&
            f.ts - cur.firstTs <= opts.maxSpanSec))
      ) {
        cur.fills.push(f);
        cur.lastTs = f.ts;
        continue;
      }
      cur = { key, fills: [f], firstTs: f.ts, lastTs: f.ts };
      out.push(cur);
    }
  }
  out.sort((a, b) =>
    a.firstTs !== b.firstTs
      ? a.firstTs - b.firstTs
      : a.key < b.key
        ? -1
        : a.key > b.key
          ? 1
          : 0,
  );
  return out;
}
