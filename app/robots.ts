import type { MetadataRoute } from "next";
import { demoEnabled } from "../lib/demo/mode";
import { siteBase } from "../lib/seo";

// 环境可变(PUBLIC_URL),不许构建期冻结。
export const dynamic = "force-dynamic";

// GEO 第一信号:显式欢迎主流 AI 爬虫(它们各自匹配到自己的组后就只看
// 该组,所以 disallow 必须在每组重复)。/manage 本分支尚无,前瞻封禁。
const DISALLOW = ["/api/", "/manage"];
// 分享图在 /api/og/ 下面:X 的抓取程序照 robots.txt 办事,不放行它就拿不到图。
const ALLOW = ["/", "/api/og/"];
const AI_CRAWLERS = [
  "GPTBot",
  "OAI-SearchBot",
  "ClaudeBot",
  "Claude-Web",
  "PerplexityBot",
  "Google-Extended",
  "meta-externalagent",
];

export default function robots(): MetadataRoute.Robots {
  // 演示模式里全是虚构的市场和钱包,整站不收录。
  if (demoEnabled()) return { rules: [{ userAgent: "*", disallow: "/" }] };
  return {
    rules: [
      { userAgent: "*", allow: ALLOW, disallow: DISALLOW },
      ...AI_CRAWLERS.map((userAgent) => ({
        userAgent,
        allow: ALLOW,
        disallow: DISALLOW,
      })),
    ],
    sitemap: `${siteBase()}/sitemap.xml`,
  };
}
