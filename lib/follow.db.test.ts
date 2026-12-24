import { describe, it, expect } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { openDb } from "./db";
import { DEFAULT_DISAGREEMENT, type DisagreementMarket } from "./disagreement";
import {
  pruneMarketTiltHistory,
  parseStrategyForTest,
  readMarketTiltSnapshots,
  writeMarketTiltSnapshots,
} from "./follow";
import { FOLLOW_SOURCE_KINDS, isFollowSourceKind } from "./followCandidate";

// Task 12(策略种子 v2)新增的 10 档 + 既有「保守」「激进」= 12 条,加 v3
// (第 13 档「逆势少数边」,C1 的对照组),加 v4(6 个反向对照档,负 EV 档
// 的镜像,设计见 docs/plans/2026-08-13-reverse-control-design.md),再加 v5
// (第五批 6 个新档:相对冲击/信号共振/同批新钱包/赛前巨鲸/滚球巨鲸/技能
// 共识,设计见 docs/plans/2026-09-23-strategy-tiers-batch5-design.md §2),
// 再加 v6(拆单聚合 P23 的影子档「巨鲸（合单影子）」,只做纸面记录、不推送)
// 和 v7(R8 的「分段优选」)= 27 条策略的完整名字集合。多个测试都要断言"全部种进去了"或"名字集合
// 不多不少",抽成常量避免 27 个字符串字面量在文件里重复漂移。
const ALL_STRATEGY_NAMES = [
  "保守",
  "激进",
  "精英共识",
  "重仓共识",
  "首发共识",
  "巨鲸",
  "超级巨鲸",
  "巨鲸精英",
  "一边倒分歧",
  "分歧解除",
  "高分独狼",
  "早期赢家跟投",
  "逆势少数边",
  "反巨鲸",
  "反超级巨鲸",
  "反巨鲸精英",
  "反分歧解除",
  "反高分独狼",
  "反早期赢家",
  "相对冲击",
  "信号共振",
  "同批新钱包",
  "赛前巨鲸",
  "滚球巨鲸",
  "技能共识",
  "巨鲸（合单影子）",
  "分段优选",
];

// 新增档位各自的 source —— Task 12(10 档)+ v3(第 13 档)测试要求「每条新
// 种子的 source 都在 FOLLOW_SOURCE_KINDS 里」要用到,与 db.ts 里的种子定义
// 一一对应。「逆势少数边」的 source 仍是 "lopsided"(复用 C1 的信号源,靠
// side 字段区分跟哪一边,不是新 kind),这里放进来能顺带跑一遍"能被
// parseStrategy 成功解析"这条防死档校验。
const NEW_STRATEGY_SOURCES: [string, string][] = [
  ["精英共识", "consensus"],
  ["重仓共识", "consensus"],
  ["首发共识", "consensus"],
  ["巨鲸", "heavy"],
  ["超级巨鲸", "heavy"],
  ["巨鲸精英", "heavy"],
  ["一边倒分歧", "lopsided"],
  ["分歧解除", "resolved"],
  ["高分独狼", "lone_wolf"],
  ["早期赢家跟投", "early_winner"],
  ["逆势少数边", "lopsided"],
  // v4 反向对照档:source 均复用被镜像档的 kind(reverse 是开仓侧开关,不是
  // 新 kind),一并跑"能被 parseStrategy 成功解析"的防死档校验。
  ["反巨鲸", "heavy"],
  ["反超级巨鲸", "heavy"],
  ["反巨鲸精英", "heavy"],
  ["反分歧解除", "resolved"],
  ["反高分独狼", "lone_wolf"],
  ["反早期赢家", "early_winner"],
  // v5 第五批新档:相对冲击/赛前巨鲸/滚球巨鲸复用 heavy(仅多 minImpact24h/
  // phase 等门槛字段,不是新 kind);信号共振/同批新钱包是 Task 6/7 新注册
  // 的两个检测族 confluence/cohort_follow;技能共识复用 consensus(source
  // 相同,靠 pool:"skill" 切换钱包池)。一并跑"能被 parseStrategy 成功
  // 解析"这条防死档校验。
  ["相对冲击", "heavy"],
  ["信号共振", "confluence"],
  ["同批新钱包", "cohort_follow"],
  ["赛前巨鲸", "heavy"],
  ["滚球巨鲸", "heavy"],
  ["技能共识", "consensus"],
  // v6(拆单聚合 P23):影子档用新注册的 heavy_order(巨鲸档按合单),一并跑"能被
  // parseStrategy 成功解析"这条防死档校验。
  ["巨鲸（合单影子）", "heavy_order"],
  // v7(R8):规则每周重推的一档。
  ["分段优选", "segment"],
];

// v4 配对表:反向档 → 被镜像的正向档。配对断言(见下方测试)靠它保证两档
// 检测参数逐字段相同 —— 参数分叉的"对照"不是对照,是两个不可比的独立策略。
const REVERSE_PAIRS: [string, string][] = [
  ["反巨鲸", "巨鲸"],
  ["反超级巨鲸", "超级巨鲸"],
  ["反巨鲸精英", "巨鲸精英"],
  ["反分歧解除", "分歧解除"],
  ["反高分独狼", "高分独狼"],
  ["反早期赢家", "早期赢家跟投"],
];

