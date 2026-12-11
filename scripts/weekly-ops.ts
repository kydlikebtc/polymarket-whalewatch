// 运行周报的命令行入口(说明见 lib/weeklyOps.ts 文件头)。GitHub 定时任务
// .github/workflows/gate-readings.yml 每周一跑它,也可以在自己的电脑上跑:
//   WW_BASE_URL=https://站点 ADMIN_TOKEN=… npm run weekly-ops
// 读 GET /api/health、/api/admin/signals、/api/admin/storage、/api/admin/order-gaps、
// /api/admin/orders/gate-b;CANARY_ISSUE(工作流用 gh 查好的 JSON,没有开着的是 "null")带上
// 金丝雀的现状。Markdown 打到标准输出,WEEKLY_OPS_OUT 给了就另写一份文件(工作流拿它开 issue),
// 有 GITHUB_STEP_SUMMARY 也追加进运行摘要。只读。退出码恒 0:读不到的那一节写「读不到」。
import { appendFileSync, writeFileSync } from "node:fs";
import type { HealthReport } from "../lib/health";
import type { GapStatsReport } from "../lib/orders/gapStats";
import type { GateBReport } from "../lib/orders/recordLayers";
import type { StorageReport } from "../lib/storageLedger";
import {
  parseCanaryIssue,
  renderWeeklyOps,
  type WeeklyOpsOverview,
} from "../lib/weeklyOps";

async function read<T>(
  url: string,
  token: string | null,
  pick: (body: unknown) => T | null,
): Promise<T | null> {
  try {
    const res = await fetch(url, {
      headers: token ? { "x-admin-token": token } : {},
      signal: AbortSignal.timeout(60_000),
    });
    // /api/health 停了循环时答 503,正文照样是报告。
    if (!res.ok && res.status !== 503) {
      console.error(`${new URL(url).pathname} HTTP ${res.status}`);
      return null;
    }
    return pick(await res.json());
  } catch (e) {
    console.error(`${new URL(url).pathname}: ${String(e)}`);
    return null;
  }
}

async function main(): Promise<void> {
  const base = process.env.WW_BASE_URL?.replace(/\/$/, "") || null;
  const token = process.env.ADMIN_TOKEN || null;
  const configured = base != null && token != null;
  const report = <T>(path: string, auth: boolean) =>
    configured
      ? read<T>(`${base}${path}`, auth ? token : null, (b) =>
          auth ? ((b as { report?: T }).report ?? null) : (b as T),
        )
      : Promise.resolve(null);
  const [health, overview, storage, gaps, gateB] = await Promise.all([
    report<HealthReport>("/api/health", false),
    configured
      ? read<WeeklyOpsOverview>(`${base}/api/admin/signals`, token, (b) =>
          (b as WeeklyOpsOverview).ops ? (b as WeeklyOpsOverview) : null,
        )
      : Promise.resolve(null),
    report<StorageReport>("/api/admin/storage", true),
    report<GapStatsReport>("/api/admin/order-gaps", true),
    report<GateBReport>("/api/admin/orders/gate-b", true),
  ]);
  const text = renderWeeklyOps({
    now: new Date(),
    configured,
    health,
    overview,
    storage,
    gaps,
    gateB,
    canary: parseCanaryIssue(process.env.CANARY_ISSUE),
  });
  console.log(text);
  if (process.env.WEEKLY_OPS_OUT) {
    writeFileSync(process.env.WEEKLY_OPS_OUT, `${text}\n`);
  }
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`);
  }
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(0);
  },
);
