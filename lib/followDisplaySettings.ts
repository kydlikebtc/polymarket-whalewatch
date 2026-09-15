import type { DB } from "./db";
import { strategyCode } from "./strategyCodes";

// 策略中心(/follow)的对外展示面配置。
//
// 存在理由:策略中心此前是「全有或全无」—— 四块内容(策略卡片/净值曲线/
// 优势矩阵/仓位明细)与每一档的参数阈值全部无条件对外。运营需要能按商业
// 节奏逐块收放,而每次收放都要改代码重新部署的旋钮等于没有旋钮。
//
// 与 cardSettings 同一姿态:走 config 表(不是环境变量)、写入留 config_history
// 审计、逐字段校验类型、坏值回默认并 warn —— 「坏配置不该变成意外行为」。
//
// ⚠️ 三个字段的作用层次刻意不同,不要当成一回事:
//   · cards/curve/matrix/positions —— **只作用于 UI 渲染**。它们不从
//     /api/follow 剥数据,因为优势矩阵与仓位明细吃的是同一份 open[]/settled[]
//     数组(见 app/follow/page.tsx 的 EdgeMatrixBody),剥掉 positions 会连带
//     打死矩阵。这四个开关回答的是「页面上画不画」。
//   · showParams —— **真剥离**。false 时公开响应里根本没有阈值字段,
//     curl 也拿不到(见 followPublicView.ts)。
//   · visibleCodes —— **真剥离**。未露出的档整条不出现在公开响应里,
//     于是四块内容天然一致(卡片、曲线、矩阵、仓位里都不会有它)。

export interface FollowDisplaySettings {
  /** 策略卡片/列表区(含详情弹窗)。 */
  cards: boolean;
  /** 结算净值曲线。 */
  curve: boolean;
  /** 赛道 × 策略优势矩阵。 */
  matrix: boolean;
  /** 仓位明细。 */
  positions: boolean;
  /**
   * 是否对公众展示每档的参数阈值(≥N 钱包 · 每钱包 ≥$X · $Y/信号 · 偏离≤N¢
   * · 持有到结算)。false = 页面不渲染**且**公开 API 不下发。
   */
  showParams: boolean;
  /**
   * 逐档露出白名单,元素是 strategyKey()(= code,手工档回退档名)。
   * null = 全部露出(默认,与历史行为一致);[] = 一档都不露出(合法运营动作)。
   */
  visibleCodes: string[] | null;
}

export const DEFAULT_FOLLOW_DISPLAY: FollowDisplaySettings = {
  // 四个模块默认全开:开关是给运营之后收的,上线这一刻不该改变页面的样子。
  cards: true,
  curve: true,
  matrix: true,
  positions: true,
  // 参数默认隐藏 —— 这一轮需求本身就是「策略的具体描述都隐藏」。
  showParams: false,
  // 默认全档露出,与今天的行为一致。
  visibleCodes: null,
};

const CONFIG_KEY = "follow_display_settings";

const BOOL_KEYS = [
  "cards",
  "curve",
  "matrix",
  "positions",
  "showParams",
] as const;

/**
 * 白名单用的档位键:优先对外稳定档位码,未登记的(运营手工建的档)回退档名。
 *
 * 刻意不用 `id`:它是 follow_strategies 的自增行号,同一档在新库是 7、在从
 * v1 升上来的库里是 9(见 strategyCodes.ts 顶部注释)。白名单落 id 会在换一台
 * 部署时静默指向另一档 —— 那是「以为藏了 A,其实藏了 B」。
 *
 * 回退到档名而不是丢弃:code 为 null 的手工档同样必须能被点名,否则它永远
 * 没法被露出。档名跨部署稳定(UNIQUE 列),只是不适合写进对外契约而已。
 */
export function strategyKey(name: string): string {
  return strategyCode(name) ?? name;
}

/** 该档在当前白名单下是否对公众露出。null 白名单 = 全露出。 */
export function isStrategyVisible(
  name: string,
  visibleCodes: string[] | null,
): boolean {
  if (visibleCodes == null) return true;
  return visibleCodes.includes(strategyKey(name));
}

/**
 * 白名单归一化:去空白 → 丢空串与非字符串 → 去重。
 *
 * 非数组一律回 null(全露出)而不是 [](全藏):一份写坏的配置把整个策略中心
 * 清空,运营的第一反应会是「页面挂了」而去查引擎,而不是去查配置。坏值倒向
 * 「照常露出」是可诊断的,倒向「全藏」不是。
 */
function normalizeCodes(raw: unknown): string[] | null {
  if (!Array.isArray(raw)) return null;
  const out: string[] = [];
  for (const v of raw) {
    if (typeof v !== "string") continue;
    const k = v.trim();
    if (k === "" || out.includes(k)) continue;
    out.push(k);
  }
  return out;
}

export function getFollowDisplaySettings(db: DB): FollowDisplaySettings {
  const row = db
    .prepare("SELECT value FROM config WHERE key = ?")
    .get(CONFIG_KEY) as { value: string | null } | undefined;
  if (!row?.value) return { ...DEFAULT_FOLLOW_DISPLAY };
  try {
    const parsed = JSON.parse(row.value) as Record<string, unknown>;
    if (typeof parsed !== "object" || parsed === null) {
      return { ...DEFAULT_FOLLOW_DISPLAY };
    }
    const merged = { ...DEFAULT_FOLLOW_DISPLAY };
    // 逐字段校验:单个字段写坏只回退那一个,不把整张配置打回默认 —— 那会让
    // 运营刚关掉的模块在下次读取时自己开回来,比显示错误更糟。
    for (const k of BOOL_KEYS) {
      if (typeof parsed[k] === "boolean") merged[k] = parsed[k];
    }
    merged.visibleCodes =
      "visibleCodes" in parsed
        ? normalizeCodes(parsed.visibleCodes)
        : DEFAULT_FOLLOW_DISPLAY.visibleCodes;
    return merged;
  } catch {
    console.warn(
      `[followDisplaySettings] corrupt JSON for '${CONFIG_KEY}', using defaults`,
    );
    return { ...DEFAULT_FOLLOW_DISPLAY };
  }
}

export function setFollowDisplaySettings(
  db: DB,
  s: FollowDisplaySettings,
): void {
  const next = JSON.stringify({
    cards: s.cards === true,
    curve: s.curve === true,
    matrix: s.matrix === true,
    positions: s.positions === true,
    showParams: s.showParams === true,
    visibleCodes: normalizeCodes(s.visibleCodes),
  });
  const prev = db
    .prepare("SELECT value FROM config WHERE key = ?")
    .get(CONFIG_KEY) as { value: string | null } | undefined;
  // 值没变就不记审计:运营页 60s 自动刷新 + 表单整体提交,不去重会刷出
  // 一串「什么都没改」的假变更,把真正那次收窄埋掉。
  if (prev?.value !== next) {
    db.prepare(
      "INSERT INTO config_history (key, value, changed_at) VALUES (?, ?, ?)",
    ).run(CONFIG_KEY, next, Math.floor(Date.now() / 1000));
  }
  db.prepare("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)").run(
    CONFIG_KEY,
    next,
  );
}
