import type { Metadata } from "next";
import { prefillWallets } from "../../../lib/walletCompare";
import { CompareClient } from "./CompareClient";
import { langMetadata } from "../../langMeta";

// 钱包对比(下一轮脑暴 W16)。地址在 ?w= 里,服务端读出来交给页面:两三个就直接对比(页面自己去取
// /api/wallet-compare),只有一个(从钱包页「对比」点过来)就预填在输入框里等补一个。

export async function generateMetadata(): Promise<Metadata> {
  return langMetadata({
    title: "Wallet compare — 钱包对比",
    description:
      "Put two or three Polymarket wallets side by side: where their current positions overlap, their 30-day record at three levels, and which one bought big first in markets they share. 两三个钱包并排对比。",
    alternates: { canonical: "/wallet/compare" },
  });
}

type Props = { searchParams: Promise<{ w?: string | string[] }> };

export default async function Page({ searchParams }: Props) {
  const { w } = await searchParams;
  const raw = Array.isArray(w) ? w.join(",") : w;
  return <CompareClient initial={prefillWallets(raw)} />;
}
