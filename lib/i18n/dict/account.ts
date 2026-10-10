// 账号分片 —— 键=中文原文,值=英文译文。
// 覆盖 /login 登录入口页与 /me 我的账号页(app/login/page.tsx、app/me/MeView.tsx)。
//
// 两处措辞刻意直白、不做营销化改写:登录失败的四种原因各自指向不同的下一步
// 动作(重发 /login vs 换个链接),译文把动作说清比说得漂亮更要紧;
// 「请勿转发」与「不是你本人请立即退出」是安全提示,两种语言都必须同样硬。
export const DICT_ACCOUNT: Record<string, string> = {
  // -------- 顶栏账号入口
  登录: "Sign in",
  "用 Discord 或 Telegram 登录": "Sign in with Discord or Telegram",
  "用 Discord 或 Telegram 登录，无需密码。": "Sign in with Discord or Telegram. No password needed.",

  // -------- 策略中心详情的登录门
  查看详情需要登录: "Sign in to view details",
  "策略详情包含净值走势、战绩全景、成本分解与仓位明细，登录后即可查看。":
    "Strategy details include the equity curve, full track record, cost breakdown and position list — all available once you sign in.",
  "用 Telegram 登录，无需密码，几秒完成。":
    "Sign in with Telegram — no password, takes seconds.",
  去登录: "Sign in",

  // -------- /me API key 档位限制
  "免费档不提供 API key，升级后可领取。":
    "API keys are not available on the free tier — upgrade to get one.",

  // -------- /login
  "登录 WhaleWatch": "Sign in to WhaleWatch",
  无需密码: "No password needed",
  "用 Telegram 登录，随后即可管理你的信号订阅与 API key。":
    "Sign in with Telegram, then manage your signal subscriptions and API keys.",
  "用 Telegram 登录": "Sign in with Telegram",
  // 2026-09-16 移除 Telegram Login Widget，这里成为唯一登录路径。
  // 「点上方按钮授权…」「或者：在 Telegram 里登录」两条随 widget 一并删除。
  "在 Telegram 里登录": "Sign in from Telegram",
  "打开 Telegram": "Open Telegram",
  "登录暂不可用：站点未配置机器人用户名。请联系管理员设置 TELEGRAM_BOT_USERNAME 后重试。":
    "Sign-in is unavailable: the bot username is not configured. Ask an administrator to set TELEGRAM_BOT_USERNAME.",
  "也可以直接在 Telegram 里给机器人发送 /login，它会回你一条登录链接。":
    "You can also message the bot /login directly on Telegram and it will reply with a sign-in link.",
  "⚠️ 机器人发来的登录链接请勿转发 —— 拿到它的人可以登入你的账号。":
    "⚠️ Never forward the sign-in link the bot sends you — anyone holding it can sign in as you.",
  "登录链接已过期（有效期 10 分钟）。回到 Telegram 重新发送 /login 即可。":
    "This sign-in link has expired (valid for 10 minutes). Send /login again on Telegram to get a new one.",
  "这个登录链接已经用过了。回到 Telegram 重新发送 /login 获取新的。":
    "This sign-in link has already been used. Send /login again on Telegram to get a new one.",
  "登录链接无效。回到 Telegram 发送 /login 获取新的链接。":
    "Invalid sign-in link. Send /login on Telegram to get a new one.",

  // -------- /me
  我的账号: "My account",
  // 冒号进模板:全角「：」属于中文排版,英文该用半角加空格。
  "当前档位：{plan}": "Current tier: {plan}",
  免费: "Free",
  付费: "Paid",
  开发者: "Developer",
  退出登录: "Sign out",
  "退出中…": "Signing out…",
  "如果上面显示的不是你本人的 Telegram 账号，请立即退出登录。":
    "If the Telegram account shown above is not yours, sign out immediately.",

  // -------- /me 订阅区
  信号订阅: "Signal subscriptions",
  "免费档通过公开频道接收信号，无需逐条订阅。":
    "The free tier receives signals through the public channel — no per-type subscription needed.",
  加入公开频道: "Join the public channel",
  "升级后可开启零延迟私聊推送，并自选接收哪些类型。":
    "Upgrade to enable zero-delay direct messages and choose which types you receive.",

  // -------- /me API key 区
  "请立即保存，这串明文只显示这一次：":
    "Save this now — the plaintext key is shown only once:",
  吊销: "Revoke",
  "还没有 API key。": "No API keys yet.",
  "签发新 key": "Issue a new key",

  // -------- 通用反馈
  "加载失败，请刷新重试": "Failed to load — please refresh and try again",
  保存失败: "Save failed",
  签发失败: "Failed to issue key",

  // -------- /me 分区
  账号分区: "Account sections",
  "API key": "API key",
  Webhook: "Webhook",

  // -------- /me 逐档订阅
  "第一期私聊只推策略信号。大额成交、聪明钱共识等仍在公开频道照常发布。":
    "Phase one delivers strategy signals only by direct message. Whale trades, smart-money consensus and the rest continue to publish in the public channel.",
  "当前没有对外开放的策略档。": "No strategy tiers are open for delivery yet.",

  // -------- /me API key 表单与范围
  "给这把 key 起个名字，如 my-bot": "Name this key, e.g. my-bot",
  全部范围: "all scopes",
  "不勾选 = 全部范围。市场深度卡需单独申请（它会消耗上游配额）。":
    "Leave unchecked for all scopes. Market depth cards must be requested separately — they consume the shared upstream quota.",
  策略信号: "Strategy signals",
  大额成交: "Whale trades",
  聪明钱共识: "Smart-money consensus",
  聪明钱发现: "Smart-money discovery",

  // -------- /me Webhook
  "Webhook 推送": "Webhook delivery",
  "还没有 webhook 端点。": "No webhook endpoints yet.",
  "Webhook 挂在 API key 上 —— 先签发一把 key。":
    "Webhooks attach to an API key — issue one first.",
  "选择一把 key": "Choose a key",
  登记端点: "Register endpoint",
  登记失败: "Failed to register endpoint",
  "请先选择一把 key": "Choose a key first",
  "签名密钥只显示这一次，请立即保存：":
    "The signing secret is shown only once — save it now:",
  "必须是 https —— 事件体含市场、钱包与金额，不走明文。":
    "Must be https — the event body carries markets, wallets and amounts; it does not travel in the clear.",
  启用中: "active",
  停用: "Disable",
  删除: "Delete",
  "连续失败 {n} 次": "{n} consecutive failures",

  // -------- 2026-09-17 档位到期
  "到期：{date}": "Expires: {date}",
  不到期: "No expiry",

  // -------- 订阅类型的名称与说明
  //
  // ⚠️ 这一组是 **i18n 覆盖闸查不到的盲区**:MeView 里写的是 `t(k.label)`
  // ——变量不是字面量,coverage.test.ts 只扫 t("字面量") 的形式,漏译不会
  // 报红,只会在英文界面裸露中文。改 KIND_LABEL 时必须手工同步这里。
  //
  // 文案是 lib/tgTargets.TG_KINDS 的简化版(那边带编号分组,是数据层视角;
  // 这里面向订阅者要短),所以不能直接复用那边的键。
  "🐳 大额成交": "🐳 Whale trades",
  "单笔达阈值的大单/巨鲸/聪明钱":
    "Single fills above threshold — large orders, whales, smart money",
  "🔥 聪明钱共识": "🔥 Smart-money consensus",
  多个白名单钱包同向买入:
    "Multiple whitelisted wallets buying the same outcome",
  几乎同时出生的新钱包同向买入:
    "Freshly created wallets buying the same outcome at nearly the same time",
  "📡 策略信号": "📡 Strategy signals",
  策略档位的进出场信号: "Entry and exit signals from the strategy tiers",
  "📊 市场脉搏日榜": "📊 Daily market pulse",
  每日一条市场汇总: "One market summary per day",
  "📋 每日战报": "📋 Daily scorecard",
  "昨日结算的告警,赢输都列":
    "Yesterday's settled alerts — both wins and losses",
  "📊 周报成绩单": "📊 Weekly report card",
  "每周一条近 7 天纸面战绩":
    "One per week: paper track record over the last 7 days",
};
