// 顶栏搜索的口径常数和「这一串是什么」的识别(Coinglass 方向第二期,2026-11-10)。
//
// 这个文件不依赖任何别的模块:搜索面板(客户端)和读取层(lib/siteSearch.ts)读同一份,
// 页面不会因为要一个常数就把数据库那一串依赖打进浏览器的包里。和 lib/overviewRules.ts
// 是同一个做法。
//
// 识别只看这一串字本身,不发任何请求:
//   - 钱包地址、conditionId、Polymarket 的事件链接、本站自己的链接,认出来就知道去哪一页;
//   - Polymarket 的单个市场链接只带 slug,要去上游查一次才知道是哪个市场(lookup);
//   - 其余的当作搜索词,在本站的行情快照里按名字找。
// 去哪一页的地址永远是用认出来的那几段重新拼的站内路径,不会把粘贴进来的东西原样当地址用。

/** 搜索词最长留多少个字符。 */
export const SEARCH_MAX_QUERY = 80;
/** 搜索词至少几个字符才去找(一个字母能配上表里大半的市场)。 */
export const SEARCH_MIN_QUERY = 2;
/** 每一类最多给几条。 */
export const SEARCH_MARKET_HITS = 8;
export const SEARCH_EVENT_HITS = 4;
export const SEARCH_WALLET_HITS = 5;
/** 按地址开头找钱包、按 conditionId 开头找市场,至少要给 0x 加这么多位。 */
export const SEARCH_HEX_PREFIX_MIN = 4;

export type SearchInput =
  /** 钱包地址:去钱包档案。 */
  | { kind: "wallet"; address: string }
  /** conditionId:去市场卡。 */
  | { kind: "market"; conditionId: string }
  /** Polymarket 的事件链接:去事件页。 */
  | { kind: "event"; slug: string }
  /** Polymarket 的单个市场链接:要拿 slug 去上游查一次。eventSlug 是链接里带的事件(查不到时的退路)。 */
  | { kind: "lookup"; slug: string; eventSlug: string | null }
  /** Polymarket 的个人主页链接里只有用户名、没有地址:本站认不出是哪个钱包。 */
  | { kind: "profile-name"; name: string }
  /** 搜索词。slugLike:长得像一个 slug(可以再去上游按 slug 查);hexPrefix:0x 开头的半截。 */
  | { kind: "text"; q: string; slugLike: boolean; hexPrefix: boolean };

// 不分大小写(有的工具把「0x」也写成大写);认出来以后一律转成小写。
const WALLET_RE = /^0x[0-9a-f]{40}$/i;
const CONDITION_RE = /^0x[0-9a-f]{64}$/i;
const HEX_PREFIX_RE = /^0x[0-9a-f]+$/i;
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)+$/i;
/** 事件、市场的 slug 里会出现的字符;别的一律不认。 */
const SLUG_CHARS_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/** 接口答回来的地址、conditionId、slug 也要过这几道,才拿去拼站内路径。 */
export const isWalletAddress = (s: unknown): s is string =>
  typeof s === "string" && WALLET_RE.test(s);
export const isConditionId = (s: unknown): s is string =>
  typeof s === "string" && CONDITION_RE.test(s);
export const isSlug = (s: unknown): s is string =>
  typeof s === "string" && SLUG_CHARS_RE.test(s);

/** 把多余的空白收成一个空格,截到最长。 */
export function normalizeSearchQuery(raw: string): string {
  return raw.replace(/\s+/g, " ").trim().slice(0, SEARCH_MAX_QUERY);
}

/** 搜索词拆成小写的词。 */
export function searchTokens(q: string): string[] {
  return normalizeSearchQuery(q).toLowerCase().split(" ").filter(Boolean);
}

const HEX_TOKEN_RE = new RegExp(`^0x[0-9a-f]{${SEARCH_HEX_PREFIX_MIN},}$`);

/**
 * 一个市场配不配得上这些词。搜索面板和全市场总表的搜索框用的是这同一条,面板上写的
 * 「看全部 N 个」点过去才真的是 N 个。
 *
 * 每个词(小写)都要出现在 hay 里 —— 调用方把市场名、事件名和两个 slug 小写后拼成 hay。
 * conditionId 不拼进去:它是 64 位十六进制,「fed」「ace」「bad」这种词会碰巧出现在里面
 * (一千个市场里有十几个的 id 带着「fed」)。0x 开头、后面至少 4 位的词另算:它可以是
 * conditionId 的开头。
 */
export function marketMatchesTokens(
  hay: string,
  conditionId: string,
  tokens: readonly string[],
): boolean {
  return tokens.every(
    (tok) =>
      hay.includes(tok) ||
      (HEX_TOKEN_RE.test(tok) && conditionId.toLowerCase().startsWith(tok)),
  );
}

const isPolymarketHost = (host: string): boolean =>
  host === "polymarket.com" || host.endsWith(".polymarket.com");

/** 区块浏览器的地址页:polygonscan.com/address/0x…(以及同一家的别的链)。 */
const isExplorerHost = (host: string): boolean =>
  /(^|\.)(polygonscan\.com|etherscan\.io|debank\.com)$/.test(host);

/** 一串字是不是网址;不带协议头的「polymarket.com/…」也算。认不出来返回 null。 */
function parseUrl(s: string): URL | null {
  if (/\s/.test(s)) return null;
  const withScheme = /^https?:\/\//i.test(s)
    ? s
    : /^[a-z0-9-]+(\.[a-z0-9-]+)+(:\d+)?\//i.test(s)
      ? `https://${s}`
      : null;
  if (!withScheme) return null;
  try {
    return new URL(withScheme);
  } catch {
    return null;
  }
}

