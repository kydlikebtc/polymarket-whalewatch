"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { xIntentUrl } from "../../lib/storyText";
import type {
  StoryAdminReport,
  StoryAdminView,
} from "../api/admin/stories/route";
import { copyToClipboard, Tag } from "../ui";
import { SectionHead } from "./bits";
import { sectionView } from "./sectionGate";
import { authHeaders } from "./shared";
import { pickLine, STORY_STATUS_LABEL } from "./storiesView";

// 「对外产出 → 鲸鱼故事」(下一轮优化 R17,lib/story.ts):每天挑出来的一次大额买入,先在这里过目。
// 点「公开」网页才打得开;帖子由运营者自己发,这里只给图和文案。

function CopyPost({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="ds-btn ds-btn--sm"
      onClick={async () => {
        if (!(await copyToClipboard(text))) return;
        setDone(true);
        setTimeout(() => setDone(false), 1_500);
      }}
    >
      {done ? "已复制" : label}
    </button>
  );
}

function StorySide({ s, lang }: { s: StoryAdminView; lang: "zh" | "en" }) {
  const side = s[lang];
  const name = lang === "zh" ? "中文" : "英文";
  return (
    <div className="story-side">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={side.image}
        alt={`${s.headline}（${name}分享图）`}
        width={1200}
        height={675}
        loading="lazy"
      />
      <pre className="story-post">{side.post}</pre>
      <div className="story-actions">
        <CopyPost text={side.post} label={`复制${name}文案`} />
        <a
          className="ds-btn ds-btn--sm"
          href={side.image}
          download={`whale-story-${s.day}-${lang}.png`}
        >
          下载图
        </a>
        <a
          className="ds-btn ds-btn--sm"
          href={xIntentUrl(side.post)}
          target="_blank"
          rel="noreferrer"
        >
          去 X 写帖
        </a>
        <a href={side.page} target="_blank" rel="noreferrer">
          看网页
        </a>
      </div>
    </div>
  );
}

export default function StoriesCard({ token }: { token: string }) {
  const [data, setData] = useState<StoryAdminReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const alive = useRef(true);

  const call = useCallback(
    async (body?: object) => {
      const res = await fetch("/api/admin/stories", {
        method: body ? "POST" : "GET",
        headers: {
          ...authHeaders(token),
          ...(body ? { "content-type": "application/json" } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });
      const j = (await res.json()) as StoryAdminReport & { error?: string };
      if (!res.ok || !j.stories)
        throw new Error(j.error ?? `HTTP ${res.status}`);
      return j;
    },
    [token],
  );

  useEffect(() => {
    alive.current = true;
    call().then(
      (j) => {
        if (!alive.current) return;
        setData(j);
        setError(null);
      },
      (e) => {
        if (alive.current) setError(e instanceof Error ? e.message : String(e));
      },
    );
    return () => {
      alive.current = false;
    };
  }, [call]);

  const run = async (body: object, done: string) => {
    setBusy(true);
    setMsg(null);
    try {
      const j = await call(body);
      if (!alive.current) return;
      setData(j);
      setMsg(done);
    } catch (e) {
      if (alive.current)
        setMsg(`没有成功：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      if (alive.current) setBusy(false);
    }
  };

  const view = sectionView(data, error);
  const ready = view.kind === "ready" ? view.data : null;

  return (
    <section
      className="ds-card"
      style={{ padding: "var(--s-5)", marginBottom: "var(--s-5)" }}
    >
      <SectionHead
        title="鲸鱼故事 · 每天一次值得讲的大额买入"
        hint="每天上午 9 点（新加坡）以后，从过去 24 小时里挑一次合计 $50,000 以上的买入，到 Polymarket 把逐笔成交重新核对一遍，做成一页网页、中英两张图和两份文案，发到勾了「运维」的 Telegram。押对押错不影响挑中谁。点「公开」之前只有带预览码的地址打得开；系统不会自己发帖。"
      />
      {view.kind === "loading" && <div className="ds-empty">正在读故事…</div>}
      {view.kind === "error" && (
        <div className="ds-empty">加载失败：{view.message}</div>
      )}
      {ready && (
        <>
          <p className="story-pick">
            {pickLine(ready)}{" "}
            <button
              type="button"
              className="ds-btn ds-btn--sm"
              disabled={busy}
              onClick={() =>
                run(
                  { daily: !ready.daily },
                  ready.daily ? "以后每天不挑了" : "从下一次到点开始每天挑",
                )
              }
            >
              {ready.daily ? "停掉每天挑" : "打开每天挑"}
            </button>
          </p>
          {msg && <p className="muted">{msg}</p>}
          {ready.stories.map((s) => (
            <article key={s.day} className="story-item">
              <header>
                <strong>{s.headline}</strong>
                <Tag
                  variant={
                    s.status === "published"
                      ? "brand"
                      : s.status === "draft"
                        ? "warn"
                        : "default"
                  }
                >
                  {STORY_STATUS_LABEL[s.status]}
                </Tag>
                <span className="muted">
                  {s.day} · {s.title} · {s.result}
                </span>
              </header>
              <div className="story-actions">
                {s.status !== "published" && (
                  <button
                    type="button"
                    className="ds-btn ds-btn--primary ds-btn--sm"
                    disabled={busy}
                    onClick={() =>
                      run(
                        { day: s.day, status: "published" },
                        `${s.day} 的网页公开了，文案里的链接现在打得开`,
                      )
                    }
                  >
                    公开网页
                  </button>
                )}
                {s.status === "draft" && (
                  <button
                    type="button"
                    className="ds-btn ds-btn--sm"
                    disabled={busy}
                    onClick={() =>
                      run({ day: s.day, status: "skipped" }, "记下了，不发")
                    }
                  >
                    不发
                  </button>
                )}
                {s.status === "published" && (
                  <button
                    type="button"
                    className="ds-btn ds-btn--sm"
                    disabled={busy}
                    onClick={() =>
                      run(
                        { day: s.day, status: "draft" },
                        "撤回了，网页不再公开",
                      )
                    }
                  >
                    撤回
                  </button>
                )}
              </div>
              {s.status !== "skipped" && (
                <div className="story-sides">
                  <StorySide s={s} lang="zh" />
                  <StorySide s={s} lang="en" />
                </div>
              )}
            </article>
          ))}
        </>
      )}
    </section>
  );
}
