import type { HealthReport } from "./health";
import type { GapStatsReport } from "./orders/gapStats";
import { renderGateReadings } from "./orders/gateReadings";
import type { GateBReport } from "./orders/recordLayers";
import type { StorageReport } from "./storageLedger";
import type { ActiveAlarm } from "./upstreamAlarm";
import type { UpstreamStats } from "./upstreamMeter";

// 运行周报(下一轮脑暴 W11,2026-12-11)。
//
// 每周一 GitHub 的定时任务(.github/workflows/gate-readings.yml,脚本 scripts/weekly-ops.ts)从线上
// 站点读健康度、运营概览里的上游计量、存储台账、闸门 A/B,再带上金丝雀 issue 的现状,写成一份
// Markdown,开成一个 GitHub issue(上一周的那个关掉)。起因:开发这边连不上生产,评审只能按部署
// 时间推;有了周报,每周都有一份真实读数可看。
//
// 只读:四个管理员接口加一个公开接口,不碰任何开关。哪一份读不到就在那一节写「读不到」,别的照写;
// 仓库密钥没配(WHALEWATCH_URL、WHALEWATCH_ADMIN_TOKEN)时整份只剩金丝雀一节和一句「没配」。
// 这里是纯函数,有测试;读接口在脚本里。

/** 运营概览(GET /api/admin/signals)里周报用到的那几样。 */
export interface WeeklyOpsOverview {
  ops: {
    backupDay: string | null;
    engineStartedAt: number | null;
    signalsLast24h: number;
    upstream: UpstreamStats;
    upstreamAlarms?: ActiveAlarm[];
  };
}

/** 金丝雀 issue 的现状:工作流用 gh 查好传进来;没有开着的 issue 是 null(上一轮全部通过)。 */
export interface CanaryIssue {
  number: number;
  title: string;
  url: string;
  /** issue 正文的第一行(「## 上游契约金丝雀:2 个探针失败」)。 */
  headline: string | null;
}

export interface WeeklyOpsInput {
  now: Date;
  /** 仓库密钥配没配。false 时只写金丝雀一节。 */
  configured: boolean;
  health: HealthReport | null;
  overview: WeeklyOpsOverview | null;
  storage: StorageReport | null;
  gaps: GapStatsReport | null;
  gateB: GateBReport | null;
  /** undefined = 工作流没查(本地跑);null = 没有开着的金丝雀 issue。 */
  canary?: CanaryIssue | null;
}

const KB = 1024;
const MB = KB * 1024;
const GB = MB * 1024;

export function bytes(n: number | null | undefined): string {
  if (n == null) return "—";
  const a = Math.abs(n);
  if (a < MB) return `${Math.round(n / KB)} KB`;
  if (a < GB) return `${(n / MB).toFixed(1)} MB`;
  return `${(n / GB).toFixed(2)} GB`;
}

const pct = (n: number, d: number): string =>
  d > 0 ? `${((n / d) * 100).toFixed(1)}%` : "—";

const num = (n: number): string => n.toLocaleString("en-US");

const utc = (d: Date): string =>
  `${d.toISOString().slice(0, 16).replace("T", " ")} UTC`;

const ago = (sec: number, nowSec: number): string => {
  const d = Math.max(0, nowSec - sec);
  if (d < 3600) return `${Math.round(d / 60)} 分钟前`;
  if (d < 86_400) return `${(d / 3600).toFixed(1)} 小时前`;
  return `${(d / 86_400).toFixed(1)} 天前`;
};

