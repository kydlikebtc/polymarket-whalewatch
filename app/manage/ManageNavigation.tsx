"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  LINE_SUBS,
  PIPE_SUBS,
  TABS,
  type LineSub,
  type PipeSub,
  type TabId,
} from "./navigation";

const ICON_PATHS: Record<TabId, string> = {
  overview: "M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",
  lines: "M4 5h16 M4 12h10 M4 19h6 M17 9l4 3-4 3",
  pipes: "M4 4h6v6H4z M14 14h6v6h-6z M7 10v7h7 M14 7h6 M17 4l3 3-3 3",
  users:
    "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2 M22 21v-2a4 4 0 0 0-3-3.87 M9 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8 M17 3.13a4 4 0 0 1 0 7.75",
  billing: "M5 3h14v18l-3-2-4 2-4-2-3 2z M9 8h6 M9 12h6",
  wf: "M4 19V5 M4 19h16 M8 14l4-5 4 3 4-7",
  health: "M3 12h4l3-8 4 16 3-8h4",
};

export function ManageIcon({ name }: { name: TabId }) {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={ICON_PATHS[name]} />
    </svg>
  );
}

export default function ManageNavigation({
  tab,
  lineSub,
  pipeSub,
  onTab,
  onLineSub,
  onPipeSub,
}: {
  tab: TabId;
  lineSub: LineSub;
  pipeSub: PipeSub;
  onTab: (id: TabId, focusContent?: boolean) => void;
  onLineSub: (id: LineSub) => void;
  onPipeSub: (id: PipeSub) => void;
}) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [closedGroup, setClosedGroup] = useState<TabId | null>(null);
  useEffect(() => setClosedGroup(null), [tab, lineSub, pipeSub]);
  const currentTab = TABS.find((item) => item.id === tab)!;
  const currentSub =
    tab === "lines"
      ? LINE_SUBS.find((item) => item.id === lineSub)
      : tab === "pipes"
        ? PIPE_SUBS.find((item) => item.id === pipeSub)
        : null;

  return (
    <aside className="manage-sidebar" aria-label="管理后台导航">
      <div className="manage-sidebar__brand">
        <span className="manage-sidebar__mark">
          <ManageIcon name="overview" />
        </span>
        <div>
          <h1>运营管理</h1>
          <span>WhaleWatch 管理后台</span>
        </div>
      </div>
      <button
        className="manage-mobile-toggle"
        type="button"
        aria-expanded={mobileOpen}
        aria-controls="manage-navigation"
        onClick={() => setMobileOpen((open) => !open)}
      >
        <span>
          <ManageIcon name={tab} />
          {currentTab.label}
          {currentSub && ` / ${currentSub.label}`}
        </span>
        <span>
          {mobileOpen ? "收起菜单" : "切换模块"}
          <span aria-hidden="true"> {mobileOpen ? "−" : "+"}</span>
        </span>
      </button>
      <div
        id="manage-navigation"
        className="manage-sidebar__body"
        data-open={mobileOpen}
      >
        <nav aria-label="运营分区">
          {["工作台", "业务管理", "系统维护"].map((group) => (
            <div className="manage-nav-group" key={group}>
              <p className="manage-nav-group__label">{group}</p>
              <ul className="manage-nav-list">
                {TABS.filter((item) => item.group === group).map((item) => {
                  const active = tab === item.id;
                  const children =
                    item.id === "lines"
                      ? LINE_SUBS
                      : item.id === "pipes"
                        ? PIPE_SUBS
                        : null;
                  const expanded = active && closedGroup !== item.id;
                  return (
                    <li key={item.id}>
                      <button
                        className="manage-nav-item"
                        type="button"
                        data-active={active}
                        aria-current={active && !children ? "page" : undefined}
                        aria-expanded={children ? expanded : undefined}
                        aria-controls={
                          children ? `manage-subnav-${item.id}` : undefined
                        }
                        onClick={() => {
                          setClosedGroup(children && expanded ? item.id : null);
                          // Keep an open mobile menu in view while choosing a group.
                          onTab(
                            item.id,
                            !children ||
                              !window.matchMedia("(max-width: 900px)").matches,
                          );
                          if (!children) setMobileOpen(false);
                        }}
                      >
                        <ManageIcon name={item.id} />
                        <span>{item.label}</span>
                        {children && (
                          <svg
                            className="manage-nav-item__chevron"
                            data-open={expanded}
                            width="14"
                            height="14"
                            viewBox="0 0 16 16"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="1.5"
                            aria-hidden="true"
                          >
                            <path d="m6 4 4 4-4 4" />
                          </svg>
                        )}
                      </button>
                      {children && (
                        <ul
                          id={`manage-subnav-${item.id}`}
                          className="manage-subnav"
                          hidden={!expanded}
                        >
                          {children.map((child) => (
                            <li key={child.id}>
                              <button
                                type="button"
                                aria-current={
                                  active &&
                                  (item.id === "lines" ? lineSub : pipeSub) ===
                                    child.id
                                    ? "page"
                                    : undefined
                                }
                                onClick={() => {
                                  if (item.id === "lines")
                                    onLineSub(child.id as LineSub);
                                  else onPipeSub(child.id as PipeSub);
                                  setMobileOpen(false);
                                }}
                              >
                                {child.label}
                              </button>
                            </li>
                          ))}
                        </ul>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </nav>
        <div className="manage-sidebar__footer">
          <Link href="/status">
            系统状态页 <span aria-hidden="true">↗</span>
          </Link>
          <Link href="/guide">
            功能说明书 <span aria-hidden="true">↗</span>
          </Link>
          <Link href="/">
            返回网站 <span aria-hidden="true">↗</span>
          </Link>
        </div>
      </div>
    </aside>
  );
}
