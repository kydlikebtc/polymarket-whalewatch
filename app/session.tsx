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
  /**
   * 总表的「导出 CSV」给不给用(2026-11-12,G31):layout 按会话解出的有效档位算
   * (lib/tableCsv.ts 的 csvExportAllowed)。只决定按钮点了是导出还是一句说明 ——
   * 表里的数本来就在页面上,这不是访问控制。
   */
  csvExport: boolean;
}

const Ctx = createContext<SessionCtx>({
  identity: null,
  signedIn: false,
  csvExport: false,
});

export function SessionProvider({
  identity,
  csvExport = false,
  children,
}: {
  identity: string | null;
  csvExport?: boolean;
  children: ReactNode;
}) {
  const value = useMemo(
    () => ({ identity, signedIn: identity != null, csvExport }),
    [identity, csvExport],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSession(): SessionCtx {
  return useContext(Ctx);
}
