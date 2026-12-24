import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { openDb } from "../../lib/db";
import { SESSION_COOKIE, verifySession } from "../../lib/sessions";
import { effectiveTierFor, entitlementFor } from "../../lib/planEntitlements";
import MeView from "./MeView";
import { canClaimFreeKey } from "../../lib/apiPlanStore";
import { getDiscordIdentity, getUserEmail } from "../../lib/userIdentities";
import { reconcileBillingMembership } from "../../lib/billing";

// Node runtime: better-sqlite3 is a native module (no Edge). force-dynamic
// because the page is per-user by definition — nothing here is cacheable.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DB_PATH = process.env.DASH_DB || "data.sqlite";

// 免费档的信号入口。与 app/ui.tsx 顶栏的「TG 频道」同一个地址 ——
// 频道是广播,扇出成本恒为 1,所以免费层不需要(也拿不到)私聊投递。
// 本页是 Server Component，所以这里读的是**运行时**环境（改 .env 重启即生效）。
// 变量名刻意不带 NEXT_PUBLIC_ 前缀：那个前缀意味着构建时内联，而本项目的
// env 走 docker-compose 的 env_file（运行时），构建时根本读不到。
// 同一个坑在 /login 上已经炸过一次，见 app/login/page.tsx 的注释。
const PUBLIC_CHANNEL_URL =
  process.env.TG_CHANNEL_URL?.trim() || "https://t.me/Polymarket_WhaleWatch";

// 「我的」页(2026-09-15 用户体系批次 1:骨架)。
//
// 本批次只做身份展示 + 登出;订阅勾选与 API key 自助领取在批次 3 填进来。
// 骨架不是占位:批次 1 的 /api/auth/login 成功后 302 到这里,没有它登录就是
// 一个 404 结尾。
//
// **显著展示当前身份不是装饰,是安全面**。反向登录流程有一个镜像风险:攻击者
// 把自己的登录链接发给别人,受害者点开会登进**攻击者的**账号(不泄露受害者
// 数据,但会看到伪造的内容)。把 @username 摆在最显眼处,用户一眼就能发现
// 「这不是我」。详见设计 §4.1。
export default async function MePage() {
  const token = (await cookies()).get(SESSION_COOKIE)?.value ?? "";
  const db = openDb(DB_PATH);
  const nowSec = Math.floor(Date.now() / 1000);
  const user = verifySession(db, token, nowSec);
  // 未登录、已过期、已吊销、已封禁 —— verifySession 一律回 null,这里统一送去
  // 登录页,不区分原因(区分等于告诉未认证的人「这个会话曾经存在」)。
  if (!user) { db.close(); redirect("/login"); }
  reconcileBillingMembership(db, user.id, nowSec);
  const currentUser = verifySession(db, token, nowSec)!;
  const discord = getDiscordIdentity(db, user.id);
  const email = getUserEmail(db, user.id);

  // tier 过 effectiveTierFor(2026-09-17 最终评审 F1),不直接用 user.plan:
  // 到期扫描挂在引擎清理槽里、异常被吞掉,一旦它没跑起来,plan 列会继续
  // 显示 paid/dev 很久 —— 用户会在自己的账号页看到与实际不符的档位与配额。
  const tier = effectiveTierFor(currentUser, nowSec);
  const ent = entitlementFor(db, tier);
  const freeKeyClaim = canClaimFreeKey(db, user.id, nowSec);
  db.close();

  // 只把渲染要用的字段交给客户端组件,不整行 UserRow 往下传。
  return (
    <MeView
      identity={user.tgUsername ? `@${user.tgUsername}` : discord?.username || email || user.label || `#${user.id}`}
      chatId={user.tgChatId}
      plan={tier === "anon" ? "free" : tier}
      planUntil={currentUser.planUntil}
      keyLimit={ent.keyLimit}
      freeKeyClaim={freeKeyClaim}
      webhookLimit={ent.webhookLimit}
      channelUrl={PUBLIC_CHANNEL_URL}
    />
  );
}
