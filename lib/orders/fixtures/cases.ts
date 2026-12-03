import { dedupKey } from "../../trades";
import type { Trade } from "../../types";
import { DEC03_FEED, fakeTxHash, fakeWallet } from "./dec03";

// 12 月 3 日样本里五个钱包案例的完整成交（拆单聚合脑暴时按钱包读到的，吃单和挂单都在）。合单引擎
// （S10）和之后的点名补读（S15）共用。
//
// 钱包和 dec03.ts 里的同一个假地址：A 是 W05，B 和 D 是 W04，C 是 W03，E 是 W22。交易哈希：这一笔也在
// dec03 的成交流里（1 万美元以上的吃单）就用那一行的假哈希（dN 是第 N 行），这样两份夹具合在一起时
// 去重键对得上；其余的从 101 起编（cN）。成交时间、代币、方向、份额、价格原样；市场、结果和标题取
// dec03 里同一个代币的那一行。
//
// 成交流（/v2/trades，taker_only 为真）只给吃单成交，所以合单引擎只吃 T 行；M 行是挂单成交，
// 留给点名补读。

// 案例 | 成交时间 | 钱包 | 代币 | 方向 | 份额 | 价格 | T 吃单 / M 挂单 | 交易哈希
const ROWS = `
A|1796264212|W05|61872865|BUY|18090.09|0.57|T|d31
A|1796264212|W05|61872865|BUY|241441.19|0.57|T|d30
A|1796264242|W05|61872865|BUY|22900.21|0.57|T|d32
A|1796264254|W05|61872865|BUY|8.744187|0.5700000469|M|c101
A|1796264254|W05|61872865|BUY|172492.67|0.57|T|d33
A|1796264254|W05|61872865|BUY|3.093024|0.5700001035|M|c102
A|1796264254|W05|61872865|BUY|151.209303|0.5700000019|M|c103
A|1796264257|W05|61872865|BUY|565.255814|0.57|M|c104
A|1796264257|W05|61872865|BUY|22.581396|0.5700000124|M|c105
A|1796264260|W05|61872865|BUY|565.255814|0.57|M|c106
A|1796264260|W05|61872865|BUY|151.209303|0.5700000019|M|c107
A|1796264260|W05|61872865|BUY|151.209303|0.5700000019|M|c108
A|1796264260|W05|61872865|BUY|2.325582|0.5700001118|M|c109
A|1796264260|W05|61872865|BUY|565.255814|0.57|M|c110
A|1796264262|W05|61872865|BUY|107.976745|0.5700000032|M|c111
A|1796264262|W05|61872865|BUY|565.255814|0.57|M|c112
A|1796264262|W05|61872865|BUY|3.302326|0.5700000545|M|c113
A|1796264262|W05|61872865|BUY|49.0|0.57|M|c114
A|1796264266|W05|61872865|BUY|151.209303|0.5700000019|M|c115
A|1796264266|W05|61872865|BUY|151.209303|0.5700000019|M|c116
A|1796264284|W05|61872865|BUY|14.744187|0.5700000278|M|c117
B|1796263801|W04|45584620|BUY|33771.54|0.4399854907|T|d22
B|1796263804|W04|45584620|BUY|32572.4|0.44|T|d23
B|1796263807|W04|45584620|BUY|7220.0|0.44|T|c118
B|1796263848|W04|45584620|BUY|26623.11|0.44|T|d25
B|1796263855|W04|45584620|BUY|639.0|0.44|T|c119
B|1796263860|W04|45584620|BUY|295.47|0.44|T|c120
B|1796263884|W04|45584620|BUY|35049.0|0.45|T|d26
B|1796263902|W04|45584620|BUY|32495.0|0.45|T|d27
B|1796263920|W04|45584620|BUY|5381.0|0.45|T|c121
B|1796263986|W04|45584620|BUY|27.0|0.45|T|c122
C|1796261017|W03|63645462|BUY|78000.0|0.75|T|d3
C|1796261188|W03|63645462|BUY|12000.0|0.75|T|c123
C|1796261242|W03|63645462|BUY|316.65|0.75|T|c124
C|1796261320|W03|63645462|BUY|4.0|0.75|M|c125
C|1796261892|W03|63645462|BUY|26.66|0.75|M|c126
C|1796261970|W03|63645462|BUY|4.8|0.75|M|c127
C|1796262001|W03|63645462|BUY|4.0|0.75|M|c128
C|1796262117|W03|63645462|BUY|11.44|0.75|M|c129
C|1796262124|W03|63645462|BUY|25.0|0.75|M|c130
C|1796262526|W03|63645462|BUY|8.0|0.75|M|c131
C|1796262568|W03|63645462|BUY|86290.57|0.76|T|d10
C|1796262568|W03|63645462|BUY|102709.43|0.76|T|d9
C|1796262568|W03|63645462|BUY|20.0|0.75|M|c132
C|1796262570|W03|63645462|BUY|16.0|0.75|M|c133
C|1796262570|W03|63645462|BUY|10.48|0.75|M|c134
C|1796262693|W03|63645462|BUY|63.8|0.75|M|c135
D|1796262067|W04|95540969|BUY|32971.0|0.46|T|d5
D|1796262067|W04|10660804|BUY|32958.4|0.42|T|d4
D|1796262087|W04|95540969|BUY|19645.0|0.46|T|c136
D|1796262087|W04|10660804|BUY|32703.4|0.42|T|d6
D|1796262090|W04|10660804|BUY|15.0|0.42|T|c137
D|1796262130|W04|10660804|BUY|30802.0|0.42|T|d7
E|1796265775|W22|71886346|BUY|48.26087|0.9770000002|M|c138
E|1796265817|W22|71886346|BUY|300.0|0.966|T|c139
E|1796265843|W22|71886346|BUY|347.06|0.969|T|c140
E|1796265856|W22|71886346|BUY|40256.96|0.97|T|d47
E|1796265868|W22|71886346|BUY|39990.81|0.972|T|d48
`;

