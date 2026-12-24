import { z } from "zod";
import type { DB } from "./db";
import { discordPublicUrl } from "./discordConfig";
import { getHoldersSnapshot } from "./holdersService";
import {
  fetchCurrentHoldings,
  type Holding,
  type HoldingsSummary,
} from "./holdings";
import { mapLimit } from "./mapLimit";
import type { RawHolderGroup } from "./marketHolders";
import {
  readSmartMoney,
  readWhaleFlow,
  type PretradeSmartMoney,
  type PretradeWhaleFlow,
} from "./marketPretrade";
import {
  notificationLimits,
  type NotificationEvent,
  type NotificationKind,
} from "./notifications";
import { readPublicSettleRisk } from "./settleRisk";
import { ROW_MAX_AGE_SEC, STALE_AFTER_SEC } from "./smartPositions";
import { logSwitch, onOff } from "./switchLog";
import { getDiscordIdentity } from "./userIdentities";
import { getUser } from "./users";

// 我的持仓体检(Y16 / T15,2026-12-17)。用户贴上自己的钱包地址(每人最多 3 个,只读公开数据,不要求签名),
// 个人页上每个持仓旁边列出它现在的处境:聪明钱在这个市场押哪边、用户这一边的聪明钱 24 小时变了多少、最近 7 天
// 大单净流向、用户的均价在持有人成本里的位置、结算风险分(公开以后)、离结束还有多久。只陈述读数,不写「该卖了」。
//
// 「聪明钱减仓」提醒(规则类型 my_position_exit):用户持有的市场里,聪明钱在用户那一边的持仓 24 小时少了
// 超过设定比例(默认 30%)就通知。规则存在 position_exit_rules(不进 watch_rules,见 myPositionsSchema.ts);
// 站点开关 my_position_exit 默认关,关着时每小时那一轮不跑,也不能新开。付费档可用,渠道和别的外发通知一样。
// 判断要知道用户现在持有什么:开了提醒的用户的钱包每小时读一次持仓,全站最多 200 个,超出的按开提醒的先后排队。
//
// 聪明钱 24 小时前的持仓 = 现在的快照减去 24 小时里记下的变动(smart_position_moves,只记 ≥ $1k 的变动,
// 清仓确认了才算),所以是近似值:零碎的小变动不在里面。

export const MY_WALLET_LIMIT = 3;
export const MY_WALLET_LABEL_MAX = 30;
export const EXIT_PCT_DEFAULT = 30;
export const EXIT_PCT_MIN = 10;
export const EXIT_PCT_MAX = 90;
/** 每小时那一轮最多读几个钱包(全站)。 */
export const EXIT_WALLET_CAP = 200;
/** 聪明钱在这一边 24 小时前的市值不到这个数不提醒(太小的比例变化没有意义)。 */
export const EXIT_FLOOR_USD = 1_000;
export const EXIT_STEP_SEC = 3_600;
/** 页面打开时读的持仓缓存多久。 */
export const POSITIONS_CACHE_SEC = 600;
/** 一个钱包最多给几个持仓读持有人名单(按市值从大到小)。 */
export const HOLDER_READS_PER_WALLET = 5;
export const FLOW_HOURS = 7 * 24;
export const MY_POSITION_EXIT_KEY = "my_position_exit";
export const POSITION_EXIT_KIND = "my_position_exit";
const DAY_SEC = 86_400;
const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;

export class MyPositionsError extends Error {
  constructor(
    message: string,
    readonly code:
      | "bad_address"
      | "limit"
      | "duplicate"
      | "missing"
      | "closed"
      | "tier"
      | "channel",
  ) {
    super(message);
    this.name = "MyPositionsError";
  }
}

export function normalizeAddress(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const v = raw.trim();
  return ADDRESS_RE.test(v) ? v.toLowerCase() : null;
}

// ------------------------------------------------------------------ 站点开关

export function getMyPositionExit(db: DB): boolean {
  try {
    const row = db
      .prepare("SELECT value FROM config WHERE key = ?")
      .get(MY_POSITION_EXIT_KEY) as { value: string } | undefined;
    return row?.value === "1";
  } catch {
    return false;
  }
}

export function setMyPositionExit(db: DB, on: boolean, actor?: string): void {
  logSwitch(
    db,
    MY_POSITION_EXIT_KEY,
    onOff(getMyPositionExit(db)),
    onOff(on),
    actor,
  );
  db.prepare(
    "INSERT INTO config(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
  ).run(MY_POSITION_EXIT_KEY, on ? "1" : "0");
}

