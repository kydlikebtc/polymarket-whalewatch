// 每日指数（app/indices，Y27 / T17，2026-12-17）的字典分片。键=中文原文，值=英文译文。
// 指数的名字和口径中英文各一份写在 lib/indexLabels.ts（不走字典）；这里只放页面上的其他字，
// 别的分片里已有的键（口径、全部、全站、近 30 天、近 90 天……）不重复放。
// 用词：定稿 = frozen，下限 = lower bound，分项 = breakdown，范围 = scope。
export const DICT_INDICES: Record<string, string> = {
  每日指数: "Daily indices",
  "每个指数一天一个值（按 UTC 日），第二天固定时刻定稿一次，定稿后不再改写。改口径时另起一个版本，旧版本停更保留。":
    "Each index has one value per UTC day, frozen once at a fixed time the next day and never rewritten. A change of method starts a new version; the old one stops updating and stays.",
  "某一天没有值，是那一天没读全或者没有数，不是 0；图上那一天断开。":
    "A day with no value means the day was not read in full or had nothing to count, not zero; the chart breaks there.",
  "全部只读本站自己记下的数，不是信号，也不是买卖建议。数据按 CC BY 4.0 公开，引用请署名 WhaleWatch 并附链接。":
    "Everything is read from this site's own records. Not a signal and not trading advice. The data is public under CC BY 4.0: credit WhaleWatch with a link when you cite it.",
  "每天定稿一次、定稿后不再改写的几个读数：有固定的口径、永久的链接，可以看图、嵌入、下载、用接口取数。":
    "A few readings frozen once a day and never rewritten, each with a fixed method and a permanent link: chart, embed, download or pull them from the API.",
  下限: "Lower bound",
  还没有定稿的值: "No frozen values yet",
  "每天 UTC {at} 定稿前一天": "The previous day is frozen daily at {at} UTC",
  "{n} 天有值，从 {first} 起": "{n} days with a value since {first}",
  "看走势和分项 →": "Chart and breakdown →",
  "数据按 CC BY 4.0 公开：每个指数的页面上有 CSV 下载、嵌入代码和接口示例。":
    "The data is public under CC BY 4.0: each index's page has a CSV download, embed code and an API example.",
  范围: "Scope",
  "最近一天（{day}）": "Latest day ({day})",
  最近一天: "Latest day",
  比前一天: "Vs day before",
  前一天没有值: "No value the day before",
  定稿到: "Frozen through",
  有值的天数: "Days with a value",
  "从 {first} 起": "Since {first}",
  走势: "Trend",
  区间: "Range",
  "一天一个点（UTC 日），下面的柱是和前一天的差；断开的地方是那一天没有值，不是 0。":
    "One point per UTC day; the bars below are the change from the day before. A break is a day with no value, not zero.",
  这一天没有值: "No value this day",
  "这个区间里还没有定稿的值。": "No frozen values in this range yet.",
  "分项（{day}）": "Breakdown ({day})",
  "只数得到每个市场前 100 名持有人、只算读得到成本的人，所以是下限。":
    "Only the top 100 holders of each market are listed, and only holders with a cost read count, so this is a lower bound.",
  取数和引用: "Data and citation",
  "版本 v{v}：口径改了就另起一个版本，这个地址指向新版本，旧版本的值留着不动。数据按 CC BY 4.0 公开，引用请署名 WhaleWatch 并附这一页的链接。":
    "Version v{v}: a change of method starts a new version and this address moves to it; the old version's values stay as they are. The data is public under CC BY 4.0: credit WhaleWatch with a link to this page when you cite it.",
  "下载 CSV（全部定稿行）": "Download CSV (every frozen row)",
  接口文档: "API docs",
  "不带 key 给最近 7 天，付费会员的 key 给 90 天，开发者 key 给全部；没有值的天是 null。":
    "Without a key you get the last 7 days, with a paid member's key 90 days, with a developer key everything; a day with no value is null.",
  把这张图嵌到别的网站: "Embed this chart on another site",
  "60 秒缓存 · 不带脚本 · 自带署名回链 · 地址后加 ?theme=dark 是深色版；?range=30d、90d、all 换区间（两个一起用就拿 & 连起来）":
    "Cached 60 s · no scripts · links back with credit · add ?theme=dark for the dark version; ?range=30d, 90d or all changes the range (join the two with &)",
};
