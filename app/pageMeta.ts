import type { Metadata } from "next";

// 各页自己的标题、描述和 canonical(2026-11-10)。
//
// 为什么要有这个文件:页面的本体几乎都是客户端组件,而 metadata 只能从服务端组件导出。
// 不单独给的话,这些页面全都沿用根布局的标题和 canonical「/」—— 等于告诉搜索引擎每一页
// 都是首页的副本,浏览器的标签页上也分不出哪个是哪个(2026-11-10 之前就是这样,只有
// /trades 在首页改版时单独补过)。
//
// 做法:每个页面目录放一个只导出 metadata 的 layout.tsx,内容从这里取。
// app/pageMeta.test.ts 守着三件事:app/ 下每个没有自己 metadata 的页面都有这样一层;
// 站点地图里的每个静态页都有条目;这里没有多出来没人用的条目。
//
// 写法:标题是「英文名 — 中文名」(根布局的模板会在后面接上「| WhaleWatch」);描述先一句
// 英文、再一句中文,说这一页有什么。和 lib/seo.ts 的 llms.txt 里那几行说的是同一件事。

/** 和根布局(app/layout.tsx)里的模板是同一个字符串;测试对着根布局的源码核。 */
export const TITLE_TEMPLATE = "%s | WhaleWatch";

export interface PageMeta {
  title: string;
  description: string;
  /** 不请搜索引擎收录:管理页、个人页、没有对外的实验页。 */
  noindex?: true;
}

