import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { openDb } from "../../../lib/db";
import {
  parsePerpsRange,
  readPerpsInstrument,
  type PerpsInstrumentView,
} from "../../../lib/perps/board";
import { PerpsInstrumentPage } from "../PerpsInstrument";

// 一个永续品种（Y6，T27）：地址是 symbol 小写（/perps/btc-usd），认不出来或者已下架是 404。服务端读本地
// 库给第一屏，零上游；换时间范围时页面自己拉 /api/perps/instrument/<symbol>?range=。
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface Props {
  params: Promise<{ symbol: string }>;
  searchParams: Promise<{ range?: string }>;
}

function load(symbol: string, range?: string): PerpsInstrumentView | null {
  const db = openDb(process.env.DASH_DB ?? "data.sqlite");
  try {
    return readPerpsInstrument(
      db,
      decodeURIComponent(symbol),
      parsePerpsRange(range),
      Math.floor(Date.now() / 1000),
    );
  } finally {
    db.close();
  }
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { symbol } = await params;
  const v = load(symbol);
  if (!v) return { robots: { index: false, follow: false } };
  const name = v.row.display;
  return {
    title: `${name} perpetual — ${name} 永续`,
    description:
      `${name} perpetual on Polymarket: mark price, open interest and funding history, and the largest positions. ${name} 永续合约的价格、未平仓、资金费率曲线和大户仓位。`.slice(
        0,
        300,
      ),
    alternates: { canonical: `/perps/${v.row.slug}` },
  };
}

export default async function Page({ params, searchParams }: Props) {
  const { symbol } = await params;
  const { range } = await searchParams;
  const view = load(symbol, range);
  if (!view) notFound();
  return <PerpsInstrumentPage initial={view} />;
}
