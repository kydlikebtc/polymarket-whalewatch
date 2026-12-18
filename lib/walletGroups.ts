import { randomBytes } from "crypto";
import type { DB } from "./db";
import { listWatchRules } from "./notifications";
import { loadLatestSnapshot } from "./smartPositions";

// 钱包关注夹（Y17，T40）：用户自建钱包分组，按组看、按组设提醒。
//
// - 每人最多 5 组，每组最多 50 个钱包；名字 1–40 个字。钱包存小写。
// - 分组视图只读本地库：合计持仓（本站持仓快照里拍到的钱包才有，别的写「没拍到」）、组里几个钱包都持有的市场、
//   最近 7 天本站记下的大单（大额、聪明钱告警）。
// - 提醒：监控规则（lib/notifications.ts）多一个可选字段 walletGroupId，组里任何一个钱包命中就通知。规则引用着的
//   分组不能删（先改规则）。回退到旧代码时这个字段被丢掉，规则按没有分组处理（变宽）。
// - 公开分享：每组一个开关，默认关。打开时发一个新的随机 token（/groups/<token> 只读页），关掉后旧链接失效；页面
//   不写是谁建的。

export const GROUPS_MAX = 5;
export const GROUP_WALLETS_MAX = 50;
export const GROUP_NAME_MAX = 40;
/** 最近大单看多少天。 */
export const GROUP_TRADES_DAYS = 7;
const GROUP_TRADES_MAX = 30;
const SHARED_MARKETS_MAX = 20;

const WALLET_RE = /^0x[0-9a-f]{40}$/;
const TOKEN_RE = /^[A-Za-z0-9_-]{16,64}$/;

export interface WalletGroup {
  id: number;
  name: string;
  public: boolean;
  /** 公开时的分享 token；没公开是 null。 */
  shareToken: string | null;
  wallets: string[];
  createdAt: number;
  updatedAt: number;
}

interface GroupRow {
  id: number;
  user_id: number;
  name: string;
  public: number;
  share_token: string | null;
  created_at: number;
  updated_at: number;
}

export class WalletGroupError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
    this.name = "WalletGroupError";
  }
}

/** 一串地址（逗号、空白、换行分开）→ 小写、去重；认不出的单独列出来。 */
export function parseWalletList(input: unknown): {
  wallets: string[];
  bad: string[];
} {
  const parts = Array.isArray(input)
    ? input.map((x) => String(x))
    : String(input ?? "").split(/[\s,，;；]+/);
  const wallets: string[] = [];
  const bad: string[] = [];
  for (const raw of parts) {
    const w = raw.trim().toLowerCase();
    if (!w) continue;
    if (!WALLET_RE.test(w)) {
      if (bad.length < 5) bad.push(raw.trim().slice(0, 50));
      continue;
    }
    if (!wallets.includes(w)) wallets.push(w);
  }
  return { wallets, bad };
}

function cleanName(name: unknown): string {
  const s = String(name ?? "")
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!s) throw new WalletGroupError("分组名不能为空");
  if ([...s].length > GROUP_NAME_MAX)
    throw new WalletGroupError(`分组名最多 ${GROUP_NAME_MAX} 个字`);
  return s;
}

function membersOf(db: DB, groupIds: number[]): Map<number, string[]> {
  const out = new Map<number, string[]>();
  for (const id of groupIds) out.set(id, []);
  if (groupIds.length === 0) return out;
  const rows = db
    .prepare(
      `SELECT group_id, wallet FROM user_wallet_group_members WHERE group_id IN (${groupIds.map(() => "?").join(", ")}) ORDER BY added_at, wallet`,
    )
    .all(...groupIds) as { group_id: number; wallet: string }[];
  for (const r of rows) out.get(r.group_id)?.push(r.wallet);
  return out;
}