/** 一份周报要人看的几件事(进开头的「要看的」)。 */
export function weeklyFlags(input: WeeklyOpsInput): string[] {
  const flags: string[] = [];
  const nowSec = Math.floor(input.now.getTime() / 1000);
  if (!input.configured) {
    flags.push(
      "仓库密钥 WHALEWATCH_URL、WHALEWATCH_ADMIN_TOKEN 还没加:这份周报读不到站点,只有金丝雀",
    );
  } else {
    if (!input.health) flags.push("健康度读不到(站点连不上?)");
    else if (!input.health.ok) {
      flags.push(
        `健康度不正常:${input.health.staleLoops.join("、") || input.health.reason || "有循环停了"}`,
      );
    }
    const alarms = input.overview?.ops.upstreamAlarms ?? [];
    if (alarms.length > 0) {
      flags.push(`上游故障告警开着:${alarms.map((a) => a.label).join("、")}`);
    }
    const run = input.storage?.run;
    if (run && run.diskFreeBytes != null && run.diskTotalBytes) {
      if (run.diskFreeBytes / run.diskTotalBytes < 0.2) {
        flags.push(
          `磁盘剩 ${pct(run.diskFreeBytes, run.diskTotalBytes)}(不到两成)`,
        );
      }
    }
    if (input.storage?.stale) flags.push("存储台账超过 36 小时没量");
    const overdue = (input.storage?.retention ?? []).filter(
      (l) => l.verdict === "overdue",
    );
    if (overdue.length > 0) {
      flags.push(`超期没清的表:${overdue.map((l) => l.table).join("、")}`);
    }
    const backup = input.overview?.ops.backupDay;
    if (input.overview && backup == null) flags.push("没有每日备份的记录");
    else if (backup) {
      const at = Date.parse(`${backup}T00:00:00Z`) / 1000;
      if (Number.isFinite(at) && nowSec - at > 2 * 86_400) {
        flags.push(`最近一次每日备份是 ${backup}`);
      }
    }
  }
  if (input.canary) {
    flags.push(
      `金丝雀 issue #${input.canary.number} 开着:${input.canary.headline ?? input.canary.title}`,
    );
  }
  return flags;
}

function healthSection(h: HealthReport | null, nowSec: number): string[] {
  const out = ["### 健康度", ""];
  if (!h) return [...out, "读不到 GET /api/health。", ""];
  const started =
    h.startedAt != null
      ? `引擎 ${ago(h.startedAt, nowSec)}启动(${utc(new Date(h.startedAt * 1000))})`
      : "引擎没在这个库上跑过";
  out.push(
    `${h.ok ? "正常" : "不正常"}:${h.loops.length} 条循环,${h.staleLoops.length} 条停了。${started}。`,
  );
  if (h.staleLoops.length > 0)
    out.push("", `停了的:${h.staleLoops.join("、")}`);
  out.push("");
  return out;
}

function upstreamSection(o: WeeklyOpsOverview | null): string[] {
  const out = ["### 上游调用(近 24 小时)", ""];
  if (!o) return [...out, "读不到运营概览(GET /api/admin/signals)。", ""];
  const d = o.ops.upstream.day;
  out.push(
    `${num(d.calls)} 次请求 · 429 ${num(d.rateLimited)}(${pct(d.rateLimited, d.calls)}) · 4xx ${num(d.clientErrors ?? 0)}(${pct(d.clientErrors ?? 0, d.calls)}) · 重试 ${num(d.transient)} · 出错 ${num(d.errors)} · 均耗 ${d.calls > 0 ? `${Math.round(d.ms / d.calls)} 毫秒` : "—"}`,
  );
  const alarms = o.ops.upstreamAlarms ?? [];
  if (alarms.length > 0) {
    out.push("", "上游故障告警开着的调用点:");
    for (const a of alarms) {
      const w = a.window;
      out.push(
        `- ${a.label}:${w ? `近 1 小时 ${w.calls} 次请求里 ${w.clientErrors} 次 4xx` : "近 1 小时没有请求"},${utc(new Date(a.since * 1000))} 起`,
      );
    }
  }
  out.push(
    "",
    `近 24 小时发出的信号 ${num(o.ops.signalsLast24h)} 条;最近一次每日备份 ${o.ops.backupDay ?? "—"}。`,
    "",
  );
  return out;
}

