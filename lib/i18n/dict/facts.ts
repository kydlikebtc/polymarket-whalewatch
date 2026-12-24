// 市场页、钱包页、事件页的「要点」(app/PageFacts.tsx,R15)。
export const DICT_FACTS: Record<string, string> = {
  "要点：{name}": "Key facts: {name}",
  "本站自己记下的读数，不是实时的；实时内容在上面。":
    "Readings this site recorded itself, not live; the live view is above.",
  "行情读于 {time}。": "Prices read at {time}.",
  最近的大额成交: "Latest large trades",
  "以 {price} 买入 {outcome}，{usd}": "bought {outcome} at {price}, {usd}",
  "以 {price} 卖出 {outcome}，{usd}": "sold {outcome} at {price}, {usd}",
  "近 30 天本站记到至少 {n} 笔大额成交，合计至少 {usd}，来自 {w} 个以上的钱包。":
    "Large trades recorded here in the last 30 days: at least {n}, worth at least {usd}, from {w} or more wallets.",
  "近 30 天本站记到的大额成交：{n} 笔，合计 {usd}，钱包 {w} 个。":
    "Large trades recorded here in the last 30 days: {n}, worth {usd}, from {w} wallet(s).",
  "近 30 天本站记到它的大额成交：{n} 笔，合计 {usd}。":
    "Its large trades recorded here in the last 30 days: {n}, worth {usd}.",
  "24 小时 {d}": "{d} in 24h",
  "买入最多的是 {outcome}，{usd}。":
    "Most of the buying was on {outcome}: {usd}.",
  "{n} 个聪明钱钱包同向买入 {outcome}，合计 {usd}。":
    "{n} smart-money wallets bought {outcome}, {usd} together.",
  总成交: "Total volume",
  所属事件: "Event",
  "Polymarket 钱包 {address}：已结算 {n} 个仓位，胜率 {p}%。":
    "Polymarket wallet {address}: {n} settled positions, {p}% of them won.",
  "Polymarket 钱包 {address}。": "Polymarket wallet {address}.",
  "买入最多的是「{title}」的 {outcome}，{usd}。":
    "Its largest buying was {outcome} in “{title}”: {usd}.",
  已结算仓位: "Settled positions",
  "评分 {n}": "Score {n}",
  在白名单里: "On the list",
  首次活跃: "First active",
  "行情快照里有 {n} 个市场，价格最高的是「{title}」，{price}。":
    "{n} markets in the latest snapshot; the highest price is “{title}” at {price}.",
  各个市场: "Markets",
};
