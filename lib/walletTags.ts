import type { DB } from "./db";
import { MARKET_MAKER_MIN_MARKETS } from "./walletStats";
import { INCENTIVE_LED_SHARE } from "./walletPnl";
import { ADMIT_EVIDENCE_WINDOW_SEC } from "./admission";

// ---------------------------------------------------------------------------
// Derived wallet tags — the first brick of the wallet-label system (方向③).
// Nothing here is stored: every tag is derived on read from tables that
// already exist (smart_wallets / wallet_stats / wallet_candidates), following
// the codebase's "store raw features, derive labels" convention. A tag's
// `key` is a stable machine id (drives filtering); `label` is the display.
// ---------------------------------------------------------------------------

export type WalletTagKind = "status" | "source" | "channel";

export interface WalletTag {
  key: string; // stable filter id, e.g. 'whitelist' | 'bot' | 'src:category:tech' | 'ch:echo'
  label: string; // display text, e.g. '🏅 分类榜·tech' | '🔁 共识同行 ×3'
  kind: WalletTagKind;
  // Channel tags: distinct evidence markets inside the recurrence window.
  count?: number;
}

// 渠道证据标签的权威符号表 —— /glossary 的词条、/discovery 的漏斗、
// 钱包档案的 chips 全从这里派生。
// 「一符两义」纪律(2026-09-04 裁决):同一屏内一个 emoji 只能有一个含义。
// 早期赢家用 🥇 而不是 🎯 —— 🎯 已经是「冷门猎手」风格标签与「市场信号卡」
// 跳转钮的符号,三者会同屏出现。echo 保持 🔁 不改成 🔥:🔥 是五级信号阶梯
// 最高级「聪明钱共识」的专用符号。
export const CHANNEL_TAG_META: Record<string, { icon: string; name: string }> =
  {
    echo: { icon: "🔁", name: "共识同行" },
    splitter: { icon: "🧩", name: "拆单建仓" },
    insider: { icon: "🕵️", name: "内幕签名" },
    early_winner: { icon: "🥇", name: "早期赢家" },
  };

export function sourceTag(source: string): WalletTag {
  if (source.startsWith("category:")) {
    return {
      key: `src:${source}`,
      label: `🏅 分类榜·${source.slice("category:".length)}`,
      kind: "source",
    };
  }
  if (source.startsWith("discovered:")) {
    const ch = source.slice("discovered:".length);
    const meta = CHANNEL_TAG_META[ch];
    return {
      key: `src:${source}`,
      label: `🔭 发现入池·${meta ? meta.name : ch}`,
      kind: "source",
    };
  }
  return { key: "src:leaderboard", label: "🏛 全局榜", kind: "source" };
}

/**
 * 「靠返佣奖励」(第二轮 U9,2026-11-06):全口径盈利里返佣、奖励、收益和推荐收入占
 * 一半以上(wallet_stats.wallet_income ÷ economic_pnl ≥ INCENTIVE_LED_SHARE,与钱包
 * 档案盈亏拆解的「主要靠返佣和奖励」同一条线;持仓本身亏、靠返佣奖励转正的也在内)。
 * 只是标记:做市判定(🤖,交易过的市场数)、评分、准入都不读它。
 */
export const INCENTIVE_TAG: WalletTag = {
  key: "incentive",
  label: "💸 靠返佣奖励",
  kind: "status",
};

export function channelTag(channel: string, count: number): WalletTag {
  const meta = CHANNEL_TAG_META[channel];
  return {
    key: `ch:${channel}`,
    label: `${meta ? `${meta.icon} ${meta.name}` : channel} ×${count}`,
    kind: "channel",
    count,
  };
}

/**
 * Batch tag derivation for a set of addresses (lowercased in, lowercased
 * keys out). One indexed query per underlying table. Order inside a wallet's
 * list: status tags (bot/incentive/whitelist) → source → channels by evidence
 * breadth.
 */
export function getWalletTagsBatch(
  db: DB,
  addresses: string[],
  nowSec: number = Math.floor(Date.now() / 1000),
): Map<string, WalletTag[]> {
  const distinct = [...new Set(addresses.map((a) => a.toLowerCase()))];
  const out = new Map<string, WalletTag[]>();
  if (distinct.length === 0) return out;
  for (const a of distinct) out.set(a, []);
  const ph = distinct.map(() => "?").join(",");

  const pool = db
    .prepare(
      `SELECT address, source, is_whitelist FROM smart_wallets WHERE address IN (${ph})`,
    )
    .all(...distinct) as {
    address: string;
    source: string | null;
    is_whitelist: number;
  }[];
  for (const r of pool) {
    const tags = out.get(r.address.toLowerCase())!;
    if (r.is_whitelist) {
      tags.push({ key: "whitelist", label: "🏆 手动白名单", kind: "status" });
    }
    if (r.source) tags.push(sourceTag(r.source));
    else if (!r.is_whitelist) {
      // In the pool with no attribution (pre-source legacy row).
      tags.push({
        key: "src:unknown",
        label: "池成员·来源未知",
        kind: "source",
      });
    }
  }

  const bots = db
    .prepare(
      `SELECT wallet FROM wallet_stats WHERE markets_traded >= ${MARKET_MAKER_MIN_MARKETS} AND wallet IN (${ph})`,
    )
    .all(...distinct) as { wallet: string }[];
  for (const r of bots) {
    out
      .get(r.wallet.toLowerCase())!
      .unshift({ key: "bot", label: "🤖 做市机器人", kind: "status" });
  }

  // 全口径赚钱、而且一半以上来自返佣和奖励。两列都要有数:NULL 是「还不知道」
  // (缓存早于这一列,下次刷新补上),不是零。紧跟 🤖(两个琥珀色的提醒打头),
  // 排在 🏆 和来源之前,和标签说明里的顺序一致。
  const incentive = db
    .prepare(
      `SELECT wallet FROM wallet_stats
        WHERE economic_pnl > 0 AND wallet_income > 0
          AND wallet_income >= ? * economic_pnl AND wallet IN (${ph})`,
    )
    .all(INCENTIVE_LED_SHARE, ...distinct) as { wallet: string }[];
  for (const r of incentive) {
    const tags = out.get(r.wallet.toLowerCase())!;
    tags.splice(tags[0]?.key === "bot" ? 1 : 0, 0, { ...INCENTIVE_TAG });
  }

  const evidence = db
    .prepare(
      `SELECT address, channel, COUNT(DISTINCT condition_id) AS markets
         FROM wallet_candidates
        WHERE evidence_ts >= ? AND address IN (${ph})
        GROUP BY address, channel`,
    )
    .all(nowSec - ADMIT_EVIDENCE_WINDOW_SEC, ...distinct) as {
    address: string;
    channel: string;
    markets: number;
  }[];
  const perWallet = new Map<string, WalletTag[]>();
  for (const r of evidence) {
    const list = perWallet.get(r.address) ?? [];
    list.push(channelTag(r.channel, r.markets));
    perWallet.set(r.address, list);
  }
  for (const [addr, chTags] of perWallet) {
    chTags.sort((a, b) => (b.count ?? 0) - (a.count ?? 0));
    out.get(addr.toLowerCase())!.push(...chTags);
  }
  return out;
}

/** Single-wallet convenience for the dossier API. */
export function getWalletTags(
  db: DB,
  address: string,
  nowSec?: number,
): WalletTag[] {
  return (
    getWalletTagsBatch(db, [address], nowSec).get(address.toLowerCase()) ?? []
  );
}
