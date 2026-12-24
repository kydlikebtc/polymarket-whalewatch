"use client";

// 语言上下文:layout(服务端读 cookie/Accept-Language)给初始值,SSR 与
// 客户端首帧一致 → 无水合错位。切换即时生效(context 重渲)并写 cookie
// 持久 + 同步 <html lang>。
//
// 英文译文在 lib/i18n/registry.ts:服务端有整本字典,浏览器只有这一页的代码登记过的那些
// (下一轮优化 R12)。碰到没登记过的中文,补拉整本字典再重渲一次。
import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { LANG_COOKIE, type Lang, type TParams } from "../lib/i18n/core";
import { loadFullDict, translateText } from "../lib/i18n/registry";

// 接口给的钱包标签和策略名,好几页都显示,所以记在这里(规则见 scripts/i18n/client-dict-loader.cjs):
// @i18n-from ../lib/walletTags.ts
// @i18n-from ../lib/db.ts

interface LangCtx {
  lang: Lang;
  setLang: (l: Lang) => void;
  t: (zh: string, params?: TParams) => string;
}

const Ctx = createContext<LangCtx | null>(null);

export function LangProvider({
  initial,
  children,
}: {
  initial: Lang;
  children: ReactNode;
}) {
  const [lang, setLangState] = useState<Lang>(initial);
  const setLang = useCallback((l: Lang) => {
    setLangState(l);
    document.cookie = `${LANG_COOKIE}=${l}; path=/; max-age=31536000; samesite=lax`;
    document.documentElement.lang = l === "en" ? "en" : "zh-CN";
  }, []);
  // 补拉到整本字典的次数:变了就换一个新的 t,用到它的组件都重渲。
  const [loads, setLoads] = useState(0);
  const asked = useRef(false);
  const onMiss = useCallback(() => {
    if (asked.current) return;
    asked.current = true;
    // t 是在渲染里调的:等这一次渲染结束再动状态。
    queueMicrotask(() => {
      void loadFullDict().then((ok) => {
        if (ok) setLoads((n) => n + 1);
        else asked.current = false;
      });
    });
  }, []);
  const t = useCallback(
    (zh: string, params?: TParams) => translateText(lang, zh, params, onMiss),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [lang, onMiss, loads],
  );
  const value = useMemo(() => ({ lang, setLang, t }), [lang, setLang, t]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useLang(): LangCtx {
  const v = useContext(Ctx);
  if (!v) throw new Error("useLang must be used inside LangProvider");
  return v;
}
