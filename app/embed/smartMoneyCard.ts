import {
  EMBED_PALETTE,
  embedShell,
  escapeHtml,
  type EmbedTheme,
} from "../../lib/embedCards";
import type { SmartMoneyWidget } from "../../lib/smartMoneyWidget";
import { priceCents, usdShort } from "../format";

// /embed/smart-money/{conditionId} 的渲染(T25 合作方小组件)。和别的嵌入卡同一条纪律:内联样式、零 JS、
// 英文文案、带署名回链。下单按钮的链接由路由给(合作方的参数或本站的推荐参数),这里只负责放进去。

export interface SmartMoneyEmbedOpts {
  theme: EmbedTheme;
  baseUrl: string;
  /** 下单按钮的链接;市场没有事件 slug 时是 null(不画按钮)。 */
  tradeUrl: string | null;
  /** 合作方的名字(署名旁边写「for …」);本站自己的是 null。 */
  partnerName: string | null;
}

const ago = (sec: number): string => {
  if (sec < 3600) return `${Math.max(1, Math.round(sec / 60))}m ago`;
  if (sec < 86_400) return `${Math.round(sec / 3600)}h ago`;
  return `${Math.round(sec / 86_400)}d ago`;
};

function css(theme: EmbedTheme): string {
  const p = EMBED_PALETTE[theme];
  return `
  .sm-bar{display:flex;height:8px;border-radius:4px;overflow:hidden;background:${p.border};margin:6px 0 4px}
  .sm-bar span{display:block;height:100%}
  .sm-side{display:flex;flex-wrap:wrap;justify-content:space-between;gap:4px 12px}
  .sm-h{font-size:11px;text-transform:uppercase;letter-spacing:.04em;margin:10px 0 2px}
  td{padding:2px 0}
  .sm-foot{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:6px 12px;margin-top:10px}
  .sm-credit{font-size:11px}
  .sm-btn{display:inline-block;padding:5px 12px;border-radius:6px;background:${p.link};color:${p.bg};font-weight:600}
  .sm-btn:hover{opacity:.9}`;
}

export function renderSmartMoneyEmbed(
  w: SmartMoneyWidget,
  opts: SmartMoneyEmbedOpts,
  nowSec: number = Math.floor(Date.now() / 1000),
): string {
  const p = EMBED_PALETTE[opts.theme];
  const host = new URL(opts.baseUrl).host;
  const name = w.title || w.conditionId;
  const parts: string[] = [`<p class="title">${escapeHtml(name)}</p>`];

  if (w.empty) {
    parts.push(
      `<p class="muted">This site has no readings for this market yet: no smart-money positions and no large trades in the last 7 days.</p>`,
    );
  } else {
    const sm = w.smartMoney;
    parts.push(`<div class="sm-h muted">Smart money positions</div>`);
    if (!sm) {
      parts.push(
        `<div class="muted">No smart-money wallet holds this market.</div>`,
      );
    } else {
      const [a, b] = sm.sides;
      const total = a.valueUsd + b.valueUsd;
      const shareA = total > 0 ? a.valueUsd / total : 0.5;
      const pctA = Math.round(shareA * 100);
      const dot = (c: string) =>
        `<span class="dot" style="background:${c}"></span>`;
      const label = (o: string | null, fb: string) => escapeHtml(o ?? fb);
      const wallets = (n: number) => `${n} wallet${n === 1 ? "" : "s"}`;
      parts.push(
        `<div class="sm-bar" role="img" aria-label="${escapeHtml(`${a.outcome ?? "First outcome"} ${pctA}%, ${b.outcome ?? "second outcome"} ${100 - pctA}% of smart-money value`)}"><span style="width:${(shareA * 100).toFixed(1)}%;background:${p.series1}"></span><span style="width:${((1 - shareA) * 100).toFixed(1)}%;background:${p.series2}"></span></div>`,
        `<div class="sm-side"><span>${dot(p.series1)}${label(a.outcome, "First outcome")} ${pctA}% · ${usdShort(a.valueUsd)} · ${wallets(a.wallets)}</span><span>${dot(p.series2)}${label(b.outcome, "Second outcome")} ${100 - pctA}% · ${usdShort(b.valueUsd)} · ${wallets(b.wallets)}</span></div>`,
      );
      if (sm.stale) {
        parts.push(
          `<div class="muted" style="font-size:11px">Positions snapshot is more than 3 hours old.</div>`,
        );
      }
    }
    parts.push(`<div class="sm-h muted">Recent large trades (7 days)</div>`);
    if (w.trades.length === 0) {
      parts.push(`<div class="muted">None in the last 7 days.</div>`);
    } else {
      const rows = w.trades
        .map(
          (t) =>
            `<tr><td class="muted">${ago(Math.max(0, nowSec - t.ts))}</td><td>${t.side === "SELL" ? "Sell" : t.side === "BUY" ? "Buy" : ""} ${escapeHtml(t.outcome ?? "")}${t.smart ? ' <span class="muted">· smart</span>' : ""}</td><td class="num">${usdShort(t.usd)}</td><td class="num muted">${t.price != null ? priceCents(t.price) : ""}</td></tr>`,
        )
        .join("");
      parts.push(`<table>${rows}</table>`);
    }
  }
  const credit = `<span class="muted sm-credit">Data from WhaleWatch${opts.partnerName ? ` · for ${escapeHtml(opts.partnerName)}` : ""} · not investment advice</span>`;
  parts.push(
    `<div class="sm-foot">${opts.tradeUrl ? `<a class="sm-btn" href="${escapeHtml(opts.tradeUrl)}" target="_blank" rel="noopener">Trade on Polymarket →</a>` : ""}${credit}</div>`,
  );
  return embedShell(
    opts.theme,
    `WhaleWatch · smart money · ${name}`,
    parts.join("\n"),
    `${opts.baseUrl}/market/${w.conditionId}`,
    host,
    css(opts.theme),
  );
}
