import type { DB } from "./db";
import { DEFAULT_MIN_WALLETS } from "./holdingsRules";
import { settlementView, type HoldingSettlement } from "./holdingsSettlement";
import {
  filterHoldings,
  loadHoldingsAggregate,
  readLastRun,
  STALE_AFTER_SEC,
  type HoldingMarket,
} from "./smartPositions";
import { cents, durText, esc, urlSeg, usdCompact } from "./tgFormat";

// Telegram 的「持仓榜前 5」(/holdings,第二轮 N4,2026-11-04)。和 /holdings 页面同一份
// 汇总(loadHoldingsAggregate,一张快照只汇总一次)、同一个默认筛选(至少两个池内钱包押
// 同一边)、同一个排序,前列市场带上 UMA 结算进度。只读本地表,零上游,不占查询预算。
// 只展示,不是信号。

export const BOT_HOLDINGS_TOP = 5;

export interface BotHoldingsView {
  snapshotAt: number | null;
  stale: boolean;
  walletsInPlay: number;
  /** 符合默认筛选的市场总数(markets 只给前几个)。 */
  total: number;
  markets: (HoldingMarket & { settlement: HoldingSettlement | null })[];
}

export function buildBotHoldings(
  db: DB,
  nowSec: number,
  top = BOT_HOLDINGS_TOP,
): BotHoldingsView {
  const memo = loadHoldingsAggregate(db);
  const lastRun = readLastRun(db);
  // 拍成功了但池子里没人持仓(表是空的):快照时刻取这一轮的结束时刻(与 /api/holdings 同)。
  const snapshotAt =
    memo.snapshotAt ?? (lastRun && lastRun.ok > 0 ? lastRun.finishedAt : null);
  const settlement = settlementView(db, memo.markets, nowSec);
  const view = filterHoldings(memo.markets, {
    hold: "all",
    minWallets: DEFAULT_MIN_WALLETS,
    q: "",
    atSec: snapshotAt ?? nowSec,
    limit: top,
  });
  return {
    snapshotAt,
    stale: snapshotAt != null && nowSec - snapshotAt > STALE_AFTER_SEC,
    walletsInPlay: memo.walletsInPlay,
    total: view.total,
    markets: view.markets.map((m) => ({
      ...m,
      settlement: settlement.byMarket.get(m.conditionId.toLowerCase()) ?? null,
    })),
  };
}

const stamp = (sec: number): string => {
  const iso = new Date(sec * 1000).toISOString();
  return `${iso.slice(5, 10)} ${iso.slice(11, 16)}`;
};

function clip(s: string, max: number): string {
  const chars = Array.from(s.trim());
  return chars.length > max ? `${chars.slice(0, max - 1).join("")}…` : chars.join("");
}

/** 和持仓榜页面上那枚标记同样的说法;还没人提议、上游没有记录的不标。 */
function settleText(s: HoldingSettlement): string | null {
  const v =
    s.verdict == null
      ? "—"
      : s.verdict.kind === "split"
        ? "五五开"
        : (s.verdictOutcome ?? `第 ${s.verdict.index + 1} 个结果`);
  switch (s.phase) {
    case "proposed":
      return `挑战期 · 提议 ${esc(v)}${s.contested ? "（重新提议）" : ""}`;
    case "challenged":
      return "被质疑 · 等重新提议";
    case "disputed":
      return "UMA 投票中";
    case "resolved":
      return `链上已结算：${esc(v)}`;
    default:
      return null;
  }
}

export function formatBotHoldingsTg(
  v: BotHoldingsView,
  opts: { publicUrl?: string; nowSec: number },
): string {
  const base = (opts.publicUrl ?? "").trim().replace(/\/+$/, "");
  const foot = [
    `口径：池内钱包（不含做市）每小时一张持仓快照；一个钱包在一个市场只算一边，` +
      `至少 ${DEFAULT_MIN_WALLETS} 个钱包押的那一边才上榜，按人数、再按市值排。只展示，不是信号。`,
  ];
  if (base) foot.push(`🔗 <a href="${base}/holdings">完整持仓榜</a>`);
  if (v.snapshotAt == null) {
    return [
      "🐋 <b>聪明钱持仓榜</b>\n还没有持仓快照：引擎每小时给池内钱包拍一次，第一张拍好之后这里就有了。",
      foot.join("\n"),
    ].join("\n\n");
  }
  const head = [
    v.markets.length > 0
      ? `🐋 <b>聪明钱持仓榜 · 前 ${v.markets.length}</b>`
      : "🐋 <b>聪明钱持仓榜</b>",
    `快照 ${stamp(v.snapshotAt)} UTC · ${v.walletsInPlay} 个池内钱包在场 · 上榜市场 ${v.total} 个`,
  ];
  if (v.stale) {
    head.push(`⚠️ 快照已经 ${durText(opts.nowSec - v.snapshotAt)}没更新，引擎可能停过`);
  }
  const blocks = [head.join("\n")];
  if (v.markets.length === 0) {
    blocks.push(`现在没有至少 ${DEFAULT_MIN_WALLETS} 个池内钱包押同一边的市场。`);
  }
  v.markets.forEach((m, i) => {
    const title = esc(clip(m.title || m.conditionId.slice(0, 10), 80));
    const lines = [
      `${i + 1}. ${base ? `<a href="${base}/market/${urlSeg(m.conditionId)}">${title}</a>` : title}`,
    ];
    const [lead, other] = m.sides;
    const facts = [
      `<b>${esc(clip(lead.outcome || "?", 30))}</b>`,
      `${lead.walletCount} 个钱包`,
      `现值 ${usdCompact(lead.valueUsd)}`,
    ];
    if (lead.avgPrice != null && lead.curPrice != null) {
      facts.push(`均价 ${cents(lead.avgPrice)} → 现价 ${cents(lead.curPrice)}`);
    }
    lines.push(`   ${facts.join(" · ")}`);
    if (other) {
      lines.push(
        `   另一边 ${esc(clip(other.outcome || "?", 30))} · ${other.walletCount} 个钱包 · ${usdCompact(other.valueUsd)}`,
      );
    }
    const settle = m.settlement ? settleText(m.settlement) : null;
    if (settle) lines.push(`   ⚖️ ${settle}`);
    blocks.push(lines.join("\n"));
  });
  blocks.push(foot.join("\n"));
  return blocks.join("\n\n");
}