export const PAGE_META: Record<string, PageMeta> = {
  "/markets": {
    title: "All markets — 全市场总表",
    description:
      "The 1,000 most actively traded Polymarket markets in one sortable table: price and change, 24-hour volume, liquidity, open interest, large-trade net flow and smart-money positioning. Polymarket 成交最活跃的 1,000 个市场,一张可以排序、筛选的总表。",
  },
  "/events": {
    title: "All events — 事件总表",
    description:
      "Polymarket by event rather than by market: each event's 24-hour volume, open interest and liquidity, how many markets it has, which outcome leads and at what price, and how far a negative-risk event's full set lands from $1. Polymarket 按事件一行:成交、未平仓量、领先结果和价格、加总偏离。",
  },
  "/category": {
    title: "Category boards — 品类看板",
    description:
      "Where the money on Polymarket sits by category: 24-hour volume and open interest against a day earlier, rising and falling markets, large trades and smart-money positions, and a page for each category. Polymarket 各品类的成交、未平仓量、涨跌家数、大单和聪明钱,每个品类还有自己的一页。",
  },
  "/heatmap": {
    title: "Heat map — 热力图",
    description:
      "Every actively traded Polymarket market as a tile, sized by 24-hour volume or open interest and colored by price or open-interest change, grouped by category; plus volume and large trades per category for each of the last 48 hours and 30 days. Polymarket 市场热力图,和每个品类每小时、每天的成交与大单。",
  },
  "/calendar": {
    title: "Settlement & game calendar — 结算与开赛日历",
    description:
      "What ends and which games start on Polymarket over the next 7 days, by day and by open interest, and which markets are in their UMA challenge period or disputed right now. Polymarket 往后 7 天要截止的市场、要开赛的比赛,和正在结算的市场。",
  },
  "/opportunities": {
    title: "Opportunities — 机会榜",
    description:
      'What to look at today on Polymarket: markets where smart money is buying and the price has not run, where smart money and the other top holders are on opposite sides, the highest yields close to resolution, and the most "followable" alerts in the last 24 hours. 今天看什么：聪明钱在买、价格还没走远，聪明钱和池外持有人押反，临近结算的高年化，可跟的提醒最多。',
  },
  "/yield": {
    title: "Endgame yield & set sums — 尾盘年化与加总偏离",
    description:
      "Polymarket markets whose leading side is at 90¢ or more: what buying at the ask and holding to resolution pays after fees, as an annual rate; and how far buying or selling every outcome of a negative-risk event lands from $1. 快定局的市场按卖一买进到结算的年化,和负风险事件买齐、卖齐与 $1 的偏离。",
  },
  "/oi": {
    title: "Open interest — 未平仓量",
    description:
      "Money still sitting in Polymarket: site-wide open interest and the PUSD supply over time with each day's net change, and which of the 500 most traded markets take money in or out, and whether it is new money or just changing hands. 全站未平仓量和 PUSD 总量的走势与每天的净变化,前 500 个市场是新钱进场还是只是换手。",
  },
  "/flow": {
    title: "Money flow — 资金流向",
    description:
      "Where large Polymarket trades send money: site-wide taker buys and sells by hour and day, what smart money and fresh wallets are buying or selling, net flow by category and market, and each market's long/short split by smart-money holdings, large-trade flow and top holders. 全站大单的主动买卖走势,聪明钱和新钱包在买还是卖,各品类、各市场的净流向和多空比。",
  },
  "/indices": {
    title: "Daily indices — 每日指数",
    description:
      "Daily indices built from this site's own Polymarket readings, each frozen once a day and never rewritten: smart-money buy share, whale net inflow, the entry cost wiped out at settlement. Chart, method, embed, CSV and API. 每天定稿一次、定稿后不再改写的几个指数：聪明钱买入占比、鲸鱼净流入、结算清零额。",
  },
  "/developers": {
    title: "API for developers — API 介绍与价格",
    description:
      "The WhaleWatch API: Polymarket large trades, smart money, market and wallet readings by pull, webhook and live stream. Plans, examples in TypeScript and Python, changelog. 大单、聪明钱、市场和钱包读数的接口：套餐、示例代码、更新日志。",
  },
  "/recap": {
    title: "Event recaps — 事件复盘",
    description:
      "A recap page for every big Polymarket event after it settles, frozen 24 hours after the last market and never rewritten: biggest winners and losers, whether smart money was on the winning side, who got in before the news, and what this site flagged at the time. 大事件结算以后的复盘：谁赚得最多、谁亏得最多、聪明钱站对了没有、谁在消息出来前进场、本站当时报过什么。",
  },
  "/new": {
    title: "New Polymarket markets — 新盘雷达",
    description:
      "Markets that just went live on Polymarket, seen on the live market feed, with the first big trades after launch, the new wallets that came in and each market's first-hour price path (research readings, not advice). Polymarket 新上线的市场：首批大单、进场的新钱包、第一小时的价格。",
  },
  "/rewards": {
    title: "Polymarket liquidity rewards — 流动性奖励",
    description:
      "Every Polymarket market that pays liquidity rewards: how much it pays a day, the max spread and minimum size that score, Polymarket's competitiveness figure and, from the live order book, roughly what $500 a side within 1¢ of the midpoint would earn (research readings, not advice). 哪些市场的流动性奖励多、竞争少，挂 $1,000 每天大概分到多少。",
  },
  "/voices": {
    title: "Holder comments — 持仓者发言",
    description:
      "What Polymarket holders say themselves: comments from smart money and large holders on the busiest markets, with each author's position, shown as plain text (third-party content, not this site's views). 持有人自己怎么说：聪明钱和大额持有人在 Polymarket 评论区的发言。",
  },
  "/wipeouts": {
    title: "Settlement wipe-outs — 结算清零",
    description:
      "What Polymarket settlement wiped out: in every market of $100,000 or more that resolved, how much entry cost the losing side's top 100 holders lost and how many people held it to the end, by hour and day, by category, and the largest single losses. 结算的市场里押错的一边被清零了多少建仓成本、多少人,按天、按品类,和单笔最大的清零。",
  },
  "/perps": {
    title: "Polymarket perpetuals — 永续总表",
    description:
      "Every Polymarket perpetual on one page: mark price, 1h and 24h change, open interest, 24h volume, funding per period and annualized, long and short accounts, whales' long and short notional and the mark-to-index gap (research readings, not advice). Polymarket 永续合约的全部品种:价格、涨跌、未平仓、资金费率和大户多空。",
  },
  "/perps/funding": {
    title: "Polymarket perpetuals funding rates — 资金费率看板",
    description:
      "Funding rates of Polymarket perpetuals: the most positive and most negative rates now, every instrument hour by hour over the last 7 days, and one instrument's curve, with unread hours shown as gaps (research readings, not advice). Polymarket 永续合约资金费率:当期排行、7 天每小时热力格和单品种曲线。",
  },
  "/perps/whales": {
    title: "Polymarket perpetuals whale positions — 永续大户仓位",
    description:
      "The largest Polymarket perpetual positions across every instrument: account, side, leverage, entry, notional and unrealized P&L, filterable by instrument, side and leverage, with the last 24 hours of opens, adds, trims, closes and flips (research readings, not advice). 永续合约最大的仓位和 24 小时开平仓。",
  },
  "/perps/leaderboard": {
    title: "Polymarket perpetuals leaderboard — 永续排行榜",
    description:
      "The official Polymarket perpetuals leaderboard by day, week, month or all time, ranked by P&L, return, volume or account value, top 100, with each account's perpetuals wallet page and the weekly rank 7 days ago (research readings, not advice). 永续合约官方排行榜和每个账户的永续钱包页。",
  },
  "/perps/flow": {
    title: "Polymarket perpetuals whale flow — 永续大户开平仓流",
    description:
      "Every open, add, trim, close and flip by large Polymarket perpetuals accounts, newest first, filterable by instrument, side, move, size and account over 24 hours or 7 days, with totals by move (research readings, not advice). 永续合约大户每一次开仓、加仓、减仓、平仓、反手。",
  },
  "/perps/liquidations": {
    title: "Polymarket perpetuals liquidations — 永续爆仓",
    description:
      "Liquidations Polymarket flags on its perpetuals trade tape (insurance-fund backstop only, a lower bound): longs and shorts liquidated over 7 days, each instrument over 24 hours, the latest ones and fills of $50,000 and up (research readings, not advice). 永续成交流水里上游标出的爆仓：全站多空爆仓、各品种排行、最新爆仓和大额成交。",
  },
  "/compare": {
    title: "Polymarket vs Kalshi — 跨平台价差",
    description:
      "The same questions on Polymarket and on Kalshi side by side: each venue's midpoint, the gap in cents, 24-hour volume on both and when each closes, matched by name and linked back to Kalshi (research readings, not advice). 同一件事在 Polymarket 和 Kalshi 上各是什么价、差多少,按名字配对,链回 Kalshi。",
  },
  "/pulse": {
    title: "Market pulse — 市场脉搏",
    description:
      "A daily board of unusual Polymarket markets (volume and wallet-count anomalies, small orders against whales, price moves with no large trade behind them, wash-like volume) and the site-wide daily volume of fills of $2,000 or more by size. Polymarket 每日异常市场榜和全站每天单笔 $2k 以上的成交额历史。",
  },
  "/market": {
    title: "Market card — 市场卡",
    description:
      "Paste a Polymarket link, market slug or conditionId and see what smart money did in that market: consensus or disagreement, retained exposure, split-buy accumulation, fresh-wallet flow and this site's alert record. 粘贴一个 Polymarket 市场,看聪明钱在里面做了什么。",
  },
  "/trades": {
    title: "Large trades — 大单流",
    description:
      "Every large Polymarket fill in a rolling 24-hour window, filterable by amount, side, price band, wallet age and category, with each wallet's age and settled record beside it. Polymarket 滚动 24 小时内的每一笔大额成交,带钱包年龄和已结算战绩。",
  },
  "/accumulation": {
    title: "Accumulation — 拆单累计",
    description:
      "Positions built from many small Polymarket orders that each stay under the alert line, summed per wallet, market and outcome, with size-weighted average price and wallet age. 把同一个钱包的多笔小单并成净买入仓位,抓单笔监控看不到的隐蔽建仓。",
  },
  "/combos": {
    title: "Combo radar — 组合单雷达",
    description:
      "Large Polymarket combo (parlay) fills that the main scanner skips, with every leg's market, price and settlement state. Display only, not a signal. 主扫描跳过的大额组合单,每条腿押的市场、价格和结算状态。",
  },
  "/whales": {
    title: "Whale rankings — 鲸鱼排行",
    description:
      "This site's smart-money wallets ranked by score with 7- and 30-day P/L and exposure, Polymarket's own profit boards marked with how this site tracks each wallet, and site-wide large trades by size and by hour of the week. 聪明钱池按评分排,Polymarket 自己的盈利榜,全站大单的金额分档和时段热力。",
  },
  "/holdings": {
    title: "Smart-money holdings — 聪明钱持仓",
    description:
      "What whitelisted smart-money wallets hold on Polymarket right now, from an hourly position snapshot: summed per market and side, listed one position at a time, and what they opened, added, trimmed or exited between snapshots. 白名单钱包现在押着什么,每小时一张持仓快照。",
  },
  "/consensus": {
    title: "Consensus and disagreement — 共识 / 分歧",
    description:
      "Polymarket markets where two or more whitelisted smart-money wallets independently bought the same outcome, and markets where they stand on opposite sides. 两个以上白名单钱包同向买入是共识,两边都有仓是分歧。",
  },
  "/discovery": {
    title: "Smart-money discovery — 聪明钱发现",
    description:
      "How wallets enter this site's smart-money pool: four behavior channels gather 30 days of evidence, then an admission gate checks breadth and the settled record. Every step can be audited. 聪明钱从哪来:证据漏斗、准入闸、白名单池。",
  },
  "/selftest": {
    title: "Wallet self-test — 聪明钱自测",
    description:
      "Paste any Polymarket wallet address and get the verdict the smart-money pool uses for admission: whether the settled record passes, and where the wallet ranks among current pool members. 粘贴钱包地址,按池准入的同一把尺子领一份判决。",
  },
  "/alerts": {
    title: "Live alerts — 实时告警",
    description:
      "The full ledger of alerts this site has sent (large trades, smart money and consensus), each backfilled with 1-hour and 24-hour price follow-through and the final settlement result. 全部已发告警的台账,每条都带事后验证。",
  },
  "/follow": {
    title: "Strategy center — 策略中心",
    description:
      "25 paper-trading strategies tracked forward on real Polymarket data with simulated execution: equity curves, drawdowns, execution cost from order-book snapshots and inverse control strategies. 25 档纸面策略的账本,含执行成本和反向对照。",
  },
  "/record": {
    title: "Signal track record — 信号战绩",
    description:
      "The public 30-day record of published signals by tier: count, hits and excess over the market, with a daily digest hash chain so history cannot be edited quietly. 对外公开的 30 天信号战绩,带每日存证链。",
  },
  "/calibration": {
    title: "Market calibration — 市场校准",
    description:
      "How accurate Polymarket prices are: implied probability against what actually happened, by odds band, overall and per category, with clustered 95% intervals. Polymarket 的价格本身准不准:隐含概率对比实际发生率。",
  },
  "/glossary": {
    title: "Glossary — 说明",
    description:
      "Every icon, wallet tag and term used across WhaleWatch, defined once. The hover hints on every page come from the same table. 全站图标、钱包标签和名词的唯一定义表。",
  },
  "/guide": {
    title: "Feature guide — 功能说明书",
    description:
      "A section-by-section manual of WhaleWatch: what each page shows, how to use it, and how its numbers are defined and should be read. 逐板块的口径手册:每一页有什么、怎么用、数字怎么读。",
  },
  "/status": {
    title: "System status — 系统状态",
    description:
      "Whether the WhaleWatch engine is running: the heartbeat of every polling loop, recent cycle metrics, upstream data lag and the 30-day continuity clock. 引擎还活着吗:各循环的心跳和 30 天连续性时钟。",
  },
  "/manage": {
    title: "Operations — 运营管理",
    description:
      "The operator's console for WhaleWatch, behind the admin token. 站长驾驶舱,在管理令牌门后。",
    noindex: true,
  },
  "/updown": {
    title: "Up/Down paper trades — 涨跌模拟单",
    description:
      "Paper trades on Polymarket's short Up/Down markets, simulated against the recorded order book. No real money. 涨跌盘的纸面模拟单,不动真金。",
    noindex: true,
  },
  "/me": {
    title: "My account — 我的账号",
    description:
      "Your WhaleWatch account: sign-in identities, alert subscriptions, membership and API keys. 你的账号:登录方式、订阅、会员和 API key。",
    noindex: true,
  },
};

/** 一个页面目录的 layout.tsx 导出的 metadata。没有登记的地址直接报错(构建时就红)。 */
export function pageMetadata(path: string): Metadata {
  const meta = PAGE_META[path];
  if (!meta) throw new Error(`pageMeta: no entry for ${path}`);
  return {
    // 标题带着模板一起给:这一层下面要是还有子路由(/market 下面有 /market/[conditionId]),
    // 只写一个字符串会把根布局的模板冲掉,子路由的标题就没有「| WhaleWatch」了。
    title: { default: meta.title, template: TITLE_TEMPLATE },
    description: meta.description,
    alternates: { canonical: path },
    ...(meta.noindex ? { robots: { index: false, follow: false } } : {}),
  };
}