// ------------------------------------------------------------------ 钱包

export interface UserWallet {
  address: string;
  label: string | null;
  addedAt: number;
  checkedAt: number | null;
}

export function listUserWallets(db: DB, userId: number): UserWallet[] {
  return (
    db
      .prepare(
        "SELECT address, label, added_at, checked_at FROM user_wallets WHERE user_id = ? ORDER BY added_at, address",
      )
      .all(userId) as {
      address: string;
      label: string | null;
      added_at: number;
      checked_at: number | null;
    }[]
  ).map((r) => ({
    address: r.address,
    label: r.label,
    addedAt: r.added_at,
    checkedAt: r.checked_at,
  }));
}

export function addUserWallet(
  db: DB,
  userId: number,
  rawAddress: unknown,
  rawLabel: unknown,
  nowSec: number,
): UserWallet {
  const address = normalizeAddress(rawAddress);
  if (!address)
    throw new MyPositionsError(
      "钱包地址要是 0x 开头的 40 位十六进制",
      "bad_address",
    );
  const label =
    typeof rawLabel === "string" && rawLabel.trim() !== ""
      ? rawLabel.trim().slice(0, MY_WALLET_LABEL_MAX)
      : null;
  db.transaction(() => {
    const have = listUserWallets(db, userId);
    if (have.some((w) => w.address === address)) {
      throw new MyPositionsError("这个地址已经加过了", "duplicate");
    }
    if (have.length >= MY_WALLET_LIMIT) {
      throw new MyPositionsError(
        `最多加 ${MY_WALLET_LIMIT} 个钱包，请先删掉一个`,
        "limit",
      );
    }
    db.prepare(
      "INSERT INTO user_wallets(user_id, address, label, added_at) VALUES(?, ?, ?, ?)",
    ).run(userId, address, label, nowSec);
  }).immediate();
  return listUserWallets(db, userId).find((w) => w.address === address)!;
}

export function removeUserWallet(
  db: DB,
  userId: number,
  rawAddress: unknown,
): boolean {
  const address = normalizeAddress(rawAddress);
  if (!address) return false;
  return (
    db
      .prepare("DELETE FROM user_wallets WHERE user_id = ? AND address = ?")
      .run(userId, address).changes > 0
  );
}

// ------------------------------------------------------------------ 提醒规则

export const EXIT_CHANNELS = ["inbox", "telegram", "discord"] as const;
export type ExitChannel = (typeof EXIT_CHANNELS)[number];

export const PositionExitInput = z.object({
  pct: z
    .number()
    .finite()
    .min(EXIT_PCT_MIN)
    .max(EXIT_PCT_MAX)
    .default(EXIT_PCT_DEFAULT),
  channels: z.array(z.enum(EXIT_CHANNELS)).min(1).max(3),
  active: z.boolean().default(true),
});

export interface PositionExitRule {
  pct: number;
  channels: ExitChannel[];
  active: boolean;
  createdAt: number;
  startsAt: number;
}

export function getPositionExitRule(
  db: DB,
  userId: number,
): PositionExitRule | null {
  const r = db
    .prepare(
      "SELECT pct, channels, active, created_at, starts_at FROM position_exit_rules WHERE user_id = ?",
    )
    .get(userId) as
    | {
        pct: number;
        channels: string;
        active: number;
        created_at: number;
        starts_at: number;
      }
    | undefined;
  if (!r) return null;
  let channels: ExitChannel[] = ["inbox"];
  try {
    const parsed = z
      .array(z.enum(EXIT_CHANNELS))
      .safeParse(JSON.parse(r.channels));
    if (parsed.success && parsed.data.length) channels = parsed.data;
  } catch {
    // 读不出来按只进站内通知
  }
  return {
    pct: r.pct,
    channels,
    active: r.active === 1,
    createdAt: r.created_at,
    startsAt: r.starts_at,
  };
}

/**
 * 存或改这条提醒。打开(active)时:站点开关要开着、要付费档(和别的外发通知一样)、选的渠道要绑好。
 * 关掉随时可以。created_at 第一次存时定下,决定每小时那一轮的排队先后;starts_at 每次存都重置,之前的变化不补推。
 */
