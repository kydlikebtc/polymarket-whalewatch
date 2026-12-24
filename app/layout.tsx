import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { cookies, headers } from "next/headers";
import "./globals.css";
import { TopNav } from "./ui";
import { LangProvider } from "./i18n";
import { SessionProvider } from "./session";
import { ThemeProvider } from "./theme";
import { LANG_COOKIE, requestLang } from "../lib/i18n/core";
import {
  EN_PREFIX,
  englishPart,
  LANG_HEADER,
  langAlternates,
  PATH_HEADER,
} from "../lib/i18n/paths";
import { THEME_COOKIE, pickTheme, themeAttr } from "../lib/theme";
import { siteBase } from "../lib/seo";
import { openDb } from "../lib/db";
import { SESSION_COOKIE, verifySession } from "../lib/sessions";
import { getUserEmail } from "../lib/userIdentities";
import { isPublicDeployment } from "../lib/apiGuard";
import { effectiveTierFor } from "../lib/planEntitlements";
import { csvExportAllowed } from "../lib/tableCsv";
import { refreshReferralParams } from "../lib/referral";
import { NO_REFERRAL, type ReferralParams } from "../lib/polymarketLinks";
import { ReferralInit } from "./ReferralInit";
import { TradeLinkInit } from "./TradeLinkInit";
import { VisitCounter } from "./VisitCounter";
import { cleanTradeLinkBase } from "../lib/tradeLink";
import { SiteFooter } from "./SiteFooter";
import { DemoNotice } from "./SiteNotice";
import { demoEnabled } from "../lib/demo/mode";
import {
  buildCommitFrom,
  SOURCE_REPO_URL,
  sourceUrlFrom,
} from "../lib/siteDefaults";
import { version } from "../package.json";

const BASE = siteBase();

// 英文主标题面向全球搜索/AI 受众(与 X 播报同一语言策略),description
// 尾部保留中文一句 —— 站内 UI 仍是中文,这里只换对外名片。
//
// metadataBase 按这个地址的语言走:各页的 canonical 写的都是不带 /en 的相对地址,/en 下面拼出来
// 就是英文网址自己(下一轮优化 R15)。分享图要写整条地址,不能跟着拼。
export async function generateMetadata(): Promise<Metadata> {
  const english = (await headers()).get(LANG_HEADER) === "en";
  return english
    ? {
        ...ROOT_METADATA,
        metadataBase: new URL(`${BASE}${EN_PREFIX}`),
        // 首页拼出来会多一个斜杠(/en/),和站点地图里的 /en 对不上:写整条。
        alternates: { canonical: `${BASE}${EN_PREFIX}` },
        description: englishPart(ROOT_METADATA.description),
      }
    : ROOT_METADATA;
}

const ROOT_METADATA = {
  metadataBase: new URL(BASE),
  title: {
    default: "WhaleWatch — Polymarket Whale & Smart-Money Monitor",
    template: "%s | WhaleWatch",
  },
  description:
    "Real-time Polymarket whale trades, split-buy accumulation, fresh wallets and smart-money consensus — every alert validated with 1h/24h follow-through and settlement results. Polymarket 大额成交与聪明钱监控,信号全量验证。",
  alternates: { canonical: "/" },
  // og:url 不在这里写(2026-11-10 之前写的是首页的地址):根布局的 openGraph 每一页都沿用,
  // 写了就等于每一页的分享卡都自称是首页 —— 把 og:url 当正本地址的抓取方(Facebook、
  // LinkedIn)会照着它改去抓首页。不写的话,抓取方用它实际抓的那个地址,每一页都对。
  openGraph: {
    siteName: "WhaleWatch",
    type: "website",
  },
} satisfies Metadata;

// Mobile-first: render at device width so the responsive rules in globals.css
// (stacked-card tables, etc.) actually engage instead of a zoomed-out desktop.
//
// colorScheme 渲染成 <meta name="color-scheme">(2026-11-10,深色主题):样式表
// 还没到的那一小段,浏览器按它决定空白页是深是浅 —— 选了深色的访客翻页时不会
// 先闪一下白。跟随系统的访客两种都声明,浏览器按系统挑。
export async function generateViewport(): Promise<Viewport> {
  const theme = pickTheme((await cookies()).get(THEME_COOKIE)?.value);
  return {
    width: "device-width",
    initialScale: 1,
    colorScheme: theme === "system" ? "light dark" : theme,
  };
}

// WebSite + Organization JSON-LD:全站结构化身份(GEO/富结果的最低配置,
// 更重的 schema 刻意不做 —— 预测市场无标准类型,错标不如少标)。
// 以 <script> 子节点渲染而非 dangerouslySetInnerHTML:内容是编译期常量,
// 且按构造不含 <>&(React 对子节点的转义不会破坏这份 JSON)。
const JSON_LD = JSON.stringify({
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "WebSite",
      "@id": `${BASE}/#website`,
      url: BASE,
      name: "WhaleWatch",
      description:
        "Real-time Polymarket whale and smart-money monitoring with a public validation loop.",
      inLanguage: ["en", "zh-CN"],
    },
    {
      "@type": "Organization",
      "@id": `${BASE}/#org`,
      name: "WhaleWatch",
      url: BASE,
    },
  ],
});

