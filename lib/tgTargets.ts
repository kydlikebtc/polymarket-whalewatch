// Telegram 投递目标 —— 后台可管理的「bot + 频道」组合。
//
// 背景:TG 推送原本是三个 env 变量写死的(一个 bot token + 告警频道 +
// 策略信号频道),改一次要重启,也没法按频道分别决定发什么。这里把它变成
// 库里的可管理行,与 x_accounts 同一套后台管理骨架。
//
// 与 X 的关键差异:X 一次只能用一个账号发帖(所以是「多账号、一个使用中」),
// 而 TG 可以同时发多个频道 —— 所以这里是「多目标各自独立开关」,没有
// active 的概念,只有 paused。
//
// 四类信号对应引擎里真实存在的四条发送路径,不造新概念:
//   large    大单/巨鲸/聪明钱告警(alertEngine)
//   consensus 聪明钱共识(consensus)
//   strategy 策略档位信号(signalDelivery;delayMin 就是免费/付费分层的杠杆)
//   ops      运维通知:日报自检 / 断更报警 / webhook 熔断 / 每日存证 digest
//
// 2026-09-07 追加三类**内容引擎产物**(lib/tgContent):日榜 / 每日战报 / 周报。
// 它们此前只有 X 一个出口,而 08-31 的实测把那条管道的触达打到了 0.17% ——
// 每帖 8.3 次浏览、0 点赞。TG 是本项目唯一自己说了算的分发管道,把最值得读的
// 三样东西挡在外面纯属错配。三类都是**每日/每周一条的汇总**,不是事件流,
// 所以在下面的清单里自成一组。
//
// 2026-11-04 追加第四类汇总 moves(每日聪明钱动向,lib/smartMoneyDigest):持仓变动、未平仓量
// 新钱进场、最大的组合单、大赢家回溯,研究读数不是信号。同一条纪律:默认关。
//
// 2026-11-05 追加事件类 accumulation(拆单累计过档,lib/accumAlerts,第二轮 U12):同一钱包
// 近 6 小时拆成多笔小于 $10k 的买入、留存成本过了一档。研究读数不是信号,不进战绩;默认关。
//
// 2026-11-12 追加第五类汇总 overview(全站总览,lib/overviewDigest,Coinglass 方向第四期 G29):每 4
// 小时一条,全站指标、4 小时异动前五、大单净流向前五。行情读数不是信号;同一条纪律,默认关。
//
// 凭据纪律:bot_token 进库(与 x_accounts 的 access token 同等对待),但
// **永不出现在任何读取结构里** —— listTargets 的返回类型压根没有这个字段,
// 让「不小心渲染到前端」在类型层就不可能。
import { z } from "zod";
import type { DB } from "./db";
import { trackOverviewOutlets } from "./overviewOutlets";
import {
  editMessageText,
  isPermanentSendError,
  sendMessage,
  sendMessageWithId,
  type TgCreds,
  type TgEditOutcome,
} from "./telegram";
import { isDeliverable } from "./users";

export type TgKind =
  | "large"
  | "consensus"
  | "cohort"
  | "accumulation"
  | "strategy"
  | "pulse"
  | "scorecard"
  | "weekly"
  | "moves"
  | "overview"
  | "perps_whale"
  | "perps_liquidation"
  | "ops";

export type TgKinds = Record<TgKind, boolean>;