// P1 信号触发改造新增的归因列:formation_ts/formation_price(形成时刻三价记录)
// + markout_30m/markout_2h(形成后 30min/2h 的市价回填)。只用于归因展示,
// 绝不参与 realized_pnl。
// exec_*(开仓瞬间盘口快照模拟吃单)与 fee_usd(协议 taker 费)同为后加的
// 归因列 —— 老库必须靠 ALTER 补齐。这份清单曾漏掉它们:把 db.ts 里对应的
// ALTER 行删掉,全量测试依然全绿(所有用例都走 :memory: 新库,命中的是
// CREATE TABLE 而非 ALTER 路径),迁移缺失只会在真实老库上炸。
const FORMATION_COLS = [
  "formation_ts",
  "formation_price",
  "markout_30m",
  "markout_2h",
  "exec_price",
  "exec_best_ask",
  "exec_filled_usd",
  "fee_usd",
  // 容量标尺(第一梯队五件套):开仓瞬间的 +1¢/+3¢ 带内深度(USD)。同为纯归因列。
  "book_cap_1c",
  "book_cap_3c",
];

const positionCols = (db: ReturnType<typeof openDb>): string[] =>
  (
    db.prepare("PRAGMA table_info(follow_positions)").all() as {
      name: string;
    }[]
  ).map((r) => r.name);