export default async function RootLayout({
  children,
}: {
  children: ReactNode;
}) {
  // 语言判定在服务端完成(英文网址一律英文;其余 cookie 优先、首访看 Accept-Language),Provider
  // 初始值与 <html lang> 同源 → SSR 首帧与客户端一致,零水合错位。
  const jar = await cookies();
  const head = await headers();
  const english = head.get(LANG_HEADER) === "en";
  const lang = requestLang(jar.get(LANG_COOKIE)?.value, head);
  // 告诉搜索引擎这一页的两个语言版本。其他语言的人给英文网址(x-default)。
  const alt = langAlternates(head.get(PATH_HEADER) ?? "/me");
  // 主题同理:选过浅色或深色的访客,data-theme 直接渲染在 <html> 上,首帧就对。
  // 没选过(跟随系统)就不写这个属性,交给 globals.css 的媒体查询。
  const theme = pickTheme(jar.get(THEME_COOKIE)?.value);
  // 演示模式(lib/demo/):每一页最上面写明数据是虚构的,也不让搜索引擎收录。
  const demo = demoEnabled();
  // 登录态同样在服务端解出 —— 顶栏首帧即正确,不闪。verifySession 是只读的
  // (lib/sessions.ts 有测试锁死它不产生写事务),每次渲染多一次 SQLite 点查。
  let signedInAs: string | null = null;
  // 总表能不能导出 CSV(G31):按这个访客此刻的有效档位(到期感知),本地开发一律能。
  let csvExport = !isPublicDeployment();
  // 去 Polymarket 的链接带的推荐参数（Y26）：60 秒节流从 config 读，交给 <ReferralInit> 带到浏览器。
  let referral: ReferralParams = NO_REFERRAL;
  try {
    const db = openDb(process.env.DASH_DB || "data.sqlite");
    referral = refreshReferralParams(db);
    const nowSec = Math.floor(Date.now() / 1000);
    const u = verifySession(db, jar.get(SESSION_COOKIE)?.value ?? "", nowSec);
    signedInAs = u
      ? u.tgUsername
        ? `@${u.tgUsername}`
        : (u.label ?? getUserEmail(db, u.id) ?? "我的")
      : null;
    csvExport = csvExportAllowed(
      u ? effectiveTierFor(u, nowSec) : "anon",
      isPublicDeployment(),
    );
  } catch (e) {
    // 登录态拿不到不该整站白屏 —— 降级成「未登录」。
    console.error("[layout] session lookup failed:", e);
  }
  return (
    <html lang={lang === "en" ? "en" : "zh-CN"} data-theme={themeAttr(theme)}>
      <head>
        {/* 界面字体**不下载** —— 走各平台原生 UI 字体（macOS/iOS 的 SF Pro、
            Windows 的 Segoe UI、Android 的 Roboto）+ 系统中文（PingFang SC /
            微软雅黑）。理由写在 app/globals.css 的 --ww-font 注释里：曾经显式
            加载 Roboto 想「对齐 etherscan 的声明」，反而比 etherscan 在同一台
            Mac 上的实际观感更廉价，而且拉丁与中文来自两家字体、混排会轻重不匀。
            零字体请求，首屏不闪、离线也一致。
            只留 JetBrains Mono：全站唯一的等宽用处是代码面板与行内 code。 */}
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link
          rel="preconnect"
          href="https://fonts.gstatic.com"
          crossOrigin="anonymous"
        />
        <link
          href="https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@400;500;600&display=swap"
          rel="stylesheet"
        />
        {alt ? (
          <>
            <link rel="alternate" hrefLang="zh" href={`${BASE}${alt.zh}`} />
            <link rel="alternate" hrefLang="en" href={`${BASE}${alt.en}`} />
            <link
              rel="alternate"
              hrefLang="x-default"
              href={`${BASE}${alt.en}`}
            />
          </>
        ) : null}
        <script type="application/ld+json">{JSON_LD}</script>
      </head>
      <body>
        <ReferralInit params={referral} />
        <TradeLinkInit base={cleanTradeLinkBase(process.env.TRADE_LINK_BASE)} />
        <VisitCounter />
        <SessionProvider identity={signedInAs} csvExport={csvExport}>
          <LangProvider initial={lang} englishUrl={english}>
            <ThemeProvider initial={theme}>
              {demo ? (
                <DemoNotice docsUrl={`${SOURCE_REPO_URL}#-self-hosting`} />
              ) : null}
              <TopNav />
              {children}
              <SiteFooter
                sourceUrl={sourceUrlFrom(process.env)}
                version={version}
                commit={buildCommitFrom(process.env)}
              />
            </ThemeProvider>
          </LangProvider>
        </SessionProvider>
      </body>
    </html>
  );
}