export function savePositionExitRule(
  db: DB,
  userId: number,
  input: unknown,
  nowSec: number,
): PositionExitRule {
  const v = PositionExitInput.parse(input);
  const channels = [...new Set(v.channels)];
  if (v.active) {
    if (!getMyPositionExit(db)) {
      throw new MyPositionsError("聪明钱减仓提醒还没开放", "closed");
    }
    const user = getUser(db, userId);
    if (!user || user.status !== "active")
      throw new MyPositionsError("账户不可用", "tier");
    if (!notificationLimits(db, userId, nowSec).privateChannels) {
      throw new MyPositionsError("聪明钱减仓提醒需要有效会员", "tier");
    }
    if (channels.includes("telegram") && !user.tgChatId) {
      throw new MyPositionsError("请先绑定 Telegram", "channel");
    }
    if (channels.includes("discord") && !getDiscordIdentity(db, userId)) {
      throw new MyPositionsError("请先绑定 Discord", "channel");
    }
  }
  db.prepare(
    `INSERT INTO position_exit_rules(user_id, pct, channels, active, created_at, starts_at)
     VALUES(?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET pct = excluded.pct, channels = excluded.channels,
       active = excluded.active, starts_at = excluded.starts_at`,
  ).run(
    userId,
    v.pct,
    JSON.stringify(channels),
    v.active ? 1 : 0,
    nowSec,
    nowSec,
  );
  return getPositionExitRule(db, userId)!;
}

export function deletePositionExitRule(db: DB, userId: number): boolean {
  return (
    db.prepare("DELETE FROM position_exit_rules WHERE user_id = ?").run(userId)
      .changes > 0
  );
}

/** 每小时那一轮要读的钱包:开着提醒、账户正常、付费档的用户,按开提醒的先后,同一地址只读一次。 */
export function exitQueue(
  db: DB,
  nowSec: number,
): { address: string; userIds: number[] }[] {
  const rows = db
    .prepare(
      `SELECT r.user_id, w.address FROM position_exit_rules r
         JOIN user_wallets w ON w.user_id = r.user_id
        WHERE r.active = 1
        ORDER BY r.created_at, r.user_id, w.added_at, w.address`,
    )
    .all() as { user_id: number; address: string }[];
  const eligible = new Map<number, boolean>();
  const ok = (id: number) => {
    if (!eligible.has(id)) {
      const u = getUser(db, id);
      eligible.set(
        id,
        !!u &&
          u.status === "active" &&
          notificationLimits(db, id, nowSec).privateChannels,
      );
    }
    return eligible.get(id)!;
  };
  const out = new Map<string, number[]>();
  for (const r of rows) {
    if (!ok(r.user_id)) continue;
    const list = out.get(r.address);
    if (list) list.push(r.user_id);
    else out.set(r.address, [r.user_id]);
  }
  return [...out].map(([address, userIds]) => ({ address, userIds }));
}

/** 一个用户的钱包在每小时那一轮里排第几(从 1 起),超过上限的是在排队。 */
export function exitQueueFor(
  db: DB,
  userId: number,
  nowSec: number,
): { address: string; position: number; queued: boolean }[] {
  return exitQueue(db, nowSec)
    .map((q, i) => ({ q, position: i + 1 }))
    .filter(({ q }) => q.userIds.includes(userId))
    .map(({ q, position }) => ({
      address: q.address,
      position,
      queued: position > EXIT_WALLET_CAP,
    }));
}

// ------------------------------------------------------------------ 读数

export interface SmartSideChange {
  outcomeIndex: 0 | 1;
  snapshotAt: number;
  stale: boolean;
  /** 池内钱包在这一边现在的份额和市值。 */
  nowSize: number;
  nowValueUsd: number;
  /** 24 小时前的份额 = 现在减去 24 小时里记下的变动;市值按现在的价格折算(价格读不到是 null)。 */
  prevSize: number;
  prevValueUsd: number | null;
  /** (现在 − 24 小时前) / 24 小时前;24 小时前是 0 时 null。 */
  changePct: number | null;
}