export type CaseId = "A" | "B" | "C" | "D" | "E";

/** 一笔案例成交：成交本身，加上它是不是吃单成交。 */
export type CaseFill = Trade & { taker: boolean };

function parse(text: string): Record<CaseId, CaseFill[]> {
  const out: Record<CaseId, CaseFill[]> = { A: [], B: [], C: [], D: [], E: [] };
  for (const [i, line] of text.trim().split("\n").entries()) {
    const [id, ts, w, asset, side, size, price, kind, ref] = line.split("|");
    const ref0 = DEC03_FEED.find((t) => t.asset === asset);
    if (
      !(id in out) ||
      (side !== "BUY" && side !== "SELL") ||
      (kind !== "T" && kind !== "M") ||
      !ref0 ||
      !/^[dc]\d+$/.test(ref ?? "")
    ) {
      throw new Error(`cases fixture: bad row ${i + 1}: ${line}`);
    }
    const n = Number(ref.slice(1));
    const tx = ref.startsWith("d")
      ? DEC03_FEED[n - 1].transactionHash
      : fakeTxHash(n);
    out[id as CaseId].push({
      proxyWallet: fakeWallet(Number(w.slice(1))),
      side,
      asset,
      conditionId: ref0.conditionId,
      size: Number(size),
      price: Number(price),
      timestamp: Number(ts),
      title: ref0.title,
      slug: "",
      eventSlug: "",
      outcome: ref0.outcome,
      outcomeIndex: ref0.outcomeIndex,
      transactionHash: tx,
      taker: kind === "T",
    });
  }
  return out;
}

/** 五个案例各自的全部成交，按成交时间排列。 */
export const CASE_FILLS: Readonly<Record<CaseId, readonly CaseFill[]>> =
  parse(ROWS);

const asTrade = ({ taker: _taker, ...t }: CaseFill): Trade => t;

/** 五个案例的吃单成交（成交流里看得到的那些）。 */
export const CASE_TAKER_FEED: readonly Trade[] = (
  Object.values(CASE_FILLS) as CaseFill[][]
)
  .flat()
  .filter((f) => f.taker)
  .map(asTrade);

/**
 * 整份夹具：dec03 的成交流（1 万美元以上），加上五个案例里成交流也会给的吃单成交（包括 1 万美元
 * 以下的），按去重键去掉重复，按成交时间排列。合单引擎的验收跑的就是这一份。
 */
export const DEC03_ENGINE_FEED: readonly Trade[] = (() => {
  const seen = new Set<string>();
  const out: Trade[] = [];
  for (const t of [...DEC03_FEED, ...CASE_TAKER_FEED]) {
    const k = dedupKey(t);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(t);
  }
  return out.sort((a, b) => a.timestamp - b.timestamp);
})();

/**
 * 开发文档「夹具」一节写下的预期（抓取下限 2,000 美元、间隔 120 秒、门槛 1 万美元、价格上限 95¢）。
 * 金额按美元，验收时四舍五入到整数比较。
 */
export const CASE_EXPECTED = {
  /** 一张 4 笔的合单，42 秒，454,924 份，均价 57¢；第一轮看到的是同一秒的 2 笔，$147,933。 */
  A: {
    usd: 259_307,
    fills: 4,
    shares: 454_924,
    durationSec: 42,
    firstUsd: 147_933,
  },
  /** 一张 7 笔的合单（2,000 美元以上的吃单），119 秒。 */
  B: { usd: 76_898, fills: 7, durationSec: 119 },
  /** 一条链上的三张合单，链累计 $211,140，均价 75.7¢。 */
  C: { orders: [58_500, 9_000, 143_640], chainUsd: 211_140, chainVwap: 0.757 },
  /** 两个代币上各一张合单，互不合并。 */
  D: { orders: { "10660804": 40_515, "95540969": 24_203 } },
  /** 都在 95¢ 以上：没有合单，也没有账本行。 */
  E: { orders: 0 },
} as const;
