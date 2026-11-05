"use client";

import Link from "next/link";
import type { CSSProperties, ReactNode } from "react";
import {
  DOCS_GROUPS,
  DOCS_SECTIONS,
  type DocsGoal,
  type DocsLink,
  type DocsQA,
  type DocsSection,
} from "../docs";
import { useLang } from "../i18n";
import { CaveatChip, PageHead } from "../ui";
import DocScrollSpy from "../api-docs/DocScrollSpy";

// /docs 使用指南 —— 面向访客的上手手册(2026-11-05)。
//
// 数据唯一源在 app/docs.ts(中文),这里只做渲染并逐段过 t() —— 键即中文
// 原文,译文在 lib/i18n/dict/docs.ts。数据层是动态 t(变量),coverage 闸
// 扫不到,由 app/docs.test.ts 的机器闸补上(每段中文必须有英文)。
//
// 与 /guide 的分工:/guide 讲口径(数字怎么算、红线在哪),这里讲用法(从哪
// 开始、点哪里)。每节的小贴士末尾用 guideId 指回 /guide 的同名板块。
//
// 版式沿用 /api-docs 与 /guide 的文档骨架:.doc-layout 左侧粘顶目录(按组
// 分小标,当前节由 DocScrollSpy 点亮)+ 右侧一节一张白卡。卡内:标题条
// (节名 + 一句话 + 「打开 →」)→ 「能做什么 / 怎么使用」两行(左小标槽、
// 右列表,窄屏小标落到上方)→ 灰色小贴士条。层级只来自 1px 分格线与小标。
// 窄屏(≤900px)目录收进一个折叠的 <details>,不让 27 行目录把正文推到
// 第二屏以下。

// 渲染顺序 = 组序 × 组内数据序。ScrollSpy 依赖「按文档顺序」给出锚点。
const ORDERED: DocsSection[] = DOCS_GROUPS.flatMap((g) =>
  DOCS_SECTIONS.filter((s) => s.group === g.id),
);
const SPY_IDS = ORDERED.map((s) => s.id);

/** 站外链接(TG 频道)新标签页打开;站内路由走 next/link;本页锚点走原生 <a>。 */
function isExternal(href: string): boolean {
  return /^https?:\/\//.test(href);
}

function SmartLink({
  href,
  children,
  style,
}: {
  href: string;
  children: ReactNode;
  style?: CSSProperties;
}) {
  if (isExternal(href)) {
    return (
      <a href={href} target="_blank" rel="noopener noreferrer" style={style}>
        {children}
      </a>
    );
  }
  if (href.startsWith("#")) {
    return (
      <a href={href} style={style}>
        {children}
      </a>
    );
  }
  return (
    <Link href={href} style={style}>
      {children}
    </Link>
  );
}

// 卡内一行:左小标 + 右列表。steps 用有序列表(先后有意义),其余无序。
function DocsBlock({
  label,
  lines,
  ordered,
}: {
  label: string;
  lines: string[];
  ordered?: boolean;
}) {
  const { t } = useLang();
  const items = lines.map((line, i) => <li key={i}>{t(line)}</li>);
  return (
    <div className="docs-block">
      <span className="ds-label">{label}</span>
      {ordered ? (
        <ol className="guide-list">{items}</ol>
      ) : (
        <ul className="guide-list">{items}</ul>
      )}
    </div>
  );
}

function DocsLinks({ links }: { links: DocsLink[] }) {
  const { t } = useLang();
  return (
    <div className="docs-block">
      <span className="ds-label">{t("相关")}</span>
      <div style={{ display: "flex", flexWrap: "wrap", gap: "var(--s-2)" }}>
        {links.map((l) => (
          <SmartLink key={l.href} href={l.href}>
            {t(l.label)} →
          </SmartLink>
        ))}
      </div>
    </div>
  );
}

// 「按目标找页面」—— 问题在左、去处在右;窄屏去处折到问题下面。
// 不用 .ds-table:全站表格 td 不换行(数据表纪律),这里装的是整句问题。
function GoalList({ goals }: { goals: DocsGoal[] }) {
  const { t } = useLang();
  return (
    <ul className="docs-goals">
      {goals.map((g) => (
        <li key={g.want}>
          <span>{t(g.want)}</span>
          <SmartLink href={g.href} style={{ whiteSpace: "nowrap" }}>
            {t(g.label)} →
          </SmartLink>
        </li>
      ))}
    </ul>
  );
}

// 常见问题全部展开 —— 折叠起来就搜不到(Ctrl+F)也扫不完。
function FaqList({ faq }: { faq: DocsQA[] }) {
  const { t } = useLang();
  return (
    <dl className="docs-faq">
      {faq.map((x) => (
        <div key={x.q}>
          <dt>{t(x.q)}</dt>
          <dd>{t(x.a)}</dd>
        </div>
      ))}
    </dl>
  );
}

