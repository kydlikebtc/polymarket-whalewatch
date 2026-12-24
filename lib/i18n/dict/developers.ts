// API 介绍页（/developers、价格、更新日志、条款，Y30 / T23）和它在使用指南、说明书里的那一节。
export const DICT_DEVELOPERS: Record<string, string> = {
  "API 与价格": "API & pricing",
  "API 介绍页": "API pages",
  概览: "Overview",
  更新日志: "Changelog",
  条款: "Terms",
  完整文档: "Full reference",
  "Polymarket 的大单、聪明钱、市场和钱包读数：拉取、Webhook 推送和实时流。所有读数都是本站自己算的，口径写在文档里。":
    "Polymarket large trades, smart money, market and wallet readings by pull, webhook and live stream. Every reading is computed by this site, and how is written down in the reference.",
  能拿到什么: "What you get",
  信号: "Signals",
  "大单、聪明钱共识、聪明钱发现、策略信号，拉取或 Webhook 推送":
    "Large trades, smart-money consensus, smart-money discovery and strategy signals, by pull or webhook",
  "市场卡和子段：持有人、交易前一屏、结算、回放；未平仓量和持仓变动":
    "Market cards and their parts: holders, pre-trade readings, resolution, replay; open interest and holding changes",
  "钱包卡和按地址批量的钱包情报：战绩、是否在聪明钱池、标签、跟单结论":
    "Wallet cards and batch wallet intel by address: record, smart-money pool membership, labels, follow verdict",
  数据接口: "Data API",
  "全市场总表、市场和全站历史、品类、鲸鱼排行、每日指数、流动性奖励、永续爆仓，带 CSV":
    "All-markets table, market and site history, categories, whale rankings, daily indices, liquidity rewards, perps liquidations, with CSV",
  实时流: "Live stream",
  "大单和鲸鱼动作的 SSE 实时流，断线按事件编号续传":
    "Server-sent events of large trades and whale moves, resumed by event id after a disconnect",
  "还有给 AI 助手用的 MCP server（npm 包 whalewatch-mcp），读的是同一批接口。":
    "There is also an MCP server for AI assistants (npm package whalewatch-mcp) that reads the same endpoints.",
  三步接上: "Connect in three steps",
  "选一个套餐，拿到 API key：": "Pick a plan and get an API key:",
  看价格: "See pricing",
  "每个请求带上 key（请求头 x-feed-token，或 Authorization: Bearer）：":
    "Send the key with every request (header x-feed-token, or Authorization: Bearer):",
  "字段、口径、限速和错误码都在完整文档里：":
    "Fields, definitions, limits and error codes are in the full reference:",
  "超过套餐的每分钟次数回 429，正文里的 retryAfterSec 和响应头 Retry-After 是要等的秒数；套餐不含的能力回 403，正文写明要哪个套餐。":
    "Going over your plan's requests per minute answers 429; retryAfterSec in the body and the Retry-After header say how many seconds to wait. A capability your plan lacks answers 403, and the body names the plan it needs.",
  示例代码: "Example code",
  "TypeScript 用 Node 22 自带的 fetch，Python 只用标准库，都不用装依赖。环境变量 WHALEWATCH_URL 是站点地址，WHALEWATCH_KEY 是你的 key。":
    "TypeScript uses the fetch built into Node 22 and Python only the standard library, so there is nothing to install. Set WHALEWATCH_URL to the site address and WHALEWATCH_KEY to your key.",
  拉信号: "Pull signals",
  按地址查钱包情报: "Wallet intel by address",
  拉每日指数: "Pull a daily index",
  读不到这个文件: "This file could not be read",
  "API 价格": "API pricing",
  "按月计。每把 key 属于一个套餐；限速是这把 key 所有接口合计的每分钟次数。数字是此刻的，以这一页为准。":
    "Billed monthly. Each key belongs to one plan; the rate limit is requests per minute across all endpoints for that key. These are the current numbers, and this page is the reference.",
  面议: "Contact us",
  "{v} 起 / 月": "from {v} / month",
  "{v} / 月": "{v} / month",
  "{price}，{days} 天": "{price} for {days} days",
  联系我们: "Contact us",
  即将开卖: "On sale soon",
  "登录后就能领，免费，不用设密码。":
    "Sign in to get one. It is free, and there is no password to set.",
  "你已经有一把免费 key 了（一人一把），在「我的 → API key」里。明文找不回来，可以吊销后重领。":
    "You already have a free key (one per account), under My account → API key. The key itself cannot be shown again, but you can revoke it and get a new one.",
  "今天领的次数太多了，明天再来。":
    "Too many free keys today. Please try again tomorrow.",
  "免费 key 暂时停发。": "Free keys are paused for now.",
  "试一下（最近的信号，免费 key 晚 30 分钟）：":
    "Try it (recent signals; a free key gets them 30 minutes late):",
  "登录后领一把免费的 API key，一人一把：":
    "Sign in and get a free API key, one per account:",
  "去领 key、看各档套餐": "Get a key and see the plans",
  看各档套餐: "See the plans",
  "免费 key：登录后点「领免费 key」，一人一把，不用付款信息。所有免费 key 合起来每分钟 600 次，用满了会回 429，等一下再试。":
    "Free key: sign in and click Get a free key. One per account, no payment details. All free keys together share 600 requests a minute; when that is used up you get a 429, so wait a moment and retry.",
  "Hobby 和 Pro 即将开卖。可以先领免费 key 把程序接好，以后买了套餐，同一把 key 直接升级，代码不用改。":
    "Hobby and Pro go on sale soon. Get a free key and connect your program now. When you buy a plan later, the same key is upgraded and your code stays as it is.",
  "免费 key：信号晚 30 分钟，数据接口近 7 天日线，每分钟 30 次。以后买了 API 套餐，同一把 key 直接升级。":
    "Free key: signals 30 minutes late, 7 days of daily history on the data API, 30 requests a minute. When you buy an API plan later, the same key is upgraded.",
  有: "Yes",
  "每分钟次数（所有接口合计）": "Requests per minute (all endpoints)",
  数据接口历史深度: "Data API history",
  "日线，近 7 天": "Daily, last 7 days",
  "小时线，近 90 天": "Hourly, last 90 days",
  "5 分钟线，全部历史": "5-minute, full history",
  "延迟 30 分钟": "30 minutes delayed",
  "{n} 条连接": "{n} connections",
  钱包情报: "Wallet intel",
  商用: "Commercial use",
  可以: "Allowed",
  不可以: "Not allowed",
  署名: "Attribution",
  要求: "Required",
  不要求: "Not required",
  "Free 套餐的信号按延迟档给（晚 30 分钟），要实时的接口回 403 并写明要 Hobby。":
    "Free-plan keys get signals 30 minutes delayed; endpoints that need realtime answer 403 and name Hobby.",
  "商用（把数据放进卖给别人的产品里）要 Business 或 Enterprise；商用条款还在定稿，Business 暂时请联系我们。":
    "Commercial use (putting the data in a product you sell) needs Business or Enterprise. The commercial terms are still being finalised, so please contact us for Business for now.",
  "已有的会员 key 不受影响：没有套餐的 key 照旧跟着会员走，没有总限速。":
    "Existing membership keys are not affected: a key without a plan follows the membership as before and has no overall rate limit.",
  "限速、错误码和字段见完整文档的第 26 节。":
    "Limits, error codes and fields are in section 26 of the full reference.",
  在线付款: "Pay online",
  创建付款订单: "Create payment order",
  "订单已创建：到个人页「会员与订单」按订单里的说明付款，到账后套餐生效。":
    "Order created. Pay as the order says under Membership & orders on your account page; the plan starts once payment arrives.",
  "先登录再购买（右上角「登录」）。":
    "Log in first to buy (Log in, top right).",
  "先登录再领（右上角「登录」）。":
    "Log in first to claim one (Log in, top right).",
  "领免费 key": "Get a free key",
  "API 更新日志": "API changelog",
  "接口的每一次改动，新的在前。和完整文档的第 16 节是同一份。只加不改的改动写 additive；改了已有字段的会写明。":
    "Every change to the API, newest first. This is section 16 of the full reference. Changes that only add are marked additive; changes to existing fields say so.",
  "条目原文是中文，和接口文档同一份。":
    "The entries are in Chinese, the same text as the API reference.",
  读不到变更记录: "The change record could not be read",
  "API 条款（草稿）": "API terms (draft)",
  "这一页是草稿，上线前要由站点所有者确认，不是法律意见。":
    "This page is a draft. The site owner must confirm it before it takes effect, and it is not legal advice.",
  "确认之前，可商用的 Business 套餐不开放购买。":
    "Until then, the Business plan, which allows commercial use, is not on sale.",
  "1. 数据是什么": "1. What the data is",
  "接口给的是本站根据 Polymarket 公开数据算出来的读数（大单、聪明钱、持仓、指数等），口径写在接口文档里。读数可能有错、有延迟、会中断，不构成投资建议。":
    "The API serves readings this site computes from Polymarket's public data (large trades, smart money, holdings, indices and so on); how each is computed is in the API reference. Readings can be wrong, late or interrupted, and are not investment advice.",
  "本站不托管资金、不代下单。":
    "This site holds no funds and places no orders.",
  "2. 每个套餐能做什么": "2. What each plan allows",
  "Free、Hobby、Pro：个人和内部使用，可以自己看、自己的程序用、写进不收费的研究和文章。":
    "Free, Hobby, Pro: personal and internal use. You may read it, use it in your own programs, and use it in research and articles you do not charge for.",
  "Business、Enterprise：可以商用，也就是把读数放进卖给别人的产品或服务里。":
    "Business, Enterprise: commercial use, meaning you may put the readings in a product or service you sell.",
  "不论哪个套餐，都不能把接口原样转卖或转发成另一个数据接口。":
    "On any plan, you may not resell the API as is or relay it as another data API.",
  "3. 署名": "3. Attribution",
  "Free、Hobby、Pro 公开展示读数时要写明来源「WhaleWatch」并链接到本站。Business、Enterprise 不要求署名。":
    "On Free, Hobby and Pro, readings shown in public must name WhaleWatch as the source and link to this site. Business and Enterprise need no attribution.",
  "4. 限速和公平使用": "4. Rate limits and fair use",
  "每把 key 有每分钟次数（见价格页），超了回 429。不要用多把 key 绕开限速；发现了会停用这些 key。":
    "Each key has a number of requests per minute (see pricing); going over answers 429. Do not use several keys to get around the limit; keys found doing so will be disabled.",
  "会打到上游的接口另有每把 key 的预算，护的是全站共用的上游配额。":
    "Endpoints that call upstream have their own per-key budget, which protects the upstream quota the whole site shares.",
  "5. 付款、到期和退款": "5. Payment, expiry and refunds",
  "套餐按购买的天数生效，到期后这把 key 回到没有套餐的状态。全额退款时套餐同时撤销。":
    "A plan runs for the days bought; when it ends the key goes back to having no plan. A full refund revokes the plan at the same time.",
  "6. 变更和停用": "6. Changes and suspension",
  "接口改动写在更新日志里；会破坏已有字段的改动提前在更新日志里说明。":
    "API changes are listed in the changelog; changes that break existing fields are announced there in advance.",
  "违反这些条款的 key 可以被停用。":
    "Keys that break these terms may be disabled.",
  "API 介绍与价格": "API & pricing",
  "给要接数据的人看的第一页：能拿到什么、五个套餐、示例代码、更新日志和条款。":
    "The first page for anyone who wants the data: what you get, the five plans, example code, changelog and terms.",
  "六页：概览（能拿到什么、三步接上、TypeScript 和 Python 示例）、试用台（每个端点一张表单，直接发请求，同时给出 curl、TypeScript、Python 写法）、价格（五个套餐的限速、历史深度和能力）、更新日志（直接读接口文档的变更记录）、条款（草稿）、从 Nansen 迁移（它下线的 12 个预测市场接口逐个对照本站最接近的接口）。":
    "Six pages: overview (what you get, three steps to connect, TypeScript and Python examples), playground (a form for every endpoint that sends the request and gives the same call in curl, TypeScript and Python), pricing (limits, history depth and capabilities of the five plans), changelog (read straight from the API reference's change record), terms (draft) and migrating from Nansen (its 12 retired prediction-market endpoints, each next to the closest endpoint here).",
  "价格页的数字是管理页「会员账单 → API 套餐」此刻的值；购买按钮只在对应的 API 商品上架时出现。":
    "The pricing numbers are the current values under admin Billing → API plans; a buy button shows only when the matching API product is on sale.",
  "没有 key 的，登录后在价格页点「领免费 key」；不想登录就在试用台用不要 key 的数据接口和公开端点试。有 key 的在试用台填上 key 试一遍，再复制代码。":
    "Without a key, sign in and click Get a free key on the pricing page, or stay signed out and try the data API and the public endpoints in the playground, which need none. With a key, try it in the playground and then copy the code.",
  "Business 套餐要等条款定稿，购买按钮跟着开关 api_business_open（默认关，关着写「联系我们」）；「领免费 key」跟着 api_free_keys_open（默认开）。":
    "Business waits for the terms to be final: its buy button follows the switch api_business_open (off by default, showing Contact us). Get a free key follows api_free_keys_open (on by default).",
  "所有免费 key 合起来每分钟最多 600 次，碰到了回 429，付费套餐不受影响。「$29 档可以开卖了没有」在管理页「会员账单 → API 套餐」最上面：免费 key 开满 14 天、提醒延迟中位数不超过 15 秒、至少 3 把免费 key 一直在用，三条都满足那天发一条运维消息；上架商品由人来点。":
    "All free keys together get at most 600 requests a minute; past that they answer 429 and paid plans are not affected. Whether the $29 plan is ready to sell is at the top of admin Billing → API plans: free keys open for 14 days, a median alert delay of 15 seconds or less, and at least 3 free keys in steady use. The day all three hold, one ops message goes out; putting the product on sale is done by a person.",
  "没有套餐的老 key 不受影响：照旧跟着会员走，没有总限速。":
    "Older keys without a plan are not affected: they follow the membership as before, with no overall rate limit.",
  "价格页的每分钟次数是一把 key 所有接口合计的口径，不是每个接口各算各的。":
    "Requests per minute on the pricing page count all endpoints of a key together, not each endpoint separately.",
  "给要接数据的人：先看能拿到什么、挑一个套餐，再照示例接上。":
    "For anyone who wants the data: see what you get, pick a plan, then connect using the examples.",
  "概览页列出能拿到的五类数据（信号、市场、钱包、数据接口、实时流），三步接上的说明，和 TypeScript、Python 各三段示例代码。":
    "The overview lists the five kinds of data (signals, markets, wallets, data API, live stream), three steps to connect, and three examples each in TypeScript and Python.",
  "价格页是五个套餐（Free、Hobby、Pro、Business、Enterprise）的每分钟次数、历史深度、实时与否、实时流、Webhook、钱包情报和能否商用。":
    "Pricing shows, for the five plans (Free, Hobby, Pro, Business, Enterprise), requests per minute, history depth, realtime or not, live stream, webhooks, wallet intel and commercial use.",
  "更新日志是接口文档里的变更记录，新的在前；条款页现在是草稿。":
    "The changelog is the API reference's change record, newest first; the terms page is a draft for now.",
  "先在价格页领一把免费 key 把程序接好。要更多就挑套餐：有购买按钮的点进去下单，付款到账后套餐挂到你账号下所有的 key 上；Business 和 Enterprise 请联系我们。":
    "Start with a free key from the pricing page and connect your program. For more, pick a plan: where there is a buy button, place the order; once payment arrives the plan applies to every key on your account. For Business and Enterprise, contact us.",
  "在「我的 → API key」看每把 key 的套餐、限速和最近 30 天的调用数。":
    "Under My account → API key, see each key's plan, rate limit and calls over the last 30 days.",
  "照概览页的示例代码调用，被限速时按 Retry-After 等一下再试。":
    "Call the API as in the overview's examples; when rate limited, wait as Retry-After says and try again.",
  "已有的会员 key 不受影响，没有总限速。":
    "Existing membership keys are not affected and have no overall rate limit.",
  "领过免费 key 的人买了 API 套餐，同一把 key 直接升级，程序不用改；套餐到期后回到 Free。":
    "If you have a free key and buy an API plan, the same key is upgraded and your program needs no change. When the plan ends, the key goes back to Free.",
  "所有免费 key 合起来每分钟最多 600 次，用满了会回 429，等一下再试；付费套餐不受影响。":
    "All free keys together get at most 600 requests a minute. When that is used up you get a 429, so wait a moment and retry. Paid plans are not affected.",
  "登录后点「领免费 key」，一个账号能领一把 Free 套餐的 key：信号晚 30 分钟，每分钟 30 次，不用付款信息。明文只显示一次；丢了就在「我的 → API key」吊销，再领一把（一天最多领 3 次）。":
    "Sign in and click Get a free key. Each account can claim one Free-plan key: signals 30 minutes late, 30 requests a minute, no payment details. The key is shown only once. If you lose it, revoke it under My account → API key and get another (at most 3 a day).",
  价格与套餐: "Pricing",
  "「从 Nansen 迁移」把 Nansen 下线的 12 个预测市场接口逐个列出来，旁边是本站最接近的接口和它给的是什么；没有等价的写「没有」。":
    "Migrating from Nansen lists Nansen's 12 retired prediction-market endpoints one by one, each next to the closest endpoint here and what it gives; where there is no equivalent it says none.",
  "从 Nansen 迁移": "Migrating from Nansen",
  "Nansen 在 {date} 下线了 {n} 个预测市场接口，它自己写明没有替代接口。下面逐个对照本站最接近的接口；没有等价的照实写没有。":
    "Nansen retired {n} prediction-market endpoints on {date} and says there is no replacement. Below, each one sits next to the closest endpoint here; where there is no equivalent, it says none.",
  "清单来自 Nansen 自己的更新日志：":
    "The list comes from Nansen's own changelog:",
  "（{date} 读）。接口都是 POST，路径前缀 {prefix}。":
    " (read {date}). All were POST, under {prefix}.",
  "有 {a} 个，部分 {b} 个，没有 {c} 个。":
    "{a} equivalent, {b} partial, {c} none.",
  "本站的接口和 Nansen 的不是一一对应的：字段、口径和计费都不同，接之前看完整文档里那一节。":
    "The endpoints here do not map one to one onto Nansen's: fields, definitions and billing differ, so read the endpoint's section in the full reference before switching.",
  "Nansen 接口": "Nansen endpoint",
  本站有没有: "Covered here",
  本站接口: "Endpoint here",
  对照说明: "What it gives",
  部分: "Partial",
  没有: "None",
  换过来要改什么: "What changes when you switch",
  "鉴权：每个请求带请求头 x-feed-token（或 Authorization: Bearer），key 在价格页挑套餐后拿到。":
    "Auth: send the key in the x-feed-token header (or Authorization: Bearer) on every request; you get a key by picking a plan on the pricing page.",
  "方法：除了批量钱包情报是 POST，其余都是 GET，参数在路径和查询串里。":
    "Method: everything is GET with parameters in the path and query string, except batch wallet intel, which is POST.",
  "MCP：Nansen 的 prediction_market_* 工具已经撤了；本站的 MCP server（npm 包 whalewatch-mcp）读的是上表同一批接口。":
    "MCP: Nansen's prediction_market_* tools are gone; this site's MCP server (npm package whalewatch-mcp) reads the same endpoints as the table.",
  "本站给的是每个品类每个整点拍的合计，品类名在里面；没有单独的品类清单接口。":
    "Here: per-category totals taken every hour, which carry the category names; there is no separate category-list endpoint.",
  "最新一轮行情快照里的市场（按 24 小时成交额排前 1,000 个），每 5 分钟一轮。":
    "The markets in the latest snapshot round (top 1,000 by 24-hour volume), one round every 5 minutes.",
  "没有事件列表接口。点名一个事件时，事件卡给它全部子市场并排。":
    "There is no event list. Name one event and the event card gives all its sub-markets side by side.",
  "一个市场的 K 线，另带成交、未平仓量和大单流向；只给已经过完的那几根。":
    "One market's candles, plus volume, open interest and large-trade flow; finished bars only.",
  "没有完整盘口。交易前读数里有第一个结果上下 2¢ 的盘口深度合计。":
    "There is no full order book. The pre-trade readings include total book depth within 2¢ of the first outcome's price.",
  "只有大额成交（复盘里的大单，近 7 天或全程），没有逐笔全部成交。":
    "Large fills only (the replay's large trades, last 7 days or the whole market), not every fill.",
  "两边的头部持有人，聪明钱标出来。":
    "Top holders on both sides, smart money tagged.",
  "没有一个市场内的盈亏排行。":
    "There is no PnL leaderboard within one market.",
  "没有单个仓位的明细接口。": "There is no single-position detail endpoint.",
  "没有按地址查成交的接口。": "There is no trades-by-address endpoint.",
  "一次最多 100 个地址：成绩、聪明钱分档、标签、跟单结论。只读本站自己的库。":
    "Up to 100 addresses at once: record, smart-money band, labels, follow verdict. Reads only this site's own tables.",
  "一个钱包逐日的盈亏，持仓盈亏和返佣奖励分开，全口径和主页口径并排。":
    "One wallet's daily PnL, position PnL split from rebates and rewards, all-in next to the profile-page figure.",
  // -------- 接口试用台（/developers/playground，Z11，2026-12-18）。
  试用台: "Playground",
  "不想先写代码：在试用台选端点、填参数、直接发请求，看返回的 JSON 和同一个请求的 curl、TypeScript、Python 写法。":
    "Rather not write code first? In the playground, pick an endpoint, fill in the parameters and send the request, then read the JSON and the same call in curl, TypeScript and Python.",
  打开试用台: "Open the playground",
  "试用台把接口描述里的每个端点做成一张表单：填参数、填 key（只在这个标签页的内存里，刷新就没了），点发送看状态码、耗时、响应头和 JSON；下面跟着生成同一个请求的 curl、TypeScript 和 Python 写法，代码里的 key 写成环境变量 WHALEWATCH_API_KEY。":
    "The playground turns every endpoint in the API description into a form: fill in the parameters and a key (kept only in this tab's memory, gone on reload), press Send and read the status, timing, response headers and JSON; below, the same call is written out in curl, TypeScript and Python, with the key as the environment variable WHALEWATCH_API_KEY.",
  "试用台发出去的请求和你自己的程序发的一样：计进这把 key 的每分钟次数和用量，被限速一样回 429。":
    "Requests sent from the playground are like any from your own program: they count toward the key's per-minute limit and usage, and a rate limit answers 429 the same way.",
  接口试用台: "API playground",
  "选一个端点、填参数、点发送，看状态码、耗时和返回的 JSON；下面同时给出同一个请求的 curl、TypeScript 和 Python 写法。端点和参数从接口描述（OpenAPI）生成，和完整文档是同一份。":
    "Pick an endpoint, fill in the parameters and press Send to see the status, timing and JSON that come back; below, the same request is written out in curl, TypeScript and Python. Endpoints and parameters come from the API description (OpenAPI), the same one behind the full reference.",
  按需查询: "On-demand lookups",
  读物: "Readings",
  "要 API key": "Needs an API key",
  "key 可带可不带": "Key optional",
  "公开，不用 key": "Public, no key",
  "不填（默认 {v}）": "Leave empty (default {v})",
  不填: "Leave empty",
  必填: "Required",
  整数: "integer",
  数: "number",
  要试的端点: "Endpoint",
  不填按免费档或公开端点: "Empty: free tier or public endpoints",
  隐藏: "Hide",
  显示: "Show",
  "key 只在这个标签页的内存里：不存进浏览器、不进地址栏，刷新页面就没了。请求从这个页面直接发到本站，不经过别处。":
    "The key lives only in this tab's memory: it is not saved in the browser or put in the address bar, and a reload clears it. Requests go straight from this page to this site and nowhere else.",
  看文档: "Read the docs",
  "这个端点没有参数。": "This endpoint takes no parameters.",
  路径: "path",
  查询: "query",
  "请求体（JSON）": "Request body (JSON)",
  "发送中…": "Sending…",
  发送: "Send",
  "实时流是一直开着的长连接，这里不发：用下面的 curl -N 或代码里的写法接。":
    "The live stream is a connection that stays open, so it is not sent from here: connect with the curl -N below or the code.",
  "先填路径参数：{names}": "Fill in the path parameters first: {names}",
  "这个端点要 key：不填会被拒绝（401 或 403）。":
    "This endpoint needs a key: without one it is refused (401 or 403).",
  响应: "Response",
  "请求没发出去：{e}": "The request did not go out: {e}",
  "{ms} 毫秒": "{ms} ms",
  "（空）": "(empty)",
  "太长了，只显示前 {n} 个字；完整的用代码取。":
    "Too long: only the first {n} characters are shown; fetch it with the code for the whole thing.",
  "还没发请求。": "No request sent yet.",
  代码: "Code",
  代码语言: "Code language",
  "Node 18 以上自带 fetch，存成 .mjs 或在 ESM 里跑（用到顶层 await）。":
    "Node 18 and later ship fetch; save it as .mjs or run it as ESM (it uses top-level await).",
  "要先装 requests：pip install requests。":
    "Install requests first: pip install requests.",
  "把 key 放进环境变量 WHALEWATCH_API_KEY 再跑。":
    "Put the key in the environment variable WHALEWATCH_API_KEY, then run it.",
  "代码里的 key 一律写成环境变量 WHALEWATCH_API_KEY，不会印出你在上面填的 key。":
    "The code always reads the key from the environment variable WHALEWATCH_API_KEY and never prints the key you typed above.",
};
