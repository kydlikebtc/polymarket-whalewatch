# 策略中心第五批：6 个新档 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把策略中心从 19 档扩到 25 档：新增相对冲击、信号共振、同批新钱包、赛前巨鲸、滚球巨鲸、技能共识，连同它们依赖的 2 个新检测族、4 个通用参数、技能池快照与全仓同步改动。

**Architecture:** 新档仍是 `follow_strategies` 的普通行，由 `runFollowCycle` 每 5 分钟按 `source` 查 `DETECTORS` 注册表分派。两个新族是纯函数 detector；四个通用参数在 `parseStrategy` 消毒，`phase` / `minImpact24h` 在开仓循环「拿到 meta 之后、取价之前」判，`minPrice` 与 `maxPrice` 同块判，`pool: "skill"` 在检测前把 `ctx.smart` 换成技能池子表。技能池每天由引擎按 UTC 日算一次写入 `skill_pool_daily`，纯 SQL + 纯函数、零上游。

**Tech Stack:** TypeScript · Next.js 16 · better-sqlite3 · vitest

**Spec:** `docs/plans/2026-09-23-strategy-tiers-batch5-design.md`（用户 2026-09-23 确认 D1–D10 全部按建议）

## Global Constraints

- 原 19 档的 `params_json` **逐字节不变**；四个新参数缺失时行为与今天逐字节相同。
- 新参数「显式写了但非法」→ **整条策略跳过并留痕**（fail-closed），不退化成另一个档：非法 `phase` 若静默退默认，「赛前巨鲸」就变成了「巨鲸」。
- 新档 `push_enabled = 0`（种子 INSERT 不带该列，走表默认 0）；不改线上 `visibleCodes`。
- detector 必须是纯函数、不碰 DB；DB 预取只在 `runFollowCycle` 里做（仿 `earlyWinnerWallets`）。
- 除 META_V 一次性重抓与新档开仓的常规取价外，**不新增任何上游调用**。
- 档名 / code / emoji / 英文名（冻结）：相对冲击 `relative_impact` 🪨 Relative Impact；信号共振 `signal_confluence` 🎼 Signal Confluence；同批新钱包 `cohort_follow` 🐣 Fresh-Wallet Cohort；赛前巨鲸 `whale_follow_pregame` 🌅 Pre-game Whale；滚球巨鲸 `whale_follow_inplay` 📺 In-play Whale；技能共识 `skill_consensus` 🎓 Skill Consensus。
- 新族 source 字面量：`confluence`、`cohort_follow`（不用 `impact` / `cohort`，见 spec §2.1）。
- 技能池门槛：`nc ≥ 10`、`K = 10`、`shrunk ≥ 0.02`；快照超过 48 小时 → 技能档不开仓。
- 公开响应：`phase` / `pool` 算身份、保留；其余新参数算阈值、`showParams=false` 时剥离（D3）。
- 命令：单测 `node node_modules/vitest/vitest.mjs run <file>`；全量 `node node_modules/vitest/vitest.mjs run`；类型 `npm run typecheck`；构建 `npm run build:webpack`（Turbopack 抓不到非法路由导出，必须用 webpack）。macOS 没有 `timeout` 命令，不要包。
- 注释用中文、写「为什么」，沿用所在文件既有的注释密度与措辞风格。
- 每个 Task 末尾提交一次；提交前跑 `git diff -w --stat`：Prettier 钩子会给「读过/改过」的文件做纯格式化，**与本 Task 无关的文件用 `git checkout -- <file>` 还原，不进提交**。
- 行号以 main = `9e9727b` 为准，实际以搜索定位为准（前面的 Task 会让行号漂移）。

---

## 文件地图

| 文件                                                                                      | 职责                                                                                          | 动作   |
| ----------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- | ------ |
| `lib/gamma.ts`                                                                            | MarketMeta 加 `gameStartTime` / `eventStartTime`；`parseGammaTs`、`marketStartTs`；META_V 3→4 | 改     |
| `lib/earlyWinner.ts`                                                                      | `parseClosedTime` 改为委托 `parseGammaTs`                                                     | 改     |
| `lib/followCandidate.ts`                                                                  | `StrategyParams` 新字段；`DetectorCtx.skillSmart` / `walletAges`；两个新 source 与注册        | 改     |
| `lib/follow.ts`                                                                           | `parseStrategy` 新参数；`phaseVerdict`；三道护栏；ctx 预取与 pool 换表；展示参数              | 改     |
| `lib/skillPool.ts`                                                                        | 技能池计算 / 快照读写 / 子表构造                                                              | **新** |
| `lib/sourceCohortFollow.ts`                                                               | `cohort_follow` detector                                                                      | **新** |
| `lib/sourceConfluence.ts`                                                                 | `confluence` detector（可注入参考族的工厂）                                                   | **新** |
| `lib/cohortBirth.ts`                                                                      | 导出 `readCachedAges`                                                                         | 改     |
| `lib/channelScorecard.ts`                                                                 | `loadScorecardRows` 加可选 `asOfSec`（回放用）                                                | 改     |
| `lib/db.ts`                                                                               | `skill_pool_daily` 建表；种子 v5                                                              | 改     |
| `lib/strategyCodes.ts` / `lib/xComposer.ts`                                               | 6 个 code / 英文名                                                                            | 改     |
| `lib/walkforward.ts`                                                                      | `minPrice` 变体（全族）；`confluence` / `cohort_follow` 分支                                  | 改     |
| `lib/followParamsHint.ts` / `lib/followPublicView.ts`                                     | 门槛提示；公开剥离保留 `phase` / `pool`                                                       | 改     |
| `lib/adminOverview.ts` / `app/manage/HealthSection.tsx` / `app/manage/SignalsSection.tsx` | 技能池卡；推送表族名                                                                          | 改     |
| `app/follow/page.tsx` / `lib/i18n/dict/follow.ts`                                         | 族、emoji、镜像类型、文案与英译                                                               | 改     |
| `worker/embeddedEngine.ts`                                                                | 共识循环里 runFollowCycle 之前算技能池                                                        | 改     |
| `scripts/skill-consensus-replay.ts`                                                       | 技能共识上线前一次性回放                                                                      | **新** |
| 文档                                                                                      | api-access / signals-api / README×2 / ARCHITECTURE / guide / CHANGELOG / docs 索引            | 改     |

---

### Task 0: 基线核对（不提交）

- [ ] **Step 1: 确认分支与工作区**

Run: `git branch --show-current && git status --short`
Expected: 分支 `claude/strategy-iteration-brainstorm-144245`；只有本批两份文档（设计 + 本计划）与 `docs/README.md` 的改动。

- [ ] **Step 2: 跑一遍全量基线**

Run: `npm run typecheck && node node_modules/vitest/vitest.mjs run 2>&1 | tail -6`
Expected: 类型 0 错；测试全绿（记下测试总数，最终验收对照）。若出现 `ERR_DLOPEN_FAILED`（better-sqlite3 binding 与本机 node 不一致），先 `npm rebuild better-sqlite3` 再重跑。

---

### Task 1: 市场资料加开赛时间

**Files:**

- Modify: `lib/gamma.ts`（MarketMeta 14-42、normalize 147-171、META_V 236-242，新增两个导出函数）
- Modify: `lib/earlyWinner.ts:40-51`
- Test: `lib/gamma.test.ts`
- Fix（类型检查报出的全部 `MarketMeta` 字面量）: `lib/followCycle.test.ts`、`lib/reverse.test.ts`、`lib/alertOutcomes.test.ts`、`lib/xPregame.test.ts`、`lib/gamma.test.ts` 的 `meta()` 等

**Interfaces:**

- Produces: `MarketMeta.gameStartTime: string | null`、`MarketMeta.eventStartTime: string | null`；`export function parseGammaTs(s: string | null | undefined): number | null`；`export function marketStartTs(meta: Pick<MarketMeta, "gameStartTime" | "eventStartTime"> | null | undefined): number | null`

- [ ] **Step 1: 写失败的测试**（追加到 `lib/gamma.test.ts` 末尾；import 行补上 `parseGammaTs, marketStartTs`）

```ts
describe("parseGammaTs / marketStartTs(第五批:赛前/滚球按开赛时间)", () => {
  const T = Date.UTC(2026, 8, 23, 8, 0, 0) / 1000;
  it("解析 gamma 空格分隔、+00 结尾的格式", () => {
    expect(parseGammaTs("2026-09-23 08:00:00+00")).toBe(T);
  });
  it("解析标准 ISO", () => {
    expect(parseGammaTs("2026-09-23T08:00:00Z")).toBe(T);
  });
  it("空/坏值 → null", () => {
    expect(parseGammaTs(null)).toBeNull();
    expect(parseGammaTs(undefined)).toBeNull();
    expect(parseGammaTs("")).toBeNull();
    expect(parseGammaTs("not a date")).toBeNull();
  });
  it("gameStartTime 优先,缺失退 eventStartTime,都缺 → null", () => {
    expect(
      marketStartTs({
        gameStartTime: "2026-09-23 08:00:00+00",
        eventStartTime: "2026-09-23T09:00:00Z",
      }),
    ).toBe(T);
    expect(
      marketStartTs({
        gameStartTime: null,
        eventStartTime: "2026-09-23T09:00:00Z",
      }),
    ).toBe(T + 3600);
    expect(
      marketStartTs({ gameStartTime: null, eventStartTime: null }),
    ).toBeNull();
    expect(marketStartTs(undefined)).toBeNull();
  });
});
```

再在既有的「META_V=2 的老缓存行…升版重抓一次」用例之后追加（同一 describe 内，复用该文件的 `meta()` helper）：

```ts
it("META_V=3 的老缓存行(含 closed 永久缓存)因开赛时间升版重抓一次", async () => {
  // 赛前/滚球巨鲸的 phase 护栏只认 gameStartTime / eventStartTime;closed 行
  // 缓存永不过期,不 bump 老行上这两个字段永远缺失 —— 钉死 3→4 这次升版。
  const db = openDb(":memory:");
  db.prepare(
    "INSERT INTO market_meta (condition_id, meta_json, fetched_at) VALUES (?, ?, ?)",
  ).run(
    "0xold3",
    JSON.stringify({ conditionId: "0xold3", closed: true, v: 3 }),
    1000,
  );
  const fetcher = vi.fn(async (ids: string[]) =>
    Object.fromEntries(
      ids.map((c) => [
        c,
        meta(c, { closed: true, gameStartTime: "2026-09-23 08:00:00+00" }),
      ]),
    ),
  );
  const out = await getMarketMeta(db, ["0xold3"], { fetcher, nowSec: 1100 });
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(out["0xold3"].gameStartTime).toBe("2026-09-23 08:00:00+00");
  await getMarketMeta(db, ["0xold3"], { fetcher, nowSec: 1200 });
  expect(fetcher).toHaveBeenCalledTimes(1);
});
```

若 `lib/gamma.test.ts` 里有用原始 gamma 行（`clobTokenIds: JSON.stringify(...)` 之类）测 normalize 的用例，在那条用例的原始行里加上 `gameStartTime: "2026-09-23 08:00:00+00", eventStartTime: "2026-09-23T08:00:00Z"`，并断言 normalize 后两字段原样保留；缺字段的原始行断言为 `null`。

- [ ] **Step 2: 跑测试确认失败**

Run: `node node_modules/vitest/vitest.mjs run lib/gamma.test.ts`
Expected: FAIL（`parseGammaTs` / `marketStartTs` 未导出；`gameStartTime` 不存在）

- [ ] **Step 3: 实现**

`lib/gamma.ts` 的 `MarketMeta` 里、`umaDisputed` 之后加：

```ts
/**
 * 开赛时刻原样字符串(2026-09-23 实测 gamma /markets 同一响应自带,零新增
 * 上游):gameStartTime 是 "YYYY-MM-DD HH:MM:SS+00"(空格分隔、非 ISO),
 * eventStartTime 是 ISO。非体育市场通常两者皆无 → null。解析一律走
 * parseGammaTs / marketStartTs。第五批赛前/滚球巨鲸 phase 护栏的唯一依据
 * —— 与 lib/xPregame.ts 按 endDate 定义的「赛前」(距计划结束 1–6h)不是一回事。
 */
gameStartTime: string | null;
eventStartTime: string | null;
```

`normalize` 返回对象末尾（`umaDisputed` 之后）加：

```ts
    gameStartTime:
      typeof row.gameStartTime === "string" ? row.gameStartTime : null,
    eventStartTime:
      typeof row.eventStartTime === "string" ? row.eventStartTime : null,
```

META_V 注释与常量改为：

```ts
//   1 → 2: feesEnabled / feeType / feeSchedule / umaDisputed
//   2 → 3: clobTokenIds(反向对照档翻边定位对面 token 用)
//   3 → 4: gameStartTime / eventStartTime(第五批赛前/滚球巨鲸 phase 护栏用)
const META_V = 4;
```

在 `normalize` 之前加两个导出函数：

```ts
/**
 * gamma 时间字段有两种格式:closedTime / gameStartTime 是
 * "YYYY-MM-DD HH:MM:SS+00"(空格分隔、"+00" 结尾,Date.parse 直接吃会失败),
 * eventStartTime / endDate 是 ISO。统一解析成秒;坏值 → null。
 * 从 lib/earlyWinner.ts 的 parseClosedTime 原样上提(那里改为委托本函数),
 * 两处格式问题只修一处。
 */
export function parseGammaTs(s: string | null | undefined): number | null {
  if (!s) return null;
  let iso = s.trim().replace(" ", "T");
  // "+00" / "+0000" → "+00:00" so Date.parse treats it as a proper offset.
  const m = iso.match(/([+-]\d{2})(\d{2})?$/);
  if (m && !iso.endsWith("Z") && !/[+-]\d{2}:\d{2}$/.test(iso)) {
    iso = iso.slice(0, -m[0].length) + m[1] + ":" + (m[2] ?? "00");
  }
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
}

/** 开赛时刻(秒):gameStartTime 优先(市场级),缺失退 eventStartTime;都缺 → null。 */
export function marketStartTs(
  meta: Pick<MarketMeta, "gameStartTime" | "eventStartTime"> | null | undefined,
): number | null {
  if (!meta) return null;
  return parseGammaTs(meta.gameStartTime) ?? parseGammaTs(meta.eventStartTime);
}
```

`lib/earlyWinner.ts:40-51` 的 `parseClosedTime` 整体替换为（顶部补 `import { parseGammaTs } from "./gamma";`，若已有从 `./gamma` 的 import 就并进去）：

```ts
/**
 * gamma closedTime arrives as "YYYY-MM-DD HH:MM:SS+00" (not ISO); normalize.
 * 实现已上提到 lib/gamma.ts parseGammaTs(第五批 gameStartTime 同格式共用),
 * 保留本导出名是为了不动既有调用方与测试。
 */
export function parseClosedTime(s: string | null | undefined): number | null {
  return parseGammaTs(s);
}
```

- [ ] **Step 4: 补齐所有 `MarketMeta` 字面量**

Run: `npm run typecheck 2>&1 | grep -E "gameStartTime|eventStartTime" | head -40`
逐个在报错的字面量 / fixture 函数里补 `gameStartTime: null, eventStartTime: null`（fixture 函数只补默认值一处）。重复直到类型检查 0 错。

- [ ] **Step 5: 跑测试确认通过**

Run: `node node_modules/vitest/vitest.mjs run lib/gamma.test.ts lib/earlyWinner.test.ts lib/followCycle.test.ts lib/reverse.test.ts lib/alertOutcomes.test.ts lib/xPregame.test.ts`
Expected: PASS

- [ ] **Step 6: 提交**

```bash
git diff -w --stat
git add lib/gamma.ts lib/earlyWinner.ts lib/*.test.ts
git commit -m "feat(gamma): MarketMeta 加开赛时间两字段,parseGammaTs 上提共用,META_V 3→4"
```

---

### Task 2: 通用参数解析（StrategyParams + parseStrategy）

**Files:**

- Modify: `lib/followCandidate.ts:138-190`（StrategyParams）
- Modify: `lib/follow.ts:325-442`（parseStrategy）
- Test: `lib/follow.test.ts`

**Interfaces:**

- Produces（均可选，缺失 = 不启用）：`minPrice?: number`、`phase?: "pregame" | "inplay"`、`pool?: "default" | "skill"`、`minImpact24h?: number`、`minFamilies?: number`、`minDistinctWallets?: number`、`maxAgeDays?: number`、`birthSpanHours?: number`、`minTotalUsd?: number`

- [ ] **Step 1: 写失败的测试**（追加到 `lib/follow.test.ts`，沿用文件里已有的 `parseStrategyForTest` import）

```ts
describe("parseStrategy — 第五批通用参数(设计 §4)", () => {
  const heavy = (extra: Record<string, unknown> = {}) =>
    JSON.stringify({
      source: "heavy",
      minSingleFillUsd: 50000,
      sizeUsd: 500,
      ...extra,
    });

  it("缺失 = 不启用:原档解析结果不带任何新字段", () => {
    const s = parseStrategyForTest(1, heavy())!;
    expect(s.minPrice).toBeUndefined();
    expect(s.phase).toBeUndefined();
    expect(s.pool).toBeUndefined();
    expect(s.minImpact24h).toBeUndefined();
  });

  it("合法值生效", () => {
    const s = parseStrategyForTest(
      2,
      heavy({
        minPrice: 0.05,
        phase: "pregame",
        pool: "skill",
        minImpact24h: 0.3,
      }),
    )!;
    expect(s).toMatchObject({
      minPrice: 0.05,
      phase: "pregame",
      pool: "skill",
      minImpact24h: 0.3,
    });
  });

  it.each([
    ["phase", "live"],
    ["phase", 1],
    ["pool", "elite"],
    ["minPrice", 5],
    ["minPrice", 0],
    ["minPrice", 1],
    ["minImpact24h", 30],
    ["minImpact24h", 0],
  ])("%s=%j 显式非法 → 整条策略跳过(不退化成另一个档)", (k, v) => {
    expect(parseStrategyForTest(3, heavy({ [k]: v }))).toBeNull();
  });

  it("族专属数值字段原样透传(非数值 → undefined)", () => {
    const s = parseStrategyForTest(
      4,
      heavy({
        minFamilies: 2,
        minDistinctWallets: 2,
        maxAgeDays: 7,
        birthSpanHours: 48,
        minTotalUsd: 10000,
      }),
    )!;
    expect(s).toMatchObject({
      minFamilies: 2,
      minDistinctWallets: 2,
      maxAgeDays: 7,
      birthSpanHours: 48,
      minTotalUsd: 10000,
    });
    expect(
      parseStrategyForTest(5, heavy({ minFamilies: "2" }))!.minFamilies,
    ).toBeUndefined();
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node node_modules/vitest/vitest.mjs run lib/follow.test.ts -t "第五批通用参数"`
Expected: FAIL（新字段不存在 / 非法值没有返回 null）