const segmentsOf = (pathname: string): string[] =>
  pathname
    .split("/")
    .filter(Boolean)
    .map((seg) => {
      try {
        return decodeURIComponent(seg);
      } catch {
        return seg;
      }
    });

/** 路径里某一段后面跟着的那一段(「event」后面是事件的 slug)。 */
function after(segs: string[], name: string): string[] {
  const i = segs.indexOf(name);
  return i < 0 ? [] : segs.slice(i + 1);
}

const slugOrNull = (s: string | undefined): string | null =>
  s && SLUG_CHARS_RE.test(s) ? s : null;

/** 本站自己的三种详情页路径。 */
function fromSitePath(segs: string[]): SearchInput | null {
  const [head, id] = segs;
  if (!id) return null;
  if (head === "wallet" && WALLET_RE.test(id)) {
    return { kind: "wallet", address: id.toLowerCase() };
  }
  if (head === "market" && CONDITION_RE.test(id)) {
    return { kind: "market", conditionId: id.toLowerCase() };
  }
  if (head === "event" && slugOrNull(id)) return { kind: "event", slug: id };
  return null;
}

function fromPolymarket(segs: string[]): SearchInput | null {
  // 个人主页:/profile/0x… 或 /@用户名。
  const profile = after(segs, "profile")[0];
  if (profile) {
    return WALLET_RE.test(profile)
      ? { kind: "wallet", address: profile.toLowerCase() }
      : { kind: "profile-name", name: profile.replace(/^@/, "") };
  }
  const handle = segs.find((seg) => seg.startsWith("@") && seg.length > 1);
  if (handle) {
    const name = handle.slice(1);
    return WALLET_RE.test(name)
      ? { kind: "wallet", address: name.toLowerCase() }
      : { kind: "profile-name", name };
  }
  // 事件:/event/<事件>;带着第二段就是事件里的某一个市场。
  const ev = after(segs, "event");
  const eventSlug = slugOrNull(ev[0]);
  if (eventSlug) {
    const marketSlug = slugOrNull(ev[1]);
    return marketSlug
      ? { kind: "lookup", slug: marketSlug, eventSlug }
      : { kind: "event", slug: eventSlug };
  }
  // 单个市场:/market/<市场>。
  const marketSlug = slugOrNull(after(segs, "market")[0]);
  if (marketSlug) return { kind: "lookup", slug: marketSlug, eventSlug: null };
  // 别的页面(体育赛程之类):最后一段多半是 slug,交给上游去认。
  const last = slugOrNull(segs[segs.length - 1]);
  return last && SLUG_RE.test(last)
    ? { kind: "lookup", slug: last, eventSlug: null }
    : null;
}

/**
 * 认一串输入。ownHost 是本站的主机名(浏览器里是 location.host),给了才认本站自己的
 * 完整链接;「/market/0x…」这样的站内路径不用给也认。空的返回 null。
 */
export function classifySearchInput(
  raw: string,
  ownHost?: string,
): SearchInput | null {
  // 从聊天里复制出来的链接常带着括号、引号和句末的标点。
  const s = raw
    .trim()
    .replace(/^[<(\[{'"“‘「『（【《]+/, "")
    .replace(/[.,;:!?)\]}>'"”’」』。，、；：！？）】》]+$/, "");
  if (!s) return null;
  if (WALLET_RE.test(s)) return { kind: "wallet", address: s.toLowerCase() };
  if (CONDITION_RE.test(s)) {
    return { kind: "market", conditionId: s.toLowerCase() };
  }

  if (s.startsWith("/") && !/\s/.test(s)) {
    const hit = fromSitePath(segmentsOf(s.split(/[?#]/)[0]));
    if (hit) return hit;
  }

  const url = parseUrl(s);
  if (url) {
    const host = url.hostname.toLowerCase().replace(/^www\./, "");
    const segs = segmentsOf(url.pathname);
    if (isPolymarketHost(host)) {
      const hit = fromPolymarket(segs);
      if (hit) return hit;
    } else if (isExplorerHost(host)) {
      const addr = after(segs, "address")[0] ?? after(segs, "profile")[0];
      if (addr && WALLET_RE.test(addr)) {
        return { kind: "wallet", address: addr.toLowerCase() };
      }
    } else if (
      ownHost &&
      url.host.toLowerCase().replace(/^www\./, "") ===
        ownHost.toLowerCase().replace(/^www\./, "")
    ) {
      const hit = fromSitePath(segs);
      if (hit) return hit;
    }
  }

  const q = normalizeSearchQuery(s);
  return {
    kind: "text",
    q,
    slugLike: SLUG_RE.test(q),
    hexPrefix: HEX_PREFIX_RE.test(q) && q.length >= 2 + SEARCH_HEX_PREFIX_MIN,
  };
}

/** 认出来的输入去站内哪一页;要先查上游的(lookup)和去不了的返回 null。 */
export function searchInputHref(input: SearchInput): string | null {
  switch (input.kind) {
    case "wallet":
      return `/wallet/${input.address}`;
    case "market":
      return `/market/${input.conditionId}`;
    case "event":
      return `/event/${encodeURIComponent(input.slug)}`;
    default:
      return null;
  }
}
