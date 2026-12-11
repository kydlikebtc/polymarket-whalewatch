import { describe, expect, it } from "vitest";
import {
  cardMode,
  onboardingSteps,
  parseOnboardingLocal,
} from "./onboardingView";

// 首页三步引导卡(下一轮脑暴 W17)。

const LOCAL = { dismissed: false, done: false };

describe("三步", () => {
  it("没登录:第一步看本机自选,第二三步去登录", () => {
    expect(onboardingSteps(0, { loggedIn: false })).toEqual([
      { id: "watch", done: false, href: "/markets", action: "markets" },
      { id: "rule", done: false, href: "/login", action: "login" },
      { id: "channel", done: false, href: "/login", action: "login" },
    ]);
    expect(onboardingSteps(3, { loggedIn: false })[0]).toEqual({
      id: "watch",
      done: true,
      href: null,
      action: null,
    });
  });

  it("登录了:按账户的规则和推送算;没做完的给去处", () => {
    expect(
      onboardingSteps(0, {
        loggedIn: true,
        ruleDone: true,
        channelDone: false,
      }),
    ).toEqual([
      { id: "watch", done: false, href: "/markets", action: "markets" },
      { id: "rule", done: true, href: null, action: null },
      {
        id: "channel",
        done: false,
        href: "/me?tab=connections",
        action: "connect",
      },
    ]);
    expect(
      onboardingSteps(1, {
        loggedIn: true,
        ruleDone: false,
        channelDone: true,
      })[1],
    ).toEqual({
      id: "rule",
      done: false,
      href: "/me?tab=monitoring",
      action: "newRule",
    });
  });

  it("服务器还没回答:第二三步不给按钮(不闪「去登录」)", () => {
    expect(onboardingSteps(0, null).map((s) => s.action)).toEqual([
      "markets",
      null,
      null,
    ]);
  });
});

describe("挂不挂", () => {
  const all = onboardingSteps(2, {
    loggedIn: true,
    ruleDone: true,
    channelDone: true,
  });
  const some = onboardingSteps(0, {
    loggedIn: true,
    ruleDone: true,
    channelDone: false,
  });
  it("没读好不挂;点过不再显示不挂", () => {
    expect(cardMode(LOCAL, some, false)).toBe("hidden");
    expect(cardMode({ dismissed: true, done: false }, some, true)).toBe(
      "hidden",
    );
    expect(cardMode(LOCAL, some, true)).toBe("steps");
  });
  it("三步都做完:挂一次「都做完了」,之后不挂", () => {
    expect(cardMode(LOCAL, all, true)).toBe("complete");
    expect(cardMode({ dismissed: false, done: true }, all, true)).toBe(
      "hidden",
    );
    // 做完过、后来又少了一步(比如删了规则):这条规则说挂步骤;卡片在本机记过做完就不再问服务器,所以这台设备上不会再挂。
    expect(cardMode({ dismissed: false, done: true }, some, true)).toBe(
      "steps",
    );
  });
  it("本机记的值坏了按没记读", () => {
    expect(parseOnboardingLocal("{")).toEqual(LOCAL);
    expect(parseOnboardingLocal('{"dismissed":"yes"}')).toEqual(LOCAL);
    expect(parseOnboardingLocal('{"dismissed":true,"done":true}')).toEqual({
      dismissed: true,
      done: true,
    });
    expect(parseOnboardingLocal(null)).toEqual(LOCAL);
  });
});
