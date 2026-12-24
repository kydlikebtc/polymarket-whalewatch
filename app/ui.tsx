"use client";

// Shared design-system primitives (MM Manage v3) for the Polymarket monitor.
// Single source of truth so the three pages stop duplicating inline styles.
// Visuals live in app/globals.css; these components only wire props → classes.
//
// 双语化:所有用户可见文案过 useLang().t(中文键);中文键即字典键,缺译
// 回退中文(lib/i18n/core)。代码注释不翻译。

import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type FocusEvent as ReactFocusEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import { usePathname, useRouter } from "next/navigation";
import Link, { SiteA } from "./Link";
import { formatAge, type AgeTone } from "./ageFormat";
import { NAV, type NavEntry, type NavItem } from "./nav";
import { iconTip } from "./iconTips";
import { useLang, useSitePath } from "./i18n";
import { useSession } from "./session";
import { SearchEntry } from "./search/SearchEntry";
import { lockPageScroll } from "./scrollLock";
import { ThemeInline, ThemeMenu } from "./theme";
import { liveState } from "./engineLive";
import { useEngineLive } from "./useEngineLive";
import { LOAD_ERROR_TITLE, classifyLoadError } from "./loadError";
import { refreshState } from "./refreshState";
import type { MarketPos } from "./useMarketPositions";
import { getTradeLinkBase, tradeLinkFor } from "../lib/tradeLink";
import { hasEnglishUrl, splitLangPath } from "../lib/i18n/paths";

/* --------------------------------------------------------------- tip-pop */

// Tap-popover plumbing shared by Icon / AgeBadge / WalletStatsBadge. Touch
// browsers never show HTML `title` tooltips, so every glossary hint used to be
// desktop-only. A click toggles focus on the tip element (tabindex=-1 spans
// are click-focusable but never keyboard tab stops — hundreds of per-row
// symbols must not pollute the tab order) and globals.css paints data-tip as
// a :focus popover. Desktop hover behavior is unchanged (`title` stays).
// The data-popOpen flag makes a second tap on the SAME symbol a working
// dismiss even on browsers where tapping non-focusable page chrome doesn't
// blur (iOS Safari). No stopPropagation: a tip inside a link or a clickable
// row keeps its existing click-through behavior.
function popTipToggle(e: ReactMouseEvent<HTMLElement>) {
  const el = e.currentTarget;
  if (el.dataset.popOpen === "1") {
    delete el.dataset.popOpen;
    el.blur();
  } else {
    el.dataset.popOpen = "1";
    el.focus();
  }
}

function popTipClose(e: ReactFocusEvent<HTMLElement>) {
  delete e.currentTarget.dataset.popOpen;
}

// Prop bundle for a tip-pop element; spread over a span that also sets
// className="tip-pop" (plus any other classes) and `title` for desktop hover.
function tipPopProps(tip: string) {
  return {
    "data-tip": tip,
    tabIndex: -1,
    onClick: popTipToggle,
    onBlur: popTipClose,
  } as const;
}

/* ---------------------------------------------------------------- TopNav */

// 顶栏信息架构:一个直达入口(总览,就是首页仪表盘)加五个下拉分组(市场 / 资金 /
// 鲸鱼 / 信号与战绩 / 帮助;2026-11-10 重排,「资金」2026-11-11 加上,分组的理由在
// app/nav.ts)。
// 页面涨到 9 个后平铺会挤进 overflow-x 滚动区(用户实测「信号战绩看不到」),
// 而分组同时解决拥挤与「这些页面彼此什么关系」的认知问题 —— 按用户在做
// 什么分:看行情 / 追大钱 / 看策略战绩 / 查用法。
// 导航数据本体在 app/nav.ts(纯数据模块):/guide 的覆盖闸测试消费它,
// 新页面进导航却漏写说明书会直接红。信息架构理由见上注释与 nav.ts。
// /status 刻意**不进** NAV:它是运维视角的页面,放在面向交易者的导航里是
// 拿一个「一切正常」的绿灯占掉主路径上的注意力。入口在 /manage(锁定态与
// 健康度区块各一个)。页面本身仍无需令牌可直达 —— 它没有秘密(数据源就是
// 公开的 /api/health),只是不再主动对外推。

// 一个下拉分组。**只由点击控制**:hover 展开叠加 click 切换会互相打架
// (鼠标移上去已经展开,这一下点击反而把它关掉,表现为「点了没反应」),
// 而且鼠标路过顶栏就弹菜单本身也是干扰。纯 click 在触屏与桌面行为一致。
// 点击组外、Esc、以及点进任意子项都收起。组内含当前页时按钮显示激活态,
// 这样折叠状态下也能看出「我在哪一组」。
function NavGroup({
  label,
  items,
  pathname,
  t,
}: {
  label: string;
  items: NavItem[];
  pathname: string;
  t: (zh: string) => string;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);
  const active = items.some((i) => i.href === pathname);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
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
        type="button"
        className="nav-link nav-group__btn"
        data-active={active}
        aria-expanded={open}
        aria-haspopup="true"
        onClick={() => setOpen((v) => !v)}
      >
        {t(label)}
        <span className="nav-group__caret" aria-hidden />
      </button>
      {open ? (
        <div className="nav-group__menu" role="menu">
          {items.map((i) => (
            <Link
              key={i.href}
              href={i.href}
              className="nav-group__item"
              data-active={pathname === i.href}
              role="menuitem"
              onClick={() => setOpen(false)}
            >
              {t(i.label)}
            </Link>
          ))}
        </div>
      ) : null}
    </div>
  );
}

