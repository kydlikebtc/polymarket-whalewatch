"use client";

// 顶栏上的搜索入口(Coinglass 方向第二期,2026-11-10):一颗长得像输入框的钮,点它、按「/」
// 或者 Ctrl+K(苹果电脑上是 ⌘K)打开搜索面板(SearchPalette.tsx)。
//
// 它占的是顶栏里字标和导航之间那段空当,宽度有多少用多少:够宽就写「搜索市场、事件、钱包」,
// 窄一点只写「搜索」,再窄只剩一个放大镜(globals.css 里按它自己的宽度切换,不看窗口宽度 ——
// 空当有多宽取决于登没登录、账号名多长、哪种语言)。抽屉导航那一档它是菜单钮左边的一颗方钮。
//
// 搜索词留在这一层:面板关了再开,上次的词还在(整段选中,直接打字就是换一个词)。

import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { useLang } from "../i18n";
import { SearchIcon, SearchPalette } from "./SearchPalette";
import { isEditableTarget, shortcutAction } from "./searchView";

export function SearchEntry({ onOpen }: { onOpen?: () => void }) {
  const { t } = useLang();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const btnRef = useRef<HTMLButtonElement | null>(null);
  const wasOpen = useRef(false);

  // 换了页面就收起(点结果已经会关;这条兜住浏览器后退之类)。
  useEffect(() => {
    setOpen(false);
  }, [pathname]);

  useEffect(() => {
    const isMac = /Mac|iPhone|iPad|iPod/.test(navigator.platform);
    const onKey = (e: KeyboardEvent) => {
      const action = shortcutAction(
        e,
        isEditableTarget(e.target as Element | null),
        isMac,
      );
      if (action == null) return;
      e.preventDefault();
      setOpen((v) => (action === "open" ? true : !v));
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  // 打开时让顶栏把抽屉收起来;关上时焦点回到这颗钮。
  useEffect(() => {
    if (open) onOpen?.();
    else if (wasOpen.current) btnRef.current?.focus({ preventScroll: true });
    wasOpen.current = open;
  }, [open, onOpen]);

  const close = useCallback(() => setOpen(false), []);

  return (
    <span className="topbar__search">
      <button
        ref={btnRef}
        type="button"
        className="search-pill"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-keyshortcuts="/ Control+K Meta+K"
        aria-label={t("搜索市场、事件、钱包")}
        title={t(
          "搜索：粘贴 Polymarket 链接或钱包地址，或者输入市场的名字。快捷键是 /",
        )}
        onClick={() => setOpen(true)}
      >
        <SearchIcon />
        <span className="search-pill__label search-pill__label--short">
          {t("搜索")}
        </span>
        <span className="search-pill__label search-pill__label--long">
          {t("搜索市场、事件、钱包")}
        </span>
        <kbd className="search-pill__kbd" aria-hidden>
          /
        </kbd>
      </button>
      {open ? (
        <SearchPalette query={query} onQuery={setQuery} onClose={close} />
      ) : null}
    </span>
  );
}
