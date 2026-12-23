// 站点自己的地址和默认值（开源准备，2026-12-22）。
//
// 代码开源以后，别人会用它部署自己的站点，所以默认值不能指向官方站点：没配 PUBLIC_URL 时一律按本机
// http://localhost:3000 拼链接，生产环境在 .env 里写自己的地址。官方站点自己的 .env 写
// PUBLIC_URL=https://whalewatch.wired.fund，拼出来的链接和以前一样。
//
// 纯常量和纯函数，不读库、不发请求，浏览器和服务端都能引。

/** 没配 PUBLIC_URL 时用的地址：本机开发服务器的默认端口。 */
export const DEFAULT_PUBLIC_URL = "http://localhost:3000";

/** 项目源码仓库。推送服务要一个联系地址而站点地址不是 https 时，用它兜底。 */
export const SOURCE_REPO_URL =
  "https://github.com/kydlikebtc/polymarket-whalewatch";

export type SiteEnv = Record<string, string | undefined>;

/** PUBLIC_URL 去掉结尾的斜杠；没配或是空串时用 DEFAULT_PUBLIC_URL。 */
export function siteBaseFrom(env: SiteEnv): string {
  return (env.PUBLIC_URL?.trim() || DEFAULT_PUBLIC_URL).replace(/\/+$/, "");
}

/** 站点地址的主机名部分（带端口），用在分享图和 CSV 署名里。地址写坏了就原样返回。 */
export function siteHostFrom(env: SiteEnv): string {
  const base = siteBaseFrom(env);
  try {
    return new URL(base).host;
  } catch {
    return base;
  }
}

/**
 * 生产环境（NODE_ENV=production）却没配 PUBLIC_URL：推送、分享图、站点地图里的链接都会指向
 * localhost。引擎启动时据此打一行警告。
 */
export function publicUrlMissingInProduction(env: SiteEnv): boolean {
  return env.NODE_ENV === "production" && !env.PUBLIC_URL?.trim();
}
