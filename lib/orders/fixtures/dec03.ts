import { DEFAULT_CONDITIONS } from "../../alertConditions";
import type { Trade } from "../../types";

// 12 月 3 日的样本：拆单聚合脑暴时从 /v2/trades 读到的一段 85 分钟的成交流，48 笔 1 万美元
// 以上的吃单成交，按成交时间排列。拆单聚合的几个改动共用这份夹具。
//
// 钱包地址和交易哈希换成了假值：同一个钱包始终是同一个假地址（W01 到 W22，按首次出现的
// 先后编号），交易哈希按行号编。成交时间、代币、市场、方向、份额、价格、结果和标题是原样；
// 代币和市场的编号是样本里截短的前缀，标题截在 45 个字符。

/** 第 n 个假钱包：0x 加 40 位十六进制，前缀 fa4e。 */
export const fakeWallet = (n: number): string =>
  `0xfa4e${String(n).padStart(36, "0")}`;

/** 第 n 个假交易哈希：0x 加 64 位十六进制，前缀 fa4e。 */
export const fakeTxHash = (n: number): string =>
  `0xfa4e${String(n).padStart(60, "0")}`;

// 成交时间 | 钱包 | 代币 | 市场 | 方向 | 份额 | 价格 | 结果 | 结果序号 | 标题
const FEED = `
1796260759|W01|72889729|0xbf1f376a|BUY|39423.4|0.52|Under|1|Raptors vs. Spurs: O/U 214.5
1796260947|W02|82132419|0xa258bb90|BUY|27868.9|0.49|Mavericks|0|Spread: Mavericks (-3.5)
1796261017|W03|63645462|0xd321511a|BUY|78000.0|0.75|Suns|1|Kings vs. Suns
1796262067|W04|10660804|0x4f993aa4|BUY|32958.4|0.42|Hornets|1|Spread: Celtics (-8.5)
1796262067|W04|95540969|0xedb65e18|BUY|32971.0|0.46|Hornets|1|Spread: Celtics (-9.5)
1796262087|W04|10660804|0x4f993aa4|BUY|32703.4|0.42|Hornets|1|Spread: Celtics (-8.5)
1796262130|W04|10660804|0x4f993aa4|BUY|30802.0|0.42|Hornets|1|Spread: Celtics (-8.5)
1796262528|W05|16684940|0x31606bde|BUY|154828.74|0.36|Grizzlies|0|Grizzlies vs. Pistons
1796262568|W03|63645462|0xd321511a|BUY|102709.43|0.76|Suns|1|Kings vs. Suns
1796262568|W03|63645462|0xd321511a|BUY|86290.57|0.76|Suns|1|Kings vs. Suns
1796262637|W06|71616766|0x151f341e|BUY|32455.84|0.99|76ers|1|Nuggets vs. 76ers
1796262648|W06|71616766|0x151f341e|BUY|32460.84|0.99|76ers|1|Nuggets vs. 76ers
1796262741|W07|13444296|0x350d8e93|BUY|71525.84|0.16|Hornets|0|Hornets vs. Celtics
1796262853|W08|71616766|0x151f341e|BUY|31570.3737|0.99|76ers|1|Nuggets vs. 76ers
1796262862|W09|71616766|0x151f341e|BUY|30722.32|0.99|76ers|1|Nuggets vs. 76ers
1796262865|W01|61872865|0x7544c9c8|BUY|23610.42|0.68|Knicks|0|Knicks vs. Bucks
1796262897|W01|71886346|0x350d8e93|BUY|23493.65|0.84|Celtics|1|Hornets vs. Celtics
1796262906|W06|71616766|0x151f341e|BUY|20513.26|0.997|76ers|1|Nuggets vs. 76ers
1796263072|W10|19571344|0x50642b28|BUY|20000.0|0.62|Yes|0|Will the Fed increase interest rates by 25 bp
1796263371|W07|13444296|0x350d8e93|BUY|56335.92|0.2|Hornets|0|Hornets vs. Celtics
1796263401|W02|71886346|0x350d8e93|BUY|22496.49|0.8|Celtics|1|Hornets vs. Celtics
1796263801|W04|45584620|0xb6ee9e20|BUY|33771.54|0.4399854907|Over|0|Raptors vs. Spurs: O/U 213.5
1796263804|W04|45584620|0xb6ee9e20|BUY|32572.4|0.44|Over|0|Raptors vs. Spurs: O/U 213.5
1796263822|W11|19639168|0x8126317d|BUY|63872.69|0.4678072499|Yes|0|Will Marine Le Pen win the 2027 French presid
1796263848|W04|45584620|0xb6ee9e20|BUY|26623.11|0.44|Over|0|Raptors vs. Spurs: O/U 213.5
1796263884|W04|45584620|0xb6ee9e20|BUY|35049.0|0.45|Over|0|Raptors vs. Spurs: O/U 213.5
1796263902|W04|45584620|0xb6ee9e20|BUY|32495.0|0.45|Over|0|Raptors vs. Spurs: O/U 213.5
1796263974|W12|71616766|0x151f341e|SELL|18539.17|0.999|76ers|1|Nuggets vs. 76ers
1796264089|W07|93505107|0x859aadff|BUY|32931.72|0.48|Knicks|0|Spread: Knicks (-2.5)
1796264212|W05|61872865|0x7544c9c8|BUY|241441.19|0.57|Knicks|0|Knicks vs. Bucks
1796264212|W05|61872865|0x7544c9c8|BUY|18090.09|0.57|Knicks|0|Knicks vs. Bucks
1796264242|W05|61872865|0x7544c9c8|BUY|22900.21|0.57|Knicks|0|Knicks vs. Bucks
1796264254|W05|61872865|0x7544c9c8|BUY|172492.67|0.57|Knicks|0|Knicks vs. Bucks
1796264398|W01|41768038|0x859aadff|BUY|62436.7|0.52|Bucks|1|Spread: Knicks (-2.5)
1796264562|W13|13444296|0x350d8e93|BUY|63306.647728|0.217116246|Hornets|0|Hornets vs. Celtics
1796264653|W14|17197766|0x3c243138|BUY|25000.0|0.999|Yes|0|Will Santos FC win on 2026-12-02?
1796264736|W15|14222474|0xa1974500|SELL|13333.0|0.999|Under|1|Nuggets vs. 76ers: O/U 230.5
1796264805|W16|18848961|0x50cc5cf7|SELL|19628.38|0.999|Kentucky Wildcats|0|Kentucky Wildcats vs. Virginia Cavaliers
1796264940|W17|69026741|0xed698af1|BUY|13999.99|0.81|Spurs|1|Raptors vs. Spurs
1796265175|W18|33094058|0xca5e7321|BUY|14781.0|0.999|No|1|Will Warren Buffett be richest person on Dece
1796265178|W19|25787404|0x1c4c6a69|SELL|13015.73|0.78|Yes|0|Israel x Iran ceasefire continues through Dec
1796265250|W20|88058990|0x17b188d1|BUY|32745.39|0.48|Magic|1|Spread: Mavericks (-7.5)
1796265288|W16|84296029|0xcada622c|BUY|17241.379311|0.58|Thunder|1|Nets vs. Thunder
1796265349|W01|63645462|0xd321511a|BUY|15235.47|0.75|Suns|1|Kings vs. Suns
1796265493|W21|75662953|0x1170b4f2|BUY|32875.38|0.36|Under|1|Hornets vs. Celtics: O/U 195.5
1796265496|W14|35679162|0x31606bde|BUY|15570.35|0.9987068088|Pistons|1|Grizzlies vs. Pistons
1796265856|W22|71886346|0x350d8e93|BUY|40256.96|0.97|Celtics|1|Hornets vs. Celtics
1796265868|W22|71886346|0x350d8e93|BUY|39990.81|0.972|Celtics|1|Hornets vs. Celtics
`;

function parse(text: string): Trade[] {
  return text
    .trim()
    .split("\n")
    .map((line, i) => {
      const [ts, w, asset, cid, side, size, price, outcome, idx, title] =
        line.split("|");
      if (title == null || (side !== "BUY" && side !== "SELL")) {
        throw new Error(`dec03 fixture: bad row ${i + 1}: ${line}`);
      }
      return {
        proxyWallet: fakeWallet(Number(w.slice(1))),
        side,
        asset,
        conditionId: cid,
        size: Number(size),
        price: Number(price),
        timestamp: Number(ts),
        title,
        slug: "",
        eventSlug: "",
        outcome,
        outcomeIndex: Number(idx),
        transactionHash: fakeTxHash(i + 1),
      };
    });
}

/** 整段样本：48 笔，22 个钱包。 */
export const DEC03_FEED: readonly Trade[] = parse(FEED);

/** 默认提醒条件下能提醒的 35 笔：价格不超过 95¢ 的那些（门槛 1 万美元，整段样本都过）。 */
export const DEC03_ALERTABLE: readonly Trade[] = DEC03_FEED.filter(
  (t) => t.price <= (DEFAULT_CONDITIONS.maxPrice ?? 1),
);
