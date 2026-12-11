import { describe, expect, it } from "vitest";
import type { HealthReport } from "./health";
import type { StorageReport } from "./storageLedger";
import {
  bytes,
  parseCanaryIssue,
  renderWeeklyOps,
  weeklyFlags,
  weeklyOpsTitle,
  type WeeklyOpsInput,
  type WeeklyOpsOverview,
} from "./weeklyOps";

const NOW = new Date("2026-12-14T01:30:00Z");
const nowSec = NOW.getTime() / 1000;

const counters = (calls: number, over: Record<string, number> = {}) => ({
  calls,
  transient: 0,
  rateLimited: 0,
  errors: 0,
  clientErrors: 0,
  ms: calls * 200,
  ...over,
});

const health = (over: Partial<HealthReport> = {}): HealthReport => ({
  ok: true,
  nowSec,
  loops: [],
  staleLoops: [],
  startedAt: nowSec - 3 * 86_400,
  ...over,
});

const overview = (
  over: Partial<WeeklyOpsOverview["ops"]> = {},
): WeeklyOpsOverview => ({
  ops: {
    backupDay: "2026-12-14",
    engineStartedAt: nowSec - 3 * 86_400,
    signalsLast24h: 42,
    upstream: {
      windowMin: 60,
      window: counters(100),
      callsPerMin: 1.7,
      day: counters(20_000, {
        rateLimited: 10,
        clientErrors: 30,
        transient: 12,
        errors: 2,
      }),
      topLabels: [],
      latestBucket: nowSec,
    },
    upstreamAlarms: [],
    ...over,
  },
});

const GB = 1024 ** 3;
const storage = (over: Partial<StorageReport> = {}): StorageReport =>
  ({
    nowSec,
    run: {
      day: "2026-12-14",
      startedAt: nowSec - 3600,
      finishedAt: nowSec - 3500,
      ms: 4000,
      tables: 130,
      failed: 0,
      firstError: null,
      pageSize: 4096,
      dbBytes: 3 * GB,
      freeBytes: 0.2 * GB,
      usedBytes: 2.8 * GB,
      fileBytes: 3 * GB,
      walBytes: 0,
      backupCount: 7,
      backupBytes: 20 * GB,
      diskFreeBytes: 40 * GB,
      diskTotalBytes: 80 * GB,
    },
    stale: false,
    days: 30,
    growth: {
      baseDay: "2026-12-07",
      days: 7,
      usedBytes: 0.7 * GB,
      dbBytes: 0.7 * GB,
    },
    tables: [
      {
        name: "alerts",
        rows: 1,
        bytes: GB,
        indexBytes: 0,
        share: 0.3,
        rowsDelta: 1,
        bytesDelta: 0.2 * GB,
        keepDays: null,
        archive: false,
        internal: false,
      },
      {
        name: "seen_trades",
        rows: 1,
        bytes: GB,
        indexBytes: 0,
        share: 0.3,
        rowsDelta: 1,
        bytesDelta: -5,
        keepDays: 7,
        archive: false,
        internal: false,
      },
    ],
    retention: [],
    ...over,
  }) as StorageReport;

const base = (over: Partial<WeeklyOpsInput> = {}): WeeklyOpsInput => ({
  now: NOW,
  configured: true,
  health: health(),
  overview: overview(),
  storage: storage(),
  gaps: null,
  gateB: null,
  canary: null,
  ...over,
});

