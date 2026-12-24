// Shared plumbing for Polymarket Data API v2 — the wallet-side routes
// (/v2/activity, /v2/positions, /v2/user-stats).
//
// Polymarket retired Data API v1: the docs set 2026-10-24, and from 2026-11-02
// the old routes answer HTTP 410 Gone
// (https://docs.polymarket.com/migrate/data-api-v1-to-v2). What changed for
// these callers, verified against the docs and live on 2026-11-03:
//   - routes: /activity → /v2/activity; /positions → /v2/positions (status
//     OPEN, the default, is the superset that still holds resolved-but-
//     unredeemed rows); /closed-positions → /v2/positions?status=CLOSED;
//     /traded → /v2/user-stats (`data.trades` = distinct markets);
//   - every body is `{ data, ... }`; paginated routes add `pagination` with an
//     opaque `next_cursor` (null on the last page). `offset` and `market` are
//     rejected with 400 — use `cursor` and `condition`. `limit` (max 1000) only
//     sizes the FIRST page; a short or empty page is NOT the end of a walk;
//   - the cursor carries only its seek anchor and page size, so every page
//     re-sends the same filters (changing one mid-walk silently re-anchors);
//   - /v2/activity floors an omitted `start` to THREE YEARS BACK — `start=1`
//     asks for full history (v1 had no such floor). /v2/positions has no
//     default window;
//   - unknown params (our `_cb` cache-buster) are ignored on most routes: with
//     a `nocache` param, /v2/activity, /v2/positions, /v2/leaderboard,
//     /v2/user-pnl, /v2/biggest-winners and /v2/status all answered 200 on
//     2026-11-03. /v2/user-stats did not: it answered a client error, and the
//     same URL without the param answered 200 — so it never gets one;
//   - rows are snake_case. The callers' parsers keep their v1 (camelCase)
//     schemas, and the rename tables below are the one place that maps v2
//     rows back, so the pure analysis code and its tests did not move.
// The trade feed (/v2/trades) has its own client in lib/polymarket.ts.

import { notePositionRow } from "./positionMeta";

export const DATA_API_V2 = "https://data-api.polymarket.com/v2";

type QueryValue = string | number | boolean | null | undefined;

/**
 * A fresh `_cb` value: a URL nobody has asked for before cannot be answered
 * from a copy some layer kept for an earlier request. One value per walk, so
 * every page of a cursor walk still carries the same filters.
 */
export const newCacheBust = (): string =>
  Date.now().toString(36) + Math.floor(Math.random() * 1e9).toString(36);

/** `${DATA_API_V2}${path}?…` — null/undefined params are left out. */
export function dataApiV2Url(
  path: string,
  params: Record<string, QueryValue>,
): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v != null) q.set(k, String(v));
  }
  return `${DATA_API_V2}${path}?${q.toString()}`;
}

/**
 * URL of one page of a cursor walk: the same `filters` on every page, `limit`
 * on the first page only (a cursor carries its own page size), `cursor` after
 * that. `offset` is never sent — v2 rejects it with 400 even when it is 0.
 */
export function dataApiV2PageUrl(
  path: string,
  filters: Record<string, QueryValue>,
  limit: number,
  cursor: string | null,
): string {
  return dataApiV2Url(
    path,
    cursor === null ? { ...filters, limit } : { ...filters, cursor },
  );
}

export interface V2Page {
  rows: unknown[];
  nextCursor: string | null; // null = no further page
}

/**
 * Read one paginated v2 body. A documented miss is `data: null` (or `[]`),
 * never an error. Only `next_cursor` decides continuation; `has_more: false`
 * always ends the walk. A body that is not a v2 page (e.g. a v1 bare array)
 * reads as an empty last page.
 */
export function readV2Page(body: unknown): V2Page {
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    return { rows: [], nextCursor: null };
  }
  const { data, pagination } = body as {
    data?: unknown;
    pagination?: { next_cursor?: unknown; has_more?: unknown } | null;
  };
  const next = pagination?.next_cursor;
  return {
    rows: Array.isArray(data) ? data : [],
    nextCursor:
      pagination?.has_more !== false && typeof next === "string" && next !== ""
        ? next
        : null,
  };
}

// v2 snake_case → v1 camelCase, for fields whose meaning carried over. Fields
// not listed (title, slug, outcome, side, size, price, timestamp, redeemable…)
// kept their names. Unknown fields pass through untouched.
function renameKeys(
  row: unknown,
  table: Record<string, string>,
): Record<string, unknown> | null {
  if (row === null || typeof row !== "object" || Array.isArray(row)) {
    return null;
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) out[table[k] ?? k] = v;
  return out;
}

// /v2/positions row → the v1 /positions & /closed-positions field names.
// Semantics per the v2 reference (and the v1 Aug-2026 changelog for the
// fee-exclusive basis): `entry_cost_usdc` is the fee-EXCLUSIVE basis of the
// current holding — v1's `initialValue` — so `unrealized_pnl`
// (= current_value − entry_cost_usdc) is v1's `cashPnl`; `total_size` is the
// lifetime bought shares — v1's `totalBought`; `current_size` is the current
// holding — v1's `size`.
const POSITION_RENAMES: Record<string, string> = {
  proxy_wallet: "proxyWallet",
  token_id: "asset",
  condition_id: "conditionId",
  current_size: "size",
  avg_price: "avgPrice",
  entry_cost_usdc: "initialValue",
  current_price: "curPrice",
  current_value: "currentValue",
  unrealized_pnl: "cashPnl",
  percent_pnl: "percentPnl",
  total_size: "totalBought",
  realized_pnl: "realizedPnl",
  percent_realized_pnl: "percentRealizedPnl",
  event_slug: "eventSlug",
  outcome_index: "outcomeIndex",
  opposite_outcome: "oppositeOutcome",
  opposite_token_id: "oppositeAsset",
  end_date: "endDate",
  negative_risk: "negativeRisk",
};

export function positionRowToV1(row: unknown): Record<string, unknown> | null {
  // Y3: metadata.module vs the inferred combo check, counted read-only
  // (lib/positionMeta.ts). `metadata` itself passes through unrenamed.
  notePositionRow(row);
  return renameKeys(row, POSITION_RENAMES);
}

// /v2/activity row → the v1 /activity field names.
const ACTIVITY_RENAMES: Record<string, string> = {
  proxy_wallet: "proxyWallet",
  token_id: "asset",
  condition_id: "conditionId",
  usdc_size: "usdcSize",
  transaction_hash: "transactionHash",
  event_slug: "eventSlug",
  outcome_index: "outcomeIndex",
};

export function activityRowToV1(row: unknown): Record<string, unknown> | null {
  return renameKeys(row, ACTIVITY_RENAMES);
}