export function smartSideChange(
  db: DB,
  cid: string,
  outcomeIndex: 0 | 1,
  nowSec: number,
): SmartSideChange | null {
  const head = db
    .prepare("SELECT MAX(fetched_at) AS ts FROM smart_positions")
    .get() as {
    ts: number | null;
  };
  if (head.ts == null) return null;
  const now = db
    .prepare(
      `SELECT COALESCE(SUM(size), 0) AS size, COALESCE(SUM(value_usd), 0) AS value
         FROM smart_positions WHERE condition_id = ? AND outcome_index = ? AND fetched_at >= ?`,
    )
    .get(cid, outcomeIndex, head.ts - ROW_MAX_AGE_SEC) as {
    size: number;
    value: number;
  };
  const moved = db
    .prepare(
      `SELECT COALESCE(SUM(size_after - size_before), 0) AS d, MAX(price) AS price
         FROM smart_position_moves
        WHERE condition_id = ? AND outcome_index = ? AND ts > ? AND ts <= ?
          AND (kind <> 'exit' OR confirmed_at IS NOT NULL)`,
    )
    .get(cid, outcomeIndex, nowSec - DAY_SEC, nowSec) as {
    d: number;
    price: number | null;
  };
  const prevSize = Math.max(0, now.size - moved.d);
  const price = now.size > 0 ? now.value / now.size : moved.price;
  return {
    outcomeIndex,
    snapshotAt: head.ts,
    stale: nowSec - head.ts > STALE_AFTER_SEC,
    nowSize: now.size,
    nowValueUsd: now.value,
    prevSize,
    prevValueUsd: price != null ? prevSize * price : null,
    changePct: prevSize > 0 ? (now.size - prevSize) / prevSize : null,
  };
}

/** 提醒的判断:24 小时前够门槛、快照不旧、少了至少 pct%。 */
export function exitTriggered(
  pct: number,
  ch: SmartSideChange | null,
): boolean {
  if (!ch || ch.stale || ch.changePct == null) return false;
  if (ch.prevValueUsd == null || ch.prevValueUsd < EXIT_FLOOR_USD) return false;
  return -ch.changePct * 100 >= pct;
}

export interface HolderCostPosition {
  /** 同一边、有成本价的其他持有人(前 100 名里)。 */
  holders: number;
  /** 他们的份额里,均价比你高的占多少(0–1)。 */
  dearerShare: number;
  /** 名单是不是给满了(名单外还有人)。 */
  capped: boolean;
}

export function holderCostPosition(
  groups: readonly RawHolderGroup[],
  outcomeIndex: number,
  avgPrice: number,
  wallet: string,
): HolderCostPosition | null {
  let shares = 0;
  let dearer = 0;
  let holders = 0;
  let capped = false;
  for (const g of groups) {
    const rows = g.holders.filter((h) => h.outcomeIndex === outcomeIndex);
    if (!rows.length) continue;
    if (g.served >= 100) capped = true;
    for (const h of rows) {
      if (h.wallet === wallet || h.entryCostUsd == null || h.shares <= 0)
        continue;
      holders++;
      shares += h.shares;
      if (h.entryCostUsd / h.shares > avgPrice) dearer += h.shares;
    }
  }
  if (!holders || shares <= 0) return null;
  return { holders, dearerShare: dearer / shares, capped };
}

export interface PositionCheck {
  conditionId: string;
  title: string;
  slug: string;
  eventSlug: string;
  outcome: string;
  outcomeIndex: 0 | 1 | null;
  size: number;
  avgPrice: number;
  curPrice: number;
  valueUsd: number;
  cashPnl: number;
  endDate: string | null;
  /** 离写明的结束时间还有多少秒;没写、或者读不出来是 null,过了是负数。 */
  endsInSec: number | null;
  smart: (PretradeSmartMoney & { mySide: SmartSideChange | null }) | null;
  /** 最近 7 天单笔 ≥ $10k 的主动成交;myNetUsd 是押你这一边的减去押另一边的。 */
  whaleFlow: (PretradeWhaleFlow & { myNetUsd: number | null }) | null;
  /** 只给按市值排前 HOLDER_READS_PER_WALLET 个的持仓读;没读是 undefined,读了没结果是 null。 */
  holderCost?: HolderCostPosition | null;
  settleRisk: { tier: string; score: number } | null;
}

export interface WalletCheck {
  address: string;
  label: string | null;
  fetchedAt: number | null;
  truncated: boolean;
  positions: PositionCheck[];
  /** 这次没读到持仓(上游出错或被限流)。 */
  error: string | null;
}

function endsIn(endDate: string | null, nowSec: number): number | null {
  if (!endDate) return null;
  const ms = Date.parse(endDate);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) - nowSec : null;
}

