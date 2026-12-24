"use client";

import NextLink from "next/link";
import type { ComponentProps } from "react";
import { useLang } from "./i18n";

// 站内链接。写不带 /en 的地址:在英文网址(/en/…)下自动补上,别处原样(lib/i18n/paths.ts)。
// 页面里都用它,不直接用 next/link;app/siteLink.test.ts 守着。
export default function Link({
  href,
  ...rest
}: ComponentProps<typeof NextLink>) {
  const { localPath } = useLang();
  return (
    <NextLink
      href={typeof href === "string" ? localPath(href) : href}
      {...rest}
    />
  );
}

/** 同一件事的普通 <a>:整页打开、不预取(长表格里一行一个链接时用它)。 */
export function SiteA({ href, ...rest }: ComponentProps<"a">) {
  const { localPath } = useLang();
  return <a href={href == null ? undefined : localPath(href)} {...rest} />;
}