// 顶栏右侧的实时时钟（绿点 + 「实时 HH:MM:SS」)。设计稿每一幅都有它 ——
// 它是「这页是活的」的唯一常驻证据。挂载前渲染 null:服务端渲染一个时间
// 串必然与客户端首帧不一致(水合错位),而这块纯装饰,晚一帧出现无代价。
//
// **绿点要有证据**(2026-11-10)。它原来一直是绿的 —— 可时间是浏览器自己的
// 时钟,引擎停了它照样跳。现在每分钟读一次 /api/health:扫描成交的循环按时在跑,
// 才是绿点加「实时」;读到它停了是琥珀点,还没读到是灰点,这两种都不写「实时」。
// 判定在 engineLive.ts。整块是个链接,点开就是 /status(那一页回答「到底哪条
// 循环怎么了」)。
//
// **走浏览器本地时区**(2026-09-04 裁决)。全站各页的时间戳本来就都是
// toLocaleTimeString / toLocaleString(本地),顶栏此前单独走 UTC,于是
// UTC+8 的读者会看到顶栏「实时 04:42」而表里最新一行是「12:42」——
// 同一时刻两个数,对不上号。统一到本地后两者恒等。
//
// 注意与「业务口径里的 UTC」分家:30 天闸门、脉搏底座每日重建、周桶切分、
// 𝕏 播报时刻都是**服务端真实按 UTC 日历日执行**的,那些文案里的 UTC 不能
// 跟着改 —— 它们描述的是服务端行为,不是显示时区。
function LiveClock() {
  const { t } = useLang();
  const [now, setNow] = useState<string | null>(null);
  const evidence = useEngineLive();
  useEffect(() => {
    const tick = () =>
      setNow(new Date().toLocaleTimeString("zh-CN", { hour12: false }));
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, []);
  if (!now) return null;
  // 每秒重渲一次(时钟在跳),所以证据过期也是在这里按秒发现的。
  const state = liveState(evidence, Date.now());
  const title =
    state === "live"
      ? t("扫描成交的循环在按时跑。时间是你的本地时间。点开看运行状态")
      : state === "lagging"
        ? t(
            "扫描成交的循环没有按时跑，页面上的数据可能不是最新的。点开看运行状态",
          )
        : t("没读到引擎现在的运行状态。点开看运行状态");
  // 「实时」二字单独包一层:窄屏(抽屉导航那一档)只留圆点 + 时刻,一行
  // 顶栏塞得下;宽屏是「实时 HH:MM:SS」。不是实时的时候不写这两个字。
  return (
    <Link
      href="/status"
      className="topbar__clock"
      data-live={state}
      title={title}
    >
      <span className="topbar__clock-dot" aria-hidden />
      {state === "live" ? (
        <span className="topbar__clock-label">{t("实时")} </span>
      ) : null}
      {now}
    </Link>
  );
}

// 顶栏右侧三颗次级钮(TG 频道 / 账号 / 语言)。宽屏摆在顶栏上,窄屏收进
// 抽屉底部 —— 同一份 JSX 两处渲染,行为与文案不会分叉。
function TopNavButtons({ onNavigate }: { onNavigate?: () => void }) {
  const { identity: signedInAs } = useSession();
  const { lang, setLang, t } = useLang();
  const router = useRouter();
  const address = usePathname() ?? "/";
  // 换了语言,服务端给的那部分(标签页标题、/api-docs 和 /developers 的正文)要重取一次。等地址换过来
  // 再取(setLang 会加上或去掉 /en),不然取回来的还是原来那个语言的。
  const switched = useRef(false);
  useEffect(() => {
    if (!switched.current) return;
    switched.current = false;
    router.refresh();
  }, [address, router]);
  return (
    <>
      {/* External channel link — same explicit window.open fallback as
          WalletLink (the webview ignores target=_blank on its own). */}
      <a
        className="nav-btn"
        href="https://t.me/Polymarket_WhaleWatch"
        target="_blank"
        rel="noreferrer"
        title={t("Telegram 频道：实时信号推送，每条自带 30 天可验证命中率")}
        onClick={(e) => {
          e.preventDefault();
          window.open(
            "https://t.me/Polymarket_WhaleWatch",
            "_blank",
            "noopener,noreferrer",
          );
        }}
      >
        {/* 不带 📣 —— 设计稿帧 01 把它画成「📣 TG 频道」,但设计系统
            readme §1 的硬规则是「emoji 不放在按钮上」,两者撞车。
            2026-09-04 裁决:按规范走。emoji 在本站承担的是信号/档位语义
            (💰 🐳 🧩 🏆 🔥 与全部档策略符号),让它同时兼任装饰会稀释
            那套语义 —— 读者得先判断这个 emoji 是「有含义」还是「只是好看」。 */}
        {t("TG 频道")}
      </a>
      {/* 账号入口(2026-09-15)。未登录 → /login;已登录 → /me 并显示身份,
          身份摆在顶栏也是**钓鱼自查面**:反向登录流程的镜像风险是有人把自己
          的登录链接发给你,你点了会登进他的账号 —— 名字常驻可见才发现得了。
          窄屏收进抽屉后,身份仍在抽屉底部可见(打开菜单即见)。 */}
      <Link
        className="nav-btn nav-btn--account"
        href={signedInAs ? "/me" : "/login"}
        title={
          signedInAs
            ? t("我的账号：{name}", { name: signedInAs })
            : t("用 Discord 或 Telegram 登录")
        }
        onClick={onNavigate}
      >
        {/* 账号名长短不定(@用户名最长 32 个字符):顶栏放不下时这颗钮先让位,
            名字截短成省略号(globals.css 的 .nav-btn--account),全名在悬停提示里。 */}
        <span className="nav-btn__label">{signedInAs ?? t("登录")}</span>
      </Link>
      {/* 语言切换:显示的是「切过去」的目标语言。读屏念的名字要包含看得见的字(WCAG 2.5.3,
          说「点 EN」的语音控制才找得到它),所以是「EN · 切换语言」。 */}
      <button
        type="button"
        className="nav-btn"
        onClick={() => {
          setLang(lang === "zh" ? "en" : "zh");
          if (hasEnglishUrl(splitLangPath(address).path))
            switched.current = true;
          else router.refresh();
        }}
        title={t("切换语言")}
        aria-label={`${lang === "zh" ? "EN" : "中文"} · ${t("切换语言")}`}
      >
        {lang === "zh" ? "EN" : "中文"}
      </button>
    </>
  );
}

// 窄屏导航抽屉(2026-10-30 UI 评审落地)。此前 ≤640px 顶栏把字标、5 个导航项
// 和 3 颗次级钮换行成三行(约 110px,且 sticky,滚动时一直压着内容);641–900px
// 之间更糟:导航被压窄后「说明」被右侧按钮盖住、「信号与战绩」的箭头撞上
// TG 钮(768px 实测)。现在 ≤940px(英文 ≤1110px)顶栏只留一行「字标 · 实时点 ·
// 菜单」,导航按分组摊进底部抽屉 —— 抽屉里不折叠分组,打开就看见全部入口。
// 一行最多排「组数」那么多栏(--sheet-cols):栏数够的宽度上,各组摊开把一行排满,
// 不在最右边留一栏空的。
const SHEET_COLS = NAV.filter((e) => "items" in e).length;

function NavSheet({
  pathname,
  onClose,
}: {
  pathname: string;
  onClose: () => void;
}) {
  const { t } = useLang();
  const panelRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    // 抽屉开着时锁住页面滚动:否则在抽屉上滑动会把下面的页面一起拖走。
    const unlock = lockPageScroll();
    panelRef.current?.focus();
    return () => {
      document.removeEventListener("keydown", onKey);
      unlock();
    };
  }, [onClose]);
  return (
    <div className="nav-sheet" id="nav-sheet">
      <div className="nav-sheet__scrim" onClick={onClose} aria-hidden />
      <div
        ref={panelRef}
        className="nav-sheet__panel"
        style={{ "--sheet-cols": SHEET_COLS } as CSSProperties}
        role="dialog"
        aria-modal="true"
        aria-label={t("导航")}
        tabIndex={-1}
      >
        {NAV.map((entry) =>
          "items" in entry ? (
            <section key={entry.label} className="nav-sheet__group">
              <div className="nav-sheet__label">{t(entry.label)}</div>
              {entry.items.map((i) => (
                <Link
                  key={i.href}
                  href={i.href}
                  className="nav-sheet__link"
                  data-active={pathname === i.href}
                  onClick={onClose}
                >
                  {t(i.label)}
                </Link>
              ))}
            </section>
          ) : (
            <Link
              key={entry.href}
              href={entry.href}
              className="nav-sheet__link nav-sheet__link--top"
              data-active={pathname === entry.href}
              onClick={onClose}
            >
              {t(entry.label)}
            </Link>
          ),
        )}
        <div className="nav-sheet__foot">
          <TopNavButtons onNavigate={onClose} />
          <ThemeInline />
        </div>
      </div>
    </div>
  );
}

