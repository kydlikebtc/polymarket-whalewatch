"use client";

// 主题上下文和顶栏的主题切换(2026-11-10)。
//
// 初始值由 layout 在服务端读 cookie 给出(和语言一样),所以 <html data-theme>
// 首帧就是对的,不闪,也没有水合错位。切换时三件事一起做:改上下文、写 cookie、
// 改 <html> 上的属性 —— 颜色全部来自 globals.css 的令牌,属性一变整页跟着换,
// 不重新渲染任何组件。
//
// 跟随系统(默认)时 <html> 上没有 data-theme,系统白天黑夜自动换,页面靠媒体
// 查询跟着换,这里不需要监听。

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  THEME_COOKIE,
  THEME_PREFS,
  cookieValue,
  pickTheme,
  themeAttr,
  themeCookie,
  type ThemePref,
} from "../lib/theme";
import { useLang } from "./i18n";

interface ThemeCtx {
  pref: ThemePref;
  setPref: (p: ThemePref) => void;
}

const Ctx = createContext<ThemeCtx | null>(null);

function applyToDocument(pref: ThemePref) {
  const attr = themeAttr(pref);
  if (attr) document.documentElement.dataset.theme = attr;
  else delete document.documentElement.dataset.theme;
}

export function ThemeProvider({
  initial,
  children,
}: {
  initial: ThemePref;
  children: ReactNode;
}) {
  const [pref, setPrefState] = useState<ThemePref>(initial);
  // 现在的选择。下面的同步挂在事件上,读不到最新的 state,所以另存一份。
  const current = useRef<ThemePref>(initial);
  // 这个标签页里 cookie 写不写得进去。浏览器禁了 cookie 时写不进去:选择只在这个
  // 标签页里有效,同步就不能再照 cookie 来 —— 读出来永远是空,会把刚选的改回
  // 「跟随系统」。
  const persisted = useRef(true);
  const adopt = useCallback((p: ThemePref) => {
    current.current = p;
    setPrefState(p);
    applyToDocument(p);
  }, []);
  const setPref = useCallback(
    (p: ThemePref) => {
      document.cookie = themeCookie(p);
      persisted.current =
        pickTheme(cookieValue(document.cookie, THEME_COOKIE)) === p;
      adopt(p);
    },
    [adopt],
  );
  // 开着几个标签页的人在其中一个里换了主题:别的标签页回到前台时照 cookie 对一次。
  // cookie 变化没有事件可听,所以挂在「页面重新可见」上(从往返缓存里恢复的页面
  // 走 pageshow)。
  useEffect(() => {
    const sync = () => {
      if (document.visibilityState !== "visible" || !persisted.current) return;
      const now = pickTheme(cookieValue(document.cookie, THEME_COOKIE));
      if (now !== current.current) adopt(now);
    };
    document.addEventListener("visibilitychange", sync);
    window.addEventListener("pageshow", sync);
    return () => {
      document.removeEventListener("visibilitychange", sync);
      window.removeEventListener("pageshow", sync);
    };
  }, [adopt]);
  const value = useMemo(() => ({ pref, setPref }), [pref, setPref]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useTheme(): ThemeCtx {
  const v = useContext(Ctx);
  if (!v) throw new Error("useTheme must be used inside ThemeProvider");
  return v;
}

// 三个选项的名字。写成字面量调用,i18n 覆盖测试才扫得到。
function usePrefLabel(): (p: ThemePref) => string {
  const { t } = useLang();
  return useCallback(
    (p: ThemePref) =>
      p === "system" ? t("跟随系统") : p === "light" ? t("浅色") : t("深色"),
    [t],
  );
}

/* ------------------------------------------------------------------ 图标 */

// lucide 的线图标(功能图标不用 emoji,见 DESIGN.md)。stroke 用 currentColor,
// 颜色跟着所在的按钮走。
const SVG_PROPS = {
  width: 16,
  height: 16,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 2,
  strokeLinecap: "round",
  strokeLinejoin: "round",
  "aria-hidden": true,
} as const;

function SunIcon({ className }: { className?: string }) {
  return (
    <svg {...SVG_PROPS} className={className}>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
    </svg>
  );
}

function MoonIcon({ className }: { className?: string }) {
  return (
    <svg {...SVG_PROPS} className={className}>
      <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />
    </svg>
  );
}

function MonitorIcon({ className }: { className?: string }) {
  return (
    <svg {...SVG_PROPS} className={className}>
      <rect width="20" height="14" x="2" y="3" rx="2" />
      <path d="M8 21h8M12 17v4" />
    </svg>
  );
}

function PrefIcon({ pref }: { pref: ThemePref }) {
  return pref === "system" ? (
    <MonitorIcon />
  ) : pref === "light" ? (
    <SunIcon />
  ) : (
    <MoonIcon />
  );
}

/* -------------------------------------------------------------- 顶栏的钮 */

// 顶栏右侧的主题钮:一个 32px 的图标钮,点开是三项的小菜单(跟随系统 / 浅色 /
// 深色),当前项蓝色。
//
// 钮上画的是**现在实际的主题**(浅色画太阳,深色画月亮),不是存的偏好:跟随
// 系统时服务端不知道系统是深是浅,按偏好画会水合错位。所以两个图标都渲染,谁
// 显示交给 CSS(globals.css 的 .theme-ico,用 --ww-is-dark 算透明度)。
//
// 和导航分组的下拉同一套行为:只由点击控制,点外面、按 Esc、选了一项都收起。
// 多一条:按 Esc 或选了一项以后,焦点回到这颗钮上 —— 菜单项是按钮,收起时它们从
// 页面上消失,用键盘的人的焦点会跟着丢到页面开头。
export function ThemeMenu() {
  const { pref, setPref } = useTheme();
  const { t } = useLang();
  const label = usePrefLabel();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);
  const btnRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      btnRef.current?.focus();
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  return (
    <div ref={ref} className="nav-group">
      <button
        ref={btnRef}
        type="button"
        className="nav-btn nav-btn--icon"
        aria-label={t("主题")}
        aria-haspopup="true"
        aria-expanded={open}
        title={open ? undefined : t("主题：{name}", { name: label(pref) })}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="theme-ico">
          <SunIcon className="theme-ico__sun" />
          <MoonIcon className="theme-ico__moon" />
        </span>
      </button>
      {open ? (
        <div
          className="nav-group__menu nav-group__menu--end"
          role="menu"
          aria-label={t("主题")}
        >
          {THEME_PREFS.map((p) => (
            <button
              key={p}
              type="button"
              role="menuitemradio"
              aria-checked={pref === p}
              className="nav-group__item theme-menu__item"
              data-active={pref === p}
              onClick={() => {
                setPref(p);
                setOpen(false);
                btnRef.current?.focus();
              }}
            >
              <PrefIcon pref={p} />
              {label(p)}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/* ---------------------------------------------------------- 抽屉里的一行 */

// 窄屏的导航抽屉里没有地方再弹一层菜单,三项直接摊成一条分段钮。
export function ThemeInline() {
  const { pref, setPref } = useTheme();
  const { t } = useLang();
  const label = usePrefLabel();
  return (
    <div className="theme-inline">
      <span className="theme-inline__label">{t("主题")}</span>
      <div className="ds-segmented" role="group" aria-label={t("主题")}>
        {THEME_PREFS.map((p) => (
          <button
            key={p}
            type="button"
            aria-pressed={pref === p}
            onClick={() => setPref(p)}
          >
            {label(p)}
          </button>
        ))}
      </div>
    </div>
  );
}
