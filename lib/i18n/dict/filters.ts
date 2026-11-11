// 全局筛选条(app/filters/FilterBar.tsx)的字典分片(Coinglass 方向第二期 ⑤,2026-11-11)。
// 键=中文原文,值=英文译文。这里只放别的分片里没有的键:同一个键在两个分片里必须同值
// (lib/i18n/dict.test.ts)。筛选条上的「品类」「时间窗」「最小金额」「只看自选」
// 「清除筛选」「全部品类」早就在别的分片里了,这里不重复。
// 每一页自己那几条「筛选管什么」跟着页面走:首页的在 overview 分片,总表页的在 markets 分片。
export const DICT_FILTERS: Record<string, string> = {
  全局筛选: "Site-wide filters",
  筛选: "Filters",
  自选: "Watchlist",
  筛选管什么: "What this filters",
  这条筛选管什么: "What these filters control",
  "筛选写在地址栏里：把链接发给别人，打开是同一组筛选（「只看自选」看的是对方自己的自选）。它也记在这台设备上：换一页、下次再来还是它。":
    'The filters are written into the address bar, so a link you send opens with the same filters ("Watchlist only" then shows the other person\'s own watchlist). They are also remembered on this device: they stay as you move between pages and when you come back.',
  "自选只存在这台设备的浏览器里。「只看自选」是在浏览器里筛的，自选的市场不会发给服务器。":
    'Your watchlist lives only in this device\'s browser. "Watchlist only" is applied in the browser, so the markets you watch are never sent to the server.',
  "最小金额的三档就是本站存下来的三条线（单笔 $2,000、$10,000、$50,000 起），每一档都是实数，不是估的。":
    "The three minimum sizes are the three lines this site stores ($2,000, $10,000 and $50,000 or more per fill), so each one is a recorded figure, not an estimate.",
};