export function TopNav() {
  const pathname = useSitePath();
  const router = useRouter();
  const { t, localPath } = useLang();
  const [menuOpen, setMenuOpen] = useState(false);
  // 稳定引用:NavSheet 的 effect 依赖它,每次重渲换一个新函数会让滚动锁与
  // 聚焦反复重做。
  const closeMenu = useCallback(() => setMenuOpen(false), []);
  // 路由变了就收起抽屉(点抽屉里的链接已经会关;这条兜住浏览器后退等路径)。
  useEffect(() => {
    setMenuOpen(false);
  }, [pathname]);
  // 分组下拉带来的性能退化补偿:<Link> 的自动预取靠「进入视口」触发,而
  // 折叠状态下菜单里的 Link 根本不在 DOM 里 —— 改成下拉之前 9 个链接常驻
  // 顶栏、页面一加载就全部预取完;之后每次点击都要现场下载页面 chunk,
  // 表现为「切换页面卡顿」。这里在挂载时显式预取全部目标,把行为拉回改版前。
  useEffect(() => {
    for (const entry of NAV) {
      if ("items" in entry) {
        for (const i of entry.items) router.prefetch(localPath(i.href));
      } else {
        router.prefetch(localPath(entry.href));
      }
    }
  }, [router, localPath]);
  return (
    <nav className="topbar">
      <div className="topbar__inner">
        {/* 字标就是 WhaleWatch（22/700）—— 设计稿 25 幅一致。站点对外名片、
            metadata title、TG 频道名本来就是这个名字。 */}
        <span className="topbar__brand">
          <span className="topbar__whale" aria-hidden>
            🐋
          </span>
          WhaleWatch
        </span>
        {/* 导航右靠（设计稿：字标居左，导航与右侧 chrome 连成一片）。字标和导航之间
            那段空当给搜索入口（2026-11-10），有多宽用多宽；抽屉档它排到菜单钮左边，
            空当改由 .topbar__gap 撑开。打开搜索时把抽屉收起来。 */}
        <SearchEntry onOpen={closeMenu} />
        <span className="topbar__gap" aria-hidden />
        <div className="topbar__nav">
          {NAV.map((entry) =>
            "items" in entry ? (
              <NavGroup
                key={entry.label}
                label={entry.label}
                items={entry.items}
                pathname={pathname}
                t={t}
              />
            ) : (
              <Link
                key={entry.href}
                href={entry.href}
                className="nav-link"
                data-active={pathname === entry.href}
              >
                {t(entry.label)}
              </Link>
            ),
          )}
        </div>
        <span className="topbar__sep" aria-hidden />
        <LiveClock />
        <span className="topbar__btns">
          <TopNavButtons />
          <ThemeMenu />
        </span>
        {/* 窄屏才出现(globals.css ≤900px):三横线图标钮,打开底部抽屉。 */}
        <button
          type="button"
          className="topbar__menu-btn"
          aria-label={t("菜单")}
          aria-expanded={menuOpen}
          aria-controls="nav-sheet"
          onClick={() => setMenuOpen((v) => !v)}
        >
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            aria-hidden
          >
            {menuOpen ? (
              <path d="M6 6l12 12M18 6L6 18" />
            ) : (
              <path d="M4 7h16M4 12h16M4 17h16" />
            )}
          </svg>
        </button>
      </div>
      {menuOpen ? <NavSheet pathname={pathname} onClose={closeMenu} /> : null}
    </nav>
  );
}

/* -------------------------------------------------------------- PageHead */

// 页头 —— 全站一个写法(2026-10-30 UI 评审落地,取代各页手拼的 .page-head)。
//
// 标题行 = 标题 + aside(口径标签 CaveatChip、钱包/市场的身份标签等);下面
// 一句描述;动作区与标题行顶对齐。原先标题上方那行 12px emoji 小标拿掉了:
// 它要么在复述描述(「白名单同向与对立建仓」之于「共识 / 分歧」),要么承载
// 读数口径(「模拟策略 · 不动真金」)—— 前者删掉,后者进口径标签,紧贴标题
// 同一眼读到。原来的页头底边线也拿掉:页头与正文之间靠 20px 间距分开,
// 数据之前少一层东西,首屏多一行数据。
//
// crumb 只给真正的上级导航用(市场卡详情 → 市场卡),不是小标的替身。
export function PageHead({
  title,
  titleAs: Title = "h1",
  titleHint,
  aside,
  desc,
  actions,
  crumb,
  children,
}: {
  title: ReactNode;
  // 首页没登录时第一屏那句介绍是 h1,「总览」让成 h2:一页只有一个 h1。
  titleAs?: "h1" | "h2";
  // h1 的 title 属性(钱包档案:标题显示短地址,悬停给全地址)。
  titleHint?: string;
  aside?: ReactNode;
  desc?: ReactNode;
  actions?: ReactNode;
  crumb?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <header className="page-head">
      <div className="page-head__main">
        {crumb ? <div className="page-head__crumb">{crumb}</div> : null}
        <div className="page-head__titlerow">
          <Title className="page-head__title" title={titleHint}>
            {title}
          </Title>
          {aside}
        </div>
        {desc ? <p className="page-head__desc">{desc}</p> : null}
        {children}
      </div>
      {actions ? <div className="page-head__actions">{actions}</div> : null}
    </header>
  );
}

/* ------------------------------------------------------------ CaveatChip */

