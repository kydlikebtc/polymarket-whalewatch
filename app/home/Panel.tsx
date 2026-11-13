"use client";

import { useRef, type ReactNode } from "react";
import { PanelActions } from "../charts/PanelActions";
import type { PanelEmbed } from "../charts/panelExport";
import { useLang } from "../i18n";
import { CaveatChip } from "../ui";

// 仪表盘上的一块面板:标题条(标题、口径标签,右边放这块自己的切换)、内容、底下的状态条。
// 壳是全站那张白卡(.ds-card)和卡内标题条(.card-bar);三栏、两栏怎么排在
// globals.css 的「首页仪表盘」一节。
//
// 口径放在标题旁边的口径标签里(点开才展开),不常驻在卡底:一屏上有五块面板,每块底下
// 都压一段说明的话,数就被挤到第二屏去了。卡底那一条只留给「现在这一块缺了什么」
// (快照没读完、没有可比的读数、还有更早的没列出来)和图例。
//
// 画着图的面板给 actions(图表化 V5):标题条最右边多三个小按钮,下载 PNG、全屏、复制嵌入
// 代码(给了 embed 才有),在 ../charts/PanelActions.tsx。列表、表格那种面板不给。
export function Panel({
  title,
  caveat,
  tools,
  note,
  className,
  busy,
  actions,
  children,
}: {
  title: string;
  /** 这一块的口径:点标题旁边的「口径」展开。 */
  caveat?: ReactNode;
  /** 标题条右边:时间窗切换、提示音、链接。 */
  tools?: ReactNode;
  /** 卡底的一条:这一块现在缺了什么,或者图例。 */
  note?: ReactNode;
  className?: string;
  /** 里面还是上一组筛选的数,新的在路上:内容调暗,别让人当成新的读。 */
  busy?: boolean;
  /** 这是一张图:标题条上放下载 PNG、全屏(和有嵌入卡时的复制嵌入代码)。 */
  actions?: boolean | { embed: PanelEmbed };
  children: ReactNode;
}) {
  const { t } = useLang();
  const self = useRef<HTMLElement | null>(null);
  return (
    <section
      ref={self}
      className={
        className ? `ds-card ov-panel ${className}` : "ds-card ov-panel"
      }
      aria-busy={busy || undefined}
    >
      <header className="card-bar ov-panel__bar">
        <h2 className="ov-panel__title">{title}</h2>
        {caveat ? <CaveatChip label={t("口径")}>{caveat}</CaveatChip> : null}
        {tools || actions ? (
          <div className="ov-panel__tools">
            {tools}
            {actions ? (
              <PanelActions
                target={self}
                title={title}
                embed={typeof actions === "object" ? actions.embed : undefined}
              />
            ) : null}
          </div>
        ) : null}
      </header>
      <div className="ov-panel__body">{children}</div>
      {note ? <div className="note-strip ov-panel__note">{note}</div> : null}
    </section>
  );
}

/** 面板里没有东西可列的时候:一句话说清为什么,不留白。 */
export function PanelEmpty({ children }: { children: ReactNode }) {
  return <div className="ov-panel__empty">{children}</div>;
}
