// 首页三步引导卡的规则(下一轮脑暴 W17,lib/onboarding.ts):三步各做完没有、按钮去哪、什么时候不挂。
// 纯函数,卡片(OnboardingCard.tsx)和测试共用。

/** 本机记的:点过「不再显示」、看过「三步都做完了」。 */
export const ONBOARDING_KEY = "ww.onboarding";

export interface OnboardingLocal {
  dismissed: boolean;
  /** 三步做完以后挂过一次「都做完了」;之后不再挂。 */
  done: boolean;
}

export function parseOnboardingLocal(raw: string | null): OnboardingLocal {
  if (!raw) return { dismissed: false, done: false };
  try {
    const v = JSON.parse(raw) as Partial<
      Record<keyof OnboardingLocal, unknown>
    >;
    return { dismissed: v?.dismissed === true, done: v?.done === true };
  } catch {
    return { dismissed: false, done: false };
  }
}

/** GET /api/me/onboarding 的回答。 */
export interface OnboardingServer {
  loggedIn: boolean;
  rules?: number;
  telegram?: boolean;
  discord?: boolean;
  pushDevices?: number;
  ruleDone?: boolean;
  channelDone?: boolean;
}

export type StepId = "watch" | "rule" | "channel";

export interface OnboardingStep {
  id: StepId;
  done: boolean;
  /** 按钮去哪;做完了的步骤没有按钮(null)。 */
  href: string | null;
  /** 按钮说什么:没登录的第二三步都是去登录。 */
  action: "markets" | "login" | "newRule" | "connect" | null;
}

/**
 * 三步:① 本机有自选 ② 账户里有规则 ③ 接通了推送(Telegram、Discord 或浏览器推送)。
 * 服务器的回答还没到(server 为 null)时,第二三步按没做完算,但不给登录按钮,免得登录了的人看到「去登录」闪一下。
 */
export function onboardingSteps(
  watchCount: number,
  server: OnboardingServer | null,
): OnboardingStep[] {
  const known = server != null;
  const loggedIn = server?.loggedIn === true;
  const watchDone = watchCount > 0;
  const ruleDone = loggedIn && server?.ruleDone === true;
  const channelDone = loggedIn && server?.channelDone === true;
  const accountStep = (
    id: "rule" | "channel",
    done: boolean,
    href: string,
    action: "newRule" | "connect",
  ): OnboardingStep =>
    done
      ? { id, done, href: null, action: null }
      : !known
        ? { id, done, href: null, action: null }
        : loggedIn
          ? { id, done, href, action }
          : { id, done, href: "/login", action: "login" };
  return [
    watchDone
      ? { id: "watch", done: true, href: null, action: null }
      : { id: "watch", done: false, href: "/markets", action: "markets" },
    accountStep("rule", ruleDone, "/me?tab=monitoring", "newRule"),
    accountStep("channel", channelDone, "/me?tab=connections", "connect"),
  ];
}

export type CardMode = "hidden" | "steps" | "complete";

/**
 * 挂不挂、挂哪种:点过「不再显示」就不挂;三步都做完了,第一次挂「都做完了」,之后不挂;
 * 自选还没读出来(ready 为假)时不挂,免得做完了的人看到卡片闪一下。
 */
export function cardMode(
  local: OnboardingLocal,
  steps: readonly OnboardingStep[],
  ready: boolean,
): CardMode {
  if (!ready || local.dismissed) return "hidden";
  if (steps.every((s) => s.done)) return local.done ? "hidden" : "complete";
  return "steps";
}
