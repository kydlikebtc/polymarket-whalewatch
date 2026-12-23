import { z } from "zod";
import { DEFAULT_PUBLIC_URL } from "./siteDefaults";
// Telegram creds are OPTIONAL: the alert engine always records matches to SQLite
// and only pushes to Telegram when both a bot token and a channel id are set.
// Defaulting to "" lets the engine (and the Next app via instrumentation) start
// with no Telegram configuration at all.
const Env = z.object({
  TELEGRAM_BOT_TOKEN: z.string().default(""),
  TELEGRAM_CHANNEL_ID: z.string().default(""),
  // Opt-in startup connectivity ping (default OFF): when truthy AND Telegram
  // is enabled, the engine pushes one online message at start so a creds /
  // permission problem surfaces at deploy time instead of as days of silence.
  TELEGRAM_STARTUP_PING: z.string().default(""),
  LARGE_THRESHOLDS: z.string().default("10000,50000"),
  POLL_INTERVAL_MS: z.string().default("4000"),
  // Public base URL of the deployed dashboard — powers the 🎯 signal-card
  // deep links in Telegram pushes and bot replies. Defaults to the local dev
  // server (lib/siteDefaults.ts); every deployment, the official one included,
  // sets its own origin in .env.
  PUBLIC_URL: z.string().default(DEFAULT_PUBLIC_URL),
  // Dead-man's switch (optional): a healthchecks.io/uptime-kuma style ping
  // URL. The engine GETs it every minute WHILE ALL LOOPS ARE FRESH — so the
  // ping service's "no ping received" alarm covers process death AND silent
  // loop hangs, through a channel independent of this process and of Telegram.
  HEALTHCHECK_PING_URL: z.string().default(""),
  // X (Twitter) auto-broadcast creds — OAuth 1.0a user context, all four
  // required before the X loop starts (same all-or-nothing switch semantics
  // as Telegram). Pay-per-use API: $0.015/text post, $0.20/link post.
  X_API_KEY: z.string().default(""),
  X_API_SECRET: z.string().default(""),
  X_ACCESS_TOKEN: z.string().default(""),
  X_ACCESS_SECRET: z.string().default(""),
  // Monthly spend ceiling for the LOCAL fail-closed ledger (the X dashboard
  // spending cap is the platform-side backstop; both should agree).
  X_MONTHLY_BUDGET_USD: z.string().default(""),
  // Single-fill floor for whale posts on X — deliberately far above the
  // Telegram tiers: X quota is ~28 posts/day, TG has no such scarcity.
  X_MIN_TRADE_USD: z.string().default(""),
  // Origin the worker fetches its own /api/og/weekly card from (weekly report
  // post). Empty = derive it from PORT; see resolveOgOrigin.
  X_OG_ORIGIN: z.string().default(""),
  // Not used to bind anything (scripts/dev-server.mjs and the container do
  // that) — read here only so X_OG_ORIGIN's default can follow the real port.
  PORT: z.string().default(""),
  // 对外信号付费频道(批次 1):策略信号实时推送的目的频道。与告警频道
  // (TELEGRAM_CHANNEL_ID)刻意分开 —— 告警频道是公开的,策略信号实时版
  // 是付费墙内的。空 = 该通道关闭(fail-closed)。
  TELEGRAM_SIGNAL_CHANNEL_ID: z.string().default(""),
  // 公开延迟通道的延迟分钟数(默认 30)。延迟是免费/付费分层的唯一杠杆
  // (设计 §4.4):免费版不阉割字段,只晚到 —— 公开可验证记录必须完整。
  SIGNAL_PUBLIC_DELAY_MIN: z.string().default("30"),
});
const DEFAULT_POLL_INTERVAL_MS = 4000;
// Floor, not crash: the engine must survive a bad env edit 7×24. The dangerous
// failure is NaN — setTimeout(fn, NaN) fires after ~1ms, turning the 4s poll
// into a busy-loop hammering /trades (rate-limit or IP-ban territory).
const MIN_POLL_INTERVAL_MS = 1000;
const DEFAULT_LARGE_THRESHOLDS = [10_000, 50_000];