function DocsCard({ s }: { s: DocsSection }) {
  const { t } = useLang();
  const titleId = `${s.id}-title`;
  return (
    <section
      id={s.id}
      aria-labelledby={titleId}
      className="ds-card"
      style={{ overflow: "hidden", scrollMarginTop: 72 }}
    >
      <div className="card-bar" style={{ alignItems: "flex-start" }}>
        <div style={{ flex: "1 1 auto", minWidth: 0 }}>
          <h3
            id={titleId}
            style={{ margin: 0, fontSize: 18, fontWeight: 600, lineHeight: 1.4 }}
          >
            {t(s.title)}
          </h3>
          <p
            className="muted"
            style={{
              margin: "2px 0 0",
              fontSize: "var(--t-base)",
              lineHeight: "var(--lh-snug)",
            }}
          >
            {t(s.lead)}
          </p>
        </div>
        {s.href ? (
          <SmartLink
            href={s.href}
            style={{ fontSize: "var(--t-base)", whiteSpace: "nowrap" }}
          >
            {isExternal(s.href) ? t("打开 ↗") : t("打开 →")}
          </SmartLink>
        ) : null}
      </div>

      <div className="docs-body">
        {s.what?.length ? (
          <DocsBlock label={t("能做什么")} lines={s.what} />
        ) : null}
        {s.steps?.length ? (
          <DocsBlock label={t("怎么使用")} lines={s.steps} ordered />
        ) : null}
        {s.goals?.length ? <GoalList goals={s.goals} /> : null}
        {s.faq?.length ? <FaqList faq={s.faq} /> : null}
        {s.links?.length ? <DocsLinks links={s.links} /> : null}
      </div>

      {s.tips?.length || s.guideId ? (
        <div className="note-strip">
          {s.tips?.length ? (
            <>
              <div className="ds-label" style={{ marginBottom: "var(--s-1)" }}>
                {t("小贴士")}
              </div>
              <ul className="guide-list">
                {s.tips.map((tip, i) => (
                  <li key={i}>{t(tip)}</li>
                ))}
              </ul>
            </>
          ) : null}
          {s.guideId ? (
            <div style={{ marginTop: s.tips?.length ? "var(--s-2)" : 0 }}>
              <Link href={`/guide#${s.guideId}`}>
                {t("数字怎么算、怎么读：功能说明书 →")}
              </Link>
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

// 目录(桌面粘顶 / 窄屏折叠共用同一份分组列表)。
function TocGroups({ withSpy }: { withSpy?: boolean }) {
  const { t } = useLang();
  return (
    <>
      {DOCS_GROUPS.map((g, gi) => (
        <div key={g.id}>
          <div
            className="ds-label"
            style={{
              padding: `${gi === 0 ? 0 : 14}px 12px var(--s-2)`,
            }}
          >
            {t(g.title)}
          </div>
          <ol>
            {ORDERED.filter((s) => s.group === g.id).map((s) => (
              <li key={s.id}>
                <a href={`#${s.id}`} style={{ padding: "6px 12px" }}>
                  {t(s.title)}
                </a>
              </li>
            ))}
          </ol>
        </div>
      ))}
      {withSpy ? <DocScrollSpy ids={SPY_IDS} /> : null}
    </>
  );
}

export default function DocsView() {
  const { t } = useLang();
  return (
    <main className="ds-main">
      <PageHead
        title={t("使用指南")}
        aside={
          <CaveatChip label={t("只读 · 非投资建议")}>
            <p>
              {t(
                "WhaleWatch 只读取 Polymarket 的公开数据，不交易、不托管资金。页面上的战绩都是纸面统计，不构成投资建议。",
              )}
            </p>
          </CaveatChip>
        }
        desc={t(
          "每个页面能做什么、怎么用。第一次来先读「三分钟上手」，想找某个功能就看「按目标找页面」。",
        )}
        actions={
          <>
            <Link className="ds-btn" href="/glossary">
              {t("说明")} →
            </Link>
            <Link className="ds-btn" href="/guide">
              {t("功能说明书")} →
            </Link>
          </>
        }
      />

      <div className="doc-layout">
        {/* 桌面:粘顶目录。DocScrollSpy 认的是页面上第一个 .doc-toc,
            所以窄屏那份折叠目录刻意不带这个类。 */}
        <nav
          className="ds-card doc-toc docs-toc-desktop"
          aria-label={t("目录")}
          style={{
            background: "var(--ww-surface-muted)",
            padding: "var(--s-4) 0",
          }}
        >
          <TocGroups withSpy />
        </nav>

        <div
          style={{
            minWidth: 0,
            display: "flex",
            flexDirection: "column",
            gap: "var(--s-4)",
          }}
        >
          <details className="ds-card docs-toc-mobile">
            <summary>
              {t("目录")} · {t("共 {n} 节", { n: ORDERED.length })}
            </summary>
            <nav aria-label={t("目录")} className="docs-toc-mobile__list">
              <TocGroups />
            </nav>
          </details>

          {DOCS_GROUPS.map((g) => (
            <div
              key={g.id}
              style={{
                display: "flex",
                flexDirection: "column",
                gap: "var(--s-4)",
              }}
            >
              <h2 className="ds-label docs-group">{t(g.title)}</h2>
              {ORDERED.filter((s) => s.group === g.id).map((s) => (
                <DocsCard key={s.id} s={s} />
              ))}
            </div>
          ))}
        </div>
      </div>
    </main>
  );
}