export const DEFAULT_TG_KINDS: TgKinds = {
  large: true,
  consensus: true,
  // 同批出生(2026-08-28):新能力一律默认关 —— 年龄缓存覆盖率爬坡期的检测
  // 灵敏度未知,运营者在投递目标里显式打开才推。
  cohort: false,
  // 拆单累计过档(2026-11-05,第二轮 U12):研究读数,同一条纪律,默认关。
  accumulation: false,
  strategy: false,
  // 内容引擎三类(2026-09-07)沿用同一条纪律:新能力一律默认关,运营者在
  // 投递目标里显式勾选才推。
  pulse: false,
  scorecard: false,
  weekly: false,
  // 每日聪明钱动向(2026-11-04):同一条纪律,默认关。
  moves: false,
  // 全站总览(2026-11-12,G29,每 4 小时一条):同一条纪律,默认关。
  overview: false,
  // 永续大户动作(2026-12-17,Y8 T30,lib/perps/whaleAlerts):同一条纪律,默认关;站点开关 perps_whale_alerts
  // 也开着才发。
  perps_whale: false,
  // 永续爆仓(2026-12-18,Z7,lib/perps/liqAlerts):同一条纪律,默认关;站点开关 perps_liq_alerts 也开着才发。
  perps_liquidation: false,
  ops: false,
};

/**
 * 后台写入口的开关校验:按 DEFAULT_TG_KINDS 的键生成,每个键可选。
 *
 * 以前这份 schema 在 /api/admin/tg-targets 里手抄,只列了 large / consensus / strategy /
 * ops 四个 —— zod 默认把没列的键剥掉,于是运营页上点 cohort、日榜、战报、周报都悄悄
 * 不生效(2026-11-04 加 moves 时发现)。从数据层生成,加一类就自动跟上。
 */
export const TgKindsPatch = z.object(
  Object.fromEntries(
    (Object.keys(DEFAULT_TG_KINDS) as TgKind[]).map((k) => [k, z.boolean().optional()]),
  ) as { [K in TgKind]: z.ZodOptional<z.ZodBoolean> },
);

export const TG_KINDS: { kind: TgKind; label: string; hint: string }[] = [
  {
    kind: "large",
    label: "① 🐳 大额成交(事件)",
    hint: "单笔达阈值的大单/巨鲸/聪明钱告警。量最大的一类",
  },
  {
    kind: "consensus",
    label: "① 🔥 聪明钱共识(事件)",
    hint: "多个白名单钱包同向买入同一结果。稀有且独家",
  },
  {
    kind: "cohort",
    label: "① 🐣 同批新钱包(事件)",
    hint: "N 个几乎同时出生的新钱包同向买入同一结果。年龄靠缓存覆盖,灵敏度随缓存增长;默认关",
  },
  {
    kind: "accumulation",
    label: "① 🧩 拆单累计(事件)",
    hint: "同一钱包近 6 小时拆成 ≥3 笔、每笔不到 $10k 的买入,留存成本过 $25k / $50k / $100k / $250k 一档推一条,24 小时内只在升档时再推。研究读数,不是信号,不进战绩;默认关",
  },
  {
    kind: "strategy",
    label: "② 📡 策略信号(事件)",
    hint: "策略档位的进出场信号。可配延迟做免费/付费分层",
  },
  {
    kind: "pulse",
    label: "③ 📊 市场脉搏日榜(汇总)",
    hint: "每日一条:异常市场前 5 + 小单vs鲸鱼分歧。市场汇总,不是信号;默认关",
  },
  {
    kind: "scorecard",
    label: "③ 📋 每日战报(汇总)",
    hint: "每日一条:昨日结算的大额/共识告警,赢输都列。口径是告警台账;默认关",
  },
  {
    kind: "weekly",
    label: "③ 📊 周报成绩单(汇总)",
    hint: "每周一一条:近 7 天各档纸面战绩。默认关",
  },
  {
    kind: "moves",
    label: "③ 🧭 聪明钱动向(汇总)",
    hint: "每日一条:池内钱包持仓变动前几名、未平仓量新钱进场、最大的组合单、大赢家回溯。研究读数,不是信号;默认关",
  },
  {
    kind: "overview",
    label: "③ 🛰 全站总览(汇总)",
    hint: "每 4 小时一条(UTC 00、04、08、12、16、20 点过 10 分钟):全站指标、4 小时异动前五、大单净流向前五。行情读数,不是信号;默认关",
  },
  {
    kind: "perps_whale",
    label: "① 🐋 永续大户动作(事件)",
    hint: "Polymarket 永续合约大户的开仓、加仓、减仓、平仓、反手:每 5 分钟一轮,名义价值 ≥ $250k 的前 10 条合成一条。站点开关 perps_whale_alerts 也要开着;行情读数,不是信号;默认关",
  },
  {
    kind: "perps_liquidation",
    label: "① 💥 永续爆仓(事件)",
    hint: "Polymarket 永续合约上游标出的爆仓(保险基金接管的那部分,是下限):同一品种同一方向一串合计 ≥ $250k 或 5 分钟合计 ≥ $1M 就记一条,15 分钟冷却,每轮(2 分钟)合成一条。站点开关 perps_liq_alerts 也要开着;行情读数,不是信号;默认关",
  },
  {
    kind: "ops",
    label: "🩺 运维通知(非信号)",
    hint: "每日自检、断更报警、webhook 熔断、存证摘要。建议只发给自己",
  },
];

