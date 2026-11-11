import {
  SEARCH_MIN_QUERY,
  isConditionId,
  isSlug,
  isWalletAddress,
  searchInputHref,
  type SearchInput,
} from "../../lib/searchRules";
import { FILTER_RESET_QUERY } from "../../lib/siteFilterRules";
import type {
  SearchEventHit,
  SearchMarketHit,
  SearchWalletHit,
  SiteSearch,
} from "../../lib/siteSearch";

// 搜索面板的纯逻辑(Coinglass 方向第二期,2026-11-10):这一串输入该列出哪几行、键盘怎么
// 在行之间走、哪个按键打开面板、标题里哪几段要加重。没有 React,有测试;面板
// (SearchPalette.tsx)只管画。
//
// 每一行去哪一页,地址都是用认出来的那几段重新拼的站内路径(lib/searchRules.ts 的
// searchInputHref);上游答回来的 conditionId 和 slug 先过一遍格式再用,格式不对的丢掉。

export interface LookupCandidate {
  conditionId: string;
  question: string;
}

/** 拿一个 slug 去上游查市场的进度(/api/market/resolve)。 */
export type LookupState =
  | { status: "idle" }
  | { status: "busy"; slug: string }
  | {
      status: "candidates";
      slug: string;
      candidates: LookupCandidate[];
      eventSlug: string | null;
    }
  | { status: "error"; slug: string; message: string; notFound: boolean };

export type PaletteRow =
  /** 认出来的一串(地址、conditionId、事件链接):直接去那一页。 */
  | {
      kind: "direct";
      key: string;
      target: "wallet" | "market" | "event";
      id: string;
      href: string;
    }
  /** 一个 slug:要先去上游查一次才知道是哪个市场。 */
  | { kind: "lookup"; key: string; slug: string; eventSlug: string | null }
  /** 上游答的是一个事件,里面有几个市场:挑一个。 */
  | {
      kind: "candidate";
      key: string;
      conditionId: string;
      question: string;
      href: string;
    }
  | { kind: "market"; key: string; hit: SearchMarketHit; href: string }
  | { kind: "event"; key: string; hit: SearchEventHit; href: string }
  | { kind: "wallet"; key: string; hit: SearchWalletHit; href: string }
  /** 配得上的市场比列出来的多:去全市场总表看全部(带着同一个搜索词)。 */
  | { kind: "all"; key: string; total: number; href: string };

export type PaletteSectionId =
  | "direct"
  | "candidates"
  | "events"
  | "markets"
  | "wallets"
  | "lookup";

export interface PaletteSection {
  id: PaletteSectionId;
  rows: PaletteRow[];
}

function directRow(
  input: Extract<SearchInput, { kind: "wallet" | "market" | "event" }>,
): PaletteRow {
  const id =
    input.kind === "wallet"
      ? input.address
      : input.kind === "market"
        ? input.conditionId
        : input.slug;
  return {
    kind: "direct",
    key: `direct:${input.kind}:${id}`,
    target: input.kind,
    id,
    href: searchInputHref(input) as string,
  };
}

/**
 * 全市场总表带着同一个搜索词的地址。总表默认不显示成交很小的和短周期盘,这里把两样都
 * 打开,那边列出来的才和面板数的是同一批。最后的 cat=all 明说「不带全局筛选」:不写的话
 * 总表会用访客记着的筛选(某个品类、只看自选),列出来的就比面板数的少。
 */
export function allMarketsHref(q: string): string {
  return `/markets?${new URLSearchParams({ q, thin: "1", short: "1" }).toString()}&${FILTER_RESET_QUERY}`;
}

/** 一个 slug 现在该列什么:还没查是「去查」那一行;查到一个事件是它的市场;查不到时退到链接里带的事件。 */
function lookupSections(
  slug: string,
  linkEventSlug: string | null,
  lookup: LookupState,
): PaletteSection[] {
  if (lookup.status === "candidates" && lookup.slug === slug) {
    const out: PaletteSection[] = [];
    const eventSlug = lookup.eventSlug ?? linkEventSlug;
    if (isSlug(eventSlug)) {
      out.push({
        id: "direct",
        rows: [directRow({ kind: "event", slug: eventSlug })],
      });
    }
    const rows: PaletteRow[] = lookup.candidates
      .filter((c) => isConditionId(c.conditionId))
      .map((c) => {
        const conditionId = c.conditionId.toLowerCase();
        return {
          kind: "candidate",
          key: `candidate:${conditionId}`,
          conditionId,
          question: c.question,
          href: `/market/${conditionId}`,
        };
      });
    if (rows.length > 0) out.push({ id: "candidates", rows });
    return out;
  }
  if (lookup.status === "error" && lookup.slug === slug) {
    return isSlug(linkEventSlug)
      ? [
          {
            id: "direct",
            rows: [directRow({ kind: "event", slug: linkEventSlug })],
          },
        ]
      : [];
  }
  return [
    {
      id: "lookup",
      rows: [
        {
          kind: "lookup",
          key: `lookup:${slug}`,
          slug,
          eventSlug: linkEventSlug,
        },
      ],
    },
  ];
}

/**
 * 面板里要列的行,分好段。result 是最近一次搜到的结果:搜索词已经变了、新的还没回来时
 * 照样列着(免得每敲一个字列表闪一下),由面板自己标成「旧的」。
 */
