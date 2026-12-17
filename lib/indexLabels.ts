// 四个指数的名字、单位和口径说明（Y27，T16）。客户端可用（不引 db），T17 的页面、管理页卡片和接口都读这一份，
// 口径文字和 lib/indices.ts 的算法同步改：改口径就另起一个 index_id（版本号加一），旧的停更保留。

export type IndexId =
  | "smart_buy_share_v1"
  | "whale_net_inflow_v1"
  | "wipeout_cost_v1"
  | "fresh_longshot_bets_v1";

export type IndexUnit = "share" | "usd" | "count";

export interface IndexDef {
  id: IndexId;
  /** 页面地址里的短名（不带版本）。 */
  slug: string;
  version: number;
  name: string;
  /** 英文名（/indices 从第一天起带英文，phase2 文档）。 */
  nameEn: string;
  unit: IndexUnit;
  /** 金额带正负号（净流入）；false = 只会是正数的合计。 */
  signed: boolean;
  /** 有品类值（scope = cat:<品类>）。 */
  byCategory: boolean;
  /** 数是下限（只数得到前 100 名持有人）。 */
  lowerBound: boolean;
  /** 前一天的数在 UTC 几点几分（分钟数）定稿。 */
  freezeAtMin: number;
  /** 公开要看的配置键；null = 一直公开。 */
  publicKey: string | null;
  /** 一句话口径。 */
  method: string;
  methodEn: string;
  /** 分项（index_daily.parts 里的键）怎么叫、怎么写；页面、接口说明按这个顺序列。 */
  parts: IndexPartDef[];
}

export interface IndexPartDef {
  key: string;
  zh: string;
  en: string;
  kind: "usd" | "count";
}

export const INDEX_FRESH_PUBLIC_KEY = "index_fresh_public";

export const INDEX_DEFS: IndexDef[] = [
  {
    id: "smart_buy_share_v1",
    slug: "smart-buy-share",
    version: 1,
    name: "聪明钱买入占比",
    nameEn: "Smart-money buy share",
    unit: "share",
    signed: false,
    byCategory: true,
    lowerBound: false,
    freezeAtMin: 20,
    publicKey: null,
    method:
      "当天（UTC）聪明钱池钱包单笔 ≥ $2,000 的主动成交里，买入金额占买卖合计的比例。全站值来自全站小时资金流，品类值按市场所属品类汇总；快照字典外和短周期盘的成交只进全站，所以各品类加起来不等于全站。",
    methodEn:
      "Of the day's (UTC) taker fills of $2,000 or more by wallets in the smart-money pool, buys as a share of buys plus sells. The site value comes from the site-wide hourly flow; category values add up the markets in each category. Fills outside the snapshot's markets and in short-window markets count only in the site value, so the categories do not add up to it.",
    parts: [
      { key: "buy", zh: "聪明钱买入额", en: "Smart-money buys", kind: "usd" },
      { key: "total", zh: "买卖合计", en: "Buys + sells", kind: "usd" },
      { key: "hours", zh: "整点小时", en: "Whole hours", kind: "count" },
      { key: "markets", zh: "市场数", en: "Markets", kind: "count" },
    ],
  },
  {
    id: "whale_net_inflow_v1",
    slug: "whale-net-inflow",
    version: 1,
    name: "鲸鱼净流入",
    nameEn: "Whale net inflow",
    unit: "usd",
    signed: true,
    byCategory: false,
    lowerBound: false,
    freezeAtMin: 20,
    publicKey: null,
    method:
      "当天（UTC）全站单笔 ≥ $10,000 的主动成交，买入金额减卖出金额。买卖是吃单方做的方向；24 个整点小时缺一个就不出这一天的数。",
    methodEn:
      "Of the day's (UTC) taker fills of $10,000 or more across the site, buys minus sells. Buy and sell are the taker's side; a day with any of its 24 clock hours missing gets no value.",
    parts: [
      { key: "buy", zh: "买入", en: "Buys", kind: "usd" },
      { key: "sell", zh: "卖出", en: "Sells", kind: "usd" },
      { key: "hours", zh: "整点小时", en: "Whole hours", kind: "count" },
    ],
  },
  {
    id: "wipeout_cost_v1",
    slug: "wipeout-cost",
    version: 1,
    name: "结算清零额",
    nameEn: "Settlement wipe-out cost",
    unit: "usd",
    signed: false,
    byCategory: false,
    lowerBound: true,
    freezeAtMin: 8 * 60 + 10,
    publicKey: null,
    method:
      "当天（UTC）结算的市场（累计成交 ≥ $100,000，不含短周期盘和被仲裁的）里，输的一边前 100 名持有人的买入成本合计。只数得到前 100 名、只算读得到成本的人，所以是下限；结算后要等几个小时才读得全，第二天 08:10 才定稿。",
    methodEn:
      "For markets settled that day (UTC) with $100,000 or more in lifetime volume, short-window and disputed markets left out: the entry cost of the losing side's top 100 holders. Only the top 100 are listed and only holders with a cost read count, so it is a lower bound; holders take a few hours to read in full after settlement, so the day is frozen at 08:10 UTC the next day.",
    parts: [
      {
        key: "markets",
        zh: "结算市场数",
        en: "Markets settled",
        kind: "count",
      },
      {
        key: "capped",
        zh: "持有人超过 100 名的市场",
        en: "Markets with over 100 holders",
        kind: "count",
      },
      {
        key: "unread",
        zh: "没读到持有人的市场",
        en: "Markets with holders unread",
        kind: "count",
      },
      {
        key: "costHolders",
        zh: "读到成本的持有人",
        en: "Holders with a cost read",
        kind: "count",
      },
    ],
  },
  {
    id: "fresh_longshot_bets_v1",
    slug: "fresh-longshot-bets",
    version: 1,
    name: "新钱包押冷门数",
    nameEn: "Fresh-wallet longshot bets",
    unit: "count",
    signed: false,
    byCategory: false,
    lowerBound: false,
    freezeAtMin: 20,
    publicKey: INDEX_FRESH_PUBLIC_KEY,
    method:
      "当天（UTC）本站记下的大额和聪明钱买入里，成交价 ≤ 20¢、钱包第一笔活动离这一笔不到 7 天或一共只做过不超过 5 个市场的笔数。只是计数，不说明谁知道什么。",
    methodEn:
      "Of the large and smart-money buys this site recorded that day (UTC), those at 20¢ or less from a wallet whose first activity was under 7 days before the fill or that had traded 5 markets or fewer. A count only: it says nothing about who knows what.",
    parts: [
      { key: "bets", zh: "笔数", en: "Bets", kind: "count" },
      { key: "wallets", zh: "钱包数", en: "Wallets", kind: "count" },
      { key: "markets", zh: "市场数", en: "Markets", kind: "count" },
      {
        key: "longshots",
        zh: "全部 ≤ 20¢ 的买入",
        en: "All buys at 20¢ or less",
        kind: "count",
      },
      {
        key: "unknown",
        zh: "钱包年龄没读到",
        en: "Wallet age not read",
        kind: "count",
      },
    ],
  },
];

export const INDEX_BY_ID = new Map(INDEX_DEFS.map((d) => [d.id, d]));
export const INDEX_BY_SLUG = new Map(INDEX_DEFS.map((d) => [d.slug, d]));

export const SITE_SCOPE = "site";
export const categoryScope = (category: string): string => `cat:${category}`;
