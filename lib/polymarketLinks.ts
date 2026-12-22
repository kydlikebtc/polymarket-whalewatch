// 去 Polymarket 的链接只在这里生成（Y26，T5，2026-12-17）。
//
// 站内页面、Telegram、Discord 里所有指向 polymarket.com 的市场和主页链接都调这三个函数，不再手拼。
// 管理页「下游管线 → 管线总览 → 推荐链接」填了推荐参数，生成的链接就带上；没填时和以前逐字节相同
// （lib/polymarketLinks.test.ts 和各消息的既有测试锁住这一点）。
//
// 零 import：浏览器端的页面也用它。参数是进程里的一份全局值：
// - 服务端由 lib/referral.ts 的 refreshReferralParams 从 config 的 referral_params 读（60 秒节流），
//   引擎每轮调一次，根布局每次渲染调一次；管理接口写完立刻 setReferralParams。
// - 浏览器端由根布局渲染的 <ReferralInit>（app/ReferralInit.tsx）在页面内容之前写进来，值是服务端
//   渲染时带下来的同一份，所以服务端和浏览器的首帧一致。
//
// 参数只加到 polymarket.com 本站的链接上，上游接口（gamma、clob、data-api）的地址不经过这里。
// 存证链的原文（lib/digestPreimage.ts）不含任何链接，推荐参数改不改都不影响摘要。

export const POLYMARKET_SITE = "https://polymarket.com";

/** 一组查询参数，按填进来的顺序。 */
export type ReferralPairs = readonly (readonly [string, string])[];

export interface ReferralParams {
  /** 预测盘链接（市场、个人主页）带的参数。 */
  prediction: ReferralPairs;
  /** 永续链接带的参数。 */
  perps: ReferralPairs;
}

export const NO_REFERRAL: ReferralParams = Object.freeze({
  prediction: Object.freeze([]) as ReferralPairs,
  perps: Object.freeze([]) as ReferralPairs,
});

/** 参数名和值只接受字母、数字、下划线、连字符，各 1–64 个字符。 */
export const REFERRAL_TOKEN_RE = /^[A-Za-z0-9_-]{1,64}$/;
/** 一组最多几个参数。 */
export const REFERRAL_MAX_PAIRS = 8;
/** 贴进来的链接最长多少字符。 */
export const REFERRAL_MAX_INPUT = 2048;

let current: ReferralParams = NO_REFERRAL;

/** 只留合规的参数（名和值都合规、名不重复、不超过上限），其余丢弃。 */
export function cleanPairs(pairs: unknown): ReferralPairs {
  if (!Array.isArray(pairs)) return [];
  const out: [string, string][] = [];
  const seen = new Set<string>();
  for (const p of pairs) {
    if (!Array.isArray(p) || p.length !== 2) continue;
    const [k, v] = p as unknown[];
    if (typeof k !== "string" || typeof v !== "string") continue;
    if (!REFERRAL_TOKEN_RE.test(k) || !REFERRAL_TOKEN_RE.test(v)) continue;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push([k, v]);
    if (out.length >= REFERRAL_MAX_PAIRS) break;
  }
  return out;
}

/** 换掉进程里的推荐参数。传进来的值再清洗一遍，坏值不会进链接。 */
export function setReferralParams(
  p: Partial<ReferralParams> | null | undefined,
): void {
  const prediction = cleanPairs(p?.prediction);
  const perps = cleanPairs(p?.perps);
  current =
    prediction.length === 0 && perps.length === 0
      ? NO_REFERRAL
      : { prediction, perps };
}

export function getReferralParams(): ReferralParams {
  return current;
}

function withQuery(base: string, pairs: ReferralPairs): string {
  if (pairs.length === 0) return base;
  // 名和值都只有 [A-Za-z0-9_-]，不用再编码。
  return `${base}?${pairs.map(([k, v]) => `${k}=${v}`).join("&")}`;
}

/** 单个市场页：https://polymarket.com/market/<市场短名>，Polymarket 会跳到它所在的事件页。 */
export function marketSlugUrl(marketSlug: string): string {
  return withQuery(
    `${POLYMARKET_SITE}/market/${encodeURIComponent(marketSlug)}`,
    current.prediction,
  );
}

