/** Runtime bot configuration is shared by sign-in and account linking. */
export function telegramBotLink(username: string | undefined, action: "login" | "connect"): string | null {
  const name = (username ?? "").trim().replace(/^@/, "");
  if (!/^[A-Za-z][A-Za-z0-9_]{4,31}$/.test(name)) return null;
  return `https://t.me/${name}?start=${action}`;
}
