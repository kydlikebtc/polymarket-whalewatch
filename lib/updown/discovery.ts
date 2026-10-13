import { parseFeeSchedule, type FeeSchedule } from "../fees";
import { fetchWithRetry } from "../fetchWithRetry";
import { parseGammaTs } from "../gamma";
import { DURATION_SEC, slugFor } from "./slugs";
import type { Duration } from "./types";

const GAMMA_API = "https://gamma-api.polymarket.com";

export interface DiscoveryTarget {
  coin: string;
  duration: Duration;
  windowStart: number;
}

export interface DiscoveredMarket {
  conditionId: string;
  slug: string;
  coin: string;
  duration: Duration;
  windowStart: number;
  windowEnd: number;
  upToken: string;
  downToken: string;
  feesEnabled: boolean;
  feeSchedule: FeeSchedule | null;
}

export type EventFetcher = (slug: string) => Promise<unknown>;

function jsonArr(v: unknown): unknown[] {
  if (Array.isArray(v)) return v;
  if (typeof v === "string") {
    try {
      const p = JSON.parse(v);
      return Array.isArray(p) ? p : [];
    } catch {
      return [];
    }
  }
  return [];
}

/**
 * gamma `/events?slug=` 响应 → DiscoveredMarket。
 * 必须核对 eventStartTime / endDate 与推算窗口一致、outcomes 恰为 [Up, Down]
 * —— 这两条决定了 clobTokenIds[0] 是 Up、[1] 是 Down,错一位整轮方向反。
 */
export function parseEventPayload(
  raw: unknown,
  target: DiscoveryTarget,
): DiscoveredMarket | null {
  const events = Array.isArray(raw) ? raw : [];
  const ev = events[0] as Record<string, unknown> | undefined;
  if (!ev || typeof ev !== "object") return null;
  const markets = Array.isArray(ev.markets) ? ev.markets : [];
  const m = markets[0] as Record<string, unknown> | undefined;
  if (!m || typeof m !== "object") return null;
  const conditionId = typeof m.conditionId === "string" ? m.conditionId : null;
  if (!conditionId) return null;
  const slug = slugFor(target.coin, target.duration, target.windowStart);
  if (m.slug !== slug && ev.slug !== slug) return null;
  const windowEnd = target.windowStart + DURATION_SEC[target.duration];
  const start = parseGammaTs(
    typeof m.eventStartTime === "string" ? m.eventStartTime : null,
  );
  const end = parseGammaTs(typeof m.endDate === "string" ? m.endDate : null);
  if (start !== target.windowStart || end !== windowEnd) return null;
  const outcomes = jsonArr(m.outcomes).map((o) => String(o).toLowerCase());
  const tokens = jsonArr(m.clobTokenIds).map(String);
  if (outcomes.length !== 2 || tokens.length !== 2) return null;
  if (outcomes[0] !== "up" || outcomes[1] !== "down") return null;
  if (!tokens[0] || !tokens[1]) return null;
  return {
    conditionId,
    slug,
    coin: target.coin,
    duration: target.duration,
    windowStart: target.windowStart,
    windowEnd,
    upToken: tokens[0],
    downToken: tokens[1],
    feesEnabled: m.feesEnabled === true,
    feeSchedule: parseFeeSchedule(m.feeSchedule),
  };
}

/** 走 fetchWithRetry:计量标签 updown_discovery,运营页上游计量表可见。 */
export async function fetchEventBySlug(slug: string): Promise<unknown> {
  const res = await fetchWithRetry(
    `${GAMMA_API}/events?slug=${encodeURIComponent(slug)}`,
    { timeoutMs: 10_000, label: "updown_discovery" },
  );
  if (!res.ok) throw new Error(`updown_discovery ${res.status}`);
  return res.json();
}

// 校验拒绝日志按 slug 去重:runner 每 10 s 重查 missing,不去重每轮最多 16 行。
// 满 500 条先整表清空再加 —— 只为封顶内存,清空后同一 slug 最多再记一次。
const REJECTED_LOG_CAP = 500;
const rejectedLogged = new Set<string>();

function asRecord(v: unknown): Record<string, unknown> | null {
  return v !== null && typeof v === "object"
    ? (v as Record<string, unknown>)
    : null;
}

/** 字符串原样打;缺失打 ?;不是字符串(形状变了)转 JSON,不吞掉。 */
function field(v: unknown): string {
  if (v === undefined || v === null) return "?";
  return typeof v === "string" ? v : JSON.stringify(v);
}

/**
 * gamma 实际返回了什么:取 raw[0] 与 raw[0].markets[0] 的关键字段,
 * 用来分辨「形状变了」与「窗口没对上」。容错 —— 任何一层缺失只打 ?,不抛。
 */
function describePayload(raw: unknown): string {
  const ev = Array.isArray(raw) ? asRecord(raw[0]) : null;
  const markets = ev && Array.isArray(ev.markets) ? ev.markets : [];
  const m = asRecord(markets[0]);
  const tokens =
    m && m.clobTokenIds != null ? String(jsonArr(m.clobTokenIds).length) : "?";
  return [
    `eventSlug=${field(ev?.slug)}`,
    `marketSlug=${field(m?.slug)}`,
    `eventStartTime=${field(m?.eventStartTime)}`,
    `endDate=${field(m?.endDate)}`,
    `outcomes=${field(m?.outcomes)}`,
    `tokens=${tokens}`,
  ].join(" ");
}

function warnRejected(slug: string, raw: unknown): void {
  if (rejectedLogged.has(slug)) return;
  if (rejectedLogged.size >= REJECTED_LOG_CAP) rejectedLogged.clear();
  rejectedLogged.add(slug);
  console.warn(
    `[updown] discovery rejected slug=${slug} ${describePayload(raw)}`,
  );
}

export async function discoverMarkets(
  targets: DiscoveryTarget[],
  fetcher: EventFetcher = fetchEventBySlug,
): Promise<{ found: DiscoveredMarket[]; missing: string[] }> {
  const found: DiscoveredMarket[] = [];
  const missing: string[] = [];
  for (const t of targets) {
    const slug = slugFor(t.coin, t.duration, t.windowStart);
    try {
      const raw = await fetcher(slug);
      const parsed = parseEventPayload(raw, t);
      if (parsed) {
        found.push(parsed);
      } else {
        // 空数组 = 尚未上架(正常,静默);非空 = gamma 答了、但我们的核对拒了。
        if (Array.isArray(raw) && raw.length > 0) warnRejected(slug, raw);
        missing.push(slug);
      }
    } catch (e) {
      console.warn(
        `[updown] discovery failed slug=${slug}: ${e instanceof Error ? e.message : String(e)}`,
      );
      missing.push(slug);
    }
  }
  return { found, missing };
}