export function paletteSections(
  input: SearchInput | null,
  result: SiteSearch | null,
  lookup: LookupState,
): PaletteSection[] {
  if (!input) return [];
  switch (input.kind) {
    case "wallet":
    case "market":
    case "event":
      return [{ id: "direct", rows: [directRow(input)] }];
    case "lookup":
      return lookupSections(input.slug, input.eventSlug, lookup);
    case "profile-name":
      return [];
    case "text": {
      if (input.q.length < SEARCH_MIN_QUERY) return [];
      const out: PaletteSection[] = [];
      if (result) {
        out.push({
          id: "events",
          rows: result.events
            .filter((hit) => isSlug(hit.slug))
            .map((hit) => ({
              kind: "event",
              key: `event:${hit.slug}`,
              hit,
              href: `/event/${encodeURIComponent(hit.slug)}`,
            })),
        });
        const markets: PaletteRow[] = result.markets
          .filter((hit) => isConditionId(hit.conditionId))
          .map((hit) => ({
            kind: "market",
            key: `market:${hit.conditionId}`,
            hit,
            href: `/market/${hit.conditionId}`,
          }));
        if (markets.length > 0 && result.marketsTotal > result.markets.length) {
          markets.push({
            kind: "all",
            key: "all:markets",
            total: result.marketsTotal,
            href: allMarketsHref(result.q),
          });
        }
        out.push({ id: "markets", rows: markets });
        out.push({
          id: "wallets",
          rows: result.wallets
            .filter((hit) => isWalletAddress(hit.address))
            .map((hit) => ({
              kind: "wallet",
              key: `wallet:${hit.address}`,
              hit,
              href: `/wallet/${hit.address}`,
            })),
        });
      }
      // 长得像 slug 的词:本站的表里找不到时,还可以拿它去上游查一次。
      if (input.slugLike) out.push(...lookupSections(input.q, null, lookup));
      return out.filter((sec) => sec.rows.length > 0);
    }
  }
}

export const flatRows = (sections: readonly PaletteSection[]): PaletteRow[] =>
  sections.flatMap((sec) => sec.rows);

/**
 * 上游答回来的那几行(事件页那一行、候选的市场)在列表里从第几行开始;上游还没答、或者
 * 答的不是现在这个 slug,是 -1。
 *
 * 按名字搜的时候这几行排在本站自己的结果下面。面板把选中的那一行挪到这里并滚到看得见:
 * 不然访客点了「去 Polymarket 查」,答案落在列表底下、屏幕外面,像是没反应。
 */
export function lookupAnswerStart(
  sections: readonly PaletteSection[],
  lookup: LookupState,
): number {
  if (lookup.status !== "candidates" && lookup.status !== "error") return -1;
  let at = 0;
  for (const sec of sections) {
    if (sec.id === "direct" || sec.id === "candidates") return at;
    at += sec.rows.length;
  }
  return -1;
}

/** 上下键:在 n 行里走一步,到头绕回另一头;没有行是 -1。 */
export function moveActive(index: number, delta: 1 | -1, n: number): number {
  if (n <= 0) return -1;
  if (index < 0 || index >= n) return delta === 1 ? 0 : n - 1;
  return (index + delta + n) % n;
}

/** 这一串输入要去本站的表里找的搜索词;不用找(认出来了,或者太短)是 null。 */
export function textQueryOf(input: SearchInput | null): string | null {
  return input?.kind === "text" && input.q.length >= SEARCH_MIN_QUERY
    ? input.q
    : null;
}

interface KeyLike {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey?: boolean;
  isComposing?: boolean;
  defaultPrevented?: boolean;
}

/**
 * 全站的两个快捷键:「/」打开面板(光标在输入框里时不算,那是在打字);
 * Ctrl+K(苹果电脑上是 ⌘K)在哪儿都行,再按一次收起。
 * 苹果电脑上的 Ctrl+K 是输入框里「删到行尾」,所以那里只认 ⌘。
 */
export function shortcutAction(
  e: KeyLike,
  inEditable: boolean,
  isMac: boolean,
): "open" | "toggle" | null {
  if (e.defaultPrevented || e.isComposing) return null;
  const mod = isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
  if (mod && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "k") {
    return "toggle";
  }
  if (e.key === "/" && !e.ctrlKey && !e.metaKey && !e.altKey && !inEditable) {
    return "open";
  }
  return null;
}

/** 焦点是不是在能打字的地方。 */
export function isEditableTarget(
  el: { tagName?: string; isContentEditable?: boolean } | null | undefined,
): boolean {
  if (!el || typeof el.tagName !== "string") return false;
  const tag = el.tagName.toUpperCase();
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  return el.isContentEditable === true;
}

export interface TextPart {
  text: string;
  hit: boolean;
}

/** 把一行字按搜索词切开:配上的那几段 hit = true(不分大小写)。tokens 要是小写的。 */
export function highlightParts(
  text: string,
  tokens: readonly string[],
): TextPart[] {
  if (!text) return [];
  const lower = text.toLowerCase();
  // 个别字符转小写会变长,位置对不上:那就不加重。
  if (lower.length !== text.length) return [{ text, hit: false }];
  const marks = new Array<boolean>(text.length).fill(false);
  let any = false;
  for (const tok of tokens) {
    if (!tok) continue;
    let from = 0;
    for (;;) {
      const i = lower.indexOf(tok, from);
      if (i < 0) break;
      for (let k = i; k < i + tok.length; k++) marks[k] = true;
      any = true;
      from = i + tok.length;
    }
  }
  if (!any) return [{ text, hit: false }];
  const parts: TextPart[] = [];
  let start = 0;
  for (let i = 1; i <= text.length; i++) {
    if (i === text.length || marks[i] !== marks[start]) {
      parts.push({ text: text.slice(start, i), hit: marks[start] });
      start = i;
    }
  }
  return parts;
}