- [ ] **Step 3: 实现**

`lib/followCandidate.ts` 的 `StrategyParams` 末尾（`reverse?: boolean;` 之后）加：

```ts
  // ---- 第五批(2026-09-23,设计 docs/plans/2026-09-23-strategy-tiers-batch5-
  // design.md §4)通用参数:缺失 = 不启用 —— 原 19 档 params_json 都没有这些
  // 字段,行为逐字节不变。「显式但非法」由 parseStrategy 整条跳过(不退化成
  // 另一个档,见那里的注释)。
  /** 最低入场价(0-1 小数,开区间):entry < minPrice 跳过。与 maxPrice 对称。 */
  minPrice?: number;
  /** 赛前/滚球,按 gameStartTime 判(不是 lib/xPregame.ts 的 endDate 口径)。 */
  phase?: "pregame" | "inplay";
  /** 聪明钱标签表:缺失/"default" = 当前池;"skill" = 当前池 ∩ 技能池达标。 */
  pool?: "default" | "skill";
  /** 触发成交额 ÷ gamma volume24hr 的下限(0,1],与告警卡 impact24h 同口径。 */
  minImpact24h?: number;
  // confluence 专属
  minFamilies?: number;
  minDistinctWallets?: number;
  // cohort_follow 专属(与 lib/cohortBirth.ts CohortOptions 同名同义;
  // minWallets / minPerWalletUsd 复用上面 consensus 的同名字段)
  maxAgeDays?: number;
  birthSpanHours?: number;
  minTotalUsd?: number;
```

`lib/follow.ts` 的 `parseStrategy` 里、`reverse` 校验之后、`return` 之前加：

```ts
// ---- 第五批通用参数(设计 §4)。与 side/reverse 的纪律有一处刻意不同:
// 「显式写了但非法」不退默认,而是整条策略跳过并留痕 —— 这四个字段定义的是
// 档的身份或核心门槛,静默退默认会让档悄悄变成另一个档(非法 phase 退默认,
// 「赛前巨鲸」就成了「巨鲸」;非法 minImpact24h 退默认,「相对冲击」就成了
// 「单笔 $5k 就跟」)。与「未知 source 整条跳过」同一理由:宁可少一档,不要
// 影子策略。缺失仍是正常情况(原 19 档都没有),静默不启用。
const minPriceRaw = numOr(p.minPrice);
if (
  p.minPrice !== undefined &&
  !(minPriceRaw != null && minPriceRaw > 0 && minPriceRaw < 1)
) {
  console.warn(
    `[follow] strategy ${id}: minPrice=${JSON.stringify(p.minPrice)} 非法(需 0<x<1 的小数),跳过整条策略`,
  );
  return null;
}
if (p.phase !== undefined && p.phase !== "pregame" && p.phase !== "inplay") {
  console.warn(
    `[follow] strategy ${id}: phase=${JSON.stringify(p.phase)} 非法(需 "pregame" 或 "inplay"),跳过整条策略`,
  );
  return null;
}
if (p.pool !== undefined && p.pool !== "default" && p.pool !== "skill") {
  console.warn(
    `[follow] strategy ${id}: pool=${JSON.stringify(p.pool)} 非法(需 "default" 或 "skill"),跳过整条策略`,
  );
  return null;
}
const impactRaw = numOr(p.minImpact24h);
if (
  p.minImpact24h !== undefined &&
  !(impactRaw != null && impactRaw > 0 && impactRaw <= 1)
) {
  console.warn(
    `[follow] strategy ${id}: minImpact24h=${JSON.stringify(p.minImpact24h)} 非法(需 0<x<=1),跳过整条策略`,
  );
  return null;
}
```

`return { ... }` 里、`minNetUsd` 之后加：

```ts
    minPrice: minPriceRaw ?? undefined,
    phase: p.phase as "pregame" | "inplay" | undefined,
    pool: p.pool as "default" | "skill" | undefined,
    minImpact24h: impactRaw ?? undefined,
    minFamilies: numOr(p.minFamilies) ?? undefined,
    minDistinctWallets: numOr(p.minDistinctWallets) ?? undefined,
    maxAgeDays: numOr(p.maxAgeDays) ?? undefined,
    birthSpanHours: numOr(p.birthSpanHours) ?? undefined,
    minTotalUsd: numOr(p.minTotalUsd) ?? undefined,
```

- [ ] **Step 4: 跑测试确认通过**

Run: `node node_modules/vitest/vitest.mjs run lib/follow.test.ts && npm run typecheck`
Expected: PASS；类型 0 错。既有 `toEqual` 断言不受影响（值为 undefined 的键被忽略）；若有断言受影响，只补新键、不改语义。

- [ ] **Step 5: 提交**

```bash
git add lib/followCandidate.ts lib/follow.ts lib/follow.test.ts
git commit -m "feat(follow): 第五批四个通用参数 —— 缺失不启用,显式非法整条跳过"
```

---

### Task 3: 开仓护栏 phase / minImpact24h / minPrice

**Files:**

- Modify: `lib/follow.ts`（新增导出 `phaseVerdict`；开仓循环 closed 判定之后加两道护栏；maxPrice 块之后加 minPrice）
- Test: `lib/followCycle.test.ts`

**Interfaces:**

- Consumes: `marketStartTs`（Task 1）、`StrategyParams.phase / minImpact24h / minPrice`（Task 2）
- Produces: `export type PhaseVerdict = "ok" | "no_start" | "formed_other_phase" | "entry_other_phase"`；`export function phaseVerdict(phase: "pregame" | "inplay", startTs: number | null, formationTs: number, nowSec: number): PhaseVerdict`

- [ ] **Step 1: 写失败的测试**（追加到 `lib/followCycle.test.ts`；import 补 `phaseVerdict`、`type DB`）

```ts
describe("第五批护栏:phase / minImpact24h / minPrice(设计 §4)", () => {
  // 关掉种子档、只留一条测试档:护栏要单独观察,不能被其它档的开仓混淆。
  const onlyStrategy = (db: DB, params: Record<string, unknown>) => {
    db.prepare("UPDATE follow_strategies SET enabled = 0").run();
    db.prepare(
      "INSERT INTO follow_strategies (name, enabled, params_json, created_at) VALUES ('测试档', 1, ?, 0)",
    ).run(JSON.stringify(params));
  };
  const iso = (sec: number) => new Date(sec * 1000).toISOString();
  const metaOf = (o: Partial<MarketMeta> = {}): MarketMeta => ({
    conditionId: "c1",
    volume24hr: 1_000_000,
    liquidity: null,
    endDate: null,
    closed: false,
    category: null,
    outcomes: ["Yes", "No"],
    outcomePrices: [0.6, 0.4],
    clobTokenIds: ["tok", "tok-no"],
    feesEnabled: false,
    feeType: null,
    feeSchedule: null,
    umaDisputed: null,
    gameStartTime: null,
    eventStartTime: null,
    ...o,
  });
  const run = async (
    params: Record<string, unknown>,
    o: { trades: Trade[]; meta: MarketMeta | null; price: number },
  ) => {
    const db = openDb(":memory:");
    onlyStrategy(db, params);
    const r = await runFollowCycle({
      db,
      fetchWindow: async () => ({ trades: o.trades }),
      getSmart: smart,
      fetchPrice: async () => o.price,
      getMeta: async () => (o.meta ? { c1: o.meta } : {}),
      nowSec: 1800,
    });
    db.close();
    return r.opened;
  };
  // w1 单笔 $60k @0.60,formationTs=1000;nowSec=1800(新鲜度 800s ≤ 900)。
  const whale = [
    trade({ proxyWallet: "w1", size: 100000, price: 0.6, timestamp: 1000 }),
  ];
  const heavy50k = { source: "heavy", minSingleFillUsd: 50000, sizeUsd: 500 };

  it("phaseVerdict 四种情况", () => {
    expect(phaseVerdict("pregame", null, 1000, 1800)).toBe("no_start");
    expect(phaseVerdict("pregame", 2000, 1000, 1800)).toBe("ok");
    expect(phaseVerdict("inplay", 2000, 1000, 1800)).toBe("formed_other_phase");
    expect(phaseVerdict("pregame", 1500, 1000, 1800)).toBe("entry_other_phase");
    expect(phaseVerdict("inplay", 500, 1000, 1800)).toBe("ok");
  });

  it("pregame:形成与开仓都在开赛前才开;缺开赛时间不开", async () => {
    const pre = { ...heavy50k, phase: "pregame" };
    expect(
      await run(pre, {
        trades: whale,
        meta: metaOf({ gameStartTime: iso(2000) }),
        price: 0.6,
      }),
    ).toBe(1);
    expect(
      await run(pre, {
        trades: whale,
        meta: metaOf({ gameStartTime: iso(500) }),
        price: 0.6,
      }),
    ).toBe(0);
    expect(
      await run(pre, {
        trades: whale,
        meta: metaOf({ gameStartTime: iso(1500) }),
        price: 0.6,
      }),
    ).toBe(0);
    expect(await run(pre, { trades: whale, meta: metaOf(), price: 0.6 })).toBe(
      0,
    );
    expect(await run(pre, { trades: whale, meta: null, price: 0.6 })).toBe(0);
  });

  it("inplay:形成与开仓都在开赛后才开", async () => {
    const live = { ...heavy50k, phase: "inplay" };
    expect(
      await run(live, {
        trades: whale,
        meta: metaOf({ gameStartTime: iso(500) }),
        price: 0.6,
      }),
    ).toBe(1);
    expect(
      await run(live, {
        trades: whale,
        meta: metaOf({ eventStartTime: iso(500) }),
        price: 0.6,
      }),
    ).toBe(1);
    expect(
      await run(live, {
        trades: whale,
        meta: metaOf({ gameStartTime: iso(2000) }),
        price: 0.6,
      }),
    ).toBe(0);
  });

  it("minImpact24h:触发额 ÷ volume24hr 达标才开;量缺失不开", async () => {
    // w1 单笔 $6k(size 10000 @0.60)
    const small = [
      trade({ proxyWallet: "w1", size: 10000, price: 0.6, timestamp: 1000 }),
    ];
    const impact = {
      source: "heavy",
      minSingleFillUsd: 5000,
      minImpact24h: 0.3,
      sizeUsd: 500,
    };
    expect(
      await run(impact, {
        trades: small,
        meta: metaOf({ volume24hr: 10_000 }),
        price: 0.6,
      }),
    ).toBe(1);
    expect(
      await run(impact, {
        trades: small,
        meta: metaOf({ volume24hr: 100_000 }),
        price: 0.6,
      }),
    ).toBe(0);
    expect(
      await run(impact, {
        trades: small,
        meta: metaOf({ volume24hr: null }),
        price: 0.6,
      }),
    ).toBe(0);
    expect(await run(impact, { trades: small, meta: null, price: 0.6 })).toBe(
      0,
    );
  });

  it("minPrice:现价低于下限不开", async () => {
    const at = (p: number) => [
      trade({
        proxyWallet: "w1",
        size: Math.round(60000 / p),
        price: p,
        timestamp: 1000,
      }),
    ];
    const floor = { ...heavy50k, minPrice: 0.05 };
    expect(
      await run(floor, { trades: at(0.04), meta: metaOf(), price: 0.04 }),
    ).toBe(0);
    expect(
      await run(floor, { trades: at(0.06), meta: metaOf(), price: 0.06 }),
    ).toBe(1);
  });

  it("三个参数都缺失时行为不变(原档口径)", async () => {
    expect(await run(heavy50k, { trades: whale, meta: null, price: 0.6 })).toBe(
      1,
    );
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node node_modules/vitest/vitest.mjs run lib/followCycle.test.ts -t "第五批护栏"`
Expected: FAIL（`phaseVerdict` 未导出；护栏不存在，本应为 0 的用例开了仓）

- [ ] **Step 3: 实现**

`lib/follow.ts` 顶部从 `./gamma` 的 import 里补 `marketStartTs`（若尚无 value import，加 `import { marketStartTs } from "./gamma";`）。在 `parseStrategyForTest` 导出之后加：

```ts
/**
 * 第五批 phase 护栏的纯判定(设计 §4.2)。形成时刻(鲸鱼成交)与开仓时刻都要
 * 落在同一相位:赛前形成、却因取价失败拖到开赛后才开的仓,赛前档跳过 ——
 * 否则赛前档会混进滚球价格,切分就不干净了。startTs 缺失 → no_start(fail-closed)。
 */
export type PhaseVerdict =
  "ok" | "no_start" | "formed_other_phase" | "entry_other_phase";
export function phaseVerdict(
  phase: "pregame" | "inplay",
  startTs: number | null,
  formationTs: number,
  nowSec: number,
): PhaseVerdict {
  if (startTs == null) return "no_start";
  const wantPre = phase === "pregame";
  const formedPre = formationTs < startTs;
  const entryPre = nowSec < startTs;
  if (formedPre !== wantPre) return "formed_other_phase";
  if (entryPre !== wantPre) return "entry_other_phase";
  return "ok";
}
```

开仓循环里、「已结算市场不开仓」那段 `continue` 之后、取现价 (`let priced`) 之前插入：

```ts
// ---- 第五批护栏(设计 §4.5):放在「拿到 meta 之后、取价之前」——
// 不合格的候选没必要再花一次上游取价。meta 缺失在这里是 fail-closed
// (与上面 closed 判定「缺失≠已结算、照开」刻意相反):phase 与冲击比例
// 是这一档的身份条件,不知道就不能开。
if (s.phase) {
  const verdict = phaseVerdict(
    s.phase,
    marketStartTs(meta[c.conditionId]),
    c.formationTs,
    nowSec,
  );
  if (verdict !== "ok") {
    console.log(
      `[follow] strategy ${s.id} 组 ${c.conditionId}/${c.outcome}: pregame(by gameStartTime) 护栏 phase=${s.phase} 不符(${verdict}),跳过开仓`,
    );
    continue;
  }
}
if (s.minImpact24h != null) {
  // 与告警卡 impact24h 同口径(lib/gamma.ts tradeMarketContext):触发额 ÷
  // gamma volume24hr。heavy 族候选的 totalNetUsd 就是那一笔的成交额。
  const vol = meta[c.conditionId]?.volume24hr ?? null;
  const impact = vol != null && vol > 0 ? c.totalNetUsd / vol : null;
  if (impact == null || impact < s.minImpact24h) {
    console.log(
      `[follow] strategy ${s.id} 组 ${c.conditionId}/${c.outcome}: 冲击 ${
        impact == null ? "未知(缺 volume24hr)" : `${(impact * 100).toFixed(1)}%`
      } < ${(s.minImpact24h * 100).toFixed(0)}%,跳过开仓`,
    );
    continue;
  }
}
```

`if (entry > s.maxPrice) { ... continue; }` 之后插入：

```ts
// 第五批:最低入场价,与 maxPrice 对称(设计 §4.4)。近零入场会让
// 份额 = sizeUsd / entry 放大到百万级 —— 一笔若赢就记入近百万美元的
// 纸面盈利,淹没整档战绩。缺失 = 不启用(原 19 档)。
if (s.minPrice != null && entry < s.minPrice) {
  console.log(
    `[follow] strategy ${s.id} 组 ${c.conditionId}/${c.outcome}: 现价 ${(entry * 100).toFixed(1)}¢ ` +
      `< 最低入场价 ${(s.minPrice * 100).toFixed(1)}¢,跳过开仓`,
  );
  continue;
}
```

- [ ] **Step 4: 跑测试确认通过**

Run: `node node_modules/vitest/vitest.mjs run lib/followCycle.test.ts lib/follow.test.ts && npm run typecheck`
Expected: PASS；类型 0 错

- [ ] **Step 5: 提交**

```bash
git add lib/follow.ts lib/followCycle.test.ts
git commit -m "feat(follow): 开仓循环加 phase/minImpact24h/minPrice 三道护栏(缺失不启用)"
```

---

### Task 4: 技能池模块

**Files:**

- Create: `lib/skillPool.ts`
- Modify: `lib/db.ts`（`openDb` 的建表 exec 块加 `skill_pool_daily`）
- Test: `lib/skillPool.test.ts`（新）

**Interfaces:**

- Consumes: `loadScorecardRows`、`type ScorecardRow`（`lib/channelScorecard.ts`）；`type SmartTag`
- Produces:
  - 常量 `SKILL_MIN_MARKETS = 10`、`SKILL_SHRINK_K = 10`、`SKILL_MIN_SHRUNK = 0.02`、`SKILL_MAX_AGE_SEC = 172800`、`SKILL_COMPUTE_AFTER_SEC = 1800`、`SKILL_META_KEY = "skill_pool_meta"`
  - `interface SkillWalletStat { wallet; nc; nRows; edge; shrunk; eligible }`
  - `computeSkillStats(rows: ScorecardRow[], opts?): SkillWalletStat[]`
  - `interface SkillPoolMeta { day: string; computedAt: number; candidates: number; eligible: number }`
  - `maybeComputeSkillPool(db, opts?: { nowSec?: number; loadRows?: () => ScorecardRow[] }): SkillPoolMeta | null`
  - `readSkillPoolMeta(db): SkillPoolMeta | null`
  - `interface SkillPoolSnapshot { meta: SkillPoolMeta | null; eligible: Set<string>; stale: boolean }`
  - `readSkillPool(db, nowSec): SkillPoolSnapshot`
  - `skillSmartFrom(smart: Map<string, SmartTag>, snap: SkillPoolSnapshot): Map<string, SmartTag>`

- [ ] **Step 1: 写失败的测试**（新建 `lib/skillPool.test.ts`）