/** 管理列表用的一行 —— 刻意不含 bot_token。 */
export interface TgTargetRow {
  id: number;
  label: string;
  chatId: string;
  kinds: TgKinds;
  delayMin: number;
  paused: boolean;
  createdAt: number;
  lastOkAt: number | null;
  lastError: string | null;
  lastErrorAt: number | null;
  consecutiveFailures: number;
  /** bot token 的尾部指纹(如 `…AAA`),供运营者辨认用了哪个 bot,不可还原。 */
  botHint: string;
}

/** 引擎发送时用的解析结果 —— 这里才带凭据。 */
export interface ResolvedTarget {
  id: number;
  label: string;
  creds: TgCreds;
  chatId: string;
  kinds: TgKinds;
  delayMin: number;
  /** NULL = 广播频道(一对多,不属于任何人);非空 = 该用户的私聊。 */
  ownerUserId: number | null;
  /**
   * 逐档订阅白名单,元素是 strategyKey()。
   * **null = 全部已开启对外投递的档**(现网广播频道的值,行为与加列前一致);
   * [] = 一档都不收。只影响 `strategy` 这一类,其余 kind 不受它约束。
   */
  strategyKeys: string[] | null;
  /**
   * 投递台账(signal_deliveries)的 channel 键 —— **改动它等于重投**。
   *
   * 主键是 (signal_id, event, channel):换一个键,历史上已投过的信号会被
   * 判定为「本通道没投过」而全部重发一遍。所以从 env 迁过来的那两行在
   * delivery_key 列里显式保存了历史键(tg_public / tg_paid),其余行按
   * tg:<id> 生成。
   */
  deliveryKey: string;
}

/**
 * 逐档订阅白名单的解析。
 *
 * null / 坏 JSON / 非数组 一律读作 **null(= 全部)** —— 与 kinds 的处置相反
 * (那边坏值回落到 DEFAULT_TG_KINDS)。理由:这一列是 2026-09-15 才加的,
 * 所有既有行都是 NULL,把"读不懂"当成"全部"才能让加列这件事本身零行为变化。
 */
export function parseStrategyCodes(raw: string | null): string[] | null {
  if (!raw) return null;
  try {
    const p: unknown = JSON.parse(raw);
    if (!Array.isArray(p)) return null;
    return p.filter((x): x is string => typeof x === "string");
  } catch {
    return null;
  }
}

function parseKinds(raw: string | null): TgKinds {
  if (!raw) return { ...DEFAULT_TG_KINDS };
  try {
    const p = JSON.parse(raw) as Partial<TgKinds>;
    if (typeof p !== "object" || p === null) return { ...DEFAULT_TG_KINDS };
    const out = { ...DEFAULT_TG_KINDS };
    for (const k of Object.keys(DEFAULT_TG_KINDS) as TgKind[]) {
      if (typeof p[k] === "boolean") out[k] = p[k];
    }
    return out;
  } catch {
    // 一行脏数据不该打死整个推送:回落默认而不是抛。
    return { ...DEFAULT_TG_KINDS };
  }
}

