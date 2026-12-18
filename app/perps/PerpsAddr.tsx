"use client";

import Link from "next/link";
import { perpsWalletHref, shortAddr } from "./whalesView";

// 永续账户地址：能开钱包页（T32）的给链接，别的只写缩写。
export function PerpsAddr({ account }: { account: string }) {
  const href = perpsWalletHref(account);
  return href ? (
    <Link href={href} className="mono" title={account}>
      {shortAddr(account)}
    </Link>
  ) : (
    <span className="mono" title={account}>
      {shortAddr(account)}
    </span>
  );
}
