// 持仓者发言（app/voices/、市场卡，Y15，T37，2026-12-18）的字典分片。
// 键=中文原文，值=英文译文。这里只放别的分片里没有的键：同一个键在两个分片里必须同值（lib/i18n/dict.test.ts）。
// 用词：持仓者发言 = holder comments，评论区 = comment section，作者 = author，持仓 = position / holds。
export const DICT_VOICES: Record<string, string> = {
  持仓者发言: "Holder comments",
  "最近 30 天 {n} 条": "{n} in the last 30 days",
  "来自 Polymarket 评论区，不代表本站观点。只列作者在聪明钱池里、或在这个市场持仓不少于 $1,000 的发言；持仓是本站读到时的数。":
    "From Polymarket's comment section; not this site's views. Only comments whose author is in the smart-money pool or holds at least $1,000 in this market are listed; positions are as read by this site at the time.",
  全站持仓者发言: "All holder comments",
  回复: "Reply",
  "最近 30 天": "Last 30 days",
  "第三方内容 · 不是建议": "Third-party content · not advice",
  "来自 Polymarket 评论区，不代表本站观点。本站每小时读一次未平仓量前 50 的市场所在事件的评论（只要持有人的），只按纯文本显示，链接全部去掉。":
    "From Polymarket's comment section; not this site's views. Every hour this site reads the comments (holders only) on the events behind the top 50 markets by open interest, shows them as plain text only and removes every link.",
  "只留作者在聪明钱池里、或在这个事件的某个市场持仓不少于 $1,000 的；去掉太短的、带链接的、和之前重复的、被举报多次的。持仓是本站读到时按当时价格折的美元，不是现在的。":
    "Only comments whose author is in the smart-money pool or holds at least $1,000 in one of the event's markets are kept; very short ones, ones with links, repeats and ones reported several times are dropped. Positions are valued in dollars at the price when this site read them, not now.",
  "持有人自己怎么说：Polymarket 评论区里，聪明钱和大额持有人的发言，按时间倒序。":
    "What holders say themselves: comments from smart money and large holders in Polymarket's comment section, newest first.",
  发言: "Comments",
  聪明钱发言: "Smart-money comments",
  作者在聪明钱池里: "Author in the smart-money pool",
  发言的钱包: "Commenting wallets",
  按交易钱包数: "Counted by trading wallet",
  评论区读取: "Comment reads",
  还没读过: "Not read yet",
  "上次读到 {time}": "Last read {time}",
  "引擎每 10 分钟读一轮": "The engine reads a round every 10 minutes",
  发言流: "Comment stream",
  "按发言时间倒序，最多 200 条。点作者看钱包页，点市场名看市场卡。":
    "Newest first, up to 200. Click an author for the wallet page, a market name for the market card.",
  作者: "Author",
  全部持有人: "All holders",
  只看聪明钱: "Smart money only",
  作者持仓: "Author's position",
  不限持仓: "Any position",
  "还没有读到发言：引擎的评论区循环还没跑过，或刚开不久。":
    "No comments read yet: the engine's comment loop has not run, or just started.",
  "这段时间没有符合筛选的发言。":
    "No comments match the filters in this window.",
  "来自 Polymarket 评论区，不代表本站观点。":
    "From Polymarket's comment section; not this site's views.",
  "持有 {o} {usd}": "Holds {o} {usd}",
  "持有 {usd}": "Holds {usd}",
};