/** token 尾部指纹:够运营者分辨「是哪个 bot」,又不足以还原凭据。 */
function botHintOf(token: string): string {
  const tail = token.slice(-4);
  return tail ? `…${tail}` : "";
}

interface Row {
  id: number;
  label: string;
  bot_token: string;
  chat_id: string;
  kinds: string | null;
  delay_min: number;
  paused: number;
  created_at: number;
  last_ok_at: number | null;
  last_error: string | null;
  last_error_at: number | null;
  consecutive_failures: number;
  owner_user_id: number | null;
  delivery_key: string | null;
  strategy_codes: string | null;
}

const SELECT = `SELECT id, label, bot_token, chat_id, kinds, delay_min, paused,
                       created_at, last_ok_at, last_error, last_error_at,
                       consecutive_failures, owner_user_id, delivery_key,
                       strategy_codes
                  FROM tg_targets ORDER BY id ASC`;

export function listTargets(db: DB): TgTargetRow[] {
  return (db.prepare(SELECT).all() as Row[]).map((r) => ({
    id: r.id,
    label: r.label,
    chatId: r.chat_id,
    kinds: parseKinds(r.kinds),
    delayMin: r.delay_min,
    paused: r.paused === 1,
    createdAt: r.created_at,
    lastOkAt: r.last_ok_at,
    lastError: r.last_error,
    lastErrorAt: r.last_error_at,
    consecutiveFailures: r.consecutive_failures,
    botHint: botHintOf(r.bot_token),
  }));
}

function addTargetRaw(
  db: DB,
  i: {
    label: string;
    botToken: string;
    chatId: string;
    kinds?: Partial<TgKinds>;
    delayMin?: number;
    nowSec?: number;
  },
): number {
  const kinds = { ...DEFAULT_TG_KINDS, ...(i.kinds ?? {}) };
  const r = db
    .prepare(
      `INSERT INTO tg_targets (label, bot_token, chat_id, kinds, delay_min, paused, created_at, consecutive_failures)
       VALUES (?, ?, ?, ?, ?, 0, ?, 0)`,
    )
    .run(
      i.label.trim() || i.chatId,
      i.botToken.trim(),
      i.chatId.trim(),
      JSON.stringify(kinds),
      Math.max(0, Math.round(i.delayMin ?? 0)),
      i.nowSec ?? Math.floor(Date.now() / 1000),
    );
  return Number(r.lastInsertRowid);
}

function updateTargetRaw(
  db: DB,
  id: number,
  patch: { label?: string; kinds?: Partial<TgKinds>; delayMin?: number },
): boolean {
  const cur = (
    db.prepare(SELECT.replace("ORDER BY id ASC", "")).all() as Row[]
  ).find((r) => r.id === id);
  if (!cur) return false;
  const kinds = patch.kinds
    ? { ...parseKinds(cur.kinds), ...patch.kinds }
    : parseKinds(cur.kinds);
  return (
    db
      .prepare(
        "UPDATE tg_targets SET label = ?, kinds = ?, delay_min = ? WHERE id = ?",
      )
      .run(
        (patch.label ?? cur.label).trim() || cur.chat_id,
        JSON.stringify(kinds),
        patch.delayMin != null
          ? Math.max(0, Math.round(patch.delayMin))
          : cur.delay_min,
        id,
      ).changes === 1
  );
}

function setPausedRaw(db: DB, id: number, paused: boolean): boolean {
  return (
    db
      .prepare("UPDATE tg_targets SET paused = ? WHERE id = ?")
      .run(paused ? 1 : 0, id).changes === 1
  );
}