describe("weeklyFlags", () => {
  it("一切正常:没有要看的", () => {
    expect(weeklyFlags(base())).toEqual([]);
  });

  it("密钥没配:只提这一句和金丝雀", () => {
    expect(
      weeklyFlags(
        base({
          configured: false,
          health: null,
          overview: null,
          storage: null,
          canary: {
            number: 150,
            title: "上游契约金丝雀发现异常",
            url: "u",
            headline: "上游契约金丝雀:2 个探针失败",
          },
        }),
      ),
    ).toEqual([
      "仓库密钥 WHALEWATCH_URL、WHALEWATCH_ADMIN_TOKEN 还没加:这份周报读不到站点,只有金丝雀",
      "金丝雀 issue #150 开着:上游契约金丝雀:2 个探针失败",
    ]);
  });

  it("健康度、告警、磁盘、超期、备份各自提一句", () => {
    const flags = weeklyFlags(
      base({
        health: health({ ok: false, staleLoops: ["alert", "orders"] }),
        overview: overview({
          backupDay: "2026-12-10",
          upstreamAlarms: [
            {
              label: "priceHistory",
              since: nowSec - 7200,
              notifiedAt: nowSec - 7200,
              window: null,
            },
          ],
        }),
        storage: storage({
          stale: true,
          run: { ...storage().run!, diskFreeBytes: 10 * GB },
          retention: [
            {
              table: "seen_trades",
              what: "",
              prunedBy: "",
              keepDays: 7,
              archive: false,
              rows: 1,
              bytes: 1,
              oldestSec: 0,
              ageDays: 20,
              verdict: "overdue",
              projectedBytes: null,
              overdueDays: 13,
            },
          ],
        }),
      }),
    );
    expect(flags).toEqual([
      "健康度不正常:alert、orders",
      "上游故障告警开着:priceHistory",
      "磁盘剩 12.5%(不到两成)",
      "存储台账超过 36 小时没量",
      "超期没清的表:seen_trades",
      "最近一次每日备份是 2026-12-10",
    ]);
  });

  it("站点读不到:说读不到,不说正常", () => {
    expect(weeklyFlags(base({ health: null }))).toEqual([
      "健康度读不到(站点连不上?)",
    ]);
  });
});

describe("renderWeeklyOps", () => {
  it("配了:四节加金丝雀;读不到闸门时那一节写读不到", () => {
    const md = renderWeeklyOps(base());
    expect(md).toContain("## 运行周报(2026-12-14 01:30 UTC)");
    expect(md).toContain("这一周没有要人看的。");
    expect(md).toContain("正常:0 条循环,0 条停了。引擎 3.0 天前启动");
    expect(md).toContain(
      "20,000 次请求 · 429 10(0.1%) · 4xx 30(0.1%) · 重试 12 · 出错 2 · 均耗 200 毫秒",
    );
    expect(md).toContain(
      "库 3.00 GB(表和索引 2.80 GB),备份 7 份共 20.00 GB;磁盘剩 40.00 GB(50.0%)",
    );
    expect(md).toContain("近 7.0 天长了 716.8 MB,平均每天 102.4 MB。");
    expect(md).toContain("长得最快的表:alerts +204.8 MB。");
    expect(md).toContain("读不到闸门 A(GET /api/admin/order-gaps)。");
    expect(md).toContain("没有开着的金丝雀 issue:最近一轮全部通过。");
  });

  it("没配:只有要看的和金丝雀", () => {
    const md = renderWeeklyOps(
      base({
        configured: false,
        health: null,
        overview: null,
        storage: null,
        canary: undefined,
      }),
    );
    expect(md).not.toContain("### 健康度");
    expect(md).not.toContain("### 存储");
    expect(md).toContain("### 金丝雀");
    expect(md).toContain("没查(本地跑的)。");
  });

  it("有意永久的表给了一年的推算就写一句", () => {
    const s = {
      ...storage(),
      permanent: [
        { table: "orders", yearBytes: 0.5 * GB },
        { table: "order_params", yearBytes: null },
      ],
    };
    expect(renderWeeklyOps(base({ storage: s as StorageReport }))).toContain(
      "有意永久的表照这个速度一年约长 512.0 MB。",
    );
  });
});

describe("parseCanaryIssue", () => {
  it("没查、没有开着的、gh 给的 JSON、坏的", () => {
    expect(parseCanaryIssue(undefined)).toBeUndefined();
    expect(parseCanaryIssue("")).toBeUndefined();
    expect(parseCanaryIssue("null")).toBeNull();
    expect(
      parseCanaryIssue(
        JSON.stringify({
          number: 150,
          title: "上游契约金丝雀发现异常",
          url: "https://github.com/o/r/issues/150",
          body: "\n## 上游契约金丝雀:2 个探针失败\n\n运行于…",
        }),
      ),
    ).toEqual({
      number: 150,
      title: "上游契约金丝雀发现异常",
      url: "https://github.com/o/r/issues/150",
      headline: "上游契约金丝雀:2 个探针失败",
    });
    expect(parseCanaryIssue("{oops")).toBeUndefined();
    expect(parseCanaryIssue(JSON.stringify({ title: "x" }))).toBeUndefined();
  });
});

describe("bytes / weeklyOpsTitle", () => {
  it("格式", () => {
    expect(bytes(null)).toBe("—");
    expect(bytes(2048)).toBe("2 KB");
    expect(bytes(5 * 1024 * 1024)).toBe("5.0 MB");
    expect(weeklyOpsTitle(NOW)).toBe("运行周报 2026-12-14");
  });
});