/** 一个持仓的本地读数(不读上游)。 */
export function positionCheck(
  db: DB,
  h: Holding & { outcomeIndex?: number | null },
  nowSec: number,
): PositionCheck {
  const cid = h.conditionId.toLowerCase();
  const oi =
    h.outcomeIndex === 0 || h.outcomeIndex === 1 ? h.outcomeIndex : null;
  const sm = cid ? readSmartMoney(db, cid, nowSec) : null;
  const flow = cid ? readWhaleFlow(db, cid, nowSec, FLOW_HOURS).flow : null;
  const risk = cid ? readPublicSettleRisk(db, cid) : null;
  return {
    conditionId: cid,
    title: h.title,
    slug: h.slug,
    eventSlug: h.eventSlug,
    outcome: h.outcome,
    outcomeIndex: oi,
    size: h.size,
    avgPrice: h.avgPrice,
    curPrice: h.curPrice,
    valueUsd: h.currentValue,
    cashPnl: h.cashPnl,
    endDate: h.endDate,
    endsInSec: endsIn(h.endDate, nowSec),
    smart: sm
      ? {
          ...sm,
          mySide: oi != null ? smartSideChange(db, cid, oi, nowSec) : null,
        }
      : null,
    whaleFlow: flow
      ? {
          ...flow,
          myNetUsd: oi == null ? null : oi === 0 ? flow.netUsd : -flow.netUsd,
        }
      : null,
    settleRisk: risk ? { tier: risk.tier, score: risk.score } : null,
  };
}

export interface MyPositionsDeps {
  nowSec: number;
  fetchHoldings?: (address: string) => Promise<HoldingsSummary>;
  fetchHolders?: (cid: string) => Promise<RawHolderGroup[]>;
  /** false = 只用缓存(被限流时):没缓存的钱包写明没读到。 */
  allowUpstream?: boolean;
}

/** 页面读的持仓,按地址缓存 10 分钟(按 deps.nowSec 算,测试可控);失败的不留。最多 2,000 个地址。 */
const holdingsCache = new Map<
  string,
  { at: number; promise: Promise<HoldingsSummary> }
>();
function cachedHoldings(
  address: string,
  nowSec: number,
  load: () => Promise<HoldingsSummary>,
): { at: number; promise: Promise<HoldingsSummary> } {
  const hit = holdingsCache.get(address);
  if (hit && hit.at > nowSec - POSITIONS_CACHE_SEC) return hit;
  const entry = { at: nowSec, promise: load() };
  entry.promise.catch(() => {
    if (holdingsCache.get(address) === entry) holdingsCache.delete(address);
  });
  holdingsCache.delete(address);
  while (holdingsCache.size >= 2_000) {
    const oldest = holdingsCache.keys().next().value;
    if (oldest === undefined) break;
    holdingsCache.delete(oldest);
  }
  holdingsCache.set(address, entry);
  return entry;
}

const defaultFetchHoldings = (address: string) =>
  fetchCurrentHoldings(address, { maxRows: 200 });
const defaultFetchHolders = async (cid: string) =>
  (await getHoldersSnapshot(cid)).groups;

/** 个人页「我的持仓」:每个钱包读一次持仓(缓存 10 分钟),每个持仓配上本地读数,前几个再读持有人成本。 */
export async function readMyPositions(
  db: DB,
  userId: number,
  deps: MyPositionsDeps,
): Promise<WalletCheck[]> {
  const fetchHoldings = deps.fetchHoldings ?? defaultFetchHoldings;
  const fetchHolders = deps.fetchHolders ?? defaultFetchHolders;
  const wallets = listUserWallets(db, userId);
  return mapLimit(wallets, 3, async (w): Promise<WalletCheck> => {
    const base = { address: w.address, label: w.label };
    const hit = holdingsCache.get(w.address);
    const fresh = !!hit && hit.at > deps.nowSec - POSITIONS_CACHE_SEC;
    if (deps.allowUpstream === false && !fresh) {
      return {
        ...base,
        fetchedAt: null,
        truncated: false,
        positions: [],
        error: "rate_limited",
      };
    }
    let book: HoldingsSummary;
    let fetchedAt: number;
    try {
      const entry = cachedHoldings(w.address, deps.nowSec, () =>
        fetchHoldings(w.address),
      );
      fetchedAt = entry.at;
      book = await entry.promise;
    } catch {
      return {
        ...base,
        fetchedAt: null,
        truncated: false,
        positions: [],
        error: "upstream_failed",
      };
    }
    const positions = book.holdings.map((h) =>
      positionCheck(db, h, deps.nowSec),
    );
    const toRead = positions
      .filter((p) => p.conditionId && p.outcomeIndex != null)
      .slice(0, HOLDER_READS_PER_WALLET);
    await mapLimit(toRead, 2, async (p) => {
      try {
        const groups = await fetchHolders(p.conditionId);
        p.holderCost = holderCostPosition(
          groups,
          p.outcomeIndex!,
          p.avgPrice,
          w.address,
        );
      } catch {
        p.holderCost = null;
      }
    });
    return {
      ...base,
      fetchedAt,
      truncated: book.truncated,
      positions,
      error: null,
    };
  });
}