function deleteTargetRaw(db: DB, id: number): boolean {
  return (
    db.prepare("DELETE FROM tg_targets WHERE id = ?").run(id).changes === 1
  );
}

// 改目标的四个写入都包一层：「全站总览外发」这个开关开没开取决于目标勾没勾 overview、暂没暂停，
// 前后变了就记进开关改动记录（lib/overviewOutlets.ts，Y2）。
export function addTarget(
  db: DB,
  i: Parameters<typeof addTargetRaw>[1],
): number {
  return trackOverviewOutlets(db, () => addTargetRaw(db, i));
}

export function updateTarget(
  db: DB,
  id: number,
  patch: Parameters<typeof updateTargetRaw>[2],
): boolean {
  return trackOverviewOutlets(db, () => updateTargetRaw(db, id, patch));
}

export function setPaused(db: DB, id: number, paused: boolean): boolean {
  return trackOverviewOutlets(db, () => setPausedRaw(db, id, paused));
}

export function deleteTarget(db: DB, id: number): boolean {
  return trackOverviewOutlets(db, () => deleteTargetRaw(db, id));
}

/** 发送结果回写:成功清零失败计数,失败累加并留最后一条错误。 */
export function markSendResult(
  db: DB,
  id: number,
  r: { ok: boolean; error?: string; nowSec?: number },
): void {
  const now = r.nowSec ?? Math.floor(Date.now() / 1000);
  if (r.ok) {
    db.prepare(
      "UPDATE tg_targets SET last_ok_at = ?, consecutive_failures = 0 WHERE id = ?",
    ).run(now, id);
    return;
  }
  db.prepare(
    `UPDATE tg_targets
        SET consecutive_failures = consecutive_failures + 1,
            last_error = ?, last_error_at = ?
      WHERE id = ?`,
  ).run((r.error ?? "").slice(0, 500), now, id);
}

export interface TgEnvFallback {
  botToken: string;
  alertChatId: string;
  signalChatId: string;
  publicDelayMin: number;
}

/**
 * 迁移:把 env 的两条现网通道写成真实 DB 行(2026-09-15 批次 2,一次性)。
 *
 * 为什么必须做而不是继续留着 env 回退分支 —— 那条分支的规则是「库里有启用行
 * 就完全用库里的,一行都没有才回退 env」。单租户下这是对的(防同一条消息推两
 * 遍);订阅者体系下它**反转成事故**:第一个用户注册往 tg_targets 插一行,
 * rows.length > 0 立即成立,env 分支再也不会被走到,现网 tg_public / tg_paid
 * 两条频道**当场静默停推** —— 不报错、不触发任何既有测试、心跳照常。
 *
 * 迁完之后 resolveTargets 退化成一句普通查询,那个反转语义连同它的三种边界
 * 情况一起消失(见设计 §2.1 方案 C)。
 *
 * **幂等**:靠 (bot_token, chat_id) 的既有 UNIQUE 做 INSERT OR IGNORE,
 * 重复执行无副作用。
 *
 * **历史 deliveryKey 必须原样保留**:换键 = signal_deliveries 台账断代 =
 * 已投递过的信号被判成没投过而全部重推一遍。
 */
