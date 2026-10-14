# 涨跌模拟单（/updown）第一阶段实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在现有引擎里新增 WebSocket 录制器与止损撮合引擎，对 8 币 × 5m / 15m 的 Up or Down 市场按「窗口前拆分 → 买一 ≤ 0.10 市价止损（真实盘口逐档撮合、执行延迟、扣费）→ 赎回剩余」做纸面批量模拟，并以独立页 `/updown` 展示 16 条曲线。

**Architecture:** `lib/updown/` 下纯函数优先（slug / 盘口 / 撮合 / 状态机 / 统计），录制器只是事件来源；循环 `updown_sim` 每 10 秒一拍负责发现、开关连接、收尾、结算、裁剪；四张新表由模块自管 schema；页面与三个 API 只读库，与引擎只在 SQLite 相遇。

**Tech Stack:** TypeScript strict / ESM、Next 16 App Router（客户端页）、better-sqlite3（WAL）、Node 26 全局 `WebSocket`、vitest 4、zod 4。

**Spec:** `docs/plans/2026-10-13-updown-sim-design.md`

## Global Constraints

- 测试命令（worktree 内）：`node node_modules/vitest/vitest.mjs run <file>`；全量 `node node_modules/vitest/vitest.mjs run`；类型 `node node_modules/typescript/bin/tsc --noEmit`；构建 `npm run build:webpack`。主检出可直接 `npm test` / `npm run typecheck`。
- 循环用 `setTimeout` 自调度（不用 `setInterval` 做循环），成功后字面量 `beat(db, "updown_sim")`；`app/loopMeta.ts` 与 `lib/health.ts` 同步登记（`app/loopRegistry.test.ts` 强制）。
- 一进程一容器：录制器在主线程；Task 0 压测超预算（解析 > 单核 15% 或事件循环 p99 延迟 > 50ms）才改 `worker_threads`。
- 止损触发只看**最优买价**，严格 `≤ 止损价`；成交按触发后 `execDelayMs`（默认 250）之后的真实买盘阶梯逐档吃单；每档费用用 `lib/fees.ts` 的 `takerFeeUsd`；拆分 $1 = 1 Up + 1 Down，份额 = 本金。
- 本金：5m $20、15m $60。变体码冻结：第一阶段只有 `stop10_keep`。
- 路径 JSON 价格用 0.001 单位整数；买一 ≤ 0.30 的秒记前 5 档买盘。
- 断线累计 > 2 秒的窗口全部轮 `void`；窗口开始 15 秒内触发打 `early_trigger`。
- 页面所有中文字面量走 `t()`，字典 `lib/i18n/dict/updown.ts` 登记到 `lib/i18n/dict/index.ts` 与 `lib/i18n/dict.test.ts` 的 `SHARDS`；同一中文键若已在其它分片存在，英文必须逐字相同（`dict.test.ts` 的跨分片撞车检查）。
- 页面不进 `app/nav.ts`、不进 `app/sitemap.ts`、不进 llms.txt。
- 新 `docs/plans/*.md` 必须登记 `docs/README.md` 索引并更新四处计数（`lib/docsPlansIndexParity.test.ts`）。
- 提交信息 `<type>: <描述>`，type ∈ feat / fix / test / docs / chore。
- 日志用 `console.log/warn/error` 加 `[updown]` 前缀，关键决策点（发现缺失、触发、成交、void、结算、stuck、重连）各一行，带 slug / 变体 / 价格。

---

## 文件结构

| 文件 | 职责 |
| --- | --- |
| `lib/updown/types.ts` | 共享类型 |
| `lib/updown/variants.ts` | 变体注册表（冻结码） |
| `lib/updown/slugs.ts` | 窗口对齐、slug 推算 / 解析 |
| `lib/updown/discovery.ts` | gamma 事件解析与抓取 |
| `lib/updown/bookState.ts` | 单 token 盘口状态（快照 + 增量） |
| `lib/updown/fill.ts` | 卖出逐档撮合 + 费用 |
| `lib/updown/cycle.ts` | 一轮的状态机与结算 |
| `lib/updown/path.ts` | 每秒路径 + 阶梯快照 |
| `lib/updown/schema.ts` | 四张表 |
| `lib/updown/settings.ts` | `config` 行 `updown_sim` |
| `lib/updown/store.ts` | 写路径：市场 / 轮 / 会话 / 录制器状态 / 裁剪 |
| `lib/updown/stats.ts` | 日汇总 → 格子指标、曲线、盈亏平衡 |
| `lib/updown/read.ts` | API 视图：查询参数、聚合、分页、单轮详情 |
| `lib/updown/recorder.ts` | WebSocket 会话 |
| `lib/updown/loop.ts` | 循环体 `createUpdownRunner` |
| `worker/embeddedEngine.ts` | 注册循环 |
| `app/loopMeta.ts` / `lib/health.ts` / `lib/i18n/dict/status.ts` | 循环登记与译文 |
| `app/api/updown/route.ts` / `app/api/updown/cycle/[id]/route.ts` / `app/api/admin/updown/route.ts` | 三个端点 |
| `app/updown/page.tsx` + `GridTable.tsx` + `CurveChart.tsx` + `CyclesTable.tsx` + `ReplayModal.tsx` + `format.ts` | 页面 |
| `lib/i18n/dict/updown.ts` | 页面字典 |
| `app/manage/UpdownSection.tsx` + `navigation.ts` + `page.tsx` | 运营页 |
| `CHANGELOG.md` / `docs/api-access.md` / `ARCHITECTURE.md` | 文档 |

---

### Task 0: 只读压测（抛弃式）

**Files:**
- Create（仓库外）: `/tmp/ww-updown-spike/spike.mjs`
- Modify: `docs/plans/2026-10-13-updown-sim-implementation.md`（末尾「压测结果」一节）

**Interfaces:**
- Consumes: 无
- Produces: 四个判定写进本文末尾——① 16 市场聚合消息率与解析占用；② `price_change.size` 是档位新总量还是增量；③ 发 `PING` 是否回 `PONG`；④ 同一连接追加订阅是否生效。Task 3 / Task 9 / Task 11 按判定取分支。

- [ ] **Step 1: 写脚本（仓库外）**

```js
// /tmp/ww-updown-spike/spike.mjs —— 抛弃式,不入库。`cd /tmp && node /tmp/ww-updown-spike/spike.mjs`
const now = Math.floor(Date.now() / 1000);
const w5 = now - (now % 300), w15 = now - (now % 900);
const coins = ["btc", "eth", "sol", "xrp", "doge", "bnb", "hype", "zec"];
const assets = [];
for (const c of coins) for (const [d, w] of [["5m", w5], ["15m", w15]]) {
  const slug = `${c}-updown-${d}-${w}`;
  const ev = await (await fetch(`https://gamma-api.polymarket.com/events?slug=${slug}`)).json();
  if (!ev.length) { console.log("missing", slug); continue; }
  assets.push(...JSON.parse(ev[0].markets[0].clobTokenIds));
}
console.log("assets", assets.length, "window5m", w5);
const held = assets.slice(-2), first = assets.slice(0, assets.length - 2);
const ws = new WebSocket("wss://ws-subscriptions-clob.polymarket.com/ws/market");
let msgs = 0, bytes = 0, parseNs = 0n, pongs = 0, lagMax = 0, lagLast = Date.now();
const byType = {}, seen = new Set(), lastChange = new Map(), level = { same: 0, diff: 0, samples: [] };
setInterval(() => { const t = Date.now(); lagMax = Math.max(lagMax, t - lagLast - 100); lagLast = t; }, 100);
ws.onopen = () => { ws.send(JSON.stringify({ assets_ids: first, type: "market" })); console.log("subscribed", first.length); };
ws.onmessage = (e) => {
  msgs++; bytes += e.data.length;
  if (e.data === "PONG") { pongs++; return; }
  const t0 = process.hrtime.bigint(); let d; try { d = JSON.parse(e.data); } catch { return; } parseNs += process.hrtime.bigint() - t0;
  for (const m of Array.isArray(d) ? d : [d]) {
    byType[m.event_type] = (byType[m.event_type] || 0) + 1;
    if (m.asset_id) seen.add(m.asset_id);
    if (m.event_type === "price_change") for (const ch of m.price_changes || []) { seen.add(ch.asset_id); lastChange.set(`${ch.asset_id}@${ch.price}@${ch.side}`, Number(ch.size)); }
    if (m.event_type === "book") for (const side of ["bids", "asks"]) for (const lv of m[side] || []) {
      const k = `${m.asset_id}@${lv.price}@${side === "bids" ? "BUY" : "SELL"}`;
      if (!lastChange.has(k)) continue;
      const claimed = lastChange.get(k); lastChange.delete(k);
      const same = Math.abs(claimed - Number(lv.size)) < 1e-6;
      same ? level.same++ : level.diff++;
      if (!same && level.samples.length < 5) level.samples.push({ k: k.slice(0, 12), claimed, snapshot: lv.size });
    }
  }
};
setTimeout(() => ws.send("PING"), 15_000);
setTimeout(() => { ws.send(JSON.stringify({ assets_ids: held, type: "market" })); console.log("dynamic subscribe sent"); }, 30_000);
setTimeout(() => {
  const parseMs = Number(parseNs) / 1e6;
  console.log(`60s: msgs=${msgs} (${(msgs / 60).toFixed(0)}/s) bytes=${(bytes / 1e6).toFixed(1)}MB parse=${parseMs.toFixed(0)}ms (${(parseMs / 600).toFixed(1)}% of one core) lagMax=${lagMax}ms pongs=${pongs}`);
  console.log("byType", byType);
  console.log("price_change.size == next snapshot level size?", level);
  console.log("dynamic subscribe delivered?", held.map((a) => seen.has(a)));
  ws.close(); process.exit(0);
}, 60_000);
```

- [ ] **Step 2: 跑一次 60 秒（窗口中段起跑，避开边界）**

Run: `mkdir -p /tmp/ww-updown-spike && cd /tmp && node /tmp/ww-updown-spike/spike.mjs`
Expected: 一行 `60s: msgs=… parse=…ms (…% of one core) lagMax=…ms pongs=…`、一行 `byType`、一行 `price_change.size == next snapshot level size?`、一行 `dynamic subscribe delivered?`。

- [ ] **Step 3: 按结果取分支（把选择写进 Step 4 的小节）**

| 观测 | 分支 |
| --- | --- |
| parse% ≤ 15 且 lagMax ≤ 50ms | 录制器留在主线程（Task 9 / 11 默认写法） |
| 否则 | Task 11 把 `createUpdownRunner` 放进 `worker_threads` Worker（同一进程），主线程循环只负责 `beat` 与读 Worker 回报的状态 |
| `level.diff === 0`（或 same ≫ diff） | `price_change.size` = 档位新总量，Task 3 的 `applyPriceChange` 按新总量写 |
| `level.diff` 明显 | Task 3 改成「只信 `best_bid/best_ask`，阶梯只从 `book` 快照来」：`applyPriceChange` 不改 `bids/asks`，只更新 bestBid/bestAsk 并删除高于 bestBid 的档 |
| pongs ≥ 1 | Task 9 保留 PING + 10 秒无消息判死 |
| pongs = 0 | Task 9 把 `deadAfterMs` 改为 20000，且只在该连接「上一分钟有过消息」时才判死 |
| dynamic subscribe 两个都 true | 记录在案，第二阶段可改单连接；第一阶段仍按每窗口一条连接实现 |

- [ ] **Step 4: 把原始输出与分支选择追加到本文末尾并提交**

在本文末尾新增 `## 压测结果（Task 0）` 一节：粘贴三行原始输出 + 一张「观测 → 分支」表，每行写明选了哪个分支。

```bash
git add docs/plans/2026-10-13-updown-sim-implementation.md
git commit -m "docs: 涨跌模拟单压测结果与分支选择"
```

---

### Task 1: 共享类型、变体注册表、窗口与 slug

**Files:**
- Create: `lib/updown/types.ts`
- Create: `lib/updown/variants.ts`
- Create: `lib/updown/slugs.ts`
- Test: `lib/updown/variants.test.ts`、`lib/updown/slugs.test.ts`

**Interfaces:**
- Consumes: `FeeSchedule`（`lib/fees.ts`）
- Produces: `Duration`、`Side`、`Scenario`、`MarketStatus`、`CycleStatus`、`Variant`、`BidLevel`、`Fill`、`FeeInfo`、`Trigger`；`VARIANTS`、`VARIANT_CODE_RE`、`variantByCode(code)`、`enabledVariants(includeControl)`；`DURATIONS`、`DURATION_SEC`、`windowStart(nowSec, d)`、`windowEnd(start, d)`、`slugFor(coin, d, start)`、`parseSlug(slug)`、`marketTypeKey(coin, d)`

- [ ] **Step 1: 写失败测试**

`lib/updown/slugs.test.ts`：

```ts
import { describe, expect, it } from "vitest";
import {
  DURATION_SEC,
  marketTypeKey,
  parseSlug,
  slugFor,
  windowEnd,
  windowStart,
} from "./slugs";

describe("updown slugs", () => {
  it("窗口对齐到 300 / 900 秒整数倍(实测 1791878400 同时是 5m 与 15m 边界)", () => {
    expect(windowStart(1791878470, "5m")).toBe(1791878400);
    expect(windowStart(1791878470, "15m")).toBe(1791878400);
    expect(windowStart(1791879299, "15m")).toBe(1791878400);
    expect(windowStart(1791879300, "15m")).toBe(1791879300);
    expect(windowEnd(1791878400, "5m")).toBe(1791878700);
    expect(windowEnd(1791878400, "15m")).toBe(1791879300);
    expect(DURATION_SEC["5m"]).toBe(300);
    expect(DURATION_SEC["15m"]).toBe(900);
  });

  it("slug 往返(gamma 实测形状 <coin>-updown-<5m|15m>-<窗口起始秒>)", () => {
    expect(slugFor("btc", "5m", 1791878400)).toBe("btc-updown-5m-1791878400");
    expect(parseSlug("btc-updown-5m-1791878400")).toEqual({
      coin: "btc",
      duration: "5m",
      windowStart: 1791878400,
    });
    expect(parseSlug("eth-updown-15m-1791963900")).toEqual({
      coin: "eth",
      duration: "15m",
      windowStart: 1791963900,
    });
  });

  it("不对齐 / 形状不对的 slug 返回 null", () => {
    expect(parseSlug("btc-updown-5m-1791878401")).toBeNull();
    expect(parseSlug("btc-updown-15m-1791878700")).toBeNull();
    expect(parseSlug("bitcoin-up-or-down-october-5-10pm-et")).toBeNull();
    expect(parseSlug("")).toBeNull();
  });

  it("市场类型键", () => {
    expect(marketTypeKey("btc", "5m")).toBe("btc_5m");
  });
});
```

`lib/updown/variants.test.ts`：

```ts
import { describe, expect, it } from "vitest";
import { VARIANTS, VARIANT_CODE_RE, enabledVariants, variantByCode } from "./variants";

describe("updown variants", () => {
  it("第一阶段只有 stop10_keep,主组,止损 0.10、第二止损保留", () => {
    expect(VARIANTS.map((v) => v.code)).toEqual(["stop10_keep"]);
    expect(variantByCode("stop10_keep")).toMatchObject({
      stopPrice: 0.1,
      policy: "keep",
      primary: true,
    });
    expect(variantByCode("stop20_cancel")).toBeNull();
  });

  it("码冻结格式 stopNN_(keep|cancel):NN/100 = 止损价,后缀 = 政策,码唯一", () => {
    const codes = new Set<string>();
    for (const v of VARIANTS) {
      const m = VARIANT_CODE_RE.exec(v.code);
      expect(m, v.code).not.toBeNull();
      expect(Number(m![1]) / 100).toBeCloseTo(v.stopPrice, 9);
      expect(m![2]).toBe(v.policy);
      expect(codes.has(v.code), `重复码 ${v.code}`).toBe(false);
      codes.add(v.code);
    }
  });

  it("enabledVariants(false) 只给主组;(true) 给全部", () => {
    expect(enabledVariants(false).every((v) => v.primary)).toBe(true);
    expect(enabledVariants(true).length).toBe(VARIANTS.length);
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node node_modules/vitest/vitest.mjs run lib/updown/slugs.test.ts lib/updown/variants.test.ts`
Expected: FAIL（找不到模块 `./slugs` / `./variants`）

- [ ] **Step 3: 实现**

`lib/updown/types.ts`：

```ts
// 涨跌模拟单(/updown)共享类型。设计:docs/plans/2026-10-13-updown-sim-design.md
import type { FeeSchedule } from "../fees";

export type Duration = "5m" | "15m";
export type Side = "up" | "down";
export type SecondStopPolicy = "keep" | "cancel";
export type Scenario =
  | "no_trigger"
  | "loser_stopped"
  | "winner_stopped"
  | "both_stopped";
export type MarketStatus = "upcoming" | "live" | "ended" | "settled" | "stuck";
export type CycleStatus = "armed" | "ended" | "settled" | "void";

/** 一个策略变体。code 一经发布即冻结(与 lib/strategyCodes 同一纪律)。 */
export interface Variant {
  code: string;
  stopPrice: number;
  policy: SecondStopPolicy;
  /** true = 主组;false = 次要对照组(默认折叠)。 */
  primary: boolean;
}

/** 概率价(0-1)与份额。 */
export interface BidLevel {
  price: number;
  size: number;
}

export interface FeeInfo {
  feesEnabled: boolean;
  schedule: FeeSchedule | null;
}

/** 止损触发(不等于成交)。 */
export interface Trigger {
  side: Side;
  tsMs: number;
}

/** 一笔止损成交。字段名与 updown_cycles.fills_json 一致(snake_case,直接落库)。 */
export interface Fill {
  side: Side;
  trigger_ts_ms: number;
  trigger_bid: number;
  exec_ts_ms: number;
  exec_bid: number | null;
  spread: number | null;
  depth_at_bid: number;
  shares_sold: number;
  avg_price: number;
  proceeds: number;
  /** null = 费率未知(feeSchedule 缺失),该轮进 fee_known=0。 */
  fee: number | null;
  /** (止损价 − 成交均价) × 成交股数。可为负:触发后延迟期内买盘反弹到止损价之上即价格改善,不 clamp。 */
  slippage_usd: number;
  levels: number;
  partial: boolean;
}
```

`lib/updown/variants.ts`：

```ts
import type { Variant } from "./types";

/** 冻结码格式:stopNN_(keep|cancel),NN = 止损价 × 100。 */
export const VARIANT_CODE_RE = /^stop(\d{2})_(keep|cancel)$/;

/**
 * 变体注册表。第一阶段只跑用户原策略;第二阶段按设计 §3 扩到 8 个
 * (stop05/10/15/20 × keep/cancel),加行即可,引擎与表结构不用动。
 */
export const VARIANTS: readonly Variant[] = Object.freeze([
  { code: "stop10_keep", stopPrice: 0.1, policy: "keep", primary: true },
]);

export function variantByCode(code: string): Variant | null {
  return VARIANTS.find((v) => v.code === code) ?? null;
}

/** 引擎永远跑全部变体;这个开关只给展示层用。 */
export function enabledVariants(includeControl: boolean): Variant[] {
  return VARIANTS.filter((v) => includeControl || v.primary);
}
```

`lib/updown/slugs.ts`：

```ts
import type { Duration } from "./types";

export const DURATIONS: readonly Duration[] = ["5m", "15m"];
export const DURATION_SEC: Record<Duration, number> = { "5m": 300, "15m": 900 };

/** 窗口起始 = 对齐到周期秒数的整数倍(gamma 实测:15m 边界恰是每第三个 5m 边界)。 */
export function windowStart(nowSec: number, d: Duration): number {
  const step = DURATION_SEC[d];
  return Math.floor(nowSec / step) * step;
}

export function windowEnd(start: number, d: Duration): number {
  return start + DURATION_SEC[d];
}

/** gamma 事件 slug,实测形状 `btc-updown-5m-1791878400`。 */
export function slugFor(coin: string, d: Duration, start: number): string {
  return `${coin}-updown-${d}-${start}`;
}

const SLUG_RE = /^([a-z0-9]+)-updown-(5m|15m)-(\d{9,11})$/;

export function parseSlug(
  slug: string,
): { coin: string; duration: Duration; windowStart: number } | null {
  const m = SLUG_RE.exec(slug);
  if (!m) return null;
  const duration = m[2] as Duration;
  const start = Number(m[3]);
  if (start % DURATION_SEC[duration] !== 0) return null;
  return { coin: m[1], duration, windowStart: start };
}

export function marketTypeKey(coin: string, d: Duration): string {
  return `${coin}_${d}`;
}
```

- [ ] **Step 4: 跑测试确认通过**

Run: `node node_modules/vitest/vitest.mjs run lib/updown/slugs.test.ts lib/updown/variants.test.ts`
Expected: PASS（7 tests）

- [ ] **Step 5: 提交**

```bash
git add lib/updown/types.ts lib/updown/variants.ts lib/updown/slugs.ts lib/updown/variants.test.ts lib/updown/slugs.test.ts
git commit -m "feat: 涨跌模拟单基础类型、变体注册表与窗口 slug"
```

---

### Task 2: gamma 事件发现

**Files:**
- Create: `lib/updown/discovery.ts`
- Test: `lib/updown/discovery.test.ts`

**Interfaces:**
- Consumes: `parseGammaTs`（`lib/gamma.ts`）、`parseFeeSchedule`（`lib/fees.ts`）、`fetchWithRetry`（`lib/fetchWithRetry.ts`）、`slugFor` / `DURATION_SEC`
- Produces: `DiscoveryTarget {coin, duration, windowStart}`、`DiscoveredMarket {conditionId, slug, coin, duration, windowStart, windowEnd, upToken, downToken, feesEnabled, feeSchedule}`、`EventFetcher = (slug) => Promise<unknown>`、`parseEventPayload(raw, target)`、`fetchEventBySlug(slug)`、`discoverMarkets(targets, fetcher?)`

- [ ] **Step 1: 写失败测试**

```ts
import { describe, expect, it } from "vitest";
import {
  discoverMarkets,
  parseEventPayload,
  type DiscoveryTarget,
} from "./discovery";

// 2026-10-13 实测 gamma /events?slug=btc-updown-5m-1791878400 的形状(裁剪)。
const FIXTURE = [
  {
    id: "1175999",
    slug: "btc-updown-5m-1791878400",
    startDate: "2026-10-12T08:08:33.960147Z",
    markets: [
      {
        conditionId: "0x386ebd8a",
        slug: "btc-updown-5m-1791878400",
        outcomes: '["Up","Down"]',
        clobTokenIds: '["81240912","26183463"]',
        eventStartTime: "2026-10-13T08:00:00Z",
        endDate: "2026-10-13T08:05:00Z",
        feesEnabled: true,
        feeSchedule: { exponent: 1, rate: 0.07, takerOnly: true, rebateRate: 0.2 },
      },
    ],
  },
];
const TARGET: DiscoveryTarget = { coin: "btc", duration: "5m", windowStart: 1791878400 };

describe("parseEventPayload", () => {
  it("解析两边 token、窗口、费率(Up 在前、Down 在后)", () => {
    expect(parseEventPayload(FIXTURE, TARGET)).toEqual({
      conditionId: "0x386ebd8a",
      slug: "btc-updown-5m-1791878400",
      coin: "btc",
      duration: "5m",
      windowStart: 1791878400,
      windowEnd: 1791878700,
      upToken: "81240912",
      downToken: "26183463",
      feesEnabled: true,
      feeSchedule: { exponent: 1, rate: 0.07, takerOnly: true, rebateRate: 0.2 },
    });
  });

  it("窗口与推算不符 → null(eventStartTime 是建市后才确定的字段,必须核对)", () => {
    const bad = structuredClone(FIXTURE);
    bad[0].markets[0].eventStartTime = "2026-10-13T08:05:00Z";
    expect(parseEventPayload(bad, TARGET)).toBeNull();
  });

  it("outcomes 顺序不是 Up/Down → null;空数组 → null", () => {
    const swapped = structuredClone(FIXTURE);
    swapped[0].markets[0].outcomes = '["Down","Up"]';
    expect(parseEventPayload(swapped, TARGET)).toBeNull();
    expect(parseEventPayload([], TARGET)).toBeNull();
  });

  it("feeSchedule 缺失 → feeSchedule null、feesEnabled 照抄", () => {
    const noFee = structuredClone(FIXTURE);
    delete (noFee[0].markets[0] as { feeSchedule?: unknown }).feeSchedule;
    expect(parseEventPayload(noFee, TARGET)?.feeSchedule).toBeNull();
  });
});

describe("discoverMarkets", () => {
  it("逐个 slug 抓取:找到的进 found,空响应与抛错都进 missing(不互相拖累)", async () => {
    const calls: string[] = [];
    const fetcher = async (slug: string) => {
      calls.push(slug);
      if (slug.startsWith("btc-")) return FIXTURE;
      if (slug.startsWith("eth-")) return [];
      throw new Error("boom");
    };
    const r = await discoverMarkets(
      [
        TARGET,
        { coin: "eth", duration: "5m", windowStart: 1791878400 },
        { coin: "sol", duration: "5m", windowStart: 1791878400 },
      ],
      fetcher,
    );
    expect(calls).toEqual([
      "btc-updown-5m-1791878400",
      "eth-updown-5m-1791878400",
      "sol-updown-5m-1791878400",
    ]);
    expect(r.found.map((m) => m.coin)).toEqual(["btc"]);
    expect(r.missing).toEqual(["eth-updown-5m-1791878400", "sol-updown-5m-1791878400"]);
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node node_modules/vitest/vitest.mjs run lib/updown/discovery.test.ts`
Expected: FAIL（找不到模块）

- [ ] **Step 3: 实现**

```ts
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

export async function discoverMarkets(
  targets: DiscoveryTarget[],
  fetcher: EventFetcher = fetchEventBySlug,
): Promise<{ found: DiscoveredMarket[]; missing: string[] }> {
  const found: DiscoveredMarket[] = [];
  const missing: string[] = [];
  for (const t of targets) {
    const slug = slugFor(t.coin, t.duration, t.windowStart);
    try {
      const parsed = parseEventPayload(await fetcher(slug), t);
      if (parsed) found.push(parsed);
      else missing.push(slug);
    } catch (e) {
      console.warn(
        `[updown] discovery failed slug=${slug}: ${e instanceof Error ? e.message : String(e)}`,
      );
      missing.push(slug);
    }
  }
  return { found, missing };
}
```

- [ ] **Step 4: 跑测试确认通过**

Run: `node node_modules/vitest/vitest.mjs run lib/updown/discovery.test.ts`
Expected: PASS（5 tests）

- [ ] **Step 5: 提交**

```bash
git add lib/updown/discovery.ts lib/updown/discovery.test.ts
git commit -m "feat: 涨跌模拟单 gamma 事件发现(按 slug 核对窗口与两边 token)"
```

---

### Task 3: 单 token 盘口状态

**Files:**
- Create: `lib/updown/bookState.ts`
- Test: `lib/updown/bookState.test.ts`

**Interfaces:**
- Consumes: `BidLevel`
- Produces: `AssetBook {bids(降序), asks(升序), bestBid, bestAsk, lastTrade, tsMs}`、`EMPTY_BOOK`、`fromSnapshot(raw, prev?)`、`PriceChange`、`applyPriceChange(book, change, tsMs)`、`applyLastTrade(book, price, tsMs)`

Task 0 若判定「`size` 不是新总量」，把 `applyPriceChange` 中更新 `levels` 的两行改为保留原阶梯（只更新 bestBid/bestAsk 并删高于 bestBid 的买档），其余不变。

- [ ] **Step 1: 写失败测试**

```ts
import { describe, expect, it } from "vitest";
import {
  EMPTY_BOOK,
  applyLastTrade,
  applyPriceChange,
  fromSnapshot,
} from "./bookState";

describe("bookState", () => {
  it("快照:上游最优档在数组末尾,解析后 bids 降序、asks 升序,best 取首档", () => {
    const b = fromSnapshot({
      bids: [{ price: "0.01", size: "7968.9" }, { price: "0.1", size: "798.4" }, { price: "0.14", size: "638" }],
      asks: [{ price: "0.99", size: "100" }, { price: "0.15", size: "50" }],
      timestamp: "1791878513249",
    });
    expect(b.bids.map((l) => l.price)).toEqual([0.14, 0.1, 0.01]);
    expect(b.asks.map((l) => l.price)).toEqual([0.15, 0.99]);
    expect(b.bestBid).toBe(0.14);
    expect(b.bestAsk).toBe(0.15);
    expect(b.tsMs).toBe(1791878513249);
    expect(b.lastTrade).toBeNull();
  });

  it("快照丢弃非法档(NaN / 非正),空簿 best 为 null,保留上一次 lastTrade", () => {
    const prev = applyLastTrade(EMPTY_BOOK, "0.12", 5);
    const b = fromSnapshot({ bids: [{ price: "x", size: "1" }, { price: "0.1", size: "0" }], asks: [] }, prev);
    expect(b.bids).toEqual([]);
    expect(b.bestBid).toBeNull();
    expect(b.lastTrade).toBe(0.12);
  });

  it("price_change:BUY 侧按新总量改档,size 0 删档,best_bid/best_ask 字段优先", () => {
    const b0 = fromSnapshot({ bids: [{ price: "0.1", size: "100" }, { price: "0.09", size: "50" }], asks: [] });
    const b1 = applyPriceChange(b0, { price: "0.1", size: "40", side: "BUY", best_bid: "0.1", best_ask: "0.11" }, 10);
    expect(b1.bids).toEqual([{ price: 0.1, size: 40 }, { price: 0.09, size: 50 }]);
    expect(b1.bestAsk).toBe(0.11);
    const b2 = applyPriceChange(b1, { price: "0.1", size: "0", side: "BUY", best_bid: "0.09", best_ask: "0.11" }, 11);
    expect(b2.bids).toEqual([{ price: 0.09, size: 50 }]);
    expect(b2.bestBid).toBe(0.09);
    expect(b2.tsMs).toBe(11);
  });

  it("best_bid 低于本地首档时,高于 best_bid 的陈旧买档被丢弃(宁可少档,不可多档)", () => {
    const b0 = fromSnapshot({ bids: [{ price: "0.12", size: "100" }, { price: "0.08", size: "50" }], asks: [] });
    const b1 = applyPriceChange(b0, { price: "0.05", size: "10", side: "BUY", best_bid: "0.08", best_ask: "0.1" }, 1);
    expect(b1.bids.map((l) => l.price)).toEqual([0.08, 0.05]);
    expect(b1.bestBid).toBe(0.08);
  });

  it("best_bid 显式为 0 = 买盘为空:买档清空、bestBid null;缺失则不动买档;best_ask 为 1 = 空卖盘", () => {
    const b0 = fromSnapshot({ bids: [{ price: "0.35", size: "100" }, { price: "0.18", size: "50" }], asks: [{ price: "0.4", size: "1" }] });
    const empty = applyPriceChange(b0, { price: "0.5", size: "0", side: "BUY", best_bid: "0", best_ask: "1" }, 1);
    expect(empty.bids).toEqual([]);
    expect(empty.bestBid).toBeNull();
    expect(empty.asks).toEqual([]);
    expect(empty.bestAsk).toBeNull();
    const missing = applyPriceChange(b0, { price: "0.2", size: "5", side: "BUY" }, 2);
    expect(missing.bids.map((l) => l.price)).toEqual([0.35, 0.2, 0.18]);
    expect(missing.bestBid).toBe(0.35);
  });

  it("SELL 侧改 asks,不碰 bids;非法 price_change 原样返回", () => {
    const b0 = fromSnapshot({ bids: [{ price: "0.1", size: "1" }], asks: [{ price: "0.2", size: "1" }] });
    const b1 = applyPriceChange(b0, { price: "0.15", size: "3", side: "SELL" }, 1);
    expect(b1.asks.map((l) => l.price)).toEqual([0.15, 0.2]);
    expect(b1.bids).toEqual(b0.bids);
    expect(applyPriceChange(b0, { price: "nope", size: "1", side: "BUY" }, 2)).toBe(b0);
  });

  it("last_trade_price 只改 lastTrade 与 tsMs", () => {
    const b = applyLastTrade(EMPTY_BOOK, "0.999", 7);
    expect(b.lastTrade).toBe(0.999);
    expect(b.tsMs).toBe(7);
    expect(applyLastTrade(b, "0", 8)).toBe(b);
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node node_modules/vitest/vitest.mjs run lib/updown/bookState.test.ts`
Expected: FAIL

- [ ] **Step 3: 实现**

```ts
import type { BidLevel } from "./types";

/**
 * 单个 token 的盘口状态。bids 降序(买一在前)、asks 升序(卖一在前)。
 * 上游 /book 与 WS `book` 都把最优档放在数组末尾(lib/orderBook.ts 顶部注释),
 * 这里无条件重排,不信来路顺序。
 */
export interface AssetBook {
  bids: BidLevel[];
  asks: BidLevel[];
  bestBid: number | null;
  bestAsk: number | null;
  lastTrade: number | null;
  /** 服务端毫秒时间戳(不用本机时钟)。 */
  tsMs: number;
}

export const EMPTY_BOOK: AssetBook = Object.freeze({
  bids: [],
  asks: [],
  bestBid: null,
  bestAsk: null,
  lastTrade: null,
  tsMs: 0,
});

function parseLevels(raw: unknown): BidLevel[] {
  if (!Array.isArray(raw)) return [];
  const out: BidLevel[] = [];
  for (const lv of raw) {
    if (!lv || typeof lv !== "object") continue;
    const price = Number((lv as { price?: unknown }).price);
    const size = Number((lv as { size?: unknown }).size);
    if (!Number.isFinite(price) || price <= 0) continue;
    if (!Number.isFinite(size) || size <= 0) continue;
    out.push({ price, size });
  }
  return out;
}

const descending = (a: BidLevel, b: BidLevel) => b.price - a.price;
const ascending = (a: BidLevel, b: BidLevel) => a.price - b.price;

export function fromSnapshot(
  raw: { bids?: unknown; asks?: unknown; timestamp?: unknown },
  prev: AssetBook = EMPTY_BOOK,
): AssetBook {
  const bids = parseLevels(raw.bids).sort(descending);
  const asks = parseLevels(raw.asks).sort(ascending);
  const ts = Number(raw.timestamp);
  return {
    bids,
    asks,
    bestBid: bids[0]?.price ?? null,
    bestAsk: asks[0]?.price ?? null,
    lastTrade: prev.lastTrade,
    tsMs: Number.isFinite(ts) && ts > 0 ? ts : prev.tsMs,
  };
}

export interface PriceChange {
  price: unknown;
  size: unknown;
  side: unknown;
  best_bid?: unknown;
  best_ask?: unknown;
}

const posOrNull = (v: unknown): number | null => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
};

/**
 * WS `price_change` 的一条变化:`size` 按该档**新总量**写(Task 0 核验);
 * size 0 = 撤档。消息自带 best_bid/best_ask 优先于本地推算,且本地高于
 * best_bid 的买档一律视为陈旧丢弃 —— 撮合宁可少吃一档,不可吃到不存在的档。
 */
export function applyPriceChange(
  book: AssetBook,
  ch: PriceChange,
  tsMs: number,
): AssetBook {
  const price = Number(ch.price);
  const size = Number(ch.size);
  if (!Number.isFinite(price) || price <= 0) return book;
  if (!Number.isFinite(size) || size < 0) return book;
  const isBid = ch.side === "BUY";
  const kept = (isBid ? book.bids : book.asks).filter(
    (l) => Math.abs(l.price - price) > 1e-9,
  );
  const levels = size > 0 ? [...kept, { price, size }] : kept;
  levels.sort(isBid ? descending : ascending);
  let bids = isBid ? levels : book.bids;
  const asks = isBid ? book.asks : levels;
  // best_bid / best_ask:缺失(undefined / null / 空串 / 非数)→ 回退本地首档;
  // 显式给了 0(买盘为空)→ 买档整体清空;卖一不在 (0,1) 内(空卖盘哨兵)→ 卖档清空。
  const bb = bestLevel(ch.best_bid, "bid");
  const ba = bestLevel(ch.best_ask, "ask");
  if (bb.kind === "empty") bids = [];
  else if (bb.kind === "value") bids = bids.filter((l) => l.price <= bb.value + 1e-9);
  let asks2 = asks;
  if (ba.kind === "empty") asks2 = [];
  return {
    bids,
    asks: asks2,
    bestBid: bb.kind === "value" ? bb.value : bb.kind === "empty" ? null : (bids[0]?.price ?? null),
    bestAsk: ba.kind === "value" ? ba.value : ba.kind === "empty" ? null : (asks2[0]?.price ?? null),
    lastTrade: book.lastTrade,
    tsMs,
  };
}

type BestLevel = { kind: "missing" } | { kind: "empty" } | { kind: "value"; value: number };

/** 消息里的 best_bid / best_ask 三态:缺失、空侧(bid ≤ 0;ask ≤ 0 或 ≥ 1)、有效值。 */
function bestLevel(raw: unknown, side: "bid" | "ask"): BestLevel {
  if (raw == null || raw === "") return { kind: "missing" };
  const n = Number(raw);
  if (!Number.isFinite(n)) return { kind: "missing" };
  if (n <= 0) return { kind: "empty" };
  if (side === "ask" && n >= 1) return { kind: "empty" };
  return { kind: "value", value: n };
}

export function applyLastTrade(
  book: AssetBook,
  price: unknown,
  tsMs: number,
): AssetBook {
  const p = posOrNull(price);
  if (p == null) return book;
  return { ...book, lastTrade: p, tsMs };
}
```

- [ ] **Step 4: 跑测试确认通过**

Run: `node node_modules/vitest/vitest.mjs run lib/updown/bookState.test.ts`
Expected: PASS（7 tests）

- [ ] **Step 5: 提交**

```bash
git add lib/updown/bookState.ts lib/updown/bookState.test.ts
git commit -m "feat: 涨跌模拟单盘口状态(快照重排 + price_change 增量 + 陈旧档丢弃)"
```

---

### Task 4: 卖出逐档撮合

**Files:**
- Create: `lib/updown/fill.ts`
- Test: `lib/updown/fill.test.ts`

**Interfaces:**
- Consumes: `takerFeeUsd`（`lib/fees.ts`）、`BidLevel`、`FeeInfo`
- Produces: `SellFill {sharesSold, proceeds, avgPrice, fee, levels, partial}`、`simulateBookSell(bids, shares, fee)`

- [ ] **Step 1: 写失败测试**

```ts
import { describe, expect, it } from "vitest";
import { simulateBookSell } from "./fill";

const FEE = {
  feesEnabled: true,
  schedule: { exponent: 1, rate: 0.07, takerOnly: true, rebateRate: 0.2 },
};

describe("simulateBookSell", () => {
  it("从买一向下逐档吃单:60 股吃 0.10×40 + 0.09×20,均价加权,费用逐档按 shares×rate×p(1−p)", () => {
    const f = simulateBookSell(
      [{ price: 0.1, size: 40 }, { price: 0.09, size: 100 }],
      60,
      FEE,
    );
    expect(f).not.toBeNull();
    expect(f!.sharesSold).toBe(60);
    expect(f!.proceeds).toBeCloseTo(4 + 1.8, 9);
    expect(f!.avgPrice).toBeCloseTo(5.8 / 60, 9);
    // 40×0.07×0.10×0.90 + 20×0.07×0.09×0.91
    expect(f!.fee).toBeCloseTo(0.252 + 0.11466, 9);
    expect(f!.levels).toBe(2);
    expect(f!.partial).toBe(false);
  });

  it("买盘不足 → 部分成交,partial=true,只卖得到的部分", () => {
    const f = simulateBookSell([{ price: 0.1, size: 15 }], 20, FEE);
    expect(f!.sharesSold).toBe(15);
    expect(f!.partial).toBe(true);
    expect(f!.proceeds).toBeCloseTo(1.5, 9);
  });

  it("不信来路顺序:升序给的买盘照样先吃最高价", () => {
    const f = simulateBookSell([{ price: 0.05, size: 100 }, { price: 0.1, size: 100 }], 20, FEE);
    expect(f!.avgPrice).toBeCloseTo(0.1, 9);
    expect(f!.levels).toBe(1);
  });

  it("费率关闭费为 0;费率未知费为 null(不是 0)", () => {
    expect(simulateBookSell([{ price: 0.1, size: 100 }], 20, { feesEnabled: false, schedule: null })!.fee).toBe(0);
    expect(simulateBookSell([{ price: 0.1, size: 100 }], 20, { feesEnabled: true, schedule: null })!.fee).toBeNull();
  });

  it("空簿或非正股数 → null", () => {
    expect(simulateBookSell([], 20, FEE)).toBeNull();
    expect(simulateBookSell([{ price: 0.1, size: 1 }], 0, FEE)).toBeNull();
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node node_modules/vitest/vitest.mjs run lib/updown/fill.test.ts`
Expected: FAIL

- [ ] **Step 3: 实现**

```ts
import { takerFeeUsd } from "../fees";
import type { BidLevel, FeeInfo } from "./types";

export interface SellFill {
  sharesSold: number;
  proceeds: number;
  avgPrice: number;
  /** null = 至少一档的费率无法计价(lib/fees 的 null 语义:未知不是 0)。 */
  fee: number | null;
  levels: number;
  partial: boolean;
}

/**
 * 模拟市价卖出 shares 股:从最高买价逐档向下吃,每档最多吃该档挂单量。
 * 镜像 lib/orderBook.simulateBookBuy(那边按美元吃卖盘,这边按股数吃买盘)。
 * 费用逐档计:卖方是吃单方,fee = 股数 × rate × p × (1−p)(lib/fees 闭式)。
 */
export function simulateBookSell(
  bids: BidLevel[],
  shares: number,
  fee: FeeInfo,
): SellFill | null {
  if (!(shares > 0) || bids.length === 0) return null;
  const sorted = [...bids].sort((a, b) => b.price - a.price);
  let remaining = shares;
  let sold = 0;
  let proceeds = 0;
  let levels = 0;
  let feeTotal: number | null = 0;
  for (const lv of sorted) {
    if (remaining <= 1e-9) break;
    const take = Math.min(remaining, lv.size);
    if (take <= 0) continue;
    sold += take;
    proceeds += take * lv.price;
    remaining -= take;
    levels++;
    if (feeTotal != null) {
      const f = takerFeeUsd({
        sizeUsd: take * lv.price,
        price: lv.price,
        feesEnabled: fee.feesEnabled,
        schedule: fee.schedule,
      });
      feeTotal = f == null ? null : feeTotal + f;
    }
  }
  if (sold <= 0) return null;
  return {
    sharesSold: sold,
    proceeds,
    avgPrice: proceeds / sold,
    fee: feeTotal,
    levels,
    partial: remaining > 1e-9,
  };
}
```

- [ ] **Step 4: 跑测试确认通过**

Run: `node node_modules/vitest/vitest.mjs run lib/updown/fill.test.ts`
Expected: PASS（5 tests）

- [ ] **Step 5: 提交**

```bash
git add lib/updown/fill.ts lib/updown/fill.test.ts
git commit -m "feat: 涨跌模拟单卖出逐档撮合与逐档费用"
```

---

### Task 5: 一轮的状态机与结算

**Files:**
- Create: `lib/updown/cycle.ts`
- Test: `lib/updown/cycle.test.ts`

**Interfaces:**
- Consumes: `AssetBook`、`simulateBookSell`、`Variant`、`FeeInfo`、`Fill`、`Trigger`、`Scenario`、`Side`
- Produces: `EARLY_TRIGGER_MS`、`CycleConfig {variant, notional, execDelayMs, windowStartMs, windowEndMs, fee}`、`SideState`、`CycleState`、`openCycle(cfg)`、`applyUpdate(state, side, book, tsMs) → {state, fill}`、`closeCycle(state, tsMs) → {state, fills}`、`triggersOf(state)`、`fillsOf(state)`、`SettleInput {shares, notional, fills, triggers, windowStartMs}`、`CycleResult`、`settleFromFills(input, winner)`

- [ ] **Step 1: 写失败测试**

```ts
import { describe, expect, it } from "vitest";
import type { AssetBook } from "./bookState";
import {
  applyUpdate,
  closeCycle,
  fillsOf,
  openCycle,
  settleFromFills,
  triggersOf,
  type CycleConfig,
} from "./cycle";
import type { Variant } from "./types";

const FEE = {
  feesEnabled: true,
  schedule: { exponent: 1, rate: 0.07, takerOnly: true, rebateRate: 0.2 },
};
const KEEP: Variant = { code: "stop10_keep", stopPrice: 0.1, policy: "keep", primary: true };
const CANCEL: Variant = { code: "stop10_cancel", stopPrice: 0.1, policy: "cancel", primary: false };
const T0 = 1_800_000_000_000;
const cfg = (over: Partial<CycleConfig> = {}): CycleConfig => ({
  variant: KEEP,
  notional: 20,
  execDelayMs: 0,
  windowStartMs: T0,
  windowEndMs: T0 + 300_000,
  fee: FEE,
  ...over,
});
const book = (bestBid: number, opts: { size?: number; lastTrade?: number } = {}): AssetBook => {
  const size = opts.size ?? 500;
  const second = Math.max(0.01, Math.round((bestBid - 0.01) * 100) / 100);
  return {
    bids: [{ price: bestBid, size }, { price: second, size }],
    asks: [{ price: bestBid + 0.01, size }],
    bestBid,
    bestAsk: bestBid + 0.01,
    lastTrade: opts.lastTrade ?? bestBid,
    tsMs: 0,
  };
};

describe("cycle 状态机", () => {
  it("只认买一:最新成交 0.05 但买一 0.11 不触发;买一 0.10 触发(严格 ≤)", () => {
    const s0 = openCycle(cfg());
    const r1 = applyUpdate(s0, "down", book(0.11, { lastTrade: 0.05 }), T0 + 60_000);
    expect(triggersOf(r1.state)).toEqual([]);
    const r2 = applyUpdate(r1.state, "down", book(0.1), T0 + 61_000);
    expect(triggersOf(r2.state)).toEqual([{ side: "down", tsMs: T0 + 61_000 }]);
  });

  it("延迟 0:触发即按阶梯成交 20 股 @0.10,费 0.126,滑点 0,记录触发/执行买一与深度", () => {
    const r = applyUpdate(openCycle(cfg()), "down", book(0.1, { size: 798.4 }), T0 + 61_000);
    expect(r.fill).toMatchObject({
      side: "down",
      trigger_ts_ms: T0 + 61_000,
      trigger_bid: 0.1,
      exec_ts_ms: T0 + 61_000,
      exec_bid: 0.1,
      shares_sold: 20,
      levels: 1,
      partial: false,
      depth_at_bid: 798.4,
    });
    expect(r.fill!.avg_price).toBeCloseTo(0.1, 9);
    expect(r.fill!.fee).toBeCloseTo(20 * 0.07 * 0.1 * 0.9, 9);
    expect(r.fill!.slippage_usd).toBeCloseTo(0, 9);
    expect(r.fill!.spread).toBeCloseTo(0.01, 9);
    expect(r.state.down.armed).toBe(false);
    expect(r.state.up.armed).toBe(true);
  });

  it("延迟 250ms:触发时不成交,250ms 内的更新也不成交,之后第一条更新按当时阶梯成交(崩盘中更差)", () => {
    const s0 = openCycle(cfg({ execDelayMs: 250 }));
    const r1 = applyUpdate(s0, "down", book(0.1), T0 + 100_000);
    expect(r1.fill).toBeNull();
    expect(triggersOf(r1.state)).toHaveLength(1);
    const r2 = applyUpdate(r1.state, "down", book(0.08), T0 + 100_100);
    expect(r2.fill).toBeNull();
    const r3 = applyUpdate(r2.state, "down", book(0.06), T0 + 100_300);
    expect(r3.fill).toMatchObject({ trigger_bid: 0.1, exec_bid: 0.06, exec_ts_ms: T0 + 100_300 });
    expect(r3.fill!.avg_price).toBeCloseTo(0.06, 9);
    expect(r3.fill!.slippage_usd).toBeCloseTo((0.1 - 0.06) * 20, 9);
    // 成交后再来更新:不再触发、不再成交
    const r4 = applyUpdate(r3.state, "down", book(0.01), T0 + 101_000);
    expect(r4.fill).toBeNull();
    expect(fillsOf(r4.state)).toHaveLength(1);
  });

  it("窗口外的更新一律忽略(T0 之前、T1 及之后)", () => {
    const s0 = openCycle(cfg());
    expect(applyUpdate(s0, "down", book(0.05), T0 - 1).fill).toBeNull();
    expect(applyUpdate(s0, "down", book(0.05), T0 + 300_000).fill).toBeNull();
    expect(triggersOf(applyUpdate(s0, "up", book(0.05), T0 + 300_000).state)).toEqual([]);
  });

  it("keep:第一边成交后另一边仍可触发(两边都卖);cancel:另一边被撤销", () => {
    const keep1 = applyUpdate(openCycle(cfg()), "down", book(0.1), T0 + 10_000);
    const keep2 = applyUpdate(keep1.state, "up", book(0.1), T0 + 200_000);
    expect(keep2.fill?.side).toBe("up");
    expect(fillsOf(keep2.state)).toHaveLength(2);

    const c1 = applyUpdate(openCycle(cfg({ variant: CANCEL })), "down", book(0.1), T0 + 10_000);
    expect(c1.state.up.armed).toBe(false);
    const c2 = applyUpdate(c1.state, "up", book(0.1), T0 + 200_000);
    expect(c2.fill).toBeNull();
    expect(fillsOf(c2.state)).toHaveLength(1);
  });

  it("closeCycle:挂起未执行的触发按最后已知盘口成交;没有盘口就不卖;两边撤销", () => {
    const s0 = openCycle(cfg({ execDelayMs: 250 }));
    const r1 = applyUpdate(s0, "down", book(0.09), T0 + 299_900);
    const closed = closeCycle(r1.state, T0 + 300_000);
    expect(closed.fills).toHaveLength(1);
    expect(closed.fills[0]).toMatchObject({ side: "down", exec_ts_ms: T0 + 300_000 });
    expect(closed.state.up.armed).toBe(false);
    expect(closed.state.down.armed).toBe(false);

    const noBook = { ...book(0.09), bids: [] };
    const r2 = applyUpdate(s0, "down", noBook, T0 + 299_900);
    const closed2 = closeCycle(r2.state, T0 + 300_000);
    expect(closed2.fills).toHaveLength(0);
    expect(triggersOf(closed2.state)).toHaveLength(1);
  });
});

describe("settleFromFills($20 本金、止损 0.10、费率 0.07)", () => {
  const fillDown = {
    side: "down" as const, trigger_ts_ms: T0 + 200_000, trigger_bid: 0.1, exec_ts_ms: T0 + 200_000,
    exec_bid: 0.1, spread: 0.01, depth_at_bid: 500, shares_sold: 20, avg_price: 0.1, proceeds: 2,
    fee: 0.126, slippage_usd: 0, levels: 1, partial: false,
  };
  const fillUp = { ...fillDown, side: "up" as const, trigger_ts_ms: T0 + 250_000, exec_ts_ms: T0 + 250_000 };
  const base = { shares: 20, notional: 20, windowStartMs: T0 };

  it("loser_stopped:输方止损 +$2 毛利、净 +$1.874,赢方 20 股赎回 $20", () => {
    const r = settleFromFills({ ...base, fills: [fillDown], triggers: [{ side: "down", tsMs: T0 + 200_000 }] }, "up");
    expect(r.scenario).toBe("loser_stopped");
    expect(r.redeemUsd).toBe(20);
    expect(r.pnlGross).toBeCloseTo(2, 9);
    expect(r.pnlNet).toBeCloseTo(1.874, 9);
    expect(r.downSold).toBe(20);
    expect(r.flags).toEqual([]);
  });

  it("winner_stopped:止损打在赢方,持有的输方赎回 0,净 −$18.126", () => {
    const r = settleFromFills({ ...base, fills: [fillDown], triggers: [{ side: "down", tsMs: T0 + 200_000 }] }, "down");
    expect(r.scenario).toBe("winner_stopped");
    expect(r.redeemUsd).toBe(0);
    expect(r.pnlNet).toBeCloseTo(-18.126, 9);
  });

  it("both_stopped:两边各卖 20 股,净 −$16.252", () => {
    const r = settleFromFills(
      { ...base, fills: [fillDown, fillUp], triggers: [{ side: "down", tsMs: T0 + 200_000 }, { side: "up", tsMs: T0 + 250_000 }] },
      "up",
    );
    expect(r.scenario).toBe("both_stopped");
    expect(r.pnlGross).toBeCloseTo(-16, 9);
    expect(r.pnlNet).toBeCloseTo(-16.252, 9);
  });

  it("no_trigger:两边持有到结算,盈亏 0", () => {
    const r = settleFromFills({ ...base, fills: [], triggers: [] }, "down");
    expect(r.scenario).toBe("no_trigger");
    expect(r.pnlGross).toBe(0);
    expect(r.pnlNet).toBe(0);
    expect(r.redeemUsd).toBe(20);
  });

  it("标记:early_trigger(15 秒内)、partial、unfilled(触发但没成交);费未知 → pnlNet null", () => {
    const early = { ...fillDown, trigger_ts_ms: T0 + 5_000, partial: true, shares_sold: 10, proceeds: 1, fee: null };
    const r = settleFromFills(
      { ...base, fills: [early], triggers: [{ side: "down", tsMs: T0 + 5_000 }, { side: "up", tsMs: T0 + 290_000 }] },
      "up",
    );
    expect(r.flags.sort()).toEqual(["early_trigger", "partial", "unfilled"]);
    expect(r.feeUsd).toBeNull();
    expect(r.pnlNet).toBeNull();
    expect(r.pnlGross).toBeCloseTo(1 + 20 - 20, 9);
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node node_modules/vitest/vitest.mjs run lib/updown/cycle.test.ts`
Expected: FAIL

- [ ] **Step 3: 实现**

```ts
import type { AssetBook } from "./bookState";
import { simulateBookSell } from "./fill";
import type { FeeInfo, Fill, Scenario, Side, Trigger, Variant } from "./types";

/** 窗口开始 15 秒内触发 → early_trigger(开盘薄盘口可能是噪音,统计默认包含、页面可筛)。 */
export const EARLY_TRIGGER_MS = 15_000;

export interface CycleConfig {
  variant: Variant;
  notional: number;
  execDelayMs: number;
  windowStartMs: number;
  windowEndMs: number;
  fee: FeeInfo;
}

export interface SideState {
  armed: boolean;
  triggeredAtMs: number | null;
  triggerBid: number | null;
  fill: Fill | null;
  lastBook: AssetBook | null;
}

export interface CycleState {
  cfg: CycleConfig;
  /** 拆分:$N 换 N 股 Up + N 股 Down。 */
  shares: number;
  up: SideState;
  down: SideState;
  firstTrigger: Side | null;
}

const freshSide = (): SideState => ({
  armed: true,
  triggeredAtMs: null,
  triggerBid: null,
  fill: null,
  lastBook: null,
});

export function openCycle(cfg: CycleConfig): CycleState {
  return { cfg, shares: cfg.notional, up: freshSide(), down: freshSide(), firstTrigger: null };
}

const other = (s: Side): Side => (s === "up" ? "down" : "up");

/** 按 book 的买盘把该边剩余份额全部市价卖出;没有买盘就保持挂起(等下一条)。 */
function execute(state: CycleState, side: Side, book: AssetBook, tsMs: number): CycleState {
  const s = state[side];
  const sell = simulateBookSell(book.bids, state.shares, state.cfg.fee);
  if (!sell) return { ...state, [side]: { ...s, lastBook: book } };
  const fill: Fill = {
    side,
    trigger_ts_ms: s.triggeredAtMs ?? tsMs,
    trigger_bid: s.triggerBid ?? (book.bestBid ?? sell.avgPrice),
    exec_ts_ms: tsMs,
    exec_bid: book.bestBid,
    spread: book.bestAsk != null && book.bestBid != null ? book.bestAsk - book.bestBid : null,
    depth_at_bid:
      book.bestBid == null
        ? 0
        : (book.bids.find((l) => Math.abs(l.price - (book.bestBid as number)) < 1e-9)?.size ?? 0),
    shares_sold: sell.sharesSold,
    avg_price: sell.avgPrice,
    proceeds: sell.proceeds,
    fee: sell.fee,
    slippage_usd: (state.cfg.variant.stopPrice - sell.avgPrice) * sell.sharesSold,
    levels: sell.levels,
    partial: sell.partial,
  };
  return { ...state, [side]: { ...s, armed: false, fill, lastBook: book } };
}

export interface UpdateResult {
  state: CycleState;
  fill: Fill | null;
}

/**
 * 一条盘口更新进来。顺序:记最后盘口 → 已成交则忽略 → 未触发则看买一是否 ≤ 止损价
 * (严格 ≤,只看 bestBid)→ 触发后等 execDelayMs 再按当时阶梯成交。
 * 窗口外([T0, T1) 之外)的更新一律忽略:止损只在窗口内挂着。
 */
export function applyUpdate(
  state: CycleState,
  side: Side,
  book: AssetBook,
  tsMs: number,
): UpdateResult {
  const { windowStartMs, windowEndMs, execDelayMs, variant } = state.cfg;
  if (tsMs < windowStartMs || tsMs >= windowEndMs) return { state, fill: null };
  let next: CycleState = { ...state, [side]: { ...state[side], lastBook: book } };
  const s = next[side];
  if (s.fill) return { state: next, fill: null };
  if (s.triggeredAtMs == null) {
    if (!s.armed) return { state: next, fill: null };
    if (book.bestBid == null || book.bestBid > variant.stopPrice + 1e-9) {
      return { state: next, fill: null };
    }
    next = {
      ...next,
      [side]: { ...s, triggeredAtMs: tsMs, triggerBid: book.bestBid },
      firstTrigger: next.firstTrigger ?? side,
    };
    if (variant.policy === "cancel" && state.firstTrigger == null) {
      const o = other(side);
      next = { ...next, [o]: { ...next[o], armed: false } };
    }
    if (execDelayMs > 0) return { state: next, fill: null };
  }
  const t = next[side];
  if (tsMs < (t.triggeredAtMs as number) + execDelayMs) return { state: next, fill: null };
  const executed = execute(next, side, book, tsMs);
  return { state: executed, fill: executed[side].fill };
}

/** 窗口结束:挂起未执行的触发按最后已知盘口成交(无盘口则不卖),两边撤销。 */
export function closeCycle(state: CycleState, tsMs: number): { state: CycleState; fills: Fill[] } {
  let next = state;
  const fills: Fill[] = [];
  for (const side of ["up", "down"] as const) {
    const s = next[side];
    if (s.triggeredAtMs != null && !s.fill && s.lastBook) {
      const ex = execute(next, side, s.lastBook, tsMs);
      if (ex[side].fill) {
        next = ex;
        fills.push(ex[side].fill as Fill);
      }
    }
    next = { ...next, [side]: { ...next[side], armed: false } };
  }
  return { state: next, fills };
}

export function triggersOf(state: CycleState): Trigger[] {
  return (["up", "down"] as const)
    .filter((s) => state[s].triggeredAtMs != null)
    .map((s) => ({ side: s, tsMs: state[s].triggeredAtMs as number }))
    .sort((a, b) => a.tsMs - b.tsMs);
}

export function fillsOf(state: CycleState): Fill[] {
  return (["up", "down"] as const)
    .map((s) => state[s].fill)
    .filter((f): f is Fill => f != null)
    .sort((a, b) => a.exec_ts_ms - b.exec_ts_ms);
}

export interface SettleInput {
  shares: number;
  notional: number;
  fills: Fill[];
  triggers: Trigger[];
  windowStartMs: number;
}

export interface CycleResult {
  fills: Fill[];
  triggers: Trigger[];
  upSold: number;
  downSold: number;
  proceeds: number;
  feeUsd: number | null;
  slippageUsd: number;
  redeemUsd: number;
  pnlGross: number;
  pnlNet: number | null;
  scenario: Scenario;
  flags: string[];
}

/**
 * 结算:赢方剩余份额每股 $1,输方 $0。只依赖落库字段(fills/triggers/shares/notional),
 * 引擎重启后照样能从 updown_cycles 行结算,不依赖内存状态。
 */
export function settleFromFills(input: SettleInput, winner: Side): CycleResult {
  const sold = (side: Side) =>
    input.fills.filter((f) => f.side === side).reduce((a, f) => a + f.shares_sold, 0);
  const upSold = sold("up");
  const downSold = sold("down");
  const proceeds = input.fills.reduce((a, f) => a + f.proceeds, 0);
  const feeUsd = input.fills.reduce<number | null>(
    (a, f) => (a == null || f.fee == null ? null : a + f.fee),
    0,
  );
  const slippageUsd = input.fills.reduce((a, f) => a + f.slippage_usd, 0);
  const redeemUsd = Math.max(0, input.shares - (winner === "up" ? upSold : downSold));
  const pnlGross = proceeds + redeemUsd - input.notional;
  const pnlNet = feeUsd == null ? null : pnlGross - feeUsd;
  const t = input.triggers;
  const scenario: Scenario =
    t.length === 0
      ? "no_trigger"
      : t.length >= 2
        ? "both_stopped"
        : t[0].side === winner
          ? "winner_stopped"
          : "loser_stopped";
  const flags: string[] = [];
  if (t.some((x) => x.tsMs - input.windowStartMs < EARLY_TRIGGER_MS)) flags.push("early_trigger");
  if (input.fills.some((f) => f.partial)) flags.push("partial");
  if (t.length > input.fills.length) flags.push("unfilled");
  return {
    fills: input.fills,
    triggers: t,
    upSold,
    downSold,
    proceeds,
    feeUsd,
    slippageUsd,
    redeemUsd,
    pnlGross,
    pnlNet,
    scenario,
    flags,
  };
}
```

- [ ] **Step 4: 跑测试确认通过**

Run: `node node_modules/vitest/vitest.mjs run lib/updown/cycle.test.ts`
Expected: PASS（11 tests）

- [ ] **Step 5: 提交**

```bash
git add lib/updown/cycle.ts lib/updown/cycle.test.ts
git commit -m "feat: 涨跌模拟单一轮状态机(触发/延迟执行/撤销)与四种结局结算"
```

---

### Task 6: 每秒路径与阶梯快照

**Files:**
- Create: `lib/updown/path.ts`
- Test: `lib/updown/path.test.ts`

**Interfaces:**
- Consumes: `AssetBook`、`Side`
- Produces: `LADDER_BID_MAX = 0.3`、`LADDER_DEPTH = 5`、`toMills(p)`、`PathJson {v:1, t0, n, up: SidePath, down: SidePath, ladders: Ladder[]}`、`SidePath {bb, ba, lt: (number|null)[]}`、`Ladder {t, side, bids: [mills, size][]}`、`PathBuilder {push(side, book, tsMs), msgCount(), build()}`、`createPathBuilder(windowStart, durationSec)`

- [ ] **Step 1: 写失败测试**

```ts
import { describe, expect, it } from "vitest";
import { fromSnapshot } from "./bookState";
import { createPathBuilder, toMills } from "./path";

const T0 = 1_800_000_000;

describe("path builder", () => {
  it("每秒一格,同一秒后到的覆盖先到的,价格存 0.001 单位整数,缺数据为 null", () => {
    const b = createPathBuilder(T0, 300);
    b.push("up", fromSnapshot({ bids: [{ price: "0.505", size: "10" }], asks: [{ price: "0.51", size: "10" }] }), T0 * 1000 + 100);
    b.push("up", fromSnapshot({ bids: [{ price: "0.5", size: "10" }], asks: [{ price: "0.51", size: "10" }] }), T0 * 1000 + 900);
    const p = b.build();
    expect(p.v).toBe(1);
    expect(p.n).toBe(300);
    expect(p.up.bb[0]).toBe(500);
    expect(p.up.ba[0]).toBe(510);
    expect(p.up.lt[0]).toBeNull();
    expect(p.up.bb[1]).toBeNull();
    expect(p.down.bb.every((v) => v === null)).toBe(true);
    expect(b.msgCount()).toBe(2);
  });

  it("窗口外的秒被忽略;阶梯只在买一 ≤ 0.30 时记录、每边每秒最多一条、最多 5 档", () => {
    const b = createPathBuilder(T0, 300);
    b.push("down", fromSnapshot({ bids: [{ price: "0.5", size: "1" }], asks: [] }), (T0 - 1) * 1000);
    b.push("down", fromSnapshot({ bids: [{ price: "0.5", size: "1" }], asks: [] }), (T0 + 300) * 1000);
    const deep = fromSnapshot({
      bids: ["0.01", "0.02", "0.03", "0.04", "0.05", "0.06", "0.3"].map((price) => ({ price, size: "100" })),
      asks: [],
    });
    b.push("down", deep, (T0 + 280) * 1000 + 10);
    b.push("down", deep, (T0 + 280) * 1000 + 500);
    b.push("down", fromSnapshot({ bids: [{ price: "0.31", size: "9" }], asks: [] }), (T0 + 281) * 1000);
    const p = b.build();
    expect(p.ladders).toHaveLength(1);
    expect(p.ladders[0]).toEqual({
      t: T0 + 280,
      side: "down",
      bids: [[300, 100], [60, 100], [50, 100], [40, 100], [30, 100]],
    });
    expect(p.down.bb[281]).toBe(310);
  });

  it("toMills 四舍五入到 0.001", () => {
    expect(toMills(0.9995)).toBe(1000);
    expect(toMills(0.1)).toBe(100);
    expect(toMills(null)).toBeNull();
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node node_modules/vitest/vitest.mjs run lib/updown/path.test.ts`
Expected: FAIL

- [ ] **Step 3: 实现**

```ts
import type { AssetBook } from "./bookState";
import type { Side } from "./types";

/** 买一 ≤ 0.30 的秒才记阶梯:第二阶段最高止损价 0.20 + 余量,体积可控。 */
export const LADDER_BID_MAX = 0.3;
export const LADDER_DEPTH = 5;

export const toMills = (p: number | null): number | null =>
  p == null ? null : Math.round(p * 1000);

export interface SidePath {
  bb: (number | null)[];
  ba: (number | null)[];
  lt: (number | null)[];
}

export interface Ladder {
  t: number;
  side: Side;
  /** [价格(0.001 单位), 份额] 降序前 5 档。 */
  bids: [number, number][];
}

export interface PathJson {
  v: 1;
  t0: number;
  n: number;
  up: SidePath;
  down: SidePath;
  ladders: Ladder[];
}

export interface PathBuilder {
  push(side: Side, book: AssetBook, tsMs: number): void;
  msgCount(): number;
  build(): PathJson;
}

/**
 * 每秒一格的路径:同一秒内以最后一条为准(bb/ba/lt),阶梯以该秒**第一条**
 * 买一 ≤ 0.30 的盘口为准(一秒一条,够第二阶段 1 秒粒度近似重算)。
 */
export function createPathBuilder(windowStart: number, durationSec: number): PathBuilder {
  const mk = (): SidePath => ({
    bb: Array.from({ length: durationSec }, () => null),
    ba: Array.from({ length: durationSec }, () => null),
    lt: Array.from({ length: durationSec }, () => null),
  });
  const up = mk();
  const down = mk();
  const ladders: Ladder[] = [];
  const ladderSeen = new Set<string>();
  let msgs = 0;
  return {
    push(side, book, tsMs) {
      msgs++;
      const idx = Math.floor(tsMs / 1000) - windowStart;
      if (idx < 0 || idx >= durationSec) return;
      const p = side === "up" ? up : down;
      p.bb[idx] = toMills(book.bestBid);
      p.ba[idx] = toMills(book.bestAsk);
      p.lt[idx] = toMills(book.lastTrade);
      if (book.bestBid != null && book.bestBid <= LADDER_BID_MAX + 1e-9) {
        const key = `${side}:${idx}`;
        if (ladderSeen.has(key)) return;
        ladderSeen.add(key);
        ladders.push({
          t: windowStart + idx,
          side,
          bids: book.bids
            .slice(0, LADDER_DEPTH)
            .map((l) => [Math.round(l.price * 1000), Math.round(l.size * 100) / 100]),
        });
      }
    },
    msgCount: () => msgs,
    build: () => ({ v: 1, t0: windowStart, n: durationSec, up, down, ladders }),
  };
}
```

- [ ] **Step 4: 跑测试确认通过**

Run: `node node_modules/vitest/vitest.mjs run lib/updown/path.test.ts`
Expected: PASS（3 tests）

- [ ] **Step 5: 提交**

```bash
git add lib/updown/path.ts lib/updown/path.test.ts
git commit -m "feat: 涨跌模拟单每秒路径与 ≤0.30 阶梯快照"
```

---

### Task 7: 表结构与配置行

**Files:**
- Create: `lib/updown/schema.ts`、`lib/updown/settings.ts`
- Modify: `lib/db.ts:855-858`（在 `initializeNotificationsSchema(db);` 之后加 `initializeUpdownSchema(db);`，顶部加 import）
- Test: `lib/updown/schema.test.ts`、`lib/updown/settings.test.ts`

**Interfaces:**
- Consumes: `DB`
- Produces: `initializeUpdownSchema(db)`；`UpdownSettings {enabled, coins, notional: Record<Duration, number>, execDelayMs, publicVisible, showControlGroup, pathRetentionDays, cycleRetentionDays}`、`DEFAULT_UPDOWN_SETTINGS`、`UPDOWN_CONFIG_KEY = "updown_sim"`、`getUpdownSettings(db)`、`setUpdownSettings(db, s)`

- [ ] **Step 1: 写失败测试**

`lib/updown/schema.test.ts`：

```ts
import { describe, expect, it } from "vitest";
import { openDb } from "../db";

describe("updown schema", () => {
  it("openDb 建出四张表,重复 openDb 幂等", () => {
    const db = openDb(":memory:");
    const names = (
      db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'updown_%' ORDER BY name").all() as { name: string }[]
    ).map((r) => r.name);
    expect(names).toEqual(["updown_cycles", "updown_daily", "updown_markets", "updown_sessions"]);
    expect(() => openDb(":memory:")).not.toThrow();
    db.close();
  });

  it("updown_cycles 对 (condition_id, variant) 唯一", () => {
    const db = openDb(":memory:");
    const ins = db.prepare(
      "INSERT OR IGNORE INTO updown_cycles (condition_id, variant, coin, duration, window_start, notional, shares, created_at) VALUES ('c1','stop10_keep','btc','5m',0,20,20,0)",
    );
    expect(ins.run().changes).toBe(1);
    expect(ins.run().changes).toBe(0);
    db.close();
  });
});
```

`lib/updown/settings.test.ts`：

```ts
import { describe, expect, it } from "vitest";
import { openDb } from "../db";
import { DEFAULT_UPDOWN_SETTINGS, getUpdownSettings, setUpdownSettings } from "./settings";

describe("updown settings", () => {
  it("无配置行 → 默认:关、8 币、5m $20 / 15m $60、延迟 250ms、不公开、路径 14 天、轮 90 天", () => {
    const db = openDb(":memory:");
    expect(getUpdownSettings(db)).toEqual(DEFAULT_UPDOWN_SETTINGS);
    expect(DEFAULT_UPDOWN_SETTINGS).toMatchObject({
      enabled: false,
      coins: ["btc", "eth", "sol", "xrp", "doge", "bnb", "hype", "zec"],
      notional: { "5m": 20, "15m": 60 },
      execDelayMs: 250,
      publicVisible: false,
      showControlGroup: false,
      pathRetentionDays: 14,
      cycleRetentionDays: 90,
    });
    db.close();
  });

  it("写入归一化:币种小写去重去空,坏字段逐个回默认,只有真变更才写 config_history", () => {
    const db = openDb(":memory:");
    setUpdownSettings(db, {
      ...DEFAULT_UPDOWN_SETTINGS,
      enabled: true,
      coins: ["BTC", " eth ", "btc", "", "sol"],
      notional: { "5m": 25, "15m": Number.NaN },
      execDelayMs: 99_999,
    });
    const s = getUpdownSettings(db);
    expect(s.enabled).toBe(true);
    expect(s.coins).toEqual(["btc", "eth", "sol"]);
    expect(s.notional).toEqual({ "5m": 25, "15m": 60 });
    expect(s.execDelayMs).toBe(250);
    const hist = () => (db.prepare("SELECT COUNT(*) AS n FROM config_history WHERE key='updown_sim'").get() as { n: number }).n;
    expect(hist()).toBe(1);
    setUpdownSettings(db, s);
    expect(hist()).toBe(1);
    db.close();
  });

  it("损坏的 JSON → 默认值不抛", () => {
    const db = openDb(":memory:");
    db.prepare("INSERT INTO config (key, value) VALUES ('updown_sim', '{bad')").run();
    expect(getUpdownSettings(db)).toEqual(DEFAULT_UPDOWN_SETTINGS);
    db.close();
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node node_modules/vitest/vitest.mjs run lib/updown/schema.test.ts lib/updown/settings.test.ts`
Expected: FAIL

- [ ] **Step 3: 实现**

`lib/updown/schema.ts`：

```ts
import type { DB } from "../db";

/** 幂等建表。设计 §7。全部 NOT NULL 计数列带 DEFAULT 0,便于日汇总用 upsert 局部写。 */
export function initializeUpdownSchema(db: DB): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS updown_markets (
      condition_id TEXT PRIMARY KEY, slug TEXT NOT NULL UNIQUE, coin TEXT NOT NULL, duration TEXT NOT NULL,
      window_start INTEGER NOT NULL, window_end INTEGER NOT NULL, up_token TEXT NOT NULL, down_token TEXT NOT NULL,
      fees_enabled INTEGER NOT NULL DEFAULT 0, fee_json TEXT, status TEXT NOT NULL DEFAULT 'upcoming',
      winner INTEGER, downtime_sec REAL NOT NULL DEFAULT 0, msg_count INTEGER NOT NULL DEFAULT 0,
      path_json TEXT, resolved_at INTEGER, discovered_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_updown_markets_status ON updown_markets(status, window_end);
    CREATE INDEX IF NOT EXISTS idx_updown_markets_type ON updown_markets(coin, duration, window_start);
    CREATE TABLE IF NOT EXISTS updown_cycles (
      id INTEGER PRIMARY KEY AUTOINCREMENT, condition_id TEXT NOT NULL, variant TEXT NOT NULL,
      coin TEXT NOT NULL, duration TEXT NOT NULL, window_start INTEGER NOT NULL,
      notional REAL NOT NULL, shares REAL NOT NULL, status TEXT NOT NULL DEFAULT 'armed',
      fills_json TEXT NOT NULL DEFAULT '[]', triggers_json TEXT NOT NULL DEFAULT '[]',
      up_sold REAL NOT NULL DEFAULT 0, down_sold REAL NOT NULL DEFAULT 0, proceeds REAL NOT NULL DEFAULT 0,
      fee_usd REAL, fee_known INTEGER NOT NULL DEFAULT 1, slippage_usd REAL NOT NULL DEFAULT 0,
      redeem_usd REAL, pnl_gross REAL, pnl_net REAL, scenario TEXT, flags_json TEXT NOT NULL DEFAULT '[]',
      void_reason TEXT, created_at INTEGER NOT NULL, settled_at INTEGER,
      UNIQUE(condition_id, variant)
    );
    CREATE INDEX IF NOT EXISTS idx_updown_cycles_type ON updown_cycles(variant, coin, duration, window_start);
    CREATE INDEX IF NOT EXISTS idx_updown_cycles_status ON updown_cycles(status);
    CREATE INDEX IF NOT EXISTS idx_updown_cycles_list ON updown_cycles(variant, status, window_start);
    CREATE TABLE IF NOT EXISTS updown_daily (
      day TEXT NOT NULL, variant TEXT NOT NULL, coin TEXT NOT NULL, duration TEXT NOT NULL,
      n INTEGER NOT NULL DEFAULT 0, n_void INTEGER NOT NULL DEFAULT 0,
      n_no_trigger INTEGER NOT NULL DEFAULT 0, n_loser_stopped INTEGER NOT NULL DEFAULT 0,
      n_winner_stopped INTEGER NOT NULL DEFAULT 0, n_both_stopped INTEGER NOT NULL DEFAULT 0,
      n_fills INTEGER NOT NULL DEFAULT 0, n_fee_unknown INTEGER NOT NULL DEFAULT 0,
      n_unfilled_loss INTEGER NOT NULL DEFAULT 0,
      pnl_net_sum REAL NOT NULL DEFAULT 0, pnl_gross_sum REAL NOT NULL DEFAULT 0, fee_sum REAL NOT NULL DEFAULT 0,
      slippage_sum REAL NOT NULL DEFAULT 0, win_sum REAL NOT NULL DEFAULT 0, n_win INTEGER NOT NULL DEFAULT 0,
      loss_sum REAL NOT NULL DEFAULT 0, n_loss INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL,
      PRIMARY KEY(day, variant, coin, duration)
    );
    CREATE TABLE IF NOT EXISTS updown_sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT, window_start INTEGER NOT NULL, opened_at INTEGER NOT NULL,
      closed_at INTEGER, assets INTEGER NOT NULL, msgs INTEGER NOT NULL DEFAULT 0,
      reconnects INTEGER NOT NULL DEFAULT 0, downtime_ms INTEGER NOT NULL DEFAULT 0, error TEXT
    );
  `);
}
```

`lib/db.ts` 改动：顶部 `import { initializeUpdownSchema } from "./updown/schema";`，`initializeNotificationsSchema(db);` 之后加一行 `initializeUpdownSchema(db);`。

`lib/updown/settings.ts`：

```ts
import type { DB } from "../db";
import type { Duration } from "./types";

export interface UpdownSettings {
  enabled: boolean;
  coins: string[];
  notional: Record<Duration, number>;
  execDelayMs: number;
  publicVisible: boolean;
  showControlGroup: boolean;
  pathRetentionDays: number;
  cycleRetentionDays: number;
}

export const DEFAULT_UPDOWN_SETTINGS: UpdownSettings = {
  enabled: false,
  coins: ["btc", "eth", "sol", "xrp", "doge", "bnb", "hype", "zec"],
  notional: { "5m": 20, "15m": 60 },
  execDelayMs: 250,
  publicVisible: false,
  showControlGroup: false,
  pathRetentionDays: 14,
  cycleRetentionDays: 90,
};

export const UPDOWN_CONFIG_KEY = "updown_sim";

const COIN_RE = /^[a-z0-9]{2,10}$/;

function normalizeCoins(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [...DEFAULT_UPDOWN_SETTINGS.coins];
  const out: string[] = [];
  for (const v of raw) {
    if (typeof v !== "string") continue;
    const c = v.trim().toLowerCase();
    if (!COIN_RE.test(c) || out.includes(c)) continue;
    out.push(c);
  }
  return out.length > 0 ? out : [...DEFAULT_UPDOWN_SETTINGS.coins];
}

/** 只接受有限数字(JSON 里数值就是 number);null / "" / 布尔等一律回默认,不做 Number() 强转。 */
function num(raw: unknown, lo: number, hi: number, dflt: number, integer = false): number {
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw < lo || raw > hi) return dflt;
  return integer ? Math.round(raw) : raw;
}

function normalize(parsed: Record<string, unknown>): UpdownSettings {
  const d = DEFAULT_UPDOWN_SETTINGS;
  const notional = (parsed.notional ?? {}) as Record<string, unknown>;
  return {
    enabled: parsed.enabled === true,
    coins: normalizeCoins(parsed.coins),
    notional: {
      "5m": num(notional["5m"], 1, 10_000, d.notional["5m"]),
      "15m": num(notional["15m"], 1, 10_000, d.notional["15m"]),
    },
    execDelayMs: num(parsed.execDelayMs, 0, 5000, d.execDelayMs, true),
    publicVisible: parsed.publicVisible === true,
    showControlGroup: parsed.showControlGroup === true,
    pathRetentionDays: num(parsed.pathRetentionDays, 1, 365, d.pathRetentionDays, true),
    cycleRetentionDays: num(parsed.cycleRetentionDays, 1, 3650, d.cycleRetentionDays, true),
  };
}

export function getUpdownSettings(db: DB): UpdownSettings {
  const row = db.prepare("SELECT value FROM config WHERE key = ?").get(UPDOWN_CONFIG_KEY) as
    | { value: string | null }
    | undefined;
  if (!row?.value) return { ...DEFAULT_UPDOWN_SETTINGS, coins: [...DEFAULT_UPDOWN_SETTINGS.coins], notional: { ...DEFAULT_UPDOWN_SETTINGS.notional } };
  try {
    const parsed = JSON.parse(row.value) as unknown;
    if (!parsed || typeof parsed !== "object") throw new Error("not an object");
    return normalize(parsed as Record<string, unknown>);
  } catch {
    console.warn(`[updown] corrupt JSON for config '${UPDOWN_CONFIG_KEY}', using defaults`);
    return { ...DEFAULT_UPDOWN_SETTINGS, coins: [...DEFAULT_UPDOWN_SETTINGS.coins], notional: { ...DEFAULT_UPDOWN_SETTINGS.notional } };
  }
}

/** 与 followDisplaySettings 同款:归一化后落库,值没变不写审计。 */
export function setUpdownSettings(db: DB, s: UpdownSettings): void {
  const next = JSON.stringify(normalize(s as unknown as Record<string, unknown>));
  const prev = db.prepare("SELECT value FROM config WHERE key = ?").get(UPDOWN_CONFIG_KEY) as
    | { value: string | null }
    | undefined;
  if (prev?.value !== next) {
    db.prepare("INSERT INTO config_history (key, value, changed_at) VALUES (?, ?, ?)").run(
      UPDOWN_CONFIG_KEY,
      next,
      Math.floor(Date.now() / 1000),
    );
  }
  db.prepare("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)").run(UPDOWN_CONFIG_KEY, next);
}
```

- [ ] **Step 4: 跑测试确认通过（含 db 相关既有测试）**

Run: `node node_modules/vitest/vitest.mjs run lib/updown/schema.test.ts lib/updown/settings.test.ts lib/db.test.ts`
Expected: PASS

- [ ] **Step 5: 提交**

```bash
git add lib/updown/schema.ts lib/updown/settings.ts lib/db.ts lib/updown/schema.test.ts lib/updown/settings.test.ts
git commit -m "feat: 涨跌模拟单四张表与 updown_sim 配置行"
```

---

### Task 8: 写路径、统计与 API 视图

**Files:**
- Create: `lib/updown/store.ts`、`lib/updown/stats.ts`、`lib/updown/read.ts`
- Test: `lib/updown/store.test.ts`、`lib/updown/stats.test.ts`、`lib/updown/read.test.ts`

**Interfaces:**
- Consumes: `DB`、`parseFeeSchedule`、`wilsonInterval`（`lib/outcomeStats.ts`）、`CycleResult`、`DiscoveredMarket`、`Variant`、`Fill`、`Trigger`、`PathJson`、`UpdownSettings`
- Produces（store）: `UpdownMarketRow`、`UpdownCycleRow`、`utcDay(sec)`、`feeInfoOf(row)`、`upsertMarket(db, m, nowSec)`、`getMarket(db, cid)`、`getMarketBySlug(db, slug)`、`listMarketsByStatus(db, statuses)`、`marketsForWindow(db, windowStart5m)`、`setMarketLive(db, cid)`、`openCycles(db, row, variants, notional, nowSec)`、`listCyclesOf(db, cid, status?)`、`saveCycleProgress(db, cid, variant, fills, triggers)`、`endMarket(db, cid, {pathJson, msgCount, downtimeSec, nowSec, voidReason})`、`listSettleable(db, beforeSec)`、`settleMarket(db, cid, winner, results, nowSec) → number`、`markStuck(db, cid)`、`pruneRetention(db, nowSec, {path, cycle})`、`openSessionRow(db, {windowStart, openedAt, assets}) → id`、`closeSessionRow(db, id, {closedAt, msgs, reconnects, downtimeMs, error})`、`RecorderStatus`、`setRecorderStatus(db, s)`、`getRecorderStatus(db)`
- Produces（stats）: `DailyRow`、`CellStats`、`cellKey(variant, coin, duration)`、`aggregateCells(rows, by?)`、`equitySeries(rows)`、`breakevenReversal(avgWin, avgLoss)`
- Produces（read）: `UpdownQuery`、`parseUpdownQuery(params, {includeControlAllowed})`、`CycleView`、`rowToCycleView(row)`、`listCycles(db, q, sinceSec)`、`RecorderStatusView`、`UpdownView`、`buildUpdownView(db, q, settings, nowSec?)`、`CycleDetail`、`getCycleDetail(db, id)`

- [ ] **Step 1: 写失败测试**

`lib/updown/store.test.ts`：

```ts
import { describe, expect, it } from "vitest";
import { openDb } from "../db";
import type { CycleResult } from "./cycle";
import type { DiscoveredMarket } from "./discovery";
import * as store from "./store";
import { VARIANTS } from "./variants";

const T0 = 1_800_000_000;
const market = (over: Partial<DiscoveredMarket> = {}): DiscoveredMarket => ({
  conditionId: "0xc1",
  slug: "btc-updown-5m-1800000000",
  coin: "btc",
  duration: "5m",
  windowStart: T0,
  windowEnd: T0 + 300,
  upToken: "up1",
  downToken: "down1",
  feesEnabled: true,
  feeSchedule: { exponent: 1, rate: 0.07, takerOnly: true, rebateRate: 0.2 },
  ...over,
});
const result = (over: Partial<CycleResult> = {}): CycleResult => ({
  fills: [],
  triggers: [],
  upSold: 0,
  downSold: 20,
  proceeds: 2,
  feeUsd: 0.126,
  slippageUsd: 0,
  redeemUsd: 20,
  pnlGross: 2,
  pnlNet: 1.874,
  scenario: "loser_stopped",
  flags: [],
  ...over,
});

describe("updown store", () => {
  it("upsertMarket 幂等;feeInfoOf 还原费率;marketsForWindow 取与 5 分钟窗口相交的未结束市场", () => {
    const db = openDb(":memory:");
    expect(store.upsertMarket(db, market(), 1)).toBe(true);
    expect(store.upsertMarket(db, market(), 2)).toBe(false);
    store.upsertMarket(db, market({ conditionId: "0xc2", slug: "btc-updown-15m-1799999100", duration: "15m", windowStart: T0 - 900, windowEnd: T0, upToken: "up2", downToken: "down2" }), 1);
    store.upsertMarket(db, market({ conditionId: "0xc3", slug: "btc-updown-5m-1800000300", windowStart: T0 + 300, windowEnd: T0 + 600, upToken: "up3", downToken: "down3" }), 1);
    const row = store.getMarket(db, "0xc1")!;
    expect(row.status).toBe("upcoming");
    expect(store.feeInfoOf(row)).toEqual({ feesEnabled: true, schedule: { exponent: 1, rate: 0.07, takerOnly: true, rebateRate: 0.2 } });
    expect(store.marketsForWindow(db, T0).map((m) => m.condition_id)).toEqual(["0xc1"]);
    expect(store.marketsForWindow(db, T0 - 300).map((m) => m.condition_id)).toEqual(["0xc2"]);
    expect(store.getMarketBySlug(db, "btc-updown-5m-1800000300")?.condition_id).toBe("0xc3");
    db.close();
  });

  it("openCycles 幂等;saveCycleProgress 只写 armed 行;endMarket(void) 把轮标 void 并记日汇总 n_void", () => {
    const db = openDb(":memory:");
    store.upsertMarket(db, market(), 1);
    const row = store.getMarket(db, "0xc1")!;
    store.openCycles(db, row, VARIANTS, 20, T0);
    store.openCycles(db, row, VARIANTS, 20, T0);
    expect(store.listCyclesOf(db, "0xc1")).toHaveLength(1);
    store.setMarketLive(db, "0xc1");
    store.saveCycleProgress(db, "0xc1", "stop10_keep", [], [{ side: "down", tsMs: 1 }]);
    expect(JSON.parse(store.listCyclesOf(db, "0xc1")[0].triggers_json)).toEqual([{ side: "down", tsMs: 1 }]);
    store.endMarket(db, "0xc1", { pathJson: null, msgCount: 0, downtimeSec: 30, nowSec: T0 + 300, voidReason: "downtime" });
    expect(store.getMarket(db, "0xc1")!.status).toBe("ended");
    expect(store.listCyclesOf(db, "0xc1")[0]).toMatchObject({ status: "void", void_reason: "downtime" });
    const daily = db.prepare("SELECT n, n_void FROM updown_daily WHERE variant='stop10_keep'").get() as { n: number; n_void: number };
    expect(daily).toEqual({ n: 0, n_void: 1 });
    db.close();
  });

  it("settleMarket:ended 轮写结果、日汇总累加、市场记 winner;再跑一次不重复累加", () => {
    const db = openDb(":memory:");
    store.upsertMarket(db, market(), 1);
    const row = store.getMarket(db, "0xc1")!;
    store.openCycles(db, row, VARIANTS, 20, T0);
    store.setMarketLive(db, "0xc1");
    store.endMarket(db, "0xc1", { pathJson: '{"v":1}', msgCount: 9, downtimeSec: 0, nowSec: T0 + 300, voidReason: null });
    expect(store.listSettleable(db, T0 + 330).map((m) => m.condition_id)).toEqual(["0xc1"]);
    expect(store.listSettleable(db, T0 + 299)).toEqual([]);
    const n = store.settleMarket(db, "0xc1", "up", [{ variant: "stop10_keep", result: result() }], T0 + 400);
    expect(n).toBe(1);
    const c = store.listCyclesOf(db, "0xc1")[0];
    expect(c).toMatchObject({ status: "settled", scenario: "loser_stopped", down_sold: 20, redeem_usd: 20, fee_known: 1 });
    expect(c.pnl_net).toBeCloseTo(1.874, 9);
    expect(store.getMarket(db, "0xc1")).toMatchObject({ status: "settled", winner: 0, resolved_at: T0 + 400 });
    const daily = () => db.prepare("SELECT n, n_loser_stopped, pnl_net_sum, win_sum, n_win FROM updown_daily WHERE variant='stop10_keep'").get() as Record<string, number>;
    expect(daily()).toMatchObject({ n: 1, n_loser_stopped: 1, n_win: 1 });
    expect(daily().pnl_net_sum).toBeCloseTo(1.874, 9);
    expect(store.settleMarket(db, "0xc1", "up", [{ variant: "stop10_keep", result: result() }], T0 + 500)).toBe(0);
    expect(daily().n).toBe(1);
    db.close();
  });

  it("费未知的结果:pnl_net 为 null、fee_known=0,日汇总按毛利累加并计 n_fee_unknown", () => {
    const db = openDb(":memory:");
    store.upsertMarket(db, market(), 1);
    store.openCycles(db, store.getMarket(db, "0xc1")!, VARIANTS, 20, T0);
    store.endMarket(db, "0xc1", { pathJson: null, msgCount: 0, downtimeSec: 0, nowSec: T0 + 300, voidReason: null });
    store.settleMarket(db, "0xc1", "up", [{ variant: "stop10_keep", result: result({ feeUsd: null, pnlNet: null }) }], T0 + 400);
    const c = store.listCyclesOf(db, "0xc1")[0];
    expect(c.pnl_net).toBeNull();
    expect(c.fee_known).toBe(0);
    const d = db.prepare("SELECT pnl_net_sum, n_fee_unknown FROM updown_daily").get() as { pnl_net_sum: number; n_fee_unknown: number };
    expect(d).toEqual({ pnl_net_sum: 2, n_fee_unknown: 1 });
    db.close();
  });

  it("markStuck 只动 ended;pruneRetention 删路径与到期轮,日汇总不动", () => {
    const db = openDb(":memory:");
    store.upsertMarket(db, market(), 1);
    store.openCycles(db, store.getMarket(db, "0xc1")!, VARIANTS, 20, T0);
    store.endMarket(db, "0xc1", { pathJson: "{}", msgCount: 1, downtimeSec: 0, nowSec: T0 + 300, voidReason: null });
    store.markStuck(db, "0xc1");
    expect(store.getMarket(db, "0xc1")!.status).toBe("stuck");
    const r = store.pruneRetention(db, T0 + 300 + 15 * 86_400, { path: 14, cycle: 90 });
    expect(r).toMatchObject({ paths: 1, cycles: 0, markets: 0 });
    expect(store.getMarket(db, "0xc1")!.path_json).toBeNull();
    const r2 = store.pruneRetention(db, T0 + 300 + 91 * 86_400, { path: 14, cycle: 90 });
    expect(r2).toMatchObject({ cycles: 1, markets: 1 });
    db.close();
  });

  it("会话行与录制器状态往返", () => {
    const db = openDb(":memory:");
    const id = store.openSessionRow(db, { windowStart: T0, openedAt: T0 - 30, assets: 32 });
    store.closeSessionRow(db, id, { closedAt: T0 + 305, msgs: 1234, reconnects: 1, downtimeMs: 800, error: null });
    expect(db.prepare("SELECT msgs, reconnects, downtime_ms FROM updown_sessions WHERE id=?").get(id)).toEqual({ msgs: 1234, reconnects: 1, downtime_ms: 800 });
    expect(store.getRecorderStatus(db)).toBeNull();
    const s: store.RecorderStatus = { enabled: true, updatedAt: T0, lastTickSec: T0, sessions: [], liveMarkets: 16, pendingSettlement: 0, msgsPerSec: 123 };
    store.setRecorderStatus(db, s);
    expect(store.getRecorderStatus(db)).toEqual(s);
    db.close();
  });
});
```

`lib/updown/stats.test.ts`：

```ts
import { describe, expect, it } from "vitest";
import { aggregateCells, breakevenReversal, cellKey, equitySeries, type DailyRow } from "./stats";

const row = (over: Partial<DailyRow>): DailyRow => ({
  day: "2026-10-13", variant: "stop10_keep", coin: "btc", duration: "5m",
  n: 0, n_void: 0, n_no_trigger: 0, n_loser_stopped: 0, n_winner_stopped: 0, n_both_stopped: 0,
  n_fills: 0, n_fee_unknown: 0, n_unfilled_loss: 0, pnl_net_sum: 0, pnl_gross_sum: 0, fee_sum: 0, slippage_sum: 0,
  win_sum: 0, n_win: 0, loss_sum: 0, n_loss: 0, ...over,
});

describe("updown stats", () => {
  it("格子聚合:触发率、反转率(含 Wilson 区间)、均值、盈亏平衡", () => {
    const rows = [
      row({ n: 10, n_void: 1, n_no_trigger: 2, n_loser_stopped: 7, n_winner_stopped: 1, n_fills: 8, pnl_net_sum: 7 * 1.874 - 18.126, win_sum: 7 * 1.874, n_win: 7, loss_sum: -18.126, n_loss: 1, slippage_sum: 0.4, fee_sum: 1.0 }),
      row({ day: "2026-10-14", n: 5, n_loser_stopped: 5, n_fills: 5, pnl_net_sum: 5 * 1.874, win_sum: 5 * 1.874, n_win: 5 }),
    ];
    const [c] = aggregateCells(rows);
    expect(c.key).toBe(cellKey("stop10_keep", "btc", "5m"));
    expect(c.n).toBe(15);
    expect(c.nVoid).toBe(1);
    expect(c.nTrigger).toBe(13);
    expect(c.triggerRate).toBeCloseTo(13 / 15, 9);
    expect(c.reversals).toBe(1);
    expect(c.reversalRate).toBeCloseTo(1 / 13, 9);
    expect(c.reversalLo).toBeGreaterThanOrEqual(0);
    expect(c.reversalHi).toBeLessThanOrEqual(1);
    expect(c.avgPnl).toBeCloseTo((12 * 1.874 - 18.126) / 15, 9);
    expect(c.avgSlippage).toBeCloseTo(0.4 / 13, 9);
    expect(c.avgWin).toBeCloseTo(1.874, 9);
    expect(c.avgLoss).toBeCloseTo(18.126, 9);
    expect(c.breakeven).toBeCloseTo(1.874 / (1.874 + 18.126), 9);
  });

  it("未成交的反转轮不计反转:winner_stopped=2 其中 1 轮 unfilled → reversals=1", () => {
    const [c] = aggregateCells([row({ n: 4, n_loser_stopped: 2, n_winner_stopped: 2, n_unfilled_loss: 1, n_fills: 3 })]);
    expect(c.nTrigger).toBe(4);
    expect(c.reversals).toBe(1);
    expect(c.nUnfilledLoss).toBe(1);
    expect(c.reversalRate).toBeCloseTo(0.25, 9);
  });

  it("按变体汇总把 16 个市场类型折成一行;空样本的率为 null", () => {
    const rows = [row({ n: 1, n_loser_stopped: 1 }), row({ coin: "eth", duration: "15m", n: 2, n_no_trigger: 2 })];
    const byVariant = aggregateCells(rows, "variant");
    expect(byVariant).toHaveLength(1);
    expect(byVariant[0]).toMatchObject({ coin: null, duration: null, n: 3, nTrigger: 1 });
    const empty = aggregateCells([row({ n: 0 })])[0];
    expect(empty.triggerRate).toBeNull();
    expect(empty.reversalRate).toBeNull();
    expect(empty.breakeven).toBeNull();
  });

  it("净值曲线按日累计", () => {
    const m = equitySeries([
      row({ day: "2026-10-14", pnl_net_sum: -3 }),
      row({ day: "2026-10-13", pnl_net_sum: 5 }),
      row({ coin: "eth", day: "2026-10-13", pnl_net_sum: 1 }),
    ]);
    expect(m.get(cellKey("stop10_keep", "btc", "5m"))).toEqual([
      { day: "2026-10-13", cum: 5 },
      { day: "2026-10-14", cum: 2 },
    ]);
    expect(m.get(cellKey("stop10_keep", "eth", "5m"))).toEqual([{ day: "2026-10-13", cum: 1 }]);
  });

  it("breakevenReversal:缺一边或非正 → null", () => {
    expect(breakevenReversal(1.874, 18.126)).toBeCloseTo(0.0937, 4);
    expect(breakevenReversal(null, 18)).toBeNull();
    expect(breakevenReversal(0, 18)).toBeNull();
  });
});
```

`lib/updown/read.test.ts`：

```ts
import { describe, expect, it } from "vitest";
import { openDb } from "../db";
import { buildUpdownView, getCycleDetail, parseUpdownQuery } from "./read";
import { DEFAULT_UPDOWN_SETTINGS } from "./settings";
import * as store from "./store";
import { VARIANTS } from "./variants";

const T0 = 1_800_000_000;

function seed(db: ReturnType<typeof openDb>) {
  store.upsertMarket(db, {
    conditionId: "0xc1", slug: "btc-updown-5m-1800000000", coin: "btc", duration: "5m",
    windowStart: T0, windowEnd: T0 + 300, upToken: "u", downToken: "d", feesEnabled: true,
    feeSchedule: { exponent: 1, rate: 0.07, takerOnly: true, rebateRate: 0.2 },
  }, T0 - 100);
  store.openCycles(db, store.getMarket(db, "0xc1")!, VARIANTS, 20, T0);
  store.endMarket(db, "0xc1", { pathJson: JSON.stringify({ v: 1, t0: T0, n: 300, up: { bb: [], ba: [], lt: [] }, down: { bb: [], ba: [], lt: [] }, ladders: [] }), msgCount: 3, downtimeSec: 0, nowSec: T0 + 300, voidReason: null });
  const fill = { side: "down" as const, trigger_ts_ms: (T0 + 200) * 1000, trigger_bid: 0.1, exec_ts_ms: (T0 + 200) * 1000, exec_bid: 0.1, spread: 0.01, depth_at_bid: 500, shares_sold: 20, avg_price: 0.1, proceeds: 2, fee: 0.126, slippage_usd: 0, levels: 1, partial: false };
  store.settleMarket(db, "0xc1", "up", [{ variant: "stop10_keep", result: { fills: [fill], triggers: [{ side: "down", tsMs: (T0 + 200) * 1000 }], upSold: 0, downSold: 20, proceeds: 2, feeUsd: 0.126, slippageUsd: 0, redeemUsd: 20, pnlGross: 2, pnlNet: 1.874, scenario: "loser_stopped", flags: [] } }], T0 + 400);
}

describe("parseUpdownQuery", () => {
  it("默认值与上限;对照组只有允许时才能打开", () => {
    const q = parseUpdownQuery(new URLSearchParams(""), { includeControlAllowed: false });
    expect(q).toMatchObject({ variant: "stop10_keep", coin: null, duration: null, scenario: null, flag: null, status: "settled", days: 30, page: 1, pageSize: 50, includeControl: false });
    const q2 = parseUpdownQuery(new URLSearchParams("variant=stop10_keep&coin=ETH&duration=15m&scenario=both_stopped&flag=partial&status=void&days=999&page=0&pageSize=9999&control=1"), { includeControlAllowed: true });
    expect(q2).toMatchObject({ coin: "eth", duration: "15m", scenario: "both_stopped", flag: "partial", status: "void", days: 365, page: 1, pageSize: 200, includeControl: true });
    expect(parseUpdownQuery(new URLSearchParams("control=1&duration=7m&scenario=nope"), { includeControlAllowed: false })).toMatchObject({ includeControl: false, duration: null, scenario: null });
  });
});

describe("buildUpdownView / getCycleDetail", () => {
  it("把日汇总、曲线、分页轮明细与录制器状态拼成一份视图", () => {
    const db = openDb(":memory:");
    seed(db);
    const view = buildUpdownView(db, parseUpdownQuery(new URLSearchParams(""), { includeControlAllowed: false }), DEFAULT_UPDOWN_SETTINGS, T0 + 500);
    expect(view.cells.find((c) => c.coin === "btc" && c.duration === "5m")).toMatchObject({ n: 1, nTrigger: 1, reversals: 0 });
    expect(view.totals[0]).toMatchObject({ variant: "stop10_keep", n: 1 });
    expect(view.curves["stop10_keep|btc|5m"]).toEqual([{ day: "2027-01-15", cum: 1.874 }]);
    expect(view.cycles.total).toBe(1);
    expect(view.cycles.rows[0]).toMatchObject({ slug: "btc-updown-5m-1800000000", scenario: "loser_stopped", winner: "up", fills: [{ side: "down" }] });
    expect(view.recorder).toMatchObject({ enabled: false, pendingSettlement: 0, stuck: 0 });
    expect(view.summary).toMatchObject({ markets: 1, settledCycles: 1, voidCycles: 0 });
    expect(view.notional).toEqual({ "5m": 20, "15m": 60 });
    const detail = getCycleDetail(db, view.cycles.rows[0].id)!;
    expect(detail.path?.v).toBe(1);
    expect(detail.market).toMatchObject({ slug: "btc-updown-5m-1800000000", winner: "up", msgCount: 3 });
    expect(getCycleDetail(db, 999)).toBeNull();
    db.close();
  });
});
```

（`T0 = 1_800_000_000` 对应 2027-01-15 UTC，日键由此而来。）

- [ ] **Step 2: 跑测试确认失败**

Run: `node node_modules/vitest/vitest.mjs run lib/updown/store.test.ts lib/updown/stats.test.ts lib/updown/read.test.ts`
Expected: FAIL

- [ ] **Step 3: 实现 `lib/updown/store.ts`**

```ts
import type { DB } from "../db";
import { parseFeeSchedule } from "../fees";
import type { CycleResult } from "./cycle";
import type { DiscoveredMarket } from "./discovery";
import type {
  CycleStatus,
  Duration,
  FeeInfo,
  Fill,
  MarketStatus,
  Side,
  Trigger,
  Variant,
} from "./types";

export interface UpdownMarketRow {
  condition_id: string;
  slug: string;
  coin: string;
  duration: Duration;
  window_start: number;
  window_end: number;
  up_token: string;
  down_token: string;
  fees_enabled: number;
  fee_json: string | null;
  status: MarketStatus;
  winner: number | null;
  downtime_sec: number;
  msg_count: number;
  path_json: string | null;
  resolved_at: number | null;
  discovered_at: number;
}

export interface UpdownCycleRow {
  id: number;
  condition_id: string;
  variant: string;
  coin: string;
  duration: Duration;
  window_start: number;
  notional: number;
  shares: number;
  status: CycleStatus;
  fills_json: string;
  triggers_json: string;
  up_sold: number;
  down_sold: number;
  proceeds: number;
  fee_usd: number | null;
  fee_known: number;
  slippage_usd: number;
  redeem_usd: number | null;
  pnl_gross: number | null;
  pnl_net: number | null;
  scenario: string | null;
  flags_json: string;
  void_reason: string | null;
  created_at: number;
  settled_at: number | null;
}

export const utcDay = (sec: number): string =>
  new Date(sec * 1000).toISOString().slice(0, 10);

export function feeInfoOf(
  row: Pick<UpdownMarketRow, "fees_enabled" | "fee_json">,
): FeeInfo {
  let schedule = null;
  if (row.fee_json) {
    try {
      schedule = parseFeeSchedule(JSON.parse(row.fee_json));
    } catch {
      schedule = null;
    }
  }
  return { feesEnabled: row.fees_enabled === 1, schedule };
}

export function upsertMarket(db: DB, m: DiscoveredMarket, nowSec: number): boolean {
  const r = db
    .prepare(
      `INSERT OR IGNORE INTO updown_markets
         (condition_id, slug, coin, duration, window_start, window_end, up_token, down_token,
          fees_enabled, fee_json, status, discovered_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,'upcoming',?)`,
    )
    .run(
      m.conditionId,
      m.slug,
      m.coin,
      m.duration,
      m.windowStart,
      m.windowEnd,
      m.upToken,
      m.downToken,
      m.feesEnabled ? 1 : 0,
      m.feeSchedule ? JSON.stringify(m.feeSchedule) : null,
      nowSec,
    );
  return r.changes === 1;
}

export function getMarket(db: DB, conditionId: string): UpdownMarketRow | null {
  return (
    (db.prepare("SELECT * FROM updown_markets WHERE condition_id = ?").get(conditionId) as
      | UpdownMarketRow
      | undefined) ?? null
  );
}

export function getMarketBySlug(db: DB, slug: string): UpdownMarketRow | null {
  return (
    (db.prepare("SELECT * FROM updown_markets WHERE slug = ?").get(slug) as
      | UpdownMarketRow
      | undefined) ?? null
  );
}

export function listMarketsByStatus(db: DB, statuses: MarketStatus[]): UpdownMarketRow[] {
  if (statuses.length === 0) return [];
  const q = statuses.map(() => "?").join(",");
  return db
    .prepare(`SELECT * FROM updown_markets WHERE status IN (${q}) ORDER BY window_start`)
    .all(...statuses) as UpdownMarketRow[];
}

/** 与 [windowStart, windowStart+300) 相交、尚未结束的市场 —— 一条 5 分钟连接要订阅的 token 来源。 */
export function marketsForWindow(db: DB, windowStart: number): UpdownMarketRow[] {
  return db
    .prepare(
      `SELECT * FROM updown_markets
        WHERE window_start < ? AND window_end > ? AND status IN ('upcoming','live')
        ORDER BY window_start`,
    )
    .all(windowStart + 300, windowStart) as UpdownMarketRow[];
}

export function setMarketLive(db: DB, conditionId: string): void {
  db.prepare("UPDATE updown_markets SET status='live' WHERE condition_id = ? AND status='upcoming'").run(
    conditionId,
  );
}

export function openCycles(
  db: DB,
  m: UpdownMarketRow,
  variants: readonly Variant[],
  notional: number,
  nowSec: number,
): void {
  const ins = db.prepare(
    `INSERT OR IGNORE INTO updown_cycles
       (condition_id, variant, coin, duration, window_start, notional, shares, status, created_at)
     VALUES (?,?,?,?,?,?,?,'armed',?)`,
  );
  db.transaction(() => {
    for (const v of variants) {
      ins.run(m.condition_id, v.code, m.coin, m.duration, m.window_start, notional, notional, nowSec);
    }
  })();
}

export function listCyclesOf(db: DB, conditionId: string, status?: CycleStatus): UpdownCycleRow[] {
  return status
    ? (db
        .prepare("SELECT * FROM updown_cycles WHERE condition_id = ? AND status = ? ORDER BY variant")
        .all(conditionId, status) as UpdownCycleRow[])
    : (db
        .prepare("SELECT * FROM updown_cycles WHERE condition_id = ? ORDER BY variant")
        .all(conditionId) as UpdownCycleRow[]);
}

/** 触发/成交发生即落库(崩溃最多丢几秒);只写还在挂着的轮。 */
export function saveCycleProgress(
  db: DB,
  conditionId: string,
  variant: string,
  fills: Fill[],
  triggers: Trigger[],
): void {
  db.prepare(
    "UPDATE updown_cycles SET fills_json = ?, triggers_json = ? WHERE condition_id = ? AND variant = ? AND status = 'armed'",
  ).run(JSON.stringify(fills), JSON.stringify(triggers), conditionId, variant);
}

export interface EndMarketInput {
  pathJson: string | null;
  msgCount: number;
  downtimeSec: number;
  nowSec: number;
  /** 非 null = 整窗所有轮 void(断线 / 引擎重启 / 停用)。 */
  voidReason: string | null;
}

const VOID_DAILY = `
INSERT INTO updown_daily (day, variant, coin, duration, n_void, updated_at)
VALUES (?,?,?,?,1,?)
ON CONFLICT(day, variant, coin, duration) DO UPDATE SET n_void = n_void + 1, updated_at = excluded.updated_at`;

export function endMarket(db: DB, conditionId: string, p: EndMarketInput): void {
  const row = getMarket(db, conditionId);
  if (!row) return;
  db.transaction(() => {
    db.prepare(
      "UPDATE updown_markets SET status='ended', path_json = ?, msg_count = ?, downtime_sec = ? WHERE condition_id = ? AND status IN ('upcoming','live')",
    ).run(p.pathJson, p.msgCount, p.downtimeSec, conditionId);
    if (p.voidReason) {
      const vars = db
        .prepare("SELECT variant FROM updown_cycles WHERE condition_id = ? AND status = 'armed'")
        .all(conditionId) as { variant: string }[];
      db.prepare(
        "UPDATE updown_cycles SET status='void', void_reason = ? WHERE condition_id = ? AND status = 'armed'",
      ).run(p.voidReason, conditionId);
      const bump = db.prepare(VOID_DAILY);
      const day = utcDay(row.window_start);
      for (const v of vars) bump.run(day, v.variant, row.coin, row.duration, p.nowSec);
    } else {
      db.prepare("UPDATE updown_cycles SET status='ended' WHERE condition_id = ? AND status = 'armed'").run(
        conditionId,
      );
    }
  })();
}

/** 待结算 = 已结束且至少还有一轮 ended(全 void 的市场走 closeVoidMarket,不去问 gamma)。 */
export function listSettleable(db: DB, beforeSec: number): UpdownMarketRow[] {
  return db
    .prepare(
      `SELECT m.* FROM updown_markets m
        WHERE m.status = 'ended' AND m.window_end <= ?
          AND EXISTS (SELECT 1 FROM updown_cycles c WHERE c.condition_id = m.condition_id AND c.status = 'ended')
        ORDER BY m.window_end`,
    )
    .all(beforeSec) as UpdownMarketRow[];
}

/** 已结束但没有任何 ended 轮(全部 void)的市场:直接收档,不查 gamma、不会被判 stuck。 */
export function listVoidOnly(db: DB, beforeSec: number): UpdownMarketRow[] {
  return db
    .prepare(
      `SELECT m.* FROM updown_markets m
        WHERE m.status = 'ended' AND m.window_end <= ?
          AND NOT EXISTS (SELECT 1 FROM updown_cycles c WHERE c.condition_id = m.condition_id AND c.status = 'ended')
        ORDER BY m.window_end`,
    )
    .all(beforeSec) as UpdownMarketRow[];
}

export function closeVoidMarket(db: DB, conditionId: string, nowSec: number): boolean {
  return (
    db
      .prepare("UPDATE updown_markets SET status='settled', resolved_at = ? WHERE condition_id = ? AND status = 'ended'")
      .run(nowSec, conditionId).changes === 1
  );
}

const SETTLE_CYCLE = `
UPDATE updown_cycles SET status='settled', fills_json = @fills, triggers_json = @triggers,
  up_sold = @up_sold, down_sold = @down_sold, proceeds = @proceeds, fee_usd = @fee_usd, fee_known = @fee_known,
  slippage_usd = @slippage, redeem_usd = @redeem, pnl_gross = @pnl_gross, pnl_net = @pnl_net,
  scenario = @scenario, flags_json = @flags, settled_at = @now
WHERE condition_id = @cid AND variant = @variant AND status = 'ended'`;

const SETTLE_DAILY = `
INSERT INTO updown_daily (day, variant, coin, duration, n, n_no_trigger, n_loser_stopped, n_winner_stopped,
  n_both_stopped, n_fills, n_fee_unknown, n_unfilled_loss, pnl_net_sum, pnl_gross_sum, fee_sum, slippage_sum,
  win_sum, n_win, loss_sum, n_loss, updated_at)
VALUES (@day, @variant, @coin, @duration, 1, @no_trigger, @loser, @winner, @both, @fills, @fee_unknown,
  @unfilled_loss, @pnl_net, @pnl_gross, @fee, @slip, @win, @n_win, @loss, @n_loss, @now)
ON CONFLICT(day, variant, coin, duration) DO UPDATE SET
  n = n + 1,
  n_no_trigger = n_no_trigger + excluded.n_no_trigger,
  n_loser_stopped = n_loser_stopped + excluded.n_loser_stopped,
  n_winner_stopped = n_winner_stopped + excluded.n_winner_stopped,
  n_both_stopped = n_both_stopped + excluded.n_both_stopped,
  n_fills = n_fills + excluded.n_fills,
  n_fee_unknown = n_fee_unknown + excluded.n_fee_unknown,
  n_unfilled_loss = n_unfilled_loss + excluded.n_unfilled_loss,
  pnl_net_sum = pnl_net_sum + excluded.pnl_net_sum,
  pnl_gross_sum = pnl_gross_sum + excluded.pnl_gross_sum,
  fee_sum = fee_sum + excluded.fee_sum,
  slippage_sum = slippage_sum + excluded.slippage_sum,
  win_sum = win_sum + excluded.win_sum,
  n_win = n_win + excluded.n_win,
  loss_sum = loss_sum + excluded.loss_sum,
  n_loss = n_loss + excluded.n_loss,
  updated_at = excluded.updated_at`;

/**
 * 一次结清该市场全部 ended 轮。cycles 行 changes≠1 的(已结算 / void)跳过且不进日汇总
 * —— 重复调用不会把日汇总累加两次。返回实际结算的轮数。
 */
export function settleMarket(
  db: DB,
  conditionId: string,
  winner: Side,
  results: { variant: string; result: CycleResult }[],
  nowSec: number,
): number {
  const row = getMarket(db, conditionId);
  if (!row) return 0;
  const upd = db.prepare(SETTLE_CYCLE);
  const daily = db.prepare(SETTLE_DAILY);
  const day = utcDay(row.window_start);
  let settled = 0;
  db.transaction(() => {
    for (const { variant, result: r } of results) {
      const pnlForSums = r.pnlNet ?? r.pnlGross;
      const changed = upd.run({
        fills: JSON.stringify(r.fills),
        triggers: JSON.stringify(r.triggers),
        up_sold: r.upSold,
        down_sold: r.downSold,
        proceeds: r.proceeds,
        fee_usd: r.feeUsd,
        fee_known: r.feeUsd == null ? 0 : 1,
        slippage: r.slippageUsd,
        redeem: r.redeemUsd,
        pnl_gross: r.pnlGross,
        pnl_net: r.pnlNet,
        scenario: r.scenario,
        flags: JSON.stringify(r.flags),
        now: nowSec,
        cid: conditionId,
        variant,
      }).changes;
      if (changed !== 1) continue;
      settled++;
      // 经济口径按「赢方是否被卖出」而不是结局标签:赢方卖出 = 反转亏损(那些份额不再赎回);
      // 赢方未卖、输方卖出 = 盈利(哪怕标签是 both_stopped);都没卖 = 与持有到结算相同。
      const winnerSold = winner === "up" ? r.upSold : r.downSold;
      const loserSold = winner === "up" ? r.downSold : r.upSold;
      const isLoss = winnerSold > 0;
      const isWin = !isLoss && loserSold > 0;
      const lossScenario = r.scenario === "winner_stopped" || r.scenario === "both_stopped";
      daily.run({
        day,
        variant,
        coin: row.coin,
        duration: row.duration,
        // 三个结局计数按标签记(每轮恰落一格);经济口径只影响 win/loss 两组均值与 n_unfilled_loss。
        no_trigger: r.scenario === "no_trigger" ? 1 : 0,
        loser: r.scenario === "loser_stopped" ? 1 : 0,
        winner: r.scenario === "winner_stopped" ? 1 : 0,
        both: r.scenario === "both_stopped" ? 1 : 0,
        fills: r.fills.length,
        fee_unknown: r.feeUsd == null ? 1 : 0,
        // 亏损结局里赢方始终没成交的轮:盈亏与持有到结算(或盈利)相同,不能算进反转率。
        unfilled_loss: lossScenario && !isLoss ? 1 : 0,
        pnl_net: pnlForSums,
        pnl_gross: r.pnlGross,
        fee: r.feeUsd ?? 0,
        slip: r.slippageUsd,
        win: isWin ? pnlForSums : 0,
        n_win: isWin ? 1 : 0,
        loss: isLoss ? pnlForSums : 0,
        n_loss: isLoss ? 1 : 0,
        now: nowSec,
      });
    }
    db.prepare(
      "UPDATE updown_markets SET status='settled', winner = ?, resolved_at = ? WHERE condition_id = ? AND status IN ('ended','stuck')",
    ).run(winner === "up" ? 0 : 1, nowSec, conditionId);
  })();
  return settled;
}

export function markStuck(db: DB, conditionId: string): void {
  db.prepare("UPDATE updown_markets SET status='stuck' WHERE condition_id = ? AND status='ended'").run(
    conditionId,
  );
}

export function pruneRetention(
  db: DB,
  nowSec: number,
  days: { path: number; cycle: number },
): { paths: number; cycles: number; markets: number; sessions: number } {
  const pathBefore = nowSec - days.path * 86_400;
  const cycleBefore = nowSec - days.cycle * 86_400;
  const paths = db
    .prepare("UPDATE updown_markets SET path_json = NULL WHERE path_json IS NOT NULL AND window_end < ?")
    .run(pathBefore).changes;
  // 到期窗口的轮不论状态一起删(stuck 市场下永远 ended 的轮、从未挂起的 upcoming 市场都不能成为孤儿)。
  const cycles = db
    .prepare("DELETE FROM updown_cycles WHERE window_start < ?")
    .run(cycleBefore).changes;
  const markets = db
    .prepare("DELETE FROM updown_markets WHERE window_end < ?")
    .run(cycleBefore).changes;
  const sessions = db.prepare("DELETE FROM updown_sessions WHERE opened_at < ?").run(nowSec - 7 * 86_400)
    .changes;
  return { paths, cycles, markets, sessions };
}

export function openSessionRow(
  db: DB,
  p: { windowStart: number; openedAt: number; assets: number },
): number {
  return Number(
    db
      .prepare("INSERT INTO updown_sessions (window_start, opened_at, assets) VALUES (?,?,?)")
      .run(p.windowStart, p.openedAt, p.assets).lastInsertRowid,
  );
}

export function closeSessionRow(
  db: DB,
  id: number,
  p: { closedAt: number; msgs: number; reconnects: number; downtimeMs: number; error: string | null },
): void {
  db.prepare(
    "UPDATE updown_sessions SET closed_at = ?, msgs = ?, reconnects = ?, downtime_ms = ?, error = ? WHERE id = ?",
  ).run(p.closedAt, p.msgs, p.reconnects, Math.round(p.downtimeMs), p.error, id);
}

export interface RecorderStatus {
  enabled: boolean;
  updatedAt: number;
  lastTickSec: number;
  sessions: {
    windowStart: number;
    connected: boolean;
    msgs: number;
    reconnects: number;
    lastMsgMs: number | null;
  }[];
  liveMarkets: number;
  pendingSettlement: number;
  msgsPerSec: number;
  /** 发现层连续没找到市场的批次数(可选:旧状态行没有)。 */
  discoveryFailStreak?: number;
  /** 发现层停滞秒数(0 = 正常;可选)。 */
  discoveryStallSec?: number;
}

const STATUS_KEY = "updown_recorder_status";

/** 录制器实时状态走 config 表:页面只读库,不读进程内存(ARCHITECTURE「只在 SQLite 相遇」)。 */
export function setRecorderStatus(db: DB, s: RecorderStatus): void {
  db.prepare("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)").run(STATUS_KEY, JSON.stringify(s));
}

export function getRecorderStatus(db: DB): RecorderStatus | null {
  const row = db.prepare("SELECT value FROM config WHERE key = ?").get(STATUS_KEY) as
    | { value: string | null }
    | undefined;
  if (!row?.value) return null;
  try {
    return JSON.parse(row.value) as RecorderStatus;
  } catch {
    return null;
  }
}
```

- [ ] **Step 4: 实现 `lib/updown/stats.ts`**

```ts
import { wilsonInterval } from "../outcomeStats";
import type { Duration } from "./types";

/** updown_daily 一行(列名原样)。 */
export interface DailyRow {
  day: string;
  variant: string;
  coin: string;
  duration: Duration;
  n: number;
  n_void: number;
  n_no_trigger: number;
  n_loser_stopped: number;
  n_winner_stopped: number;
  n_both_stopped: number;
  n_fills: number;
  n_fee_unknown: number;
  /** 亏损结局(winner_stopped / both_stopped)里赢方始终未成交的轮数:不计反转、不进亏损均值。 */
  n_unfilled_loss: number;
  pnl_net_sum: number;
  pnl_gross_sum: number;
  fee_sum: number;
  slippage_sum: number;
  win_sum: number;
  n_win: number;
  loss_sum: number;
  n_loss: number;
}

export interface CellStats {
  key: string;
  variant: string;
  coin: string | null;
  duration: Duration | null;
  n: number;
  nVoid: number;
  nTrigger: number;
  /** = winner_stopped + both_stopped − 其中未成交的轮。 */
  reversals: number;
  nUnfilledLoss: number;
  triggerRate: number | null;
  reversalRate: number | null;
  reversalLo: number | null;
  reversalHi: number | null;
  pnlNet: number;
  pnlGross: number;
  fee: number;
  avgPnl: number | null;
  /** 每笔成交的平均滑点(美元)。 */
  avgSlippage: number | null;
  avgWin: number | null;
  /** 正数:平均一次反转亏多少。 */
  avgLoss: number | null;
  breakeven: number | null;
}

export const cellKey = (variant: string, coin: string | null, duration: Duration | null): string =>
  `${variant}|${coin ?? "*"}|${duration ?? "*"}`;

/** 盈亏平衡反转率 = 平均单次盈利 / (平均盈利 + 平均亏损);任一边缺失或非正 → null。 */
export function breakevenReversal(avgWin: number | null, avgLoss: number | null): number | null {
  if (avgWin == null || avgLoss == null || avgWin <= 0 || avgLoss <= 0) return null;
  return avgWin / (avgWin + avgLoss);
}

interface Acc {
  variant: string;
  coin: string | null;
  duration: Duration | null;
  n: number;
  nVoid: number;
  noTrigger: number;
  loser: number;
  winner: number;
  both: number;
  unfilledLoss: number;
  fills: number;
  pnlNet: number;
  pnlGross: number;
  fee: number;
  slip: number;
  win: number;
  nWin: number;
  loss: number;
  nLoss: number;
}

export function aggregateCells(rows: DailyRow[], by: "cell" | "variant" = "cell"): CellStats[] {
  const acc = new Map<string, Acc>();
  for (const r of rows) {
    const coin = by === "cell" ? r.coin : null;
    const duration = by === "cell" ? r.duration : null;
    const key = cellKey(r.variant, coin, duration);
    const a = acc.get(key) ?? {
      variant: r.variant, coin, duration, n: 0, nVoid: 0, noTrigger: 0, loser: 0, winner: 0, both: 0,
      unfilledLoss: 0, fills: 0, pnlNet: 0, pnlGross: 0, fee: 0, slip: 0, win: 0, nWin: 0, loss: 0, nLoss: 0,
    };
    a.n += r.n;
    a.nVoid += r.n_void;
    a.noTrigger += r.n_no_trigger;
    a.loser += r.n_loser_stopped;
    a.winner += r.n_winner_stopped;
    a.both += r.n_both_stopped;
    a.unfilledLoss += r.n_unfilled_loss;
    a.fills += r.n_fills;
    a.pnlNet += r.pnl_net_sum;
    a.pnlGross += r.pnl_gross_sum;
    a.fee += r.fee_sum;
    a.slip += r.slippage_sum;
    a.win += r.win_sum;
    a.nWin += r.n_win;
    a.loss += r.loss_sum;
    a.nLoss += r.n_loss;
    acc.set(key, a);
  }
  return [...acc.entries()].map(([key, a]) => {
    const nTrigger = a.n - a.noTrigger;
    const reversals = Math.max(0, a.winner + a.both - a.unfilledLoss);
    const ci = nTrigger > 0 ? wilsonInterval(reversals, nTrigger) : null;
    const avgWin = a.nWin > 0 ? a.win / a.nWin : null;
    const avgLoss = a.nLoss > 0 ? -a.loss / a.nLoss : null;
    return {
      key,
      variant: a.variant,
      coin: a.coin,
      duration: a.duration,
      n: a.n,
      nVoid: a.nVoid,
      nTrigger,
      reversals,
      nUnfilledLoss: a.unfilledLoss,
      triggerRate: a.n > 0 ? nTrigger / a.n : null,
      reversalRate: nTrigger > 0 ? reversals / nTrigger : null,
      reversalLo: ci?.lo ?? null,
      reversalHi: ci?.hi ?? null,
      pnlNet: a.pnlNet,
      pnlGross: a.pnlGross,
      fee: a.fee,
      avgPnl: a.n > 0 ? a.pnlNet / a.n : null,
      avgSlippage: a.fills > 0 ? a.slip / a.fills : null,
      avgWin,
      avgLoss,
      breakeven: breakevenReversal(avgWin, avgLoss),
    };
  });
}

/** 按日累计净盈亏,键 = cellKey(variant, coin, duration)。 */
export function equitySeries(rows: DailyRow[]): Map<string, { day: string; cum: number }[]> {
  const byKey = new Map<string, DailyRow[]>();
  for (const r of rows) {
    const k = cellKey(r.variant, r.coin, r.duration);
    byKey.set(k, [...(byKey.get(k) ?? []), r]);
  }
  const out = new Map<string, { day: string; cum: number }[]>();
  for (const [k, list] of byKey) {
    let cum = 0;
    out.set(
      k,
      [...list]
        .sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0))
        .map((r) => {
          cum += r.pnl_net_sum;
          return { day: r.day, cum };
        }),
    );
  }
  return out;
}
```

- [ ] **Step 5: 实现 `lib/updown/read.ts`**

```ts
import type { DB } from "../db";
import type { PathJson } from "./path";
import type { UpdownSettings } from "./settings";
import { aggregateCells, equitySeries, type CellStats, type DailyRow } from "./stats";
import { getRecorderStatus, utcDay, type UpdownCycleRow } from "./store";
import type { Duration, Fill, Scenario, Side, Trigger, Variant } from "./types";
import { VARIANTS } from "./variants";

export interface UpdownQuery {
  variant: string;
  coin: string | null;
  duration: Duration | null;
  scenario: Scenario | null;
  flag: string | null;
  status: "settled" | "void" | "all";
  days: number;
  page: number;
  pageSize: number;
  includeControl: boolean;
  /** 本次请求可见的变体码(主组,或主组 + 对照组);轮明细与日汇总都只在这个集合内取。 */
  allowedCodes: string[];
}

const SCENARIOS: Scenario[] = ["no_trigger", "loser_stopped", "winner_stopped", "both_stopped"];
const FLAGS = ["early_trigger", "partial", "unfilled"];

function intParam(v: string | null, dflt: number, lo: number, hi: number): number {
  // Number(null) === 0,缺参会被钳到下限;缺参 / 空串必须回默认。
  const n = v == null || v.trim() === "" ? Number.NaN : Number(v);
  if (!Number.isFinite(n)) return dflt;
  return Math.min(hi, Math.max(lo, Math.round(n)));
}

export function parseUpdownQuery(
  p: URLSearchParams,
  opts: { includeControlAllowed: boolean; variants?: readonly Variant[] },
): UpdownQuery {
  const pool = opts.variants ?? VARIANTS;
  const includeControl = opts.includeControlAllowed && p.get("control") === "1";
  const allowedCodes = pool.filter((v) => includeControl || v.primary).map((v) => v.code);
  const primary = pool.find((v) => v.primary)?.code ?? "stop10_keep";
  const variantRaw = p.get("variant") ?? primary;
  // 不在可见集合里的变体(对照组对未授权访客)一律回落到主变体,而不是原样放行。
  const variant = allowedCodes.includes(variantRaw) ? variantRaw : primary;
  const coinRaw = (p.get("coin") ?? "").trim().toLowerCase();
  const durRaw = p.get("duration");
  const scRaw = p.get("scenario");
  const flagRaw = p.get("flag");
  const stRaw = p.get("status");
  return {
    variant,
    coin: /^[a-z0-9]{2,10}$/.test(coinRaw) ? coinRaw : null,
    duration: durRaw === "5m" || durRaw === "15m" ? durRaw : null,
    scenario: SCENARIOS.includes(scRaw as Scenario) ? (scRaw as Scenario) : null,
    flag: flagRaw && FLAGS.includes(flagRaw) ? flagRaw : null,
    status: stRaw === "void" || stRaw === "all" ? stRaw : "settled",
    days: intParam(p.get("days"), 30, 1, 365),
    page: intParam(p.get("page"), 1, 1, 100_000),
    pageSize: intParam(p.get("pageSize"), 50, 1, 200),
    includeControl,
    allowedCodes,
  };
}

export interface CycleView {
  id: number;
  conditionId: string;
  slug: string;
  variant: string;
  coin: string;
  duration: Duration;
  windowStart: number;
  notional: number;
  shares: number;
  status: string;
  scenario: Scenario | null;
  flags: string[];
  fills: Fill[];
  triggers: Trigger[];
  proceeds: number;
  feeUsd: number | null;
  slippageUsd: number;
  redeemUsd: number | null;
  pnlGross: number | null;
  pnlNet: number | null;
  winner: Side | null;
  voidReason: string | null;
}

type JoinedCycleRow = UpdownCycleRow & { slug: string; winner: number | null };

function parseJson<T>(s: string, fallback: T): T {
  try {
    return JSON.parse(s) as T;
  } catch {
    return fallback;
  }
}

export function rowToCycleView(r: JoinedCycleRow): CycleView {
  return {
    id: r.id,
    conditionId: r.condition_id,
    slug: r.slug,
    variant: r.variant,
    coin: r.coin,
    duration: r.duration,
    windowStart: r.window_start,
    notional: r.notional,
    shares: r.shares,
    status: r.status,
    scenario: (r.scenario as Scenario | null) ?? null,
    flags: parseJson<string[]>(r.flags_json, []),
    fills: parseJson<Fill[]>(r.fills_json, []),
    triggers: parseJson<Trigger[]>(r.triggers_json, []),
    proceeds: r.proceeds,
    feeUsd: r.fee_usd,
    slippageUsd: r.slippage_usd,
    redeemUsd: r.redeem_usd,
    pnlGross: r.pnl_gross,
    pnlNet: r.pnl_net,
    winner: r.winner == null ? null : r.winner === 0 ? "up" : "down",
    voidReason: r.void_reason,
  };
}

export function listCycles(
  db: DB,
  q: UpdownQuery,
  sinceSec: number,
): { rows: CycleView[]; total: number } {
  const where: string[] = ["c.window_start >= ?", "c.variant = ?"];
  const args: (string | number)[] = [sinceSec, q.variant];
  // 兜底:哪怕 variant 被改成不可见的码,也只在可见集合内取。
  where.push(`c.variant IN (${q.allowedCodes.map(() => "?").join(",")})`);
  args.push(...q.allowedCodes);
  if (q.coin) {
    where.push("c.coin = ?");
    args.push(q.coin);
  }
  if (q.duration) {
    where.push("c.duration = ?");
    args.push(q.duration);
  }
  if (q.scenario) {
    where.push("c.scenario = ?");
    args.push(q.scenario);
  }
  if (q.flag) {
    where.push("c.flags_json LIKE ?");
    args.push(`%"${q.flag}"%`);
  }
  if (q.status === "settled") where.push("c.status = 'settled'");
  else if (q.status === "void") where.push("c.status = 'void'");
  else where.push("c.status IN ('settled','void')");
  const sql = `FROM updown_cycles c JOIN updown_markets m ON m.condition_id = c.condition_id WHERE ${where.join(" AND ")}`;
  const total = (db.prepare(`SELECT COUNT(*) AS n ${sql}`).get(...args) as { n: number }).n;
  const rows = db
    .prepare(`SELECT c.*, m.slug, m.winner ${sql} ORDER BY c.window_start DESC, c.variant, c.id DESC LIMIT ? OFFSET ?`)
    .all(...args, q.pageSize, (q.page - 1) * q.pageSize) as JoinedCycleRow[];
  return { rows: rows.map(rowToCycleView), total };
}

export interface RecorderStatusView {
  enabled: boolean;
  updatedAt: number | null;
  connected: number;
  liveMarkets: number;
  msgsPerSec: number | null;
  lastMsgAgeSec: number | null;
  pendingSettlement: number;
  stuck: number;
  /** 发现层连续找不到市场的批次数(诊断)。 */
  discoveryFailStreak: number;
  /** 发现层停滞秒数;≥ 600 时引擎已扣心跳,/api/health 将判红。 */
  discoveryStallSec: number;
}

export interface UpdownView {
  recorder: RecorderStatusView;
  summary: { markets: number; settledCycles: number; voidCycles: number; primary: CellStats | null };
  cells: CellStats[];
  totals: CellStats[];
  curves: Record<string, { day: string; cum: number }[]>;
  cycles: { rows: CycleView[]; total: number; page: number; pageSize: number };
  variants: Variant[];
  coins: string[];
  notional: Record<Duration, number>;
  query: UpdownQuery;
  generatedAt: number;
}

export function buildUpdownView(
  db: DB,
  q: UpdownQuery,
  settings: UpdownSettings,
  nowSec: number = Math.floor(Date.now() / 1000),
): UpdownView {
  const sinceSec = nowSec - q.days * 86_400;
  const codes = q.allowedCodes;
  const variants = VARIANTS.filter((v) => codes.includes(v.code));
  const placeholders = codes.map(() => "?").join(",");
  const daily = db
    .prepare(`SELECT * FROM updown_daily WHERE day >= ? AND variant IN (${placeholders}) ORDER BY day`)
    .all(utcDay(sinceSec), ...codes) as DailyRow[];
  const cells = aggregateCells(daily, "cell");
  const totals = aggregateCells(daily, "variant");
  const curves: Record<string, { day: string; cum: number }[]> = {};
  for (const [k, series] of equitySeries(daily.filter((r) => r.variant === q.variant))) curves[k] = series;
  const status = getRecorderStatus(db);
  const count = (sql: string, ...args: (string | number)[]) =>
    (db.prepare(sql).get(...args) as { n: number }).n;
  // 状态行可能来自旧版本引擎或损坏:缺 sessions 时按空处理,不让整个视图 500。
  const sessions = Array.isArray(status?.sessions) ? status.sessions : [];
  const lastMsgMs = sessions.reduce<number | null>(
    (m, s) => (s.lastMsgMs != null && (m == null || s.lastMsgMs > m) ? s.lastMsgMs : m),
    null,
  );
  const primaryTotals = totals.find((t) => t.variant === (variants.find((v) => v.primary)?.code ?? "stop10_keep")) ?? null;
  return {
    recorder: {
      enabled: status?.enabled ?? false,
      updatedAt: status?.updatedAt ?? null,
      connected: sessions.filter((s) => s.connected).length,
      liveMarkets: status?.liveMarkets ?? 0,
      msgsPerSec: status?.msgsPerSec ?? null,
      lastMsgAgeSec: lastMsgMs != null ? Math.max(0, nowSec - Math.floor(lastMsgMs / 1000)) : null,
      // 与 store.listSettleable 同一谓词:只数还要去问 gamma 的市场(全 void 的不算)。
      pendingSettlement: count(
        `SELECT COUNT(*) AS n FROM updown_markets m WHERE m.status = 'ended'
           AND EXISTS (SELECT 1 FROM updown_cycles c WHERE c.condition_id = m.condition_id AND c.status = 'ended')`,
      ),
      stuck: count("SELECT COUNT(*) AS n FROM updown_markets WHERE status = 'stuck'"),
      discoveryFailStreak: status?.discoveryFailStreak ?? 0,
      discoveryStallSec: status?.discoveryStallSec ?? 0,
    },
    // 汇总与矩阵同源(日汇总),口径一致:已记录窗口 = 主变体的 结算 + 剔除 轮数(每个市场恰一轮)。
    summary: {
      markets: primaryTotals ? primaryTotals.n + primaryTotals.nVoid : 0,
      settledCycles: totals.reduce((a, t) => a + t.n, 0),
      voidCycles: totals.reduce((a, t) => a + t.nVoid, 0),
      primary: primaryTotals,
    },
    cells,
    totals,
    curves,
    cycles: { ...listCycles(db, q, sinceSec), page: q.page, pageSize: q.pageSize },
    variants,
    coins: settings.coins,
    notional: settings.notional,
    query: q,
    generatedAt: nowSec,
  };
}

export interface CycleDetail {
  cycle: CycleView;
  market: {
    slug: string;
    coin: string;
    duration: Duration;
    windowStart: number;
    windowEnd: number;
    winner: Side | null;
    downtimeSec: number;
    msgCount: number;
  };
  path: PathJson | null;
}

/** allowedCodes 给了就只放行可见变体的轮(对照组对未授权访客 → null)。 */
export function getCycleDetail(db: DB, id: number, allowedCodes?: readonly string[]): CycleDetail | null {
  const r = db
    .prepare(
      `SELECT c.*, m.slug, m.winner, m.window_end, m.downtime_sec, m.msg_count, m.path_json
         FROM updown_cycles c JOIN updown_markets m ON m.condition_id = c.condition_id WHERE c.id = ?`,
    )
    .get(id) as
    | (JoinedCycleRow & { window_end: number; downtime_sec: number; msg_count: number; path_json: string | null })
    | undefined;
  if (!r) return null;
  if (allowedCodes && !allowedCodes.includes(r.variant)) return null;
  const cycle = rowToCycleView(r);
  return {
    cycle,
    market: {
      slug: r.slug,
      coin: r.coin,
      duration: r.duration,
      windowStart: r.window_start,
      windowEnd: r.window_end,
      winner: cycle.winner,
      downtimeSec: r.downtime_sec,
      msgCount: r.msg_count,
    },
    path: r.path_json ? parseJson<PathJson | null>(r.path_json, null) : null,
  };
}
```

- [ ] **Step 6: 跑测试确认通过**

Run: `node node_modules/vitest/vitest.mjs run lib/updown/store.test.ts lib/updown/stats.test.ts lib/updown/read.test.ts`
Expected: PASS（13 tests）

- [ ] **Step 7: 提交**

```bash
git add lib/updown/store.ts lib/updown/stats.ts lib/updown/read.ts lib/updown/store.test.ts lib/updown/stats.test.ts lib/updown/read.test.ts
git commit -m "feat: 涨跌模拟单写路径、日汇总统计与 API 视图"
```

---

### Task 9: WebSocket 录制会话

**Files:**
- Create: `lib/updown/recorder.ts`
- Test: `lib/updown/recorder.test.ts`

**Interfaces:**
- Consumes: `fromSnapshot` / `applyPriceChange` / `applyLastTrade` / `EMPTY_BOOK` / `AssetBook`
- Produces: `WsLike`、`WsFactory`、`MARKET_WS_URL`、`PRICE_CHANGE_PARSE_RE`、`SessionOpts {assets, onBook, factory?, nowMs?, pingIntervalMs?, deadAfterMs?, backoffMs?}`、`SessionStatus {connected, msgs, parsed, skipped, reconnects, errors, lastMsgMs, startedAtMs}`、`class RecorderSession { books; start(); stop(); status(); downtimeMsWithin(fromMs, toMs) }`

Task 0 已判定有 PONG；判死阈值取 15 秒（1.5 × ping 间隔，留 RTT 余量），实施期裁决。

- [ ] **Step 1: 写失败测试**

```ts
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AssetBook } from "./bookState";
import { PRICE_CHANGE_PARSE_RE, RecorderSession, type WsLike } from "./recorder";

class FakeWs implements WsLike {
  static all: FakeWs[] = [];
  sent: string[] = [];
  closed = false;
  onopen: ((ev: unknown) => void) | null = null;
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onerror: ((ev: unknown) => void) | null = null;
  onclose: ((ev: unknown) => void) | null = null;
  constructor(public url: string) {
    FakeWs.all.push(this);
  }
  send(d: string) {
    this.sent.push(d);
  }
  close() {
    if (this.closed) return;
    this.closed = true;
    this.onclose?.({});
  }
  open() {
    this.onopen?.({});
  }
  emit(data: string) {
    this.onmessage?.({ data });
  }
}

const BOOK = JSON.stringify({
  event_type: "book", asset_id: "A", market: "0xm", timestamp: "1000500",
  bids: [{ price: "0.01", size: "10" }, { price: "0.12", size: "5" }],
  asks: [{ price: "0.99", size: "1" }, { price: "0.13", size: "2" }],
});
const PC_HIGH = JSON.stringify({ event_type: "price_change", market: "0xm", timestamp: "1000600",
  price_changes: [{ asset_id: "A", price: "0.5", size: "9", side: "BUY", best_bid: "0.5", best_ask: "0.51" }] });
const PC_LOW = JSON.stringify({ event_type: "price_change", market: "0xm", timestamp: "1000700",
  price_changes: [{ asset_id: "A", price: "0.11", size: "3", side: "BUY", best_bid: "0.11", best_ask: "0.13" }] });
const LTP = JSON.stringify({ event_type: "last_trade_price", asset_id: "A", market: "0xm", price: "0.115", size: "1", side: "SELL", timestamp: "1000800" });

describe("RecorderSession", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    FakeWs.all = [];
  });
  afterEach(() => vi.useRealTimers());

  const make = (over: Partial<ConstructorParameters<typeof RecorderSession>[0]> = {}) => {
    const books: { id: string; book: AssetBook; tsMs: number }[] = [];
    const s = new RecorderSession({
      assets: ["A", "B"],
      onBook: (id, book, tsMs) => books.push({ id, book, tsMs }),
      factory: (url) => new FakeWs(url),
      backoffMs: [100, 200],
      ...over,
    });
    return { s, books };
  };

  it("open 后发订阅;book 全量解析并回调;price_change 买一 > 0.30 只计数不解析,≤ 0.30 解析;last_trade 回调", () => {
    const { s, books } = make();
    s.start();
    const ws = FakeWs.all[0];
    ws.open();
    expect(JSON.parse(ws.sent[0])).toEqual({ assets_ids: ["A", "B"], type: "market" });
    ws.emit(BOOK);
    expect(books).toHaveLength(1);
    expect(books[0].book.bids.map((l) => l.price)).toEqual([0.12, 0.01]);
    expect(books[0].tsMs).toBe(1000500);
    ws.emit(PC_HIGH);
    expect(books).toHaveLength(1);
    expect(s.status()).toMatchObject({ msgs: 2, parsed: 1, skipped: 1 });
    ws.emit(PC_LOW);
    expect(books).toHaveLength(2);
    expect(books[1].book.bestBid).toBe(0.11);
    expect(books[1].book.bids.map((l) => l.price)).toEqual([0.11, 0.01]);
    ws.emit(LTP);
    expect(books[2].book.lastTrade).toBe(0.115);
    expect(s.books.get("A")?.lastTrade).toBe(0.115);
    ws.emit("PONG");
    expect(s.status().msgs).toBe(5);
    s.stop();
  });

  it("预筛正则:0.30 及以下(含 0 / 0.3 / 0.300)匹配,0.31 以上不匹配,多资产消息任一命中即解析", () => {
    for (const bb of ["0", "0.01", "0.1", "0.2", "0.29", "0.3", "0.30", "0.300"]) {
      expect(PRICE_CHANGE_PARSE_RE.test(`"best_bid":"${bb}"`), bb).toBe(true);
    }
    for (const bb of ["0.31", "0.4", "0.5", "0.86", "0.999"]) {
      expect(PRICE_CHANGE_PARSE_RE.test(`"best_bid":"${bb}"`), bb).toBe(false);
    }
    expect(PRICE_CHANGE_PARSE_RE.test('{"best_bid":"0.86"},{"best_bid":"0.14"}')).toBe(true);
  });

  it("断线按退避重连并计数;downtimeMsWithin 把 start 之前与断线期间都算作未覆盖", () => {
    const { s } = make();
    vi.setSystemTime(1_000_000);
    s.start();
    const ws1 = FakeWs.all[0];
    vi.setSystemTime(1_000_300);
    ws1.open();
    vi.setSystemTime(1_002_000);
    ws1.close();
    expect(s.status().connected).toBe(false);
    expect(s.status().reconnects).toBe(1);
    vi.advanceTimersByTime(100);
    expect(FakeWs.all).toHaveLength(2);
    vi.setSystemTime(1_002_600);
    FakeWs.all[1].open();
    vi.setSystemTime(1_003_000);
    // 未覆盖:[999_000, 1_000_000) 未 start 1000ms + [1_000_000, 1_000_300) 连接中 300ms + [1_002_000, 1_002_600) 断线 600ms
    expect(s.downtimeMsWithin(999_000, 1_003_000)).toBe(1900);
    expect(s.downtimeMsWithin(1_000_300, 1_002_000)).toBe(0);
    s.stop();
  });

  it("每 10 秒发 PING;超过 deadAfterMs 没有任何消息就主动关连接触发重连", () => {
    const { s } = make();
    s.start();
    const ws = FakeWs.all[0];
    ws.open();
    ws.emit("PONG");
    vi.advanceTimersByTime(10_000);
    expect(ws.sent.filter((x) => x === "PING")).toHaveLength(1);
    expect(ws.closed).toBe(false);
    vi.advanceTimersByTime(10_000);
    expect(ws.closed).toBe(true);
    expect(s.status().reconnects).toBe(1);
    s.stop();
  });

  it("stop 后不再重连,工厂抛错也会退避重试", () => {
    const { s } = make();
    s.start();
    const ws = FakeWs.all[0];
    ws.open();
    s.stop();
    expect(ws.closed).toBe(true);
    vi.advanceTimersByTime(5000);
    expect(FakeWs.all).toHaveLength(1);

    let calls = 0;
    const t = new RecorderSession({
      assets: ["A"], onBook: () => {}, backoffMs: [50],
      factory: (url) => { calls++; if (calls === 1) throw new Error("ENOTFOUND"); return new FakeWs(url); },
    });
    t.start();
    expect(calls).toBe(1);
    vi.advanceTimersByTime(50);
    expect(calls).toBe(2);
    t.stop();
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node node_modules/vitest/vitest.mjs run lib/updown/recorder.test.ts`
Expected: FAIL

- [ ] **Step 3: 实现**

```ts
import {
  EMPTY_BOOK,
  applyLastTrade,
  applyPriceChange,
  fromSnapshot,
  type AssetBook,
  type PriceChange,
} from "./bookState";

// Polymarket 市场 WebSocket(2026-10-13 实测):订阅 {assets_ids, type:"market"},
// 事件 book(全量)/ price_change(逐档 + best_bid/best_ask)/ last_trade_price /
// tick_size_change。单个 BTC 5m 市场 25 秒 1.5 万条,所以 price_change 先做字符串
// 预筛:买一 > 0.30 的变化与止损无关(第二阶段最高止损价 0.20),只计数不解析。

export interface WsLike {
  send(data: string): void;
  close(): void;
  onopen: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onerror: ((ev: unknown) => void) | null;
  onclose: ((ev: unknown) => void) | null;
}

export type WsFactory = (url: string) => WsLike;

export const MARKET_WS_URL = "wss://ws-subscriptions-clob.polymarket.com/ws/market";

/** 允许多解析(0.31~0.39 不会命中,但 "0.3" 前缀的 0.3 / 0.30 / 0.300 命中),不允许少解析;"0"(买盘为空)必须命中。 */
export const PRICE_CHANGE_PARSE_RE = /"best_bid":"0(?:\.(?:[012]\d*|30*))?"/;

export interface SessionOpts {
  assets: string[];
  onBook: (assetId: string, book: AssetBook, tsMs: number) => void;
  factory?: WsFactory;
  nowMs?: () => number;
  pingIntervalMs?: number;
  deadAfterMs?: number;
  backoffMs?: number[];
}

export interface SessionStatus {
  connected: boolean;
  msgs: number;
  parsed: number;
  skipped: number;
  reconnects: number;
  errors: number;
  lastMsgMs: number | null;
  startedAtMs: number | null;
  /** 最近一次连接关闭的 code / reason(判死为 {code:null, reason:"silent"});服务端 1013「slow consumer」要靠它诊断。 */
  lastClose: { code: number | null; reason: string } | null;
}

const defaultFactory: WsFactory = (url) => new WebSocket(url) as unknown as WsLike;

export class RecorderSession {
  readonly books = new Map<string, AssetBook>();
  private ws: WsLike | null = null;
  private stopped = false;
  private connected = false;
  private attempt = 0;
  private msgs = 0;
  private parsed = 0;
  private skipped = 0;
  private reconnects = 0;
  private errors = 0;
  private lastMsgMs: number | null = null;
  /** 本条连接最近一次收到任何帧的时刻(open 时初始化):判死只看它,首帧之前同样可判死。 */
  private lastRxMs: number | null = null;
  private startedAtMs: number | null = null;
  private downSince: number | null = null;
  private lastClose: { code: number | null; reason: string } | null = null;
  private readonly downtime: { from: number; to: number }[] = [];
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly warned = new Set<string>();
  private readonly o: Required<SessionOpts>;

  constructor(opts: SessionOpts) {
    // 逐字段 ??:显式传 undefined 不得把默认值冲成 undefined(1ms 心跳 / 重连风暴)。
    this.o = {
      assets: opts.assets,
      onBook: opts.onBook,
      factory: opts.factory ?? defaultFactory,
      nowMs: opts.nowMs ?? (() => Date.now()),
      pingIntervalMs: opts.pingIntervalMs ?? 10_000,
      // 判死阈值 = 1.5 × ping 间隔:PONG 往返几百毫秒,10 秒阈值没有余量,RTT 抖动会制造假断线。
      deadAfterMs: opts.deadAfterMs ?? 15_000,
      backoffMs: opts.backoffMs && opts.backoffMs.length > 0 ? opts.backoffMs : [500, 1000, 2000, 4000, 8000],
    };
  }

  /** 幂等:第二次 start 不再开第二条连接。 */
  start(): void {
    if (this.startedAtMs != null) return;
    this.startedAtMs = this.o.nowMs();
    this.downSince = this.startedAtMs;
    this.connect();
  }

  stop(): void {
    this.stopped = true;
    this.clearTimers();
    const ws = this.ws;
    this.ws = null;
    this.detach(ws);
    try {
      ws?.close();
    } catch {
      /* 已关或未开,忽略 */
    }
    const at = this.silenceStart(this.o.nowMs());
    this.connected = false;
    this.markDown(at);
  }

  /** 断线起点:连接中且静默已超过判死阈值 → 回溯到最后一帧;否则就是现在。 */
  private silenceStart(now: number): number {
    return this.connected && this.lastRxMs != null && now - this.lastRxMs > this.o.deadAfterMs
      ? this.lastRxMs
      : now;
  }

  status(): SessionStatus {
    return {
      connected: this.connected,
      msgs: this.msgs,
      parsed: this.parsed,
      skipped: this.skipped,
      reconnects: this.reconnects,
      errors: this.errors,
      lastMsgMs: this.lastMsgMs,
      startedAtMs: this.startedAtMs,
      lastClose: this.lastClose ? { ...this.lastClose } : null,
    };
  }

  /** [fromMs, toMs) 内没有连接的毫秒数(含 start 之前、判死回溯到最后一帧的静默期)—— 轮 void 判定的依据。 */
  downtimeMsWithin(fromMs: number, toMs: number): number {
    const now = this.o.nowMs();
    const spans = [...this.downtime];
    if (this.startedAtMs == null) spans.push({ from: fromMs, to: toMs });
    else if (this.startedAtMs > fromMs) spans.push({ from: fromMs, to: this.startedAtMs });
    if (this.downSince != null) spans.push({ from: this.downSince, to: now });
    // 连接中但静默已超过判死阈值(判死那一拍还没到):这段同样不可信,临时计入。
    else if (this.silenceStart(now) !== now) spans.push({ from: this.lastRxMs as number, to: now });
    let sum = 0;
    for (const s of spans) sum += Math.max(0, Math.min(s.to, toMs) - Math.max(s.from, fromMs));
    return sum;
  }

  private connect(): void {
    if (this.stopped) return;
    let ws: WsLike;
    try {
      ws = this.o.factory(MARKET_WS_URL);
    } catch (e) {
      this.errors++;
      this.warnOnce("connect", `[updown] ws connect failed: ${errMsg(e)}`);
      this.scheduleReconnect();
      return;
    }
    this.ws = ws;
    // 每个回调都带身份守卫:被判死抛弃的旧 socket 迟到的事件不得碰新连接的状态。
    ws.onopen = () => {
      if (this.ws !== ws) return;
      const now = this.o.nowMs();
      const down = this.downSince != null ? now - this.downSince : 0;
      this.connected = true;
      this.attempt = 0;
      this.lastRxMs = now;
      this.markUp(now);
      console.log(`[updown] ws open assets=${this.o.assets.length} down=${down}ms reconnects=${this.reconnects}`);
      ws.send(JSON.stringify({ assets_ids: this.o.assets, type: "market" }));
      this.startPing();
    };
    ws.onmessage = (ev) => {
      if (this.ws !== ws) return;
      this.handle(ev.data);
    };
    ws.onerror = (ev) => {
      if (this.ws !== ws) return;
      this.errors++;
      const m = (ev as { message?: unknown } | null)?.message;
      console.warn(`[updown] ws error${typeof m === "string" && m ? ` ${m}` : ""}`);
    };
    ws.onclose = (ev) => {
      if (this.ws !== ws) return;
      const e = (ev ?? {}) as { code?: unknown; reason?: unknown };
      // 服务端关连接之前可能已静默多时:断线起点同样回溯。
      this.teardown(
        { code: typeof e.code === "number" ? e.code : null, reason: typeof e.reason === "string" ? e.reason : "" },
        this.silenceStart(this.o.nowMs()),
      );
    };
  }

  /** 连接失效的唯一收尾入口(onclose 与判死共用)。at = 断线起点(判死时回溯到最后一帧)。 */
  private teardown(close: { code: number | null; reason: string }, at: number): void {
    this.detach(this.ws);
    this.ws = null;
    this.connected = false;
    this.lastClose = close;
    this.clearTimers();
    this.markDown(at);
    if (this.stopped) return;
    this.reconnects++;
    console.warn(`[updown] ws closed code=${close.code ?? "-"} reason=${close.reason || "-"}, reconnect #${this.reconnects}`);
    this.scheduleReconnect();
  }

  private detach(ws: WsLike | null): void {
    if (!ws) return;
    ws.onopen = null;
    ws.onmessage = null;
    ws.onerror = null;
    ws.onclose = null;
  }

  private scheduleReconnect(): void {
    const delay = this.o.backoffMs[Math.min(this.attempt, this.o.backoffMs.length - 1)];
    this.attempt++;
    this.reconnectTimer = setTimeout(() => this.connect(), delay);
  }

  private startPing(): void {
    this.pingTimer = setInterval(() => {
      const now = this.o.nowMs();
      const ws = this.ws;
      if (!ws) return;
      if (this.lastRxMs != null && now - this.lastRxMs > this.o.deadAfterMs) {
        // 对端静默:不等 onclose(Node/undici 对不回应的对端不挂计时器,可能几十秒都不触发),
        // 就地接管:摘回调、收尾、重连,并把断线起点回溯到最后一帧 —— 静默期的盘口已不可信。
        const silentSince = this.lastRxMs;
        console.warn(`[updown] ws silent ${now - silentSince}ms, forcing reconnect`);
        this.teardown({ code: null, reason: "silent" }, silentSince);
        try {
          ws.close();
        } catch {
          /* 忽略 */
        }
        return;
      }
      try {
        ws.send("PING");
      } catch {
        this.errors++;
      }
    }, this.o.pingIntervalMs);
  }

  private clearTimers(): void {
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.pingTimer = null;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
  }

  private markDown(at: number): void {
    if (this.downSince == null) this.downSince = at;
  }

  private markUp(now: number): void {
    if (this.downSince != null) {
      this.downtime.push({ from: this.downSince, to: now });
      this.downSince = null;
    }
  }

  private warnOnce(key: string, line: string): void {
    if (this.warned.has(key)) return;
    this.warned.add(key);
    console.warn(line);
  }

  private handle(data: unknown): void {
    this.msgs++;
    const now = this.o.nowMs();
    // 超过判死阈值的静默在判死那一拍之前自愈:这段同样不可信,晚到的帧把缺口补记进断线区间。
    if (this.downSince == null && this.lastRxMs != null && now - this.lastRxMs > this.o.deadAfterMs) {
      this.downtime.push({ from: this.lastRxMs, to: now });
    }
    this.lastMsgMs = now;
    this.lastRxMs = now;
    const s = typeof data === "string" ? data : String(data);
    if (s === "PONG") return;
    if (s.includes('"event_type":"price_change"') && !PRICE_CHANGE_PARSE_RE.test(s)) {
      this.skipped++;
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(s);
    } catch {
      this.errors++;
      this.warnOnce("nonjson", `[updown] ws non-JSON frame: ${s.slice(0, 80)}`);
      return;
    }
    this.parsed++;
    try {
      for (const m of Array.isArray(parsed) ? parsed : [parsed]) {
        if (m && typeof m === "object") this.apply(m as Record<string, unknown>, now);
      }
    } catch (e) {
      // 盘口状态或 onBook(含落库)抛错不能杀死宿主进程(WS 监听器里的异常会变成未捕获异常):
      // 计数 + 去重告警,丢掉这一帧。
      this.errors++;
      this.warnOnce("apply", `[updown] ws message handling failed: ${errMsg(e)}`);
    }
  }

  private apply(m: Record<string, unknown>, now: number): void {
    const ts = Number(m.timestamp);
    const tsMs = Number.isFinite(ts) && ts > 0 ? ts : now;
    switch (m.event_type) {
      case "book": {
        const id = String(m.asset_id ?? "");
        if (!id) return;
        const book = fromSnapshot(
          m as { bids?: unknown; asks?: unknown; timestamp?: unknown },
          this.books.get(id) ?? EMPTY_BOOK,
        );
        this.books.set(id, book);
        this.o.onBook(id, book, tsMs);
        return;
      }
      case "price_change": {
        const changes = Array.isArray(m.price_changes) ? m.price_changes : [];
        for (const ch of changes as unknown[]) {
          if (!ch || typeof ch !== "object") continue;
          const c = ch as Record<string, unknown>;
          const id = String(c.asset_id ?? "");
          if (!id) continue;
          const book = applyPriceChange(this.books.get(id) ?? EMPTY_BOOK, c as unknown as PriceChange, tsMs);
          this.books.set(id, book);
          this.o.onBook(id, book, tsMs);
        }
        return;
      }
      case "last_trade_price": {
        const id = String(m.asset_id ?? "");
        if (!id) return;
        const book = applyLastTrade(this.books.get(id) ?? EMPTY_BOOK, m.price, tsMs);
        this.books.set(id, book);
        this.o.onBook(id, book, tsMs);
        return;
      }
      default:
        return;
    }
  }
}

const errMsg = (e: unknown): string => (e instanceof Error ? e.message : String(e));
```

- [ ] **Step 4: 跑测试确认通过**

Run: `node node_modules/vitest/vitest.mjs run lib/updown/recorder.test.ts`
Expected: PASS（5 tests）

- [ ] **Step 5: 提交**

```bash
git add lib/updown/recorder.ts lib/updown/recorder.test.ts
git commit -m "feat: 涨跌模拟单 WebSocket 录制会话(预筛/重连/判死/覆盖率)"
```

---

### Task 10: 循环体

**Files:**
- Create: `lib/updown/loop.ts`
- Test: `lib/updown/loop.test.ts`

**Interfaces:**
- Consumes: 前面全部模块、`getMarketMeta`（`lib/gamma.ts`）、`resolveSettlementExit`（`lib/settlementExit.ts`）
- Produces: `DOWNTIME_VOID_SEC = 2`、`SESSION_LEAD_SEC = 30`、`SESSION_LINGER_SEC = 30`、`SETTLE_GRACE_SEC = 30`、`STUCK_AFTER_SEC = 86400`、`ARM_LEAD_SEC = 25`、`END_GRACE_SEC = 15`、`DISCOVER_WAIT_MS = 3000`、`DISCOVER_AHEAD_WINDOWS = 2`、`SessionLike`、`RunnerDeps {discover?, getMeta?, createSession?, nowMs?}`、`TickSummary`、`UpdownRunner {tick(nowSec), shutdown(nowSec?)}`、`createUpdownRunner(db, deps?)`

- [ ] **Step 1: 写失败测试**

```ts
import { describe, expect, it } from "vitest";
import { openDb } from "../db";
import type { MarketMeta } from "../gamma";
import { fromSnapshot, type AssetBook } from "./bookState";
import type { DiscoveredMarket, DiscoveryTarget } from "./discovery";
import { createUpdownRunner, type SessionLike } from "./loop";
import type { SessionOpts, SessionStatus } from "./recorder";
import { DEFAULT_UPDOWN_SETTINGS, setUpdownSettings } from "./settings";
import * as store from "./store";
import { DURATION_SEC, slugFor } from "./slugs";

const T0 = 1_800_000_000; // 同时是 5m 与 15m 边界
const FEE = { exponent: 1, rate: 0.07, takerOnly: true, rebateRate: 0.2 };

class FakeSession implements SessionLike {
  static all: FakeSession[] = [];
  readonly books = new Map<string, AssetBook>();
  startedAtMs: number | null = null;
  stopped = false;
  msgs = 0;
  constructor(readonly opts: SessionOpts, private readonly nowMs: () => number) {
    FakeSession.all.push(this);
  }
  start() { this.startedAtMs = this.nowMs(); }
  stop() { this.stopped = true; }
  status(): SessionStatus {
    return { connected: this.startedAtMs != null && !this.stopped, msgs: this.msgs, parsed: this.msgs, skipped: 0, reconnects: 0, errors: 0, lastMsgMs: null, startedAtMs: this.startedAtMs, lastClose: null };
  }
  downtimeMsWithin(fromMs: number, toMs: number) {
    const start = this.startedAtMs ?? toMs;
    return Math.max(0, Math.min(toMs, start) - fromMs);
  }
  emit(assetId: string, book: AssetBook, tsMs: number) {
    this.msgs++;
    this.books.set(assetId, book);
    this.opts.onBook(assetId, book, tsMs);
  }
}

const fakeDiscover = async (targets: DiscoveryTarget[]) => ({
  found: targets.map<DiscoveredMarket>((t) => {
    const cid = `${t.coin}-${t.duration}-${t.windowStart}`;
    return {
      conditionId: cid, slug: slugFor(t.coin, t.duration, t.windowStart), coin: t.coin, duration: t.duration,
      windowStart: t.windowStart, windowEnd: t.windowStart + DURATION_SEC[t.duration],
      upToken: `${cid}-up`, downToken: `${cid}-down`, feesEnabled: true, feeSchedule: FEE,
    };
  }),
  missing: [],
});

const book = (bestBid: number): AssetBook =>
  fromSnapshot({ bids: [{ price: String(bestBid), size: "500" }, { price: "0.01", size: "9000" }], asks: [{ price: String(bestBid + 0.01), size: "500" }] });

function setup(enabled = true, opts: { metaNever?: boolean } = {}) {
  const db = openDb(":memory:");
  setUpdownSettings(db, { ...DEFAULT_UPDOWN_SETTINGS, enabled, coins: ["btc"], execDelayMs: 0 });
  let now = 0;
  const nowMs = () => now * 1000;
  let metaNow = 0;
  const getMeta = async (ids: string[]) => {
    const out: Record<string, MarketMeta> = {};
    if (opts.metaNever) return out; // 模拟 gamma 永远查不到终局
    for (const id of ids) {
      const m = store.getMarket(db, id)!;
      if (metaNow < m.window_end + 60) continue; // 结算前 gamma 查不到终局
      out[id] = {
        conditionId: id, volume24hr: null, liquidity: null, endDate: null, closed: true, category: "Crypto",
        outcomes: ["Up", "Down"], outcomePrices: [1, 0], clobTokenIds: [m.up_token, m.down_token],
        feesEnabled: true, feeType: "crypto_fees_v2", feeSchedule: FEE, umaDisputed: false, gameStartTime: null, eventStartTime: null,
      };
    }
    return out;
  };
  FakeSession.all = [];
  const runner = createUpdownRunner(db, {
    discover: fakeDiscover,
    getMeta,
    createSession: (o) => new FakeSession(o, nowMs),
    nowMs,
  });
  const tick = async (sec: number) => { now = sec; metaNow = sec; return runner.tick(sec); };
  return { db, runner, tick };
}

describe("createUpdownRunner", () => {
  it("停用时不开连接、不发现,状态写 enabled=false", async () => {
    const { db, tick } = setup(false);
    const s = await tick(T0 - 100);
    expect(s.enabled).toBe(false);
    expect(FakeSession.all).toHaveLength(0);
    expect(store.getRecorderStatus(db)?.enabled).toBe(false);
    expect(store.listMarketsByStatus(db, ["upcoming"])).toHaveLength(0);
    db.close();
  });

  it("一个完整窗口:发现 → 提前开连接 → 挂起 → 触发成交落库 → 结束落路径 → 结算写日汇总;窗口中途才开始录的市场整窗 void", async () => {
    const { db, tick } = setup();

    // T0−100:发现当前 + 后 2 个窗口(5m:T0−300/T0/T0+300;15m:T0−900/T0/T0+900),为当前 5m 窗口开连接,
    // 当前窗口已在进行中的两个市场被挂起(日后必然 void:连接是中途才开的)
    const s1 = await tick(T0 - 100);
    expect(s1.discovered).toBe(6);
    expect(store.listMarketsByStatus(db, ["upcoming", "live"])).toHaveLength(6);
    expect(FakeSession.all).toHaveLength(1);
    expect(JSON.parse(JSON.stringify(FakeSession.all[0].opts.assets)).sort()).toEqual(
      ["btc-15m-1799999100-down", "btc-15m-1799999100-up", "btc-5m-1799999700-down", "btc-5m-1799999700-up"],
    );
    expect(store.getMarket(db, "btc-5m-1799999700")?.status).toBe("live");

    // T0−20:下一窗口连接提前 30 秒打开,订阅 T0 的 5m + 15m 市场;T0 市场在 ARM_LEAD_SEC(25 秒)内 → 同拍挂起
    // (挂起早于 T0 没有副作用;挂起晚于 T0 的头部缺口会按未覆盖计)
    await tick(T0 - 20);
    expect(FakeSession.all).toHaveLength(2);
    expect(FakeSession.all[1].opts.assets.sort()).toEqual(
      ["btc-15m-1800000000-down", "btc-15m-1800000000-up", "btc-5m-1800000000-down", "btc-5m-1800000000-up"],
    );
    expect(store.getMarket(db, "btc-5m-1800000000")?.status).toBe("live");

    // T0+5:上一窗口的市场还没到收尾宽限(END_GRACE_SEC),连接也还保留着
    const s3 = await tick(T0 + 5);
    expect(s3.voided).toBe(0);
    expect(FakeSession.all[0].stopped).toBe(false);

    // T0+35:上一窗口两个市场收尾 → void(连接 T0−100 才开,覆盖不足);上一条连接过了 30 秒保留期关闭
    const s3b = await tick(T0 + 35);
    expect(s3b.voided).toBe(2);
    expect(store.listCyclesOf(db, "btc-5m-1799999700")[0]).toMatchObject({ status: "void", void_reason: "downtime" });
    expect(FakeSession.all[0].stopped).toBe(true);
    expect(FakeSession.all[1].stopped).toBe(false);

    // 窗口内:Down 买一跌到 0.09 → 触发并成交,立即落库
    const sess = FakeSession.all[1];
    sess.emit("btc-5m-1800000000-up", book(0.9), (T0 + 100) * 1000);
    sess.emit("btc-5m-1800000000-down", book(0.09), (T0 + 100) * 1000 + 10);
    const armed = store.listCyclesOf(db, "btc-5m-1800000000")[0];
    expect(armed.status).toBe("armed");
    expect(JSON.parse(armed.fills_json)).toHaveLength(1);
    expect(JSON.parse(armed.fills_json)[0]).toMatchObject({ side: "down", shares_sold: 20, trigger_bid: 0.09 });

    // T0+320:5m 窗口结束且过了收尾宽限 → ended,路径落库(第 100 秒 Down 买一 = 90 mills),15m 市场仍在跑
    const s4 = await tick(T0 + 320);
    expect(s4.ended).toBe(1);
    const ended = store.getMarket(db, "btc-5m-1800000000")!;
    expect(ended.status).toBe("ended");
    expect(ended.downtime_sec).toBe(0);
    const path = JSON.parse(ended.path_json!);
    expect(path.down.bb[100]).toBe(90);
    expect(path.ladders.some((l: { side: string; t: number }) => l.side === "down" && l.t === T0 + 100)).toBe(true);
    expect(store.getMarket(db, "btc-15m-1800000000")?.status).toBe("live");

    // T0+400:gamma 已终局(Up 胜)→ 结算:输方 Down 按 0.09 被止损 = loser_stopped,
    // 净 = 20×0.09 − 20×0.07×0.09×0.91 = 1.8 − 0.11466 = 1.68534,日汇总 n=1
    const s5 = await tick(T0 + 400);
    expect(s5.settled).toBe(1);
    const settled = store.listCyclesOf(db, "btc-5m-1800000000")[0];
    expect(settled).toMatchObject({ status: "settled", scenario: "loser_stopped" });
    expect(settled.pnl_net).toBeCloseTo(1.68534, 9);
    expect(store.getMarket(db, "btc-5m-1800000000")).toMatchObject({ status: "settled", winner: 0 });
    const daily = db.prepare("SELECT n, n_loser_stopped FROM updown_daily WHERE coin='btc' AND duration='5m'").get();
    expect(daily).toEqual({ n: 1, n_loser_stopped: 1 });
    // 在录:15m T0 市场 + T0+301 挂起的 5m T0+300 市场
    expect(store.getRecorderStatus(db)).toMatchObject({ enabled: true, liveMarkets: 2 });
    db.close();
  });

  it("引擎重启:库里 live 但内存没有的市场,窗口已过的直接 void(engine_restart)", async () => {
    const { db, tick } = setup();
    await tick(T0 - 100);
    // 模拟另一进程留下的 live 行:窗口早已结束
    store.upsertMarket(db, { conditionId: "ghost", slug: "eth-updown-5m-1799990000", coin: "eth", duration: "5m", windowStart: T0 - 10_000, windowEnd: T0 - 9_700, upToken: "g-up", downToken: "g-down", feesEnabled: true, feeSchedule: FEE }, T0 - 10_100);
    store.openCycles(db, store.getMarket(db, "ghost")!, [{ code: "stop10_keep", stopPrice: 0.1, policy: "keep", primary: true }], 20, T0 - 10_000);
    store.setMarketLive(db, "ghost");
    const s = await tick(T0 - 90);
    expect(s.voided).toBe(1);
    expect(store.listCyclesOf(db, "ghost")[0]).toMatchObject({ status: "void", void_reason: "engine_restart" });
    db.close();
  });

  it("24 小时仍未终局 → stuck", async () => {
    const { db, tick } = setup(true, { metaNever: true });
    await tick(T0 - 100);
    await tick(T0 - 20);
    await tick(T0 + 5);
    await tick(T0 + 320);
    expect(store.getMarket(db, "btc-5m-1800000000")?.status).toBe("ended");
    const s = await tick(T0 + 320 + 86_400 + 100);
    expect(s.stuck).toBeGreaterThanOrEqual(1);
    expect(store.getMarket(db, "btc-5m-1800000000")?.status).toBe("stuck");
    db.close();
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node node_modules/vitest/vitest.mjs run lib/updown/loop.test.ts`
Expected: FAIL

- [ ] **Step 3: 实现**

```ts
import type { DB } from "../db";
import { getMarketMeta, type MarketMeta } from "../gamma";
import { resolveSettlementExit } from "../settlementExit";
import type { AssetBook } from "./bookState";
import {
  applyUpdate,
  closeCycle,
  fillsOf,
  openCycle,
  settleFromFills,
  triggersOf,
  type CycleState,
} from "./cycle";
import { discoverMarkets, type DiscoveredMarket, type DiscoveryTarget } from "./discovery";
import { createPathBuilder, type PathBuilder } from "./path";
import { RecorderSession, type SessionOpts, type SessionStatus } from "./recorder";
import { getUpdownSettings, type UpdownSettings } from "./settings";
import { DURATIONS, DURATION_SEC, slugFor, windowStart } from "./slugs";
import * as store from "./store";
import type { FeeInfo, Fill, Side, Trigger } from "./types";
import { VARIANTS } from "./variants";

export const DOWNTIME_VOID_SEC = 2;
export const SESSION_LEAD_SEC = 30;
/** 会话在窗口结束后再保留 30 秒:收尾评估推迟到 END_GRACE_SEC 之后,评估时连接必须还在。 */
export const SESSION_LINGER_SEC = 30;
export const SETTLE_GRACE_SEC = 30;
export const STUCK_AFTER_SEC = 86_400;
/**
 * 提前 25 秒挂起:applyUpdate 与路径都忽略 T0 之前的更新,提前挂没有副作用;而挂起晚于 T0 的头部缺口按未覆盖计,
 * 10 秒节拍 + 发现/结算可能的几秒延迟需要 ≥ 15 秒余量。不变量:ARM_LEAD_SEC < SESSION_LEAD_SEC(30),
 * 挂起时该窗口的连接已在同一拍更早一步打开。
 */
export const ARM_LEAD_SEC = 25;
/**
 * 窗口结束后至少再等 15 秒才收尾评估覆盖率。依据不是判死那一拍(最坏在最后一帧后 15–25 秒),而是
 * 录制器「连接中静默超过 deadAfterMs(15 秒)即从最后一帧起临时计入断线」:评估时静默 = 15 秒 + 窗口内尾部
 * 缺口 X,X > 0 即超阈值被计入。不变量:END_GRACE_SEC ≥ deadAfterMs / 1000。closeCycle 仍按 window_end 结算,
 * 只是落库晚一点。
 */
export const END_GRACE_SEC = 15;
/** 发现层最多等 3 秒:gamma 卡住时不拖住整拍,结果在后台落库;市场提前 24 小时建好,看前 2 个窗口足够。 */
export const DISCOVER_WAIT_MS = 3000;
export const DISCOVER_AHEAD_WINDOWS = 2;
/**
 * 录制启用时发现层「找不到任何市场」的停滞持续多少秒就扣心跳 → 再 300 秒后健康页判红。
 * 用墙钟而不是拍数:失败批次每个 slug 带重试要 2 秒以上、批次在飞时 tick 跳过发现,按批次计数在真实故障下要
 * 90 分钟以上才判红(黑洞型故障 24 小时内不触发);停滞时刻取首个失败批次的开始时间。
 */
export const DISCOVERY_STALL_RED_SEC = 600;
const PRUNE_EVERY_SEC = 3600;
const CLOSED_SESSION_KEEP_SEC = 3600;

export interface SessionLike {
  readonly books: ReadonlyMap<string, AssetBook>;
  start(): void;
  stop(): void;
  status(): SessionStatus;
  downtimeMsWithin(fromMs: number, toMs: number): number;
}

export interface RunnerDeps {
  discover?: (targets: DiscoveryTarget[]) => Promise<{ found: DiscoveredMarket[]; missing: string[] }>;
  getMeta?: (ids: string[]) => Promise<Record<string, MarketMeta>>;
  createSession?: (opts: SessionOpts) => SessionLike;
  nowMs?: () => number;
}

export interface TickSummary {
  enabled: boolean;
  /**
   * false = 录制启用但发现层已停滞 ≥ DISCOVERY_STALL_RED_SEC(持续找不到任何市场:gamma 持续故障),
   * 引擎据此不打心跳,让 /api/health 在 300 秒后判红 —— 否则不开会话、不挂起的静默失效面永远是绿的。
   * 未启用录制时恒 true:没有上游工作就没有可判红的故障。
   */
  healthy: boolean;
  /** 连续找不到市场的发现批次数(诊断用)。 */
  discoveryFailStreak: number;
  /** 发现层停滞了多少秒(0 = 正常)。 */
  discoveryStallSec: number;
  discovered: number;
  missing: number;
  sessions: number;
  armed: number;
  ended: number;
  voided: number;
  settled: number;
  stuck: number;
  line: string | null;
}

interface LiveMarket {
  row: store.UpdownMarketRow;
  fee: FeeInfo;
  states: Map<string, CycleState>;
  path: PathBuilder;
  /** 挂起时刻(秒):窗口开始到挂起之间没有状态机在跑,这段按未覆盖计。 */
  armedAtSec: number;
}

interface SessionEntry {
  s: SessionLike;
  rowId: number;
  openedAt: number;
  /** 这条连接订阅的 token:没订阅某市场的会话对该市场等于没有会话。 */
  assets: Set<string>;
}

export interface UpdownRunner {
  tick(nowSec: number): Promise<TickSummary>;
  shutdown(nowSec?: number): void;
}

export function createUpdownRunner(db: DB, deps: RunnerDeps = {}): UpdownRunner {
  const discover = deps.discover ?? ((t) => discoverMarkets(t));
  const getMeta = deps.getMeta ?? ((ids) => getMarketMeta(db, ids, { ttlSec: 30 }));
  const createSession = deps.createSession ?? ((o) => new RecorderSession(o));
  const nowMs = deps.nowMs ?? (() => Date.now());

  const sessions = new Map<number, SessionEntry>();
  const closedSessions = new Map<number, { s: SessionLike; closedAt: number; assets: Set<string> }>();
  const live = new Map<string, LiveMarket>();
  const assetIndex = new Map<string, { cid: string; side: Side }>();
  const missingLogged = new Set<string>();
  let lastPruneSec = 0;
  let prevMsgs = 0;
  let prevTickSec = 0;
  let discoverInFlight: Promise<void> | null = null;
  let discoveryFailStreak = 0;
  /** 首个「一个市场都没找到」的批次的开始时刻;任一批次找到市场即清空。 */
  let discoveryStallSinceSec: number | null = null;

  /** 发现:单次在飞、最多等 DISCOVER_WAIT_MS,超时后结果在后台继续落库。 */
  async function runDiscovery(targets: DiscoveryTarget[], nowSec: number, sum: TickSummary): Promise<void> {
    if (discoverInFlight) return;
    const p = discover(targets)
      .then((r) => {
        // discoverMarkets 从不抛(逐 slug 捕获):「一个都没找到」就是它的故障形态(市场提前 24 小时建好,
        // 当前窗口正常情况下必有)。连续计数供健康判红;找到任何一个即清零。
        if (r.found.length === 0) {
          discoveryFailStreak++;
          if (discoveryStallSinceSec == null) discoveryStallSinceSec = nowSec;
          if (discoveryFailStreak === 1 || discoveryFailStreak % 30 === 0) {
            console.warn(`[updown] discovery found nothing for ${targets.length} target(s), streak=${discoveryFailStreak} stallSince=${discoveryStallSinceSec}`);
          }
        } else {
          discoveryFailStreak = 0;
          discoveryStallSinceSec = null;
        }
        for (const m of r.found) if (store.upsertMarket(db, m, nowSec)) sum.discovered++;
        sum.missing = r.missing.length;
        for (const slug of r.missing) {
          if (missingLogged.has(slug)) continue;
          missingLogged.add(slug);
          console.warn(`[updown] no market for ${slug} (skipped this window)`);
        }
        if (missingLogged.size > 500) missingLogged.clear();
      })
      .catch((e) => {
        discoveryFailStreak++;
        if (discoveryStallSinceSec == null) discoveryStallSinceSec = nowSec;
        console.warn(`[updown] discovery failed: ${e instanceof Error ? e.message : String(e)} streak=${discoveryFailStreak}`);
      })
      .finally(() => {
        discoverInFlight = null;
      });
    discoverInFlight = p;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const wait = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, DISCOVER_WAIT_MS);
    });
    await Promise.race([p, wait]);
    if (timer) clearTimeout(timer);
  }

  function onBook(assetId: string, book: AssetBook, tsMs: number): void {
    const ref = assetIndex.get(assetId);
    if (!ref) return;
    const lm = live.get(ref.cid);
    if (!lm) return;
    lm.path.push(ref.side, book, tsMs);
    for (const [code, st] of lm.states) {
      const before = triggersOf(st).length;
      const r = applyUpdate(st, ref.side, book, tsMs);
      lm.states.set(code, r.state);
      if (r.fill || triggersOf(r.state).length !== before) {
        store.saveCycleProgress(db, ref.cid, code, fillsOf(r.state), triggersOf(r.state));
        const f = r.fill;
        console.log(
          f
            ? `[updown] fill ${lm.row.slug} ${code} ${f.side} ${f.shares_sold}@${f.avg_price.toFixed(4)} trig=${f.trigger_bid} exec=${f.exec_bid} slip=$${f.slippage_usd.toFixed(3)} fee=${f.fee?.toFixed(3) ?? "?"}`
            : `[updown] trigger ${lm.row.slug} ${code} ${ref.side} bid=${book.bestBid}`,
        );
      }
    }
  }

  function ensureSession(w: number, nowSec: number): void {
    if (sessions.has(w)) return;
    const assets = store.marketsForWindow(db, w).flatMap((m) => [m.up_token, m.down_token]);
    if (assets.length === 0) return;
    const s = createSession({ assets, onBook });
    const rowId = store.openSessionRow(db, { windowStart: w, openedAt: nowSec, assets: assets.length });
    s.start();
    sessions.set(w, { s, rowId, openedAt: nowSec, assets: new Set(assets) });
    console.log(`[updown] session open window=${w} assets=${assets.length}`);
  }

  function closeSession(w: number, nowSec: number): void {
    const e = sessions.get(w);
    if (!e) return;
    e.s.stop();
    const st = e.s.status();
    store.closeSessionRow(db, e.rowId, {
      closedAt: nowSec,
      msgs: st.msgs,
      reconnects: st.reconnects,
      downtimeMs: e.s.downtimeMsWithin(w * 1000, (w + 300) * 1000),
      error: null,
    });
    sessions.delete(w);
    closedSessions.set(w, { s: e.s, closedAt: nowSec, assets: e.assets });
    for (const [k, v] of closedSessions) if (nowSec - v.closedAt > CLOSED_SESSION_KEEP_SEC) closedSessions.delete(k);
    console.log(`[updown] session close window=${w} msgs=${st.msgs} reconnects=${st.reconnects}`);
  }

  /**
   * 市场窗口内没有被录到的秒数 = 挂起前的头部缺口 + 逐个 5 分钟窗口问当时的连接的断线时间;
   * 没有连接记录、或该连接没订阅这个市场的 token,都等于整段未覆盖。
   * 零数据的窗口(中途加币种 / 市场晚上架 / 慢拍迟挂起)必须 void,不能混成 no_trigger 样本。
   */
  function coverageDowntimeSec(lm: LiveMarket): number {
    const startSec = lm.row.window_start;
    const endSec = lm.row.window_end;
    let ms = Math.max(0, Math.min(lm.armedAtSec, endSec) - startSec) * 1000;
    const from = Math.max(startSec, lm.armedAtSec);
    for (let w = windowStart(from, "5m"); w < endSec; w += 300) {
      const a = Math.max(w, from) * 1000;
      const b = Math.min(w + 300, endSec) * 1000;
      if (b <= a) continue;
      const rec = sessions.get(w) ?? closedSessions.get(w);
      const subscribed = rec != null && rec.assets.has(lm.row.up_token) && rec.assets.has(lm.row.down_token);
      ms += subscribed ? rec.s.downtimeMsWithin(a, b) : b - a;
    }
    return ms / 1000;
  }

  function arm(row: store.UpdownMarketRow, settings: UpdownSettings, nowSec: number): void {
    const fee = store.feeInfoOf(row);
    const notional = settings.notional[row.duration];
    store.openCycles(db, row, VARIANTS, notional, nowSec);
    store.setMarketLive(db, row.condition_id);
    const states = new Map<string, CycleState>(
      VARIANTS.map((v) => [
        v.code,
        openCycle({
          variant: v,
          notional,
          execDelayMs: settings.execDelayMs,
          windowStartMs: row.window_start * 1000,
          windowEndMs: row.window_end * 1000,
          fee,
        }),
      ]),
    );
    live.set(row.condition_id, {
      row,
      fee,
      states,
      path: createPathBuilder(row.window_start, row.window_end - row.window_start),
      armedAtSec: nowSec,
    });
    assetIndex.set(row.up_token, { cid: row.condition_id, side: "up" });
    assetIndex.set(row.down_token, { cid: row.condition_id, side: "down" });
    console.log(`[updown] armed ${row.slug} variants=${VARIANTS.length} notional=$${notional}`);
  }

  function endLive(cid: string, lm: LiveMarket, nowSec: number): "ended" | "void" {
    const endMs = lm.row.window_end * 1000;
    for (const [code, st] of lm.states) {
      const c = closeCycle(st, endMs);
      lm.states.set(code, c.state);
      store.saveCycleProgress(db, cid, code, fillsOf(c.state), triggersOf(c.state));
      for (const f of c.fills) {
        console.log(`[updown] close-fill ${lm.row.slug} ${code} ${f.side} ${f.shares_sold}@${f.avg_price.toFixed(4)}`);
      }
      // 触发了却到收盘都没成交:唯一能判定「始终无买盘」的时刻,留一行可诊断。
      const filled = new Set(fillsOf(c.state).map((f) => f.side));
      for (const t of triggersOf(c.state)) {
        if (filled.has(t.side)) continue;
        const bids = c.state[t.side].lastBook?.bids.length ?? 0;
        console.warn(`[updown] unfilled at close ${lm.row.slug} ${code} ${t.side} shares=${c.state.shares} bids=${bids}`);
      }
    }
    const downtimeSec = coverageDowntimeSec(lm);
    const voidReason = downtimeSec > DOWNTIME_VOID_SEC ? "downtime" : null;
    store.endMarket(db, cid, {
      pathJson: JSON.stringify(lm.path.build()),
      msgCount: lm.path.msgCount(),
      downtimeSec,
      nowSec,
      voidReason,
    });
    live.delete(cid);
    assetIndex.delete(lm.row.up_token);
    assetIndex.delete(lm.row.down_token);
    console.log(
      `[updown] ended ${lm.row.slug} msgs=${lm.path.msgCount()} downtime=${downtimeSec.toFixed(1)}s${voidReason ? " VOID" : ""}`,
    );
    return voidReason ? "void" : "ended";
  }

  async function settle(nowSec: number): Promise<{ settled: number; stuck: number }> {
    // 全 void 的市场没有可结算的轮:直接收档,不查 gamma,也不会被判 stuck。
    for (const row of store.listVoidOnly(db, nowSec - SETTLE_GRACE_SEC)) {
      if (store.closeVoidMarket(db, row.condition_id, nowSec)) console.log(`[updown] closed void-only ${row.slug}`);
    }
    const pending = store.listSettleable(db, nowSec - SETTLE_GRACE_SEC);
    if (pending.length === 0) return { settled: 0, stuck: 0 };
    let metas: Record<string, MarketMeta> = {};
    try {
      metas = await getMeta(pending.map((p) => p.condition_id));
    } catch (e) {
      console.warn(`[updown] settlement meta fetch failed: ${e instanceof Error ? e.message : String(e)}`);
      return { settled: 0, stuck: 0 };
    }
    let settled = 0;
    let stuck = 0;
    for (const row of pending) {
      const verdict = resolveSettlementExit(
        { id: 0, condition_id: row.condition_id, outcome: "Up", outcome_index: 0 },
        metas[row.condition_id],
      );
      if (verdict.kind === "settle") {
        const winner: Side = verdict.exit >= 0.5 ? "up" : "down";
        const results = store.listCyclesOf(db, row.condition_id, "ended").map((c) => ({
          variant: c.variant,
          result: settleFromFills(
            {
              shares: c.shares,
              notional: c.notional,
              fills: JSON.parse(c.fills_json) as Fill[],
              triggers: JSON.parse(c.triggers_json) as Trigger[],
              windowStartMs: row.window_start * 1000,
            },
            winner,
          ),
        }));
        const n = store.settleMarket(db, row.condition_id, winner, results, nowSec);
        if (n > 0) settled++;
        console.log(
          `[updown] settled ${row.slug} winner=${winner} ` +
            results.map((r) => `${r.variant}:${r.result.scenario}:${r.result.pnlNet?.toFixed(3) ?? "?"}`).join(" "),
        );
      } else if (verdict.kind === "stuck" || nowSec - row.window_end > STUCK_AFTER_SEC) {
        store.markStuck(db, row.condition_id);
        stuck++;
        console.warn(
          `[updown] stuck ${row.slug}: ${verdict.kind === "stuck" ? verdict.detail : `unresolved after 24h (${verdict.reason})`}`,
        );
      }
    }
    return { settled, stuck };
  }

  function voidAllLive(reason: string, nowSec: number): number {
    let n = 0;
    if (live.size > 0) console.warn(`[updown] voiding ${live.size} live market(s): ${reason}`);
    for (const [cid, lm] of [...live]) {
      store.endMarket(db, cid, { pathJson: null, msgCount: lm.path.msgCount(), downtimeSec: lm.row.window_end - lm.row.window_start, nowSec, voidReason: reason });
      live.delete(cid);
      assetIndex.delete(lm.row.up_token);
      assetIndex.delete(lm.row.down_token);
      n++;
    }
    return n;
  }

  function writeStatus(enabled: boolean, nowSec: number, pendingSettlement: number): void {
    const sess = [...sessions].map(([w, e]) => {
      const st = e.s.status();
      return { windowStart: w, connected: st.connected, msgs: st.msgs, reconnects: st.reconnects, lastMsgMs: st.lastMsgMs };
    });
    const total = sess.reduce((a, s) => a + s.msgs, 0);
    const dt = prevTickSec > 0 ? nowSec - prevTickSec : 0;
    const msgsPerSec = dt > 0 && total >= prevMsgs ? (total - prevMsgs) / dt : 0;
    prevMsgs = total;
    prevTickSec = nowSec;
    store.setRecorderStatus(db, {
      enabled,
      updatedAt: nowSec,
      lastTickSec: nowSec,
      sessions: sess,
      liveMarkets: live.size,
      pendingSettlement,
      msgsPerSec: Math.round(msgsPerSec),
      discoveryFailStreak,
      discoveryStallSec: discoveryStallSinceSec == null ? 0 : Math.max(0, nowSec - discoveryStallSinceSec),
    });
  }

  async function tick(nowSec: number): Promise<TickSummary> {
    const sum: TickSummary = { enabled: true, healthy: true, discoveryFailStreak: 0, discoveryStallSec: 0, discovered: 0, missing: 0, sessions: 0, armed: 0, ended: 0, voided: 0, settled: 0, stuck: 0, line: null };
    const settings = getUpdownSettings(db);
    if (!settings.enabled) {
      for (const w of [...sessions.keys()]) closeSession(w, nowSec);
      sum.voided += voidAllLive("disabled", nowSec);
      sum.enabled = false;
      discoveryFailStreak = 0;
      discoveryStallSinceSec = null;
      writeStatus(false, nowSec, 0);
      return sum;
    }

    // 1. 重启恢复:库里 live 但内存没有的市场
    for (const row of store.listMarketsByStatus(db, ["live"])) {
      if (live.has(row.condition_id)) continue;
      if (row.window_end <= nowSec) {
        store.endMarket(db, row.condition_id, { pathJson: null, msgCount: 0, downtimeSec: row.window_end - row.window_start, nowSec, voidReason: "engine_restart" });
        sum.voided++;
        console.warn(`[updown] void ${row.slug}: engine_restart`);
      } else {
        arm(row, settings, nowSec);
        sum.armed++;
      }
    }
    // 1b. 停机期间整窗错过、从未挂起的市场:开轮再整窗 void(not_recorded),让缺口进 n_void 而不是永远躺在 upcoming。
    for (const row of store.listMarketsByStatus(db, ["upcoming"])) {
      if (row.window_end + END_GRACE_SEC > nowSec) continue;
      store.openCycles(db, row, VARIANTS, settings.notional[row.duration], nowSec);
      store.setMarketLive(db, row.condition_id);
      store.endMarket(db, row.condition_id, { pathJson: null, msgCount: 0, downtimeSec: row.window_end - row.window_start, nowSec, voidReason: "not_recorded" });
      sum.voided++;
      console.warn(`[updown] void ${row.slug}: not_recorded (window passed before arming)`);
    }

    // 2. 发现:每个周期的当前窗口与后 DISCOVER_AHEAD_WINDOWS 个窗口(最多等 3 秒,其余后台落库)
    const targets: DiscoveryTarget[] = [];
    for (const d of DURATIONS) {
      const ws = windowStart(nowSec, d);
      for (let k = 0; k <= DISCOVER_AHEAD_WINDOWS; k++) {
        const w = ws + k * DURATION_SEC[d];
        for (const coin of settings.coins) {
          if (!store.getMarketBySlug(db, slugFor(coin, d, w))) targets.push({ coin, duration: d, windowStart: w });
        }
      }
    }
    if (targets.length > 0) await runDiscovery(targets, nowSec, sum);

    // 3. 结束(先于关连接,结束时要问连接要覆盖率;等 END_GRACE_SEC 让尾部断线有机会被判死入账)
    for (const [cid, lm] of [...live]) {
      if (lm.row.window_end + END_GRACE_SEC <= nowSec) {
        if (endLive(cid, lm, nowSec) === "void") sum.voided++;
        else sum.ended++;
      }
    }

    // 4. 连接:当前 5 分钟窗口一条,下一窗口提前 30 秒开,上一窗口过 SESSION_LINGER_SEC(30 秒)关
    const b = windowStart(nowSec, "5m");
    ensureSession(b, nowSec);
    if (nowSec >= b + 300 - SESSION_LEAD_SEC) ensureSession(b + 300, nowSec);
    for (const w of [...sessions.keys()]) if (w + 300 + SESSION_LINGER_SEC <= nowSec) closeSession(w, nowSec);
    sum.sessions = sessions.size;

    // 5. 挂起:窗口将在 ARM_LEAD_SEC(25 秒)内开始、尚未结束的 upcoming 市场
    for (const row of store.listMarketsByStatus(db, ["upcoming"])) {
      if (row.window_start <= nowSec + ARM_LEAD_SEC && nowSec < row.window_end) {
        arm(row, settings, nowSec);
        sum.armed++;
      }
    }

    // 6. 结算
    const s = await settle(nowSec);
    sum.settled = s.settled;
    sum.stuck = s.stuck;

    // 7. 裁剪(每小时)
    if (nowSec - lastPruneSec >= PRUNE_EVERY_SEC) {
      lastPruneSec = nowSec;
      const p = store.pruneRetention(db, nowSec, { path: settings.pathRetentionDays, cycle: settings.cycleRetentionDays });
      if (p.paths + p.cycles + p.markets > 0) console.log(`[updown] prune paths=${p.paths} cycles=${p.cycles} markets=${p.markets}`);
    }

    // 8. 状态
    const pendingSettlement = store.listSettleable(db, nowSec).length;
    writeStatus(true, nowSec, pendingSettlement);

    const parts: string[] = [];
    if (sum.discovered) parts.push(`discovered=${sum.discovered}`);
    if (sum.missing) parts.push(`missing=${sum.missing}`);
    if (sum.armed) parts.push(`armed=${sum.armed}`);
    if (sum.ended) parts.push(`ended=${sum.ended}`);
    if (sum.voided) parts.push(`void=${sum.voided}`);
    if (sum.settled) parts.push(`settled=${sum.settled}`);
    if (sum.stuck) parts.push(`stuck=${sum.stuck}`);
    sum.discoveryFailStreak = discoveryFailStreak;
    sum.discoveryStallSec = discoveryStallSinceSec == null ? 0 : Math.max(0, nowSec - discoveryStallSinceSec);
    sum.healthy = sum.discoveryStallSec < DISCOVERY_STALL_RED_SEC;
    if (!sum.healthy) parts.push(`UNHEALTHY discoveryStall=${sum.discoveryStallSec}s streak=${discoveryFailStreak}`);
    sum.line = parts.length ? `${parts.join(" ")} live=${live.size} sessions=${sessions.size}` : null;
    return sum;
  }

  function shutdown(nowSec: number = Math.floor(nowMs() / 1000)): void {
    for (const w of [...sessions.keys()]) closeSession(w, nowSec);
  }

  return { tick, shutdown };
}
```

- [ ] **Step 4: 跑测试确认通过**

Run: `node node_modules/vitest/vitest.mjs run lib/updown/loop.test.ts`
Expected: PASS（4 tests）

- [ ] **Step 5: 提交**

```bash
git add lib/updown/loop.ts lib/updown/loop.test.ts
git commit -m "feat: 涨跌模拟单循环体(发现/连接/挂起/收尾/结算/裁剪/状态)"
```

---

### Task 11: 引擎接线与循环登记

**Files:**
- Modify: `worker/embeddedEngine.ts`（import 区 + `marketDailyLoop` 之后、`--- Bot query loop` 注释之前）
- Modify: `app/loopMeta.ts:17-52`（`LOOP_META` 加一项）
- Modify: `lib/health.ts:14-27`（`LOOP_STALE_AFTER_SEC` 加一项）
- Modify: `lib/i18n/dict/status.ts:85-99`（循环名译文加三条）
- Test: 既有 `app/loopRegistry.test.ts`、`lib/health.test.ts`、`lib/i18n/dict.test.ts`

**Interfaces:**
- Consumes: `createUpdownRunner`、`beat`
- Produces: 循环名 `updown_sim`（心跳键、阈值键、展示键三处一致）

- [ ] **Step 1: 先跑登记守卫,确认当前绿(基线)**

Run: `node node_modules/vitest/vitest.mjs run app/loopRegistry.test.ts lib/health.test.ts lib/i18n/dict.test.ts`
Expected: PASS

- [ ] **Step 2: 引擎加循环**

在 `worker/embeddedEngine.ts` 的 import 区加：

```ts
import { createUpdownRunner } from "../lib/updown/loop";
```

在 `setTimeout(marketDailyLoop, 150_000);` 之后、`// --- Bot query loop` 之前插入：

```ts
  // --- 涨跌模拟单(/updown)录制与结算循环(2026-10-13) ---------------------
  // 每 10 秒一拍:发现下一窗口市场、按 5 分钟窗口开关 WebSocket 连接、挂起 /
  // 收尾各轮、经 gamma 结算、裁剪。循环**始终**跳动,settings.enabled 只决定
  // 开不开连接 —— 所以它进 lib/health 的阈值表而不进 CONDITIONAL_LOOPS。
  // 判红的覆盖面(如实):① tick 抛出(库错 / 坏行 / 逻辑 bug)或卡死 → 不 beat;
  // ② 录制启用且发现层已停滞 ≥ 600 秒墙钟(持续一个市场都没找到:gamma 持续故障,
  // 此时不开会话、不挂起)→ tick 返回 healthy=false,同样不 beat(再 300 秒判红)。
  // gamma 的单次失败与结算暂缺终局只打 [updown] warn / 进状态行,不判红。
  // 设计:docs/plans/2026-10-13-updown-sim-design.md
  const UPDOWN_INTERVAL_MS = 10_000;
  const updown = createUpdownRunner(db);
  let updownFails = 0;
  async function updownLoop() {
    try {
      const s = await updown.tick(Math.floor(Date.now() / 1000));
      if (s.line) console.log(`[updown] ${s.line}`);
      if (s.healthy) {
        updownFails = 0;
        beat(db, "updown_sim");
      } else {
        console.warn(`[updown] unhealthy (discovery stalled ${s.discoveryStallSec}s, streak=${s.discoveryFailStreak}); withholding heartbeat`);
      }
    } catch (e) {
      updownFails++;
      console.error(`[engine] updown sim cycle failed (consecutive=${updownFails})`, e);
    }
    setTimeout(updownLoop, UPDOWN_INTERVAL_MS);
  }
  // 20s 首跑:在告警(立即)之后、共识(30s)之前;发现层只打 gamma,不占成交流预算。
  setTimeout(updownLoop, 20_000);
```

- [ ] **Step 3: 登记展示名与阈值**

`app/loopMeta.ts` 的 `LOOP_META` 在 `market_daily` 之后加：

```ts
  updown_sim: {
    label: "涨跌模拟录制",
    cadence: "每 10 秒",
    impact: "涨跌模拟单停止录制与结算,/updown 数据停在旧窗口",
  },
```

`lib/health.ts` 的 `LOOP_STALE_AFTER_SEC` 在 `market_daily` 之后加：

```ts
  // 10s cadence(涨跌模拟单录制与结算,2026-10-13)。30 拍没心跳 = 5 分钟,
  // 刚好一个 5m 窗口整窗无人录制 —— 超过这个就不是慢,是停了。
  updown_sim: 5 * 60,
```

`lib/i18n/dict/status.ts` 在「循环名与停跳影响」注释块末尾加：

```ts
  涨跌模拟录制: "Up/Down sim recorder",
  "每 10 秒": "every 10s",
  "涨跌模拟单停止录制与结算,/updown 数据停在旧窗口":
    "The Up/Down sim stops recording and settling; /updown freezes at its last window",
```

- [ ] **Step 4: 跑守卫与类型检查**

Run: `node node_modules/vitest/vitest.mjs run app/loopRegistry.test.ts lib/health.test.ts lib/i18n/dict.test.ts lib/i18n/coverage.test.ts && node node_modules/typescript/bin/tsc --noEmit`
Expected: PASS；tsc 无输出

- [ ] **Step 5: 本地冒烟(可选但推荐,10 分钟)**

在 worktree 写 `.env.local`：`DASH_DB=/tmp/updown-smoke.sqlite`；终端起 `npm run dev:webpack -- -p 3017`；另一终端：

```bash
sqlite3 /tmp/updown-smoke.sqlite "INSERT OR REPLACE INTO config (key, value) VALUES ('updown_sim', '{\"enabled\":true,\"coins\":[\"btc\",\"eth\"]}')"
```

等两个 5 分钟边界后看日志里出现 `[updown] session open` / `armed` / `trigger` / `fill` / `ended` / `settled`，并 `curl -s localhost:3017/api/health | head -c 400` 看 `updown_sim` 在循环表里且非 stale。收尾删 `.env.local` 与 `/tmp/updown-smoke.sqlite`。

- [ ] **Step 6: 提交**

```bash
git add worker/embeddedEngine.ts app/loopMeta.ts lib/health.ts lib/i18n/dict/status.ts
git commit -m "feat: 引擎接入 updown_sim 循环并登记心跳、阈值与译文"
```

---

### Task 12: 三个 API 端点

**Files:**
- Create: `app/api/updown/route.ts`、`app/api/updown/cycle/[id]/route.ts`、`app/api/admin/updown/route.ts`
- Test: `app/api/updown/route.test.ts`、`app/api/updown/cycle/[id]/route.test.ts`、`app/api/admin/updown/route.test.ts`

**Interfaces:**
- Consumes: `resolveActor`、`checkWriteAccess`、`guardExpensive`、`openDb`、`getUpdownSettings` / `setUpdownSettings` / `DEFAULT_UPDOWN_SETTINGS`、`parseUpdownQuery` / `buildUpdownView` / `getCycleDetail`、`getRecorderStatus`、`VARIANTS`
- Produces: `GET /api/updown` → `{visible, admin, ...UpdownView}` 或 `{visible:false, admin:false}`；`GET /api/updown/cycle/[id]` → `{visible:true, cycle, market, path}`；`GET/POST /api/admin/updown` → `{settings, defaults, variants, status, overview}`

- [ ] **Step 1: 写失败测试**

`app/api/updown/route.test.ts`：

```ts
import { afterAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { openDb } from "../../../lib/db";
import { DEFAULT_UPDOWN_SETTINGS, setUpdownSettings } from "../../../lib/updown/settings";

// 与 app/api/follow/route.test.ts 同一套写法:env 在动态 import 路由之前以顶层语句落地。
const saved = { dashDb: process.env.DASH_DB, publicReadonly: process.env.PUBLIC_READONLY, adminToken: process.env.ADMIN_TOKEN };
const dir = mkdtempSync(join(tmpdir(), "updown-route-"));
process.env.DASH_DB = join(dir, "test.sqlite");
process.env.PUBLIC_READONLY = "1";
process.env.ADMIN_TOKEN = "test-admin-secret";
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
  process.env.DASH_DB = saved.dashDb;
  process.env.PUBLIC_READONLY = saved.publicReadonly;
  process.env.ADMIN_TOKEN = saved.adminToken;
});
const { GET } = await import("./route");
const ADMIN = { "x-admin-token": "test-admin-secret" };

describe("GET /api/updown", () => {
  it("默认不公开:匿名只得 visible:false;管理员全量(含变体表与空格子)", async () => {
    const anon = await (await GET(new Request("http://x/api/updown"))).json();
    expect(anon).toEqual({ visible: false, admin: false });
    const res = await GET(new Request("http://x/api/updown", { headers: ADMIN }));
    expect(res.headers.get("vary")).toContain("x-admin-token");
    const body = await res.json();
    expect(body.visible).toBe(true);
    expect(body.admin).toBe(true);
    expect(body.variants.map((v: { code: string }) => v.code)).toEqual(["stop10_keep"]);
    expect(body.cells).toEqual([]);
    expect(body.notional).toEqual({ "5m": 20, "15m": 60 });
  });

  it("打开公开可见后匿名可读;查询参数经解析回显;对照组参数在未允许时被忽略", async () => {
    const db = openDb(process.env.DASH_DB!);
    setUpdownSettings(db, { ...DEFAULT_UPDOWN_SETTINGS, publicVisible: true });
    db.close();
    const body = await (await GET(new Request("http://x/api/updown?coin=BTC&days=7&control=1"))).json();
    expect(body.visible).toBe(true);
    expect(body.admin).toBe(false);
    expect(body.query).toMatchObject({ coin: "btc", days: 7, includeControl: false });
    expect(body.recorder).toMatchObject({ enabled: false });
  });
});
```

`app/api/updown/cycle/[id]/route.test.ts`：

```ts
import { afterAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { openDb } from "../../../../../lib/db";
import * as store from "../../../../../lib/updown/store";
import { VARIANTS } from "../../../../../lib/updown/variants";

const saved = { dashDb: process.env.DASH_DB, publicReadonly: process.env.PUBLIC_READONLY, adminToken: process.env.ADMIN_TOKEN };
const dir = mkdtempSync(join(tmpdir(), "updown-cycle-route-"));
process.env.DASH_DB = join(dir, "test.sqlite");
process.env.PUBLIC_READONLY = "1";
process.env.ADMIN_TOKEN = "test-admin-secret";
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
  process.env.DASH_DB = saved.dashDb;
  process.env.PUBLIC_READONLY = saved.publicReadonly;
  process.env.ADMIN_TOKEN = saved.adminToken;
});
const { GET } = await import("./route");
const T0 = 1_800_000_000;
const params = (id: string) => ({ params: Promise.resolve({ id }) });

describe("GET /api/updown/cycle/[id]", () => {
  it("非法 id → 400;隐藏时匿名 → 404;管理员拿到轮 + 市场 + 路径", async () => {
    const db = openDb(process.env.DASH_DB!);
    store.upsertMarket(db, { conditionId: "0xc1", slug: "btc-updown-5m-1800000000", coin: "btc", duration: "5m", windowStart: T0, windowEnd: T0 + 300, upToken: "u", downToken: "d", feesEnabled: true, feeSchedule: null }, T0);
    store.openCycles(db, store.getMarket(db, "0xc1")!, VARIANTS, 20, T0);
    store.endMarket(db, "0xc1", { pathJson: JSON.stringify({ v: 1, t0: T0, n: 300, up: { bb: [], ba: [], lt: [] }, down: { bb: [], ba: [], lt: [] }, ladders: [] }), msgCount: 1, downtimeSec: 0, nowSec: T0 + 300, voidReason: null });
    const id = store.listCyclesOf(db, "0xc1")[0].id;
    db.close();
    expect((await GET(new Request("http://x/api/updown/cycle/abc"), params("abc"))).status).toBe(400);
    expect((await GET(new Request(`http://x/api/updown/cycle/${id}`), params(String(id)))).status).toBe(404);
    const res = await GET(new Request(`http://x/api/updown/cycle/${id}`, { headers: { "x-admin-token": "test-admin-secret" } }), params(String(id)));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.cycle).toMatchObject({ id, slug: "btc-updown-5m-1800000000", status: "ended" });
    expect(body.market).toMatchObject({ windowEnd: T0 + 300, msgCount: 1 });
    expect(body.path.v).toBe(1);
    expect((await GET(new Request("http://x/api/updown/cycle/999", { headers: { "x-admin-token": "test-admin-secret" } }), params("999"))).status).toBe(404);
  });
});
```

`app/api/admin/updown/route.test.ts`：

```ts
import { afterAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

const saved = { dashDb: process.env.DASH_DB, publicReadonly: process.env.PUBLIC_READONLY, adminToken: process.env.ADMIN_TOKEN };
const dir = mkdtempSync(join(tmpdir(), "updown-admin-route-"));
process.env.DASH_DB = join(dir, "test.sqlite");
process.env.PUBLIC_READONLY = "1";
process.env.ADMIN_TOKEN = "test-admin-secret";
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
  process.env.DASH_DB = saved.dashDb;
  process.env.PUBLIC_READONLY = saved.publicReadonly;
  process.env.ADMIN_TOKEN = saved.adminToken;
});
const { GET, POST } = await import("./route");
const ADMIN = { "x-admin-token": "test-admin-secret", "content-type": "application/json" };

describe("/api/admin/updown", () => {
  it("无令牌 401;GET 给配置、默认值、变体、状态与概览", async () => {
    expect((await GET(new Request("http://x/api/admin/updown"))).status).toBe(401);
    const body = await (await GET(new Request("http://x/api/admin/updown", { headers: ADMIN }))).json();
    expect(body.settings.enabled).toBe(false);
    expect(body.defaults.notional).toEqual({ "5m": 20, "15m": 60 });
    expect(body.variants.map((v: { code: string }) => v.code)).toEqual(["stop10_keep"]);
    expect(body.status).toBeNull();
    expect(body.overview).toMatchObject({ byStatus: {}, settled24h: 0, void24h: 0, sessions: [] });
  });

  it("POST 归一化后落库并回读;坏体 400", async () => {
    const res = await POST(new Request("http://x/api/admin/updown", { method: "POST", headers: ADMIN, body: JSON.stringify({ enabled: true, coins: ["BTC", "eth"], notional: { "5m": 20, "15m": 60 }, execDelayMs: 300, publicVisible: false, showControlGroup: false, pathRetentionDays: 7, cycleRetentionDays: 30 }) }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.settings).toMatchObject({ enabled: true, coins: ["btc", "eth"], execDelayMs: 300, pathRetentionDays: 7 });
    const again = await (await GET(new Request("http://x/api/admin/updown", { headers: ADMIN }))).json();
    expect(again.settings.coins).toEqual(["btc", "eth"]);
    expect((await POST(new Request("http://x/api/admin/updown", { method: "POST", headers: ADMIN, body: "{\"enabled\":\"yes\"}" }))).status).toBe(400);
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node node_modules/vitest/vitest.mjs run app/api/updown app/api/admin/updown`
Expected: FAIL（找不到 `./route`）

- [ ] **Step 3: 实现 `app/api/updown/route.ts`**

```ts
import { resolveActor } from "../../../lib/actor";
import { openDb } from "../../../lib/db";
import { buildUpdownView, parseUpdownQuery } from "../../../lib/updown/read";
import { getUpdownSettings } from "../../../lib/updown/settings";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// /updown 页面馈送:零上游调用,只读库(日汇总 + 轮明细 + config 里的录制器状态)。
//
// 可见性:settings.publicVisible 关时,非管理员只得到 {visible:false},页面据此渲染
// 「尚未公开」空态;管理员(x-admin-token,见 lib/actor)永远全量。对照组变体
// (第二阶段)只有运营打开 showControlGroup 或管理员请求时才进响应。
// 页面馈送,不在 docs/api-access.md 的契约里(与 /api/follow 同款)。
export async function GET(req: Request) {
  const headers = { Vary: "x-admin-token, cookie" };
  let db: ReturnType<typeof openDb> | null = null;
  try {
    db = openDb(process.env.DASH_DB ?? "data.sqlite");
    const settings = getUpdownSettings(db);
    const admin = resolveActor(req, db)?.kind === "admin";
    if (!settings.publicVisible && !admin) {
      return Response.json({ visible: false, admin: false }, { headers });
    }
    const q = parseUpdownQuery(new URL(req.url).searchParams, {
      includeControlAllowed: admin || settings.showControlGroup,
    });
    return Response.json({ visible: true, admin, ...buildUpdownView(db, q, settings) }, { headers });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("[/api/updown] failed:", message);
    // 与其它页面馈送同款:HTTP 200 + error 字段,页面画错误提示而不是裸 500。
    return Response.json({ visible: false, admin: false, error: message }, { headers });
  } finally {
    db?.close();
  }
}
```

- [ ] **Step 4: 实现 `app/api/updown/cycle/[id]/route.ts`**

```ts
import { resolveActor } from "../../../../../lib/actor";
import { openDb } from "../../../../../lib/db";
import { getCycleDetail } from "../../../../../lib/updown/read";
import { getUpdownSettings } from "../../../../../lib/updown/settings";
import { VARIANTS } from "../../../../../lib/updown/variants";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 单轮详情(含该窗口价格路径)供回放弹窗。可见性规则与 /api/updown 一致。 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const headers = { Vary: "x-admin-token, cookie" };
  const { id: raw } = await params;
  const id = Number(raw);
  if (!Number.isInteger(id) || id <= 0) {
    return Response.json({ error: "invalid id" }, { status: 400, headers });
  }
  let db: ReturnType<typeof openDb> | null = null;
  try {
    db = openDb(process.env.DASH_DB ?? "data.sqlite");
    const settings = getUpdownSettings(db);
    const admin = resolveActor(req, db)?.kind === "admin";
    if (!settings.publicVisible && !admin) {
      return Response.json({ visible: false }, { status: 404, headers });
    }
    const allowed = VARIANTS.filter((v) => admin || settings.showControlGroup || v.primary).map((v) => v.code);
    const detail = getCycleDetail(db, id, allowed);
    if (!detail) return Response.json({ error: "not found" }, { status: 404, headers });
    return Response.json({ visible: true, ...detail }, { headers });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("[/api/updown/cycle] failed:", message);
    return Response.json({ error: message }, { status: 500, headers });
  } finally {
    db?.close();
  }
}
```

- [ ] **Step 5: 实现 `app/api/admin/updown/route.ts`**

```ts
import { z } from "zod";
import { checkWriteAccess, guardExpensive } from "../../../../lib/apiGuard";
import { openDb } from "../../../../lib/db";
import {
  DEFAULT_UPDOWN_SETTINGS,
  getUpdownSettings,
  setUpdownSettings,
} from "../../../../lib/updown/settings";
import { getRecorderStatus } from "../../../../lib/updown/store";
import { VARIANTS } from "../../../../lib/updown/variants";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// /manage「涨跌模拟」分区的数据接口。与 admin/follow-display 同一姿态:
// checkWriteAccess → guardExpensive → zod → openDb;只管配置与运营概览,
// 战绩走 /api/updown(带令牌拿全量),不在这里再聚合一遍。

const Body = z.object({
  enabled: z.boolean(),
  coins: z.array(z.string().regex(/^[a-z0-9]{2,10}$/i)).min(1).max(40),
  // 与 settings.normalize 的区间一致:越界在这里就 400,而不是落库时被静默重置。
  notional: z.object({ "5m": z.number().min(1).max(10_000), "15m": z.number().min(1).max(10_000) }),
  execDelayMs: z.number().int().min(0).max(5000),
  publicVisible: z.boolean(),
  showControlGroup: z.boolean(),
  pathRetentionDays: z.number().int().min(1).max(365),
  cycleRetentionDays: z.number().int().min(1).max(3650),
});

const LIMITS = { perIp: 60, global: 120 };

function openDash() {
  return openDb(process.env.DASH_DB ?? "data.sqlite");
}

function overview(db: ReturnType<typeof openDash>) {
  const count = (sql: string, ...args: number[]) => (db.prepare(sql).get(...args) as { n: number }).n;
  const dayAgo = Math.floor(Date.now() / 1000) - 86_400;
  const byStatus = Object.fromEntries(
    (db.prepare("SELECT status, COUNT(*) AS n FROM updown_markets GROUP BY status").all() as { status: string; n: number }[]).map((r) => [r.status, r.n]),
  );
  return {
    byStatus,
    settled24h: count("SELECT COUNT(*) AS n FROM updown_cycles WHERE status = 'settled' AND settled_at >= ?", dayAgo),
    void24h: count("SELECT COUNT(*) AS n FROM updown_cycles WHERE status = 'void' AND window_start >= ?", dayAgo),
    sessions: db
      .prepare("SELECT id, window_start, opened_at, closed_at, assets, msgs, reconnects, downtime_ms, error FROM updown_sessions ORDER BY id DESC LIMIT 10")
      .all(),
  };
}

function payload(db: ReturnType<typeof openDash>) {
  return {
    settings: getUpdownSettings(db),
    defaults: DEFAULT_UPDOWN_SETTINGS,
    variants: VARIANTS,
    status: getRecorderStatus(db),
    overview: overview(db),
  };
}

export async function GET(req: Request) {
  const access = checkWriteAccess(req);
  if (!access.ok) return Response.json({ error: access.error }, { status: access.status });
  const limited = guardExpensive(req, "admin-updown", LIMITS, {});
  if (limited) return limited;
  const db = openDash();
  try {
    return Response.json(payload(db));
  } finally {
    db.close();
  }
}

export async function POST(req: Request) {
  const access = checkWriteAccess(req);
  if (!access.ok) return Response.json({ error: access.error }, { status: access.status });
  const limited = guardExpensive(req, "admin-updown", LIMITS, {});
  if (limited) return limited;
  let body: z.infer<typeof Body>;
  try {
    body = Body.parse(await req.json());
  } catch {
    return Response.json({ error: "invalid body" }, { status: 400 });
  }
  const db = openDash();
  try {
    setUpdownSettings(db, body);
    console.log(`[updown] settings saved enabled=${body.enabled} coins=${body.coins.length} public=${body.publicVisible}`);
    return Response.json(payload(db));
  } finally {
    db.close();
  }
}
```

- [ ] **Step 6: 跑测试确认通过 + tsc**

Run: `node node_modules/vitest/vitest.mjs run app/api/updown app/api/admin/updown && node node_modules/typescript/bin/tsc --noEmit`
Expected: PASS（5 tests）；tsc 无输出

- [ ] **Step 7: 提交**

```bash
git add app/api/updown app/api/admin/updown
git commit -m "feat: 涨跌模拟单三个端点(页面馈送/单轮详情/运营配置)"
```

---

### Task 13: 页面 `/updown` 与字典

**Files:**
- Create: `app/updown/format.ts`、`app/updown/GridTable.tsx`、`app/updown/CurveChart.tsx`、`app/updown/CyclesTable.tsx`、`app/updown/ReplayModal.tsx`、`app/updown/page.tsx`
- Create: `lib/i18n/dict/updown.ts`
- Modify: `lib/i18n/dict/index.ts`（import + 展开）、`lib/i18n/dict.test.ts:32-52`（`SHARDS` 加 `["updown", DICT_UPDOWN]`）
- Test: `app/updown/format.test.ts`、既有 `lib/i18n/coverage.test.ts`、`lib/i18n/dict.test.ts`

**Interfaces:**
- Consumes: `UpdownView` / `CycleView` / `CycleDetail` / `UpdownQuery`（`lib/updown/read.ts`）、`CellStats`（`lib/updown/stats.ts`）、`Segmented` / `StatCard` / `Tag` / `Modal` / `Icon`（`app/ui.tsx`）、`useLang`（`app/i18n.tsx`）、`smoothCurvePath` / `formatAxisUsd` / `estimateAxisLabelWidth` / `computeTimeTicks` / `strokeFor`（`lib/followCardView.ts`）
- Produces: 页面组件；`Metric = "pnl" | "reversal" | "trigger" | "avg" | "slippage"`

管理预览与策略中心同一约定：`?preview=admin` 时把 `localStorage.adminToken` 作为 `x-admin-token` 发出；URL 参数不是权限，服务端只认头。页面不进导航、不进 sitemap。

- [ ] **Step 1: 写失败测试 `app/updown/format.test.ts`**

```ts
import { describe, expect, it } from "vitest";
import { fmtPct, fmtPrice, fmtSignedUsd, fmtUsd, polymarketHref, toneOf } from "./format";

describe("updown format", () => {
  it("美元:负号用 U+2212,带号版本正数带 +", () => {
    expect(fmtUsd(-1.5)).toBe("−$1.50");
    expect(fmtUsd(2, 3)).toBe("$2.000");
    expect(fmtSignedUsd(1.874)).toBe("+$1.87");
    expect(fmtSignedUsd(-18.126)).toBe("−$18.13");
  });
  it("百分比与价格:null → —", () => {
    expect(fmtPct(0.0937)).toBe("9.4%");
    expect(fmtPct(null)).toBe("—");
    expect(fmtPrice(0.1)).toBe("0.100");
    expect(fmtPrice(undefined)).toBe("—");
  });
  it("色调:±0.005 内 faint", () => {
    expect(toneOf(0.004)).toBe("faint");
    expect(toneOf(1)).toBe("up");
    expect(toneOf(-1)).toBe("down");
    expect(toneOf(null)).toBe("faint");
  });
  it("Polymarket 事件链接", () => {
    expect(polymarketHref("btc-updown-5m-1791878400")).toBe("https://polymarket.com/event/btc-updown-5m-1791878400");
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node node_modules/vitest/vitest.mjs run app/updown/format.test.ts`
Expected: FAIL

- [ ] **Step 3: 实现 `app/updown/format.ts`**

```ts
// /updown 的小格式化工具。负号一律 U+2212(与全站一致,不用 ASCII 连字符)。
export const MINUS = "−";

export const fmtUsd = (n: number, digits = 2): string =>
  `${n < 0 ? MINUS : ""}$${Math.abs(n).toFixed(digits)}`;

export const fmtSignedUsd = (n: number, digits = 2): string =>
  `${n < 0 ? MINUS : "+"}$${Math.abs(n).toFixed(digits)}`;

export const fmtPct = (p: number | null | undefined, digits = 1): string =>
  p == null ? "—" : `${(p * 100).toFixed(digits)}%`;

export const fmtPrice = (p: number | null | undefined): string =>
  p == null ? "—" : p.toFixed(3);

export const fmtWindow = (sec: number): string =>
  new Date(sec * 1000).toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });

/** 涨绿跌红只留给真正有方向的数;±0.5¢ 内记平推。 */
export const toneOf = (n: number | null | undefined): "up" | "down" | "faint" =>
  n == null || Math.abs(n) < 0.005 ? "faint" : n > 0 ? "up" : "down";

export const polymarketHref = (slug: string): string => `https://polymarket.com/event/${slug}`;
```

- [ ] **Step 4: 实现 `app/updown/GridTable.tsx`**

```tsx
"use client";

import type { CellStats } from "../../lib/updown/stats";
import type { Duration } from "../../lib/updown/types";
import { useLang } from "../i18n";
import { fmtPct, fmtSignedUsd, fmtUsd, toneOf } from "./format";

export type Metric = "pnl" | "reversal" | "trigger" | "avg" | "slippage";

const DURS: Duration[] = ["5m", "15m"];

/** 16 格总览:行 = 币,列 = 周期;点格子即筛选。第二阶段把行换成「变体 × 市场类型」矩阵。 */
export function GridTable({
  cells,
  coins,
  metric,
  selected,
  onSelect,
}: {
  cells: CellStats[];
  coins: string[];
  metric: Metric;
  selected: { coin: string | null; duration: Duration | null };
  onSelect: (coin: string, duration: Duration) => void;
}) {
  const { t } = useLang();
  const byKey = new Map(cells.map((c) => [`${c.coin}_${c.duration}`, c]));
  const render = (c: CellStats | undefined) => {
    if (!c || c.n === 0) return <span className="faint">—</span>;
    switch (metric) {
      case "pnl":
        return <span className={toneOf(c.pnlNet)}>{fmtSignedUsd(c.pnlNet)}</span>;
      case "reversal":
        return c.reversalRate == null ? (
          <span className="faint">—</span>
        ) : (
          <span>
            {fmtPct(c.reversalRate)}
            <span className="muted"> ({fmtPct(c.reversalLo, 0)}–{fmtPct(c.reversalHi, 0)})</span>
          </span>
        );
      case "trigger":
        return <span>{fmtPct(c.triggerRate)}</span>;
      case "avg":
        return c.avgPnl == null ? <span className="faint">—</span> : <span className={toneOf(c.avgPnl)}>{fmtSignedUsd(c.avgPnl)}</span>;
      case "slippage":
        return <span>{c.avgSlippage == null ? "—" : fmtUsd(c.avgSlippage, 3)}</span>;
    }
  };
  return (
    <div className="ds-table-wrap">
      <table className="ds-table">
        <thead>
          <tr>
            <th>{t("币种 \\ 周期")}</th>
            {DURS.map((d) => (
              <th key={d} className="is-right">{d}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {coins.map((coin) => (
            <tr key={coin}>
              <td>{coin.toUpperCase()}</td>
              {DURS.map((d) => {
                const c = byKey.get(`${coin}_${d}`);
                const active = selected.coin === coin && selected.duration === d;
                return (
                  <td key={d} className="is-right" data-label={d}>
                    <button
                      type="button"
                      className={active ? "ds-btn ds-btn--sm ds-btn--active" : "ds-btn ds-btn--sm"}
                      aria-pressed={active}
                      onClick={() => onSelect(coin, d)}
                      title={c ? t("{n} 轮 · 剔除 {v}", { n: c.n, v: c.nVoid }) : undefined}
                    >
                      {render(c)}
                      {c && c.n > 0 && <span className="muted"> · {c.n}</span>}
                    </button>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="note-strip">
        {t("格内数字后的「· n」是已结算轮数；反转率括号内是 Wilson 95% 区间。点格子即筛选下方曲线与轮明细。")}
      </div>
    </div>
  );
}
```

- [ ] **Step 5: 实现 `app/updown/CurveChart.tsx`**

```tsx
"use client";

import {
  computeTimeTicks,
  estimateAxisLabelWidth,
  formatAxisUsd,
  smoothCurvePath,
  strokeFor,
} from "../../lib/followCardView";
import { useLang } from "../i18n";

/** 按日累计净值,多条曲线共用坐标系;绘图数学复用策略中心的纯函数,不改那页。 */
export function CurveChart({
  curves,
  keys,
  labels,
}: {
  curves: Record<string, { day: string; cum: number }[]>;
  keys: string[];
  labels: Record<string, string>;
}) {
  const { t } = useLang();
  const W = 720;
  const H = 220;
  const padT = 12;
  const padB = 28;
  const padR = 12;
  const FONT = 11;
  const series = keys
    .map((k, i) => ({
      k,
      stroke: strokeFor(i),
      pts: (curves[k] ?? []).map((p) => ({
        ts: Math.floor(Date.parse(`${p.day}T00:00:00Z`) / 1000),
        cum: p.cum,
      })),
    }))
    .filter((s) => s.pts.length > 0);
  if (series.length === 0) return <div className="ds-empty">{t("暂无已结算数据")}</div>;
  const all = series.flatMap((s) => s.pts);
  const tMin = Math.min(...all.map((p) => p.ts));
  const tMax = Math.max(...all.map((p) => p.ts));
  const vMin = Math.min(0, ...all.map((p) => p.cum));
  const vMax = Math.max(0, ...all.map((p) => p.cum));
  const padL = Math.ceil(Math.max(estimateAxisLabelWidth(vMin, FONT), estimateAxisLabelWidth(vMax, FONT))) + 8;
  const sx = (ts: number) => (tMax === tMin ? padL : padL + ((ts - tMin) / (tMax - tMin)) * (W - padL - padR));
  const sy = (v: number) => (vMax === vMin ? H / 2 : padT + ((vMax - v) / (vMax - vMin)) * (H - padT - padB));
  const ticks = computeTimeTicks(tMin, tMax);
  return (
    <div>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={t("净值曲线（按日累计）")} style={{ display: "block" }}>
        <line x1={padL} x2={W - padR} y1={sy(0)} y2={sy(0)} stroke="var(--ww-gridline, #e5e7eb)" />
        <text x={padL - 4} y={sy(vMax) + 4} textAnchor="end" fontSize={FONT} fill="currentColor" className="muted">
          {formatAxisUsd(vMax)}
        </text>
        <text x={padL - 4} y={sy(vMin) + 4} textAnchor="end" fontSize={FONT} fill="currentColor" className="muted">
          {formatAxisUsd(vMin)}
        </text>
        {ticks.map((tk) => (
          <text key={tk.ts} x={sx(tk.ts)} y={H - 8} textAnchor={tk.anchor} fontSize={FONT} fill="currentColor" className="muted">
            {tk.label}
          </text>
        ))}
        {series.map((s) => (
          <path key={s.k} d={smoothCurvePath(s.pts, sx, sy)} fill="none" stroke={s.stroke.color} strokeDasharray={s.stroke.dash} strokeWidth={1.6} />
        ))}
      </svg>
      <div className="filter-row" style={{ marginTop: "var(--s-2)" }}>
        {series.map((s) => (
          <span key={s.k} className="ds-hint" style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            <svg width="18" height="6" aria-hidden>
              <line x1="0" x2="18" y1="3" y2="3" stroke={s.stroke.color} strokeWidth="2" strokeDasharray={s.stroke.dash} />
            </svg>
            {labels[s.k] ?? s.k}
          </span>
        ))}
      </div>
    </div>
  );
}
```

- [ ] **Step 6: 实现 `app/updown/CyclesTable.tsx`**

```tsx
"use client";

import type { CycleView } from "../../lib/updown/read";
import type { Scenario } from "../../lib/updown/types";
import { useLang } from "../i18n";
import { Tag } from "../ui";
import { fmtPrice, fmtSignedUsd, fmtUsd, fmtWindow, polymarketHref, toneOf } from "./format";

export function CyclesTable({
  rows,
  total,
  page,
  pageSize,
  onPage,
  onOpen,
  scenarioLabel,
}: {
  rows: CycleView[];
  total: number;
  page: number;
  pageSize: number;
  onPage: (page: number) => void;
  onOpen: (id: number) => void;
  scenarioLabel: (s: Scenario | null) => string;
}) {
  const { t } = useLang();
  const flagLabel = (f: string) =>
    f === "early_trigger" ? t("开盘 15 秒内触发") : f === "partial" ? t("部分成交") : f === "unfilled" ? t("触发未成交") : f;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (rows.length === 0) return <div className="ds-empty">{t("暂无轮次")}</div>;
  return (
    <div className="ds-table-wrap">
      <table className="ds-table">
        <thead>
          <tr>
            <th>{t("窗口")}</th>
            <th>{t("市场")}</th>
            <th>{t("触发")}</th>
            <th className="is-right">{t("触发买一")}</th>
            <th className="is-right">{t("执行买一")}</th>
            <th className="is-right">{t("成交均价")}</th>
            <th className="is-right">{t("滑点")}</th>
            <th className="is-right">{t("费")}</th>
            <th className="is-right">{t("赎回")}</th>
            <th className="is-right">{t("净盈亏")}</th>
            <th>{t("结局")}</th>
            <th>{t("标记")}</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const first = r.fills[0];
            const trig = r.triggers[0];
            const outcome =
              r.status === "void" ? (
                <Tag variant="warn">{t("剔除：{reason}", { reason: r.voidReason ?? "" })}</Tag>
              ) : r.scenario === "loser_stopped" ? (
                <Tag variant="up">{scenarioLabel(r.scenario)}</Tag>
              ) : r.scenario === "winner_stopped" || r.scenario === "both_stopped" ? (
                <Tag variant="down">{scenarioLabel(r.scenario)}</Tag>
              ) : (
                <Tag>{scenarioLabel(r.scenario)}</Tag>
              );
            return (
              <tr key={r.id}>
                <td data-label={t("窗口")} style={{ whiteSpace: "nowrap" }}>{fmtWindow(r.windowStart)}</td>
                <td data-label={t("市场")}>
                  <a href={polymarketHref(r.slug)} target="_blank" rel="noopener">
                    {r.coin.toUpperCase()} {r.duration}
                  </a>
                </td>
                <td data-label={t("触发")}>{trig ? `${trig.side} +${Math.round((trig.tsMs - r.windowStart * 1000) / 1000)}s` : "—"}</td>
                <td className="is-right" data-label={t("触发买一")}>{fmtPrice(first?.trigger_bid)}</td>
                <td className="is-right" data-label={t("执行买一")}>{fmtPrice(first?.exec_bid)}</td>
                <td className="is-right" data-label={t("成交均价")}>{fmtPrice(first?.avg_price)}</td>
                <td className="is-right" data-label={t("滑点")}>{r.fills.length ? fmtUsd(r.slippageUsd, 3) : "—"}</td>
                <td className="is-right" data-label={t("费")}>{r.feeUsd == null ? "—" : fmtUsd(r.feeUsd, 3)}</td>
                <td className="is-right" data-label={t("赎回")}>{r.redeemUsd == null ? "—" : fmtUsd(r.redeemUsd)}</td>
                <td className="is-right" data-label={t("净盈亏")}>
                  {r.pnlNet == null ? <span className="faint">—</span> : <span className={toneOf(r.pnlNet)}>{fmtSignedUsd(r.pnlNet)}</span>}
                </td>
                <td data-label={t("结局")}>{outcome}</td>
                <td data-label={t("标记")}>
                  {r.flags.map((f) => (
                    <Tag key={f}>{flagLabel(f)}</Tag>
                  ))}
                </td>
                <td>
                  <button type="button" className="ds-btn ds-btn--sm" onClick={() => onOpen(r.id)}>
                    {t("回放")}
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className="note-strip">{t("触发列：边 + 窗口内秒偏移；成交均价是逐档加权；滑点 = (止损价 − 成交均价) × 股数。")}</div>
      <div className="filter-row" style={{ marginTop: "var(--s-3)" }}>
        <button type="button" className="ds-btn ds-btn--sm" disabled={page <= 1} onClick={() => onPage(page - 1)}>
          {t("上一页")}
        </button>
        <span className="ds-hint">{t("第 {page} 页 · 共 {total} 轮", { page, total })}</span>
        <button type="button" className="ds-btn ds-btn--sm" disabled={page >= pages} onClick={() => onPage(page + 1)}>
          {t("下一页")}
        </button>
      </div>
    </div>
  );
}
```

- [ ] **Step 7: 实现 `app/updown/ReplayModal.tsx`**

```tsx
"use client";

import { useEffect, useState } from "react";
import type { CycleDetail } from "../../lib/updown/read";
import { useLang } from "../i18n";
import { Modal } from "../ui";
import { fmtPrice, fmtSignedUsd } from "./format";

/** 单轮回放:买一路径(Up 实线 / Down 虚线)+ 止损线 + 成交点 + 成交明细。 */
export function ReplayModal({ id, preview, onClose }: { id: number | null; preview: boolean; onClose: () => void }) {
  const { t } = useLang();
  const [detail, setDetail] = useState<CycleDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (id == null) return;
    setDetail(null);
    setError(null);
    const headers: Record<string, string> = {};
    if (preview) {
      const tok = window.localStorage.getItem("adminToken") ?? "";
      if (tok) headers["x-admin-token"] = tok;
    }
    fetch(`/api/updown/cycle/${id}`, { cache: "no-store", headers })
      .then(async (r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        setDetail((await r.json()) as CycleDetail);
      })
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, [id, preview]);

  const W = 720;
  const H = 240;
  const padL = 36;
  const padR = 12;
  const padT = 10;
  const padB = 24;

  const body = () => {
    if (error) return <div className="ds-callout ds-callout--error">{error}</div>;
    if (!detail) return <div className="ds-empty">{t("读取中…")}</div>;
    const { cycle, market, path } = detail;
    const n = market.windowEnd - market.windowStart;
    const sx = (sec: number) => padL + (sec / n) * (W - padL - padR);
    const sy = (mills: number) => padT + ((1000 - mills) / 1000) * (H - padT - padB);
    const line = (arr: (number | null)[]) => {
      let d = "";
      arr.forEach((v, i) => {
        if (v == null) return;
        d += `${d ? " L" : "M"} ${sx(i).toFixed(1)} ${sy(v).toFixed(1)}`;
      });
      return d;
    };
    const stopMills = Number(cycle.variant.slice(4, 6)) * 10 || 100;
    return (
      <>
        <p className="ds-hint">
          {market.winner
            ? t("结算：{winner} 胜 · 断线 {downtime}s · {msgs} 条消息", {
                winner: market.winner === "up" ? "Up" : "Down",
                downtime: market.downtimeSec.toFixed(1),
                msgs: market.msgCount,
              })
            : t("未结算")}
        </p>
        {path ? (
          <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={t("回放 · {slug}", { slug: market.slug })} style={{ display: "block" }}>
            {[0, 250, 500, 750, 1000].map((m) => (
              <g key={m}>
                <line x1={padL} x2={W - padR} y1={sy(m)} y2={sy(m)} stroke="var(--ww-gridline, #e5e7eb)" />
                <text x={padL - 4} y={sy(m) + 4} textAnchor="end" fontSize={11} fill="currentColor" className="muted">
                  {(m / 1000).toFixed(2)}
                </text>
              </g>
            ))}
            <line x1={padL} x2={W - padR} y1={sy(stopMills)} y2={sy(stopMills)} stroke="var(--ww-warn, #d97706)" strokeDasharray="2 3" />
            <path d={line(path.up.bb)} fill="none" stroke="var(--ww-up, #16a34a)" strokeWidth={1.5} />
            <path d={line(path.down.bb)} fill="none" stroke="var(--ww-down, #dc2626)" strokeWidth={1.5} strokeDasharray="5 3" />
            {cycle.fills.map((f) => (
              <circle
                key={`${f.side}-${f.exec_ts_ms}`}
                cx={sx((f.exec_ts_ms - market.windowStart * 1000) / 1000)}
                cy={sy(Math.round(f.avg_price * 1000))}
                r={4}
                fill={f.side === "up" ? "var(--ww-up, #16a34a)" : "var(--ww-down, #dc2626)"}
              />
            ))}
          </svg>
        ) : (
          <div className="ds-callout ds-callout--warn">{t("路径已按保留期清理，只剩成交记录。")}</div>
        )}
        <p className="ds-hint">{t("买一价格路径：Up 实线、Down 虚线；横线为止损价；圆点为成交。")}</p>
        <div className="ds-table-wrap">
          <table className="ds-table">
            <thead>
              <tr>
                <th>{t("触发")}</th>
                <th className="is-right">{t("触发买一")}</th>
                <th className="is-right">{t("执行买一")}</th>
                <th className="is-right">{t("成交均价")}</th>
                <th className="is-right">{t("滑点")}</th>
                <th className="is-right">{t("费")}</th>
              </tr>
            </thead>
            <tbody>
              {cycle.fills.map((f) => (
                <tr key={`${f.side}-${f.exec_ts_ms}`}>
                  <td>{f.side} +{Math.round((f.trigger_ts_ms - market.windowStart * 1000) / 1000)}s</td>
                  <td className="is-right">{fmtPrice(f.trigger_bid)}</td>
                  <td className="is-right">{fmtPrice(f.exec_bid)}</td>
                  <td className="is-right">{fmtPrice(f.avg_price)} ×{f.shares_sold}</td>
                  <td className="is-right">{f.slippage_usd.toFixed(3)}</td>
                  <td className="is-right">{f.fee == null ? "—" : f.fee.toFixed(3)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {cycle.pnlNet != null && (
          <p className="ds-hint">
            {t("净盈亏")}: <b className={cycle.pnlNet >= 0 ? "up" : "down"}>{fmtSignedUsd(cycle.pnlNet)}</b>
          </p>
        )}
      </>
    );
  };

  return (
    <Modal open={id != null} onClose={onClose} title={detail ? t("回放 · {slug}", { slug: detail.market.slug }) : t("回放")} width="min(900px, 94vw)">
      {body()}
    </Modal>
  );
}
```

- [ ] **Step 8: 实现 `app/updown/page.tsx`**

```tsx
"use client";

// 涨跌模拟单看板(第一阶段):只读消费 /api/updown。拆分 → 买一 ≤ 止损价市价卖出
// (真实盘口逐档撮合 + 执行延迟 + 吃单费)→ 赎回剩余。不进顶部导航;公开可见默认关。
// 设计:docs/plans/2026-10-13-updown-sim-design.md

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { UpdownView } from "../../lib/updown/read";
import type { Duration, Scenario } from "../../lib/updown/types";
import { useLang } from "../i18n";
import { Icon, Segmented, StatCard, Tag } from "../ui";
import { CurveChart } from "./CurveChart";
import { CyclesTable } from "./CyclesTable";
import { fmtPct, fmtSignedUsd, toneOf } from "./format";
import { GridTable, type Metric } from "./GridTable";
import { ReplayModal } from "./ReplayModal";

type Payload = Partial<UpdownView> & { visible: boolean; admin: boolean; error?: string };
type Status = "settled" | "void" | "all";
interface Filters {
  coin: string | null;
  duration: Duration | null;
  scenario: Scenario | null;
  status: Status;
  days: number;
  page: number;
}

const PRIMARY = "stop10_keep";
const DAYS = [7, 30, 90] as const;
const SCENARIOS: Scenario[] = ["no_trigger", "loser_stopped", "winner_stopped", "both_stopped"];
const DEFAULT_FILTERS: Filters = { coin: null, duration: null, scenario: null, status: "settled", days: 30, page: 1 };

function readFilters(search: string): Filters {
  const p = new URLSearchParams(search);
  const dur = p.get("duration");
  const sc = p.get("scenario");
  const st = p.get("status");
  const days = Number(p.get("days"));
  const page = Number(p.get("page"));
  return {
    coin: p.get("coin")?.toLowerCase() || null,
    duration: dur === "5m" || dur === "15m" ? dur : null,
    scenario: SCENARIOS.includes(sc as Scenario) ? (sc as Scenario) : null,
    status: st === "void" || st === "all" ? st : "settled",
    days: (DAYS as readonly number[]).includes(days) ? days : 30,
    page: Number.isInteger(page) && page > 0 ? page : 1,
  };
}

function queryOf(f: Filters): string {
  const p = new URLSearchParams();
  p.set("variant", PRIMARY);
  if (f.coin) p.set("coin", f.coin);
  if (f.duration) p.set("duration", f.duration);
  if (f.scenario) p.set("scenario", f.scenario);
  if (f.status !== "settled") p.set("status", f.status);
  if (f.days !== 30) p.set("days", String(f.days));
  if (f.page !== 1) p.set("page", String(f.page));
  return p.toString();
}

export default function UpdownPage() {
  const { t } = useLang();
  const [data, setData] = useState<Payload | null>(null);
  const [loading, setLoading] = useState(true);
  const [preview, setPreview] = useState(false);
  const [autoRefresh, setAutoRefresh] = useState(false);
  const [lastRefreshed, setLastRefreshed] = useState<string | null>(null);
  const [metric, setMetric] = useState<Metric>("pnl");
  const [filters, setFilters] = useState<Filters>(DEFAULT_FILTERS);
  const [mounted, setMounted] = useState(false);
  const [openId, setOpenId] = useState<number | null>(null);
  const activeReq = useRef(0);

  // 初值恒默认、挂载后才读 URL / localStorage(与策略中心同一条 hydration 纪律)。
  useEffect(() => {
    setPreview(new URLSearchParams(window.location.search).get("preview") === "admin");
    setFilters(readFilters(window.location.search));
    setMounted(true);
  }, []);

  const load = useCallback(async () => {
    if (!mounted) return;
    const reqId = ++activeReq.current;
    setLoading(true);
    try {
      const headers: Record<string, string> = {};
      if (preview) {
        const tok = window.localStorage.getItem("adminToken") ?? "";
        if (tok) headers["x-admin-token"] = tok;
      }
      const res = await fetch(`/api/updown?${queryOf(filters)}`, { cache: "no-store", headers });
      const json = (await res.json()) as Payload;
      if (reqId !== activeReq.current) return;
      setData(json);
      setLastRefreshed(new Date().toLocaleTimeString("zh-CN", { hour12: false }));
    } catch (e) {
      if (reqId !== activeReq.current) return;
      setData({ visible: false, admin: false, error: e instanceof Error ? e.message : String(e) });
    } finally {
      if (reqId === activeReq.current) setLoading(false);
    }
  }, [filters, mounted, preview]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!autoRefresh) return;
    const id = setInterval(() => void load(), 30_000);
    return () => clearInterval(id);
  }, [autoRefresh, load]);

  // 筛选写回 URL(replaceState,不进历史栈;preview 参数原样保留)。
  useEffect(() => {
    if (!mounted) return;
    const p = new URLSearchParams(queryOf(filters));
    p.delete("variant");
    if (preview) p.set("preview", "admin");
    const qs = p.toString();
    window.history.replaceState(null, "", qs ? `?${qs}` : window.location.pathname);
  }, [filters, mounted, preview]);

  const update = (patch: Partial<Filters>) => setFilters((f) => ({ ...f, ...patch, page: patch.page ?? 1 }));

  const scenarioLabel = useCallback(
    (s: Scenario | null): string =>
      s === "no_trigger"
        ? t("未触发")
        : s === "loser_stopped"
          ? t("止损打在输方")
          : s === "winner_stopped"
            ? t("止损打在赢方（反转）")
            : s === "both_stopped"
              ? t("两边都触发")
              : "—",
    [t],
  );

  const view = data?.visible ? (data as Payload & UpdownView) : null;
  const coins = view?.coins ?? [];
  const curveKeys = useMemo(() => {
    const durs: Duration[] = filters.duration ? [filters.duration] : ["5m", "15m"];
    const cs = filters.coin ? [filters.coin] : coins;
    return durs.flatMap((d) => cs.map((c) => `${PRIMARY}|${c}|${d}`));
  }, [coins, filters.coin, filters.duration]);
  const curveLabels = useMemo(
    () => Object.fromEntries(curveKeys.map((k) => [k, `${k.split("|")[1].toUpperCase()} ${k.split("|")[2]}`])),
    [curveKeys],
  );
  const primary = view?.summary.primary ?? null;
  const rec = view?.recorder;

  return (
    <main className="ds-main">
      <header className="page-head">
        <div style={{ minWidth: 0 }}>
          <div className="page-head__eyebrow">{t("🧪 纸面模拟 · 加密涨跌 5m / 15m")}</div>
          <h1 className="page-head__title">{t("涨跌模拟单")}</h1>
          <p className="page-head__desc">
            {t("窗口前拆分 → 买一 ≤ 止损价即市价卖出（真实盘口逐档撮合、扣吃单费）→ 结算赎回剩余 → 下一窗口重来。")}
          </p>
          <div style={{ display: "flex", gap: "var(--s-2)", flexWrap: "wrap", marginTop: "var(--s-3)" }}>
            <Tag variant="warn">
              <Icon s={t("🧪 纸面模拟单")} />
            </Tag>
            {view && (
              <Tag>
                <Icon s={`${PRIMARY} · $${view.notional["5m"]} / $${view.notional["15m"]}`} />
              </Tag>
            )}
          </div>
        </div>
        <div className="page-head__actions">
          <button type="button" className="ds-btn ds-btn--primary" onClick={() => void load()} disabled={loading}>
            {t("刷新数据")}
          </button>
          <label className="ds-hint" style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            <input type="checkbox" checked={autoRefresh} onChange={(e) => setAutoRefresh(e.target.checked)} />
            {t("每 30 秒自动刷新")}
          </label>
          {lastRefreshed && <span className="ds-hint">{t("更新于 {time}", { time: lastRefreshed })}</span>}
        </div>
      </header>

      {data?.error && (
        <div className="ds-callout ds-callout--error" style={{ marginBottom: "var(--s-4)" }}>
          {t("读取失败：{error}", { error: data.error })}
        </div>
      )}

      {!data && <div className="ds-empty">{t("读取中…")}</div>}

      {data && !data.visible && !data.error && (
        <div className="ds-empty">
          <b>{preview ? t("预览需要管理令牌") : t("尚未公开")}</b>
          <div className="ds-hint" style={{ marginTop: "var(--s-2)" }}>
            {preview ? t("请先在 /manage 验证令牌，再从那里打开本页。") : t("这页的数据还没有对外开放。")}
          </div>
        </div>
      )}

      {view && (
        <>
          <div className="ds-callout ds-callout--warn" style={{ marginBottom: "var(--s-4)" }}>
            {t(
              "全部为纸面模拟，不动真金。成交价来自触发后 {delay} 毫秒时的真实买盘逐档撮合并已扣吃单费；拆分视为窗口前完成；录制断线超过 2 秒的窗口已整窗剔除并单独计数；非投资建议。",
              { delay: 250 },
            )}
          </div>

          <section className="kpi">
            <StatCard label={t("录制状态")} icon="📡">
              {rec?.enabled ? (
                rec.connected > 0 ? (
                  <span className="up">{t("在线 · {live} 个市场在录 · {mps} 条/秒", { live: rec.liveMarkets, mps: rec.msgsPerSec ?? 0 })}</span>
                ) : (
                  <span className="down">{t("离线")}</span>
                )
              ) : (
                <span className="muted">{t("已停用")}</span>
              )}
              {rec && rec.discoveryStallSec > 0 && (
                <div className="ds-hint down">{t("发现停滞 {sec} 秒（≥600 秒引擎扣心跳）", { sec: rec.discoveryStallSec })}</div>
              )}
            </StatCard>
            <StatCard label={t("已记录窗口")}>{view.summary.markets}</StatCard>
            <StatCard label={t("已结算轮")}>{view.summary.settledCycles}</StatCard>
            <StatCard label={t("剔除轮（断线）")}>{view.summary.voidCycles}</StatCard>
            <StatCard label={t("累计净盈亏 · {variant}", { variant: PRIMARY })} icon="💰">
              {primary ? <span className={toneOf(primary.pnlNet)}>{fmtSignedUsd(primary.pnlNet)}</span> : "—"}
            </StatCard>
            <StatCard label={t("反转率")} icon="🔁">
              {primary && primary.reversalRate != null ? (
                <>
                  {fmtPct(primary.reversalRate)}
                  <div className="ds-hint">
                    {t("触发 {n} 轮中反转 {r} 轮 · 盈亏平衡 {be}", { n: primary.nTrigger, r: primary.reversals, be: fmtPct(primary.breakeven) })}
                  </div>
                </>
              ) : (
                "—"
              )}
            </StatCard>
          </section>

          <div className="filter-bar">
            <Segmented
              options={DAYS.map((d) => ({ value: d, label: t("{n} 天", { n: d }) }))}
              value={filters.days}
              onChange={(v) => update({ days: v })}
              ariaLabel={t("近 {days} 天", { days: filters.days })}
            />
            <Segmented
              options={[
                { value: "pnl" as Metric, label: t("净盈亏") },
                { value: "reversal" as Metric, label: t("反转率") },
                { value: "trigger" as Metric, label: t("触发率") },
                { value: "avg" as Metric, label: t("平均每轮") },
                { value: "slippage" as Metric, label: t("平均滑点") },
              ]}
              value={metric}
              onChange={setMetric}
              className="ds-segmented--wrap"
            />
          </div>

          <section className="ds-card" style={{ padding: "var(--s-5)", marginBottom: "var(--s-5)" }}>
            <h2 style={{ marginTop: 0 }}>{t("16 格总览")}</h2>
            <GridTable
              cells={view.cells}
              coins={coins}
              metric={metric}
              selected={{ coin: filters.coin, duration: filters.duration }}
              onSelect={(coin, duration) =>
                update(filters.coin === coin && filters.duration === duration ? { coin: null, duration: null } : { coin, duration })
              }
            />
          </section>

          <section className="ds-card" style={{ padding: "var(--s-5)", marginBottom: "var(--s-5)" }}>
            <h2 style={{ marginTop: 0 }}>{t("净值曲线（按日累计）")}</h2>
            <CurveChart curves={view.curves} keys={curveKeys} labels={curveLabels} />
          </section>

          <section className="ds-card" style={{ padding: "var(--s-5)", marginBottom: "var(--s-5)" }}>
            <h2 style={{ marginTop: 0 }}>{t("轮明细")}</h2>
            <div className="filter-row" style={{ marginBottom: "var(--s-3)" }}>
              <Segmented
                options={[
                  { value: "", label: t("全部币种") },
                  ...coins.map((c) => ({ value: c, label: c.toUpperCase() })),
                ]}
                value={filters.coin ?? ""}
                onChange={(v) => update({ coin: v || null })}
                className="ds-segmented--wrap"
              />
              <Segmented
                options={[
                  { value: "", label: t("全部周期") },
                  { value: "5m", label: "5m" },
                  { value: "15m", label: "15m" },
                ]}
                value={filters.duration ?? ""}
                onChange={(v) => update({ duration: (v || null) as Duration | null })}
              />
            </div>
            <div className="filter-row" style={{ marginBottom: "var(--s-3)" }}>
              <Segmented
                options={[
                  { value: "", label: t("全部结局") },
                  ...SCENARIOS.map((s) => ({ value: s, label: scenarioLabel(s) })),
                ]}
                value={filters.scenario ?? ""}
                onChange={(v) => update({ scenario: (v || null) as Scenario | null })}
                className="ds-segmented--wrap"
              />
              <Segmented
                options={[
                  { value: "settled" as Status, label: t("已结算") },
                  { value: "void" as Status, label: t("剔除") },
                  { value: "all" as Status, label: t("已结算 + 剔除") },
                ]}
                value={filters.status}
                onChange={(v) => update({ status: v })}
              />
            </div>
            <CyclesTable
              rows={view.cycles.rows}
              total={view.cycles.total}
              page={view.cycles.page}
              pageSize={view.cycles.pageSize}
              onPage={(page) => setFilters((f) => ({ ...f, page }))}
              onOpen={setOpenId}
              scenarioLabel={scenarioLabel}
            />
          </section>
        </>
      )}

      <ReplayModal id={openId} preview={preview} onClose={() => setOpenId(null)} />
    </main>
  );
}
```

- [ ] **Step 9: 写字典 `lib/i18n/dict/updown.ts` 并登记**

```ts
// /updown 涨跌模拟单字典分片 —— 键 = 中文原文,值 = 英文译文。
// 覆盖 app/updown/*.tsx。「反转率」「净盈亏」等词若已在其它分片出现,英文必须逐字一致
// (lib/i18n/dict.test.ts 跨分片撞车检查)。
export const DICT_UPDOWN: Record<string, string> = {
  "🧪 纸面模拟 · 加密涨跌 5m / 15m": "🧪 Paper simulation · Crypto Up/Down 5m / 15m",
  涨跌模拟单: "Up/Down Sim",
  "窗口前拆分 → 买一 ≤ 止损价即市价卖出（真实盘口逐档撮合、扣吃单费）→ 结算赎回剩余 → 下一窗口重来。":
    "Split before the window → sell at market once the best bid ≤ the stop (walking the real book, taker fee deducted) → redeem the rest at resolution → repeat next window.",
  "🧪 纸面模拟单": "🧪 Paper sim",
  刷新数据: "Refresh data",
  "每 30 秒自动刷新": "Auto-refresh every 30s",
  "更新于 {time}": "Updated {time}",
  "读取中…": "Loading…",
  "读取失败：{error}": "Failed to load: {error}",
  预览需要管理令牌: "Preview requires the admin token",
  "请先在 /manage 验证令牌，再从那里打开本页。": "Verify the token in /manage first, then open this page from there.",
  尚未公开: "Not public yet",
  "这页的数据还没有对外开放。": "This page's data is not open to the public yet.",
  "全部为纸面模拟，不动真金。成交价来自触发后 {delay} 毫秒时的真实买盘逐档撮合并已扣吃单费；拆分视为窗口前完成；录制断线超过 2 秒的窗口已整窗剔除并单独计数；非投资建议。":
    "Paper simulation only, no real money. Fills walk the real bid ladder {delay} ms after the trigger with the taker fee deducted; the split is assumed done before the window; windows with more than 2 s of recorder downtime are voided whole and counted separately; not investment advice.",
  录制状态: "Recorder",
  "在线 · {live} 个市场在录 · {mps} 条/秒": "Online · recording {live} markets · {mps} msg/s",
  "发现停滞 {sec} 秒（≥600 秒引擎扣心跳）": "Discovery stalled for {sec} s (≥600 s withholds the heartbeat)",
  离线: "Offline",
  已停用: "Disabled",
  已记录窗口: "Windows recorded",
  已结算轮: "Cycles settled",
  "剔除轮（断线）": "Voided cycles (downtime)",
  "累计净盈亏 · {variant}": "Cumulative net P&L · {variant}",
  反转率: "Reversal rate",
  "触发 {n} 轮中反转 {r} 轮 · 盈亏平衡 {be}": "{r} reversals in {n} triggered cycles · breakeven {be}",
  "{n} 天": "{n} days",
  "近 {days} 天": "Last {days} days",
  净盈亏: "Net P&L",
  触发率: "Trigger rate",
  平均每轮: "Avg per cycle",
  平均滑点: "Avg slippage",
  "16 格总览": "16-cell overview",
  "币种 \\ 周期": "Coin \\ duration",
  "{n} 轮 · 剔除 {v}": "{n} cycles · {v} voided",
  "格内数字后的「· n」是已结算轮数；反转率括号内是 Wilson 95% 区间。点格子即筛选下方曲线与轮明细。":
    "The “· n” after each number is the settled cycle count; the bracket after a reversal rate is its Wilson 95% interval. Click a cell to filter the curve and cycle table below.",
  "净值曲线（按日累计）": "Equity curve (daily cumulative)",
  暂无已结算数据: "No settled data yet",
  轮明细: "Cycle details",
  全部币种: "All coins",
  全部周期: "All durations",
  全部结局: "All outcomes",
  已结算: "Settled",
  剔除: "Voided",
  "已结算 + 剔除": "Settled + voided",
  未触发: "No trigger",
  止损打在输方: "Loser stopped",
  "止损打在赢方（反转）": "Winner stopped (reversal)",
  两边都触发: "Both stopped",
  暂无轮次: "No cycles yet",
  窗口: "Window",
  市场: "Market",
  触发: "Trigger",
  触发买一: "Trigger bid",
  执行买一: "Exec bid",
  成交均价: "Avg fill",
  滑点: "Slippage",
  费: "Fee",
  赎回: "Redeem",
  结局: "Outcome",
  标记: "Flags",
  "剔除：{reason}": "Voided: {reason}",
  "开盘 15 秒内触发": "Triggered within 15 s of open",
  部分成交: "Partial fill",
  触发未成交: "Triggered, unfilled",
  回放: "Replay",
  "触发列：边 + 窗口内秒偏移；成交均价是逐档加权；滑点 = (止损价 − 成交均价) × 股数。":
    "Trigger column: side + seconds into the window; avg fill is level-weighted; slippage = (stop − avg fill) × shares.",
  上一页: "Prev",
  "第 {page} 页 · 共 {total} 轮": "Page {page} · {total} cycles",
  下一页: "Next",
  "回放 · {slug}": "Replay · {slug}",
  "结算：{winner} 胜 · 断线 {downtime}s · {msgs} 条消息": "Resolved: {winner} won · {downtime}s downtime · {msgs} messages",
  未结算: "Unsettled",
  "路径已按保留期清理，只剩成交记录。": "The path was pruned by retention; only fills remain.",
  "买一价格路径：Up 实线、Down 虚线；横线为止损价；圆点为成交。": "Best-bid paths: Up solid, Down dashed; the horizontal line is the stop; dots are fills.",
};
```

`lib/i18n/dict/index.ts`：加 `import { DICT_UPDOWN } from "./updown";` 与展开 `...DICT_UPDOWN,`（放在 `...DICT_ACCOUNT,` 之后）。
`lib/i18n/dict.test.ts`：顶部 import `DICT_UPDOWN`，`SHARDS` 末尾加 `["updown", DICT_UPDOWN],`。

若 `dict.test.ts` 报某键「跨分片同键异值」（例如「市场」「窗口」「费」「反转率」「净盈亏」「已结算」「上一页」「下一页」在别的分片已有不同英文），**以既有分片的英文为准改本分片的值**，不改别人的。

- [ ] **Step 10: 跑测试、类型检查、构建**

Run: `node node_modules/vitest/vitest.mjs run app/updown lib/i18n && node node_modules/typescript/bin/tsc --noEmit && npm run build:webpack`
Expected: PASS；tsc 无输出；build 成功且输出里出现 `/updown` 路由

- [ ] **Step 11: 本地看一眼（worktree 用终端起 `npm run dev:webpack -- -p 3017`，`.env.local` 写 `DASH_DB=/tmp/updown-smoke.sqlite`）**

打开 `http://localhost:3017/updown`：本地非公开部署 `resolveActor` 恒 admin，应直接看到 KPI 行、16 格、曲线空态与轮明细空态；`?preview=admin` 行为相同。用 `read_page` / `get_page_text` 取证，不要只看截图。

- [ ] **Step 12: 提交**

```bash
git add app/updown lib/i18n/dict/updown.ts lib/i18n/dict/index.ts lib/i18n/dict.test.ts
git commit -m "feat: /updown 涨跌模拟单页面(16 格总览、净值曲线、轮明细、回放)与字典"
```

---

### Task 14: `/manage` 分区「涨跌模拟」

**Files:**
- Create: `app/manage/UpdownSection.tsx`
- Modify: `app/manage/navigation.ts:47-53`（`LINE_SUBS` 末尾加 `{ id: "updown", label: "涨跌模拟" }`）
- Modify: `app/manage/page.tsx`（import + `lineSub === "followdisplay"` 分支之后加一行）

**Interfaces:**
- Consumes: `GET/POST /api/admin/updown`、`authHeaders`（`app/manage/shared.ts`）、`SectionHead`（`app/manage/bits.tsx`）、`agoText` / `timeText`（`shared.ts`）
- Produces: 分区组件 `UpdownSection({ token })`

- [ ] **Step 1: 注册导航与渲染**

`app/manage/navigation.ts` 的 `LINE_SUBS`：

```ts
  { id: "followdisplay", label: "策略中心展示" },
  { id: "updown", label: "涨跌模拟" },
```

`app/manage/page.tsx`：import `UpdownSection from "./UpdownSection";`，在

```tsx
              {lineSub === "followdisplay" && (
                <FollowDisplaySection token={token} />
              )}
```

之后加：

```tsx
              {lineSub === "updown" && <UpdownSection token={token} />}
```

- [ ] **Step 2: 实现 `app/manage/UpdownSection.tsx`**

```tsx
"use client";

import { useCallback, useEffect, useState } from "react";
import type { UpdownSettings } from "../../lib/updown/settings";
import type { RecorderStatus } from "../../lib/updown/store";
import type { Variant } from "../../lib/updown/types";
import { Tag } from "../ui";
import { SectionHead } from "./bits";
import { agoText, authHeaders, timeText } from "./shared";

// 区块:涨跌模拟单(/updown)的录制开关、参数与录制器健康。
// 配置本身走 /api/admin/updown;战绩不在这里再聚合 —— 「全量预览」按钮带令牌打开
// /updown?preview=admin(与策略中心的预览入口同一条纪律:入口只在管理页)。

interface SessionRow {
  id: number;
  window_start: number;
  opened_at: number;
  closed_at: number | null;
  assets: number;
  msgs: number;
  reconnects: number;
  downtime_ms: number;
  error: string | null;
}

interface Payload {
  settings: UpdownSettings;
  defaults: UpdownSettings;
  variants: Variant[];
  status: RecorderStatus | null;
  overview: { byStatus: Record<string, number>; settled24h: number; void24h: number; sessions: SessionRow[] };
}

export default function UpdownSection({ token }: { token: string }) {
  const [data, setData] = useState<Payload | null>(null);
  const [draft, setDraft] = useState<UpdownSettings | null>(null);
  const [coinsText, setCoinsText] = useState("");
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/updown", { headers: authHeaders(token) });
      const body = (await res.json()) as Payload & { error?: string };
      if (!res.ok) {
        setLoadErr(body.error ?? `HTTP ${res.status}`);
        return;
      }
      setLoadErr(null);
      setData(body);
      setDraft(body.settings);
      setCoinsText(body.settings.coins.join(", "));
    } catch (e) {
      setLoadErr(e instanceof Error ? e.message : String(e));
    }
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  const save = async () => {
    if (!draft) return;
    setSaving(true);
    setNote(null);
    try {
      const coins = coinsText.split(/[\s,]+/).map((c) => c.trim().toLowerCase()).filter(Boolean);
      const res = await fetch("/api/admin/updown", {
        method: "POST",
        headers: { ...authHeaders(token), "content-type": "application/json" },
        body: JSON.stringify({ ...draft, coins }),
      });
      const body = (await res.json()) as Payload & { error?: string };
      if (!res.ok || !body.settings) {
        setNote(body.error ?? "保存失败");
        return;
      }
      setData(body);
      setDraft(body.settings);
      setCoinsText(body.settings.coins.join(", "));
      setNote("已保存");
    } finally {
      setSaving(false);
    }
  };

  if (!data || !draft) {
    return (
      <section className="ds-card" style={{ padding: "var(--s-5)", marginBottom: "var(--s-5)" }}>
        <SectionHead title="🧪 涨跌模拟单" />
        {loadErr && <div className="ds-callout ds-callout--error" style={{ marginBottom: "var(--s-3)" }}>{loadErr}</div>}
        <div className="ds-empty">{loadErr ? "读不到涨跌模拟配置。" : "正在读取涨跌模拟配置…"}</div>
      </section>
    );
  }

  const st = data.status;
  // 状态行可能来自旧版本引擎:sessions 不是数组时按空处理,别让运营页崩。
  const sessions = Array.isArray(st?.sessions) ? st.sessions : [];
  const connected = sessions.filter((s) => s.connected).length;
  const num = (key: "execDelayMs" | "pathRetentionDays" | "cycleRetentionDays", v: string) =>
    setDraft({ ...draft, [key]: Number(v) });

  return (
    <section id="updown" className="ds-card" style={{ padding: "var(--s-5)", marginBottom: "var(--s-5)", scrollMarginTop: "var(--s-6)" }}>
      <SectionHead
        title="🧪 涨跌模拟单"
        aside={
          st?.enabled ? (
            connected > 0 ? <Tag variant="up">录制中 · {st.liveMarkets} 市场 · {st.msgsPerSec} 条/秒</Tag> : <Tag variant="down">已启用但无连接</Tag>
          ) : (
            <Tag>未启用</Tag>
          )
        }
        hint="加密 5m / 15m Up or Down 的拆分 + 止损纸面模拟。开关只控制录制器开不开 WebSocket;循环本身始终跳动,健康页可见 updown_sim。"
      />

      {loadErr && <div className="ds-callout ds-callout--error" style={{ marginBottom: "var(--s-3)" }}>{loadErr}</div>}

      <div className="ds-callout ds-callout--warn" style={{ marginBottom: "var(--s-4)" }}>
        <b>本金与延迟只影响之后开的轮</b>
        {"：每轮把自己的本金记在行里,改参数不会重写历史。断线超过 2 秒的窗口整窗剔除(void),这是诚实而非故障;重启引擎会让当窗全部剔除。"}
      </div>

      <div className="ds-label" style={{ marginBottom: "var(--s-3)" }}>开关</div>
      <div className="filter-row" role="group" aria-label="涨跌模拟开关" style={{ marginBottom: "var(--s-4)" }}>
        {(
          [
            ["enabled", "启用录制(开 WebSocket、挂起各轮、结算)"],
            ["publicVisible", "对公众可见(/updown 对匿名访客开放)"],
            ["showControlGroup", "对照组对公众可见(第二阶段的 cancel 变体)"],
          ] as const
        ).map(([key, label]) => (
          <label key={key} className="ds-btn ds-btn--sm" style={{ cursor: "pointer", fontWeight: 400 }}>
            <input type="checkbox" checked={draft[key]} onChange={(e) => setDraft({ ...draft, [key]: e.target.checked })} />
            {label}
          </label>
        ))}
      </div>

      <div className="ds-label" style={{ marginBottom: "var(--s-3)" }}>参数</div>
      <div className="filter-row" style={{ marginBottom: "var(--s-4)", gap: "var(--s-3)", flexWrap: "wrap" }}>
        <label className="ds-hint">
          币种(逗号分隔)
          <input className="ds-input" style={{ marginLeft: 6, minWidth: 320 }} value={coinsText} onChange={(e) => setCoinsText(e.target.value)} />
        </label>
        <label className="ds-hint">
          5m 本金 $
          <input className="ds-input" type="number" min={1} style={{ marginLeft: 6, width: 90 }} value={draft.notional["5m"]} onChange={(e) => setDraft({ ...draft, notional: { ...draft.notional, "5m": Number(e.target.value) } })} />
        </label>
        <label className="ds-hint">
          15m 本金 $
          <input className="ds-input" type="number" min={1} style={{ marginLeft: 6, width: 90 }} value={draft.notional["15m"]} onChange={(e) => setDraft({ ...draft, notional: { ...draft.notional, "15m": Number(e.target.value) } })} />
        </label>
        <label className="ds-hint">
          执行延迟 ms
          <input className="ds-input" type="number" min={0} max={5000} style={{ marginLeft: 6, width: 90 }} value={draft.execDelayMs} onChange={(e) => num("execDelayMs", e.target.value)} />
        </label>
        <label className="ds-hint">
          路径保留天
          <input className="ds-input" type="number" min={1} max={365} style={{ marginLeft: 6, width: 80 }} value={draft.pathRetentionDays} onChange={(e) => num("pathRetentionDays", e.target.value)} />
        </label>
        <label className="ds-hint">
          轮明细保留天
          <input className="ds-input" type="number" min={1} max={3650} style={{ marginLeft: 6, width: 80 }} value={draft.cycleRetentionDays} onChange={(e) => num("cycleRetentionDays", e.target.value)} />
        </label>
      </div>

      <div className="filter-row" style={{ marginBottom: "var(--s-5)" }}>
        <button className="ds-btn" onClick={() => void save()} disabled={saving}>
          {saving ? "保存中…" : "保存"}
        </button>
        {note && <span className="ds-hint">{note}</span>}
        <a className="ds-btn" href="/updown?preview=admin" target="_blank" rel="noopener" title="以管理身份打开 /updown(需要本浏览器已验证过管理令牌)">
          打开 /updown 全量预览 ↗
        </a>
      </div>

      <div className="ds-label" style={{ marginBottom: "var(--s-3)" }}>变体(第一阶段固定在代码里)</div>
      <div className="filter-row" style={{ marginBottom: "var(--s-4)" }}>
        {data.variants.map((v) => (
          <Tag key={v.code} variant={v.primary ? "brand" : "default"}>
            {v.code} · 止损 {v.stopPrice} · {v.policy === "keep" ? "第二止损保留" : "第二止损撤销"}
          </Tag>
        ))}
      </div>

      <div className="ds-label" style={{ marginBottom: "var(--s-3)" }}>录制器</div>
      <div className="ds-table-wrap" style={{ marginBottom: "var(--s-4)" }}>
        <table className="ds-table">
          <thead>
            <tr>
              <th>状态写入</th>
              <th className="is-right">连接</th>
              <th className="is-right">在录市场</th>
              <th className="is-right">待结算</th>
              <th className="is-right" title="发现层连续找不到市场的停滞秒数 / 批次数;停滞 ≥600 秒引擎扣心跳,健康页判红">发现停滞</th>
              <th className="is-right">市场状态计数</th>
              <th className="is-right">24h 结算 / 剔除</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td data-label="状态写入">{st ? agoText(st.updatedAt) : "—"}</td>
              <td className="is-right" data-label="连接">{connected} / {sessions.length}</td>
              <td className="is-right" data-label="在录市场">{st?.liveMarkets ?? 0}</td>
              <td className="is-right" data-label="待结算">{st?.pendingSettlement ?? 0}</td>
              <td className="is-right" data-label="发现停滞">
                {(st?.discoveryStallSec ?? 0) > 0 ? (
                  <span className="down">{st?.discoveryStallSec}s / {st?.discoveryFailStreak ?? 0} 批</span>
                ) : (
                  <span className="muted">正常</span>
                )}
              </td>
              <td className="is-right" data-label="市场状态计数">
                {Object.entries(data.overview.byStatus).map(([k, n]) => `${k}:${n}`).join(" · ") || "—"}
              </td>
              <td className="is-right" data-label="24h 结算 / 剔除">{data.overview.settled24h} / {data.overview.void24h}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <div className="ds-label" style={{ marginBottom: "var(--s-3)" }}>最近连接会话</div>
      <div className="ds-table-wrap">
        <table className="ds-table">
          <thead>
            <tr>
              <th>窗口</th>
              <th>打开</th>
              <th>关闭</th>
              <th className="is-right">订阅</th>
              <th className="is-right">消息</th>
              <th className="is-right">重连</th>
              <th className="is-right">断线 ms</th>
            </tr>
          </thead>
          <tbody>
            {data.overview.sessions.map((s) => (
              <tr key={s.id}>
                <td data-label="窗口">{timeText(s.window_start)}</td>
                <td data-label="打开">{timeText(s.opened_at)}</td>
                <td data-label="关闭">{s.closed_at ? timeText(s.closed_at) : <span className="faint">进行中</span>}</td>
                <td className="is-right" data-label="订阅">{s.assets}</td>
                <td className="is-right" data-label="消息">{s.msgs}</td>
                <td className="is-right" data-label="重连">{s.reconnects}</td>
                <td className="is-right" data-label="断线 ms">{s.downtime_ms}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="note-strip">每个 5 分钟窗口一条连接,提前 30 秒打开、结束后 5 秒关闭;断线毫秒是该窗口内没有连接的时间。</div>
      </div>
    </section>
  );
}
```

（`/manage` 不走 i18n，硬编码中文与其它分区一致。若 `ds-input` 类不存在，改用 `className="ds-field"` 或与 `MarketCardSection.tsx` 里数字输入同款的类名。）

- [ ] **Step 3: 类型检查与既有运营页测试**

Run: `node node_modules/typescript/bin/tsc --noEmit && node node_modules/vitest/vitest.mjs run app/manage`
Expected: tsc 无输出；PASS

- [ ] **Step 4: 本地看一眼**

`http://localhost:3017/manage` → 对外产出 → 涨跌模拟：开关、参数、录制器表、会话表都在；勾「启用录制」保存后 10 秒内日志出现 `[updown] session open`。

- [ ] **Step 5: 提交**

```bash
git add app/manage/UpdownSection.tsx app/manage/navigation.ts app/manage/page.tsx
git commit -m "feat: /manage 新增「涨跌模拟」分区(开关/参数/录制器健康/会话)"
```

---

### Task 15: 文档同步与全量验证

**Files:**
- Modify: `CHANGELOG.md`（`## Batches` 之后插入新批次）
- Modify: `docs/api-access.md`（`## 16. 变更记录` 首条）
- Modify: `ARCHITECTURE.md:55`（循环图）与紧随其后的说明
- 既有索引已在设计 / 计划落盘时登记（`docs/README.md`）

- [ ] **Step 1: CHANGELOG**

在 `## Batches` 下一行插入：

```markdown
### 2026-10-13 — Up/Down sim (`/updown`): a paper batch-simulator for the crypto 5m / 15m "Up or Down" markets

A new subsystem, deliberately separate from the strategy centre: it does not follow wallets. Every
5-minute and 15-minute "Up or Down" window on eight coins (BTC/ETH/SOL/XRP/DOGE/BNB/HYPE/ZEC) is
simulated as one cycle of a mechanical strategy — split a fixed notional into equal Up and Down shares
before the window, arm a stop on each side at window start (best bid ≤ 0.10 ⇒ sell at market), redeem
whatever is left at resolution, repeat. Fills walk the **real** bid ladder observed over the CLOB
market WebSocket 250 ms after the trigger and pay the market's own `crypto_fees_v2` taker fee; slippage
versus the stop price is recorded per fill. Windows with more than two seconds of recorder downtime are
voided whole rather than guessed. Phase one runs the single variant `stop10_keep` ($20 per 5m cycle,
$60 per 15m) and shows 16 equity curves; the variant grid (four stop levels × keep/cancel second stop)
is phase two. New loop `updown_sim` (10 s), four tables (`updown_markets` / `updown_cycles` /
`updown_daily` / `updown_sessions`), page `/updown` (not in the nav, hidden from the public until the
`/manage` toggle is flipped), `/manage → 对外产出 → 涨跌模拟`. Design:
`docs/plans/2026-10-13-updown-sim-design.md`.
```

- [ ] **Step 2: api-access.md §16**

在 `## 16. 变更记录` 下的第一条之前插入：

```markdown
- **2026-10-13** 涨跌模拟单（`/updown`）上线。站内页面馈送 `GET /api/updown`、
  `GET /api/updown/cycle/[id]` 与运营接口 `/api/admin/updown` **不在本契约内**（与 `/api/follow`
  同款：随展示配置与管理令牌变化，不承诺字段稳定）。本契约内的端点与字段无任何变化。
```

- [ ] **Step 3: ARCHITECTURE.md**

把循环图里的

```text
     ║  market-daily 30m                    ║
```

改成

```text
     ║  market-daily 30m ── updown-sim 10s  ║
```

并在图后 `The two paths meet at exactly one place` 段落之前加一句：

```markdown
`updown_sim` is the one loop that holds a long-lived upstream connection (the CLOB market WebSocket,
one connection per 5-minute window, see `lib/updown/recorder.ts`); it still only ever talks to the
dashboard through SQLite, and its live status is written to the `config` table each tick for the same
reason.
```

- [ ] **Step 4: 全量验证**

Run:

```bash
node node_modules/vitest/vitest.mjs run
node node_modules/typescript/bin/tsc --noEmit
npm run build:webpack
git status --short
```

Expected: 全部测试通过（基线 2410+ 加本计划新增约 60 例）；tsc 无输出；构建成功；工作树除本批次改动外无噪声（子代理触碰过的文件若只是 Prettier 格式噪声，`git checkout --` 还原）。

- [ ] **Step 5: 提交文档**

```bash
git add CHANGELOG.md docs/api-access.md ARCHITECTURE.md
git commit -m "docs: 涨跌模拟单 CHANGELOG / API 变更记录 / 架构图"
```

- [ ] **Step 6: 推送与 PR（需用户确认后执行）**

```bash
git push -u origin claude/polymarket-strategy-simulator-93b3a7
gh pr create --title "feat: 涨跌模拟单 /updown(加密 5m/15m 拆分+止损纸面批量模拟,第一阶段)" --body-file - <<'EOF'
## 摘要
- 新子系统:CLOB WebSocket 按 5 分钟窗口录制 8 币 × 5m/15m Up or Down 盘口,纸面模拟「窗口前拆分 → 买一 ≤ 0.10 市价止损(真实阶梯逐档撮合、250ms 执行延迟、扣 crypto_fees_v2 吃单费)→ 赎回剩余」,逐窗归档。
- 第一阶段只跑 `stop10_keep`(5m $20 / 15m $60),16 条曲线;8 变体网格留第二阶段(码已冻结)。
- 新循环 `updown_sim`(10s,进健康阈值表)、四张表、`/updown` 独立页(不进导航、公开可见默认关)、`/manage → 对外产出 → 涨跌模拟`。
- 设计:docs/plans/2026-10-13-updown-sim-design.md;计划:docs/plans/2026-10-13-updown-sim-implementation.md(含压测结果)。

## 合并前请确认
- 可在 /manage 调的:执行延迟(默认 250ms)、每轮金额(5m $20 / 15m $60)、币种、公开可见 / 对照组开关、路径保留 7 天 / 轮明细 90 天。写死在代码里的:断线累计 > 2 秒整窗 void(`DOWNTIME_VOID_SEC`)、窗口开始 15 秒内触发打 `early_trigger`、发现停滞 600 秒扣心跳。
- 页面馈送端点不进 api-access 契约(§16 已注明)。

## 部署后
1. `/manage → 对外产出 → 涨跌模拟` 勾「启用录制」保存。
2. `/status` 看 `updown_sim` 心跳;日志看 `[updown] session open / armed / fill / ended / settled`。
3. 24 小时后看 `/manage → 对外产出 → 涨跌模拟` 的 void 计数、每分钟消息数、stuck 数与录制器表的「路径存储 N MB / M 市场」(路径 gzip 后实测约 17–32 MB/天,7 天保留的稳态约 120–220 MB;明显偏大就调低「路径保留天」);7 天后读 `/updown` 的 16 格。

## 测试
- `npm test` / `npm run typecheck` / `npm run build:webpack` 全绿(见 CI)。
EOF
```

---

## 自审记录（写计划时）

- **规格覆盖**：设计 §3 语义 → Task 4/5；§5 架构 → Task 2/3/6/9/10；§6 数据流 → Task 10；§7 数据模型 → Task 7/8；§8 API → Task 12；§9 页面 → Task 13；§10 运营页 → Task 14；§11 测试 → 各任务 Step 1；§12 第一阶段第 1 步压测 → Task 0、第 5 步文档 → Task 15；§13 风险里的「增量语义 / PONG / 工作线程」三个分支 → Task 0 Step 3 表与 Task 3 / 9 / 11 的分支说明。
- **占位符**：无 TBD / TODO；每个代码步骤都给了完整代码。
- **类型一致性**：`Fill` 字段 snake_case 贯穿 cycle / store / read / 页面；`Trigger {side, tsMs}` 在 cycle / store / read 一致；`SessionStatus.startedAtMs` 在 recorder 与 loop 测试的 FakeSession 一致；`settleMarket` 返回数；`endMarket` 的 `voidReason` 语义在 loop 三处调用一致；`CellStats.coin/duration` 在 `by="variant"` 时为 null，页面只在 `cells` 上按 coin 索引。

## 执行期审查修订（Task 12–14，2026-10-14）

执行时由任务审查发现、经裁决并入实现的偏离；正文代码块未逐一改写，以此节与实现为准。

**Task 12（端点）**

- `app/api/updown/cycle/[id]/route.test.ts` 补三条：对照轮用 `vi.mock` 把 `stop10_cancel` 注册进 `VARIANTS`（路由的放行集合只从注册表推导，未注册码连管理员也 404，所以「只往库里开一轮」测不到）；匿名 404 / 主组 200 / 管理员 200；`Vary` 在隐藏 404 与管理员 200 两处断言；`publicVisible` + `showControlGroup` 同开时匿名看对照轮 → 200。
- `lib/updown/read.test.ts` 第二用例补 `pendingSettlement === 0`（钉住「ended 市场但轮全 void 不计」的 EXISTS 谓词）。
- `UpdownView` 新增 `execDelayMs: number`（来自设置），供页面免责声明读当前执行延迟（见 Task 13 第 2 条）。

**Task 13（页面）**

1. 曲线：每个日点补画小圆点（`smoothCurvePath` n=1 只有 `M`，单日点序列原本不可见，上线首日必现）；`tMax === tMin` 时时间域 ±1 天，免得唯一刻度压到 y 轴标签。
2. 免责声明的执行延迟读 `view.execDelayMs`，不再写死 250。
3. 筛选状态按设计文档 §9 走 `app/urlQuery.ts`（`parseNumParam` / `parseChoiceParam` / `buildQueryString` / `replaceUrlQuery`），不再在 `page.tsx` 内联重写；hash 得以保留。
4. 页面统一用 `view.query.variant`（格子过滤、曲线键、KPI 与头部标签），删掉写死的 `PRIMARY`。
5. 回放止损线取 `variantByCode(code)?.stopPrice`，取不到不画（不再切字符串、不再静默回落 0.10）。
6. 滑点三处（格子 / 轮明细 / 回放表）统一 `fmtUsd(x, 3)`：成本项不带 `+`，负值 U+2212。
7. 刷新失败保留上一份视图，另起 `loadError` 提示条（30 秒自动刷新下一次抖动不再清空看板）。
8. `page > 1` 且本页为空时仍渲染分页条（陈旧 `?page=N` 链接能回到第 1 页）。
9. `<ReplayModal key={openId}>` 每次打开重新挂载；弹窗错误文案带「读取失败：」前缀；fetch 效果带 `cancelled` 标志防过期响应。
10. `page.tsx` 用 `isPreviewRequested`（`app/follow/previewMode.ts`）判断 `?preview=admin`。
11. 字典英文按跨分片撞车规则改 3 处（`auto-refreshes every 30s` / `{n} d` / `Net PnL`），并统一「Cumulative net PnL · {variant}」。
12. 剔除原因保留原始码（稳定标识符，运营页同码），不翻译。

留给终审/二期：轮明细「首笔成交 vs 整轮合计」混排、曲线刻度本地时区 vs UTC 日点、「16 格总览」写死格数、页面层无 format 之外的测试。

**Task 14（运营分区）**

1. 文案按实现改正：会话「结束后 30 秒关闭」（`SESSION_LINGER_SEC`，brief 误写 5 秒）；「启用录制」管整条链路——关掉时在录窗口整窗剔除、结算停止，不只是 WebSocket；未关闭的会话行显示「未关闭」、计数「—」（计数只在连接关闭时落库）；publicVisible / showControlGroup / 发现停滞三处说明补全；保存失败行内提示。
2. 状态卡按设计 §10 补列：最后消息距今（会话 `lastMsgMs` 最新值）、每分钟消息数（`msgsPerSec × 60`，页头 Tag 同单位）、`stuck` 数（`overview.byStatus.stuck`，> 0 标红）。
3. 页头 Tag：`updatedAt` 超过 60 秒先判「状态陈旧」，再看 enabled；状态行为 null 显示「无状态」。
4. 引擎重启扫尾：新增 `store.closeStaleSessions(db, nowSec, reason)`（`closed_at IS NULL` 的会话行统一写 `closed_at` + `error`），runner 第一拍不论开关执行一次（`sessions.size === 0` 守卫），日志 `[updown] closed N stale sessions (engine_restart)`；会话表对这类行标 `· engine_restart`。
5. 会话行是否「计数未落库」按 `error === "engine_restart"` 判断，不按 error 真值。

留给终审/二期：`writeStatus` 只累加仍在 Map 里的会话，旧窗口关闭那一拍 `msgsPerSec` 读 0（建议按会话增量）；运营页文案写死引擎常量（建议抽 `lib/updown/constants.ts` 或对表测试）；400 不指明字段、全角逗号、整数 step；分区不自动刷新。

**终审修复波（整分支终审的 5 条 Important + 裁决并入的 minor，F1–F6，2026-10-14）**

1. F1 结算拉取不再卡拍：`settle()` 每拍只取按 `window_end` 最早的 `SETTLE_BATCH_MAX = 40` 个待结算市场；meta 拉取改为与发现层同款的单次在飞 + `Promise.race` 预算（`SETTLE_WAIT_MS = 3000`）——超时本拍不结算、拉取继续在飞（返回时 `getMarketMeta` 已写进 `market_meta` 缓存，下一拍重新请求即命中），在飞期间不起第二次；`[updown] settlement meta fetch in flight (N pending, waited Xms)` 每分钟至多一行（N = 本拍要结算的市场数，X = 这次拉取已在飞的毫秒数）。设计 §6「结算每分钟至多 1 次分块请求」改写为实际行为（缓存 TTL 30 秒、closed 行永久缓存、每拍至多 40 个、每拍最多等 3 秒）。
2. F2 stuck 不再是终态：`STUCK_RETRY_SEC = 3600`，每小时把 `window_end` 最早的至多 40 个 stuck 市场并进同一次 meta 拉取，终局可用即经同一路径 `settleMarket`（本就接受 stuck 行）；仍不可用的留在 stuck、不重标、不逐个再点名，每次复查一行 `[updown] stuck sweep: N retried, M settled`；复查按派出计次（复查批次交给一次新拉取即算这小时复查过，拉取超时也等下一小时；上一次还在飞、没派出的不算，下一拍再派；修复轮 2 定），runner 第一拍即复查。`price_unusable` 判 stuck 的 warn 附 `cid` 与 `PRICE_UNUSABLE_REMEDY`。设计 §3 同步。
3. F3 路径压缩存储：`updown_markets.path_json TEXT` → `path_gz BLOB`（gzip level 6；`store.endMarket` 压缩、`read.getCycleDetail` 解压，`PathJson` 类型与页面 / 回放不变，解不开的记 warn 按无路径返回）；建表守卫对本分支早期建出的 dev 库 `ALTER TABLE updown_markets ADD COLUMN path_gz BLOB`（`PRAGMA table_info` 判断，幂等，从不删列）；`pruneRetention` 置空 `path_gz`；默认 `pathRetentionDays` 14 → 7（zod 区间不变）；`/api/admin/updown` 的 `overview` 加 `pathBytes`（`COALESCE(SUM(LENGTH(path_gz)), 0)`）与 `pathMarkets`（`COUNT(path_gz)`），`/manage` 录制器表加「路径存储 N MB / M 市场」列；下方 PR 正文「部署后」第 3 步与「合并前请确认」的保留天数同步。实测（设计 §7 两张表，抛弃式生成器复现了终审给出的原始体积）：

   | 窗口 | 原始 JSON（低侧 30% / 50% / 70%） | gzip level 6 | 压缩比 |
   | --- | --- | --- | --- |
   | 5m | 16.5 / 22.6 / 28.7 KB | 3.8 / 5.5 / 7.2 KB | 4.0–4.4× |
   | 15m | 49.3 / 67.6 / 86.0 KB | 10.4 / 15.4 / 20.1 KB | 4.3–4.7× |

   每天（2304 个 5m + 768 个 15m 窗口）：未压缩 75.9 / 104.1 / 132.3 MB → gzip 16.8 / 24.4 / 31.9 MB；稳态由约 1.06–1.85 GB（未压缩 × 14 天）降到约 117–223 MB（gzip × 7 天）。偏离：brief 写的 `COUNT(path_gz IS NOT NULL)` 在 SQLite 里数的是全部行（该表达式恒为 0 / 1、从不为 NULL），实现取其本意用 `COUNT(path_gz)`（测试里 3 个市场 2 个有路径，字面写法会得 3）。
4. F4 `market_meta` 随市场裁剪：`store.pruneRetention` 整体包进 `db.transaction`，删到期 `updown_markets` 之前先 `DELETE FROM market_meta WHERE condition_id IN (SELECT condition_id FROM updown_markets WHERE window_end < ?)`（轮明细保留期的截止点）；返回值加 `metas`，`[updown] prune … metas=N` 与其它计数同一行。`market_meta` 是共享表，且有读者直接读表、不会重拉：`lib/channelScorecard.ts` 全表读、按告警 `payload.conditionId` 关联费率（行没了那条告警就成 fee-unknown、永久剔出战绩），`lib/seo.ts` 按 condition_id 读单行；所以被 `alerts` 的 `payload.conditionId` 引用的行一律保留（告警守卫，修复轮 2 加；`json_valid` 先挡坏 payload，免得 `json_extract` 抛 malformed JSON 让整次裁剪回滚）。设计 §6 第 7 步同步。
5. F5 页面「标记」筛选（此前未登记的偏离）：设计 §3「`early_trigger` 统计默认包含、页面可筛」与 §9「轮明细表：筛选币 / 周期 / 结局 / 日期 / 标记」承诺的 flag 筛选，`read.ts` 早已实现（`?flag=early_trigger|partial|unfilled`），但 Task 13 的 `page.tsx` 漏接（`Filters` / `readFilters` / `filterEntries` 都没有 `flag`），页面与 URL 都到不了 API。现于轮明细筛选区加第四个 Segmented「标记」（全部 / 开盘 15 秒内触发 / 部分成交 / 触发未成交，`ariaLabel`「标记」），`readFilters` 经 `parseChoiceParam` 读、`filterEntries` 在「全部」时省略，随其它筛选写回 URL 并传给 `/api/updown`；字典补「全部: All」（与 home / alerts 分片同键同值，撞车规则通过），其余三个标记与「标记」沿用轮明细表已有词条。
6. F6 循环 / 录制器小项：(a) `arm()` 挂起时若该窗口的连接已开着却没订阅这个市场的 token（市场在连接打开之后才被发现，如中途加币种），记一行 `[updown] armed but unsubscribed <slug> (window session already open)`，让随后的 300 秒断线 void 能从日志解释；判断取 `windowStart(max(now, window_start), "5m")` 那条连接，连接还没开的（重启恢复在第 1 步重新挂起、第 4 步才开连接并订上）不报。(b) `recorder.ts` 的 `warnOnce` 改为按 key 节流 `warnThrottled`（每 60 秒至多一行，`WARN_THROTTLE_MS`），下一次放行的行末带出压下的条数，`errors` 照常逐条累加；三处调用（连接失败 / 非 JSON 帧 / 消息处理失败）一并换成节流——只改 `apply` 一处会让另两类持续故障同样首行之后不可见。(c) `updown_sessions` 加 `errors` / `skipped`（`INTEGER NOT NULL DEFAULT 0`，与 F3 同一补列守卫），`closeSessionRow` 增两个字段、`closeSession` 落 `status().errors / skipped`，`[updown] session close` 日志同带；`/api/admin/updown` 会话查询带出两列，`/manage` 会话表加「错误」列（未落库的行「—」，非 0 标红）。顺带：F3 的「路径存储」在有数据但不足 0.01 MB 时显示「<0.01 MB」（刚启用的头几分钟不再显示成「0.00 MB」）。设计 §7 会话表列同步。
7. 修复轮 1（复审裁决，改写第 1、2 条的选批方式）：(a) 每拍固定取 `window_end` 最早的 40 个会队头阻塞——前 40 个一直拿不到终局时，后面的要等它们满 24 小时判 stuck。runner 改为内存里记 `lastCheckedSec: Map<conditionId, 秒>`（重启清空），候选 = 全部待结算市场，按 `lastCheckedSec ?? 0` 升序（从没查过的最先）、同档按 `window_end` 升序取至多 40 个；只有真拿到 meta 的那一批才记检查时刻（超时 / 在飞 / 失败的不记），结清即删，每小时复查时顺手清掉已离开待结算与 stuck 两个集合的记录；每小时的 stuck 复查用同一套轮转。(b) `store.listSettleable` 与新增的 `store.listStuck` 只取 `condition_id, slug, coin, duration, window_start, window_end, status`（`SettleCandidate`），不再带出 `path_gz`；新增 `store.countSettleable`（与 `listSettleable` 共用同一段 WHERE，`COUNT(*)`）供状态行的「待结算」；`listSettleable` 去掉第 1 条加的 `limit` 参数（选批改在 runner 里做）。设计 §3、§6 同步。
8. 修复轮 2（复审裁决）：(a) stuck 复查改按派出计次——`lastStuckSweepSec` 在复查批次交给一次新拉取（此刻没有在飞的）时即记下，拉取超时也等下一小时，不再每拍到点、每拍让唯一那次拉取带着至多 40 个 stuck id 拖着整批超时；上一次还在飞（没派出）不算；轮转不变。(b) `pruneRetention` 删 `market_meta` 时排除被告警引用的 condition_id（`NOT IN` 子查询取 `alerts.payload` 的 `$.conditionId`，先 `json_valid`、非空才算）；第 4 条同步。

**线上事故修复（2026-10-14，用户批准的生产修复）**

线上 7 天 328 窗只有 8 窗结算、320 窗 void（`downtime` 为主）：每个 5 分钟窗口一条 `/ws/market` 连接订阅 16 个市场 32 个 token（≈2,500 条/秒、1 MB/秒），被服务端以 `1013 slow consumer` 反复断开，每次重连 ≈1 秒缺口、每窗累计 4–20 秒。证据与修法见设计 §16；以下以实现为准（正文 Task 9 / 10 / 14 的代码块未逐一改写）：

1. `loop.ts`：会话表改为按 `conditionId`；`arm()`（含第 1 步重启恢复）为该市场开连接（`assets` 恰两 token、`label` = slug），`endLive()` 算完覆盖率即关并落 `closeSessionRow`（含 `last_close`）；停用分支与 `shutdown()` 关全部。删除第 4 步（按 5 分钟窗口开关连接）、`SESSION_LEAD_SEC` / `SESSION_LINGER_SEC` / `CLOSED_SESSION_KEEP_SEC` / `closedSessions` / 「armed but unsubscribed」告警，以及只为这一步服务的 `store.marketsForWindow`。覆盖率 = 头部缺口 + 本市场连接 `downtimeMsWithin(max(start, armedAt), end)`，没有会话记录 = 整窗未覆盖。开连接放在 `arm()` 最后且不吞异常：抛错时市场已 live、没有会话 → 收尾整窗 void，该拍失败、引擎不打心跳（与旧版同一故障姿态）。
2. 速率：`writeStatus` 按会话增量求和，关闭会话的最后一段经 `closedDelta` 计入本拍；状态行 `sessions[]` 加 `conditionId` / `slug`（`windowStart` = 市场窗口起点）；单连接本拍 > `WS_RATE_WARN_PER_SEC = 1500` 记 `[updown] ws rate …`，每市场每 60 秒至多一行。顺带解决遗留清单的 Task 10「关会话拍 msgsPerSec 归 0」「15m 市场在边界 60 秒双订阅 msg_count 虚高 / 双投递」与 Task 14「writeStatus 按会话增量算消息速率」。
3. `recorder.ts`：默认退避 `[0, 500, 1000, 2000, 4000, 8000]`；`onopen` 记 `openedAtMs`，`teardown` 时这条连接存活（open 到断线起点，判死回溯到最后一帧）≥ `RESET_BACKOFF_AFTER_MS = 5000` 才把 `attempt` 归零（原为 open 即归零）。另加可选 `label`（只进日志），`ws closed` 行带 `lived=` 与下次重连延迟。订阅帧 / PING 协议不变。
4. `store.ts` / `schema.ts`：`updown_sessions` 加 `condition_id TEXT`、`last_close TEXT`（建表 + `ADDED_COLUMNS` 补列守卫，旧行 NULL）；`openSessionRow` 增 `conditionId`（必填），`closeSessionRow` 增 `lastClose`（`store.lastCloseText`：`"<code> <reason>"`，判死 `"- silent"`，空 reason 写 `-`，没断过线为 null）。会话行的 `downtime_ms` 按该市场窗口 `[window_start, window_end)` 算。
5. `/api/admin/updown` 会话查询带出 `condition_id` / `last_close`，`LEFT JOIN updown_markets` 取 `slug`，`LIMIT 10 → 40`；`/manage` 会话表首列改「市场」、加「最近关闭」列（`1013` 标红），展示逻辑抽到 `app/manage/updownSessionView.ts` 并单测；说明条改写为实际行为。
6. 真网冒烟（2026-10-14 04:41–05:04 UTC，本机经沙箱代理）：brief 写的 `npm run dev:webpack -- -p 3018` 起不来 —— 沙箱拒绝监听本地端口（`listen EPERM: operation not permitted 0.0.0.0:3018`），且同一 worktree 的 3000 端口 dev server 持有 Next 16 的 `.next/dev/lock`；改用抛弃式 harness（仓库外）在进程内跑同一个 `createUpdownRunner`（真 gamma、真 WebSocket、临时库、10 秒一拍），`/api/admin/updown` 与 `/api/updown` 以 `Request` 直调路由处理函数。结果：完整录到的 32 个市场窗口（5m 04:45 / 04:50 / 04:55 三窗 × 8 币 + 15m 04:45 一窗 × 8 币）**全部 downtime < 2 秒、0 个因断线 void**（29 个 0 秒；BTC 5m 三窗各 1.06–1.17 秒）；前两个 5m 窗 16 轮全部结算（gamma 在窗口结束约 5.5 分钟后才给终局，后两窗在冒烟结束时仍待结算）。64 条会话共 3 次断线，全在 BTC 5m：`1013 slow consumer: send buffer full` ×2（存活 127.5 / 161.3 秒）、`1006` ×1（存活 155.2 秒），均 0 ms 立即重连、经本机代理 1.1 秒重新连上；单连接整段平均（状态行 10 秒采样）：BTC 5m 三窗 590 / 786 / 512 条/秒（均值约 629）、BTC 15m 477 条/秒、其余市场 ≤ 255 条/秒；10 秒峰值 1,561 条/秒（BTC 15m，告警行如期触发 1 次），全部连接合计平均 2,019 条/秒、峰值 3,978 条/秒。说明单个 BTC 市场在本机代理链路上仍偶发慢消费者断开，但每次缺口远小于 2 秒；线上直连的重连更快，部署后以 `/manage` 的「最近关闭」列与 `grep "ws closed"` 复核。

**止损时点统计（2026-10-14，用户批准的增量功能）**

简报 `.superpowers/updown-stoptime/brief.md`：每一轮说清止损发生在窗口内第几秒，并做成可统计、可导出的维度。四个提交：`1a3c0c8` 列与回填 → `826e781` 统计与页面 → `c399a01` CSV 导出 → 本节所在的文档提交。设计 §3（口径）/ §7（列）/ §8（端点）/ §9（弹窗）/ §17（导出）已按实现写；以下是执行期相对简报的裁决与偏离：

1. **回填走部分索引、先只读探测**。简报要求在 `initializeUpdownSchema` 补列之后调用回填，而它每次 `openDb` 都跑（每个 API 请求一次）。两个代价都压在每个请求上：(a) 无索引时 30 万行轮表（第一阶段 90 天保留量）整表扫一遍实测约 27 ms，第二阶段 8 变体约 8 倍——所以在补列之后建部分索引 `idx_updown_cycles_offset_backfill ON updown_cycles(id) WHERE trigger_offset_sec IS NULL AND triggers_json != '[]'`（写入时两列同写，索引正常为空），无事可做时 < 0.1 ms；(b) `UPDATE` 哪怕 0 行也要开写事务（WAL 写锁，实测另一连接持 `BEGIN IMMEDIATE` 时 0 行 UPDATE 直接 `SQLITE_BUSY`），会与引擎的写事务互斥、对方持锁时等满 5 秒 busy timeout 再抛错——所以 `backfillTriggerOffsets` 先跑同条件的只读探测 `SELECT 1 … LIMIT 1`，有待回填的行才 UPDATE。`store.test` 钉住探测与 UPDATE 的查询计划都走这个索引（WHERE 前两个条件必须与索引逐字一致），并在另一连接持写锁时以 `timeout: 0` 的连接跑回填与整个 `initializeUpdownSchema`，断言不抛。顺带发现（既有问题，未改，见交付报告）：`lib/identitySchema.ts` 每次 `openDb` 无条件执行 `INSERT OR IGNORE INTO user_identities … SELECT … FROM users`，每个请求照样要拿一次写锁。坏 JSON / 缺 `tsMs` 的行由 `CASE WHEN json_valid(...)` 先挡（`json_extract` 遇非 JSON 直接抛错，一行坏数据会让 openDb 失败；AND 不保证求值顺序），保持 NULL、不计入回填数。
2. 写入（`saveCycleProgress` / `settleMarket`）与回填共用同一个 SQL 表达式 `ROUND(((tsMs) - window_start * 1000) / 1000.0, 3)`（`window_start` 取被更新那一行自己的列，写入方不用另查），两条路径逐位相同。`backfillTriggerOffsets` 按简报放在 store.ts、由 schema.ts 调（`lib/db.ts → schema.ts → store.ts` 无环：store 只 type-import db）。
3. **反转判据用「赢方卖出股数 > 0」**（SQL 按 `m.winner` 取 `up_sold` / `down_sold`），不用简报建议的「flags 不含 unfilled」：两者在「赢方卖出、输方触发未成交」的 `both_stopped` 上不一致——该轮带 `unfilled` 标记，日汇总却按赢方卖出记为反转亏损（`store.test`「both_stopped:赢方卖出 20 股、输方未成交」），只有前者与 `aggregateCells` 的 reversals 恒等。纯函数入参因此是 `{ triggerOffsetSec, scenario, status, pnlNet, pnlGross, winnerSold }`；`pnlGross` 用于费未知时按毛利计（同日汇总 `pnl_net_sum`）。偏移非空而结局不是三种触发结局之一的脏行不进分布，保证堆叠三段之和恒等于 n。
4. **分布的时间窗按 UTC 日对齐**（`window_start >= floor(since / 86400) · 86400`），与日汇总（战绩全景 / 结局分布）同一批轮：Σn = 触发轮数、Σ反转 = reversals、Σ净盈亏 = 净盈亏，`read.test` 钉住（含 since 落在窗口当天中午、轮明细已一轮不剩而分布仍与战绩全景相等的用例）。简报「days 内」有按秒与按日两种读法，取了能与同一弹窗里其它数字对上的那种；轮明细与 CSV 仍按秒截 since。
5. **三段配色与「结局分布」同一套**：两边都触发用 `--ww-down-border`（结局分布现用色），不是简报写的琥珀——简报同时要求「配色与结局分布同一套」，两句冲突时取一致性，同一弹窗里同一结局只有一种颜色；要换琥珀需结局分布与本图两处一起改。
6. 触发列与横轴刻度的 m:ss 向下取整到秒（29.999 秒写 `+0:29`，与分桶一致，不会写成 `+0:30` 却落在第一桶）。纯函数 `fmtClock` / `fmtOffset`（`app/updown/format.ts`）、`triggerLabel` / `timingAxisLabels`（`app/updown/strategyRows.ts`）带单测；图本身是 `app/updown/TriggerTimingChart.tsx`（弹窗文件已 500+ 行，图拆成独立组件，同 `CurveChart`）。
7. **CSV 细则**（简报未定的部分）：`variant` 不带或空串 = 本次全部可见变体，带了经 `parseUpdownQuery` 校验（不可见回落主变体）；排序同轮明细（新的在前），截断保留最新的并带 `X-Truncated: 1`；`flags` 用 `|` 连接；数字最多 6 位小数（抹浮点尾巴，-0 写 0）；表头即首行、不加 `#` 注释行；剔除轮的金额列按库里原样（`proceeds` / `slippage_usd` 为 0，其余为空）。状态条件与排序抽成 `listCycles` 与导出共用的 `statusClause` / `CYCLE_ORDER`。
8. **页面链接额外带 `variant`**（简报只写 days / coin / duration）：不带的话第二阶段会导出该币种周期的全部变体，与弹窗所看的变体不符。**导出按钮一律 fetch → blob**（复审轮定）：页面未公开时导出端点只认 `x-admin-token`，普通链接带不了请求头、管理员会拿到 404；公开时直接导航又会让 429 / 404 / 500 的响应顶掉 `/updown` 页面——所以 `ExportCsvLink` 不论模式都 fetch 再存文件（预览模式带令牌，同 `/manage` 走查报告下载），失败时按钮旁一行「导出失败：…」，在飞时按钮置灰 + ref 防连点。
9. `/manage` 运营页无需改动：导出入口在 `/updown` 详情弹窗，管理员经运营页「全量预览」进入即可用；页面上没有描述触发列旧格式的文案需要同步（只有轮明细说明条，已改写）。

验证：`vitest`（`--configLoader runner`）全量 235 文件 / 2974 条绿（本批新增 `lib/updown/csv.test.ts`、`app/api/updown/cycles.csv/route.test.ts` 两个文件，另在 schema / store / read / stats / format / strategyRows 测试里补用例）；`tsc --noEmit` 静默；`npm run build:webpack` 成功并列出 `/api/updown/cycles.csv`。浏览器：用抛弃式种子（仓库外，走真实的 store + `settleFromFills` 写路径）给 worktree 的 dev 库灌 83 个市场（btc 5m 61 结算 / 53 触发 + 2 剔除，eth 15m 20 结算 / 18 触发），BTC 5m 弹窗的分布各桶三段之和与上方结局分布（输方 44 / 赢方 6 / 两边 3）逐项相等、悬停各桶净盈亏之和与卡片净盈亏 −$40.84 一致，ETH 15m 横轴为 0:00 / 1:30 / … / 15:00，无数据的策略显示「暂无已触发的轮」；轮明细触发列为 `down +0:04` 这类写法、回放成交表为 `up +0:41` / `down +2:32`；`curl` 导出得 `200`、`text/csv`、附件名 `updown-cycles-btc-5m-30d.csv`、`private, max-age=60`、`Vary: x-admin-token, cookie`，表头 + 63 行；预览模式下点击「导出 CSV」走带 `x-admin-token` 的 fetch、存为 `updown-cycles-btc-5m-30d.csv`（页内截住下载动作验证）。


**策略单独开关（2026-10-14，用户批准的增量功能）**

简报 `.superpowers/updown-switches/brief.md`：每条策略（币种 × 周期，第一阶段 16 条）一个开关，总开关保留为主闸。四个提交：`8c34d43` 设置 + 引擎 → `9b3f7b1` 管理接口 → `0f08f87` 运营页矩阵 → 本节所在的公开页 + 文档提交。设计 §3 / §7 / §8 / §9 / §10 与新增 §18 已按实现写（简报说的「§4 设置项」在本文档是「方案对比」，设置项在 §7 的 `config` 行，按实际位置写）。以下是执行期相对简报的裁决与偏离：

1. **键格式**：先核对 `marketTypeKey(coin, d)`（`lib/updown/slugs.ts`）输出 `${coin}_${d}`，与简报一致，全程用它拼键。正则导出为 `settings.STRATEGY_KEY_RE`，管理接口的 zod 与归一化共用，不各写一份。
2. **归一化按 `coins × [5m, 15m]` 的固定顺序输出**（简报只写「去重、小写、只留合法且币种在 coins 里的」）：同一集合换个顺序保存会写出同一串，`config_history`「值没变不写审计」不被顺序打破；另去首尾空白（同 `normalizeCoins`）。读侧默认值改由 `freshDefaults()` 出新副本，数组不与 `DEFAULT_UPDOWN_SETTINGS` 共享引用。
3. **「在跑中途关闭」放在第 1 步之前**（简报：第 3 步之前）：同样在第 3 步之前，又早于发现层最多 3 秒的等待，已关闭策略的连接这一拍一开头就关。初版按简报「第 3 步之前」把窗口已结束、还在 15 秒收尾宽限里的在跑市场也按 `disabled` 剔除；复审裁决改为只剔除 `now < window_end` 的（含已提前挂起、尚未开始的），收尾宽限里的照常走第 3 步收尾、按真实覆盖率记结果并正常结算——一个已经完整录到的窗口不因关开关而丢掉（`loop.test`「收尾宽限内的窗口不因策略关闭被剔除」）。总开关关闭的行为不变（在录市场一律剔除）。
4. **简报没写到、为同一语义补齐的三处**：(a) 重启恢复（第 1 步）遇到键已关闭的库内 `live` 市场不重新挂起（否则会先开一条连接、下一拍再剔除），直接整窗 `disabled`；(b) 第 1b 步（停机期间整窗错过的 `upcoming`）对已关闭的键按关闭收档，而不是开轮记 `not_recorded`（否则停用策略照样涨 `n_void`，与「停止开新轮」相悖）；(c) 第 4 步除了「关闭前已发现」的，还挡住在飞的发现批次晚到落库的同键市场。
5. **到点收档不开轮**：简报写「不挂起，改为 `store.endMarket(... voidReason: "disabled")`」。`endMarket` 的 void 只作用于已开的轮，所以这些市场没有轮、不进 `n_void`、运营页「24h 剔除」与 `/updown`「已结算 / 剔除」都不计；市场随后经全 void 收档路径成为 `settled`（`winner` 空、不问 gamma）。运营页说明条写明「不计入剔除」。
6. **每条策略都单独关着（总开关开）时发现停滞清零**：此时发现目标为空、不再调发现层，若此前正停滞（gamma 故障），起点永远不清，600 秒后会判红——与「没有上游工作就没有可判红的故障」矛盾，按总开关关闭同款清零。
7. **开关变化日志**：快照初值为空集，新 runner 首拍把当前已关的键各报一行（重启后日志里也看得到哪些策略关着）；键因币种被删而消失的打 `[updown] strategy <key> dropped: coin removed`，不报 `enabled`。
8. **管理接口 `disabledKeys` 可选**（简报的 zod 没写 `.optional()`）：全局约束要求 API 只做加法——必填会让不带该字段的旧客户端 400；而「缺省 = []」会让旧客户端每次保存都把单独关闭的策略悄悄全打开。取「不带 = 沿用库里的值，带 `[]` 才是全开」。键正则不带 `i`（简报原样），大写键 400；币种照旧接受大写再归一化。
9. **运营页**：矩阵的行跟着币种输入框实时增减（`parseCoinsText`，保存也改用它，多了去重，结果与服务端归一化相同）；保存只发还在列表里的币的键（`disabledKeysFor`）。「行首全开 / 全关」放在币种名同一格；关掉的格标红「已关闭」；标题旁「已关闭 n / 共 m 条」。
10. **公开页**：「已停用」初版按简报用灰色 `<Tag>`；复审裁决改为与策略中心一致的琥珀 `<Tag variant="warn">`（`app/follow/page.tsx` 的注释：灰底只表示「这是个名字」，运行状态用琥珀），列表、卡片、弹窗标题经 `StrategyTags` 同源。顺序排在「等待首轮」之后（同策略中心「已停用」在样本类标签之后）；`lowSample` / `empty` 照旧，所以没有数据又被关掉的策略同时挂「等待首轮」「已停用」。`buildStrategyRows` 对缺 `disabledKeys` 的响应按全开处理。字典不动：「已停用」在 updown 与 follow 两个分片里本就同键同值（`Disabled`）。
11. `docs/api-access.md` §16 照上一批的先例登记 `/api/updown` 与 `/api/admin/updown` 的字段追加（不在契约内）；`/guide` 还没有涨跌章节，无需同步。
12. **复审修复一（`89d728f`）**：「已停用」改琥珀（见第 10 条）；收尾宽限内的窗口不因策略关闭被剔除（见第 3 条）。
13. **复审修复二（五个 minor，本节随之更新）**：
    (a) **重新打开的文案与实现对齐，不改行为**：关闭期间被 `skipDisabled` 收档或按 `disabled` 剔除的窗口，重新打开后不会补录（发现层只插入库里还没有的 slug，第 4 步只挂起 `upcoming`）；录制从第一个没在关闭期间被收档或剔除的窗口恢复。`/manage` 说明条、CHANGELOG、设计 §18 第 5 条照此改写；收尾评估的时刻写成「结束后约 15–25 秒」（`END_GRACE_SEC` 15 秒 + 10 秒节拍），不是「15 秒内」。
    (b) **全部策略关闭是合法状态**：新增 `settings.allStrategiesOff(settings)`（`disabledKeys` 覆盖全部 `coins × [5m, 15m]`，币种为空不算），运营页页头 Tag（总开关开、连接 0）与 `/updown` KPI「录制状态」此时显示中性的「全部策略已关闭」，不再显示红色「已启用但无连接」/「离线」；公开页走 `t()`，字典新增「全部策略已关闭: All strategies switched off」。引擎的发现停滞清零也改用同一个判定。
    (c) **删币视为关闭**：`isStrategyEnabled` 在币种不在 `settings.coins` 里时返回 false，删掉的币留下的 `upcoming` 不再被挂起（此前第 4 步不看币种列表，删币后仍会挂起它至多 2 个已发现的窗口）。同一判定贯穿各步，所以删币那一拍它还在跑的窗口也按 `disabled` 剔除，收尾宽限里的照常收尾；运营页说明条写明「删掉的币视同关闭」。测试：settings 1 条、loop 1 条（挂起路径 + 在跑剔除）。
    (d) **剔除口径**：`/updown` KPI「已结算 · 剔除」的悬停说明改为「剔除 = 未完整录到的窗口（断线超过 2 秒、引擎重启、策略关闭），整窗剔除、不计入战绩」（字典换键，旧键只此一处使用、已删），`StrategyRow.nVoid` 注释同口径。
    (e) 文档数字：设计 §18 第 2 条 `voidLive(cid, reason, nowSec)`；CHANGELOG 提交列表补 `a6ef908`、`89d728f`；下方验证段按最终数字重写。

验证（最终，含两轮复审修复）：`vitest`（`--configLoader runner`）全量 236 文件 / 3017 条绿（基线 2975，本批新增 42 条：新文件 `app/manage/updownSwitchView.test.ts` 9 条，另在 settings 12 / loop 11 / 管理接口 5 / read 1 / 公开接口 1 / strategyRows 3；初版提交时 3012，`89d728f` 后 3013）；复审指定的范围（`lib/updown app/updown app/manage app/api lib/i18n`）48 文件 / 440 条绿；`tsc --noEmit` 静默；`npm run build:webpack` 成功（每个代码提交前各跑一次）。浏览器（worktree 的 3000 端口 dev server，库可随意）：`/manage` 矩阵 8 行 × 5m / 15m，BTC 行「全关」+ 单勾 ETH 15m 保存后 GET 回读 `["btc_5m","btc_15m","eth_15m"]`；改币种输入框行即时增减（去 ZEC 加 LINK、新币默认启用）；删掉 BTC 保存后它的两个键随之消失（`["eth_15m"]`、共 14 条），加回来默认启用；ETH「全开」保存回到 `[]`。`/updown` 用抛弃式种子（仓库外 `$TMPDIR/ww-updown-switch-seed/seed.mts`，走真实 store + `settleFromFills`）给 dev 库补 eth 5m（14 轮，+$23.59）与 sol 5m（11 轮，+$18.54）：全开时 5m 组领先 = ETH；关 `eth_5m` + `btc_15m` 后列表与卡片的 ETH 5m 挂「已停用」（初版灰色；`89d728f` 后复查为琥珀 `ds-tag--warn`）、战绩照常、卡片无领先描边，领先移到 SOL 5m，BTC 15m 同时挂「等待首轮」「已停用」，ETH 5m 详情弹窗标题同样带「已停用」；验证完设置复原为全开。dev server 里的嵌入引擎是改动前启动的（状态行刷新但没有 `disabledKeys` 字段，引擎不随 HMR 重载），引擎行为以 `loop.test` 的真实 runner + FakeSession 用例为准。

**策略露出开关（2026-10-14，用户批准的增量功能）**

简报 `.superpowers/updown-hidden/brief.md`：在「录制」之外给每条策略（币种 × 周期）一个独立的「露出」开关，照策略中心「逐档露出」——露出关掉的策略对公众整条消失，管理预览（`?preview=admin` + 令牌）全量并挂「未露出」，默认全部露出。四个提交：`57586c4` 设置 + 读模型 → `82363d3` 路由 → `bf437b1` 运营页 → 本节所在的公开页 + 文档提交。设计 §7 / §8 / §9 / §10 与 §18（拆成 18.1 录制、18.2 露出）已按实现写。以下是执行期相对简报的裁决与偏离：

1. **匿名的 `coins` 不再是全集**（简报：「coins 列表保持全集」）：简报同时要求响应带 `visibleKeys`、匿名 `hiddenKeys` 给 `[]`「避免泄露藏了什么」——可 `coins × [5m, 15m]` 减去 `visibleKeys` 恰好就是藏了什么。改为匿名只列至少有一条露出策略的币（管理员仍是全集）；一个币只藏一条时页面按币 × 周期排布，缺的那条本就看得出来，无法也不必再藏。页面出行改用 `visibleKeys`，`coins` 只剩缺该字段的旧响应兜底，所以这条不影响页面。
2. **匿名的 `disabledKeys` 只含露出的键**（简报未写）：既关录制又未露出的键照旧下发，就等于在匿名响应里点名一条未露出的策略。随之 `/updown`「全部策略已关闭」的判定从 `allStrategiesOff({ coins, disabledKeys })` 改为按页面上的行（`strategyRows.allRowsDisabled`），否则匿名在「部分未露出 + 其余全部停用」时会被判成红色「离线」；管理预览下两者等价。
3. **未露出的不参与「领先」评定**（简报未写）：预览里若让它参选，领先可能落在公众看不到的那条上，预览就不再是公众视角的所见即所得。`strategyRows.test` 钉住预览与公开两份行的领先相同。
4. **导出 404 的判据放在解析层**：`parseCyclesExportQuery` 带出 `keyNotVisible`（请求点名的 coin + duration 不在 allowedKeys 里），路由据此 404 `{visible:false}`。不存在的键与未露出的同形（都 404），不给人试探；只带 coin 或 duration 的照常导出其中露出的部分；匿名 404 不记导出日志（同整页隐藏）。`/api/updown` 照简报回落不限、不 404。
5. **单轮详情的 404 形状**沿用路由既有的 `{error:"not found"}`（与不存在的 id、未授权的对照组同形），不是 `{visible:false}`。
6. **删掉的币对公众不露出**：按简报的 `visibleStrategyKeys`（coins × 周期 − hiddenKeys），已从 `coins` 删掉的币不在 allowedKeys 里，它在日汇总里的历史不再计入匿名的 KPI 汇总与导出——此前公开 KPI 会算进它，页面上却没有它的行。管理员不受影响。运营页说明条、设计 §18.2、CHANGELOG 写明。
7. **空组与空态**（简报只写「n 条随之变化」）：一组（同一周期）全部未露出时整组不画，不留一个「0 条」的空组头；一条露出的都没有时只剩一行「暂无公开的策略」（新词条）。
8. **运营页文案的例外**：KPI「录制状态」（连接、在录市场、每秒消息）是录制器整体状态、不按策略拆，仍含未露出策略的市场。简报那句「KPI 汇总都不含它」照写在矩阵上方（另补「详情」），露出说明条写明这一例外并点名 KPI 汇总指哪四格。
9. **中间态**：第一个提交（设置 + 读模型）里管理接口还不收 `hiddenKeys`，保存时沿用库里的值（`hiddenKeys: current.hiddenKeys`），让该提交自身通过类型检查；第二个提交补 zod 字段与日志。
10. **`updownSwitchView` 泛化**：`switchMatrix(coins, disabledKeys, hiddenKeys)` 每格 `{ recording, visible }`（原 `on` 改名 `recording`）；`toggleSwitch` / `setCoinSwitches` / `switchSummary` 的参数改成通用的「关掉的键集合」，`disabledKeysFor` 改名 `offKeysFor`，两组键各调一次。单测补三条双向互转：键集合 → 矩阵 → 键集合、逐格开关后再画、整行按钮各管一列。
11. 字典新增「未露出: Hidden」「暂无公开的策略: No public strategies yet」，两键在其它分片都不存在。
12. `docs/api-access.md` §16 照前两批的先例登记字段追加（不在契约内）；`/guide` 仍没有涨跌章节，无需同步。
13. **复审修复（第五个提交，无 Critical / Important，minor 并作一个提交）**：(a) 例外的口径改写为「响应里的 `recorder` 整块是录制器全局口径」（连接、在录市场、每秒消息之外还有最后消息距今、待结算、`stuck`、发现停滞），运营页露出说明条、设计 §9 / §10 / §18.2、CHANGELOG 同步；(b) 全部未露出 + 全部停用时公开页原本报红色「离线」（`allRowsDisabled([])` 为 false）：新增 `strategyRows.recorderState`，页面上一行都没有时只给中性的「—」（不报「全部策略已关闭」——那会泄露藏起来的也都停了——也不报停用 / 在线 / 离线，发现停滞提示同样不出），运营页录制说明条补一句；(c) 详情弹窗回落守卫：响应回显的 `coin` / `duration` 与所看策略不一致（它在页面加载后被设为不露出、服务端回落成不限）时按「未公开」处理（`strategyRows.queryMatchesStrategy`），不把别的策略的轮明细画在它的标题下；(d) `getCycleDetail` 把 `allowedCodes` / `allowedKeys` 下推进 `WHERE`，不可见的轮与不存在的 id 一样查不到行、不为它读 `path_gz`（测试按 SQL 形状钉住）；(e) `api-access` §16 补导出的行为变化（匿名点名不存在的 coin + duration：200 只有表头 → 404，管理员不变）与 `visibleKeys` 的两种口径；(f) `/api/updown` 路由测试的匿名正文另查 slug 形（`eth-updown-15m`）与行形（`"coin":"eth"`），并断言匿名点名未露出的键与点名不存在的键、去掉 `generatedAt` 后响应逐字相同；(g) 设置读侧：`hiddenKeys` / `disabledKeys` 存在却不是数组时仍读成 `[]`，但记一行 `[updown] settings: <field> malformed, treating as []`（字段缺失静默）；(h) 终审后遗留清单补四条（见文末）。

验证：`vitest`（`--configLoader runner`）全量 236 文件 / 3054 条绿（基线 3017，本批新增 37 条：settings 12 / read 7 / 公开接口 3 / 单轮详情 1 / 导出 1 / 管理接口 4 / updownSwitchView 3 / strategyRows 6）；简报指定的范围（`lib/updown app/updown app/manage app/api lib/i18n`）48 文件 / 477 条绿；`tsc --noEmit` 静默；`npm run build:webpack` 成功（每个代码提交前各跑一次）。浏览器（worktree 的 3000 端口 dev server，本地恒 admin，库可随意）：`/manage` 矩阵 8 行、每格「录制 / 露出」两个复选框、行首四个按钮；BTC「露出全关」+ 取消 ETH 15m 露出 + 取消 SOL 5m 录制，计数「录制已关 1 · 未露出 3 / 共 16 条」，保存后 GET 回读 `disabledKeys ["sol_5m"]`、`hiddenKeys ["btc_5m","btc_15m","eth_15m"]`，服务端日志 `[updown] settings saved … disabled=[sol_5m] hidden=[btc_5m,btc_15m,eth_15m]`，刷新后矩阵按库里的值重画；币种输入框删掉 BTC 行即消失、保存后 `hiddenKeys ["eth_15m"]`，加回来 BTC 两个开关默认全开；「露出全开」「录制全开」清掉对应列。`/updown?preview=admin`（dev 库：btc 5m 61 轮 −$40.84、eth 5m 14 轮 +$23.59、sol 5m 11 轮 +$18.54、eth 15m 20 轮 −$80.84；全露出时 5m 领先 = ETH）：设 `hiddenKeys ["btc_15m","eth_5m"]` 后列表与卡片的 ETH 5m 挂灰色「未露出」、不再领先，领先移到 SOL 5m；BTC 15m 同时挂「等待首轮」「未露出」；两条的详情弹窗标题同样带「未露出」；新标签页里加载两页、勾选开关、打开弹窗，控制台零报错。验证完设置复原为全开 / 全露出。匿名路径（本地恒 admin，浏览器测不到）由路由测试钉住：`/api/updown` 匿名正文里不出现任何未露出的键、两条都藏的币不在 `coins` 里，单轮详情 404，导出点名它 404、默认只导露出的。复审修复（第 13 条）后：全量 236 文件 / 3057 条绿（+3：read 1、strategyRows 2；settings 与 `/api/updown` 路由测试是加强既有用例），简报范围 48 文件 / 480 条绿，`tsc --noEmit` 静默，`npm run build:webpack` 成功。

## 压测结果（Task 0）

脚本即本 Task Step 1 原文（与 brief 逐字 `diff` 一致，未改动），放在仓库外 `/tmp/ww-updown-spike/spike.mjs`，`cd /tmp && node /tmp/ww-updown-spike/spike.mjs` 跑了两次：

- 第 1 次：2026-10-13 10:17:56–10:18:58 UTC（5m 窗口 10:15:00 开盘后 2:56 起跑）。msgs=700 < 1000，判为退化，按规则重跑（原因见补充观测 1）。
- 第 2 次：2026-10-13 10:23:06–10:24:08 UTC（5m 窗口 10:20:00 开盘后 3:06 起跑）。**下表判定以第 2 次为准。**

第 1 次原始输出：

```text
assets 32 window5m 1791886500
subscribed 30
dynamic subscribe sent
60s: msgs=700 (12/s) bytes=0.5MB parse=9ms (0.0% of one core) lagMax=11ms pongs=0
byType { book: 38, price_change: 687, last_trade_price: 4 }
price_change.size == next snapshot level size? { same: 120, diff: 0, samples: [] }
dynamic subscribe delivered? [ false, false ]
```

第 2 次原始输出：

```text
assets 32 window5m 1791886800
subscribed 30
dynamic subscribe sent
60s: msgs=102977 (1716/s) bytes=64.7MB parse=884ms (1.5% of one core) lagMax=7ms pongs=1
byType { book: 716, price_change: 101945, last_trade_price: 343 }
price_change.size == next snapshot level size? {
  same: 12200,
  diff: 14,
  samples: [
    { k: '305920706827', claimed: 1291.01, snapshot: '1266.01' },
    { k: '305920706827', claimed: 650, snapshot: '625' },
    { k: '305920706827', claimed: 1642, snapshot: '1617' },
    { k: '305920706827', claimed: 113.53, snapshot: '108.53' },
    { k: '305920706827', claimed: 70, snapshot: '65' }
  ]
}
dynamic subscribe delivered? [ false, false ]
```

| 观测（第 2 次） | 分支 |
| --- | --- |
| parse=884ms（1.5% of one core）≤ 15%，lagMax=7ms ≤ 50ms（消息率 1716/s，64.7MB/分钟） | 录制器留在主线程：Task 9 / 11 按默认写法，不引入 `worker_threads`。 |
| same=12200、diff=14（0.11%，same ≫ diff）；可见的 5 个 diff 样本都是快照比 price_change 少整 25 或 5 股，符合两者之间有成交吃掉部分档位 | `price_change.size` = 档位新总量：Task 3 的 `applyPriceChange` 按新总量写，不走「只信 best_bid/best_ask」分支。 |
| pongs=1（第 1 次的 pongs=0 出自退化连接） | Task 9 保留每 10 秒 PING + 10 秒无任何消息判死，`deadAfterMs` 维持 10000，不走 20000 分支。 |
| dynamic subscribe delivered? 两次均为 [false, false] | 「两个都 true」不成立：第一阶段照计划每窗口一条连接；第二阶段不能凭本次结果改单连接（同连接重发 `type:"market"` 握手无效，见补充观测 3）。 |

补充观测（另写抛弃式诊断 `/tmp/ww-updown-spike/diag.mjs`、`diag2.mjs`，只用于解释上表，不参与判定）：

1. **服务端会主动踢慢消费者**：10:25:44 UTC 起的一条 32 token 连接在打开后 3.0s 收到 close `1013 'slow consumer: send buffer full'`，此后零消息。第 1 次「700 条、pongs=0、追加订阅 false」与此形状一致，但 spike 不记 close 事件，无法直接证实。本机出网经本地代理（`ws-subscriptions-clob` 解析到 198.18.3.81 fake-ip，PONG 往返 306–459ms），带宽与延迟不代表线上主机；线上是否同样会被 1013 断开，**未验证**。
2. PONG 是文本帧 `PONG`：10:28:32 UTC 起的一条连接每 10 秒 PING 一次，6/6 回 PONG。
3. 同一连接重发 `{assets_ids, type:"market"}`，服务端回文本 `INVALID OPERATION`，该组（btc-5m）始终无推送；改发 `{assets_ids, operation:"subscribe"}` 后该组（btc-15m）有推送，但首条在发送 17s 后才到。该连接回包延迟递增（17s 时 PING→PONG 0.2s，32s 时回包 2.6s，47s 的 PING 到结束未回），疑似积压，**未干净验证**。
4. 消息率随时段波动大：5 条连接依次约 12/s（退化）、约 1000/s（不含 btc 两盘）、1716/s、3.0s 被 1013 断开、约 150/s；本机链路还可能压低收到的速率。上表 CPU 判定取最忙的第 2 次，距 15% 阈值约 10 倍余量。

## 终审后遗留清单（执行期各任务记为 deferred 的小项，2026-10-14 汇总）

下列均为审查判定「不阻塞合并」的小项，按任务归档，供二期或日常维护取用：

- **Task 0**：文档 6010/6051/6054 舍弃第 1 次运行的措辞强于证据;6056「服务端会主动踢慢消费者」应写成「观测到 1 次」;6008 引用了未提交的过程文件;表格行缺 ①–④ 标号
- **Task 1**：slugs.test 的 5m 断言全落在 900 倍数点、区分不出 5m/15m(建议补 windowStart(1791878770,"5m")=1791878700 与 parseSlug 5m-…700);variants.ts Object.freeze 只冻数组不冻条目、Variant 字段非 readonly;variants.test enabledVariants(false) 排除分支未验证;slugs.ts 正则 \d{9,11} 接受前导零(建议 [1-9]\d{9})
- **Task 2**：discovery.ts:111 日志应拼 e.cause;测试里用 vi.spyOn 静音并断言日志;补 endDate 不符/15m/feesEnabled=false/slug 守卫/fetchEventBySlug 用例;jsonArr 与 GAMMA_API 与 lib/gamma.ts 重复、windowEnd 可复用 slugs.windowEnd;markets.find(slug) 加固;设计稿 §5 表「discovery 写 updown_markets」已由实现改为 runner 落库(文档漂移,终审勿误判)
- **Task 2**：discovery.ts:97 注释「每轮最多 16 行」非硬上界(实际 32–48 target);非数组 2xx 响应仍静默;catch 路径的 discovery failed 不去重(gamma 宕机时每拍可刷 32 行);按 slug 去重会掩盖同一 slug 后续换原因的拒绝;固定 6 字段看不出缺 conditionId / token 空串
- **Task 3**：AssetBook 注释应写明 bestBid 可与 bids[0] 分离;side 非 BUY/SELL 与 size null/"" 应原样返回;快照同价重复档策略;补深冻结输入/0.001 档/best_bid 缺失/SELL 带 best_bid/lastTrade 保留/无 timestamp 回退用例;EMPTY_BOOK 深冻结或 readonly;Task 9 对被拒绝的变化计数;PRICE_EPS 常量;parseLevels 与 lib/orderBook 解析循环重复
- **Task 3**：bestLevel 用 Number() 把纯空白/false/[] 当 0 判空侧(保守);bid 侧 n≥1 当有效值;卖档不按 best_ask 裁剪陈旧档;补 ""/null/非数→missing、best_ask≤0、SELL 带 best_bid:"0" 用例;asks/asks2 命名
- **Task 4**：补用例——跨档 fee null 粘滞 [{0.5,10},{1,10}]→null、冻结输入不抛错、零量档跳过 levels 计数、全零量→null、部分成交断言 fee/levels、负股数→null;fill.ts:34 `take<=0` 对 NaN 不安全(bookState 已挡);levels 语义注释(消耗的条目数);1e-9 两处互补阈值可抽 EPS
- **Task 5**：T0 时刻/触发+延迟时刻/1e-9 容差/窗口外不写 lastBook 四条边界未钉;执行盘口「延迟后第一条更新」vs closeCycle「lastBook」两种口径(偏差上限=该边更新间隔,可由 exec_ts−trigger_ts 识别);flags 改联合类型
- **Task 5**：spread=null(bestAsk 为 null)、bestBid=null 不触发、triggersOf/fillsOf 排序未钉;delay-250 空阶梯用例未单独断言 trigger_bid
- **Task 6**：上述 8 条;建议 T10 在 build() 后打印非 null 的 bb 槽位数(时间戳单位错时可诊断)
- **Task 6**：同秒 ba/lt「后到覆盖」未钉(只钉了 bb);1e-9 容差无覆盖
- **Task 7**：corrupt JSON warn 应带原因并按原值去重(否则每 10s 一行);cloneDefaults() 抽取、DEFAULT 冻结;execDelayMs:0 往返/enabled 非布尔/retention 越界/notional 上下界用例;settings.test 一个 it 三件事
- **Task 7**：schema.test:6 标题「重复 openDb 幂等」名实不符(已被 :26 取代)
- **Task 8**：Wilson 断言空(应与 wilsonInterval(1,13) 比);「只写 armed」「只动 ended」标题未断言反面;intParam 空串无测试;会话保留 7 天写死;upsertMarket 只插不更(费率首次为空永不刷新)
- **Task 8**：赢方方向只测了 up(建议镜像 winner=down);日汇总可见性过滤在有对照组场景未测(第二阶段加对照时补 buildUpdownView 匿名视图断言);触发了但两边都没卖的轮仍在反转率分母(真实盈亏平衡 = (1−z)·显示值,z 极小);enabledVariants 失去生产调用方;buildUpdownView 的 variants/主变体取全局 VARIANTS 而非注入池
- **Task 9**：判死留下的 undici socket 停在 CLOSING 直到 TCP 放弃(只占 fd);CONNECTING 阶段无计时器;重连后的订阅未断言;用例 C 末尾空操作
- **Task 9**：晚到帧补记缺口分支无日志(一次 18s 自愈停顿导致的 void 无 [updown] 线索,建议 warn `ws stall …ms recovered, counted as downtime`);测试标题「阈值内自愈」字面读反;≤15s 自愈静默永不入账与判死延迟 15–25s 为裁决接受的残余
- **Task 10**：重启重挂用全新内存态会覆盖重启前已落库 fills(仅重启落在窗口头 2 秒内才丢数据);后台发现结果不进任何一拍汇总、持续缺失 slug 无负缓存;15m 市场在边界 60 秒双订阅 msg_count 虚高;exit 恰 0.5 按 Up;prune 日志无 sessions;关会话拍 msgsPerSec 归 0
- **Task 10**：armedAtSec 取本拍名义秒(晚挂起时头部缺口少算 ≤3 秒,建议 nowMs()/1000);1b 对过去窗口的 void 轮用当前 notional/VARIANTS;msg_count 含窗口前 25 秒帧;read.ts pendingSettlement 仍按 status='ended' 全数(应与 listSettleable 谓词一致);loop.test:184 注释「T0+301」应为 T0+320;1b 只覆盖已发现的窗口(更长停机的缺口仍不可见);15m 边界 60 秒双投递
- **Task 11**：引擎 consecutive 计数只在健康拍清零;不健康时每拍两行日志;引擎 beat 门控无自动化测试;所有币种只有 15m 市场时会周期性误报(默认币种含 btc 不触发)
- **Task 11**：在飞批次完成前停滞钟不写入(冷启动黑洞约 39 分钟判红,有上界);所有币种仅 15m 市场时周期性误报(默认不触发);不健康期每拍两行日志
- **Task 12**：上述 Minor 其余项
- **Task 12**：route.test 用例 2/3 写共享库不复位、依赖文件内顺序(建议 beforeEach 复位);route.ts 400 与 not-found 404 的 Vary 无断言;pendingSettlement 正向分支(ended 市场 + ended 轮)无夹具
- **Task 13**：剔除原因原始码未翻译;dict.test SHARDS 不含 account(既有缺口,本次人工核对 0 冲突)
- **Task 13**：轮明细首笔/整轮混排(表设计问题,二期再议)、曲线刻度本地时区 vs UTC 日点(共享 computeTimeTicks 行为)、「16 格总览」写死格数、format.test 之外无页面测试、文案 auto-refreshes every 30s 撞车所迫
- **Task 13**：read.test 只断言默认 250(写死也能过,需非默认 settings 钉透传);刷新失败保留旧视图时筛选控件与 URL 已是新值仅靠提示条区分;16 条序列第 13 起配色重复、单点圆点无虚线区分;止损线缺失时图例仍写「横线为止损价」(今日不可达);load 不查 res.ok(代理 5xx HTML 会显示 JSON 解析错误,修前已如此);computeTimeTicks 本地时区刻度与 UTC 日点错位(已知)
- **Task 14**：分区不自动刷新;状态行 null 显示「未启用」;/updown 免责声明与页头用当前延迟/本金描述全部历史(建议加「当前设置」措辞,终审修复波处理);`[updown] session open` 需真网验证,留部署后运营步骤
- **Task 14**：writeStatus 按会话增量算消息速率(每 5 分钟一拍读 0);文案写死引擎常量(建议 lib/updown/constants.ts 或对表测试);400 不指明字段、全角逗号、整数 step;分区不自动刷新且保存成功不清 loadErr
- **Task 14**："engine_restart" 字面量在 UpdownSection 与 loop 重复无测试钉住;countsWritten 与关闭列对 closed_at 判空写法不一(仅 0 时不一致);app/manage 下无 UpdownSection 自动化测试(Tag 优先级/countsWritten 只有浏览器冒烟)
- **Final review**：未知费率轮按毛利计入净值(加密市场不可达);book 帧 timestamp 为生成时间,重连首帧可能回溯 trigger_ts;/updown 预览令牌失效静默退回公开视图(二期对照组可见时才有感);recorder→loop 缝只经 FakeSession;公开路由把 error.message 返给匿名(同级路由同款)
- **Final fix wave**：read.ts 待结算谓词与 countSettleable 重复;listVoidOnly 仍 SELECT m.*;24h 超时判 stuck 之后才出现坏终局价的市场不会打处置行;/manage stuck 提示未提每小时复查与处置方法

- **/updown 改版（2026-10-14，策略列表 / 卡片 + 详情弹窗）复审遗留**：二期多变体时 KPI 两格 `totals.find(effVariant) ?? summary.primary` 的回落会在所选变体窗口内无数据时显示主变体数字而页头写所选变体（宜改为「非主变体落空显示 —」，且「已记录窗口 / 已结算 · 剔除」仍按全部可见变体或主变体计）；该选取逻辑内联在 `page.tsx` 无单测（可抽到 `strategyRows.ts`）；320–326px 视口 KPI 仍单列（规格只要求 360）；弹窗轮明细表仍比内容区宽（隐去市场列后 1189 vs 1111px），靠吸附「回放」列兜底；`hideMarket` 同时开启吸附、`Metric` / `StrategyTags` 散在两个视图文件。
- **止损时点统计（2026-10-14）复审遗留**：CSV 导出是同步生成，50,000 行实测约 0.3–0.4 秒，期间阻塞同一进程里的引擎循环（可改流式输出，或给匿名访客更低的行数上限）；详情弹窗每换一次轮明细筛选 / 翻页都会重算一遍 `triggerTiming`（分布不受这些筛选影响，可只在首屏取或单独取）；`docs/api-access.md` §16 与设计 §8 原写「`triggerTiming` 仅在带 coin + duration 时给」，实为字段恒在、不带时为 `null`——已在复审轮改正。
- **策略露出开关（2026-10-14）复审遗留**：(1) 轮 id 是全局自增，匿名的轮明细与 CSV 里 id 的断档能暗示存在未露出的市场（彻底消除要换成对外的不透明 id 或按可见集合重编号）；(2) `app/manage/UpdownSection.tsx` 已约 850 行，建议把「策略开关」矩阵抽成独立组件（`updownSwitchView` 的纯逻辑已在外面）；(3) `parseCyclesExportQuery` 为得到 `keyNotVisible` 把币种 / 周期筛选再解析一遍（`parseUpdownQuery` 里已解析过一次），可让解析结果直接带出该标志；(4) `settings.isStrategyVisible` 目前没有调用方，且与 `lib/followDisplaySettings.ts` 的同名导出撞名（两处签名不同，易被自动导入串用），留用的话建议改名（如 `isUpdownStrategyVisible`），否则删掉。
