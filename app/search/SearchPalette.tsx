"use client";

// 顶栏的搜索面板(Coinglass 方向第二期,2026-11-10)。接替 /market 粘贴页做入口:
//   - 粘贴钱包地址、conditionId、Polymarket 的事件链接、本站自己的链接:认出来就列一行,
//     回车直接去那一页;
//   - 粘贴 Polymarket 的单个市场链接(或一个 slug):去上游查一次是哪个市场(/api/market/resolve),
//     查到就去市场卡,查到的是一个有几个市场的事件就列出来挑;
//   - 其余的当成名字,在本站行情快照里成交最大的 1,000 个市场里找(/api/search,零上游)。
//     不在那一千个里的市场按名字找不到,面板上直说,并且提示可以粘贴链接。
//
// 认一串输入、每一行去哪一页都在 lib/searchRules.ts 和 searchView.ts(纯函数,有测试),
// 这个文件只管画和取数。去哪一页的地址永远是用认出来的那几段重新拼的站内路径,
// 不会把粘贴进来的东西原样当地址用。
//
// 键盘:焦点一直留在输入框里(combobox 的做法),上下键在行之间走,回车打开,Esc 收起。
// 新的结果还没回来时按了回车,等它回来再打开第一行,不会打开上一个词留下的旧行。
//
// 面板画到 <body> 上(portal):它要压在页面上所有弹窗的上面,而顶栏自己是一个叠放层。

import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import Link from "../Link";
import { useRouter } from "next/navigation";
import { catLabelFine } from "../../lib/categoryLabel";
import {
  SEARCH_MIN_QUERY,
  classifySearchInput,
  isConditionId,
  searchTokens,
} from "../../lib/searchRules";
import type { SiteSearch } from "../../lib/siteSearch";
import { count, priceCents, usdShort } from "../format";
import { useLang } from "../i18n";
import { LOAD_ERROR_TITLE, classifyLoadError } from "../loadError";
import { lockPageScroll } from "../scrollLock";
import {
  flatRows,
  highlightParts,
  lookupAnswerStart,
  moveActive,
  paletteSections,
  textQueryOf,
  type LookupCandidate,
  type LookupState,
  type PaletteRow,
  type PaletteSectionId,
} from "./searchView";

/** 停手这么久才去找(敲字的间隔一般比这短)。 */
const DEBOUNCE_MS = 160;
/** 搜过的词在浏览器里记半分钟(和接口那份索引的寿命一样),退格回去不用再问。 */
const CACHE_TTL_MS = 30_000;
const CACHE_MAX = 60;
const cache = new Map<string, { at: number; data: SiteSearch }>();

function cached(q: string): SiteSearch | null {
  const hit = cache.get(q);
  if (!hit) return null;
  if (Date.now() - hit.at > CACHE_TTL_MS) {
    cache.delete(q);
    return null;
  }
  return hit.data;
}

function remember(q: string, data: SiteSearch): void {
  cache.delete(q);
  while (cache.size >= CACHE_MAX) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
  cache.set(q, { at: Date.now(), data });
}

/** 在本站的表里找 q。result 是最近一次搜到的(可能还是上一个词的);error 只算当前这个词的。 */
function useSiteSearch(q: string | null): {
  result: SiteSearch | null;
  error: string | null;
  retry: () => void;
} {
  const [result, setResult] = useState<SiteSearch | null>(() =>
    q == null ? null : cached(q),
  );
  const [error, setError] = useState<{ q: string; message: string } | null>(
    null,
  );
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (q == null) return;
    const hit = cached(q);
    if (hit) {
      setResult(hit);
      setError(null);
      return;
    }
    const ctl = new AbortController();
    const timer = setTimeout(() => {
      fetch(`/api/search?q=${encodeURIComponent(q)}`, { signal: ctl.signal })
        .then(async (res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          return (await res.json()) as SiteSearch;
        })
        .then((data) => {
          remember(q, data);
          setResult(data);
          setError(null);
        })
        .catch((e: unknown) => {
          if (ctl.signal.aborted) return;
          setError({ q, message: e instanceof Error ? e.message : String(e) });
        });
    }, DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      ctl.abort();
    };
  }, [q, attempt]);
  const retry = useCallback(() => {
    setError(null);
    setAttempt((n) => n + 1);
  }, []);
  return {
    result,
    error: error != null && error.q === q ? error.message : null,
    retry,
  };
}