// Number(raw) with NaN → default and sub-floor → clamp, each with a warn that
// echoes the raw input so a typo like "4_000"/"4s" is diagnosable from the log.
function parsePollIntervalMs(raw: string): number {
  const n = Number(raw);
  if (raw.trim() === "" || !Number.isFinite(n)) {
    console.warn(
      `[config] POLL_INTERVAL_MS=${JSON.stringify(raw)} is not a number — using default ${DEFAULT_POLL_INTERVAL_MS}ms (a NaN interval would busy-loop the poll at ~1ms)`,
    );
    return DEFAULT_POLL_INTERVAL_MS;
  }
  if (n < MIN_POLL_INTERVAL_MS) {
    console.warn(
      `[config] POLL_INTERVAL_MS=${JSON.stringify(raw)} below the ${MIN_POLL_INTERVAL_MS}ms floor — clamped`,
    );
    return MIN_POLL_INTERVAL_MS;
  }
  return Math.round(n);
}

// Non-numeric entries (e.g. "10_000") parse to NaN and would poison every
// downstream `>=` comparison; drop them, and fall back to the defaults when
// nothing survives — always warn with the raw input.
function parseLargeThresholds(raw: string): number[] {
  const parts = raw.split(",").map((s) => s.trim());
  const valid = parts
    .filter((s) => s !== "" && Number.isFinite(Number(s)))
    .map(Number);
  if (valid.length === 0) {
    console.warn(
      `[config] LARGE_THRESHOLDS=${JSON.stringify(raw)} has no parseable numbers — using default ${DEFAULT_LARGE_THRESHOLDS.join(",")}`,
    );
    return [...DEFAULT_LARGE_THRESHOLDS];
  }
  if (valid.length < parts.length) {
    console.warn(
      `[config] LARGE_THRESHOLDS=${JSON.stringify(raw)}: dropped ${parts.length - valid.length} non-numeric entrie(s), kept ${valid.join(",")}`,
    );
  }
  return valid.sort((a, b) => a - b);
}

const DEFAULT_SIGNAL_PUBLIC_DELAY_MIN = 30;

// 与 parsePollIntervalMs 同一姿态:坏值回默认并 warn(引擎必须扛住 .env 手误
// 7×24),负数没有语义(延迟不能为负)同样回默认。0 合法 —— 运营可显式关闭
// 延迟(例如测试期),但那是显式选择不是手误。
function parseSignalPublicDelayMin(raw: string): number {
  const n = Number(raw);
  if (raw.trim() === "" || !Number.isFinite(n) || n < 0) {
    console.warn(
      `[config] SIGNAL_PUBLIC_DELAY_MIN=${JSON.stringify(raw)} 不是合法分钟数 — 使用默认 ${DEFAULT_SIGNAL_PUBLIC_DELAY_MIN}`,
    );
    return DEFAULT_SIGNAL_PUBLIC_DELAY_MIN;
  }
  return Math.round(n);
}

// Boolean env flags: explicit truthy spellings only, everything else (including
// "" — the default) is false. No warn on unrecognized values: an unset flag is
// the normal case, and "0"/"false" must stay silent.
const TRUTHY = new Set(["1", "true", "yes", "on"]);
function parseBoolEnv(raw: string): boolean {
  return TRUTHY.has(raw.trim().toLowerCase());
}

/** Fallback when neither X_OG_ORIGIN nor PORT is set. */
const DEFAULT_PORT = "3000";

/**
 * Where the worker fetches its own OG card from.
 *
 * The default **follows PORT** instead of hardcoding 3000. The embedded engine
 * lives in the same process that serves Next, so "our own origin" is by
 * definition `127.0.0.1:<the port we are listening on>` — writing 3000 there
 * silently pointed the worker at whatever else happened to own that port
 * (observed locally: an unrelated `workerd`, which answers 404, so the weekly
 * card just came back broken with no clue why).
 *
 * 127.0.0.1 rather than localhost is deliberate: it skips DNS entirely and
 * cannot resolve to ::1 on a stack where we are only bound to IPv4.
 */