```ts
import { describe, it, expect } from "vitest";
import { openDb } from "./db";
import type { ScorecardRow } from "./channelScorecard";
import type { SmartTag } from "./smartWallets";
import {
  computeSkillStats,
  maybeComputeSkillPool,
  readSkillPool,
  readSkillPoolMeta,
  skillSmartFrom,
  SKILL_MAX_AGE_SEC,
} from "./skillPool";

// 一行 = 某钱包在某市场的一次押注;contrib = won − q − feePerShare。
const row = (
  wallet: string,
  market: string,
  won: boolean,
  o: Partial<ScorecardRow> = {},
): ScorecardRow => ({
  wallet,
  conditionId: market,
  alertType: "smart",
  q: 0.5,
  won,
  feePerShare: 0,
  channel: "leaderboard",
  isMarketMaker: false,
  ...o,
});
const markets = (
  wallet: string,
  n: number,
  wins: number,
  o: Partial<ScorecardRow> = {},
) =>
  Array.from({ length: n }, (_, i) =>
    row(wallet, `m-${wallet}-${i}`, i < wins, o),
  );

describe("computeSkillStats(设计 §5.1)", () => {
  const rows = [
    ...markets("a", 10, 6), // edge (6×0.5 − 4×0.5)/10 = 0.1;收缩 0.1×10/20 = 0.05 → 达标
    ...markets("b", 5, 5), // edge 0.5,但只有 5 个市场 → 不达标
    ...markets("c", 20, 11, { feePerShare: 0.03 }), // edge 0.02,收缩 0.0133 → 不达标
    ...markets("mm", 10, 10, { isMarketMaker: true }), // 做市商整行剔除
  ];
  const stats = computeSkillStats(rows);
  const by = Object.fromEntries(stats.map((s) => [s.wallet, s]));

  it("收缩与达标", () => {
    expect(by.a.nc).toBe(10);
    expect(by.a.edge).toBeCloseTo(0.1);
    expect(by.a.shrunk).toBeCloseTo(0.05);
    expect(by.a.eligible).toBe(true);
    expect(by.b.eligible).toBe(false);
    expect(by.c.edge).toBeCloseTo(0.02);
    expect(by.c.shrunk).toBeCloseTo(0.02 * (20 / 30));
    expect(by.c.eligible).toBe(false);
  });
  it("做市商不进候选", () => {
    expect(by.mm).toBeUndefined();
  });
  it("钱包地址统一小写", () => {
    const s = computeSkillStats(markets("0xABC", 10, 6));
    expect(s[0].wallet).toBe("0xabc");
  });
});

describe("maybeComputeSkillPool / readSkillPool(设计 §5.3–5.5)", () => {
  const day0 = Date.UTC(2026, 8, 23) / 1000;
  const loadRows = () => [...markets("a", 10, 6), ...markets("b", 5, 5)];

  it("UTC 00:30 之前不算;之后算一次,同日不重算,次日重算", () => {
    const db = openDb(":memory:");
    expect(
      maybeComputeSkillPool(db, { nowSec: day0 + 600, loadRows }),
    ).toBeNull();
    const m = maybeComputeSkillPool(db, { nowSec: day0 + 2400, loadRows });
    expect(m).toEqual({
      day: "2026-09-23",
      computedAt: day0 + 2400,
      candidates: 2,
      eligible: 1,
    });
    expect(
      maybeComputeSkillPool(db, { nowSec: day0 + 3600, loadRows }),
    ).toBeNull();
    const next = maybeComputeSkillPool(db, {
      nowSec: day0 + 86400 + 2400,
      loadRows,
    });
    expect(next?.day).toBe("2026-09-24");
    const n = db
      .prepare("SELECT COUNT(*) AS n FROM skill_pool_daily")
      .get() as { n: number };
    expect(n.n).toBe(4); // 两天 × 两个候选钱包
    db.close();
  });

  it("没有任何候选也写元信息 —— 否则每一轮都会重算", () => {
    const db = openDb(":memory:");
    const m = maybeComputeSkillPool(db, {
      nowSec: day0 + 2400,
      loadRows: () => [],
    });
    expect(m).toEqual({
      day: "2026-09-23",
      computedAt: day0 + 2400,
      candidates: 0,
      eligible: 0,
    });
    expect(
      maybeComputeSkillPool(db, { nowSec: day0 + 3000, loadRows: () => [] }),
    ).toBeNull();
    db.close();
  });

  it("读最新快照;超过 48 小时判为过期", () => {
    const db = openDb(":memory:");
    expect(readSkillPool(db, day0).stale).toBe(true); // 从未算过
    maybeComputeSkillPool(db, { nowSec: day0 + 2400, loadRows });
    const fresh = readSkillPool(db, day0 + 3000);
    expect(fresh.stale).toBe(false);
    expect([...fresh.eligible]).toEqual(["a"]);
    expect(readSkillPoolMeta(db)?.eligible).toBe(1);
    expect(readSkillPool(db, day0 + 2400 + SKILL_MAX_AGE_SEC + 1).stale).toBe(
      true,
    );
    db.close();
  });
});

describe("skillSmartFrom(设计 §4.3/§5.2)", () => {
  const tag = (o: Partial<SmartTag> = {}): SmartTag => ({
    score: 80,
    winRate: 0.6,
    netPnl: 1,
    isWhitelist: false,
    ...o,
  });
  const smart = new Map<string, SmartTag>([
    ["a", tag()],
    ["b", tag()],
    ["e", tag({ isMarketMaker: true })],
  ]);
  const meta = { day: "2026-09-23", computedAt: 1, candidates: 3, eligible: 2 };

  it("= 当前池 ∩ 技能池达标,做市商除外", () => {
    const out = skillSmartFrom(smart, {
      meta,
      eligible: new Set(["a", "e", "z"]),
      stale: false,
    });
    expect([...out.keys()]).toEqual(["a"]);
  });
  it("快照过期 → 空表(技能档 fail-closed)", () => {
    const out = skillSmartFrom(smart, {
      meta,
      eligible: new Set(["a"]),
      stale: true,
    });
    expect(out.size).toBe(0);
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node node_modules/vitest/vitest.mjs run lib/skillPool.test.ts`
Expected: FAIL（模块不存在）

- [ ] **Step 3: 建表**

`lib/db.ts` 的 `openDb` 建表 exec 块里（与 `walkforward_reports`、`signal_digests` 同一段）加一行：

```sql
    CREATE TABLE IF NOT EXISTS skill_pool_daily (day TEXT NOT NULL, wallet TEXT NOT NULL, nc INTEGER NOT NULL, n_rows INTEGER NOT NULL, edge REAL NOT NULL, shrunk REAL NOT NULL, eligible INTEGER NOT NULL, computed_at INTEGER NOT NULL, PRIMARY KEY (day, wallet));
```

- [ ] **Step 4: 实现 `lib/skillPool.ts`**

```ts
import type { DB } from "./db";
import { loadScorecardRows, type ScorecardRow } from "./channelScorecard";
import type { SmartTag } from "./smartWallets";

// 技能池(第五批,设计 docs/plans/2026-09-23-strategy-tiers-batch5-design.md §5)。
//
// 「聪明钱」目前按赚了多少选(评分 40% 权重在净盈亏),会把运气好的大赢家和
// 靠返佣赚钱的做市机器人一起选进来。技能池换一把尺子:对每个钱包已结算的
// smart / consensus 告警逐行算「在买入价基础上多赢了多少」——
//   contrib = won − q − feePerShare
// 与渠道记分卡、名人堂同一口径(lib/channelScorecard.ts loadScorecardRows 取行、
// 按各自入场价重判胜负、手续费不可定价的行整行剔除)。小样本往 0 收缩:
//   shrunk = edge × nc / (nc + K)
// nc = 去重市场数。达标 = nc ≥ 10 且 shrunk ≥ 0.02。
//
// 只能是**当前池的子集**:实时检测只认 ctx.smart 里的钱包(已离池钱包在实时
// 窗口里本来就不可见),所以这里只产出「达标名单」,由 skillSmartFrom 与当前池
// 取交集。纯 SQL + 纯函数,零上游调用;每个 UTC 日 00:30 后算一次(给隔夜结算
// 的告警留回填时间),快照写 skill_pool_daily(只增不删,与 alerts 同一「证据
// 永久保留」纪律),元信息写 config.skill_pool_meta(没有候选也要写,否则每轮重算)。

export const SKILL_MIN_MARKETS = 10;
export const SKILL_SHRINK_K = 10;
export const SKILL_MIN_SHRUNK = 0.02;
/** 快照超过这个年龄 → 技能档 fail-closed(设计 §4.3)。 */
export const SKILL_MAX_AGE_SEC = 48 * 3600;
/** 每个 UTC 日过了 00:30 才算当天快照。 */
export const SKILL_COMPUTE_AFTER_SEC = 30 * 60;
export const SKILL_META_KEY = "skill_pool_meta";

export interface SkillWalletStat {
  wallet: string;
  /** 去重市场数(有效样本量)。 */
  nc: number;
  nRows: number;
  /** 行均值(概率点,扣费后)。 */
  edge: number;
  shrunk: number;
  eligible: boolean;
}

export interface SkillOpts {
  minMarkets: number;
  k: number;
  minShrunk: number;
}
const DEFAULT_OPTS: SkillOpts = {
  minMarkets: SKILL_MIN_MARKETS,
  k: SKILL_SHRINK_K,
  minShrunk: SKILL_MIN_SHRUNK,
};

const contribOf = (r: ScorecardRow): number =>
  (r.won ? 1 : 0) - r.q - r.feePerShare;

/** 纯函数:逐钱包聚合 → 收缩 → 达标判定。做市商行整行剔除。 */
export function computeSkillStats(
  rows: ScorecardRow[],
  opts: SkillOpts = DEFAULT_OPTS,
): SkillWalletStat[] {
  const by = new Map<
    string,
    { sum: number; n: number; markets: Set<string> }
  >();
  for (const r of rows) {
    if (r.isMarketMaker) continue;
    const w = r.wallet.toLowerCase();
    const acc = by.get(w) ?? { sum: 0, n: 0, markets: new Set<string>() };
    acc.sum += contribOf(r);
    acc.n += 1;
    acc.markets.add(r.conditionId);
    by.set(w, acc);
  }
  const out: SkillWalletStat[] = [];
  for (const [wallet, a] of by) {
    const nc = a.markets.size;
    const edge = a.sum / a.n;
    const shrunk = (edge * nc) / (nc + opts.k);
    out.push({
      wallet,
      nc,
      nRows: a.n,
      edge,
      shrunk,
      eligible: nc >= opts.minMarkets && shrunk >= opts.minShrunk,
    });
  }
  return out.sort(
    (x, y) => y.shrunk - x.shrunk || x.wallet.localeCompare(y.wallet),
  );
}

export interface SkillPoolMeta {
  day: string;
  computedAt: number;
  candidates: number;
  eligible: number;
}

const utcDay = (sec: number): string =>
  new Date(sec * 1000).toISOString().slice(0, 10);

export function readSkillPoolMeta(db: DB): SkillPoolMeta | null {
  const row = db
    .prepare("SELECT value FROM config WHERE key = ?")
    .get(SKILL_META_KEY) as { value: string | null } | undefined;
  if (!row?.value) return null;
  try {
    const m = JSON.parse(row.value) as SkillPoolMeta;
    return typeof m?.day === "string" && typeof m.computedAt === "number"
      ? m
      : null;
  } catch {
    return null;
  }
}

/**
 * 每个 UTC 日算一次(00:30 之后)。返回本次写入的元信息;不该算时返回 null。
 * loadRows 可注入(测试用);默认读 loadScorecardRows(db)——「截至现在」已结算
 * 的全部告警,向前运行时天然不前视。
 */
export function maybeComputeSkillPool(
  db: DB,
  opts: { nowSec?: number; loadRows?: () => ScorecardRow[] } = {},
): SkillPoolMeta | null {
  const nowSec = opts.nowSec ?? Math.floor(Date.now() / 1000);
  const day = utcDay(nowSec);
  const dayStart = Math.floor(Date.parse(`${day}T00:00:00Z`) / 1000);
  if (nowSec - dayStart < SKILL_COMPUTE_AFTER_SEC) return null;
  if (readSkillPoolMeta(db)?.day === day) return null;

  const rows = opts.loadRows ? opts.loadRows() : loadScorecardRows(db).rows;
  const stats = computeSkillStats(rows);
  const meta: SkillPoolMeta = {
    day,
    computedAt: nowSec,
    candidates: stats.length,
    eligible: stats.filter((s) => s.eligible).length,
  };
  const ins = db.prepare(
    `INSERT OR REPLACE INTO skill_pool_daily
       (day, wallet, nc, n_rows, edge, shrunk, eligible, computed_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  db.transaction(() => {
    for (const s of stats) {
      ins.run(
        day,
        s.wallet,
        s.nc,
        s.nRows,
        s.edge,
        s.shrunk,
        s.eligible ? 1 : 0,
        nowSec,
      );
    }
    db.prepare("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)").run(
      SKILL_META_KEY,
      JSON.stringify(meta),
    );
  })();
  console.log(
    `[skillPool] ${day} 快照:候选 ${meta.candidates} 个钱包,达标 ${meta.eligible} 个`,
  );
  return meta;
}

export interface SkillPoolSnapshot {
  meta: SkillPoolMeta | null;
  /** 最新快照里达标的钱包(小写)。 */
  eligible: Set<string>;
  /** 从未算过,或最新快照超过 48 小时。 */
  stale: boolean;
}

export function readSkillPool(db: DB, nowSec: number): SkillPoolSnapshot {
  const meta = readSkillPoolMeta(db);
  if (!meta) return { meta: null, eligible: new Set(), stale: true };
  const rows = db
    .prepare(
      "SELECT wallet FROM skill_pool_daily WHERE day = ? AND eligible = 1",
    )
    .all(meta.day) as { wallet: string }[];
  return {
    meta,
    eligible: new Set(rows.map((r) => r.wallet.toLowerCase())),
    stale: nowSec - meta.computedAt > SKILL_MAX_AGE_SEC,
  };
}

