import { ImageResponse } from "next/og";
import { siteHost } from "../../../../lib/seo";
import { openDb } from "../../../../lib/db";
import {
  buildWeeklyDigest,
  digestHasContent,
  type DigestHoldings,
  type DigestOi,
  type DigestCombos,
  type DigestWinners,
  type DigestWinner,
} from "../../../../lib/smartMoneyDigest";
import { usdCompact } from "../../../../lib/xComposer";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 周报的第二张图(1200×675):「聪明钱本周动向」(第二轮 N2,2026-11-04)。数据全部来自
// buildWeeklyDigest(lib/smartMoneyDigest,已单测)—— 本路由只做排版。四格:池内钱包加得
// 最多的几边、未平仓量新钱进场、最大的组合单、大赢家回溯(结算前本站报过没有)。研究
// 读数,不是信号;那 7 天四段全空时答 204,worker 只发成绩单那一张。
//
// X 受众是英文:标签全英文,市场标题本来就是英文。默认字体只有拉丁字形,名字和标题里的
// 别的字符去掉(去完是空的就用缩写地址 / 「Untitled」),免得渲染成方框。配色与 /api/og/weekly
// 同一套(站点的 --ww-* 点值,白底)。

const INK = "#081d35";
const GREEN = "#00a186";
const DIM = "#6c757d";
const LINE = "#e9ecef";
const WASH = "#f8f9fa";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dayLabel = (sec: number): string => {
  const d = new Date(sec * 1000);
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`;
};

/** 只留拉丁字形能画的字符,压空白,截长。 */
function latin(v: string, max: number): string {
  const kept = v
    .replace(/[^ -~ -ɏ‐-‧‰-›]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const chars = Array.from(kept);
  return chars.length > max ? `${chars.slice(0, max - 1).join("")}…` : kept;
}
const shortWallet = (w: string) => `${w.slice(0, 6)}…${w.slice(-4)}`;
const walletName = (name: string | null, wallet: string) =>
  (name && latin(name, 18)) || shortWallet(wallet);
const plus = (n: number) => `${n >= 0 ? "+" : ""}${usdCompact(n)}`;

function lead(sec: number): string {
  if (sec >= 2 * 86_400) return `${Math.floor(sec / 86_400)}d`;
  if (sec >= 3600) return `${Math.round(sec / 3600)}h`;
  return `${Math.max(1, Math.round(sec / 60))}m`;
}

function verdict(w: DigestWinner): { text: string; color: string } {
  const b = w.backtrack;
  if (!b) return { text: "combo, not judged", color: DIM };
  if (b.status === "flagged") return { text: `flagged ${lead(b.leadSec ?? 0)} early`, color: GREEN };
  if (b.status === "missed") return { text: "not flagged", color: DIM };
  return { text: "awaiting resolution", color: DIM };
}

/** 一行:左边是名字(放不下就省略号),leftTail 紧跟其后、不截(如「— Yes」),右边是数。 */
type Row = { left: string; leftTail?: string; right: string; rightColor?: string };

function Panel(props: { title: string; note?: string; rows: Row[]; empty: string }) {
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        backgroundColor: WASH,
        border: `1px solid ${LINE}`,
        borderRadius: 16,
        padding: "18px 24px",
        width: 548,
        height: 220,
      }}
    >
      <div style={{ display: "flex", fontSize: 24, fontWeight: 700 }}>{props.title}</div>
      {props.note ? (
        <div style={{ display: "flex", fontSize: 18, color: DIM, marginTop: 4 }}>{props.note}</div>
      ) : null}
      <div style={{ display: "flex", flexDirection: "column", marginTop: 10 }}>
        {props.rows.length === 0 ? (
          <div style={{ display: "flex", fontSize: 20, color: DIM }}>{props.empty}</div>
        ) : (
          props.rows.map((r, i) => (
            <div
              key={i}
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                padding: "6px 0",
                borderBottom: i < props.rows.length - 1 ? `1px solid ${LINE}` : "none",
                fontSize: 20,
              }}
            >
              {/* 每行只占一行:左边放不下就省略号,不折行把面板挤变形。 */}
              <div style={{ display: "flex", flex: 1, minWidth: 0, marginRight: 16 }}>
                <div
                  style={{
                    display: "block",
                    overflow: "hidden",
                    whiteSpace: "nowrap",
                    textOverflow: "ellipsis",
                    minWidth: 0,
                    flexShrink: 1,
                  }}
                >
                  {r.left}
                </div>
                {r.leftTail ? (
                  <div style={{ display: "flex", flexShrink: 0, whiteSpace: "nowrap", marginLeft: 6 }}>
                    {r.leftTail}
                  </div>
                ) : null}
              </div>
              <div style={{ display: "flex", flexShrink: 0, whiteSpace: "nowrap", color: r.rightColor ?? INK }}>
                {r.right}
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

const holdingsRows = (h: DigestHoldings | null): Row[] =>
  (h?.added ?? []).slice(0, 3).map((s) => ({
    left: latin(s.title || "Untitled", 60) || "Untitled",
    leftTail: `— ${latin(s.outcome, 12) || "?"}`,
    right: `${plus(s.usd)} · ${s.wallets} wallet${s.wallets === 1 ? "" : "s"}`,
  }));

const oiRows = (o: DigestOi | null): Row[] =>
  (o?.newMoney ?? []).slice(0, 3).map((r) => ({
    left: latin(r.title ?? "", 60) || "Untitled",
    right: `${plus(r.change)} OI`,
    rightColor: GREEN,
  }));

function comboRows(c: DigestCombos | null): Row[] {
  const l = c?.largest;
  if (!l) return [];
  const pick = l.pick === "yes" ? ' "all hit"' : l.pick === "no" ? ' "not all"' : "";
  return [
    {
      left: `${l.legsTotal}-leg combo · ${walletName(l.name, l.wallet)}`,
      right: `${l.side === "SELL" ? "sold" : "bought"}${pick} ${usdCompact(l.usd)}`,
    },
    ...l.legs.slice(0, 2).map((leg) => ({
      left: `· ${latin(leg.question ?? "", 60) || "Leg"}`,
      right: latin(leg.outcome ?? "", 14) || "?",
    })),
  ];
}

const winnerRows = (w: DigestWinners | null): Row[] =>
  (w?.top ?? []).slice(0, 3).map((x) => {
    const v = verdict(x);
    return {
      left: `${walletName(x.name, x.wallet)} ${plus(x.pnlUsd)}`,
      right: v.text,
      rightColor: v.color,
    };
  });

export async function GET() {
  const db = openDb(process.env.DASH_DB ?? "data.sqlite");
  const d = buildWeeklyDigest(db, Math.floor(Date.now() / 1000));
  if (!digestHasContent(d)) return new Response(null, { status: 204 });
  const week = `${dayLabel(d.fromSec)} – ${dayLabel(d.toSec - 86_400)}`;
  const h = d.holdings;
  const c = d.combos;
  const w = d.winners;
  return new ImageResponse(
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        backgroundColor: "#fff",
        color: INK,
        padding: "32px 40px 28px",
        fontFamily: '"Helvetica Neue", Helvetica, Arial, sans-serif',
      }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <div style={{ display: "flex", fontSize: 38, fontWeight: 700 }}>
          🐋 WhaleWatch — Smart Money This Week
        </div>
        <div style={{ display: "flex", color: DIM, fontSize: 28 }}>{week}</div>
      </div>
      <div style={{ display: "flex", color: DIM, fontSize: 20, marginTop: 6 }}>
        Research readings from public data, not signals · UTC days
      </div>

      <div style={{ display: "flex", gap: 24, marginTop: 18 }}>
        <Panel
          title="Pool wallets added most"
          note={h ? `${h.moves} moves of $1K+ by ${h.wallets} tracked wallets` : undefined}
          rows={holdingsRows(h)}
          empty="No position changes recorded"
        />
        <Panel
          title="New money · open interest"
          note={d.oi ? `binary markets, OI change over ${d.oi.days} days` : undefined}
          rows={oiRows(d.oi)}
          empty={d.oiPending ? "Snapshots not complete for this week" : "No market cleared the new-money bar"}
        />
      </div>
      <div style={{ display: "flex", gap: 24, marginTop: 20 }}>
        <Panel
          title="Largest combo"
          note={c ? `${c.fills} combo fills of $1K+, ${usdCompact(c.usd)} total` : undefined}
          rows={comboRows(c)}
          empty={c ? "Legs not resolved yet" : "No combo fills recorded"}
        />
        <Panel
          title="Big winners — flagged before settlement?"
          note={w ? `${w.seen} seen · ${w.flagged} flagged · ${w.missed} not flagged` : undefined}
          rows={winnerRows(w)}
          empty="No big wins seen this week"
        />
      </div>

      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          color: DIM,
          fontSize: 20,
          marginTop: "auto",
        }}
      >
        <div style={{ display: "flex" }}>{siteHost()} — not counted in the track record</div>
        <div style={{ display: "flex" }}>Not financial advice</div>
      </div>
    </div>,
    { width: 1200, height: 675 },
  );
}