function storageSection(s: StorageReport | null, nowSec: number): string[] {
  const out = ["### 存储", ""];
  if (!s) return [...out, "读不到存储台账(GET /api/admin/storage)。", ""];
  if (!s.run) return [...out, "存储台账还没量过。", ""];
  const r = s.run;
  out.push(
    `库 ${bytes(r.dbBytes)}(表和索引 ${bytes(r.usedBytes)}),备份 ${r.backupCount} 份共 ${bytes(r.backupBytes)};` +
      `磁盘剩 ${r.diskFreeBytes == null || !r.diskTotalBytes ? "—" : `${bytes(r.diskFreeBytes)}(${pct(r.diskFreeBytes, r.diskTotalBytes)})`}。` +
      `${r.day} 量的(${ago(r.finishedAt, nowSec)})。`,
  );
  if (s.growth && s.growth.days > 0) {
    out.push(
      "",
      `近 ${s.growth.days.toFixed(1)} 天长了 ${bytes(s.growth.usedBytes)},平均每天 ${bytes(s.growth.usedBytes / s.growth.days)}。`,
    );
  }
  const top = s.tables
    .filter((t) => t.bytesDelta != null && t.bytesDelta > 0)
    .sort((a, b) => (b.bytesDelta ?? 0) - (a.bytesDelta ?? 0))
    .slice(0, 5);
  if (top.length > 0) {
    out.push(
      "",
      `长得最快的表:${top.map((t) => `${t.name} +${bytes(t.bytesDelta)}`).join("、")}。`,
    );
  }
  const permanent = (
    s as StorageReport & {
      permanent?: { table: string; yearBytes: number | null }[];
    }
  ).permanent;
  const perYear = (permanent ?? []).reduce(
    (sum, p) => sum + (p.yearBytes ?? 0),
    0,
  );
  if (permanent && permanent.some((p) => p.yearBytes != null)) {
    out.push("", `有意永久的表照这个速度一年约长 ${bytes(perYear)}。`);
  }
  out.push("");
  return out;
}

function canarySection(c: CanaryIssue | null | undefined): string[] {
  const out = ["### 金丝雀", ""];
  if (c === undefined) return [...out, "没查(本地跑的)。", ""];
  if (c === null) {
    return [...out, "没有开着的金丝雀 issue:最近一轮全部通过。", ""];
  }
  return [
    ...out,
    `[#${c.number} ${c.title}](${c.url}):${c.headline ?? "看 issue 正文"}`,
    "",
  ];
}

/** 一整份周报。 */
export function renderWeeklyOps(input: WeeklyOpsInput): string {
  const nowSec = Math.floor(input.now.getTime() / 1000);
  const flags = weeklyFlags(input);
  const lines: string[] = [
    `## 运行周报(${utc(input.now)})`,
    "",
    flags.length === 0 ? "这一周没有要人看的。" : "### 要看的",
  ];
  if (flags.length > 0) {
    lines.push("");
    for (const f of flags) lines.push(`- ${f}`);
  }
  lines.push("");
  if (input.configured) {
    lines.push(...healthSection(input.health, nowSec));
    lines.push(...upstreamSection(input.overview));
    lines.push(...storageSection(input.storage, nowSec));
    if (input.gaps) {
      // 闸门读数沿用每周闸门读数那一段(标题降一级,和这里的几节并列)。
      lines.push(
        ...renderGateReadings(input.gaps, input.gateB, input.now)
          .split("\n")
          .map((l) => (l.startsWith("#") ? `#${l}` : l)),
        "",
      );
    } else {
      lines.push(
        "### 闸门读数",
        "",
        "读不到闸门 A(GET /api/admin/order-gaps)。",
        "",
      );
    }
  }
  lines.push(...canarySection(input.canary));
  lines.push(
    "只读:这份周报读线上的管理员接口和金丝雀 issue,不碰任何开关。生成它的是 scripts/weekly-ops.ts。",
  );
  return lines.join("\n");
}

/** CANARY_ISSUE:undefined = 没查;"null" = 没有开着的;否则 gh 给的 JSON。 */
export function parseCanaryIssue(
  raw: string | undefined,
): CanaryIssue | null | undefined {
  if (raw == null || raw.trim() === "") return undefined;
  try {
    const v = JSON.parse(raw) as {
      number?: unknown;
      title?: unknown;
      url?: unknown;
      body?: unknown;
    } | null;
    if (v == null) return null;
    if (typeof v.number !== "number" || typeof v.url !== "string") {
      return undefined;
    }
    const first =
      typeof v.body === "string"
        ? (v.body.split("\n").find((l) => l.trim() !== "") ?? null)
        : null;
    return {
      number: v.number,
      title: typeof v.title === "string" ? v.title : "",
      url: v.url,
      headline: first ? first.replace(/^#+\s*/, "").trim() : null,
    };
  } catch {
    return undefined;
  }
}

/** 周报 issue 的标题:「运行周报 2026-12-14」(按 UTC 日)。 */
export function weeklyOpsTitle(now: Date): string {
  return `运行周报 ${now.toISOString().slice(0, 10)}`;
}