function resolveOgOrigin(raw: string, port: string): string {
  const explicit = raw.trim();
  if (explicit !== "") return explicit.replace(/\/+$/, "");

  const p = port.trim();
  // A non-numeric PORT is scripts/dev-server.mjs's problem to report; here we
  // just refuse to build a nonsense URL out of it.
  const usable = /^\d+$/.test(p) ? p : DEFAULT_PORT;
  return `http://127.0.0.1:${usable}`;
}

// Positive-finite USD env with warn-and-default (same 7×24 posture as the
// interval parser): a NaN budget would poison every `spent >= budget`
// comparison and silently DISABLE the spend fuse — the one failure mode a
// metered API must never have. Unset ("") stays silent on the default.
function parseUsdEnv(raw: string, def: number, label: string): number {
  if (raw.trim() === "") return def;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) {
    console.warn(
      `[config] ${label}=${JSON.stringify(raw)} is not a positive number — using default ${def} (a NaN/negative value would break the spend fuse)`,
    );
    return def;
  }
  return n;
}

// Accept any string-keyed env-like record (not the full NodeJS.ProcessEnv
// contract). Once Next's types are in the program they augment ProcessEnv to
// require NODE_ENV, which would otherwise reject partial test fixtures; the
// parser only reads the keys validated by the zod schema below.
export function parseConfig(raw: Record<string, string | undefined>) {
  const e = Env.parse(raw);
  const telegramBotToken = e.TELEGRAM_BOT_TOKEN;
  const telegramChannelId = e.TELEGRAM_CHANNEL_ID;
  return {
    telegramBotToken,
    telegramChannelId,
    // Telegram is on only when BOTH creds are non-empty.
    telegramEnabled: !!(telegramBotToken && telegramChannelId),
    telegramStartupPing: parseBoolEnv(e.TELEGRAM_STARTUP_PING),
    largeThresholds: parseLargeThresholds(e.LARGE_THRESHOLDS),
    pollIntervalMs: parsePollIntervalMs(e.POLL_INTERVAL_MS),
    publicUrl: e.PUBLIC_URL.replace(/\/+$/, ""),
    healthcheckPingUrl: e.HEALTHCHECK_PING_URL.trim(),
    xApiKey: e.X_API_KEY,
    xApiSecret: e.X_API_SECRET,
    xAccessToken: e.X_ACCESS_TOKEN,
    xAccessSecret: e.X_ACCESS_SECRET,
    // App 级凭据(consumer key/secret)齐了就够启动 X 循环 —— 发帖用的
    // account 级 token 由 lib/xAccounts.resolveXCreds 每轮解析:优先
    // /manage 授权的账号,回退这里的 X_ACCESS_TOKEN/SECRET(首版单账号
    // 配置不被破坏)。所以这个标志只管 App 侧,不再要求四件套齐全。
    xAppConfigured: !!(e.X_API_KEY && e.X_API_SECRET),
    xMonthlyBudgetUsd: parseUsdEnv(
      e.X_MONTHLY_BUDGET_USD,
      15,
      "X_MONTHLY_BUDGET_USD",
    ),
    xMinTradeUsd: parseUsdEnv(e.X_MIN_TRADE_USD, 50_000, "X_MIN_TRADE_USD"),
    xOgOrigin: resolveOgOrigin(e.X_OG_ORIGIN, e.PORT),
    telegramSignalChannelId: e.TELEGRAM_SIGNAL_CHANNEL_ID.trim(),
    signalPublicDelayMin: parseSignalPublicDelayMin(e.SIGNAL_PUBLIC_DELAY_MIN),
  };
}
export type AppConfig = ReturnType<typeof parseConfig>;