// 口径标签 —— 取代各页页头下那条常驻的琥珀口径框(2026-10-30 UI 评审落地)。
//
// 为什么不是框:同一种琥珀条每页都挂一条,它就成了背景,真正的运行异常
// (回看深度用满、推送连续失败)反而没人看;它还把首屏数据往下推 50–70px。
// 为什么还在页头:口径必须在数字「前面」被读到(CONTRIBUTING:不发不带口径
// 的头条数字)—— 所以 label 本身就写核心口径(「纸面模拟 · 不含执行成本」),
// 紧贴标题常驻可见;点开才是完整条文。条文常驻在 DOM 里(hidden 切换,不是
// 条件渲染),读屏与抓取看到的仍是全文。
//
// 蓝描边:这套皮里蓝 = 「可点」,它确实是个按钮;不用琥珀,琥珀留给真异常。
export function CaveatChip({
  label,
  heading,
  children,
}: {
  label: string;
  heading?: string;
  children: ReactNode;
}) {
  const { t } = useLang();
  const [open, setOpen] = useState(false);
  // 口径卡相对胶囊左缘的水平偏移(px,≤0)。胶囊在标题右侧、窄屏下卡片
  // 默认左对齐会越出视口右缘,撑出横向滚动 —— 打开时量一次,往左挪回来。
  const [shift, setShift] = useState(0);
  const ref = useRef<HTMLSpanElement | null>(null);
  const popRef = useRef<HTMLDivElement | null>(null);
  const popId = useId();
  useLayoutEffect(() => {
    if (!open || !ref.current || !popRef.current) return;
    const margin = 16;
    const left = ref.current.getBoundingClientRect().left;
    const over =
      left +
      popRef.current.offsetWidth -
      (document.documentElement.clientWidth - margin);
    setShift(over > 0 ? -Math.min(over, Math.max(0, left - margin)) : 0);
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  return (
    <span ref={ref} className="caveat">
      <button
        type="button"
        className="caveat__btn"
        aria-expanded={open}
        aria-controls={popId}
        title={open ? undefined : t("点开看完整口径")}
        onClick={() => setOpen((v) => !v)}
      >
        <span>{label}</span>
        <span className="caveat__i" aria-hidden>
          i
        </span>
      </button>
      <div
        ref={popRef}
        id={popId}
        className="caveat__pop"
        role="note"
        hidden={!open}
        style={shift ? { left: shift } : undefined}
      >
        <div className="caveat__heading">{heading ?? t("这些数字怎么读")}</div>
        {children}
      </div>
    </span>
  );
}

/* -------------------------------------------------------- RefreshControl */

// 刷新控件 —— 全站一个(2026-10-30 UI 评审落地)。判定见 ./refreshState。
//
// 版式:状态点 + 「HH:MM:SS 更新」· 自动刷新开关 + 间隔 · 次级「刷新」钮。
// 刷新不再是蓝底主按钮:数据本来就在自动更新,手动刷新是次要动作;蓝底主
// 按钮留给每屏真正的那一个主动作。失败时按钮改叫「重试」。
//
// onAutoChange 不给 = 这页的轮询不可关(实时告警每 5 秒、状态页每 30 秒),
// 只显示间隔文字;onRefresh 不给 = 没有手动刷新钮。
export function RefreshControl({
  updatedAt,
  loading = false,
  failed = false,
  auto,
  onAutoChange,
  intervalLabel,
  onRefresh,
  title,
}: {
  // 最近一次**成功**拉取的本地时刻(已格式化);null = 还没成功过。
  updatedAt: string | null;
  loading?: boolean;
  failed?: boolean;
  auto?: boolean;
  onAutoChange?: (on: boolean) => void;
  // 例:「每 30 秒自动刷新」。开关旁的文字,也是不可关轮询的说明。
  intervalLabel?: string;
  onRefresh?: () => void;
  // 整个控件的悬停说明(例:告警页「后台标签页暂停轮询」)。
  title?: string;
}) {
  const { t } = useLang();
  const autoOn = auto ?? true;
  const state = refreshState({
    loading,
    failed,
    hasData: updatedAt != null,
    auto: autoOn,
  });
  const status =
    state === "loading"
      ? updatedAt
        ? t("{time} 更新 · 刷新中…", { time: updatedAt })
        : t("加载中…")
      : state === "failed"
        ? updatedAt
          ? t("{time} 的数据 · 更新失败", { time: updatedAt })
          : t("更新失败")
        : updatedAt
          ? t("{time} 更新", { time: updatedAt })
          : t("尚未更新");
  return (
    <div className="refresh-ctl" data-state={state} title={title}>
      <span className="refresh-ctl__status">
        <span className="refresh-ctl__dot" aria-hidden />
        {status}
      </span>
      {onAutoChange ? (
        <label className="refresh-ctl__auto">
          {/* 原生 checkbox 铺在胶囊上:键盘与读屏可达,视觉是 32×18 开关 */}
          <span className="refresh-ctl__switch">
            <input
              type="checkbox"
              checked={autoOn}
              onChange={(e) => onAutoChange(e.target.checked)}
              aria-label={t("自动刷新")}
            />
            <span
              className="ds-toggle"
              data-on={autoOn ? "true" : "false"}
              aria-hidden
            />
          </span>
          {intervalLabel ?? t("自动刷新")}
        </label>
      ) : intervalLabel ? (
        <span className="refresh-ctl__interval">{intervalLabel}</span>
      ) : null}
      {onRefresh ? (
        <button
          type="button"
          className="ds-btn"
          onClick={onRefresh}
          disabled={loading}
        >
          {failed ? t("重试") : t("刷新")}
        </button>
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------------- LoadError */

// 加载失败条 —— 全站一个(2026-10-30 UI 评审落地)。此前各页直接印原始串
// (「加载失败: fetch failed」「读取失败：HTTP 502」),访客判断不了该等、
// 该刷新还是该走。现在三句话:出了什么事(./loadError 归类后的人话标题)、
// 页上的数是哪一刻的、接下来会怎样 —— 再给一颗「重试」。原始串不删,收进
// 「技术细节」,反馈问题时仍能原样贴出来。
//
// tone="warn" 只给 /status 用:那页约定「网络失败琥珀、引擎停跳红」永远两条
// 分开,取不到状态 ≠ 引擎挂了。
export function LoadError({
  error,
  staleAt,
  retryInSec,
  autoRetry = false,
  onRetry,
  tone = "error",
}: {
  error: string;
  // 页上仍挂着的旧数据是哪一刻的;null/不给 = 页上没有这部分数据。
  staleAt?: string | null;
  // 自动重试倒计时(秒)。
  retryInSec?: number | null;
  // 没有倒计时、但这页本来就在定时轮询(告警 5 秒、状态 30 秒、开着自动
  // 刷新的扫描页)—— 下一轮自己会再试。
  autoRetry?: boolean;
  onRetry?: () => void;
  tone?: "error" | "warn";
}) {
  const { t, lang } = useLang();
  const title = t(LOAD_ERROR_TITLE[classifyLoadError(error)]);
  const parts = [
    staleAt
      ? t("下方仍是 {time} 的数据。", { time: staleAt })
      : t("这部分数据暂时没有显示。"),
    retryInSec != null
      ? t("{n} 秒后自动重试。", { n: retryInSec })
      : autoRetry
        ? t("下次自动刷新时会再试一次。")
        : onRetry
          ? t("可以点「重试」再拉一次。")
          : t("稍后刷新页面再试。"),
  ];
  return (
    <div
      className={tone === "warn" ? "load-error load-error--warn" : "load-error"}
      role="alert"
    >
      <div className="load-error__body">
        <div className="load-error__title">{title}</div>
        {/* 中文句号后不留空格;英文两句之间要一个。 */}
        <div className="load-error__desc">
          {parts.join(lang === "zh" ? "" : " ")}
        </div>
        <details className="load-error__details">
          <summary>{t("技术细节")}</summary>
          <code>{error}</code>
        </details>
      </div>
      {onRetry ? (
        <button type="button" className="ds-btn" onClick={onRetry}>
          {t("重试")}
        </button>
      ) : null}
    </div>
  );
}

// 卡里某一段的加载失败 —— LoadError 的一行版(N6,2026-11-06)。市场卡和
// 钱包档案里单独加载的几段(复盘、持有人、未平仓量走势、组合单、盈亏拆解、
// 自测判决)此前失败时直接印「加载失败：fetch failed」。规则与 LoadError
// 同一条:只说人话标题,原始串收进可展开的「技术细节」。不画框 —— 它就在
// 那一段的卡里。那一段自己有「拉一次 / 立即重试」按钮时不传 onRetry;
// 打开页面就自动加载、没有按钮的段传 onRetry,带一颗小「重试」。
export function InlineLoadError({
  error,
  onRetry,
  center = false,
}: {
  error: string;
  onRetry?: () => void;
  // 放在居中的空态块里时整行居中。
  center?: boolean;
}) {
  const { t } = useLang();
  return (
    <div
      className={
        center
          ? "inline-load-error inline-load-error--center"
          : "inline-load-error"
      }
      role="alert"
    >
      <span className="inline-load-error__title">
        {t(LOAD_ERROR_TITLE[classifyLoadError(error)])}
      </span>
      <details className="load-error__details inline-load-error__details">
        <summary>{t("技术细节")}</summary>
        <code>{error}</code>
      </details>
      {onRetry ? (
        <button type="button" className="ds-btn ds-btn--sm" onClick={onRetry}>
          {t("重试")}
        </button>
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------------ StateBlock */

// 整页 / 整表的状态说明块(2026-10-30 UI 评审落地)。用在「所有行都处于同
// 一个状态」的时候 —— 例如 11 档策略都还没有结算:与其画 11 行 × 6 列的「—」
// 再给每行挂同一枚「等待命中」,不如用一块说清现在在等什么、多久会有、
// 能做什么。.ds-empty 仍用于「这里什么都没有」的居中两行空态。
export function StateBlock({
  title,
  children,
  actions,
}: {
  title: ReactNode;
  children?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="ds-state">
      <svg
        className="ds-state__icon"
        width="18"
        height="18"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden
      >
        <circle cx="12" cy="12" r="9" />
        <path d="M12 7v5l3 2" />
      </svg>
      <div className="ds-state__body">
        <div className="ds-state__title">{title}</div>
        {children ? <div className="ds-state__desc">{children}</div> : null}
        {actions ? <div className="ds-state__actions">{actions}</div> : null}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------- Segmented */

export type SegOption<T extends string | number> = {
  label: ReactNode;
  value: T;
};

// Controlled segmented toggle/tab. Active item = white thumb + shadow.
// className is optional and additive (e.g. "ds-segmented--wrap") — most call
// sites have 2-5 options that always fit one row on desktop, so the shared
// base rule stays a plain non-wrapping inline-flex; a caller with many/long
// options (e.g. /follow's per-strategy filter) opts into wrapping instead of
// that behavior change leaking into every other Segmented on the site.
export function Segmented<T extends string | number>({
  options,
  value,
  onChange,
  ariaLabel,
  className,
}: {
  options: ReadonlyArray<SegOption<T>>;
  value: T;
  onChange: (v: T) => void;
  ariaLabel?: string;
  className?: string;
}) {
  return (
    <div
      className={className ? `ds-segmented ${className}` : "ds-segmented"}
      role="group"
      aria-label={ariaLabel}
    >
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          aria-pressed={value === o.value}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/* ----------------------------------------------------------- CopyButton */

// execCommand fallback for contexts without the async clipboard API — e.g.
// the dashboard opened over plain http from another device on the LAN.
function legacyCopy(text: string): boolean {
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.style.position = "fixed";
  ta.style.opacity = "0";
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  }
  ta.remove();
  return ok;
}

export async function copyToClipboard(text: string): Promise<boolean> {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Permission denied / insecure context — fall through to execCommand.
    }
  }
  return legacyCopy(text);
}

// Tiny inline copy-to-clipboard button (e.g. the market slug next to a title).
// Shows ✓ briefly after copying. Click never bubbles (rows may be clickable).
export function CopyButton({
  text,
  label = "复制",
}: {
  text: string;
  label?: string;
}) {
  const [copied, setCopied] = useState(false);
  const { t } = useLang();
  if (!text) return null;
  return (
    <button
      type="button"
      className={copied ? "copy-btn is-copied" : "copy-btn"}
      title={copied ? t("已复制") : `${t(label)}: ${text}`}
      aria-label={`${t(label)} ${text}`}
      onClick={(e) => {
        e.stopPropagation();
        e.preventDefault();
        void copyToClipboard(text).then((ok) => {
          if (!ok) return;
          setCopied(true);
          setTimeout(() => setCopied(false), 1200);
        });
      }}
    >
      {copied ? "✓" : "⧉"}
    </button>
  );
}

/* ------------------------------------------------------------ QuietLink */

// External jump in the same barely-there style as CopyButton (shares its
// .copy-btn look: faint glyph, row-hover reveal). Click never bubbles.
export function QuietLink({
  href,
  title,
  children,
}: {
  href: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <SiteA
      className="copy-btn"
      href={href}
      target="_blank"
      rel="noreferrer"
      title={title}
      aria-label={title}
      onClick={(e) => e.stopPropagation()}
      style={{ textDecoration: "none" }}
    >
      {children}
    </SiteA>
  );
}

/* ----------------------------------------------------- MarketSlugActions */

// The ⧉↗🎯 trio that follows a market subtitle everywhere: ⧉ copies the
// MARKET slug (the per-market key gamma /markets?slug= takes — not the event
// slug), ↗ opens the trade page (lib/tradeLink.ts: TRADE_LINK_BASE when the
// deployment sets one, else Polymarket's own page), 🎯 opens THIS tool's market
// signal card (new tab, same forced window.open as WalletLink — embedded
// webviews ignore target=_blank). One component so every list (scanner /
// consensus / disagreement / accumulation / wallet / discovery) renders the
// exact same affordance. Renders nothing without a slug; 🎯 renders only
// when the caller has the conditionId at hand.
export function MarketSlugActions({
  slug,
  eventSlug,
  conditionId,
}: {
  slug?: string | null;
  eventSlug?: string | null;
  conditionId?: string | null;
}) {
  const { t, localPath } = useLang();
  const s = slug || eventSlug || "";
  if (!s && !conditionId) return null;
  const cardHref = conditionId ? `/market/${conditionId}` : null;
  const tradeHref = tradeLinkFor(slug, eventSlug);
  return (
    <>
      {s && <CopyButton text={s} label="复制 market slug" />}
      {s && tradeHref && (
        <QuietLink
          href={tradeHref}
          title={
            getTradeLinkBase()
              ? t("打开交易页：{s}", { s })
              : t("在 Polymarket 打开：{s}", { s })
          }
        >
          ↗
        </QuietLink>
      )}
      {cardHref && (
        <SiteA
          className="copy-btn"
          href={cardHref}
          target="_blank"
          rel="noreferrer"
          title={t(
            "打开市场信号卡：共识/分歧 · 聪明钱敞口 · 拆单 · 新钱包 · 告警战绩",
          )}
          onClick={(e) => {
            e.stopPropagation();
            e.preventDefault();
            window.open(localPath(cardHref), "_blank", "noopener,noreferrer");
          }}
        >
          🎯
        </SiteA>
      )}
    </>
  );
}

/* ----------------------------------------------------------- WalletLink */

// Every wallet-address click in the app opens the dossier in a NEW tab —
// never an in-place navigation (the user is mid-scan; losing the list state
// costs more than a tab). One shared component instead of seven hand-rolled
// anchors, and the click handler FORCES the new tab via window.open:
// target="_blank" alone is ignored by some embedded webviews (preview
// panels), which would fall back to exactly the in-place jump we're
// preventing. The href stays real so middle-click / copy-link still work.
export function WalletLink({
  address,
  children,
  title,
}: {
  address: string;
  children: ReactNode;
  title?: string;
}) {
  const { t, localPath } = useLang();
  const href = `/wallet/${address.toLowerCase()}`;
  return (
    <SiteA
      className="mono"
      href={href}
      target="_blank"
      rel="noreferrer"
      title={title ?? t("{address} · 新标签打开钱包档案", { address })}
      onClick={(e) => {
        e.stopPropagation(); // never trigger the row's expand/select
        e.preventDefault();
        window.open(localPath(href), "_blank", "noopener,noreferrer");
      }}
    >
      {children}
    </SiteA>
  );
}

/* ------------------------------------------------------------- Category */

// 实现移至 lib/categoryLabel.ts(2026-08-13 二级分类:合成规则可测,app/
// 下没有测试基建);这里 re-export 保持既有调用方的 import 面不变,并把
// 新的 catLabelFine(「体育·NBA」合成)一并暴露给各页面。
import { catLabelFine as catLabelFineRaw } from "../lib/categoryLabel";
export { catLabel, catLabelFine } from "../lib/categoryLabel";

// 双语版分类标签:合成/去重规则仍归 catLabelFine 唯一属主,这里只把合成
// 结果按「·」**逐段**过字典 —— 整串("体育·NBA")永远不会是字典键(词表
// 收的是单个词元),整串查表必然 miss 并回退中文。段内未知值(NBA/F1 等
// 拉丁名)透传原文。t 由调用方从 useLang 传入(本函数保持纯函数)。
export function catLabelFineT(
  t: (zh: string) => string,
  category: string | null | undefined,
  subcategory: string | null | undefined,
): string {
  return catLabelFineRaw(category, subcategory)
    .split("·")
    .map((seg) => t(seg))
    .join("·");
}

/* ----------------------------------------------------------------- Icon */

// A glossary-backed symbol: hovering any 🐳/🏆/🔥/… shows what it means, and
// a TAP shows the same text as a popover (see tip-pop above) so touch screens
// aren't locked out of the explanations. Tooltip text comes from
// app/glossary.ts (the same source as /glossary), so meanings can never drift
// between the hover, the popover and the docs page. 译文键=词表原文,由
// glossary 字典分片统一供给。
export function Icon({ s, title }: { s: string; title?: string }) {
  const { t } = useLang();
  const rawTip = title ?? iconTip(s);
  if (!rawTip) return <span>{s}</span>;
  const tip = t(rawTip);
  return (
    <span
      className="tip-pop"
      title={tip}
      aria-label={tip}
      {...tipPopProps(tip)}
    >
      {s}
    </span>
  );
}

/* ------------------------------------------------------------------ Tag */

type TagVariant = "default" | "brand" | "up" | "down" | "warn";

export function Tag({
  variant = "default",
  children,
}: {
  variant?: TagVariant;
  children: ReactNode;
}) {
  const cls = variant === "default" ? "ds-tag" : `ds-tag ds-tag--${variant}`;
  return <span className={cls}>{children}</span>;
}

// BUY → 绿描边，SELL → 红描边。方向是金融含义。
// 固定 56px 宽(.ds-tag--dir):BUY / SELL 在表格的方向列里要对齐成一条直线,
// 宽度随字数变化会让整列参差。
export function SideTag({ side }: { side: string }) {
  const v = side === "BUY" ? "up" : side === "SELL" ? "down" : "default";
  const base = v === "default" ? "ds-tag" : `ds-tag ds-tag--${v}`;
  return <span className={`${base} ds-tag--dir`}>{side}</span>;
}

/* ------------------------------------------------------------- Field row */

export function Field({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="ds-field">
      <span className="ds-field__label">{label}</span>
      {children}
    </div>
  );
}

/* ------------------------------------------------------------- KPI card */

// KPI 分格 —— 一格。整排格子由外层 .kpi 拼成一张白卡，格间 1px 竖线。
//
// 原来格子左侧有一个 20px emoji 图标位(设计稿画的)。2026-10-30 UI 评审把它
// 拿掉了:65 处调用里大半是装饰(📊 💵 ⏱️ 📈),而本站让 emoji 承担信号 /
// 档位语义(🐳 🏆 🔥 与全部档策略符号)—— 图标位上的 emoji 逼读者先判断
// 「这个有含义还是只是好看」。真正在报状态的那几格(推送通道、引擎心跳、
// 市场开 / 关)改用 StatusDot,颜色与 .status-pill 同源。
//
// spark(图表化 V3,2026-11-13):数字下面那条近 24 小时的小走势(TimePanes 的 spark 画法),
// 压在卡底,同一排几张卡的小走势落在同一条线上。
export function StatCard({
  label,
  children,
  spark,
}: {
  label: string;
  children: ReactNode;
  spark?: ReactNode;
}) {
  return (
    <div className={spark ? "kpi-card kpi-card--spark" : "kpi-card"}>
      <div className="ds-label">{label}</div>
      {children}
      {spark ? <div className="kpi-spark">{spark}</div> : null}
    </div>
  );
}

// 状态点 —— KPI 值、表格格子里的「正常 / 失败 / 留神 / 未验证」。8px 实心圆,
// 只认四种颜色;不带文字,调用方必须紧跟一个说出状态的词(颜色不能单独
// 承载信息,色弱读者与读屏都要靠那个词)。
export type StatusTone = "ok" | "bad" | "warn" | "idle";

export function StatusDot({ tone }: { tone: StatusTone }) {
  return <span className={`status-dot status-dot--${tone}`} aria-hidden />;
}

/* ------------------------------------------------------------ AgeBadge */

const AGE_CLASS: Record<AgeTone, string> = {
  new: "age-new",
  young: "age-young",
  normal: "age-normal",
  old: "age-old",
  unknown: "age-unknown",
};

// Renders an address age (days → badge). Keeps the emoji freshness markers
// from formatAge per product choice; tone drives the (financial) color.
// Tip is tap-reachable via the shared tip-pop popover (cursor comes with it).
export function AgeBadge({ ageDays }: { ageDays: number | null | undefined }) {
  const { lang, t } = useLang();
  const { text, tone } = formatAge(ageDays, lang);
  const title =
    ageDays == null
      ? t(iconTip("…") ?? "")
      : t(
          "地址年龄：钱包首次 Polymarket 活动至今。🆕 = ≤30 天新钱包，红色 = <7 天 — 为一笔交易专门开的新钱包是最强内幕信号之一",
        );
  return (
    <span
      className={`${AGE_CLASS[tone]} tip-pop`}
      title={title}
      {...tipPopProps(title)}
    >
      {text}
    </span>
  );
}

/* ------------------------------------------------------ WalletStatsBadge */

// Client-safe mirror of lib/walletStats.WalletStats (type-only; the lib module
// itself imports better-sqlite3 and must stay server-only).
export type WalletStatsLite = {
  winRate: number | null;
  netPnl: number | null; // net P/L (realized + unrealized), Polymarket-profile figure; null = unknown
  roi: number | null;
  settledCount: number;
  truncated: boolean;
  marketsTraded: number | null; // distinct markets traded; high = automated operator
  isMarketMaker: boolean; // high-frequency market maker/bot — win rate skipped, labeled instead
  economicPnl?: number | null; // all-in P/L (after fees, plus rebates and rewards); display only, absent/null = unknown
};

export type SmartInfoLite = { score: number | null; isWhitelist: boolean };

// Compact signed USD: +$38k / −$1.2m. Sub-$1k amounts round to whole dollars.
export function fmtSignedUsdCompact(n: number): string {
  const sign = n < 0 ? "−" : "+";
  const abs = Math.abs(n);
  const num =
    abs >= 1_000_000
      ? `${(abs / 1_000_000).toFixed(1)}m`
      : abs >= 1_000
        ? `${(abs / 1_000).toFixed(abs >= 10_000 ? 0 : 1)}k`
        : `${Math.round(abs)}`;
  return `${sign}$${num}`;
}

// Settled-market track record for a wallet row: "72% · +$38k", green when the
// wallet is net-profitable, red when net-losing. `undefined` = still loading,
// `null` = lookup failed, settledCount 0 = no settled history yet.
// The trophy and the stats text are SIBLING tip-pops (not nested) so a tap on
// either shows exactly its own popover — a nested tip would have its focus
// stolen by the outer one's click handler.
export function WalletStatsBadge({
  stats,
  smart,
}: {
  stats: WalletStatsLite | null | undefined;
  smart?: SmartInfoLite | null;
}) {
  const { t } = useLang();
  const trophyTip = smart
    ? smart.score != null
      ? t("聪明钱白名单 · 评分 {score}", { score: Math.round(smart.score) })
      : t("聪明钱白名单")
    : "";
  const trophy = smart ? (
    <span
      className="ds-tag ds-tag--brand tip-pop"
      title={trophyTip}
      {...tipPopProps(trophyTip)}
    >
      🏆
    </span>
  ) : null;
  if (stats === undefined) {
    return (
      <span className="mono muted">
        {trophy}
        {trophy ? " " : ""}…
      </span>
    );
  }
  // The all-in figure rides in the tooltip beside the net P/L, never in the
  // badge text: the badge shows what the score reads.
  const allIn =
    stats?.economicPnl != null
      ? t("\n全口径 {v}：扣了手续费，算上返佣和奖励（只展示，评分不用它）", {
          v: fmtSignedUsdCompact(stats.economicPnl),
        })
      : "";
  // High-frequency market maker / bot: win rate is meaningless and uncomputable,
  // so we skip it entirely and label the wallet (see lib/walletStats). Must come
  // BEFORE the settledCount===0 branch (a market maker has no fetched positions).
  if (stats && stats.isMarketMaker) {
    const mmTitle =
      t(
        "🤖 高频做市 / 机器人：交易过 {n} 个不同市场，胜率不适用（做市赚点差、非定向下注）\n盈亏为净盈亏（官方 user-pnl 口径）",
        { n: stats.marketsTraded?.toLocaleString() ?? t("海量") },
      ) + allIn;
    const mmTone = stats.netPnl != null && stats.netPnl < 0 ? "down" : "up";
    return (
      <span className="mono" style={{ whiteSpace: "nowrap" }}>
        {trophy}
        {trophy ? " " : ""}
        <span className="tip-pop" title={mmTitle} {...tipPopProps(mmTitle)}>
          🤖{" "}
          <span className={mmTone}>
            {stats.netPnl != null ? fmtSignedUsdCompact(stats.netPnl) : "—"}
          </span>
        </span>
      </span>
    );
  }
  if (stats === null || stats.settledCount === 0) {
    return (
      <span className="mono muted">
        {trophy}
        {trophy ? " " : ""}
        <span
          className="tip-pop"
          title={t("无已结算战绩")}
          {...tipPopProps(t("无已结算战绩"))}
        >
          —
        </span>
      </span>
    );
  }
  // winRate is null for a TRUNCATED record (the fetched slice is the top of a
  // profit-sorted list — winner-biased, so a real ~100% is a lie). Then the badge
  // shows ONLY the authoritative netPnl, no fake "0%"/"100%". netPnl is the
  // Polymarket-profile net figure (realized + unrealized), NOT the settled-only
  // sum — the tooltip spells that out. null netPnl = value was unavailable.
  const pct = stats.winRate != null ? Math.round(stats.winRate * 100) : null;
  const tone = stats.netPnl != null && stats.netPnl < 0 ? "down" : "up";
  const title =
    (stats.truncated
      ? t(
          "已结算 {n}+ 市场 · 胜率/ROI 无法可靠统计（结算过多，只取到按盈亏排序的最赚一部分）\n盈亏为净盈亏（官方 user-pnl 口径，不受截断影响）",
          { n: stats.settledCount },
        )
      : t("已结算 {n} 市场", { n: stats.settledCount }) +
        (pct != null ? t(" · 胜率 {pct}%", { pct }) : "") +
        (stats.roi != null
          ? t(" · ROI {roi}%", { roi: (stats.roi * 100).toFixed(1) })
          : "") +
        t(
          "\n盈亏数字为净盈亏（已实现+浮动，官方 user-pnl 口径），非上面的已结算口径",
        )) + allIn;
  return (
    <span className="mono" style={{ whiteSpace: "nowrap" }}>
      {trophy}
      {trophy ? " " : ""}
      <span className="tip-pop" title={title} {...tipPopProps(title)}>
        {pct != null ? `${pct}% · ` : ""}
        <span className={tone}>
          {stats.netPnl != null ? fmtSignedUsdCompact(stats.netPnl) : "—"}
        </span>
      </span>
    </span>
  );
}

/* ---------------------------------------------------------- SoundToggle */

// New-record notification sound toggle. Drive it with the useSoundToggle hook
// (state + persistence + chime-on-enable).
// **按钮上不放 emoji**(设计系统 readme §1 硬规则:emoji 只在灰底名称标签内、
// KPI 图标位、12px 小标前缀三处)。原来的 🔔/🔕 兼任了「开/关」的指示,拿掉
// 后由文案 + .ds-btn--active(蓝描边 + 6% 蓝底 + 蓝字)承担 —— 这本来就是这套
// 皮里「此项已选中」的标准表达,比一个要靠辨认铃铛有没有划线的 emoji 更清楚。
export function SoundToggle({
  on,
  onToggle,
  small = false,
}: {
  on: boolean;
  onToggle: () => void;
  // 卡内标题条里用小一档的(首页的鲸鱼动作流)。
  small?: boolean;
}) {
  const { t } = useLang();
  return (
    <button
      type="button"
      className={`ds-btn ${small ? "ds-btn--sm " : ""}${on ? "ds-btn--active" : ""}`}
      onClick={onToggle}
      aria-pressed={on}
      title={
        on
          ? t("新增记录时播放气泡提示音（点击关闭）")
          : t("开启新增记录气泡提示音")
      }
      style={{ flexShrink: 0 }}
    >
      {on ? t("提示音 开") : t("提示音 关")}
    </button>
  );
}

/* ------------------------------------------------------------------ Modal */

// 弹窗 —— 背板点击 + Esc 关闭,卡内滚动。
// 版式出自设计稿:标题条 `16px 24px` + 底边,内容 `16px 24px 24px`,
// 圆角 12,遮罩 rgba(8,29,53,.45),阴影 0 24px 64px rgba(8,29,53,.28)。
// 横向 24px 不是拍脑袋:此前 /follow 详情弹窗实测(getBoundingClientRect
// 量内容块与弹窗四边的实际间距)发现 16px 夹在两个 24px 中间(区块间 gap
// 24、背板外间距 24),两侧看起来比上下更紧 —— 该弹窗单独调到 24 修掉了它。
// 设计稿把 24 定为全站弹窗的横向内边距,于是这里成为默认值,调用方不再
// 需要传 padding(那个 prop 已随之删除)。
export function Modal({
  open,
  onClose,
  title,
  children,
  width = 560,
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  children: ReactNode;
  // number(px)一直够用,直到 /follow 的详情弹窗想要"大屏 1200、窄屏按
  // vw 收窄"这种响应式上限——CSS `min(1200px, 92vw)` 表达力比单个数字强,
  // 加 string 分支让调用方能直接传这类表达式,不用引入新的 prop。
  width?: number | string;
}) {
  const { t } = useLang();
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div
      onClick={onClose}
      role="presentation"
      style={{
        position: "fixed",
        inset: 0,
        background: "var(--ww-scrim)",
        display: "flex",
        alignItems: "flex-start",
        justifyContent: "center",
        padding: "var(--s-6, 24px)",
        zIndex: 1000,
        overflow: "auto",
      }}
    >
      <div
        className="ds-card"
        role="dialog"
        aria-modal="true"
        onClick={(e) => e.stopPropagation()}
        style={{
          width: "100%",
          maxWidth: width,
          boxShadow: "var(--shadow-modal)",
          // 这个 div 是外层 flex 容器(justifyContent:center)里唯一的
          // flex item。flex item 的默认 min-width 是 "auto"(= 内容的
          // min-content 宽度),这个自动最小值会压过 max-width——弹窗内一旦
          // 出现不可换行的宽内容(长表格、横向指标网格),会把整张卡撑得
          // 比 max-width/视口还宽,内容区被迫出现横向滚动条。显式清零,让
          // max-width 说了算,溢出交给下面内容区自己的 overflow:auto 处理。
          minWidth: 0,
          // bug 修复(2026-08):Modal 不用 portal——挂载在调用方 JSX 树里
          // 原来的位置,不脱离文档流。/follow 详情弹窗从"列表"视图的
          // 「详情」按钮打开时,那个按钮在一个 <td> 里,而 .ds-table td 全站
          // 统一 white-space:nowrap(表格默认不换行,靠横向滚动兜底)——这
          // 条继承属性的规则会一路传给弹窗内部所有文字,弹窗里几段本该自动
          // 换行的长提示文案(如成本四段分解、账户推演的说明段)因此被强制
          // 单行,横向撑爆弹窗宽度,出现横向滚动条。从"卡片"视图打开同一个
          // 弹窗不触发——那里的挂载点是普通 div,没有这条继承。显式重置成
          // normal,弹窗的排版不该被它恰好挂在哪个 DOM 位置这种实现细节
          // 影响,这也是更稳妥的做法:以后任何新的挂载点(卡片/列表之外)
          // 都不会重新踩到这个坑。
          whiteSpace: "normal",
          // bug 修复(2026-08,/follow 详情弹窗 tab 化验收时发现):同一个
          // "不用 portal,挂载点的祖先样式会继承进来"根因,这次是另一条继承
          // 属性——列表视图那个 <td> 用的是 .is-right(text-align:right,
          // 数值列右对齐的工具类)。white-space 当时单独重置过,text-align
          // 没有,于是从列表视图打开时,弹窗里所有没有自己显式对齐方式的块
          // (提示文案、tab 切换条等)会整体右对齐,从卡片视图打开则正常
          // 左对齐——本次加 tab 切换条后这条继承第一次变得肉眼可见(tab 条
          // 整体跑到弹窗右侧),此前的口径提示文案/区块标题字号小、行数少,
          // 同样受影响但不易察觉。同样显式重置,不依赖挂载点样式。
          textAlign: "left",
          maxHeight: "85vh",
          display: "flex",
          flexDirection: "column",
          padding: 0,
          overflow: "hidden",
        }}
      >
        {/* 标题条:20/600 + 底边分格线。关闭钮是 28px 无框图标钮 ——
            这套皮里「关闭」不是一个需要描边强调的动作。 */}
        <div
          style={{
            display: "flex",
            alignItems: "flex-start",
            justifyContent: "space-between",
            gap: "var(--s-4)",
            padding: "var(--s-4) var(--s-6)",
            borderBottom: "1px solid var(--ww-border)",
          }}
        >
          <span
            style={{
              minWidth: 0,
              fontSize: "var(--t-xl)",
              fontWeight: 600,
              lineHeight: 1.3,
              color: "var(--ww-text)",
              overflowWrap: "anywhere",
            }}
          >
            {title}
          </span>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("关闭")}
            style={{
              flex: "0 0 auto",
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              width: 28,
              height: 28,
              border: 0,
              borderRadius: "var(--r-btn)",
              background: "none",
              color: "var(--ww-text-muted)",
              fontSize: 18,
              lineHeight: 1,
              cursor: "pointer",
            }}
          >
            ✕
          </button>
        </div>
        {/* 滚动容器在卡片 padding 内侧,竖向滚动条会紧贴内容零间距渲染
            (2026-08-13 真机截图:深度分析各 tab 右列数字几乎顶着滚动条)。
            给滚动容器自己加右内边距,内容与滚动条之间恒有呼吸空间;
            scrollbarGutter:stable 让经典滚动条(Windows 等)出现/消失时
            不引起内容横向跳动,overlay 滚动条(macOS 默认)下宽度为 0、
            无副作用。所有弹窗所有 tab 共此一处,不逐弹窗修。 */}
        <div
          style={{
            overflow: "auto",
            minHeight: 0,
            padding: "var(--s-4) var(--s-6) var(--s-6)",
            scrollbarGutter: "stable",
          }}
        >
          {children}
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------- HoldingCell */

// Current-market-position reference (the "stock"): market value + unrealized %,
// with shares / entry / cash PnL in the tooltip. `…` while loading, `—` when the
// wallet holds none of this outcome now (bought in-window but since cleared).
export function HoldingCell({
  pos,
  loading,
}: {
  pos?: MarketPos;
  loading?: boolean;
}) {
  const { t } = useLang();
  if (!pos) {
    return loading ? (
      <span className="mono muted">…</span>
    ) : (
      <span
        className="muted"
        title={t("当前在该结果无持仓（窗口内买过但已清仓/转向）")}
      >
        —
      </span>
    );
  }
  const tone = pos.cashPnl >= 0 ? "up" : "down";
  const title = t("{shares} 股 · 现价 {cur} · 建仓 {avg} · 浮盈 {pnl}", {
    shares: Math.round(pos.size).toLocaleString("en-US"),
    cur: pos.curPrice.toFixed(3),
    avg: pos.avgPrice.toFixed(3),
    pnl: `${pos.cashPnl >= 0 ? "+" : ""}$${Math.round(pos.cashPnl).toLocaleString("en-US")}`,
  });
  return (
    <span className="mono" title={title}>
      ${Math.round(pos.currentValue).toLocaleString("en-US")}{" "}
      <span className={tone}>
        ({pos.percentPnl >= 0 ? "+" : ""}
        {pos.percentPnl.toFixed(1)}%)
      </span>
    </span>
  );
}