function toGroup(r: GroupRow, wallets: string[]): WalletGroup {
  return {
    id: r.id,
    name: r.name,
    public: r.public === 1,
    shareToken: r.public === 1 ? r.share_token : null,
    wallets,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export function listWalletGroups(db: DB, userId: number): WalletGroup[] {
  const rows = db
    .prepare("SELECT * FROM user_wallet_groups WHERE user_id = ? ORDER BY id")
    .all(userId) as GroupRow[];
  const members = membersOf(
    db,
    rows.map((r) => r.id),
  );
  return rows.map((r) => toGroup(r, members.get(r.id) ?? []));
}

function ownGroup(db: DB, userId: number, groupId: number): GroupRow {
  const r = db
    .prepare("SELECT * FROM user_wallet_groups WHERE id = ? AND user_id = ?")
    .get(groupId, userId) as GroupRow | undefined;
  if (!r) throw new WalletGroupError("分组不存在", 404);
  return r;
}

export function getWalletGroup(
  db: DB,
  userId: number,
  groupId: number,
): WalletGroup {
  const r = ownGroup(db, userId, groupId);
  return toGroup(r, membersOf(db, [r.id]).get(r.id) ?? []);
}

export function createWalletGroup(
  db: DB,
  userId: number,
  name: unknown,
  wallets: unknown,
  nowSec: number,
): WalletGroup {
  const clean = cleanName(name);
  const parsed = parseWalletList(wallets ?? []);
  if (parsed.bad.length)
    throw new WalletGroupError(`认不出的地址：${parsed.bad.join("、")}`);
  if (parsed.wallets.length > GROUP_WALLETS_MAX)
    throw new WalletGroupError(`每组最多 ${GROUP_WALLETS_MAX} 个钱包`);
  return db.transaction(() => {
    const n = (
      db
        .prepare(
          "SELECT COUNT(*) AS n FROM user_wallet_groups WHERE user_id = ?",
        )
        .get(userId) as { n: number }
    ).n;
    if (n >= GROUPS_MAX)
      throw new WalletGroupError(`每人最多 ${GROUPS_MAX} 个分组`);
    const id = Number(
      db
        .prepare(
          "INSERT INTO user_wallet_groups(user_id, name, public, share_token, created_at, updated_at) VALUES (?, ?, 0, NULL, ?, ?)",
        )
        .run(userId, clean, nowSec, nowSec).lastInsertRowid,
    );
    const ins = db.prepare(
      "INSERT OR IGNORE INTO user_wallet_group_members(group_id, wallet, added_at) VALUES (?, ?, ?)",
    );
    for (const w of parsed.wallets) ins.run(id, w, nowSec);
    return getWalletGroup(db, userId, id);
  })();
}

export function renameWalletGroup(
  db: DB,
  userId: number,
  groupId: number,
  name: unknown,
  nowSec: number,
): WalletGroup {
  ownGroup(db, userId, groupId);
  db.prepare(
    "UPDATE user_wallet_groups SET name = ?, updated_at = ? WHERE id = ? AND user_id = ?",
  ).run(cleanName(name), nowSec, groupId, userId);
  return getWalletGroup(db, userId, groupId);
}

/** 加钱包：已经在组里的不算；加完超过 50 个整批不加。 */
export function addGroupWallets(
  db: DB,
  userId: number,
  groupId: number,
  wallets: unknown,
  nowSec: number,
): WalletGroup {
  const parsed = parseWalletList(wallets);
  if (parsed.bad.length)
    throw new WalletGroupError(`认不出的地址：${parsed.bad.join("、")}`);
  if (parsed.wallets.length === 0) throw new WalletGroupError("没有要加的地址");
  return db.transaction(() => {
    ownGroup(db, userId, groupId);
    const have = new Set(membersOf(db, [groupId]).get(groupId));
    const add = parsed.wallets.filter((w) => !have.has(w));
    if (have.size + add.length > GROUP_WALLETS_MAX)
      throw new WalletGroupError(
        `每组最多 ${GROUP_WALLETS_MAX} 个钱包（现在 ${have.size} 个，这次要加 ${add.length} 个）`,
      );
    const ins = db.prepare(
      "INSERT OR IGNORE INTO user_wallet_group_members(group_id, wallet, added_at) VALUES (?, ?, ?)",
    );
    for (const w of add) ins.run(groupId, w, nowSec);
    db.prepare("UPDATE user_wallet_groups SET updated_at = ? WHERE id = ?").run(
      nowSec,
      groupId,
    );
    return getWalletGroup(db, userId, groupId);
  })();
}

export function removeGroupWallet(
  db: DB,
  userId: number,
  groupId: number,
  wallet: string,
  nowSec: number,
): WalletGroup {
  ownGroup(db, userId, groupId);
  db.prepare(
    "DELETE FROM user_wallet_group_members WHERE group_id = ? AND wallet = ?",
  ).run(groupId, String(wallet).toLowerCase());
  db.prepare("UPDATE user_wallet_groups SET updated_at = ? WHERE id = ?").run(
    nowSec,
    groupId,
  );
  return getWalletGroup(db, userId, groupId);
}

/** 打开公开分享时换一个新 token；关掉时清掉（旧链接失效）。 */
export function setWalletGroupPublic(
  db: DB,
  userId: number,
  groupId: number,
  on: boolean,
  nowSec: number,
): WalletGroup {
  ownGroup(db, userId, groupId);
  db.prepare(
    "UPDATE user_wallet_groups SET public = ?, share_token = ?, updated_at = ? WHERE id = ? AND user_id = ?",
  ).run(
    on ? 1 : 0,
    on ? randomBytes(18).toString("base64url") : null,
    nowSec,
    groupId,
    userId,
  );
  return getWalletGroup(db, userId, groupId);
}

/** 删分组：有监控规则引用着就不删。 */
export function deleteWalletGroup(
  db: DB,
  userId: number,
  groupId: number,
): void {
  ownGroup(db, userId, groupId);
  const using = listWatchRules(db, userId).filter(
    (r) => r.walletGroupId === groupId,
  );
  if (using.length)
    throw new WalletGroupError(
      `有 ${using.length} 条监控规则用着这个分组（${using.map((r) => r.name).join("、")}），先改掉规则再删`,
    );
  db.prepare("DELETE FROM user_wallet_groups WHERE id = ? AND user_id = ?").run(
    groupId,
    userId,
  );
}

/** 公开链接 → 分组；没公开、token 不对都是 null。 */
export function publicWalletGroup(db: DB, token: string): WalletGroup | null {
  if (!TOKEN_RE.test(token)) return null;
  const r = db
    .prepare(
      "SELECT * FROM user_wallet_groups WHERE share_token = ? AND public = 1",
    )
    .get(token) as GroupRow | undefined;
  return r ? toGroup(r, membersOf(db, [r.id]).get(r.id) ?? []) : null;
}

// ------------------------------------------------------------------ 分组视图

export interface GroupWalletRow {
  wallet: string;
  /** 本站持仓快照里拍到了（只拍聪明钱池里的钱包）。 */
  inSnapshot: boolean;
  valueUsd: number;
  costUsd: number;
  positions: number;
}

export interface SharedMarket {
  conditionId: string;
  outcome: string;
  title: string;
  slug: string;
  eventSlug: string;
  holders: number;
  valueUsd: number;
  wallets: string[];
}

export interface GroupTrade {
  alertId: number;
  type: "large" | "smart";
  at: number;
  wallet: string;
  side: "BUY" | "SELL";
  conditionId: string;
  title: string;
  outcome: string;
  price: number;
  usd: number;
}

export interface WalletGroupView {
  group: { id: number; name: string; wallets: number };
  snapshotAt: number | null;
  totals: {
    valueUsd: number;
    costUsd: number;
    positions: number;
    /** 快照里拍到的钱包数。 */
    covered: number;
  };
  wallets: GroupWalletRow[];
  /** 组里至少 2 个钱包持有同一边的市场。 */
  shared: SharedMarket[];
  trades: GroupTrade[];
  tradesDays: number;
}

const num = (v: unknown): number | null => {
  const n = typeof v === "string" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) ? n : null;
};

/** 分组视图。只读本地库。 */
export function readWalletGroupView(
  db: DB,
  group: WalletGroup,
  nowSec: number,
): WalletGroupView {
  const members = new Set(group.wallets);
  const snap = loadLatestSnapshot(db);
  const per = new Map<string, GroupWalletRow>();
  for (const w of group.wallets)
    per.set(w, {
      wallet: w,
      inSnapshot: false,
      valueUsd: 0,
      costUsd: 0,
      positions: 0,
    });
  const byMarket = new Map<string, SharedMarket>();
  for (const p of snap.rows) {
    if (!members.has(p.wallet)) continue;
    const row = per.get(p.wallet)!;
    row.inSnapshot = true;
    row.valueUsd += p.valueUsd;
    row.costUsd += p.costUsd;
    row.positions++;
    const key = `${p.conditionId}|${p.outcomeIndex}`;
    let m = byMarket.get(key);
    if (!m) {
      m = {
        conditionId: p.conditionId,
        outcome: p.outcome,
        title: p.groupItemTitle
          ? `${p.groupItemTitle} · ${p.eventTitle || p.title}`
          : p.title,
        slug: p.slug,
        eventSlug: p.eventSlug,
        holders: 0,
        valueUsd: 0,
        wallets: [],
      };
      byMarket.set(key, m);
    }
    if (!m.wallets.includes(p.wallet)) {
      m.wallets.push(p.wallet);
      m.holders++;
    }
    m.valueUsd += p.valueUsd;
  }
  const wallets = [...per.values()].sort(
    (a, b) =>
      Number(b.inSnapshot) - Number(a.inSnapshot) ||
      b.valueUsd - a.valueUsd ||
      a.wallet.localeCompare(b.wallet),
  );
  const shared = [...byMarket.values()]
    .filter((m) => m.holders >= 2)
    .sort((a, b) => b.holders - a.holders || b.valueUsd - a.valueUsd)
    .slice(0, SHARED_MARKETS_MAX);
  return {
    group: { id: group.id, name: group.name, wallets: group.wallets.length },
    snapshotAt: snap.snapshotAt,
    totals: {
      valueUsd: wallets.reduce((s, w) => s + w.valueUsd, 0),
      costUsd: wallets.reduce((s, w) => s + w.costUsd, 0),
      positions: wallets.reduce((s, w) => s + w.positions, 0),
      covered: wallets.filter((w) => w.inSnapshot).length,
    },
    wallets,
    shared,
    trades: readGroupTrades(db, group.wallets, nowSec),
    tradesDays: GROUP_TRADES_DAYS,
  };
}

/** 最近 7 天组里钱包的大单（大额、聪明钱告警；同一笔两种都有只算一次），新的在前。 */
export function readGroupTrades(
  db: DB,
  wallets: readonly string[],
  nowSec: number,
): GroupTrade[] {
  if (wallets.length === 0) return [];
  const rows = db
    .prepare(
      `SELECT id, type, created_at, payload FROM alerts
        WHERE created_at >= ? AND type IN ('large', 'smart')
          AND lower(CASE WHEN json_valid(payload) THEN json_extract(payload, '$.proxyWallet') END) IN (${wallets.map(() => "?").join(", ")})
        ORDER BY created_at DESC, id DESC LIMIT ?`,
    )
    .all(
      nowSec - GROUP_TRADES_DAYS * 86_400,
      ...wallets,
      GROUP_TRADES_MAX * 2,
    ) as { id: number; type: string; created_at: number; payload: string }[];
  const seen = new Map<string, GroupTrade>();
  for (const r of rows) {
    let p: Record<string, unknown>;
    try {
      p = JSON.parse(r.payload) as Record<string, unknown>;
    } catch {
      continue;
    }
    const price = num(p.price);
    const size = num(p.size);
    if (price == null || size == null) continue;
    if (p.side !== "BUY" && p.side !== "SELL") continue;
    const wallet = String(p.proxyWallet ?? "").toLowerCase();
    const at = num(p.timestamp) ?? r.created_at;
    const key = [
      wallet,
      p.transactionHash ?? r.id,
      p.asset ?? "",
      p.side,
      at,
    ].join("|");
    const t: GroupTrade = {
      alertId: r.id,
      type: r.type === "smart" ? "smart" : "large",
      at,
      wallet,
      side: p.side,
      conditionId: String(p.conditionId ?? "").toLowerCase(),
      title: String(p.title ?? ""),
      outcome: String(p.outcome ?? ""),
      price,
      usd: price * size,
    };
    const had = seen.get(key);
    if (!had || (had.type === "large" && t.type === "smart")) seen.set(key, t);
  }
  return [...seen.values()]
    .sort((a, b) => b.at - a.at || b.alertId - a.alertId)
    .slice(0, GROUP_TRADES_MAX);
}