/** 测试用:清掉页面读持仓的缓存。 */
export function clearMyPositionsCache(): void {
  holdingsCache.clear();
}

// ------------------------------------------------------------------ 每小时那一轮

export interface ExitPassResult {
  skipped: "switch_off" | null;
  wallets: number;
  read: number;
  failed: number;
  queued: number;
  notices: number;
}

const cents = (p: number) => `${(p * 100).toFixed(1)}¢`;
const usd = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;
const shortAddr = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;

export function exitNotice(
  p: {
    conditionId: string;
    title: string;
    outcome: string;
    size: number;
    avgPrice: number;
  },
  address: string,
  ch: SmartSideChange,
  nowSec: number,
): NotificationEvent {
  const day = new Date(nowSec * 1000).toISOString().slice(0, 10);
  const drop = Math.round(-(ch.changePct ?? 0) * 100);
  const base = discordPublicUrl();
  const content = [
    `聪明钱减仓 · ${p.title}`,
    `你的钱包 ${shortAddr(address)} 持有「${p.outcome}」${Math.round(p.size).toLocaleString("en-US")} 份，均价 ${cents(p.avgPrice)}。`,
    `聪明钱在「${p.outcome}」这一边的持仓 24 小时少了 ${drop}%（约 ${usd(ch.prevValueUsd ?? 0)} → ${usd(ch.nowValueUsd)}）。`,
    "只陈述读数，不是卖出建议；24 小时前的持仓按记下的 ≥ $1k 变动倒推，是近似值。",
  ].join("\n");
  return {
    eventKey: `myexit:${p.conditionId}:${ch.outcomeIndex}:${day}`,
    // 不在 NOTIFICATION_KINDS 里(那张表是 watch_rules 的规则种类,见 myPositionsSchema.ts)。
    kind: POSITION_EXIT_KIND as unknown as NotificationKind,
    emittedAt: nowSec,
    title: `聪明钱减仓：${p.title}`,
    content,
    url: base ? `${base}/market/${p.conditionId}` : null,
    conditionId: p.conditionId,
    wallets: [address],
    category: null,
    usd: ch.nowValueUsd,
    walletCount: null,
    strategyId: null,
  };
}

function enqueueExitNotice(
  db: DB,
  userId: number,
  rule: PositionExitRule,
  event: NotificationEvent,
  nowSec: number,
): boolean {
  if (event.emittedAt <= rule.startsAt) return false;
  const limits = notificationLimits(db, userId, nowSec);
  return db.transaction(() => {
    const inserted = db
      .prepare(
        "INSERT OR IGNORE INTO user_notifications(owner_user_id,event_key,kind,event_json,emitted_at,available_at,render_due) VALUES(?,?,?,?,?,?,NULL)",
      )
      .run(
        userId,
        event.eventKey,
        event.kind,
        JSON.stringify(event),
        event.emittedAt,
        event.emittedAt + limits.delaySec,
      ).changes;
    if (!inserted) return false;
    const n = db
      .prepare(
        "SELECT id, available_at FROM user_notifications WHERE owner_user_id=? AND event_key=?",
      )
      .get(userId, event.eventKey) as { id: number; available_at: number };
    if (limits.privateChannels) {
      for (const c of rule.channels) {
        if (c === "inbox") continue;
        db.prepare(
          "INSERT OR IGNORE INTO notification_jobs(notification_id,channel,due_at) VALUES(?,?,?)",
        ).run(n.id, c, n.available_at);
      }
    }
    return true;
  })();
}

