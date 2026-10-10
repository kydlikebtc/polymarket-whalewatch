type Lang = "zh" | "en";
const ERRORS: Record<string, [string, string]> = {
  expired: ["Telegram 登录链接已过期。请回到 Bot 重新发送 /login。", "Your Telegram sign-in link expired. Send /login to the bot again."],
  consumed: ["这条登录链接已经使用过。请回到 Telegram 获取新的链接。", "This sign-in link has already been used. Request a new link in Telegram."],
  missing: ["登录链接不完整，请重新获取。", "This sign-in link is incomplete. Request a new one."],
  unknown: ["登录链接无效，请回到 Telegram 重新获取。", "This sign-in link is invalid. Request a new one in Telegram."],
  invalid_state: ["授权已过期或浏览器会话发生了变化，请从本页面重新发起。", "Authorization expired or your browser session changed. Start again from this page."],
  oauth_denied: ["你取消了 Discord 授权，可以重新尝试。", "Discord authorization was canceled. You can try again."],
  oauth_exchange_failed: ["暂时无法完成 Discord 授权，请稍后重试。", "Discord authorization could not be completed. Please try again shortly."],
  not_configured: ["Discord 登录暂未开放，请使用 Telegram，或稍后再试。", "Discord sign-in is not available yet. Use Telegram or try again later."],
  already_logged_in: ["你已经登录，可以在账号连接中绑定另一个平台。", "You are already signed in. Link another platform in Account connections."],
  identity_conflict: ["这个平台账号已绑定其他 WhaleWatch 账户。请使用原账户登录；如需合并，请联系管理员核对两个账户。", "This platform identity belongs to another WhaleWatch account. Sign in to the original account, or contact an administrator to review both accounts."],
  account_suspended: ["此账户已停用，请联系管理员。", "This account is suspended. Contact an administrator."],
  telegram_code_invalid: ["连接码无效、已使用或已过期。请在 Telegram 重新获取，再回到这里绑定。", "The connection code is invalid, used, or expired. Get a new code in Telegram and return here."],
  telegram_link_rate_limited: ["尝试次数较多，请稍后再绑定。", "Too many attempts. Please wait before trying again."],
  last_login_identity: ["请先绑定 Telegram，保留可用的登录方式后再解除 Discord。", "Link Telegram first so you retain a way to sign in before disconnecting Discord."],
  connection_update_failed: ["连接暂时无法更新，原有绑定仍保留。请稍后重试。", "The connection could not be updated. Your existing link is retained. Please try again."],
  session_changed: ["登录已失效，请重新登录后再绑定。", "Your session expired. Sign in again before linking an account."],
  login_required: ["请先登录，再绑定另一个平台。", "Sign in first, then link another platform."],
  未登录: ["登录已失效，请重新登录。", "Your session expired. Please sign in again."],
};

/** Render product copy only, never arbitrary upstream errors or query strings. */
export function accountErrorMessage(code: string, lang: Lang): string {
  const copy = Object.hasOwn(ERRORS, code) ? ERRORS[code] : ["操作未完成，请重试；如持续失败，请联系管理员。", "The operation could not be completed. Try again, or contact an administrator if it persists."];
  return copy[lang === "zh" ? 0 : 1];
}
