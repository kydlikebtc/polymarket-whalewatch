"use client";

import { createContext, useContext, useMemo, type ReactNode } from "react";

// 登录态上下文(2026-09-15)。
//
// 值由 layout 在**服务端**读 cookie 解出后注入 —— 客户端不再发请求去问
// 「我登录了吗」:SSR 首帧就是对的,不会先渲染未登录态再跳变(顶栏的登录钮、
// 策略详情的登录门都会闪)。
//
// **这里只承载「是谁」,不承载「能看什么」。** 任何真正的访问控制都必须在
// 服务端做 —— 本 context 的值是可以被客户端改的,它只决定渲染什么。
// 参见 lib/actor.ts:服务端那条链才是闸。

interface SessionCtx {
  /** 已登录时的展示名(@username 或 dev 账号的 label);未登录为 null。 */
  identity: string | null;
  signedIn: boolean;
}

const Ctx = createContext<SessionCtx>({ identity: null, signedIn: false });

export function SessionProvider({
  identity,
  children,
}: {
  identity: string | null;
  children: ReactNode;
}) {
  const value = useMemo(
    () => ({ identity, signedIn: identity != null }),
    [identity],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSession(): SessionCtx {
  return useContext(Ctx);
}