export function SearchIcon({ size = 16 }: { size?: number }) {
  return (
    <svg
      aria-hidden
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <circle cx="11" cy="11" r="8" />
      <path d="m21 21-4.3-4.3" />
    </svg>
  );
}

/** 一行字,配上搜索词的那几段加重。 */
function Marked({ text, tokens }: { text: string; tokens: readonly string[] }) {
  return (
    <>
      {highlightParts(text, tokens).map((part, i) =>
        part.hit ? (
          <mark key={i} className="sp-mark">
            {part.text}
          </mark>
        ) : (
          <span key={i}>{part.text}</span>
        ),
      )}
    </>
  );
}

const isCandidate = (c: unknown): c is LookupCandidate =>
  typeof c === "object" &&
  c !== null &&
  typeof (c as LookupCandidate).conditionId === "string" &&
  typeof (c as LookupCandidate).question === "string";

/** 普通的左键点击(不带 Ctrl、⌘、Shift,不是中键):这种才收起面板,别的是「新标签打开」。 */
const plainClick = (e: ReactMouseEvent): boolean =>
  e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;

export function SearchPalette({
  query,
  onQuery,
  onClose,
}: {
  query: string;
  onQuery: (q: string) => void;
  onClose: () => void;
}) {
  const { t, localPath } = useLang();
  const router = useRouter();
  const listId = useId();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const [lookup, setLookup] = useState<LookupState>({ status: "idle" });
  const lookupSeq = useRef(0);
  const [active, setActive] = useState(0);
  /** 结果还没回来时按了回车:记下是哪个词,等它的结果回来再打开第一行。 */
  const enterFor = useRef<string | null>(null);
  // 手机上输入框只有两百多像素宽,长的那句提示语放不下;输入框聚焦着的时候浏览器又不给
  // 提示语加省略号(失焦了才加),会从半个字上切开。所以窄屏换一句短的。面板每次打开都
  // 重新挂载,打开时读一次窗口宽度就够。
  const [narrow] = useState(
    () => window.matchMedia("(max-width: 640px)").matches,
  );

  const input = useMemo(
    () => classifySearchInput(query, window.location.host),
    [query],
  );
  const textQuery = textQueryOf(input);
  const { result, error, retry } = useSiteSearch(textQuery);
  const fresh = textQuery != null && result != null && result.q === textQuery;
  // 当前这个词的结果还没回来(上一个词的可能还列着)。
  const waiting = textQuery != null && !fresh && error == null;
  const shown = textQuery != null && error == null ? result : null;
  const stale = waiting && shown != null;

  const sections = useMemo(
    () => paletteSections(input, shown, lookup),
    [input, shown, lookup],
  );
  const rows = useMemo(() => flatRows(sections), [sections]);
  const rowsKey = rows.map((r) => r.key).join("\n");
  const answerStart = useMemo(
    () => lookupAnswerStart(sections, lookup),
    [sections, lookup],
  );
  // 列出来的行换了一批:回到第一行。上游刚答回来的那几行排在本站自己的结果下面,
  // 这时候选中的挪到它们的第一行。
  useEffect(() => {
    setActive(Math.max(answerStart, 0));
  }, [rowsKey, answerStart]);
  const rowCount = rows.length;
  const activeIndex =
    rowCount === 0 ? -1 : Math.min(Math.max(active, 0), rowCount - 1);
  const tokens = useMemo(
    () => (textQuery == null ? [] : searchTokens(textQuery)),
    [textQuery],
  );

  // 打开时:焦点进输入框,上次的词整段选中(直接打字就是换一个词);锁住页面滚动。
  useEffect(() => {
    const el = inputRef.current;
    el?.focus();
    el?.select();
    return lockPageScroll();
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const go = useCallback(
    (href: string) => {
      router.push(localPath(href));
      onClose();
    },
    [router, onClose, localPath],
  );

  const runLookup = useCallback(
    async (slug: string) => {
      const seq = ++lookupSeq.current;
      setLookup({ status: "busy", slug });
      try {
        const res = await fetch(
          `/api/market/resolve?input=${encodeURIComponent(slug)}`,
        );
        if (res.status === 429) throw new Error("HTTP 429");
        const j = (await res.json()) as {
          conditionId?: unknown;
          candidates?: unknown;
          eventSlug?: unknown;
          error?: unknown;
          notFound?: unknown;
        };
        // 查的这会儿输入已经换了:这个答案不要了。
        if (seq !== lookupSeq.current) return;
        if (isConditionId(j.conditionId)) {
          go(`/market/${j.conditionId.toLowerCase()}`);
          return;
        }
        if (Array.isArray(j.candidates)) {
          setLookup({
            status: "candidates",
            slug,
            candidates: j.candidates.filter(isCandidate),
            eventSlug: typeof j.eventSlug === "string" ? j.eventSlug : null,
          });
          return;
        }
        setLookup({
          status: "error",
          slug,
          message: typeof j.error === "string" ? j.error : `HTTP ${res.status}`,
          notFound: j.notFound === true,
        });
      } catch (e) {
        if (seq !== lookupSeq.current) return;
        setLookup({
          status: "error",
          slug,
          message: e instanceof Error ? e.message : String(e),
          notFound: false,
        });
      }
    },
    [go],
  );

  const activate = useCallback(
    (row: PaletteRow) => {
      if (row.kind === "lookup") void runLookup(row.slug);
      else go(row.href);
    },
    [go, runLookup],
  );

  // 等的那个词的结果回来了:补上刚才那一下回车。
  useEffect(() => {
    if (!fresh || enterFor.current == null) return;
    const wanted = enterFor.current;
    enterFor.current = null;
    if (wanted === textQuery && rows.length > 0) activate(rows[0]);
  }, [fresh, textQuery, rows, activate]);

  const onInputChange = (value: string) => {
    enterFor.current = null;
    // 输入换了:还在路上的那次上游查询作废。
    lookupSeq.current += 1;
    setLookup({ status: "idle" });
    onQuery(value);
  };

  const onInputKey = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    // 输入法还在选字:这一下回车是确认候选字,不是打开。
    if (e.nativeEvent.isComposing) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      setActive(
        moveActive(activeIndex, e.key === "ArrowDown" ? 1 : -1, rows.length),
      );
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      if (waiting) {
        enterFor.current = textQuery;
        return;
      }
      if (activeIndex >= 0) activate(rows[activeIndex]);
    }
  };

  // Tab 留在面板里。能停的只有输入框、关闭钮和偶尔出现的「重试」;结果行用上下键走。
  const onPanelKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "Tab") return;
    const stops = Array.from(
      panelRef.current?.querySelectorAll<HTMLElement>(
        'input, button:not([tabindex="-1"]):not([disabled])',
      ) ?? [],
    );
    if (stops.length === 0) return;
    const at = stops.indexOf(document.activeElement as HTMLElement);
    const next = e.shiftKey
      ? at <= 0
        ? stops.length - 1
        : at - 1
      : at === stops.length - 1
        ? 0
        : at + 1;
    e.preventDefault();
    stops[next].focus();
  };

  // 选中的那一行要看得见(上下键走到的,或者上游刚答回来的)。
  useEffect(() => {
    if (activeIndex < 0) return;
    const row = (i: number) => document.getElementById(`${listId}-${i}`);
    // 上游答回来的那几行在列表最底下:先把最后一行滚进来,再保证它们的第一行看得见,
    // 一屏里露得最多。
    if (answerStart > 0 && activeIndex === answerStart)
      row(rowCount - 1)?.scrollIntoView({ block: "nearest" });
    row(activeIndex)?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, listId, rowsKey, answerStart, rowCount]);

  const catText = (category: string | null, sub: string | null): string =>
    catLabelFine(category, sub)
      .split("·")
      .map((seg) => t(seg))
      .join("·");

  const sectionLabel = (id: PaletteSectionId, n: number): string | null => {
    switch (id) {
      case "events":
        return t("事件");
      case "markets":
        return t("市场");
      case "wallets":
        return t("钱包");
      case "candidates":
        return t("这个事件里有 {n} 个市场，选一个", { n });
      default:
        return null;
    }
  };

  const walletStatus = (status: "whitelist" | "pool" | "candidate"): string =>
    status === "whitelist"
      ? t("白名单")
      : status === "pool"
        ? t("池内")
        : t("候选");

  function rowBody(row: PaletteRow): ReactNode {
    switch (row.kind) {
      case "direct":
        return (
          <>
            <span className="sp-row__main">
              <span className="sp-row__title">
                {row.target === "wallet"
                  ? t("打开钱包档案")
                  : row.target === "market"
                    ? t("打开市场卡")
                    : t("打开事件页")}
              </span>
              <span className="sp-row__sub sp-row__id">{row.id}</span>
            </span>
            <span className="sp-row__go" aria-hidden>
              ↵
            </span>
          </>
        );
      case "lookup": {
        const busy = lookup.status === "busy" && lookup.slug === row.slug;
        return (
          <>
            <span className="sp-row__main">
              <span className="sp-row__title">
                {busy
                  ? t("正在向 Polymarket 查…")
                  : t("去 Polymarket 查这个市场")}
              </span>
              <span className="sp-row__sub sp-row__id">{row.slug}</span>
            </span>
            <span className="sp-row__go" aria-hidden>
              ↵
            </span>
          </>
        );
      }
      case "candidate":
        return (
          <span className="sp-row__main">
            <span className="sp-row__title">
              {row.question || row.conditionId}
            </span>
          </span>
        );
      case "market": {
        const { hit } = row;
        const showEvent =
          hit.eventTitle != null && hit.eventTitle !== hit.title;
        return (
          <>
            <span className="sp-row__main">
              <span className="sp-row__title">
                <Marked text={hit.title} tokens={tokens} />
              </span>
              {showEvent || hit.category || hit.shortWindow ? (
                <span className="sp-row__sub">
                  {showEvent ? (
                    <span>
                      <Marked text={hit.eventTitle as string} tokens={tokens} />
                    </span>
                  ) : null}
                  {hit.category ? (
                    <span>{catText(hit.category, hit.subcategory)}</span>
                  ) : null}
                  {hit.shortWindow ? (
                    <span className="ds-tag ds-tag--xs">{t("短周期盘")}</span>
                  ) : null}
                </span>
              ) : null}
            </span>
            <span className="sp-row__side">
              <span className="sp-row__side-main">
                {hit.outcome0 ? (
                  <span className="sp-row__outcome">{hit.outcome0}</span>
                ) : null}
                {priceCents(hit.price)}
              </span>
              <span className="sp-row__side-sub">
                {t("24h 成交")} {usdShort(hit.vol24)}
              </span>
            </span>
          </>
        );
      }
      case "event": {
        const { hit } = row;
        return (
          <>
            <span className="sp-row__main">
              <span className="sp-row__title">
                <Marked text={hit.title} tokens={tokens} />
              </span>
              {hit.category ? (
                <span className="sp-row__sub">
                  <span>{catText(hit.category, hit.subcategory)}</span>
                </span>
              ) : null}
            </span>
            <span className="sp-row__side">
              <span className="sp-row__side-main">
                {t("{n} 个市场", { n: count(hit.markets) })}
              </span>
              <span className="sp-row__side-sub">
                {t("24h 成交")} {usdShort(hit.vol24)}
              </span>
            </span>
          </>
        );
      }
      case "wallet": {
        const { hit } = row;
        const cut = textQuery != null ? Math.min(textQuery.length, 42) : 0;
        return (
          <>
            <span className="sp-row__main">
              <span className="sp-row__title sp-row__id">
                <mark className="sp-mark">{hit.address.slice(0, cut)}</mark>
                {hit.address.slice(cut)}
              </span>
            </span>
            <span className="sp-row__side">
              <span className="sp-row__side-main">
                {walletStatus(hit.status)}
              </span>
              {hit.score != null ? (
                <span className="sp-row__side-sub">
                  {t("评分 {n}", { n: hit.score.toFixed(1) })}
                </span>
              ) : null}
            </span>
          </>
        );
      }
      case "all":
        return (
          <span className="sp-row__main">
            <span className="sp-row__title sp-row__title--link">
              {t("在全市场总表里看全部 {n} 个", { n: count(row.total) })} →
            </span>
          </span>
        );
    }
  }

  let index = -1;
  const list = sections.map((sec) => {
    const label = sectionLabel(sec.id, sec.rows.length);
    const labelId = `${listId}-sec-${sec.id}`;
    return (
      <div
        key={sec.id}
        className="sp-sec"
        role="group"
        aria-labelledby={label ? labelId : undefined}
      >
        {label ? (
          <div className="sp-sec__label" id={labelId}>
            {label}
          </div>
        ) : null}
        {sec.rows.map((row) => {
          index += 1;
          const i = index;
          const selected = i === activeIndex;
          return (
            <div
              key={row.key}
              id={`${listId}-${i}`}
              className="sp-row"
              role="option"
              aria-selected={selected}
              onMouseMove={() => {
                if (!selected) setActive(i);
              }}
            >
              {row.kind === "lookup" ? (
                <button
                  type="button"
                  className="sp-row__hit"
                  tabIndex={-1}
                  onClick={() => activate(row)}
                >
                  {rowBody(row)}
                </button>
              ) : (
                <Link
                  href={row.href}
                  className="sp-row__hit"
                  tabIndex={-1}
                  prefetch={false}
                  onClick={(e) => {
                    if (plainClick(e)) onClose();
                  }}
                >
                  {rowBody(row)}
                </Link>
              )}
            </div>
          );
        })}
      </div>
    );
  });

  // ---- 行上面的那几句话:现在是什么情况、还能怎么办 ----
  const resultRows = fresh
    ? result.events.length + result.markets.length + result.wallets.length
    : 0;
  const lookupSlug =
    input?.kind === "lookup"
      ? input.slug
      : input?.kind === "text" && input.slugLike
        ? input.q
        : null;
  const lookupError =
    lookup.status === "error" && lookup.slug === lookupSlug ? lookup : null;

  const errorLine = (message: string, onRetry: () => void): ReactNode => (
    <div className="sp-note sp-note--error" role="alert">
      <span>
        {message === "HTTP 429"
          ? t("请求太频繁，稍等一分钟再试。")
          : t(LOAD_ERROR_TITLE[classifyLoadError(message)])}
      </span>
      <button type="button" className="ds-btn ds-btn--sm" onClick={onRetry}>
        {t("重试")}
      </button>
    </div>
  );

  let notes: ReactNode = null;
  if (input == null) {
    notes = (
      <div className="sp-guide">
        <div className="sp-guide__title">{t("可以粘贴，也可以打字")}</div>
        <dl className="sp-guide__list">
          <dt>{t("Polymarket 的市场或事件链接")}</dt>
          <dd>{t("去市场卡或事件页")}</dd>
          <dt>{t("钱包地址，或区块浏览器的地址页链接")}</dt>
          <dd>{t("去钱包档案")}</dd>
          <dt>{t("conditionId（0x 加 64 位）")}</dt>
          <dd>{t("去市场卡")}</dd>
          <dt>{t("市场或事件的名字（英文）")}</dt>
          <dd>{t("在成交最大的 1,000 个市场里找")}</dd>
        </dl>
      </div>
    );
  } else if (input.kind === "profile-name") {
    notes = (
      <div className="sp-note">
        {t(
          "这个链接里只有用户名「{name}」，没有钱包地址，本站认不出是哪个钱包。到 Polymarket 的个人主页上复制 0x 开头的地址，再粘贴进来。",
          { name: input.name },
        )}
      </div>
    );
  } else if (input.kind === "text" && input.q.length < SEARCH_MIN_QUERY) {
    notes = <div className="sp-note">{t("至少输入 2 个字符。")}</div>;
  } else if (error != null) {
    notes = errorLine(error, retry);
  } else if (lookupError != null) {
    notes = lookupError.notFound ? (
      <div className="sp-note">
        {t("Polymarket 上没有「{slug}」这个市场或事件。", {
          slug: lookupError.slug,
        })}
        {input.kind === "lookup" && rows.length > 0
          ? ` ${t("链接里带的事件可以打开：")}`
          : null}
      </div>
    ) : (
      errorLine(lookupError.message, () => void runLookup(lookupError.slug))
    );
  } else if (fresh && resultRows === 0 && input.kind === "text") {
    notes = (
      <div className="sp-note">
        {result.asOf == null
          ? t(
              "本站还没有行情快照，现在按名字找不到市场。链接和地址照样能打开。",
            )
          : input.hexPrefix
            ? t(
                "没有以 {q} 开头的市场，聪明钱池和候选里也没有这个开头的钱包。完整的钱包地址（0x 加 40 位）或 conditionId（0x 加 64 位）粘贴进来可以直接打开。",
                { q: input.q },
              )
            : input.slugLike
              ? t(
                  "成交最大的 {n} 个市场里没有配得上「{q}」的。它像一个 slug，可以去 Polymarket 查：",
                  { n: count(result.scope), q: input.q },
                )
              : t(
                  "成交最大的 {n} 个市场里没有名字带「{q}」的。不在这些市场里的，粘贴它在 Polymarket 的链接就能打开。",
                  { n: count(result.scope), q: input.q },
                )}
      </div>
    );
  } else if (waiting && rows.length === 0) {
    notes = <div className="sp-note sp-note--quiet">{t("正在找…")}</div>;
  }

  const footText =
    fresh && resultRows > 0
      ? t("在成交最大的 {n} 个市场里找的", { n: count(result.scope) })
      : null;

  return createPortal(
    <div
      className="sp-root"
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        className="sp-panel"
        role="dialog"
        aria-modal="true"
        aria-label={t("搜索")}
        onKeyDown={onPanelKey}
      >
        <div className="sp-head">
          <span className="sp-head__icon">
            <SearchIcon size={18} />
          </span>
          <input
            ref={inputRef}
            className="sp-input"
            type="text"
            role="combobox"
            aria-expanded={rows.length > 0}
            aria-controls={listId}
            aria-activedescendant={
              activeIndex >= 0 ? `${listId}-${activeIndex}` : undefined
            }
            aria-autocomplete="list"
            aria-label={t("搜索市场、事件、钱包")}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            enterKeyHint="search"
            value={query}
            onChange={(e) => onInputChange(e.target.value)}
            onKeyDown={onInputKey}
            placeholder={
              narrow
                ? t("粘贴链接、地址，或输入名字")
                : t("粘贴 Polymarket 链接或钱包地址，或输入市场的名字")
            }
          />
          <button
            type="button"
            className="sp-close"
            onClick={onClose}
            aria-label={t("关闭")}
            title={t("关闭")}
          >
            <svg
              aria-hidden
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth={2}
              strokeLinecap="round"
            >
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>
        <div className="sp-body">
          {notes}
          <div
            id={listId}
            className="sp-list"
            role="listbox"
            aria-label={t("搜索结果")}
            aria-busy={waiting}
            data-stale={stale}
          >
            {list}
          </div>
        </div>
        <div className="sp-foot">
          <span className="sp-foot__text" role="status" aria-live="polite">
            {footText}
          </span>
          <span className="sp-foot__keys" aria-hidden>
            <kbd className="sp-kbd">↑</kbd>
            <kbd className="sp-kbd">↓</kbd>
            {t("选择")}
            <kbd className="sp-kbd">↵</kbd>
            {t("打开")}
            <kbd className="sp-kbd">Esc</kbd>
            {t("关闭")}
          </span>
        </div>
      </div>
    </div>,
    document.body,
  );
}