describe("follow tables migration", () => {
  it("creates follow_strategies + follow_positions, seeds twenty-seven strategies (v7), enforces the position UNIQUE key", () => {
    const db = openDb(":memory:");
    const tables = (
      db
        .prepare(
          "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('follow_strategies','follow_positions')",
        )
        .all() as { name: string }[]
    )
      .map((r) => r.name)
      .sort();
    expect(tables).toEqual(["follow_positions", "follow_strategies"]);

    // Task 12(v2)+ v3 + … + v7:全新库一次性种进全部 27 条(既有「保守」
    // 「激进」+ v2 新增 10 档 + v3 第 13 档「逆势少数边」+ v4 六个反向对照档
    // + v5 第五批 6 个新档 + v6 影子档),不是曾经的 2 条。两侧各自 sort() 后比较,不
    // 依赖 SQLite 对中文字符串的排序规则与 JS 一致。
    const strats = (
      db.prepare("SELECT name FROM follow_strategies").all() as {
        name: string;
      }[]
    )
      .map((r) => r.name)
      .sort();
    expect(strats).toEqual([...ALL_STRATEGY_NAMES].sort());

    db.prepare(
      "INSERT INTO follow_positions (strategy_id, condition_id, outcome, status) VALUES (1,'c','Yes','open')",
    ).run();
    expect(() =>
      db
        .prepare(
          "INSERT INTO follow_positions (strategy_id, condition_id, outcome, status) VALUES (1,'c','Yes','open')",
        )
        .run(),
    ).toThrow();
    db.close();
  });

  it("fresh db: follow_positions carries the formation/markout columns", () => {
    const db = openDb(":memory:");
    const cols = positionCols(db);
    for (const c of FORMATION_COLS) expect(cols).toContain(c);
    db.close();
  });

  it("pre-existing db without the columns gets them via ALTER TABLE on reopen", () => {
    const dir = mkdtempSync(join(tmpdir(), "whaledb-"));
    const path = join(dir, "old.sqlite");
    try {
      // 老库形状:P1 之前的 follow_positions(无 formation/markout 列)。
      // CREATE TABLE IF NOT EXISTS 会跳过既有表,只有 ALTER 路径能补列。
      const raw = new Database(path);
      raw
        .prepare(
          "CREATE TABLE follow_positions (id INTEGER PRIMARY KEY AUTOINCREMENT, strategy_id INTEGER, condition_id TEXT, outcome TEXT, asset TEXT, outcome_index INTEGER, title TEXT, event_slug TEXT, entry_ts INTEGER, entry_price REAL, smart_avg_price REAL, size_usd REAL, shares REAL, status TEXT, exit_ts INTEGER, exit_price REAL, realized_pnl REAL, UNIQUE(strategy_id, condition_id, outcome))",
        )
        .run();
      raw.close();

      const db = openDb(path);
      const cols = positionCols(db);
      for (const c of FORMATION_COLS) expect(cols).toContain(c);
      db.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("seeds all twenty-seven strategies exactly once via the follow_seed_v marker (reopen must not re-seed)", () => {
    const dir = mkdtempSync(join(tmpdir(), "whaledb-"));
    const path = join(dir, "t.sqlite");
    const names = (db: ReturnType<typeof openDb>) =>
      (
        db.prepare("SELECT name FROM follow_strategies").all() as {
          name: string;
        }[]
      )
        .map((r) => r.name)
        .sort();
    const marker = (db: ReturnType<typeof openDb>) =>
      (
        db
          .prepare("SELECT value FROM config WHERE key = 'follow_seed_v'")
          .get() as { value: string } | undefined
      )?.value;
    try {
      // First open: marker missing → seed runs and writes follow_seed_v = "7"
      // (v7 起,全新库一次种进全部 27 条 —— 25 条 + 拆单聚合 P23 的影子档 + 分段优选)。
      const db1 = openDb(path);
      expect(names(db1)).toEqual([...ALL_STRATEGY_NAMES].sort());
      expect(marker(db1)).toBe("7");
      db1.close();

      // Plain reopen of the SAME file: marker present, so the count stays
      // exactly 27 — the in-memory case can never exercise a reopen.
      const db2 = openDb(path);
      expect(names(db2)).toEqual([...ALL_STRATEGY_NAMES].sort());
      expect(marker(db2)).toBe("7");
      // Delete one seeded strategy while the marker stays "7". A gated openDb
      // must SKIP the seed block on the next open, so the deleted row must NOT
      // come back. This is the real regression catcher: with the version gate
      // removed, the seed block would re-run and INSERT OR IGNORE would silently
      // resurrect "保守" (name UNIQUE hides duplicates but not a missing row),
      // so a count-only assertion would pass even without the gate.
      db2.prepare("DELETE FROM follow_strategies WHERE name = '保守'").run();
      db2.close();

      const db3 = openDb(path);
      expect(names(db3)).toEqual(
        [...ALL_STRATEGY_NAMES].filter((n) => n !== "保守").sort(),
      );
      expect(marker(db3)).toBe("7");
      db3.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

// ---------------------------------------------------------------------------
// Task 12: follow_strategies seed v2 —— 新增 10 档(A3-A5/B1-B3/C1-C2/D1-D2)。
// v3(第 13 档「逆势少数边」,C1 的对照组)延续同一套必测项,数字从 12/"2"
// 更新到 13/"3":
//   1. 全新库一次性种进全部 13 条,名字集合完全匹配预期
//   2. 既有 v1 库升级 → 13 条,且「保守」「激进」的 params_json 逐字节未变
//   2'. 既有 v2 库升级 → 13 条,且既有 12 条的 params_json 逐字节未变(v3 新增)
//   3. 幂等:连续两次 openDb 同一文件,策略数仍是 13
//   4. 每条新种子都能被 parseStrategy 成功解析(不返回 null)—— 防死档
//   5. 每条新种子的 source 都在 FOLLOW_SOURCE_KINDS 里
// ---------------------------------------------------------------------------
describe("follow_strategies seed v2(Task 12:新增 10 档)+ v3(第 13 档)", () => {
  it("全新库:一次性种进全部 27 条,名字集合完全匹配预期", () => {
    const db = openDb(":memory:");
    const names = (
      db.prepare("SELECT name FROM follow_strategies").all() as {
        name: string;
      }[]
    )
      .map((r) => r.name)
      .sort();
    expect(names).toEqual([...ALL_STRATEGY_NAMES].sort());
    const marker = (
      db
        .prepare("SELECT value FROM config WHERE key = 'follow_seed_v'")
        .get() as { value: string } | undefined
    )?.value;
    expect(marker).toBe("7");
    db.close();
  });

  it("既有 v1 库升级:结果 27 条,且「保守」「激进」的 params_json 逐字节未变", () => {
    const dir = mkdtempSync(join(tmpdir(), "whaledb-"));
    const path = join(dir, "v1.sqlite");
    try {
      // 手工搭一个"已经跑过 v1 迁移、还没跑过 v2/v3 迁移"的库形状 —— 与 v1
      // 时代 db.ts 种子逻辑产出的内容逐字节一致(两条策略 + marker='1')。
      // 不复用当前的 openDb(它现在直接种到 v3/13 条,已经没有"只种 2 条就
      // 停在 v1"这条路径了),改为自己起一个裸连接手工建表 + 插入,精确
      // 复刻红线场景:生产库里已经跑了几周、积累了历史仓位与战绩的那两条
      // 策略。两条 CREATE TABLE 分开 prepare().run()(而非一次 exec 多语句)
      // 是 better-sqlite3 的 API 限制:prepare() 只接受单条语句。
      const raw = new Database(path);
      raw
        .prepare("CREATE TABLE config (key TEXT PRIMARY KEY, value TEXT)")
        .run();
      raw
        .prepare(
          "CREATE TABLE follow_strategies (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, enabled INTEGER DEFAULT 1, params_json TEXT, created_at INTEGER)",
        )
        .run();
      // 与 lib/db.ts 里 v2 块顶部「保守/激进」两条 ins.run(...) 的
      // JSON.stringify 输出逐字节相同(字段顺序、值都一致)—— 这是"既有
      // 生产库"的真实形状。
      const conservativeParams = JSON.stringify({
        minWallets: 3,
        minPerWalletUsd: 10000,
        sizeUsd: 500,
        exitRule: "settlement",
        maxEntryDeviationCents: 10,
      });
      const aggressiveParams = JSON.stringify({
        minWallets: 2,
        minPerWalletUsd: 5000,
        sizeUsd: 500,
        exitRule: "settlement",
        maxEntryDeviationCents: 10,
      });
      const rawIns = raw.prepare(
        "INSERT INTO follow_strategies (name, enabled, params_json, created_at) VALUES (?,1,?,?)",
      );
      rawIns.run("保守", conservativeParams, 1000);
      rawIns.run("激进", aggressiveParams, 1000);
      raw
        .prepare(
          "INSERT INTO config (key, value) VALUES ('follow_seed_v', '1')",
        )
        .run();
      raw.close();

      // 真实升级路径:用生产代码的 openDb 打开这个"v1 库",一次性触发
      // v2+v3+v4+v5 迁移(单个加宽 if 块,见 lib/db.ts 门控条件处的注释)。
      const db = openDb(path);

      const rows = db
        .prepare("SELECT name, params_json FROM follow_strategies")
        .all() as { name: string; params_json: string }[];
      expect(rows.length).toBe(27);
      expect(rows.map((r) => r.name).sort()).toEqual(
        [...ALL_STRATEGY_NAMES].sort(),
      );

      // 逐字节字符串比较,不是 JSON.parse 后比对象 —— 后者会把字段顺序/
      // 格式被意外改写的回归判等,前者才能抓出来。这是红线的直接断言:
      // v2/v3 迁移绝不 UPDATE 既有两条的任何字段。
      const byName = new Map(rows.map((r) => [r.name, r.params_json]));
      expect(byName.get("保守")).toBe(conservativeParams);
      expect(byName.get("激进")).toBe(aggressiveParams);

      const marker = (
        db
          .prepare("SELECT value FROM config WHERE key = 'follow_seed_v'")
          .get() as { value: string } | undefined
      )?.value;
      expect(marker).toBe("7");

      db.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // v3 新增:与上面"既有 v1 库升级"同一手法,但起点换成"已经跑过 v2 迁移"
  // 的库形状(12 条策略 + marker='2')—— 这是当前生产库实际会走的升级路径
  // (线上库早已过了 v1,停在 v2)。12 条的 params_json 字面量逐字节抄自
  // lib/db.ts v3 改动前的种子定义(用字符串直接比较,不 JSON.parse 后比
  // 对象 —— 同上一条测试的理由,能抓出字段顺序/格式被意外改写的回归)。
  it("既有 v2 库升级:一次性到 v7(逆势少数边 + 6 反向档 + 第五批 6 新档 + 影子档 + 分段优选),既有 12 条 params_json 逐字节未变", () => {
    const dir = mkdtempSync(join(tmpdir(), "whaledb-"));
    const path = join(dir, "v2.sqlite");
    try {
      const raw = new Database(path);
      raw
        .prepare("CREATE TABLE config (key TEXT PRIMARY KEY, value TEXT)")
        .run();
      raw
        .prepare(
          "CREATE TABLE follow_strategies (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, enabled INTEGER DEFAULT 1, params_json TEXT, created_at INTEGER)",
        )
        .run();
      // 12 条既有策略的 params_json —— 与 lib/db.ts v3 改动前实际种下的内容
      // 逐字节相同(字段顺序、值都一致)。
      const existingParams: [string, string][] = [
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
        [
          "分歧解除",
          '{"source":"resolved","minPerSideUsd":5000,"sizeUsd":500}',
        ],
        [
          "高分独狼",
          '{"source":"lone_wolf","minWalletScore":90,"minNetUsd":10000,"sizeUsd":500}',
        ],
        [
          "早期赢家跟投",
          '{"source":"early_winner","minNetUsd":5000,"sizeUsd":500}',
        ],
      ];
      const rawIns = raw.prepare(
        "INSERT INTO follow_strategies (name, enabled, params_json, created_at) VALUES (?,1,?,?)",
      );
      for (const [name, json] of existingParams) rawIns.run(name, json, 1000);
      raw
        .prepare(
          "INSERT INTO config (key, value) VALUES ('follow_seed_v', '2')",
        )
        .run();
      raw.close();

      // 真实升级路径:用生产代码的 openDb 打开这个"v2 库",触发 v3+v4+v5
      // 迁移。
      const db = openDb(path);
      const rows = db
        .prepare("SELECT name, params_json FROM follow_strategies")
        .all() as { name: string; params_json: string }[];
      expect(rows.length).toBe(27);
      expect(rows.map((r) => r.name).sort()).toEqual(
        [...ALL_STRATEGY_NAMES].sort(),
      );

      // 红线的直接断言:v3/v4/v5 迁移绝不 UPDATE 既有 12 条的任何字段 ——
      // 逐条字符串精确比较,不是 JSON.parse 后比对象。
      const byName = new Map(rows.map((r) => [r.name, r.params_json]));
      for (const [name, expected] of existingParams) {
        expect(
          byName.get(name),
          `策略「${name}」的 params_json 应逐字节未变`,
        ).toBe(expected);
      }

      const marker = (
        db
          .prepare("SELECT value FROM config WHERE key = 'follow_seed_v'")
          .get() as { value: string } | undefined
      )?.value;
      expect(marker).toBe("7");

      db.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // v4 新增:与上面两条同一手法,起点换成"已经跑过 v3 迁移"的库形状(13 条
  // + marker='3')—— 这是当前生产库实际会走的升级路径(线上库已含逆势少数边,
  // 停在 v3)。13 条字面量 = 上面 existingParams 的 12 条 + v3 实际种下的
  // 「逆势少数边」,逐字节抄自 lib/db.ts v4 改动前的种子定义。
  it("既有 v3 库升级:一次性到 v7(6 反向档 + 第五批 6 新档 + 影子档 + 分段优选),既有 13 条 params_json 逐字节未变", () => {
    const dir = mkdtempSync(join(tmpdir(), "whaledb-"));
    const path = join(dir, "v3.sqlite");
    try {
      const raw = new Database(path);
      raw
        .prepare("CREATE TABLE config (key TEXT PRIMARY KEY, value TEXT)")
        .run();
      raw
        .prepare(
          "CREATE TABLE follow_strategies (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, enabled INTEGER DEFAULT 1, params_json TEXT, created_at INTEGER)",
        )
        .run();
      const v3Params: [string, string][] = [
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
        [
          "分歧解除",
          '{"source":"resolved","minPerSideUsd":5000,"sizeUsd":500}',
        ],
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
      ];
      const rawIns = raw.prepare(
        "INSERT INTO follow_strategies (name, enabled, params_json, created_at) VALUES (?,1,?,?)",
      );
      for (const [name, json] of v3Params) rawIns.run(name, json, 1000);
      raw
        .prepare(
          "INSERT INTO config (key, value) VALUES ('follow_seed_v', '3')",
        )
        .run();
      raw.close();

      const db = openDb(path);
      const rows = db
        .prepare("SELECT name, params_json FROM follow_strategies")
        .all() as { name: string; params_json: string }[];
      expect(rows.length).toBe(27);
      expect(rows.map((r) => r.name).sort()).toEqual(
        [...ALL_STRATEGY_NAMES].sort(),
      );

      // 红线:v4/v5 迁移绝不 UPDATE 既有 13 条的任何字段。
      const byName = new Map(rows.map((r) => [r.name, r.params_json]));
      for (const [name, expected] of v3Params) {
        expect(
          byName.get(name),
          `策略「${name}」的 params_json 应逐字节未变`,
        ).toBe(expected);
      }

      const marker = (
        db
          .prepare("SELECT value FROM config WHERE key = 'follow_seed_v'")
          .get() as { value: string } | undefined
      )?.value;
      expect(marker).toBe("7");

      db.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // v5 新增(第五批,2026-09-23):与上面三条同一手法,起点换成"已经跑过 v4
  // 迁移"的库形状(19 条 + marker='4')—— 这是当前生产库实际会走的升级路径
  // (线上库已含 6 个反向对照档,停在 v4)。19 条字面量 = v3Params 的 13 条
  // + v4 实际种下的 6 个反向对照档,逐字节抄自 lib/db.ts v5 改动前的种子
  // 定义。6 个新档参数逐字节等于设计稿 §2.2:推送关(表默认 0)、启用。
  it("既有 v4 库升级到 v7:新增第五批 6 档、影子档和分段优选,既有 19 条 params_json 逐字节未变,推送默认关", () => {
    const dir = mkdtempSync(join(tmpdir(), "whaledb-"));
    const path = join(dir, "v4.sqlite");
    try {
      const raw = new Database(path);
      raw
        .prepare("CREATE TABLE config (key TEXT PRIMARY KEY, value TEXT)")
        .run();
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
        [
          "分歧解除",
          '{"source":"resolved","minPerSideUsd":5000,"sizeUsd":500}',
        ],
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
        .prepare(
          "INSERT INTO config (key, value) VALUES ('follow_seed_v', '4')",
        )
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
      expect(rows.length).toBe(27);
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
      expect(marker).toBe("7");
      db.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // v6 新增(拆单聚合 P23):起点是"已经跑过 v5 迁移"的库形状(25 条 + marker='5')——
  // 这是当前生产库实际会走的升级路径。25 条取自全新库删掉影子档那一行:v6 只往种子里
  // 加了这一条,其余 25 条和 v5 种下的逐字节相同(上面 v4→v6 那条已经逐字节核对过)。
  it("既有 v5 库升级到 v7:只新增影子档和分段优选,既有 25 条一个字段都不动,推送默认关", () => {
    const dir = mkdtempSync(join(tmpdir(), "whaledb-"));
    const path = join(dir, "v5.sqlite");
    type Row = {
      id: number;
      name: string;
      enabled: number;
      push_enabled: number;
      params_json: string;
      created_at: number;
    };
    const all = (db: ReturnType<typeof openDb>) =>
      db
        .prepare(
          "SELECT id, name, enabled, push_enabled, params_json, created_at FROM follow_strategies ORDER BY id",
        )
        .all() as Row[];
    try {
      const seed = openDb(path);
      seed
        .prepare(
          "DELETE FROM follow_strategies WHERE name IN ('巨鲸（合单影子）', '分段优选')",
        )
        .run();
      // 线上库的既有档有人改过推送开关、停过档:升级不能碰它们。
      seed
        .prepare(
          "UPDATE follow_strategies SET push_enabled = 1 WHERE name = '激进'",
        )
        .run();
      seed
        .prepare(
          "UPDATE follow_strategies SET enabled = 0 WHERE name = '反巨鲸'",
        )
        .run();
      seed
        .prepare("UPDATE config SET value = '5' WHERE key = 'follow_seed_v'")
        .run();
      const before = all(seed);
      seed.close();
      expect(before).toHaveLength(25);

      const db = openDb(path);
      const after = all(db);
      expect(after).toHaveLength(27);
      // 红线:既有 25 条的每个字段(含 id、开关、建档时刻)逐字节未变。
      expect(
        after.filter(
          (r) => r.name !== "巨鲸（合单影子）" && r.name !== "分段优选",
        ),
      ).toEqual(before);
      const segment = after.find((r) => r.name === "分段优选")!;
      expect(segment.params_json).toBe(
        '{"source":"segment","minPrice":0.05,"sizeUsd":500}',
      );
      expect(segment.push_enabled, "新档推送应默认关").toBe(0);
      const shadow = after.find((r) => r.name === "巨鲸（合单影子）")!;
      expect(shadow.params_json).toBe(
        '{"source":"heavy_order","minOrderUsd":50000,"sizeUsd":500,"shadow":true}',
      );
      expect(shadow.push_enabled, "影子档推送应默认关").toBe(0);
      expect(shadow.enabled).toBe(1);
      const marker = (
        db
          .prepare("SELECT value FROM config WHERE key = 'follow_seed_v'")
          .get() as { value: string } | undefined
      )?.value;
      expect(marker).toBe("7");
      db.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // v4 配对断言(对照语义的种子侧守门员):反向档 params = 被镜像档 params
  // + reverse:true,除 reverse 外逐字段深比较相等。detector 是纯函数 ——
  // 参数相同 ⇒ 候选集相同 ⇒ 两档只在"买哪一边"分叉;这里的相等一旦被破坏
  // (比如某档单独调了门槛),两档战绩就退化成不可比的独立策略,对照失效。
  it.each(REVERSE_PAIRS)(
    "反向档「%s」的检测参数与「%s」逐字段相同,且 reverse:true",
    (revName, fwdName) => {
      const db = openDb(":memory:");
      const paramsOf = (name: string): Record<string, unknown> => {
        const row = db
          .prepare("SELECT params_json FROM follow_strategies WHERE name = ?")
          .get(name) as { params_json: string } | undefined;
        expect(row, `种子「${name}」未被种入 follow_strategies`).toBeDefined();
        return JSON.parse(row!.params_json) as Record<string, unknown>;
      };
      const revParams = paramsOf(revName);
      expect(revParams.reverse).toBe(true);
      const { reverse: _reverse, ...detection } = revParams;
      expect(detection).toEqual(paramsOf(fwdName));
      db.close();
    },
  );

  it("幂等:连续两次 openDb 打开同一文件,策略数仍是 27(不重复插入)", () => {
    const dir = mkdtempSync(join(tmpdir(), "whaledb-"));
    const path = join(dir, "idempotent.sqlite");
    const count = (db: ReturnType<typeof openDb>) =>
      (
        db.prepare("SELECT COUNT(*) AS n FROM follow_strategies").get() as {
          n: number;
        }
      ).n;
    try {
      const db1 = openDb(path);
      expect(count(db1)).toBe(27);
      db1.close();

      const db2 = openDb(path);
      expect(count(db2)).toBe(27);
      db2.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // 防死档的关键校验:parseStrategy 是整个 12 档扩充的守门员(见 lib/follow.ts
  // parseStrategy 函数头注释)。种子的 params_json 若配错必需字段,轻则
  // parseStrategy 直接返回 null(策略被整条跳过),重则解析"成功"但对应
  // detector 因为读不到自己的必需参数而恒产出空候选 —— 两种情况上线后都是
  // 永远开不出仓的死档,区别只是日志里报错的位置。这里用真实建库(:memory:)
  // 里的 params_json,而不是重新手写一份字面量 —— 断言的是"db.ts 里实际种
  // 下去的那一行",不是"我以为它长什么样"。
  it.each(NEW_STRATEGY_SOURCES)(
    "新种子「%s」的 params_json 能被 parseStrategy 成功解析,source=%s 且在 FOLLOW_SOURCE_KINDS 里",
    (name, expectedSource) => {
      const db = openDb(":memory:");
      const row = db
        .prepare("SELECT id, params_json FROM follow_strategies WHERE name = ?")
        .get(name) as { id: number; params_json: string } | undefined;
      expect(row, `种子「${name}」未被种入 follow_strategies`).toBeDefined();

      const parsed = parseStrategyForTest(row!.id, row!.params_json);
      expect(parsed).not.toBeNull();
      expect(parsed!.source).toBe(expectedSource);
      expect(isFollowSourceKind(parsed!.source)).toBe(true);
      expect(FOLLOW_SOURCE_KINDS).toContain(parsed!.source);
      db.close();
    },
  );

  // Task 13 复审 Minor:「一边倒分歧」(C1)种子里的 minPerSideUsd/minTiltPct、
  // 「分歧解除」(C2)种子里的 minPerSideUsd,数值上都抄自 DEFAULT_DISAGREEMENT
  // (lib/disagreement.ts),此前全靠人工保持同步——DEFAULT_DISAGREEMENT 改了
  // 而种子没跟着改,不会有任何测试失败,只会在两档的实际行为里悄悄跑偏。这条
  // 测试把"人工保持同步"变成"测试保持同步"。
  //
  // ⚠️ 但两个字段与 DEFAULT_DISAGREEMENT 同步的"重要性"完全不同,断言之前必须
  // 讲清楚(详见 lib/db.ts 种子定义处 C1/C2 两条注释、lib/sourceLopsided.ts /
  // lib/sourceResolved.ts 的函数头注释):
  //   - minPerSideUsd 对 C1、C2 都是纯文档字段——detectLopsidedCandidates 与
  //     detectResolvedCandidates 都不读 params.minPerSideUsd,它们消费的是
  //     runFollowCycle 每轮用固定 DEFAULT_DISAGREEMENT 算好、经 ctx.contested/
  //     ctx.prevTilt 传入的现成结果。就算这里的字面量与 DEFAULT_DISAGREEMENT
  //     分叉,C1/C2 的实际开仓行为也不会有任何变化——它纯粹是给人看的口径
  //     说明,写错了只是"文档说谎",不是"行为出错"。
  //   - minTiltPct 对 C1 是真会被读的实际开关:detectLopsidedCandidates 用
  //     `params.minTiltPct ?? DEFAULT_DISAGREEMENT.lopsidedTiltPct`——种子里
  //     配的 0.7 恰好与默认值相等,所以此刻不触发任何行为差异,但两者一旦
  //     分叉,C1 会真的换一个不同的"一边倒"判定阈值去跑(且低于 0.7 时会
  //     静默失效,见设计文档「已知设计边界」一节)。
  // 换言之:C2 的这条断言纯粹是防止文档注释与实际种子值失配;C1 的
  // minTiltPct 断言则是在保护一个真实生效的行为参数。
  //
  // 「逆势少数边」(第 13 档)与 C1 共用同一套 minPerSideUsd/minTiltPct 字面量
  // (种子注释里明确说明"为与「一边倒分歧」种子保持一致而带上"),同步风险与
  // C1 完全相同,一并纳入这条测试而不是另开一条——避免两处分别断言、将来只
  // 改了一处而漏改另一处。另外补一条 C1 没有的检查:side 字段字面量必须是
  // "minor"——这是唯一真正把这一档与 C1 区分开的开关,写错会让它变成
  // C1 的重复档而不是对照组,后果比 minTiltPct 分叉更严重(见
  // lib/sourceLopsided.ts 函数头「side 选边」注释)。
  it("C1/逆势少数边/C2 种子里的 minPerSideUsd/minTiltPct/side 字面量与 DEFAULT_DISAGREEMENT 同步", () => {
    const db = openDb(":memory:");
    const paramsOf = (name: string): Record<string, unknown> => {
      const row = db
        .prepare("SELECT params_json FROM follow_strategies WHERE name = ?")
        .get(name) as { params_json: string } | undefined;
      expect(row, `种子「${name}」未被种入 follow_strategies`).toBeDefined();
      return JSON.parse(row!.params_json) as Record<string, unknown>;
    };

    const c1 = paramsOf("一边倒分歧");
    expect(c1.minPerSideUsd).toBe(DEFAULT_DISAGREEMENT.minPerSideUsd);
    expect(c1.minTiltPct).toBe(DEFAULT_DISAGREEMENT.lopsidedTiltPct);

    const minorSide = paramsOf("逆势少数边");
    expect(minorSide.source).toBe("lopsided");
    expect(minorSide.side).toBe("minor");
    expect(minorSide.minPerSideUsd).toBe(DEFAULT_DISAGREEMENT.minPerSideUsd);
    expect(minorSide.minTiltPct).toBe(DEFAULT_DISAGREEMENT.lopsidedTiltPct);

    const c2 = paramsOf("分歧解除");
    expect(c2.minPerSideUsd).toBe(DEFAULT_DISAGREEMENT.minPerSideUsd);

    db.close();
  });
});

// Task 9:market_tilt_history 建表 + 读写 + 保留期清理。C2(sourceResolved)
// 判定"少数边转净卖"跨轮对比靠这张表 —— 见 lib/follow.ts 里 readMarketTiltSnapshots
// / writeMarketTiltSnapshots / pruneMarketTiltHistory 三个函数的字段注释。
const disagreementMarket = (
  over: Partial<DisagreementMarket> = {},
): DisagreementMarket => ({
  conditionId: "0xc",
  title: "Market",
  slug: "market-slug",
  eventSlug: "event-slug",
  sides: [
    {
      outcome: "Yes",
      outcomeIndex: 0,
      asset: "assetYes",
      walletCount: 1,
      netUsd: 10000,
      weightedUsd: 8400,
      avgBuyPrice: 0.5,
      wallets: [],
      formationTs: null,
    },
    {
      outcome: "No",
      outcomeIndex: 1,
      asset: "assetNo",
      walletCount: 1,
      netUsd: 10000,
      weightedUsd: 8400,
      avgBuyPrice: 0.5,
      wallets: [],
      formationTs: null,
    },
  ],
  totalNetUsd: 20000,
  totalWeightedUsd: 16800,
  tiltPct: 0.5,
  tilt: "balanced",
  excludedWallets: 0,
  firstTs: 100,
  lastTs: 200,
  ...over,
});

describe("market_tilt_history 建表 + 读写 + 保留期清理(Task 9)", () => {
  it("openDb 建出 market_tilt_history 表,PRIMARY KEY (condition_id, ts) 六列齐全", () => {
    const db = openDb(":memory:");
    const exists = (
      db
        .prepare(
          "SELECT name FROM sqlite_master WHERE type='table' AND name='market_tilt_history'",
        )
        .all() as { name: string }[]
    ).map((r) => r.name);
    expect(exists).toEqual(["market_tilt_history"]);
    const cols = (
      db.prepare("PRAGMA table_info(market_tilt_history)").all() as {
        name: string;
        pk: number;
      }[]
    ).sort((a, b) => a.name.localeCompare(b.name));
    expect(cols.map((c) => c.name).sort()).toEqual(
      [
        "condition_id",
        "ts",
        "lead_outcome",
        "minor_outcome",
        "minor_net_usd",
        "tilt_pct",
      ].sort(),
    );
    // 复合主键:condition_id 与 ts 都应带 pk 标记(PRAGMA table_info 的 pk 列
    // 从 1 开始按声明顺序编号,>0 即属于主键)。
    const pkCols = cols.filter((c) => c.pk > 0).map((c) => c.name);
    expect(pkCols.sort()).toEqual(["condition_id", "ts"]);
    db.close();
  });

  it("写读往返:writeMarketTiltSnapshots 落库,readMarketTiltSnapshots 读回全部六个字段", () => {
    const db = openDb(":memory:");
    const contested = [disagreementMarket()];
    const written = writeMarketTiltSnapshots(db, contested, 1000);
    expect(written).toBe(1);

    const prev = readMarketTiltSnapshots(db);
    expect(prev.size).toBe(1);
    const snap = prev.get("0xc");
    expect(snap).toEqual({
      conditionId: "0xc",
      leadOutcome: "Yes", // sides[0]
      minorOutcome: "No", // sides[1]
      minorNetUsd: 10000, // sides[1].netUsd
      tiltPct: 0.5,
      ts: 1000,
    });
    db.close();
  });

  it("空 contested 数组:写入 0 行,不报错", () => {
    const db = openDb(":memory:");
    expect(writeMarketTiltSnapshots(db, [], 1000)).toBe(0);
    expect(readMarketTiltSnapshots(db).size).toBe(0);
    db.close();
  });

  it("每个 condition_id 只读回 ts 最大的那一条(上一轮快照,不是历史全量)", () => {
    const db = openDb(":memory:");
    // 第一次快照(ts=1000):No 边净买 $10k。
    writeMarketTiltSnapshots(db, [disagreementMarket()], 1000);
    // 第二次快照(ts=2000,更晚):No 边已经涨到 $20k —— 用不同的数值而不是只
    // 改 ts,确保断言读到的确实是"第二次写入的内容",不是"凑巧因为只有一行"。
    writeMarketTiltSnapshots(
      db,
      [
        disagreementMarket({
          sides: [
            {
              outcome: "Yes",
              outcomeIndex: 0,
              asset: "assetYes",
              walletCount: 1,
              netUsd: 15000,
              weightedUsd: 12600,
              avgBuyPrice: 0.5,
              wallets: [],
              formationTs: null,
            },
            {
              outcome: "No",
              outcomeIndex: 1,
              asset: "assetNo",
              walletCount: 2,
              netUsd: 20000,
              weightedUsd: 16800,
              avgBuyPrice: 0.5,
              wallets: [],
              formationTs: null,
            },
          ],
          tiltPct: 0.4286,
        }),
      ],
      2000,
    );

    const prev = readMarketTiltSnapshots(db);
    expect(prev.size).toBe(1); // 同一个 condition_id,只应有一条
    const snap = prev.get("0xc");
    expect(snap?.ts).toBe(2000);
    expect(snap?.minorNetUsd).toBe(20000); // 第二次写入的值,不是第一次的 10000
    db.close();
  });

  it("INSERT OR REPLACE:同一 (condition_id, ts) 重复写入覆盖而不报错/不重复行", () => {
    const db = openDb(":memory:");
    writeMarketTiltSnapshots(db, [disagreementMarket()], 1000);
    expect(() =>
      writeMarketTiltSnapshots(
        db,
        [disagreementMarket({ tiltPct: 0.9 })],
        1000, // 同一个 ts
      ),
    ).not.toThrow();
    const row = db
      .prepare("SELECT COUNT(*) AS n FROM market_tilt_history")
      .get() as { n: number };
    expect(row.n).toBe(1); // 覆盖,不是追加成两行
    expect(readMarketTiltSnapshots(db).get("0xc")?.tiltPct).toBe(0.9);
    db.close();
  });

  it("保留期清理:7 天前的快照被删,近期的保留,返回删除行数", () => {
    const db = openDb(":memory:");
    const nowSec = 1_000_000;
    const RETENTION = 7 * 86400;
    // 老快照(condition_id 不同,好在 read 结果里分辨):ts 早于 nowSec-7d。
    writeMarketTiltSnapshots(
      db,
      [disagreementMarket({ conditionId: "0xold" })],
      nowSec - RETENTION - 10,
    );
    // 近期快照:ts 在保留期内。
    writeMarketTiltSnapshots(
      db,
      [disagreementMarket({ conditionId: "0xnew" })],
      nowSec - 10,
    );

    const removed = pruneMarketTiltHistory(db, nowSec);
    expect(removed).toBe(1);
    const prev = readMarketTiltSnapshots(db);
    expect(prev.has("0xold")).toBe(false);
    expect(prev.has("0xnew")).toBe(true);
    db.close();
  });
});