export function migrateEnvTargets(
  db: DB,
  env: TgEnvFallback,
  nowSec: number,
): number {
  const token = env.botToken.trim();
  if (!token) return 0;

  const ins = db.prepare(
    `INSERT OR IGNORE INTO tg_targets
       (label, bot_token, chat_id, kinds, delay_min, paused, created_at,
        consecutive_failures, owner_user_id, delivery_key)
     VALUES (?, ?, ?, ?, ?, 0, ?, 0, NULL, ?)`,
  );

  let n = 0;
  const alert = env.alertChatId.trim();
  if (alert) {
    // 现网语义:告警频道收大单/共识/运维,外加延迟版的策略信号
    // (tg_public —— 免费层靠延迟而非阉割字段)。cohort 与内容引擎三类不进,
    // 「新能力一律默认关」的纪律贯穿到这条迁移。
    n += ins.run(
      "告警频道",
      token,
      alert,
      JSON.stringify({
        large: true,
        consensus: true,
        cohort: false,
        accumulation: false,
        strategy: true,
        pulse: false,
        scorecard: false,
        weekly: false,
        moves: false,
        overview: false,
        ops: true,
      }),
      env.publicDelayMin,
      nowSec,
      "tg_public",
    ).changes;
  }
  const signal = env.signalChatId.trim();
  if (signal) {
    // tg_paid:零延迟,只收策略信号。
    n += ins.run(
      "策略信号频道",
      token,
      signal,
      JSON.stringify({
        large: false,
        consensus: false,
        cohort: false,
        accumulation: false,
        strategy: true,
        pulse: false,
        scorecard: false,
        weekly: false,
        moves: false,
        overview: false,
        ops: false,
      }),
      0,
      nowSec,
      "tg_paid",
    ).changes;
  }
  return n;
}

/**
 * 引擎每轮调用:解出当前该往哪些目标发。
 *
 * 迁移完成后这里**没有 env 回退分支了**(见 migrateEnvTargets 的头注):
 * 广播频道与用户私聊都是普通的库行,区别只在 owner_user_id 是否为空。
 *
 * 两条过滤:
 *   paused —— 运营者/用户的明确意图。
 *   owner  —— 广播行(owner 为空)恒投;用户行要求该用户 isDeliverable
 *             (active 且非 free)。降级/封禁**只停推、不删行**,偏好留着,
 *             复购或解封即恢复。
 */
export function resolveTargets(
  db: DB,
  opts: { officialBotToken?: string } = {},
): ResolvedTarget[] {
  // 用户私聊行的 bot_token 存空串:用户不可能自建 bot,一律走官方那只。
  const official = (
    opts.officialBotToken ??
    process.env.TELEGRAM_BOT_TOKEN ??
    ""
  ).trim();

  return (db.prepare(SELECT).all() as Row[])
    .filter((r) => r.paused !== 1)
    .filter((r) => r.owner_user_id == null || isDeliverable(db, r.owner_user_id))
    .map((r) => ({
      id: r.id,
      label: r.label,
      creds: {
        botToken: r.bot_token ? r.bot_token : official,
        chatId: r.chat_id,
      },
      chatId: r.chat_id,
      kinds: parseKinds(r.kinds),
      delayMin: r.delay_min,
      ownerUserId: r.owner_user_id,
      strategyKeys: parseStrategyCodes(r.strategy_codes),
      deliveryKey: r.delivery_key ?? `tg:${r.id}`,
    }));
}

/**
 * 造一个「把这条消息发给所有订阅了 kind 的目标」的函数。
 *
 * 返回 undefined = 当前没有任何目标要这一类,调用方据此整段跳过(与既有
 * `send?: ...` 的可选语义无缝对接)。
 *
 * 三条语义:
 *
 * 1. **每次调用都重新解析目标**。后台改完开关,下一条消息就生效,无需重启
 *    —— 与 X 播报的凭据/开关同一套即时性承诺。SQLite 点查很便宜,而告警
 *    级的发送频率远够不上需要缓存的量级。
 * 2. **失败隔离**:一个频道挂了(被踢出群、chat 不存在)不该拖累其他频道。
 * 3. **部分成功视为成功**(不抛)。上游是 claim-then-send 的 at-least-once:
 *    抛出会让 claim 回滚重来,把已经发成功的那几个频道再推一遍。只有
 *    **全部**失败才抛,那时重试才是对的。
 */