export async function runPositionExitPass(
  db: DB,
  deps: {
    nowSec: number;
    fetchHoldings?: (address: string) => Promise<HoldingsSummary>;
  },
): Promise<ExitPassResult> {
  const out: ExitPassResult = {
    skipped: null,
    wallets: 0,
    read: 0,
    failed: 0,
    queued: 0,
    notices: 0,
  };
  if (!getMyPositionExit(db)) return { ...out, skipped: "switch_off" };
  const fetchHoldings = deps.fetchHoldings ?? defaultFetchHoldings;
  const queue = exitQueue(db, deps.nowSec);
  out.wallets = queue.length;
  out.queued = Math.max(0, queue.length - EXIT_WALLET_CAP);
  const rules = new Map<number, PositionExitRule>();
  const ruleOf = (id: number) => {
    if (!rules.has(id)) rules.set(id, getPositionExitRule(db, id)!);
    return rules.get(id)!;
  };
  await mapLimit(queue.slice(0, EXIT_WALLET_CAP), 3, async (q) => {
    let book: HoldingsSummary;
    try {
      book = await fetchHoldings(q.address);
    } catch {
      out.failed++;
      return;
    }
    out.read++;
    db.prepare("UPDATE user_wallets SET checked_at = ? WHERE address = ?").run(
      deps.nowSec,
      q.address,
    );
    for (const h of book.holdings as (Holding & {
      outcomeIndex?: number | null;
    })[]) {
      const oi = h.outcomeIndex;
      if ((oi !== 0 && oi !== 1) || !h.conditionId) continue;
      const cid = h.conditionId.toLowerCase();
      const ch = smartSideChange(db, cid, oi, deps.nowSec);
      for (const userId of q.userIds) {
        const rule = ruleOf(userId);
        if (!rule?.active || !exitTriggered(rule.pct, ch)) continue;
        const ev = exitNotice(
          {
            conditionId: cid,
            title: h.title,
            outcome: h.outcome,
            size: h.size,
            avgPrice: h.avgPrice,
          },
          q.address,
          ch!,
          deps.nowSec,
        );
        if (enqueueExitNotice(db, userId, rule, ev, deps.nowSec)) out.notices++;
      }
    }
  });
  return out;
}

const RUN_KEY = "my_position_exit_run";

/** 每小时那一轮的结果记进 config(管理页的卡读它)。 */
export function recordExitRun(db: DB, r: ExitPassResult, nowSec: number): void {
  db.prepare(
    "INSERT INTO config(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
  ).run(RUN_KEY, JSON.stringify({ ...r, at: nowSec }));
}

export interface PositionExitStatus {
  open: boolean;
  /** 开着提醒的规则数、其中符合条件(账户正常、付费档)的用户数。 */
  rules: number;
  users: number;
  wallets: number;
  queued: number;
  cap: number;
  lastRun: (ExitPassResult & { at: number }) | null;
}

export function readPositionExitStatus(
  db: DB,
  nowSec: number,
): PositionExitStatus {
  const { n } = db
    .prepare("SELECT COUNT(*) AS n FROM position_exit_rules WHERE active = 1")
    .get() as { n: number };
  const queue = exitQueue(db, nowSec);
  let lastRun: PositionExitStatus["lastRun"] = null;
  try {
    const row = db
      .prepare("SELECT value FROM config WHERE key = ?")
      .get(RUN_KEY) as { value: string } | undefined;
    if (row) lastRun = JSON.parse(row.value);
  } catch {
    lastRun = null;
  }
  return {
    open: getMyPositionExit(db),
    rules: n,
    users: new Set(queue.flatMap((q) => q.userIds)).size,
    wallets: queue.length,
    queued: Math.max(0, queue.length - EXIT_WALLET_CAP),
    cap: EXIT_WALLET_CAP,
    lastRun,
  };
}

/** 开关总表的一句话。 */
export function positionExitGateText(s: PositionExitStatus): string {
  return `开着提醒的 ${s.users} 人、${s.wallets} 个钱包（每小时最多读 ${s.cap} 个${s.queued ? `，${s.queued} 个在排队` : ""}）`;
}

export function positionExitLogLine(r: ExitPassResult): string {
  return r.skipped
    ? `[my-positions] exit pass skipped (${r.skipped})`
    : `[my-positions] exit pass: ${r.read}/${r.wallets} wallets read, ${r.failed} failed, ${r.queued} queued, ${r.notices} notices`;
}
