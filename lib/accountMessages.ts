type Lang = "zh" | "en";
const ERRORS: Record<string, [string, string]> = {
  expired: ["Telegram 登录链接已过期。请回到 Bot 重新发送 /login。", "Your Telegram sign-in link expired. Send /login to the bot again."],
  consumed: ["这条登录链接已经使用过。请回到 Telegram 获取新的链接。", "This sign-in link has already been used. Request a new link in Telegram."],
  missing: ["登录链接不完整，请重新获取。", "This sign-in link is incomplete. Request a new one."],
  unknown: ["登录链接无效，请回到 Telegram 重新获取。", "This sign-in link is invalid. Request a new one in Telegram."],
  invalid_state: ["授权已过期或浏览器会话发生了变化，请从本页面重新发起。", "Authorization expired or your browser session changed. Start again from this page."],
  oauth_denied: ["你取消了 Discord 授权，可以重新尝试。", "Discord authorization was canceled. You can try again."],
  oauth_exchange_failed: ["暂时无法完成 Discord 授权，请稍后重试。", "Discord authorization could not be completed. Please try again shortly."],
  not_configured: ["Discord 登录暂未开放，请使用另一种登录方式，或稍后再试。", "Discord sign-in is not available yet. Use another sign-in method or try again later."],
  already_logged_in: ["你已经登录，可以在账号连接中绑定另一个平台。", "You are already signed in. Link another platform in Account connections."],
  identity_conflict: ["这个平台账号已绑定其他 WhaleWatch 账户。请使用原账户登录；如需合并，请联系管理员核对两个账户。", "This platform identity belongs to another WhaleWatch account. Sign in to the original account, or contact an administrator to review both accounts."],
  account_suspended: ["此账户已停用，请联系管理员。", "This account is suspended. Contact an administrator."],
  telegram_code_invalid: ["连接码无效、已使用或已过期。请在 Telegram 重新获取，再回到这里绑定。", "The connection code is invalid, used, or expired. Get a new code in Telegram and return here."],
  telegram_link_rate_limited: ["尝试次数较多，请稍后再绑定。", "Too many attempts. Please wait before trying again."],
  last_login_identity: ["这是你唯一的登录方式。先绑定另一种，再解除这一种。", "This is your only sign-in method. Link another one before removing it."],
  invalid_email: ["邮箱地址看起来不对，请检查一下。", "That email address doesn't look right. Please check it."],
  email_unavailable: ["邮箱登录暂未开放，请使用另一种登录方式。", "Email sign-in is not available. Use another sign-in method."],
  email_send_failed: ["验证码没有发出去，请稍后重试，或使用另一种登录方式。", "The code could not be sent. Try again shortly or use another sign-in method."],
  email_quota: ["今天的验证码邮件已经发完，请使用另一种登录方式，或明天再试。", "Today's sign-in emails have run out. Use another sign-in method or try again tomorrow."],
  email_cooldown: ["刚给这个邮箱发过验证码，请先查看收件箱和垃圾邮件，稍后再要新的。", "A code was sent to this address recently. Check your inbox and spam folder, then request another one later."],
  email_code_invalid: ["验证码不对，请核对邮件里的 6 位数字。", "That code is not right. Check the 6 digits in the email."],
  email_code_expired: ["验证码已失效，请重新获取一个。", "This code no longer works. Request a new one."],
  too_many_requests: ["操作太频繁，请一分钟后再试。", "Too many requests. Try again in a minute."],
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