export function makeKindSender(
  db: DB,
  kind: TgKind,
  opts: {
    /** 注入点:测试替身 / 未来换传输层。默认走真实 Telegram API。 */
    sender?: (creds: TgCreds, html: string) => Promise<void>;
    nowSec?: () => number;
  } = {},
): ((html: string) => Promise<void>) | undefined {
  const send = opts.sender ?? ((c, html) => sendMessage(c, html));
  const now = opts.nowSec ?? (() => Math.floor(Date.now() / 1000));
  // undefined 只代表「TG 整体没配置」(env 与库都空),不代表「这一类当前
  // 没人订阅」。
  //
  // 区别很要紧:引擎在启动时建一次 sender,若按「这一类有没有订阅者」来
  // 决定,那么冷启动时空库 + 没勾该类 ⇒ 永久 undefined,之后在后台新增
  // 目标也不会生效,除非重启 —— 与「改完下一轮生效、无需重启」的承诺
  // 直接冲突。所以这里只做「有没有任何目标」的判断,具体某类有没有订阅者
  // 留到每次调用时再解析。
  if (resolveTargets(db).length === 0) return undefined;

  return async (html: string) => {
    const targets = resolveTargets(db).filter((t) => t.kinds[kind]);
    if (targets.length === 0) return;
    const errors: unknown[] = [];
    let ok = 0;
    for (const t of targets) {
      try {
        await send(t.creds, html);
        ok++;
        markSendResult(db, t.id, { ok: true, nowSec: now() });
      } catch (e) {
        errors.push(e);
        const msg = e instanceof Error ? e.message : String(e);
        markSendResult(db, t.id, { ok: false, error: msg, nowSec: now() });
        console.error(
          `[tg] send failed for target ${t.label} (${t.chatId}) kind=${kind}: ${msg}`,
        );
      }
    }
    // 全部失败才抛:保住上游 claim 回滚重试的语义(见函数头第 3 条)。
    if (ok === 0 && errors.length > 0) throw errors[0];
  };
}

// ---------------------------------------------------------------------------
// 合单推送（拆单聚合 S11）：一条跟进链在每个目标里一条根消息，发出去拿回编号，之后原地编辑。
// 面向订阅了 large 的全部目标，和逐笔大额提醒同一批读者。

/** 一个目标在 order_messages 里的键。 */
export const orderTargetKey = (targetId: number): string => `tg:${targetId}`;

/** 发出去的一条：哪个目标、哪个对话、消息编号（接口没给编号时是 null，以后编辑不了）。 */
export interface OrderPosted {
  targetKey: string;
  targetId: number;
  chatId: string;
  messageId: number | null;
}

/** 回复要挂在哪条消息下面：消息所在的对话和编号（目标换了对话时不挂，发成独立消息）。 */
export interface OrderReplyRef {
  chatId: string;
  messageId: number;
}

/** 已登记的一条消息（order_messages 的一行）。 */
export interface OrderMessageRef {
  id: number;
  targetKey: string;
  chatId: string;
  messageId: string;
}

/**
 * 一条消息这次编辑的结果。ok、unchanged 是读者看到的已经是这份内容；gone 是消息不在了或者编辑
 * 不了，登记行已经标成 dead；failed 是瞬时失败，下一轮按最新状态再编辑；skipped 是目标暂停了、
 * 删了或者不再订阅大额，这次不碰它。
 */
export type OrderEditOutcome = TgEditOutcome | "failed" | "skipped";

export interface OrderSender {
  /**
   * 现在收合单推送的目标键（订阅了大额、没暂停、没删的）。投递每轮读一次，只挑这些目标的消息去
   * 改：别的目标的消息编辑了也是 skipped，不该占限速器的位置。
   */
  activeKeys(): string[];
  /**
   * 逐个目标发一条，返回发出去的每一条。replyTo 按目标键给要回复的消息；没有的、或者消息不在目标
   * 现在的对话里的，发成独立消息。失败隔离和「部分成功算成功」同 makeKindSender：全部失败才抛
   * （抛第一个错误）。
   */
  post(
    html: string,
    replyTo?: ReadonlyMap<string, OrderReplyRef>,
  ): Promise<OrderPosted[]>;
  /** 逐条编辑，按登记行的 id 返回结果。gone 和永久失败的行标成 dead，以后不再编辑。 */
  edit(
    messages: readonly OrderMessageRef[],
    html: string,
  ): Promise<Map<number, OrderEditOutcome>>;
}

