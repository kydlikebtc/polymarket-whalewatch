// 账号分片 —— 键=中文原文,值=英文译文。
// 覆盖 /login 登录入口页与 /me 我的账号页(app/login/page.tsx、app/me/MeView.tsx)。
//
// 两处措辞刻意直白、不做营销化改写:登录失败的四种原因各自指向不同的下一步
// 动作(重发 /login vs 换个链接),译文把动作说清比说得漂亮更要紧;
// 「请勿转发」与「不是你本人请立即退出」是安全提示,两种语言都必须同样硬。
export const DICT_ACCOUNT: Record<string, string> = {
  // -------- /login
  "登录 WhaleWatch": "Sign in to WhaleWatch",
  无需密码: "No password needed",
  "用 Telegram 登录，随后即可管理你的信号订阅与 API key。":
    "Sign in with Telegram, then manage your signal subscriptions and API keys.",
  "用 Telegram 登录": "Sign in with Telegram",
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
  "订阅设置即将开放。": "Subscription settings coming soon.",
};
