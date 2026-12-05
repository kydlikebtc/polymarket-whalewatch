// 每周闸门读数的命令行入口（说明见 lib/orders/gateReadings.ts 文件头）。GitHub 定时任务
// .github/workflows/gate-readings.yml 跑它，也可以在自己的电脑上跑：
//   WW_BASE_URL=https://站点 ADMIN_TOKEN=… npm run gate-readings
// 读 GET /api/admin/order-gaps 和 GET /api/admin/orders/gate-b，Markdown 打到标准输出；有
// GITHUB_STEP_SUMMARY 时也追加进运行摘要。只读。退出码：0 = 读到了；1 = 闸门 A 读不到。
import { appendFileSync } from "node:fs";
import type { GapStatsReport } from "../lib/orders/gapStats";
import { renderGateReadings } from "../lib/orders/gateReadings";
import type { GateBReport } from "../lib/orders/recordLayers";

async function read<T>(url: string, token: string): Promise<T | null> {
  const res = await fetch(url, {
    headers: { "x-admin-token": token },
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok) {
    console.error(`${new URL(url).pathname} HTTP ${res.status}`);
    return null;
  }
  return ((await res.json()) as { report: T }).report;
}

async function main(): Promise<number> {
  const base = process.env.WW_BASE_URL?.replace(/\/$/, "");
  const token = process.env.ADMIN_TOKEN;
  if (!base || !token) {
    console.error("要 WW_BASE_URL 和 ADMIN_TOKEN");
    return 1;
  }
  const gaps = await read<GapStatsReport>(
    `${base}/api/admin/order-gaps`,
    token,
  );
  if (!gaps) return 1;
  const gateB = await read<GateBReport>(
    `${base}/api/admin/orders/gate-b`,
    token,
  );
  const text = renderGateReadings(gaps, gateB, new Date());
  console.log(text);
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`);
  }
  return 0;
}

main().then(
  (code) => process.exit(code),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