/**
 * 造合单推送的发送器。和 makeKindSender 一样，返回 undefined 只代表 TG 整体没配置（一个目标都
 * 没有）；目标每次调用时重新解析，管理页改完下一条就生效。中途新开的目标没有这条链的根消息：
 * 编辑不碰它，回复对它发成独立消息。
 */
export function makeOrderSender(
  db: DB,
  opts: {
    /** 注入点：测试替身。默认走真实 Telegram API。 */
    sender?: (
      creds: TgCreds,
      html: string,
      o: { replyTo?: number },
    ) => Promise<number | null>;
    editor?: (
      creds: TgCreds,
      messageId: number,
      html: string,
    ) => Promise<TgEditOutcome>;
    nowSec?: () => number;
  } = {},
): OrderSender | undefined {
  const send = opts.sender ?? ((c, html, o) => sendMessageWithId(c, html, o));
  const edit = opts.editor ?? ((c, id, html) => editMessageText(c, id, html));
  const now = opts.nowSec ?? (() => Math.floor(Date.now() / 1000));
  if (resolveTargets(db).length === 0) return undefined;
  const largeTargets = () => resolveTargets(db).filter((t) => t.kinds.large);
  const markDead = db.prepare(
    "UPDATE order_messages SET state = 'dead' WHERE id = ?",
  );

  return {
    activeKeys: () => largeTargets().map((t) => orderTargetKey(t.id)),

    async post(html, replyTo) {
      const out: OrderPosted[] = [];
      const errors: unknown[] = [];
      for (const t of largeTargets()) {
        const key = orderTargetKey(t.id);
        const ref = replyTo?.get(key);
        try {
          const messageId = await send(t.creds, html, {
            replyTo: ref && ref.chatId === t.chatId ? ref.messageId : undefined,
          });
          out.push({
            targetKey: key,
            targetId: t.id,
            chatId: t.chatId,
            messageId,
          });
          markSendResult(db, t.id, { ok: true, nowSec: now() });
        } catch (e) {
          errors.push(e);
          const msg = e instanceof Error ? e.message : String(e);
          markSendResult(db, t.id, { ok: false, error: msg, nowSec: now() });
          console.error(
            `[tg] order send failed for target ${t.label} (${t.chatId}): ${msg}`,
          );
        }
      }
      if (out.length === 0 && errors.length > 0) throw errors[0];
      return out;
    },

    async edit(messages, html) {
      const out = new Map<number, OrderEditOutcome>();
      const byKey = new Map(
        largeTargets().map((t) => [orderTargetKey(t.id), t]),
      );
      for (const m of messages) {
        const t = byKey.get(m.targetKey);
        const id = Number(m.messageId);
        if (!t || !Number.isSafeInteger(id)) {
          out.set(m.id, "skipped");
          continue;
        }
        try {
          // 消息在登记时的那个对话里；凭据用目标现在的 bot。
          const r = await edit(
            { botToken: t.creds.botToken, chatId: m.chatId },
            id,
            html,
          );
          if (r === "gone") markDead.run(m.id);
          out.set(m.id, r);
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          if (isPermanentSendError(e)) {
            // 纯文本也编辑不了（比如 bot 被移出了频道）：这条以后不再试。
            markDead.run(m.id);
            out.set(m.id, "gone");
          } else {
            out.set(m.id, "failed");
          }
          console.error(
            `[tg] order edit failed for target ${t.label} (${m.chatId}#${m.messageId}): ${msg}`,
          );
        }
      }
      return out;
    },
  };
}