/** 技能档用的标签表 = 当前池 ∩ 技能池达标,做市商除外;快照过期 → 空表。 */
export function skillSmartFrom(
  smart: Map<string, SmartTag>,
  snap: SkillPoolSnapshot,
): Map<string, SmartTag> {
  const out = new Map<string, SmartTag>();
  if (snap.stale) return out;
  for (const [wallet, tag] of smart) {
    if (tag.isMarketMaker) continue;
    if (snap.eligible.has(wallet.toLowerCase())) out.set(wallet, tag);
  }
  return out;
}
```

- [ ] **Step 5: 跑测试确认通过**

Run: `node node_modules/vitest/vitest.mjs run lib/skillPool.test.ts && npm run typecheck`
Expected: PASS；类型 0 错

- [ ] **Step 6: 提交**

```bash
git add lib/skillPool.ts lib/skillPool.test.ts lib/db.ts
git commit -m "feat(skillPool): 技能池 —— 扣费后价格校准 edge 收缩选人,每日快照 skill_pool_daily"
```

---

### Task 5: 检测上下文 skillSmart / walletAges + pool 换表 + 引擎每日计算

**Files:**

- Modify: `lib/followCandidate.ts:104-113`（DetectorCtx）
- Modify: `lib/cohortBirth.ts`（`readCachedAges` 加 `export`）
- Modify: `lib/follow.ts`（ctx 组装、检测循环）
- Modify: `worker/embeddedEngine.ts`（runFollowCycle 之前 `maybeComputeSkillPool`）
- Fix: 所有 `DetectorCtx` 字面量（`lib/source*.test.ts`、`lib/follow*.test.ts` 等，类型检查逐一报出）
- Test: `lib/followCycle.test.ts`

**Interfaces:**

- Consumes: `readSkillPool`、`skillSmartFrom`、`maybeComputeSkillPool`（Task 4）
- Produces: `DetectorCtx.skillSmart: Map<string, SmartTag>`、`DetectorCtx.walletAges: Record<string, number>`；`export function readCachedAges(db: DB, wallets: string[]): Record<string, number>`（cohortBirth）

- [ ] **Step 1: 写失败的测试**（追加到 `lib/followCycle.test.ts`）

```ts
describe("pool=skill:只数技能池钱包(设计 §4.3)", () => {
  const seedSkill = (
    db: DB,
    day: string,
    computedAt: number,
    eligible: string[],
  ) => {
    for (const w of eligible) {
      db.prepare(
        "INSERT INTO skill_pool_daily (day, wallet, nc, n_rows, edge, shrunk, eligible, computed_at) VALUES (?, ?, 10, 10, 0.1, 0.05, 1, ?)",
      ).run(day, w, computedAt);
    }
    db.prepare(
      "INSERT OR REPLACE INTO config (key, value) VALUES ('skill_pool_meta', ?)",
    ).run(
      JSON.stringify({
        day,
        computedAt,
        candidates: eligible.length,
        eligible: eligible.length,
      }),
    );
  };
  const skillParams = {
    source: "consensus",
    minWallets: 2,
    minPerWalletUsd: 5000,
    pool: "skill",
    sizeUsd: 500,
  };
  // w1、w2 各净买 $6k 同向 → 激进规则下成共识
  const pair = [
    trade({
      proxyWallet: "w1",
      transactionHash: "h1",
      size: 10000,
      price: 0.6,
    }),
    trade({
      proxyWallet: "w2",
      transactionHash: "h2",
      size: 10000,
      price: 0.6,
    }),
  ];
  const go = async (setup: (db: DB) => void) => {
    const db = openDb(":memory:");
    db.prepare("UPDATE follow_strategies SET enabled = 0").run();
    db.prepare(
      "INSERT INTO follow_strategies (name, enabled, params_json, created_at) VALUES ('技能测试档', 1, ?, 0)",
    ).run(JSON.stringify(skillParams));
    setup(db);
    const r = await runFollowCycle({
      db,
      fetchWindow: async () => ({ trades: pair }),
      getSmart: smart,
      fetchPrice: async () => 0.6,
      getMeta: async () => ({}),
      nowSec: 1800,
    });
    db.close();
    return r.opened;
  };

  it("两个钱包都在技能池 → 开", async () => {
    expect(
      await go((db) => seedSkill(db, "1970-01-01", 1700, ["w1", "w2"])),
    ).toBe(1);
  });
  it("只有一个在技能池 → 不够 2 个 → 不开", async () => {
    expect(await go((db) => seedSkill(db, "1970-01-01", 1700, ["w1"]))).toBe(0);
  });
  it("快照超过 48 小时 → 不开(fail-closed)", async () => {
    expect(
      await go((db) =>
        seedSkill(db, "1970-01-01", 1800 - 49 * 3600, ["w1", "w2"]),
      ),
    ).toBe(0);
  });
  it("从未算过技能池 → 不开", async () => {
    expect(await go(() => {})).toBe(0);
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node node_modules/vitest/vitest.mjs run lib/followCycle.test.ts -t "pool=skill"`
Expected: FAIL（「只有一个 / 过期 / 从未算过」三例本应 0 却开了仓：pool 目前被忽略）

- [ ] **Step 3: 实现**

`lib/followCandidate.ts` 的 `DetectorCtx` 末尾加（沿用既有字段全部必填的惯例）：

```ts
/**
 * 技能池标签表(第五批,lib/skillPool.ts):当前池 ∩ 技能池达标、做市商除外;
 * 快照缺失/过期时为空表。pool="skill" 的档由 runFollowCycle 用它替换 smart
 * 后再调 detector —— detector 本身不读这个字段,保持零改动。
 */
skillSmart: Map<string, SmartTag>;
/**
 * 钱包年龄(小写地址 → 已验证 first_ts):cohort_follow 用。只读 wallet_age
 * 缓存、不探测上游(与 lib/cohortBirth.ts readCachedAges 同口径)——覆盖约
 * 43% 且不随机,年龄未知的钱包不进同批集合。
 */
walletAges: Record<string, number>;
```

`lib/cohortBirth.ts`：`function readCachedAges(` 改为 `export function readCachedAges(`。

`lib/follow.ts` 顶部加：

```ts
import { readCachedAges } from "./cohortBirth";
import { readSkillPool, skillSmartFrom } from "./skillPool";
```

`runFollowCycle` 里 `earlyWinnerWallets` 预取的 `try/catch` 之后、`const ctx: DetectorCtx = {` 之前加：

```ts
// 技能池(第五批,设计 §4.3/§5):每轮读一次最新快照,只读库。快照缺失/
// 过期 → 空表 → pool=skill 的档本轮无候选(fail-closed),其它档不受影响。
let skillSmart = new Map<string, SmartTag>();
try {
  skillSmart = skillSmartFrom(smart, readSkillPool(db, nowSec));
} catch (e) {
  console.warn("[follow] 技能池读取失败,pool=skill 的档本轮无候选:", e);
}
// 钱包年龄(第五批 cohort_follow 用):只读 wallet_age 缓存,不探测上游。
let walletAges: Record<string, number> = {};
try {
  walletAges = readCachedAges(db, [
    ...new Set(trades.map((t) => t.proxyWallet.toLowerCase())),
  ]);
} catch (e) {
  console.warn("[follow] 钱包年龄预取失败,cohort_follow 本轮无候选:", e);
}
```

`ctx` 字面量加 `skillSmart, walletAges,`。检测循环改为：

```ts
    for (const s of strategies) {
      // pool=skill:只把聪明钱标签表换成技能池子表,detector 零改动(设计 §4.3)。
      const sctx: DetectorCtx =
        s.pool === "skill" ? { ...ctx, smart: ctx.skillSmart } : ctx;
      try {
        candidatesByStrategy.set(s.id, DETECTORS[s.source](trades, s, sctx));
      } catch (e) {
```

（`catch` 块保持原样。）

`worker/embeddedEngine.ts`：顶部 `import { maybeComputeSkillPool } from "../lib/skillPool";`；在共识循环里 `const followResult = await runFollowCycle({` 之前（同一个 try 作用域之内、runFollowCycle 调用之前）加：

```ts
// 技能池每日快照(第五批):纯 SQL + 纯函数、零上游,每个 UTC 日 00:30
// 后首轮算一次;失败只记日志 —— 技能档沿用旧快照,超 48h 自动停开。
try {
  maybeComputeSkillPool(db);
} catch (e) {
  console.warn("[engine] 技能池计算失败(技能档沿用旧快照):", e);
}
```

- [ ] **Step 4: 补齐所有 `DetectorCtx` 字面量**

Run: `npm run typecheck 2>&1 | grep -E "skillSmart|walletAges" | head -40`
逐个补 `skillSmart: new Map(), walletAges: {}`，直到类型检查 0 错。

- [ ] **Step 5: 跑测试确认通过**

Run: `node node_modules/vitest/vitest.mjs run lib/followCycle.test.ts lib/follow.test.ts lib/sourceConsensus.test.ts lib/sourceHeavy.test.ts lib/sourceLopsided.test.ts lib/sourceResolved.test.ts lib/sourceWallet.test.ts lib/cohortBirth.test.ts && npm run typecheck`
Expected: PASS；类型 0 错

- [ ] **Step 6: 提交**

```bash
git diff -w --stat
git add lib/followCandidate.ts lib/cohortBirth.ts lib/follow.ts worker/embeddedEngine.ts lib/*.test.ts
git commit -m "feat(follow): DetectorCtx 加技能池/钱包年龄,pool=skill 换标签表,引擎每日算技能池"
```

---

### Task 6: 新族 cohort_follow（同批新钱包）

**Files:**

- Create: `lib/sourceCohortFollow.ts`
- Modify: `lib/followCandidate.ts`（`FOLLOW_SOURCE_KINDS` 加 `"cohort_follow"`；`DETECTORS` 注册）
- Test: `lib/sourceCohortFollow.test.ts`（新）

**Interfaces:**

- Consumes: `detectCohorts`、`DEFAULT_COHORT`、`type CohortOptions`（cohortBirth）；`DetectorCtx.walletAges`（Task 5）
- Produces: `export const detectCohortFollowCandidates: Detector`

- [ ] **Step 1: 写失败的测试**（新建 `lib/sourceCohortFollow.test.ts`）

```ts
import { describe, it, expect } from "vitest";
import { detectCohorts, DEFAULT_COHORT } from "./cohortBirth";
import type { DetectorCtx, StrategyParams } from "./followCandidate";
import { detectCohortFollowCandidates } from "./sourceCohortFollow";
import type { Trade } from "./types";

const NOW = 100 * 86400;
const DAY = 86400;
const trade = (o: Partial<Trade>): Trade => ({
  proxyWallet: "n1",
  side: "BUY",
  asset: "tok",
  conditionId: "c1",
  size: 6000,
  price: 0.6,
  timestamp: NOW - 100,
  title: "T",
  slug: "s",
  eventSlug: "e",
  outcome: "Yes",
  outcomeIndex: 0,
  transactionHash: "h",
  ...o,
});
// 三个新钱包各净买 $3.6k 同向,合计 $10.8k;出生相差 ≤24h、年龄 ≤7 天。
const trades = [
  trade({ proxyWallet: "n1", transactionHash: "h1" }),
  trade({ proxyWallet: "n2", transactionHash: "h2" }),
  trade({ proxyWallet: "n3", transactionHash: "h3", timestamp: NOW - 50 }),
];
const ages = { n1: NOW - 2 * DAY, n2: NOW - 2.5 * DAY, n3: NOW - 3 * DAY };
const ctx = (o: Partial<DetectorCtx> = {}): DetectorCtx => ({
  smart: new Map(),
  nowSec: NOW,
  contested: [],
  earlyWinnerWallets: new Set(),
  prevTilt: new Map(),
  skillSmart: new Map(),
  walletAges: ages,
  ...o,
});
const params = (o: Partial<StrategyParams> = {}): StrategyParams => ({
  id: 99,
  source: "cohort_follow",
  sizeUsd: 500,
  exitRule: "settlement",
  maxEntryDeviationCents: 10,
  maxPrice: 0.95,
  freshSec: 900,
  ...DEFAULT_COHORT,
  ...o,
});

describe("detectCohortFollowCandidates(设计 §3.2)", () => {
  it("与同批出生告警同一个纯函数、逐条一致", () => {
    const groups = detectCohorts(trades, ages, DEFAULT_COHORT, NOW);
    expect(groups).toHaveLength(1);
    const [c] = detectCohortFollowCandidates(trades, params(), ctx());
    const g = groups[0];
    expect(c).toMatchObject({
      conditionId: g.conditionId,
      outcome: g.outcome,
      outcomeIndex: g.outcomeIndex,
      asset: g.asset,
      formationTs: g.lastTs,
      referencePrice: g.avgBuyPrice,
      sourceKind: "cohort_follow",
      walletCount: g.walletCount,
      totalNetUsd: g.totalNetUsd,
    });
    expect(c.wallets?.every((w) => w.score === null)).toBe(true);
  });

  it("年龄未缓存的钱包不计入 → 不够 3 个 → 无候选", () => {
    const { n3: _drop, ...partial } = ages;
    expect(
      detectCohortFollowCandidates(
        trades,
        params(),
        ctx({ walletAges: partial }),
      ),
    ).toEqual([]);
  });

  it("组的最后一笔早于新鲜度窗口 → 跳过", () => {
    expect(
      detectCohortFollowCandidates(trades, params({ freshSec: 10 }), ctx()),
    ).toEqual([]);
  });

  it("门槛来自参数(minTotalUsd 抬高到 $20k → 无候选)", () => {
    expect(
      detectCohortFollowCandidates(
        trades,
        params({ minTotalUsd: 20000 }),
        ctx(),
      ),
    ).toEqual([]);
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node node_modules/vitest/vitest.mjs run lib/sourceCohortFollow.test.ts`
Expected: FAIL（模块不存在）。若第一个用例里 `groups` 长度不是 1，先读 `lib/cohortBirth.ts` 的 `detectCohorts` 判据，调整 fixture（金额 / 出生跨度），保证基准场景确实成组——测试的意义是「与 detectCohorts 逐条一致」，不是替它发明判据。

- [ ] **Step 3: 实现 `lib/sourceCohortFollow.ts`**

```ts
import {
  DEFAULT_COHORT,
  detectCohorts,
  type CohortOptions,
} from "./cohortBirth";
import type { Detector, FollowCandidate } from "./followCandidate";

/**
 * 同批新钱包(第五批,设计 docs/plans/2026-09-23-strategy-tiers-batch5-
 * design.md §3.2):跟随同批出生检测 —— ≥3 个出生时刻相近、年龄 ≤7 天的新钱包
 * 在同一市场同一边各自净买达标。
 *
 * 直接复用告警侧的纯函数 detectCohorts,同一份窗口、同一份年龄缓存 → 与 cohort
 * 告警逐条一致;不读 alerts 表里的告警,因为 runCohortCycle 在共识循环里排在
 * runFollowCycle 之后,读告警要晚一轮。年龄只认 ctx.walletAges(wallet_age 缓存
 * 裸读,覆盖约 43% 且不随机)—— 这一档看到的是「被查过年龄的新钱包群」,
 * 不是全部新钱包群,只是向前观察的起点。第一个不依赖聪明钱池的档。
 */
export const detectCohortFollowCandidates: Detector = (trades, params, ctx) => {
  const opts: CohortOptions = {
    maxAgeDays: params.maxAgeDays ?? DEFAULT_COHORT.maxAgeDays,
    birthSpanHours: params.birthSpanHours ?? DEFAULT_COHORT.birthSpanHours,
    minWallets: params.minWallets ?? DEFAULT_COHORT.minWallets,
    minPerWalletUsd: params.minPerWalletUsd ?? DEFAULT_COHORT.minPerWalletUsd,
    minTotalUsd: params.minTotalUsd ?? DEFAULT_COHORT.minTotalUsd,
  };
  const out: FollowCandidate[] = [];
  let stale = 0;
  for (const g of detectCohorts(trades, ctx.walletAges, opts, ctx.nowSec)) {
    // lastTs = 组内最后一笔成交(cohortBirth 定性的计时锚点);查重键
    // UNIQUE(strategy,market,outcome) 保证组升级(成员变多)不会重复开仓。
    if (ctx.nowSec - g.lastTs > params.freshSec) {
      stale++;
      continue;
    }
    out.push({
      conditionId: g.conditionId,
      outcome: g.outcome,
      outcomeIndex: g.outcomeIndex,
      asset: g.asset,
      title: g.title,
      slug: g.slug,
      eventSlug: g.eventSlug,
      formationTs: g.lastTs,
      referencePrice: g.avgBuyPrice,
      sourceKind: "cohort_follow",
      walletCount: g.walletCount,
      totalNetUsd: g.totalNetUsd,
      // 新钱包不在聪明钱池,检测时没有评分可记 —— score=null 诚实透传。
      wallets: g.wallets.map((w) => ({
        wallet: w.wallet,
        netUsd: w.netUsd,
        score: null,
      })),
    });
  }
  if (stale > 0) {
    console.log(
      `[follow] strategy ${params.id} (cohort_follow) 新鲜度闸门:跳过 ${stale} 个陈旧同批组`,
    );
  }
  return out;
};
```

`lib/followCandidate.ts`：`FOLLOW_SOURCE_KINDS` 末尾加 `"cohort_follow", // 第五批:同批新钱包(复用 cohortBirth 检测)`；顶部加 `import { detectCohortFollowCandidates } from "./sourceCohortFollow";`（值导入；新文件对本文件只有 `import type`，不构成运行时环——沿用文件头已有的论证）；`DETECTORS` 加 `cohort_follow: detectCohortFollowCandidates,`，并把注册表头注释的「六个源」改为「八个源」（Task 7 之后才真的是八个；本 Task 先写「七个源(含第五批 cohort_follow)」，Task 7 再改成八个）。

- [ ] **Step 4: 跑测试确认通过**

Run: `node node_modules/vitest/vitest.mjs run lib/sourceCohortFollow.test.ts lib/followCycle.test.ts && npm run typecheck`
Expected: PASS；类型 0 错（`buildEntryVariants` 的 `else` 分支暂时会接住新 source，Task 9 修正）

- [ ] **Step 5: 提交**

```bash
git add lib/sourceCohortFollow.ts lib/sourceCohortFollow.test.ts lib/followCandidate.ts
git commit -m "feat(follow): 新检测族 cohort_follow —— 同批新钱包,复用 detectCohorts 纯函数"
```

---

### Task 7: 新族 confluence（信号共振）

**Files:**

- Create: `lib/sourceConfluence.ts`
- Modify: `lib/followCandidate.ts`（`FOLLOW_SOURCE_KINDS` 加 `"confluence"`；`DETECTORS` 注册）
- Test: `lib/sourceConfluence.test.ts`（新）

**Interfaces:**

- Consumes: 各族 detector 函数（直接从各自文件导入，**不经 DETECTORS**，避免运行时环）；`detectCohortFollowCandidates`（Task 6）
- Produces: `export interface ConfluenceRef { kind: FollowSourceKind; detect: Detector; params: Partial<StrategyParams> }`；`export const CONFLUENCE_REFERENCE: readonly ConfluenceRef[]`；`export function makeConfluenceDetector(refs: readonly ConfluenceRef[]): Detector`；`export const detectConfluenceCandidates: Detector`

- [ ] **Step 1: 写失败的测试**（新建 `lib/sourceConfluence.test.ts`）

```ts
import { describe, it, expect } from "vitest";
import type {
  Detector,
  DetectorCtx,
  FollowCandidate,
  StrategyParams,
} from "./followCandidate";
import type { SmartTag } from "./smartWallets";
import {
  detectConfluenceCandidates,
  makeConfluenceDetector,
  type ConfluenceRef,
} from "./sourceConfluence";
import type { Trade } from "./types";

const NOW = 20_000;
const trade = (o: Partial<Trade>): Trade => ({
  proxyWallet: "w1",
  side: "BUY",
  asset: "tok",
  conditionId: "c1",
  size: 100,
  price: 0.6,
  timestamp: NOW - 600,
  title: "T",
  slug: "s",
  eventSlug: "e",
  outcome: "Yes",
  outcomeIndex: 0,
  transactionHash: "h",
  ...o,
});
const tag = (score: number): SmartTag => ({
  score,
  winRate: 0.6,
  netPnl: 1,
  isWhitelist: true,
});
const ctx = (o: Partial<DetectorCtx> = {}): DetectorCtx => ({
  smart: new Map([
    ["w1", tag(95)],
    ["w2", tag(80)],
  ]),
  nowSec: NOW,
  contested: [],
  earlyWinnerWallets: new Set(),
  prevTilt: new Map(),
  skillSmart: new Map(),
  walletAges: {},
  ...o,
});
const params = (o: Partial<StrategyParams> = {}): StrategyParams => ({
  id: 98,
  source: "confluence",
  sizeUsd: 500,
  exitRule: "settlement",
  maxEntryDeviationCents: 10,
  maxPrice: 0.95,
  freshSec: 900,
  minFamilies: 2,
  minDistinctWallets: 2,
  ...o,
});

describe("detectConfluenceCandidates(真实参考族,设计 §3.1)", () => {
  it("巨鲸 + 共识,两个不同钱包 → 成立;formationTs = 条件补齐时刻", () => {
    const trades = [
      // w1 单笔 $60k(巨鲸 ✓;评分 95 净买 $60k → 高分独狼也 ✓,但同一钱包)
      trade({
        proxyWallet: "w1",
        transactionHash: "h1",
        size: 100000,
        timestamp: NOW - 700,
      }),
      // w2 $6k → 与 w1 凑成 ≥2 钱包、每钱包 ≥$5k 的共识
      trade({
        proxyWallet: "w2",
        transactionHash: "h2",
        size: 10000,
        timestamp: NOW - 500,
      }),
    ];
    const out = detectConfluenceCandidates(trades, params(), ctx());
    expect(out).toHaveLength(1);
    expect(out[0].sourceKind).toBe("confluence");
    expect(out[0].walletCount).toBe(2);
    // 巨鲸与高分独狼都只含 w1(不同钱包数 1,不够);共识到位(w2 跨线)才补齐。
    // 若共识族的 formationTs 语义与此不同,以 sourceConsensus 的实际输出为准改这条断言。
    expect(out[0].formationTs).toBe(NOW - 500);
  });

  it("同一钱包触发巨鲸 + 高分独狼 → 只有 1 个不同钱包 → 不成立", () => {
    const trades = [trade({ proxyWallet: "w1", size: 100000 })];
    expect(detectConfluenceCandidates(trades, params(), ctx())).toEqual([]);
  });

  it("只有一个族命中 → 不成立", () => {
    const trades = [
      trade({ proxyWallet: "w1", transactionHash: "h1", size: 10000 }), // $6k:不够巨鲸/独狼
      trade({ proxyWallet: "w2", transactionHash: "h2", size: 10000 }),
    ];
    expect(detectConfluenceCandidates(trades, params(), ctx())).toEqual([]);
  });

  it("补齐时刻早于共振自身的新鲜度窗口 → 不补开", () => {
    const trades = [
      trade({
        proxyWallet: "w1",
        transactionHash: "h1",
        size: 100000,
        timestamp: NOW - 3000,
      }),
      trade({
        proxyWallet: "w2",
        transactionHash: "h2",
        size: 10000,
        timestamp: NOW - 2000,
      }),
    ];
    expect(detectConfluenceCandidates(trades, params(), ctx())).toEqual([]);
  });
});

describe("makeConfluenceDetector(注入参考族)", () => {
  const cand = (o: Partial<FollowCandidate>): FollowCandidate => ({
    conditionId: "c1",
    outcome: "Yes",
    outcomeIndex: 0,
    asset: "tok",
    title: "T",
    slug: "s",
    eventSlug: "e",
    formationTs: NOW - 100,
    referencePrice: 0.6,
    sourceKind: "heavy",
    walletCount: 1,
    totalNetUsd: 1000,
    wallets: [{ wallet: "a", netUsd: 1000, score: 80 }],
    ...o,
  });
  const ref = (
    kind: ConfluenceRef["kind"],
    detect: Detector,
  ): ConfluenceRef => ({ kind, detect, params: {} });
  const fixed =
    (c: FollowCandidate): Detector =>
    () => [c];

  it("子检测抛错只算该族未命中,其余照常计票", () => {
    const boom: Detector = () => {
      throw new Error("boom");
    };
    const det = makeConfluenceDetector([
      ref("lopsided", boom),
      ref("heavy", fixed(cand({ formationTs: NOW - 300 }))),
      ref(
        "consensus",
        fixed(
          cand({
            sourceKind: "consensus",
            formationTs: NOW - 200,
            wallets: [{ wallet: "b", netUsd: 900, score: 70 }],
          }),
        ),
      ),
    ]);
    const out = det([], params(), ctx());
    expect(out).toHaveLength(1);
    expect(out[0].formationTs).toBe(NOW - 200);
    expect(out[0].wallets?.map((w) => w.wallet).sort()).toEqual(["a", "b"]);
  });

  it("钱包并集按地址去重、netUsd 取各族最大值", () => {
    const det = makeConfluenceDetector([
      ref(
        "heavy",
        fixed(cand({ wallets: [{ wallet: "A", netUsd: 100, score: 80 }] })),
      ),
      ref(
        "consensus",
        fixed(
          cand({
            wallets: [
              { wallet: "a", netUsd: 300, score: 80 },
              { wallet: "b", netUsd: 50, score: 60 },
            ],
          }),
        ),
      ),
    ]);
    const [c] = det([], params(), ctx());
    expect(c.walletCount).toBe(2);
    expect(c.totalNetUsd).toBe(350);
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node node_modules/vitest/vitest.mjs run lib/sourceConfluence.test.ts`
Expected: FAIL（模块不存在）

- [ ] **Step 3: 实现 `lib/sourceConfluence.ts`**

```ts
import type {
  CandidateWallet,
  Detector,
  FollowCandidate,
  FollowSourceKind,
  StrategyParams,
} from "./followCandidate";
import { detectCohortFollowCandidates } from "./sourceCohortFollow";
import { detectConsensusCandidates } from "./sourceConsensus";
import { detectHeavyCandidates } from "./sourceHeavy";
import { detectLopsidedCandidates } from "./sourceLopsided";
import { detectResolvedCandidates } from "./sourceResolved";
import {
  detectEarlyWinnerCandidates,
  detectLoneWolfCandidates,
} from "./sourceWallet";

/**
 * 信号共振(第五批,设计 docs/plans/2026-09-23-strategy-tiers-batch5-design.md
 * §3.1):同一市场同一边,被 ≥minFamilies 个**不同检测族**、≥minDistinctWallets
 * 个**不同钱包**先后看多。
 *
 * 为什么在这里用冻结的参考参数把各族 detector 重跑一遍,而不是读
 * strategy_signals / follow_positions:那两张表只记「过了各档护栏、真的开了仓」
 * 的信号,被 maxPrice / 偏离护栏 / 取价失败拦下的信号不落库,读库会系统性漏计。
 * 也不读「其它已启用档各自的阈值」:同族多档阈值不同,信哪一档没有唯一答案。
 * 参考参数 = 各族最宽松的正向档;反向档、「逆势少数边」(side=minor 的对照)、
 * 共振自身都不计票。
 *
 * 为什么要「不同钱包」:同一钱包的一笔 $50k、评分 90 的单会同时触发巨鲸与
 * 高分独狼,那是一个人说了两遍,不是两个来源的共振。
 *
 * 各族 detector 直接从各自文件导入(不经 followCandidate 的 DETECTORS),
 * 否则 followCandidate → sourceConfluence → followCandidate 会形成运行时环。
 */
export interface ConfluenceRef {
  kind: FollowSourceKind;
  detect: Detector;
  params: Partial<StrategyParams>;
}

/** 子检测回看整个 6h 窗口;共振自身的新鲜度由成立时刻单独判断。 */
const LOOKBACK_SEC = 6 * 3600;

export const CONFLUENCE_REFERENCE: readonly ConfluenceRef[] = [
  // 激进
  {
    kind: "consensus",
    detect: detectConsensusCandidates,
    params: { minWallets: 2, minPerWalletUsd: 5000 },
  },
  // 巨鲸
  {
    kind: "heavy",
    detect: detectHeavyCandidates,
    params: { minSingleFillUsd: 50000 },
  },
  // 一边倒分歧(只跟主导边;逆势少数边是对照档,不计票)
  {
    kind: "lopsided",
    detect: detectLopsidedCandidates,
    params: { minTiltPct: 0.7, side: "lead" },
  },
  // 分歧解除(无可调阈值)
  { kind: "resolved", detect: detectResolvedCandidates, params: {} },
  // 高分独狼
  {
    kind: "lone_wolf",
    detect: detectLoneWolfCandidates,
    params: { minWalletScore: 90, minNetUsd: 10000 },
  },
  // 早期赢家跟投
  {
    kind: "early_winner",
    detect: detectEarlyWinnerCandidates,
    params: { minNetUsd: 5000 },
  },
  // 同批新钱包(门槛缺省 = DEFAULT_COHORT)
  { kind: "cohort_follow", detect: detectCohortFollowCandidates, params: {} },
];

const refParams = (
  base: StrategyParams,
  ref: ConfluenceRef,
): StrategyParams => ({
  id: base.id,
  source: ref.kind,
  sizeUsd: base.sizeUsd,
  exitRule: base.exitRule,
  maxEntryDeviationCents: base.maxEntryDeviationCents,
  maxPrice: base.maxPrice,
  freshSec: LOOKBACK_SEC,
  side: "lead",
  reverse: false,
  ...ref.params,
});

export function makeConfluenceDetector(
  refs: readonly ConfluenceRef[],
): Detector {
  return (trades, params, ctx) => {
    const minFamilies = params.minFamilies ?? 2;
    const minDistinctWallets = params.minDistinctWallets ?? 2;
    // (cid|outcome) → 族 → 该族最早的候选
    const hits = new Map<string, Map<FollowSourceKind, FollowCandidate>>();
    for (const ref of refs) {
      let cands: FollowCandidate[];
      try {
        cands = ref.detect(trades, refParams(params, ref), ctx);
      } catch (e) {
        console.warn(
          `[follow] strategy ${params.id} (confluence) 子检测 ${ref.kind} 抛错,本轮视为未命中:`,
          e,
        );
        continue;
      }
      for (const c of cands) {
        const key = `${c.conditionId}|${c.outcome}`;
        const fam =
          hits.get(key) ?? new Map<FollowSourceKind, FollowCandidate>();
        const prev = fam.get(ref.kind);
        if (!prev || c.formationTs < prev.formationTs) fam.set(ref.kind, c);
        hits.set(key, fam);
      }
    }
    const out: FollowCandidate[] = [];
    let stale = 0;
    for (const fam of hits.values()) {
      if (fam.size < minFamilies) continue;
      // 按形成时刻依次加入:族数与不同钱包数都达标的那一刻 = 共振成立。
      const ordered = [...fam.values()].sort(
        (a, b) => a.formationTs - b.formationTs,
      );
      const wallets = new Map<string, CandidateWallet>();
      // 用普通 for 而不是 forEach:回调里给外层变量赋值,TypeScript 的控制流
      // 分析看不见,会把 completing 收窄成 null/never 导致编译失败。
      let completing: FollowCandidate | null = null;
      for (let i = 0; i < ordered.length; i++) {
        const c = ordered[i];
        for (const w of c.wallets ?? []) {
          const k = w.wallet.toLowerCase();
          const prev = wallets.get(k);
          if (!prev || w.netUsd > prev.netUsd)
            wallets.set(k, { ...w, wallet: k });
        }
        if (
          !completing &&
          i + 1 >= minFamilies &&
          wallets.size >= minDistinctWallets
        ) {
          completing = c;
        }
      }
      if (!completing) continue;
      const done: FollowCandidate = completing;
      if (ctx.nowSec - done.formationTs > params.freshSec) {
        stale++;
        continue;
      }
      const union = [...wallets.values()];
      out.push({
        ...done,
        sourceKind: "confluence",
        walletCount: union.length,
        totalNetUsd: union.reduce((s, w) => s + w.netUsd, 0),
        wallets: union,
      });
    }
    if (stale > 0) {
      console.log(
        `[follow] strategy ${params.id} (confluence) 新鲜度闸门:跳过 ${stale} 个早已成立的共振(不补开历史)`,
      );
    }
    return out;
  };
}

export const detectConfluenceCandidates: Detector =
  makeConfluenceDetector(CONFLUENCE_REFERENCE);
```

（注意：`wallets` 是成立后并集的全部钱包——成立之后才到位的族也会并入；这是归因信息，不影响成立时刻与开仓判定。）

`lib/followCandidate.ts`：`FOLLOW_SOURCE_KINDS` 加 `"confluence", // 第五批:信号共振(≥2 检测族 + ≥2 不同钱包)`；顶部加 `import { detectConfluenceCandidates } from "./sourceConfluence";`；`DETECTORS` 加 `confluence: detectConfluenceCandidates,`；注册表头注释改为「八个源」，并补一句「第五批新增 cohort_follow 与 confluence（设计 docs/plans/2026-09-23-strategy-tiers-batch5-design.md §3）」。

- [ ] **Step 4: 跑测试确认通过**

Run: `node node_modules/vitest/vitest.mjs run lib/sourceConfluence.test.ts lib/followCycle.test.ts && npm run typecheck`
Expected: PASS；类型 0 错。第一个用例若 `formationTs` 与断言不符，读 `lib/sourceConsensus.ts` 的共识 formationTs 语义（第 N 人到位时刻），按实际输出修正断言，**不要改实现去迁就断言**。

- [ ] **Step 5: 提交**

```bash
git add lib/sourceConfluence.ts lib/sourceConfluence.test.ts lib/followCandidate.ts
git commit -m "feat(follow): 新检测族 confluence —— ≥2 检测族且 ≥2 不同钱包同向才算共振"
```

---

### Task 8: 种子 v5 + 档位码 + 英文名 + 既有测试适配

**Files:**

- Modify: `lib/db.ts:543-769`（门控、种子数组、版本写回）
- Modify: `lib/strategyCodes.ts:32-59`、`lib/xComposer.ts:1149-1169`
- Test: `lib/follow.db.test.ts`、`lib/strategyCodes.test.ts`（以及全量跑出来的受影响测试）

**Interfaces:**

- Produces: 6 行新 `follow_strategies`（名字 / params_json 见下）；`STRATEGY_CODE` 与 `STRATEGY_EN` 各 +6

- [ ] **Step 1: 写失败的测试**（`lib/follow.db.test.ts`）

把 `ALL_STRATEGY_NAMES` 追加 6 个名字：`"相对冲击", "信号共振", "同批新钱包", "赛前巨鲸", "滚球巨鲸", "技能共识"`；`NEW_STRATEGY_SOURCES` 追加：

```ts
  相对冲击: "heavy",
  信号共振: "confluence",
  同批新钱包: "cohort_follow",
  赛前巨鲸: "heavy",
  滚球巨鲸: "heavy",
  技能共识: "consensus",
```

把文件里全部 `toBe(19)`（行数断言）改为 `toBe(25)`（`grep -n "toBe(19)" lib/follow.db.test.ts` 逐处确认语义是「档位总数」再改）。再追加 v4 → v5 升级用例（仿文件里既有 v3→v4 升级用例的写法）：

既有 v1/v2/v3 升级用例里断言版本号的 `expect(marker).toBe("4")` 全部改为 `toBe("5")`（`grep -n 'toBe("4")' lib/follow.db.test.ts` 逐处确认是 `follow_seed_v`）：同一个 if 块整体加宽，任何旧版本库都会一路升到 v5。

在既有「既有 v3 库升级到 v4」用例之后追加（与它同一手法：临时文件库 + 最小表结构，起点换成当前生产库的形状——19 条 + marker='4'；19 条字面量逐字节抄自 `lib/db.ts` v5 改动前的种子定义）：

```ts
it("既有 v4 库升级到 v5:新增 6 档,既有 19 条 params_json 逐字节未变,推送默认关", () => {
  const dir = mkdtempSync(join(tmpdir(), "whaledb-"));
  const path = join(dir, "v4.sqlite");
  try {
    const raw = new Database(path);
    raw.prepare("CREATE TABLE config (key TEXT PRIMARY KEY, value TEXT)").run();
    raw
      .prepare(
        "CREATE TABLE follow_strategies (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, enabled INTEGER DEFAULT 1, params_json TEXT, created_at INTEGER)",
      )
      .run();
    const v4Params: [string, string][] = [
      [
        "保守",
        '{"minWallets":3,"minPerWalletUsd":10000,"sizeUsd":500,"exitRule":"settlement","maxEntryDeviationCents":10}',
      ],
      [
        "激进",
        '{"minWallets":2,"minPerWalletUsd":5000,"sizeUsd":500,"exitRule":"settlement","maxEntryDeviationCents":10}',
      ],
      [
        "精英共识",
        '{"source":"consensus","minWallets":2,"minPerWalletUsd":5000,"minWalletScore":80,"sizeUsd":500}',
      ],
      [
        "重仓共识",
        '{"source":"consensus","minWallets":2,"minPerWalletUsd":5000,"minTotalNetUsd":100000,"sizeUsd":500}',
      ],
      [
        "首发共识",
        '{"source":"consensus","minWallets":3,"minPerWalletUsd":10000,"freshSec":300,"sizeUsd":500}',
      ],
      ["巨鲸", '{"source":"heavy","minSingleFillUsd":50000,"sizeUsd":500}'],
      [
        "超级巨鲸",
        '{"source":"heavy","minSingleFillUsd":150000,"sizeUsd":500}',
      ],
      [
        "巨鲸精英",
        '{"source":"heavy","minSingleFillUsd":50000,"minWalletScore":80,"sizeUsd":500}',
      ],
      [
        "一边倒分歧",
        '{"source":"lopsided","minTiltPct":0.7,"minPerSideUsd":5000,"sizeUsd":500}',
      ],
      ["分歧解除", '{"source":"resolved","minPerSideUsd":5000,"sizeUsd":500}'],
      [
        "高分独狼",
        '{"source":"lone_wolf","minWalletScore":90,"minNetUsd":10000,"sizeUsd":500}',
      ],
      [
        "早期赢家跟投",
        '{"source":"early_winner","minNetUsd":5000,"sizeUsd":500}',
      ],
      [
        "逆势少数边",
        '{"source":"lopsided","side":"minor","minTiltPct":0.7,"minPerSideUsd":5000,"sizeUsd":500}',
      ],
      [
        "反巨鲸",
        '{"source":"heavy","reverse":true,"minSingleFillUsd":50000,"sizeUsd":500}',
      ],
      [
        "反超级巨鲸",
        '{"source":"heavy","reverse":true,"minSingleFillUsd":150000,"sizeUsd":500}',
      ],
      [
        "反巨鲸精英",
        '{"source":"heavy","reverse":true,"minSingleFillUsd":50000,"minWalletScore":80,"sizeUsd":500}',
      ],
      [
        "反分歧解除",
        '{"source":"resolved","reverse":true,"minPerSideUsd":5000,"sizeUsd":500}',
      ],
      [
        "反高分独狼",
        '{"source":"lone_wolf","reverse":true,"minWalletScore":90,"minNetUsd":10000,"sizeUsd":500}',
      ],
      [
        "反早期赢家",
        '{"source":"early_winner","reverse":true,"minNetUsd":5000,"sizeUsd":500}',
      ],
    ];
    const rawIns = raw.prepare(
      "INSERT INTO follow_strategies (name, enabled, params_json, created_at) VALUES (?,1,?,?)",
    );
    for (const [name, json] of v4Params) rawIns.run(name, json, 1000);
    raw
      .prepare("INSERT INTO config (key, value) VALUES ('follow_seed_v', '4')")
      .run();
    raw.close();

    const db = openDb(path);
    const rows = db
      .prepare(
        "SELECT name, enabled, push_enabled, params_json FROM follow_strategies",
      )
      .all() as {
      name: string;
      enabled: number;
      push_enabled: number;
      params_json: string;
    }[];
    expect(rows.length).toBe(25);
    expect(rows.map((r) => r.name).sort()).toEqual(
      [...ALL_STRATEGY_NAMES].sort(),
    );

    // 红线:v5 迁移绝不 UPDATE 既有 19 条的任何字段。
    const byName = new Map(rows.map((r) => [r.name, r]));
    for (const [name, expected] of v4Params) {
      expect(
        byName.get(name)?.params_json,
        `策略「${name}」的 params_json 应逐字节未变`,
      ).toBe(expected);
    }
    // 新 6 档:参数逐字节等于设计稿 §2.2;推送关、启用。
    const v5Expected: [string, string][] = [
      [
        "相对冲击",
        '{"source":"heavy","minSingleFillUsd":5000,"minImpact24h":0.3,"minPrice":0.05,"sizeUsd":500}',
      ],
      [
        "信号共振",
        '{"source":"confluence","minFamilies":2,"minDistinctWallets":2,"minPrice":0.05,"sizeUsd":500}',
      ],
      [
        "同批新钱包",
        '{"source":"cohort_follow","maxAgeDays":7,"birthSpanHours":48,"minWallets":3,"minPerWalletUsd":2000,"minTotalUsd":10000,"minPrice":0.05,"sizeUsd":500}',
      ],
      [
        "赛前巨鲸",
        '{"source":"heavy","minSingleFillUsd":50000,"phase":"pregame","sizeUsd":500}',
      ],
      [
        "滚球巨鲸",
        '{"source":"heavy","minSingleFillUsd":50000,"phase":"inplay","sizeUsd":500}',
      ],
      [
        "技能共识",
        '{"source":"consensus","minWallets":2,"minPerWalletUsd":5000,"pool":"skill","sizeUsd":500}',
      ],
    ];
    for (const [name, expected] of v5Expected) {
      const r = byName.get(name);
      expect(r?.params_json, `新档「${name}」参数`).toBe(expected);
      expect(r?.push_enabled, `新档「${name}」推送应默认关`).toBe(0);
      expect(r?.enabled).toBe(1);
    }

    const marker = (
      db
        .prepare("SELECT value FROM config WHERE key = 'follow_seed_v'")
        .get() as { value: string } | undefined
    )?.value;
    expect(marker).toBe("5");
    db.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
```

`lib/strategyCodes.test.ts`：golden 快照 `toEqual({...})` 追加 6 条 name → code。

- [ ] **Step 2: 跑测试确认失败**

Run: `node node_modules/vitest/vitest.mjs run lib/follow.db.test.ts lib/strategyCodes.test.ts`
Expected: FAIL（只有 19 档；code 缺 6 条）

- [ ] **Step 3: 实现**

`lib/db.ts`：`if (followVer?.value !== "4") {` → `!== "5"`；种子数组最后一个元素（「反早期赢家」）之后追加：

```ts
      // ---- v5 第五批(2026-09-23,设计 docs/plans/2026-09-23-strategy-tiers-
      // batch5-design.md §2):6 个新档,全部正向;INSERT 不带 push_enabled →
      // 表默认 0(推送关);线上已保存的 visibleCodes 白名单不含新 code → 公开页
      // 不露出。前 19 行逐字节不动(红线同 v2–v4)。
      // 对照档只差一个维度:赛前/滚球巨鲸 = 巨鲸逐字节 + phase;技能共识 =
      // 激进的检测字段 + pool —— 所以这三档不加 minPrice;三个新假设档统一
      // minPrice 0.05(与 maxPrice 0.95 对称,杜绝近零入场的份额失真)。
      [
        "相对冲击",
        {
          source: "heavy",
          minSingleFillUsd: 5000,
          minImpact24h: 0.3,
          minPrice: 0.05,
          sizeUsd: 500,
        },
      ],
      [
        "信号共振",
        {
          source: "confluence",
          minFamilies: 2,
          minDistinctWallets: 2,
          minPrice: 0.05,
          sizeUsd: 500,
        },
      ],
      [
        "同批新钱包",
        {
          source: "cohort_follow",
          maxAgeDays: 7,
          birthSpanHours: 48,
          minWallets: 3,
          minPerWalletUsd: 2000,
          minTotalUsd: 10000,
          minPrice: 0.05,
          sizeUsd: 500,
        },
      ],
      [
        "赛前巨鲸",
        { source: "heavy", minSingleFillUsd: 50000, phase: "pregame", sizeUsd: 500 },
      ],
      [
        "滚球巨鲸",
        { source: "heavy", minSingleFillUsd: 50000, phase: "inplay", sizeUsd: 500 },
      ],
      [
        "技能共识",
        {
          source: "consensus",
          minWallets: 2,
          minPerWalletUsd: 5000,
          pool: "skill",
          sizeUsd: 500,
        },
      ],
```

版本写回 `'4'` → `'5'`；门控上方的长注释末尾补一段「v4 → v5（第五批）：同一 if 块整体加宽，只追加 6 行」。

`lib/strategyCodes.ts` 的 `STRATEGY_CODE` 末尾加：

```ts
  // 第五批(2026-09-23):发布即冻结,改名只改 name、code 永不变。
  相对冲击: "relative_impact",
  信号共振: "signal_confluence",
  同批新钱包: "cohort_follow",
  赛前巨鲸: "whale_follow_pregame",
  滚球巨鲸: "whale_follow_inplay",
  技能共识: "skill_consensus",
```

`lib/xComposer.ts` 的 `STRATEGY_EN` 末尾加：

```ts
  相对冲击: "Relative Impact",
  信号共振: "Signal Confluence",
  同批新钱包: "Fresh-Wallet Cohort",
  赛前巨鲸: "Pre-game Whale",
  滚球巨鲸: "In-play Whale",
  技能共识: "Skill Consensus",
```

- [ ] **Step 4: 跑全量，适配受影响的既有测试**

Run: `node node_modules/vitest/vitest.mjs run 2>&1 | tail -30`

`openDb(":memory:")` 会自动播种全部 25 档，所以断言「开仓数恰好 = N」「策略数 = 19」的既有测试可能变化。处理原则：

- 断言档位**总数**的：改为 25。
- 断言某场景开仓数的：先确认多出来的仓属于哪个新档（`SELECT s.name FROM follow_positions p JOIN follow_strategies s ON s.id=p.strategy_id`）。新档在默认测试 meta（`{}`）下：相对冲击 / 赛前 / 滚球巨鲸因缺 meta 不开，技能共识因无快照不开，同批新钱包因无年龄缓存不开——**只有信号共振可能在「巨鲸 + 共识」一类场景里开仓**。这种情况把断言改成按档名筛选（只数原来要测的那一档），不要改变测试原本要验证的语义。
- 任何与上面预期不符的变化：停下来查原因，不要硬改断言。

- [ ] **Step 5: 跑测试确认通过**

Run: `node node_modules/vitest/vitest.mjs run && npm run typecheck`
Expected: 全绿；类型 0 错

- [ ] **Step 6: 提交**

```bash
git diff -w --stat
git add lib/db.ts lib/strategyCodes.ts lib/xComposer.ts lib/*.test.ts
git commit -m "feat(follow): 种子 v5 —— 第五批 6 档(19→25),推送关,原 19 档逐字节不变"
```

---

### Task 9: 月度重推变体（minPrice 全族 + 两个新族分支）

**Files:**

- Modify: `lib/walkforward.ts`（`EntrySpec` 加 `minPrice`；`entryMatches` 加分支；`buildEntryVariants` 加新族分支与全族 `minPrice` 变体）
- Test: `lib/walkforward.test.ts`

**Interfaces:**

- Produces: `EntrySpec` 新成员 `{ kind: "minPrice"; min: number }`

> 与设计稿的差异（已同步修订设计稿 §7.1 / §8.2）：walk-forward 只能在**已记录**的仓位字段上做子集回放。「相对冲击」的冲击比例与「信号共振」的命中族数开仓时都没有落库，所以**不做** `minImpact24h ×1.5/×2` 与 `minFamilies + 1` 变体；共振与同批改用可回放的「钱包数 + 1」（`walletCount` 来自 strategy_signals，共振档记录的是不同钱包数）。相对冲击 / 赛前 / 滚球巨鲸自动继承 heavy 族变体，技能共识自动继承 consensus 族变体。

- [ ] **Step 1: 写失败的测试**（追加到 `lib/walkforward.test.ts`，复用文件里构造 `StrategyParams` / `WfPosition` 的既有 helper；若无，按下面内联构造）

```ts
describe("第五批:minPrice 变体与新族分支", () => {
  const P = (o: Partial<StrategyParams>): StrategyParams => ({
    id: 1,
    source: "heavy",
    sizeUsd: 500,
    exitRule: "settlement",
    maxEntryDeviationCents: 10,
    maxPrice: 0.95,
    freshSec: 900,
    ...o,
  });
  const keys = (p: StrategyParams) =>
    buildEntryVariants(p).map((v) => v.entryKey);

  it("所有族都有 minPrice:0.05 收紧变体", () => {
    expect(keys(P({ source: "heavy", minSingleFillUsd: 50000 }))).toContain(
      "minPrice:0.05",
    );
    expect(
      keys(P({ source: "consensus", minWallets: 2, minPerWalletUsd: 5000 })),
    ).toContain("minPrice:0.05");
    expect(keys(P({ source: "lone_wolf", minNetUsd: 10000 }))).toContain(
      "minPrice:0.05",
    );
  });
  it("已经带 minPrice ≥ 0.05 的档不再生成同一变体", () => {
    expect(
      keys(P({ source: "heavy", minSingleFillUsd: 5000, minPrice: 0.05 })),
    ).not.toContain("minPrice:0.05");
  });
  it("confluence:钱包数 + 1,不被兜进 minNetUsd 分支", () => {
    const k = keys(
      P({
        source: "confluence",
        minFamilies: 2,
        minDistinctWallets: 2,
        minPrice: 0.05,
      }),
    );
    expect(k).toContain("minWallets:3");
    expect(k.some((x) => x.startsWith("minNetUsd:"))).toBe(false);
  });
  it("cohort_follow:钱包数 + 1 与每钱包均值 ×1.5/×2", () => {
    const k = keys(
      P({
        source: "cohort_follow",
        minWallets: 3,
        minPerWalletUsd: 2000,
        minTotalUsd: 10000,
        minPrice: 0.05,
      }),
    );
    expect(k).toContain("minWallets:4");
    expect(k).toContain("minAvgPerWalletUsd:3000");
    expect(k).toContain("minAvgPerWalletUsd:4000");
  });
  it("entryMatches:minPrice 按入场价判", () => {
    const pos = { entryPrice: 0.04 } as WfPosition;
    expect(entryMatches({ kind: "minPrice", min: 0.05 }, pos)).toBe(false);
    expect(
      entryMatches(
        { kind: "minPrice", min: 0.05 },
        { ...pos, entryPrice: 0.06 },
      ),
    ).toBe(true);
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node node_modules/vitest/vitest.mjs run lib/walkforward.test.ts -t "第五批"`
Expected: FAIL

- [ ] **Step 3: 实现**

`EntrySpec` 联合类型加一员（放在 `maxPrice` 之后）：

```ts
  /** 第五批:最低入场价收紧(entry ≥ min)。入场价逐仓落库,可回放 —— 原 19 档「加最低价会怎样」的正规答案(设计 D2)。 */
  | { kind: "minPrice"; min: number }
```

`entryMatches` 的 switch 加：

```ts
    case "minPrice":
      return p.entryPrice >= spec.min;
```

`buildEntryVariants`：把末尾的 `} else { // lone_wolf / early_winner ... }` 改为：

```ts
  } else if (p.source === "confluence") {
    // 命中族数开仓时未落库、不可回放;不同钱包数记在 strategy_signals.wallet_count。
    const cur = p.minDistinctWallets ?? 2;
    push("minDistinctWallets", { kind: "minWallets", min: cur + 1 }, `不同钱包 ≥${cur + 1}(+1)`);
  } else if (p.source === "cohort_follow") {
    const cur = p.minWallets ?? 3;
    push("minWallets", { kind: "minWallets", min: cur + 1 }, `同批钱包 ≥${cur + 1}(+1)`);
    scaled("minPerWalletUsd", p.minPerWalletUsd, "minAvgPerWalletUsd", "每钱包(均值口径)");
  } else {
    // lone_wolf / early_winner
    scaled("minNetUsd", p.minNetUsd, "minNetUsd", "净买下限");
  }
  // 第五批:全族最低入场价收紧变体(已带 ≥0.05 的档不重复)。
  if (!(p.minPrice != null && p.minPrice >= 0.05)) {
    push("minPrice", { kind: "minPrice", min: 0.05 }, "最低入场价 5¢");
  }
  return out;
```

（`scaled` 的 `kind` 参数类型已包含 `"minAvgPerWalletUsd"`，无需改；若 `entryMatches` 末尾有 `never` 穷尽检查，新分支会让它继续成立。）

- [ ] **Step 4: 跑测试，处理网格计数类断言**

Run: `node node_modules/vitest/vitest.mjs run lib/walkforward.test.ts lib/walkforwardRun.test.ts lib/walkforwardDiff.test.ts 2>&1 | tail -20`

每个族多了一个入场变体 → 每档网格多 `3 类别 × 10 退出规则 = 30` 格。既有断言里写死的网格大小（如「网格 180」）按「+30」更新，并确认差额恰好是 30 的倍数；不是 30 的倍数就停下查原因。

- [ ] **Step 5: 跑测试确认通过并提交**

Run: `node node_modules/vitest/vitest.mjs run lib/walkforward*.test.ts && npm run typecheck`

```bash
git add lib/walkforward.ts lib/walkforward*.test.ts
git commit -m "feat(walkforward): 全族最低入场价收紧变体,confluence/cohort_follow 专属分支"
```

---

### Task 10: 展示参数、公开剥离与门槛提示

**Files:**

- Modify: `lib/follow.ts`（`FollowStrategyView.params` 1526-1565、`parseParamsView` 1610-1673）
- Modify: `app/follow/page.tsx:168-197`（本地镜像类型）
- Modify: `lib/followPublicView.ts`（`PublicParams`、`stripParams`、文件头注释）
- Modify: `lib/followParamsHint.ts`（`ParamsView`、`sourceCoreHint`、`sourceCoreHintBase`、171-174 注释）
- Test: `lib/followPublicView.test.ts`、`lib/followParamsHint.test.ts`、`lib/follow.test.ts`

**Interfaces:**

- Produces: 展示参数新增可选字段 `phase?: "pregame" | "inplay"`、`pool?: "skill"`、`minPrice?`、`minImpact24h?`、`minFamilies?`、`minDistinctWallets?`、`maxAgeDays?`、`birthSpanHours?`、`minTotalUsd?`；公开面在 `showParams=false` 时保留 `source` / `reverse` / `phase` / `pool`

- [ ] **Step 1: 写失败的测试**

`lib/followPublicView.test.ts`：`SECRET_KEYS` 追加 `"minPrice", "minImpact24h", "minFamilies", "minDistinctWallets", "maxAgeDays", "birthSpanHours", "minTotalUsd"`（它们必须被剥），并在 `strat()` fixture 的 params 里给这些键赋值，保证断言真的在检查「剥了」而不是「本来就没有」。追加：

```ts
it("phase / pool 是档位身份:showParams=false 时保留(设计 D3)", () => {
  const s = strat("赛前巨鲸", {
    source: "heavy",
    reverse: false,
    phase: "pregame",
    pool: "skill",
    minImpact24h: 0.3,
    minPrice: 0.05,
  });
  const [pub] = toPublicFollowStrategies([s], {
    ...SETTINGS,
    showParams: false,
    visibleCodes: null,
  });
  expect(pub.params).toEqual({
    source: "heavy",
    reverse: false,
    phase: "pregame",
    pool: "skill",
  });
});
```

（`strat()` / `SETTINGS` 用该文件已有的 fixture 名；签名不同就按既有 fixture 的实际签名改写这条用例。）

`lib/followParamsHint.test.ts`（若不存在则新建，import `paramsHint, cardParamsHint, sourceCoreHint`，`t` 用恒等插值函数，参照同目录其它 hint 测试的写法）：

```ts
const t = (s: string, v: Record<string, unknown> = {}) =>
  s.replace(/\{(\w+)\}/g, (_, k) => String(v[k]));

it("confluence / cohort_follow 有专属门槛半句,不落进「未接入展示层」兜底", () => {
  expect(
    sourceCoreHint(
      { source: "confluence", minFamilies: 2, minDistinctWallets: 2 },
      t,
    ),
  ).toBe("≥2 个检测族 · ≥2 个不同钱包同向");
  expect(
    sourceCoreHint(
      {
        source: "cohort_follow",
        minWallets: 3,
        maxAgeDays: 7,
        birthSpanHours: 48,
        minPerWalletUsd: 2000,
        minTotalUsd: 10000,
      },
      t,
    ),
  ).toBe(
    "≥3 个 ≤7 天新钱包 · 48 小时内出生 · 每个净买 ≥$2,000 · 合计 ≥$10,000",
  );
});

it("相对冲击、phase、pool、minPrice 各有半句", () => {
  expect(
    sourceCoreHint(
      {
        source: "heavy",
        minSingleFillUsd: 5000,
        minImpact24h: 0.3,
        minPrice: 0.05,
      },
      t,
    ),
  ).toBe("单笔 ≥$5,000 · 占 24h 成交量 ≥30% · 入场价≥5¢");
  expect(
    sourceCoreHint(
      { source: "heavy", minSingleFillUsd: 50000, phase: "pregame" },
      t,
    ),
  ).toBe("单笔 ≥$50,000 · 仅开赛前");
  expect(
    sourceCoreHint(
      { source: "heavy", minSingleFillUsd: 50000, phase: "inplay" },
      t,
    ),
  ).toBe("单笔 ≥$50,000 · 仅滚球(开赛后)");
  expect(
    sourceCoreHint(
      {
        source: "consensus",
        minWallets: 2,
        minPerWalletUsd: 5000,
        pool: "skill",
      },
      t,
    ),
  ).toBe("≥2 钱包 · 每钱包 ≥$5,000 · 仅技能池钱包计票");
});
```

（`fmtUsd0` 的实际千分位格式以文件里既有断言为准，若是 `$5k` 这类写法就按实际改期望值。）

`lib/follow.test.ts`：在既有「反向档(reverse:true)透出 reverse 标记…」用例之后追加（复用同文件的 `strat()` helper 与 `buildFollowView` import）：

```ts
it("第五批字段透出到展示参数;缺失为 undefined;pool=default 视为未设", () => {
  const { strategies } = buildFollowView(
    [
      strat({
        id: 21,
        name: "滚球巨鲸",
        params_json: JSON.stringify({
          source: "heavy",
          minSingleFillUsd: 5000,
          phase: "inplay",
          pool: "skill",
          minImpact24h: 0.3,
          minPrice: 0.05,
          sizeUsd: 500,
        }),
      }),
      strat({
        id: 22,
        name: "巨鲸",
        params_json: JSON.stringify({
          source: "heavy",
          minSingleFillUsd: 50000,
          pool: "default",
          sizeUsd: 500,
        }),
      }),
    ],
    [],
    {},
  );
  const [a, b] = strategies.map((s) => s.params);
  expect(a).toMatchObject({
    phase: "inplay",
    pool: "skill",
    minImpact24h: 0.3,
    minPrice: 0.05,
  });
  expect(b.phase).toBeUndefined();
  expect(b.pool).toBeUndefined();
  expect(b.minImpact24h).toBeUndefined();
  expect(b.minPrice).toBeUndefined();
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node node_modules/vitest/vitest.mjs run lib/followPublicView.test.ts lib/followParamsHint.test.ts lib/follow.test.ts`
Expected: FAIL

- [ ] **Step 3: 实现**

`lib/follow.ts` `FollowStrategyView.params` 里、`reverse` 之后加：

```ts
    /**
     * 第五批(设计 §4):phase / pool 是档位**身份**(公开面保留,D3);其余是
     * 阈值(showParams=false 时被 followPublicView 剥离)。缺失 = 不启用,与开仓
     * 侧同默认;pool 只有 "skill" 才有值("default" 与缺失同义,不展示)。
     */
    phase?: "pregame" | "inplay";
    pool?: "skill";
    minPrice?: number;
    minImpact24h?: number;
    minFamilies?: number;
    minDistinctWallets?: number;
    maxAgeDays?: number;
    birthSpanHours?: number;
    minTotalUsd?: number;
```

`parseParamsView` 的 `return { ... }` 末尾加：

```ts
    phase: p.phase === "pregame" || p.phase === "inplay" ? p.phase : undefined,
    pool: p.pool === "skill" ? "skill" : undefined,
    minPrice: numOrUndef(p.minPrice),
    minImpact24h: numOrUndef(p.minImpact24h),
    minFamilies: numOrUndef(p.minFamilies),
    minDistinctWallets: numOrUndef(p.minDistinctWallets),
    maxAgeDays: numOrUndef(p.maxAgeDays),
    birthSpanHours: numOrUndef(p.birthSpanHours),
    minTotalUsd: numOrUndef(p.minTotalUsd),
```

`app/follow/page.tsx` 的本地 `FollowStrategyView` 类型的 `params` 里加同样 9 个可选字段（该文件顶部注释已说明这份镜像是刻意重复，改 lib 时必须同步）。

`lib/followPublicView.ts`：`PublicParams` 加 `phase?: string; pool?: string;`；`stripParams` 加：

```ts
// 第五批(设计 D3):phase / pool 同 source / reverse 一样是档位身份 ——
// 档名「赛前巨鲸」「技能共识」本身已说明,不泄露任何门槛数值。
if (typeof params.phase === "string") out.phase = params.phase;
if (typeof params.pool === "string") out.pool = params.pool;
```

文件头注释「公开面保留的两个参数字段」改为「公开面保留的四个参数字段」，并把「一并剥掉会让页面把 19 档全堆进同一族」改为「…把所有档全堆进同一族」。

`lib/followParamsHint.ts`：`ParamsView` 加同样 9 个可选字段（`pool?: string`、`phase?: string` 用宽类型以接住公开响应）；`sourceCoreHint` 改为：

```ts
export function sourceCoreHint(p: ParamsView, t: TFn): string {
  const source = p.source ?? "consensus";
  // 第五批通用参数的半句(phase / pool / minPrice):跨族通用,放在这里而不是
  // 各 case 里 —— 卡片提示与弹窗完整参数两个调用方一次全覆盖(同 reverse)。
  const extra: string[] = [];
  if (p.phase === "pregame") extra.push(t("仅开赛前"));
  else if (p.phase === "inplay") extra.push(t("仅滚球(开赛后)"));
  if (p.pool === "skill") extra.push(t("仅技能池钱包计票"));
  if (p.minPrice != null) {
    extra.push(t("入场价≥{n}¢", { n: Math.round(p.minPrice * 100) }));
  }
  const core = [sourceCoreHintBase(p, source, t), ...extra].join(" · ");
  // 反向对照档:门槛半句与正向档完全相同(检测参数逐字节镜像,种子红线),
  // 只追加"买对面"的方向说明。
  if (p.reverse === true) {
    return `${core}${t(" · 信号触发时买对面(反向对照)")}`;
  }
  return core;
}
```

`sourceCoreHintBase` 的 `heavy` 分支里、`minWalletScore` 之后加：

```ts
// 第五批「相对冲击」:看这一笔占该市场 24h 成交量的比例,不看绝对金额。
if (p.minImpact24h != null)
  parts.push(
    t("占 24h 成交量 ≥{pct}%", { pct: Math.round(p.minImpact24h * 100) }),
  );
```

`default:` 之前加两个 case：

```ts
    case "confluence":
      // 第五批:≥N 个不同检测族、≥M 个不同钱包先后看多同一边(设计 §3.1)。
      return t("≥{n} 个检测族 · ≥{m} 个不同钱包同向", {
        n: p.minFamilies ?? 2,
        m: p.minDistinctWallets ?? 2,
      });
    case "cohort_follow": {
      // 第五批:同批新钱包(设计 §3.2)。门槛与同批出生告警 DEFAULT_COHORT 同源。
      const parts = [
        t("≥{n} 个 ≤{d} 天新钱包 · {h} 小时内出生", {
          n: p.minWallets ?? 0,
          d: p.maxAgeDays ?? 0,
          h: p.birthSpanHours ?? 0,
        }),
        t("每个净买 ≥${v}", { v: fmtUsd0(p.minPerWalletUsd ?? 0) }),
      ];
      if (p.minTotalUsd != null)
        parts.push(t("合计 ≥${v}", { v: fmtUsd0(p.minTotalUsd) }));
      return parts.join(" · ");
    }
```

171-174 注释里「19 档目前只有「首发共识」…」改为「目前只有「首发共识」…」（去掉写死的档数）。

- [ ] **Step 4: 跑测试确认通过**

Run: `node node_modules/vitest/vitest.mjs run lib/followPublicView.test.ts lib/followParamsHint.test.ts lib/follow.test.ts && npm run typecheck`
Expected: PASS；类型 0 错

- [ ] **Step 5: 提交**

```bash
git add lib/follow.ts app/follow/page.tsx lib/followPublicView.ts lib/followParamsHint.ts lib/*.test.ts
git commit -m "feat(follow): 展示参数透出第五批字段,公开面保留 phase/pool 身份,门槛提示补齐"
```

---

### Task 11: /follow 页面（族、emoji、文案）与多语言

**Files:**

- Modify: `app/follow/page.tsx`（`FamilyKey` 415、`FAMILY_META` 417-464、`FAMILY_ORDER` 466-472、`familyOf` 486-501、`STRATEGY_EMOJI` 523-557、`CROSS_TIER_CAVEAT` ≈3955、过期计数注释）
- Modify: `lib/i18n/dict/follow.ts`（族说明英译 299-314、`CROSS_TIER_CAVEAT` 译文 313、档名英译 317-335、新门槛半句英译）
- Test: `lib/i18n/dict.test.ts`、`lib/i18n/coverage.test.ts`（既有，跑通即可）

- [ ] **Step 1: 改族**

`FamilyKey` 改为 `"consensus" | "heavy" | "disagreement" | "wallet" | "confluence" | "other"`。`FAMILY_META` 加一项（放在 `wallet` 之后）：

```ts
  // 第五批(2026-09-23):信号共振单独成族 —— 它不是某一类信号,而是「多类信号
  // 同时指向同一边」本身,放进任何既有族都会被误读成那一族的变体。
  confluence: {
    title: "共振",
    blurb:
      "不同来源的信号先后指向同一边,是否比单一来源更可信——「信号共振」要求" +
      "至少两个不同检测族、至少两个不同钱包看多同一边。",
  },
```

三族 blurb 各在末尾追加一句（字符串拼接，保持既有写法）：

- `heavy`：`"「赛前巨鲸」「滚球巨鲸」把「巨鲸」按开赛时间一分为二,看它的钱来自开赛前还是开赛后;「相对冲击」不看绝对金额,看这一笔占该市场 24 小时成交量的比例。"`
- `consensus`：原 blurb 后接 `"「技能共识」与「激进」规则相同,只是计票的钱包换成技能池(按「在买入价基础上多赢了多少」选出)——两档成对读,差异就是选人方法的价值。"`
- `wallet`：`"「同批新钱包」看的是一群几乎同时出生的新钱包同向重仓——画像是「新」而不是「好」;只能看到年龄已缓存的钱包(约四成,且不随机)。"`

`other` 的 blurb「尚未归入以上四族的信号源。」改为「尚未归入以上各族的信号源。」

`FAMILY_ORDER` 在 `"wallet"` 之后、`"other"` 之前插入 `"confluence"`。`familyOf` 的 switch 加：

```ts
    case "confluence":
      return "confluence";
    case "cohort_follow":
      return "wallet";
```

- [ ] **Step 2: 改 emoji**

`STRATEGY_EMOJI` 末尾（「反早期赢家」之后）加，注释沿用既有格式：

```ts
  // ---- 第五批(2026-09-23):均已 grep 核实选择理由 ——
  //   🪨 石头 = 相对冲击:小池塘里扔进大石头(相对规模),延续巨鲸族「水」的意象。
  //   🎼 乐谱 = 信号共振:多个声部奏同一个音。
  //   🐣 小鸡 = 同批新钱包:**有意复用** —— 全站 11 处都用它表示「同批新钱包」
  //       这同一个概念(告警类型、TG 推送种类、市场卡标签),这一档跟的正是它。
  //   🌅 海上日出 = 赛前巨鲸:开赛之前;📺 电视 = 滚球巨鲸:直播中。
  //   🎓 学位帽 = 技能共识:按技能选人。
  //   弃用:🔗(存证链 16 处)、🎯(55 处)、⏳(加载态 22 处)、🏟️(钱包档案 1 处)。
  相对冲击: "🪨",
  信号共振: "🎼",
  同批新钱包: "🐣",
  赛前巨鲸: "🌅",
  滚球巨鲸: "📺",
  技能共识: "🎓",
```

- [ ] **Step 3: 订正过期文案**

`CROSS_TIER_CAVEAT` 里「12 档一起跟所需的总资金,不是 12 个峰值之和」改为「所有档一起跟所需的总资金,不是各档峰值之和」（这句 12 档时代写的，19 档时就没跟着改，这次改成不带数字的说法，以后加档不用再改）。`lib/i18n/dict/follow.ts` 里以旧中文为键的那一条同步换键，英译里对应的「12 tiers … 12 peaks」改成不带数字的说法（例如 "…the capital needed to follow every tier at once is not the sum of their individual peaks."）。

`app/follow/page.tsx` 里写死档数的注释（约 180 / 409 / 598 / 1575 / 3018 / 3216 / 3357 / 3401 / 3536 / 4251 行，`grep -n "1[29] 档" app/follow/page.tsx` 定位）：只改注释里的数字说法，改成「全部档」或「25 档」，不改代码。

- [ ] **Step 4: 多语言**

`lib/i18n/dict/follow.ts`：

**注意词典的键就是完整中文原句**：族说明 blurb 在页面里是拼接字符串、以整句调用 `t()`，所以给「异常大额」「共识」「钱包画像」三族各补一句时，要**整条换键**：新键 = 旧键原文 + Step 1 新增的那一句（逐字、紧接、不加空格），英文值 = 旧英文值 + 一个空格 + 下面给出的英译。同理：

- 「尚未归入以上四族的信号源。」这一条整条换成 `"尚未归入以上各族的信号源。": "Signal sources not yet assigned to the families above.",`
- `CROSS_TIER_CAVEAT` 那一条：键里的「12 档一起跟所需的总资金,不是 12 个峰值之和」换成「所有档一起跟所需的总资金,不是各档峰值之和」；英文值里对应的「12 tiers … 12 peaks」半句换成 "the capital needed to follow all tiers at once is not the sum of their individual peaks"。

三族补句的英译：

- 异常大额："Pre-game Whale and In-play Whale split Whale Follow by kick-off time, to show whether its edge comes before or after the start; Relative Impact ignores absolute size and looks at the fill's share of the market's 24-hour volume."
- 共识："Skill Consensus uses the same rules as Aggressive Consensus but only counts skill-pool wallets (picked by how much they beat their entry price) — read the two as a pair; the gap is what the picking method is worth."
- 钱包画像："Fresh-Wallet Cohort follows a group of wallets born at almost the same time loading the same side — the profile is \"new\", not \"good\"; it only sees wallets whose age is cached (about 40%, and not at random)."

在「策略名」块末尾（「反早期赢家」之后）与族说明块里追加下列新词条（逐字）：

```ts
  // --------------------------------- 第五批(2026-09-23)
  共振: "Confluence",
  "不同来源的信号先后指向同一边,是否比单一来源更可信——「信号共振」要求至少两个不同检测族、至少两个不同钱包看多同一边。":
    "Do signals from different sources that point at the same side deserve more trust than any single source — Signal Confluence needs at least two distinct detector families and at least two distinct wallets on the same side.",
  相对冲击: "Relative Impact",
  信号共振: "Signal Confluence",
  同批新钱包: "Fresh-Wallet Cohort",
  赛前巨鲸: "Pre-game Whale",
  滚球巨鲸: "In-play Whale",
  技能共识: "Skill Consensus",
  仅开赛前: "pre-game only",
  "仅滚球(开赛后)": "in-play only (after start)",
  仅技能池钱包计票: "skill-pool wallets only",
  "入场价≥{n}¢": "entry ≥{n}¢",
  "占 24h 成交量 ≥{pct}%": "≥{pct}% of 24h volume",
  "≥{n} 个检测族 · ≥{m} 个不同钱包同向":
    "≥{n} detector families · ≥{m} distinct wallets on the same side",
  "≥{n} 个 ≤{d} 天新钱包 · {h} 小时内出生":
    "≥{n} wallets ≤{d} days old · born within {h}h",
  "每个净买 ≥${v}": "each net buy ≥${v}",
  "合计 ≥${v}": "total ≥${v}",
```

若某个键与既有分片冲突（`lib/i18n/dict.test.ts` 的跨分片撞车闸会报），先 grep 既有分片：已存在且译文一致就删掉本处重复项，不一致就停下来查。注释「19 档策略名」改为「策略名」。

> 多语言覆盖测试只扫 `t("字面量")`，档名走 `t(s.name)` 变量调用扫不到——逐个人工核对 6 个档名与 3 个族说明都有英译。

- [ ] **Step 5: 跑测试 + 类型检查**

Run: `node node_modules/vitest/vitest.mjs run lib/i18n && npm run typecheck`
Expected: PASS；类型 0 错（`FamilyKey` 新增后 `Record<FamilyKey, …>` 会逼出所有需要补的映射）

- [ ] **Step 6: 提交**

```bash
git diff -w --stat
git add app/follow/page.tsx lib/i18n/dict/follow.ts
git commit -m "feat(follow-ui): 新增「共振」族、6 个档的 emoji 与族说明,订正「12 档」过期文案,补英译"
```

---

### Task 12: /manage 运营页（推送表族名、技能池卡）

**Files:**

- Modify: `app/manage/SignalsSection.tsx:15-22`
- Modify: `lib/adminOverview.ts`（`AdminSignalOverview.ops` 加 `skillPool`；`buildAdminSignalOverview` 填值）
- Modify: `app/manage/HealthSection.tsx`（新卡）
- Modify: `app/manage/FollowDisplaySection.tsx:18`（注释）
- Test: `lib/adminOverview.test.ts`

**Interfaces:**

- Consumes: `readSkillPoolMeta`、`SKILL_MAX_AGE_SEC`（Task 4）
- Produces: `AdminSignalOverview.ops.skillPool: { day: string; computedAt: number; candidates: number; eligible: number; stale: boolean } | null`

- [ ] **Step 1: 写失败的测试**（`lib/adminOverview.test.ts`，沿用文件既有的构造方式）

```ts
it("ops.skillPool:从未计算为 null;算过后带出人数与是否过期", () => {
  const db = openDb(":memory:");
  expect(buildAdminSignalOverview(db, { nowSec: 1000 }).ops.skillPool).toBeNull();
  db.prepare(
    "INSERT OR REPLACE INTO config (key, value) VALUES ('skill_pool_meta', ?)",
  ).run(
    JSON.stringify({
      day: "2026-09-23",
      computedAt: 1000,
      candidates: 40,
      eligible: 12,
    }),
  );
  const sp = buildAdminSignalOverview(db, { nowSec: 1060 }).ops.skillPool;
  expect(sp).toEqual({
    day: "2026-09-23",
    computedAt: 1000,
    candidates: 40,
    eligible: 12,
    stale: false,
  });
});
```

（`buildAdminSignalOverview` 的实际参数以函数签名为准；若它不接受 `nowSec`，给它加一个可选 `nowSec` 参数，默认当前时间。）

- [ ] **Step 2: 跑测试确认失败**

Run: `node node_modules/vitest/vitest.mjs run lib/adminOverview.test.ts`
Expected: FAIL

- [ ] **Step 3: 实现**

`lib/adminOverview.ts`：`AdminSignalOverview.ops` 加：

```ts
    /**
     * 技能池快照(第五批,lib/skillPool.ts):技能共识靠它计票。null = 从未计算;
     * stale = 超过 48h,此时技能共识 fail-closed 不开仓 —— 运营者要能一眼看见。
     */
    skillPool: {
      day: string;
      computedAt: number;
      candidates: number;
      eligible: number;
      stale: boolean;
    } | null;
```

`buildAdminSignalOverview` 组装 `ops` 时：

```ts
    skillPool: (() => {
      const m = readSkillPoolMeta(db);
      return m ? { ...m, stale: nowSec - m.computedAt > SKILL_MAX_AGE_SEC } : null;
    })(),
```

`app/manage/SignalsSection.tsx` 的 `SOURCE_LABEL` 加：

```ts
  confluence: "信号共振",
  cohort_follow: "同批新钱包",
```

`app/manage/HealthSection.tsx`：仿照同文件「存证链(每日 digest)」`StatCard` 的结构与样式类名，在它之后加一张卡：

```tsx
          <StatCard label="技能池(技能共识计票)" icon="🎓">
            {ops.skillPool ? (
              <>
                <div className="kpi-value">
                  {ops.skillPool.eligible} / {ops.skillPool.candidates}
                </div>
                <div className="kpi-sub">
                  达标 / 候选钱包 · {ops.skillPool.day} 快照 ·{" "}
                  {agoText(ops.skillPool.computedAt)}
                </div>
                {ops.skillPool.stale && (
                  <Tag variant="down">已超 48h,技能共识停开</Tag>
                )}
                {!ops.skillPool.stale && ops.skillPool.eligible < 10 && (
                  <div className="kpi-sub">
                    达标不足 10 个,技能共识几乎开不出仓
                  </div>
                )}
              </>
            ) : (
              <>
                <div
                  className="kpi-value"
                  style={{ color: "var(--ww-text-faint)" }}
                >
                  尚未计算
                </div>
                <div className="kpi-sub">
                  每个 UTC 日 00:30 后首轮共识循环计算
                </div>
              </>
            )}
          </StatCard>
```

（放在「存证链(每日 digest)」那张卡之后、同一个父容器里——那里 `ops` 已判非空；`agoText(ts)` 单参数、`<Tag variant="down">` 是本文件既有写法。）

`app/manage/FollowDisplaySection.tsx:18` 注释里「19 档全量」改为「全部档」。

- [ ] **Step 4: 跑测试确认通过**

Run: `node node_modules/vitest/vitest.mjs run lib/adminOverview.test.ts && node node_modules/vitest/vitest.mjs run 2>&1 | tail -5 && npm run typecheck`
Expected: PASS（含运营页同步守卫类测试）；类型 0 错

- [ ] **Step 5: 提交**

```bash
git add lib/adminOverview.ts lib/adminOverview.test.ts app/manage/HealthSection.tsx app/manage/SignalsSection.tsx app/manage/FollowDisplaySection.tsx
git commit -m "feat(manage): 健康页加技能池卡(过期标红),推送表认得两个新族"
```

---

### Task 13: 技能共识上线前一次性回放脚本（设计 §5.6，D5）

**Files:**

- Modify: `lib/channelScorecard.ts`（`loadScorecardRows` 加可选 `opts.asOfSec`）
- Create: `scripts/skill-consensus-replay.ts`
- Test: `lib/channelScorecard.test.ts`

**Interfaces:**

- Produces: `loadScorecardRows(db: DB, opts?: { asOfSec?: number })`——带 `asOfSec` 时只取 `a.created_at < asOfSec AND o.checked_at <= asOfSec` 的行

> 为什么 `checked_at <= asOfSec` 不前视：`alert_outcomes.checked_at` 取的是「最近一次检查时间」（写入用 `MAX(old, new)`，`lib/alertOutcomes.ts:150-163`），只会晚于真实结算时刻。按它过滤只会**少算**样本，不会把截至日之后才结算的行算进来。

- [ ] **Step 1: 写失败的测试**（`lib/channelScorecard.test.ts`，复用文件里插入 alerts / alert_outcomes 的既有 helper）

追加（复用同文件既有的 `seedWallet` / `seedMeta` / `smartPayload` helper；`seedAlert` 写死了 `created_at` 与 `checked_at`，这里直接插行以控制两个时刻）：

```ts
describe("loadScorecardRows — asOfSec(第五批回放用)", () => {
  it("只取截至日之前创建、且截至日之前已检查结算的行", () => {
    const db = openDb(":memory:");
    seedWallet(db, "0xa", "leaderboard");
    seedMeta(db, "m1", { feesEnabled: false });
    seedMeta(db, "m2", { feesEnabled: false });
    const put = (cid: string, createdAt: number, checkedAt: number) => {
      const res = db
        .prepare(
          "INSERT INTO alerts (type, dedup_key, payload, created_at) VALUES ('smart', ?, ?, ?)",
        )
        .run(`asof-${cid}`, JSON.stringify(smartPayload("0xa", cid)), createdAt);
      db.prepare(
        "INSERT INTO alert_outcomes (alert_id, resolved, resolution_price, won, checked_at) VALUES (?, 1, 1, 1, ?)",
      ).run(Number(res.lastInsertRowid), checkedAt);
    };
    put("m1", 100, 200);
    put("m2", 100, 500);
    const cids = (o?: { asOfSec?: number }) =>
      loadScorecardRows(db, o).rows.map((r) => r.conditionId).sort();
    expect(cids()).toEqual(["m1", "m2"]);
    expect(cids({ asOfSec: 300 })).toEqual(["m1"]);
    expect(cids({ asOfSec: 50 })).toEqual([]);
    db.close();
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node node_modules/vitest/vitest.mjs run lib/channelScorecard.test.ts`
Expected: FAIL

- [ ] **Step 3: 实现 `asOfSec`**

`loadScorecardRows(db: DB, opts: { asOfSec?: number } = {})`：SQL 改为

```ts
const asOf = opts.asOfSec ?? null;
const alerts = db
  .prepare(
    `SELECT a.id, a.created_at, a.type, a.payload, o.won, o.resolution_price
         FROM alerts a
         JOIN alert_outcomes o ON o.alert_id = a.id
        WHERE a.type IN ('smart', 'consensus') AND o.resolved = 1
          AND (@asOf IS NULL OR (a.created_at < @asOf AND o.checked_at <= @asOf))`,
  )
  .all({ asOf }) as RawAlert[];
```

并在函数头注释补一段「asOfSec：历史回放用；checked_at 取 MAX、只会晚于真实结算，按它过滤只少算不前视」。

- [ ] **Step 4: 写回放脚本 `scripts/skill-consensus-replay.ts`**

```ts
/**
 * 技能共识上线前一次性回放(设计 docs/plans/2026-09-23-strategy-tiers-batch5-
 * design.md §5.6)。只作描述、不作结论:样本约一个月,且与设计同一段历史。
 *
 * 做法:技能共识 = 「激进」的检测规则只数技能池钱包,是激进的收紧。取 2026-08-28
 * (wallets_json 开始向前落库)以来激进档已结算的仓位,按入场当天 UTC 零点的
 * 「截至日」重算技能池,保留触发钱包里 ≥2 个在当日技能池的仓位,比较子集与全量
 * 的扣费后 edge(按市场聚类)。主要目的:确认技能池不会小到开不出仓。
 *
 * 用法:npx tsx scripts/skill-consensus-replay.ts [db 路径,默认 ./data.sqlite]
 * 只读打开数据库,不跑迁移、不写任何东西。
 */
import Database from "better-sqlite3";
import { loadScorecardRows } from "../lib/channelScorecard";
import type { DB } from "../lib/db";
import { computeSkillStats } from "../lib/skillPool";
import { clusterStat } from "../lib/walkforward";

const dbPath = process.argv[2] ?? "./data.sqlite";
const db = new Database(dbPath, { readonly: true }) as unknown as DB;
const SINCE = Date.UTC(2026, 7, 28) / 1000;

const strat = db
  .prepare("SELECT id FROM follow_strategies WHERE name = '激进'")
  .get() as { id: number } | undefined;
if (!strat) {
  console.error("找不到「激进」档");
  process.exit(1);
}

const rows = db
  .prepare(
    `SELECT p.condition_id, p.entry_ts, p.entry_price, p.shares, p.realized_pnl, p.fee_usd,
            ss.wallets_json
       FROM follow_positions p
       JOIN strategy_signals ss ON ss.position_id = p.id
      WHERE p.strategy_id = ? AND p.status = 'settled' AND p.entry_ts >= ?
        AND ss.wallets_json IS NOT NULL AND p.fee_usd IS NOT NULL AND p.shares > 0`,
  )
  .all(strat.id, SINCE) as {
  condition_id: string;
  entry_ts: number;
  entry_price: number;
  shares: number;
  realized_pnl: number;
  fee_usd: number;
  wallets_json: string;
}[];

const dayStart = (sec: number) => Math.floor(sec / 86400) * 86400;
const poolByDay = new Map<number, Set<string>>();
const poolAt = (sec: number): Set<string> => {
  const d = dayStart(sec);
  let pool = poolByDay.get(d);
  if (!pool) {
    const stats = computeSkillStats(loadScorecardRows(db, { asOfSec: d }).rows);
    pool = new Set(stats.filter((s) => s.eligible).map((s) => s.wallet));
    poolByDay.set(d, pool);
  }
  return pool;
};

// 每仓贡献(概率点)= (realized − fee) / shares = won − entry − fee/股
const all: { contrib: number; cluster: string }[] = [];
const kept: { contrib: number; cluster: string }[] = [];
for (const r of rows) {
  const contrib = (r.realized_pnl - r.fee_usd) / r.shares;
  all.push({ contrib, cluster: r.condition_id });
  const wallets = (JSON.parse(r.wallets_json) as { wallet: string }[]).map(
    (w) => w.wallet.toLowerCase(),
  );
  const pool = poolAt(r.entry_ts);
  if (wallets.filter((w) => pool.has(w)).length >= 2) {
    kept.push({ contrib, cluster: r.condition_id });
  }
}

const fmt = (s: ReturnType<typeof clusterStat>) =>
  s
    ? `n=${s.n} 市场=${s.nc} edge=${(s.point * 100).toFixed(2)}pp ± ${(s.seC * 100).toFixed(2)}`
    : "无样本";
console.log(
  `激进(08-28 起、带 wallets_json、费用可定价)全量: ${fmt(clusterStat(all))}`,
);
console.log(
  `其中技能池子集(触发钱包 ≥2 个当日达标):   ${fmt(clusterStat(kept))}`,
);
const sizes = [...poolByDay.entries()].sort((a, b) => a[0] - b[0]);
for (const [d, pool] of sizes) {
  console.log(
    `  ${new Date(d * 1000).toISOString().slice(0, 10)} 技能池达标 ${pool.size} 个`,
  );
}
console.log("只作描述、不作结论(设计 §5.6)。");
```

- [ ] **Step 5: 本地冒烟 + 测试**

Run: `node node_modules/vitest/vitest.mjs run lib/channelScorecard.test.ts && npx tsx scripts/skill-consensus-replay.ts ./data.sqlite; npm run typecheck`
Expected: 测试 PASS；脚本在本地库（开发库、样本很少）上正常跑完不报错（输出「无样本」也算通过）；类型 0 错。**真正的回放要在生产库上跑**——最终汇报里给用户这条命令。

- [ ] **Step 6: 提交**

```bash
git add lib/channelScorecard.ts lib/channelScorecard.test.ts scripts/skill-consensus-replay.ts
git commit -m "feat(skillPool): 记分卡取行支持截至日,附技能共识上线前一次性回放脚本"
```

---

### Task 14: 文档同步

**Files:**

- Modify: `docs/api-access.md`、`docs/signals-api.md`、`README.md`、`README.zh-CN.md`、`ARCHITECTURE.md`、`app/guide.ts`、`lib/i18n/dict/guide.ts`、`CHANGELOG.md`
- Modify（过期注释）：`lib/paramsDigest.ts:60`、`lib/signalCatalog.ts:40`、`lib/followCardView.ts:370-372`、`app/manage/page.tsx:77`、`app/ui.tsx:255`、`app/api-docs/page.tsx:38`
- Test: `lib/apiDocsContract.test.ts`、`lib/docsPlansIndexParity.test.ts`（既有，跑通即可）

> 用 Edit 改 Markdown 会触发 Prettier 钩子重排整张表；改完用 `git diff -w` 确认只有本次该改的内容，钩子重排的无关表格对齐可以接受（同文件），但不要让它碰到本 Task 没改的文件。

- [ ] **Step 1: `docs/api-access.md`**

- 364 行：「19 档纸面策略的买入/兑现动作」→「25 档纸面策略的买入/兑现动作」。
- 434 行标题 `### 8.3 检测器族与 19 档` → `### 8.3 检测器族与 25 档`。**改标题会改锚点**：先 `grep -rn "检测器族与-19" docs app lib README*.md` 找出全部引用该锚点的链接，一并改成 `检测器族与-25`。
- 436-445 source 表末尾加两行：

```markdown
| `confluence` | 信号共振 | ≥2 个检测族、≥2 个不同钱包先后看多同一结果 | 条件补齐时刻（第 N 个族到位） |
| `cohort_follow` | 同批新钱包 | ≥3 个同批出生的新钱包同向净买达标 | 组内最后一笔成交时刻 |
```

- 447-467 code 表末尾加 6 行：

```markdown
| `relative_impact` | 相对冲击 | `heavy` | — |
| `signal_confluence` | 信号共振 | `confluence` | — |
| `cohort_follow` | 同批新钱包 | `cohort_follow`| — |
| `whale_follow_pregame` | 赛前巨鲸 | `heavy` | — |
| `whale_follow_inplay` | 滚球巨鲸 | `heavy` | — |
| `skill_consensus` | 技能共识 | `consensus` | — |
```

- 469-471 那段「`source` …、`reverse` …这两项足够你…」改为：「`source` 说明这一档属于哪个检测器族、`reverse` 说明它是不是对照档；2026-09-23 起，个别档还会带两个身份字段：`phase`（`pregame` 开赛前 / `inplay` 滚球，按开赛时间切分）与 `pool`（`skill` = 只数技能池钱包）。这些足够你把信号归类、把正向档与它的对照档配对读；逐档门槛的确切数值不在对外契约内，也不会出现在任何响应里。」
- 500 行「上表 19 档都有 `code`」→「上表 25 档都有 `code`」。
- §16 变更记录（1153 行附近，按最新条目的顶部 bullet 风格）新增一条：

```markdown
- **2026-09-23 · 策略中心第五批（19 → 25 档）**：新增 6 档（`relative_impact` / `signal_confluence` / `cohort_follow` / `whale_follow_pregame` / `whale_follow_inplay` / `skill_consensus`），全部推送关、公开页默认不露出。对外可见的变化只有两处，均为 additive：① `strategy.source` 新增两个取值 `confluence`、`cohort_follow`——按枚举写死 `source` 的客户端需要放行；② 公开的 `params` 在对应档上多出 `phase` / `pool` 两个身份字段。原 19 档参数一个字节未改；但参数指纹（`/api/record` 的 `paramsDigest`）是对全部档的全局指纹，部署当天会与前一天不同——这表示「这一天新增了档」，不是老档被改了。
```

- [ ] **Step 2: `docs/signals-api.md:246-248`**

「…`follow_seed_v=4`（2026-08-13 的 6 个反向对照档）后为 19 档。」改为「…`follow_seed_v=4`（2026-08-13 的 6 个反向对照档）后为 19 档，`follow_seed_v=5`（2026-09-23 第五批）后为 25 档。」

- [ ] **Step 3: README 两份**

- `README.md:46`：`19 paper strategies incl. 6 reverse controls` → `25 paper strategies incl. 6 reverse controls`
- `README.md:73`：`19 paper strategies across 6 detector families` → `25 paper strategies across 8 detector families`
- `README.md:228`：`19 tiers` → `25 tiers`
- `README.zh-CN.md:45`：`19 档纸面策略（含 6 个反向对照）` → `25 档纸面策略（含 6 个反向对照）`
- `README.zh-CN.md:72`：`横跨 6 个 detector 族的 19 档纸面策略` → `横跨 8 个 detector 族的 25 档纸面策略`
- `README.zh-CN.md:223`：`策略中心：19 档` → `策略中心：25 档`

- [ ] **Step 4: `ARCHITECTURE.md`**

- 161：`19 seeded strategies` → `25 seeded strategies`
- 163-164：`one of six pure detector functions (`consensus`, `heavy`, `lopsided`, `resolved`, `lone_wolf`, `early_winner`)` → `one of eight pure detector functions (`consensus`, `heavy`, `lopsided`, `resolved`, `lone_wolf`, `early_winner`, `confluence`, `cohort_follow`)`
- 165：`Six of the 19 are` → `Six of the 25 are`
- 在 reverse controls 那段之后加一段：

```markdown
Batch 5 (2026-09-23) added four generic strategy params, all no-ops when absent so the original 19
rows are unchanged: `minPrice` (entry floor, checked beside `maxPrice`), `phase` (`pregame`/`inplay`
by gamma `gameStartTime`) and `minImpact24h` (trigger notional ÷ gamma `volume24hr`, the same ratio
the alert cards show) are checked in the entry loop after market meta is fetched and before any price
fetch; `pool: "skill"` swaps `ctx.smart` for the daily skill-pool snapshot (`lib/skillPool.ts`,
table `skill_pool_daily`: current pool ∩ wallets whose fee-adjusted, price-calibrated edge survives
shrinkage). `confluence` re-runs the other families' detectors with frozen reference params instead
of reading `strategy_signals`, because signals blocked by a tier's own guards never reach that table.
```

- 290：`all 19 strategies open/settle` → `all 25 strategies open/settle`
- 333：`the 19 strategy definitions` → `the 25 strategy definitions`；并在表清单里加一行 `- `skill_pool_daily` — one row per (UTC day, wallet) of the skill-pool snapshot; append-only.`

- [ ] **Step 5: /guide（D4：写引擎总档数）**

`app/guide.ts:209`：tagline `19 档纸面策略的诚实账本——…` → `25 档纸面策略的诚实账本——…`；`:211` `19 档策略并行前向记账（含 6 个反向对照档）` → `25 档策略并行前向记账（含 6 个反向对照档；部分新档默认不公开）`。`lib/i18n/dict/guide.ts:207-210` 同步换键与英译（"25 paper strategies…", "including 6 reverse controls; some newer tiers are not public by default"）。

- [ ] **Step 6: 过期注释**

逐个把 `lib/paramsDigest.ts:60`、`lib/signalCatalog.ts:40`（检测器族列表补 `confluence` / `cohort_follow`）、`lib/followCardView.ts:370-372`（「第 17 档」与 351 行「13×2=26」自相矛盾，改为「容量 26 档，当前 25 档，只剩 1 格余量」）、`app/manage/page.tsx:77`、`app/ui.tsx:255`、`app/api-docs/page.tsx:38` 里写死的「19 档」改成当前事实或不带数字的说法。只改注释。

- [ ] **Step 7: `CHANGELOG.md`**

在 `## Batches` 下、2026-09-17 条目之前加（格式照 2026-09-17 条目：叙事段 + 用户可见变化逐条；提交哈希在 Task 15 回填）：

```markdown
### 2026-09-23 — Strategy centre batch 5: six new tiers (19 → 25), two new detector families, a skill pool

Six paper tiers join the strategy centre, each built to answer one question the 2026-09-23 public-data
review left open: does _relative_ size matter when absolute size does not (Relative Impact)? Are two
independent sources agreeing better than one (Signal Confluence)? Do wallets born together and betting
together carry information (Fresh-Wallet Cohort)? Does the whale family's edge come from before or after
kick-off (Pre-game / In-play Whale)? Does picking wallets by price-calibrated skill beat picking them by
P&L (Skill Consensus)? Design: `docs/plans/2026-09-23-strategy-tiers-batch5-design.md`.

What changes for real users:

- **Nothing on the public `/follow` page.** All six tiers ship with push off and outside the saved
  visibility whitelist; `/manage` and the admin preview show all 25. Exposing them is a `/manage` toggle.
- **API: `strategy.source` gains two values, `confluence` and `cohort_follow`.** Additive, but clients
  that hard-code the source enum must allow them. Public `params` may now carry two identity fields,
  `phase` and `pool`, on the tiers that use them.
- **The daily params digest changes once, on deploy day.** It fingerprints every strategy row, so six new
  rows change it even though none of the original 19 rows changed by a byte.
- **One-time gamma refetch.** `META_V` 3 → 4 adds kick-off times; every cached market is refetched once
  when next touched, then cached as before.
- **`/manage` health page gains a skill-pool card**, red when the snapshot is older than 48 hours (the
  Skill Consensus tier stops opening positions at that point).

Commits: (filled in at merge)
```

- [ ] **Step 8: 跑文档类测试**

Run: `node node_modules/vitest/vitest.mjs run lib/apiDocsContract.test.ts lib/docsPlansIndexParity.test.ts lib/i18n && npm run typecheck`
Expected: PASS

- [ ] **Step 9: 提交**

```bash
git diff -w --stat
git add docs/api-access.md docs/signals-api.md README.md README.zh-CN.md ARCHITECTURE.md app/guide.ts lib/i18n/dict/guide.ts CHANGELOG.md lib/paramsDigest.ts lib/signalCatalog.ts lib/followCardView.ts app/manage/page.tsx app/ui.tsx app/api-docs/page.tsx
git commit -m "docs: 第五批 25 档同步 —— API 契约、README 双语、ARCHITECTURE、说明书、CHANGELOG、过期计数"
```

---

### Task 15: 全量验证与收尾

- [ ] **Step 1: 类型 + 全量测试 + webpack 构建**

Run: `npm run typecheck && node node_modules/vitest/vitest.mjs run 2>&1 | tail -6 && npm run build:webpack 2>&1 | tail -15`
Expected: 类型 0 错；全量测试全绿，总数 = Task 0 基线 + 新增用例数；构建成功。

- [ ] **Step 2: 本地 dev 冒烟**

起一个用独立数据库的本地 dev（`.env.local` 里 `DASH_DB` 指向临时库，别碰 `./data.sqlite`；worktree 里用 `dev:webpack`）。核对：

1. `/manage` →「📈 策略中心(展示)」列出 25 档，6 个新档有正确的族、emoji、名字；
2. `/manage` 健康页出现「技能池」卡（新库显示「尚未计算」）；
3. `/manage` 推送开关表里新档的族名显示为「信号共振」「同批新钱包」而不是原始 source；
4. `/follow` 页面无控制台错误；
5. 以 `PUBLIC_READONLY=1` 再起一次，`curl -s localhost:<port>/api/follow | jq '.strategies[].params'`：新阈值键（`minImpact24h` / `minPrice` / `minFamilies` 等）一个都不出现，`phase` / `pool` 只出现在对应档上（前提是 visibleCodes 放行了这些档；本地默认 null = 全露出）。

- [ ] **Step 3: 回填 CHANGELOG 提交哈希**

`git log --oneline <本批第一个提交>^..HEAD` 取短哈希，填进 CHANGELOG 新条目的 `Commits:` 行。

- [ ] **Step 4: 提交收尾**

```bash
git diff -w --stat
git add CHANGELOG.md
git commit -m "docs(changelog): 第五批条目回填提交哈希"
```

- [ ] **Step 5: 汇报**

向用户汇报：提交列表、测试总数变化、构建结果、冒烟截图 / 读数；以及三件上线后的运营动作：

1. 部署后在 `/manage` 确认 25 档、技能池卡当天有数字；
2. 在生产库跑 `npx tsx scripts/skill-consensus-replay.ts <生产库路径>`，看技能池规模与子集读数（达标 < 10 个就回来调门槛——调门槛 = 新挑战者档，不改原档）；
3. 是否 push / 开 PR 由用户决定（本计划只做本地提交）。
