// 顶栏搜索(app/search/)的字典分片(Coinglass 方向第二期,2026-11-10)。
// 键=中文原文,值=英文译文。这里只放别的分片里没有的键:同一个键在两个分片里必须
// 同值(lib/i18n/dict.test.ts)。「搜索」「事件」「市场」「钱包」「白名单」「池内」「候选」
// 「24h 成交」「{n} 个市场」「评分 {n}」这些面板也用,但它们早就在别的分片里了。
export const DICT_SEARCH: Record<string, string> = {
  // -------- 顶栏上的入口
  "搜索市场、事件、钱包": "Search markets, events, wallets",
  "搜索：粘贴 Polymarket 链接或钱包地址，或者输入市场的名字。快捷键是 /":
    "Search: paste a Polymarket link or a wallet address, or type a market's name. The shortcut is /",

  // -------- 面板:输入框和键位
  "粘贴 Polymarket 链接或钱包地址，或输入市场的名字":
    "Paste a Polymarket link or wallet address, or type a market name",
  "粘贴链接、地址，或输入名字": "Link, address or market name",
  搜索结果: "Search results",
  选择: "Select",
  打开: "Open",

  // -------- 面板:什么都没输入时的说明
  "可以粘贴，也可以打字": "Paste or type",
  "Polymarket 的市场或事件链接": "A Polymarket market or event link",
  去市场卡或事件页: "opens the market card or the event page",
  "钱包地址，或区块浏览器的地址页链接":
    "A wallet address, or a block explorer's address page link",
  去钱包档案: "opens the wallet dossier",
  "conditionId（0x 加 64 位）": "A conditionId (0x plus 64 hex digits)",
  去市场卡: "opens the market card",
  "市场或事件的名字（英文）": "The name of a market or event",
  "在成交最大的 1,000 个市场里找":
    "searches the 1,000 largest markets by volume",

  // -------- 面板:一行
  打开钱包档案: "Open the wallet dossier",
  打开事件页: "Open the event page",
  "去 Polymarket 查这个市场": "Look this market up on Polymarket",
  "正在向 Polymarket 查…": "Asking Polymarket…",
  "这个事件里有 {n} 个市场，选一个": "This event has {n} markets. Pick one",
  "在全市场总表里看全部 {n} 个": "See all {n} in the all-markets table",

  // -------- 面板:找不到、认不出、没查成
  "正在找…": "Searching…",
  "至少输入 2 个字符。": "Type at least 2 characters.",
  "请求太频繁，稍等一分钟再试。":
    "Too many requests. Wait a minute and try again.",
  "这个链接里只有用户名「{name}」，没有钱包地址，本站认不出是哪个钱包。到 Polymarket 的个人主页上复制 0x 开头的地址，再粘贴进来。":
    "This link carries only the username “{name}”, not a wallet address, so this site cannot tell which wallet it is. Copy the address that starts with 0x from the Polymarket profile page and paste that.",
  "Polymarket 上没有「{slug}」这个市场或事件。":
    "Polymarket has no market or event called “{slug}”.",
  "链接里带的事件可以打开：": "The event in the link can be opened:",
  "本站还没有行情快照，现在按名字找不到市场。链接和地址照样能打开。":
    "This site has no market snapshot yet, so markets cannot be found by name right now. Links and addresses still open.",
  "没有以 {q} 开头的市场，聪明钱池和候选里也没有这个开头的钱包。完整的钱包地址（0x 加 40 位）或 conditionId（0x 加 64 位）粘贴进来可以直接打开。":
    "No market starts with {q}, and no wallet in the smart-money pool or among the candidates does either. A full wallet address (0x plus 40 hex digits) or a conditionId (0x plus 64) opens directly when pasted.",
  "成交最大的 {n} 个市场里没有配得上「{q}」的。它像一个 slug，可以去 Polymarket 查：":
    "Nothing among the {n} largest markets by volume matches “{q}”. It looks like a slug, so it can be looked up on Polymarket:",
  "成交最大的 {n} 个市场里没有名字带「{q}」的。不在这些市场里的，粘贴它在 Polymarket 的链接就能打开。":
    "No name among the {n} largest markets by volume contains “{q}”. A market outside them opens when you paste its Polymarket link.",
  "在成交最大的 {n} 个市场里找的": "Searched the {n} largest markets by volume",
};
