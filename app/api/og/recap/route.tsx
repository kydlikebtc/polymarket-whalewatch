import { ImageResponse } from "next/og";
import { siteHost } from "../../../../lib/seo";
import { openDb } from "../../../../lib/db";
import {
  getRecap,
  parseRecapSlug,
  recapHeadline,
  type RecapBody,
} from "../../../../lib/eventRecap";
import { usdCompact } from "../../../../lib/xComposer";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 事件复盘分享图（Y28，T18，1200×675）：/recap/<事件> 的 og:image，也是 X 复盘帖的配图。数据全部
// 来自定稿的复盘（lib/eventRecap.ts），本路由只做排版；配色和周报图卡同一套。satori 只有 flexbox，
// 多子元素的 div 必须显式 display:flex。没有这一页答 404。图上不放表情：表情字体要现取，取不到
// 整张图就是 500（开发环境、断网的部署都取不到）。

const INK = "#081d35";
const GREEN = "#00a186";
const RED = "#dc3545";
const DIM = "#6c757d";
const LINE = "#e9ecef";
const WASH = "#f8f9fa";

const clip = (s: string, n: number) =>
  s.length > n ? `${s.slice(0, n - 1)}…` : s;

export async function GET(req: Request) {
  const raw = new URL(req.url).searchParams.get("slug") ?? "";
  const slug = parseRecapSlug(raw);
  let b: RecapBody | null = null;
  if (slug != null) {
    const db = openDb(process.env.DASH_DB ?? "data.sqlite");
    try {
      b = getRecap(db, slug)?.body ?? null;
    } finally {
      db.close();
    }
  }
  if (!b) return new Response("no such recap", { status: 404 });
  const h = recapHeadline(b);
  const stats = [
    { label: "Volume (≥)", value: usdCompact(b.volumeUsd), color: INK },
    {
      label: "Biggest winner",
      value: h.winnerUsd == null ? "—" : `+${usdCompact(h.winnerUsd)}`,
      color: h.winnerUsd == null ? DIM : GREEN,
    },
    {
      label: "Biggest loser",
      value: h.loserUsd == null ? "—" : `−${usdCompact(h.loserUsd)}`,
      color: h.loserUsd == null ? DIM : RED,
    },
    {
      label: "Smart money right",
      value: h.smartPct == null ? "—" : `${Math.round(h.smartPct)}%`,
      color: h.smartPct == null ? DIM : h.smartPct >= 50 ? GREEN : RED,
    },
  ];
  const rows = b.markets.slice(0, 4);
  return new ImageResponse(
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        backgroundColor: "#fff",
        color: INK,
        padding: 48,
        fontSize: 28,
        fontFamily: '"Helvetica Neue", Helvetica, Arial, sans-serif',
      }}
    >
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
        }}
      >
        <div style={{ display: "flex", fontSize: 34, fontWeight: 700 }}>
          WhaleWatch — Event Recap
        </div>
        <div style={{ display: "flex", color: DIM, fontSize: 26 }}>
          settled {new Date(b.settledAt * 1000).toISOString().slice(0, 10)}
        </div>
      </div>
      <div
        style={{
          display: "flex",
          fontSize: 44,
          fontWeight: 700,
          marginTop: 24,
          lineHeight: 1.2,
        }}
      >
        {clip(b.title ?? b.eventSlug, 80)}
      </div>

      <div style={{ display: "flex", gap: 20, marginTop: 28 }}>
        {stats.map((s) => (
          <div
            key={s.label}
            style={{
              display: "flex",
              flexDirection: "column",
              backgroundColor: WASH,
              border: `1px solid ${LINE}`,
              borderRadius: 16,
              padding: "18px 24px",
              flexGrow: 1,
              flexBasis: 0,
            }}
          >
            <div style={{ display: "flex", color: DIM, fontSize: 22 }}>
              {s.label}
            </div>
            <div
              style={{
                display: "flex",
                fontSize: 44,
                fontWeight: 600,
                color: s.color,
                marginTop: 6,
              }}
            >
              {s.value}
            </div>
          </div>
        ))}
      </div>

      <div
        style={{
          display: "flex",
          flexDirection: "column",
          marginTop: 24,
          flexGrow: 1,
        }}
      >
        {rows.map((m, i) => (
          <div
            key={m.conditionId}
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              padding: "10px 8px",
              borderBottom: i < rows.length - 1 ? `1px solid ${LINE}` : "none",
              fontSize: 26,
            }}
          >
            <div style={{ display: "flex" }}>
              {clip(m.title ?? m.conditionId, 62)}
            </div>
            <div style={{ display: "flex", gap: 24 }}>
              <div style={{ display: "flex", color: GREEN }}>
                {clip(m.winner ?? "—", 18)}
              </div>
              <div
                style={{
                  display: "flex",
                  color: DIM,
                  width: 120,
                  justifyContent: "flex-end",
                }}
              >
                {m.volumeUsd == null ? "—" : usdCompact(m.volumeUsd)}
              </div>
            </div>
          </div>
        ))}
      </div>

      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          color: DIM,
          fontSize: 22,
        }}
      >
        <div style={{ display: "flex" }}>
          {siteHost()}/recap — lower bounds from this site&apos;s own
          records
        </div>
        <div style={{ display: "flex" }}>Not financial advice</div>
      </div>
    </div>,
    {
      width: 1200,
      height: 675,
      // 定稿后不改：可以缓存一天。
      headers: { "cache-control": "public, max-age=86400" },
    },
  );
}