/** 市场（事件）页：https://polymarket.com/event/<事件短名>。 */
export function marketUrl(eventSlug: string): string {
  return withQuery(
    `${POLYMARKET_SITE}/event/${encodeURIComponent(eventSlug)}`,
    current.prediction,
  );
}

/**
 * 合作方（T25）：用给定的一组参数拼市场（事件）页链接，不读进程里的全局值。合作方的参数只进发给它
 * 自己的载荷和它自己的小组件，不影响本站别处的链接。参数再清洗一遍，坏值不会进链接。
 */
export function marketUrlWith(eventSlug: string, pairs: unknown): string {
  return withQuery(
    `${POLYMARKET_SITE}/event/${encodeURIComponent(eventSlug)}`,
    cleanPairs(pairs),
  );
}

/** 个人主页：https://polymarket.com/profile/<地址>。 */
export function profileUrl(address: string): string {
  return withQuery(
    `${POLYMARKET_SITE}/profile/${encodeURIComponent(address)}`,
    current.prediction,
  );
}

/**
 * 永续页：不给代码是永续首页，给了是 https://polymarket.com/perps/<代码>。
 * 带代码的路径还没在真站上核对过，阶段 4 的 /perps 页面（T27）用之前先核对。
 */
export function perpsUrl(symbol?: string): string {
  const base = symbol
    ? `${POLYMARKET_SITE}/perps/${encodeURIComponent(symbol)}`
    : `${POLYMARKET_SITE}/perps`;
  return withQuery(base, current.perps);
}

export type ReferralParse =
  | { ok: true; pairs: ReferralPairs; dropped: string[] }
  | { ok: false; error: string };

/**
 * 管理页贴进来的分享链接 → 其中的查询参数。只认 https 的 polymarket.com（含子域名）链接；
 * 含尖括号、引号、反引号、空白、反斜杠的整条拒绝（这类链接不像分享按钮给的，多半是贴错或有人
 * 想塞脚本）。参数名或值不合规的单个丢弃并在 dropped 里列出名字；一个合规的都没有也拒绝。
 */
export function parseReferralLink(input: string): ReferralParse {
  const s = input.trim();
  if (s === "") return { ok: false, error: "链接是空的" };
  if (s.length > REFERRAL_MAX_INPUT) {
    return {
      ok: false,
      error: `链接太长（超过 ${REFERRAL_MAX_INPUT} 个字符）`,
    };
  }
  if (/[<>"'`\\\s]/.test(s)) {
    return {
      ok: false,
      error: "链接里有尖括号、引号、空白或反斜杠，不像分享按钮给的链接",
    };
  }
  let url: URL;
  try {
    url = new URL(s);
  } catch {
    return {
      ok: false,
      error: "认不出是链接，要以 https://polymarket.com 开头",
    };
  }
  const host = url.hostname.toLowerCase();
  if (
    url.protocol !== "https:" ||
    !(host === "polymarket.com" || host.endsWith(".polymarket.com")) ||
    url.username !== "" ||
    url.password !== "" ||
    url.port !== ""
  ) {
    return { ok: false, error: "只接受 https://polymarket.com 的链接" };
  }
  const raw: [string, string][] = [];
  const dropped: string[] = [];
  for (const [k, v] of url.searchParams) {
    if (REFERRAL_TOKEN_RE.test(k) && REFERRAL_TOKEN_RE.test(v))
      raw.push([k, v]);
    else dropped.push(k.slice(0, 64));
  }
  const pairs = cleanPairs(raw);
  for (const [k] of raw) {
    if (!pairs.some(([pk]) => pk === k) && !dropped.includes(k))
      dropped.push(k);
  }
  if (pairs.length === 0) {
    return {
      ok: false,
      error:
        "链接里没有可用的参数（参数名和值只能是字母、数字、下划线、连字符，各不超过 64 个字符）",
    };
  }
  return { ok: true, pairs, dropped };
}
