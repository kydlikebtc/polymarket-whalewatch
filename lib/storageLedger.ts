// Bare specifiers on purpose (same as lib/dbBackup.ts): the webpack dev fallback
// can't resolve the "node:" scheme in server bundles.
import { AI_EXPLAIN_KEEP_DAYS } from "./aiExplain";
import {
  PERPS_1H_KEEP_DAYS,
  PERPS_1M_KEEP_DAYS,
  PERPS_EVENTS_KEEP_DAYS,
  PERPS_BOARD_KEEP_DAYS,
  PERPS_FALSE_CHECKS_KEEP_DAYS,
  PERPS_TRADE_HOUR_KEEP_DAYS,
  PERPS_TRADES_KEEP_DAYS,
} from "./perps/store";
import { ALERT_LATENCY_KEEP_DAYS } from "./alertLatency";
import { API_USAGE_KEEP_DAYS } from "./apiUsage";
import { SETTLE_RISK_DAY_KEEP_DAYS } from "./settleRiskSchema";
import {
  ABILITY_BET_KEEP_DAYS,
  ABILITY_WALLET_KEEP_DAYS,
} from "./abilitySchema";
import { SEGMENT_RULE_KEEP_DAYS } from "./segmentSchema";
import { VERDICT_KEEP_DAYS } from "./followVerdictSchema";
import fs from "fs";
import path from "path";
import { ACCUM_RULES } from "./accumAlerts";
import { BIG_WIN_KEEP_DAYS } from "./bigWinSightings";
import { CLARIFY_KEEP_DAYS } from "./clarifications";
import { REWARDS_DAY_KEEP_DAYS } from "./rewards";
import { COMBO_KEEP_DAYS } from "./comboRules";
import type { DB } from "./db";
import { deriveBackupDir, listSnapshots } from "./dbBackup";
import { ORDER_COMPARE_KEEP_DAYS } from "./discovery";
import { POSITION_BUILD_RULES } from "./passiveBuilds";
import { SNAPSHOT_KEEP_DAYS } from "./positionSnapshot";
import { MM_INV_KEEP_DAYS } from "./mmInventory";
import { ENTITY_CHAIN } from "./sameEntityChain";
import { FLOW_KEEP_DAYS } from "./flowBuckets";
import { TILT_HISTORY_RETENTION_SEC } from "./follow";
import { MOVES_KEEP_DAYS, SETTLE_CHANGES_KEEP_DAYS } from "./holdingsRules";
import { MARKOUT_RULES } from "./markoutCrosscheck";
import { OI_KEEP_DAYS } from "./oiSnapshot";
import { GAP_KEEP_DAYS } from "./orders/gapStats";
import { GATE_DAILY_KEEP_DAYS } from "./gateDaily";
import { POSITION_META_KEEP_DAYS } from "./positionMeta";
import { CHAIN_FILLS } from "./chainFills";
import { WALLET_SYNC_RULES } from "./orders/walletSync";
import {
  ORDER_FILLS_KEEP_DAYS,
  ORDER_MESSAGES_KEEP_DAYS,
} from "./orders/store";
import { PRUNE_RETENTION_SEC as SEEN_KEEP_SEC } from "./seen";
import {
  SERIES_1H_KEEP_DAYS,
  SERIES_5M_KEEP_DAYS,
  SWEEP_LOG_KEEP_DAYS,
} from "./seriesRollup";
import { WIPEOUT_LOSER_KEEP_DAYS } from "./settleWipeout";
import { NEW_MARKETS_KEEP_DAYS } from "./newMarkets";
import { HC_KEEP_DAYS } from "./holderComments";
import { SPORTS_KEEP_DAYS } from "./sportsScores";
import { diskFreeRatio, diskLow } from "./storageRules";
import { DAILY_KEEP_DAYS } from "./smartPositions";
import { LAG_KEEP_SEC } from "./upstreamLag";
import { RETENTION_SEC as UPSTREAM_CALLS_KEEP_SEC } from "./upstreamMeter";

// 存储台账(第二轮 U18,2026-11-06)。
//
// 每个 UTC 日量一次库:每张表的行数(COUNT(*))和体积(SQLite 的 dbstat:表本身连同它的
// 索引占的页大小之和),再记下库的页数和空闲页、主库文件和 WAL 的大小、备份目录、磁盘余量,
// 存进 storage_ledger / storage_ledger_runs,留 90 天。/manage「健康度」页读它:逐表多大、
// 和 7 天前那次比长了多少,以及登记了保留期的表最老一行有多老 —— 存档表排在最前:规划里
// 点名的三张(持仓按天存档 180 天、组合单 90 天、未平仓量 35 天),加上 2026-11-10 起的
// 行情小时线、大单资金流小时桶、结算清零记录的钱包明细(各 400 天)。
//
// 全是本地读,零上游。引擎和网站跑在同一个进程里,量的时候每张表之间让出一次事件循环,
// 一次全库扫描不会把请求卡住。只是给人看的读数:不进告警、信号、战绩,也不改任何清理逻辑。

const DAY_SEC = 86_400;

/** 台账留多少天。一天一份,行数 ≈ 表数 × 天数,几千行。 */
export const LEDGER_KEEP_DAYS = 90;
/** 增速和多少天前的那次测量比。 */
export const GROWTH_WINDOW_DAYS = 7;
/** 两次测量隔得比这还近,算不出像样的增速(部署当天 23 点量一次、过了 0 点又量一次)。 */
const MIN_GROWTH_SPAN_SEC = 12 * 3600;
/**
 * 最老一行比保留期多出这么多天还在,才判「超期」。清理挂在各自的循环上:按天存的表会多留
 * 当天(最老那天从 0 点算起),未平仓量哪天没拍成那天就不清 —— 再容一天。
 */
export const RETENTION_GRACE_DAYS = 3;
/** 攒到保留期的这个比例就算攒满:一天、七天的表稳态下最老一行在保留期上下浮动。 */
const FULL_RATIO = 0.95;
/** 上一次测量比这还旧:每天量一次,容一次延误;再旧多半是引擎停了。 */
export const STALE_AFTER_SEC = 36 * 3600;
/** 记着上一条磁盘余量通知是哪一天的测量发的(config 表的 key)。 */
export const DISK_ALERT_DAY_KEY = "storage_disk_alert_day";

export const utcDay = (sec: number): string =>
  new Date(sec * 1000).toISOString().slice(0, 10);
const dayStartSec = (day: string): number =>
  Math.floor(Date.parse(`${day}T00:00:00Z`) / 1000);
const shiftDay = (day: string, days: number): string =>
  utcDay(dayStartSec(day) + days * DAY_SEC);

// ---------------------------------------------------------------- 保留期登记

export interface RetentionRule {
  table: string;
  /** 按哪一列清:最老一行看它。 */
  column: string;
  /** 这一列存的是 unix 秒,还是 UTC 日(YYYY-MM-DD)。 */
  unit: "sec" | "day";
  keepDays: number;
  /** 存档表:上游没有历史,删了补不回来,保留期就是全部历史。 */
  archive: boolean;
  /** 存的是什么,一句话。 */
  what: string;
  /** 清理挂在哪条循环上(名字和健康度表、/status 上的一致)。 */
  prunedBy: string;
}

/**
 * 有保留期的表。保留天数一律取各自模块里的常量,改了那边这里跟着变。存档表在前。
 * 没登记的表也照样量行数和体积,只是不判新旧。
 */
export const RETENTION_RULES: readonly RetentionRule[] = [
  {
    table: "smart_positions_daily",
    column: "day",
    unit: "day",
    keepDays: DAILY_KEEP_DAYS,
    archive: true,
    what: "持仓榜的按天存档，持仓信号验证读它",
    prunedBy: "持仓快照",
  },
  {
    table: "combo_fills",
    column: "ts",
    unit: "sec",
    keepDays: COMBO_KEEP_DAYS,
    archive: true,
    what: "组合单成交，组合单和腿跟着它清",
    prunedBy: "组合单收录",
  },
  {
    table: "market_oi",
    column: "snap_day",
    unit: "day",
    keepDays: OI_KEEP_DAYS,
    archive: true,
    what: "每个市场每天一次的未平仓量",
    prunedBy: "未平仓量快照",
  },
  {
    table: "series_market_1h",
    column: "ts",
    unit: "sec",
    keepDays: SERIES_1H_KEEP_DAYS,
    archive: true,
    what: "每个市场的小时线：价格开高低收、累计成交、流动性、未平仓量",
    prunedBy: "行情快照",
  },
  {
    table: "series_flow_1h",
    column: "ts",
    unit: "sec",
    keepDays: FLOW_KEEP_DAYS,
    archive: true,
    what: "大单资金流的小时桶：每个市场每小时各档位的买卖金额",
    prunedBy: "聪明钱共识 + 策略跟单",
  },
  {
    table: "settle_wipeout_loser",
    column: "closed_at",
    unit: "sec",
    keepDays: WIPEOUT_LOSER_KEEP_DAYS,
    archive: true,
    what: "结算清零记录里每个市场清零成本最多的 10 个钱包；每个市场的那一行汇总一直留",
    prunedBy: "结算清零记录",
  },
  {
    table: "smart_position_moves",
    column: "ts",
    unit: "sec",
    keepDays: MOVES_KEEP_DAYS,
    archive: false,
    what: "持仓变动流",
    prunedBy: "持仓快照",
  },
  {
    table: "settlement_changes",
    column: "at",
    unit: "sec",
    keepDays: SETTLE_CHANGES_KEEP_DAYS,
    archive: false,
    what: "重仓市场结算进度的变化",
    prunedBy: "重仓市场结算进度",
  },
  {
    table: "market_clarifications",
    column: "first_seen_at",
    unit: "sec",
    keepDays: CLARIFY_KEEP_DAYS,
    archive: false,
    what: "市场的结算说明（gamma 上贴的），市场卡和个人规则读它",
    prunedBy: "结算说明",
  },
  {
    table: "wallet_snapshot_days",
    column: "fetched_at",
    unit: "sec",
    keepDays: SNAPSHOT_KEEP_DAYS,
    archive: false,
    what: "钱包页「持仓日历」读过的日子（上游某天收盘的仓，可以再读）",
    prunedBy: "持仓日历（读到新的一天时顺手清）",
  },
  {
    table: "wallet_chain",
    column: "read_at",
    unit: "sec",
    keepDays: ENTITY_CHAIN.chainKeepDays,
    archive: false,
    what: "疑似同一人：钱包第一笔入金是谁打的",
    prunedBy: "疑似同一人（链上读数）",
  },
  {
    table: "chain_addresses",
    column: "read_at",
    unit: "sec",
    keepDays: ENTITY_CHAIN.addressKeepDays,
    archive: false,
    what: "疑似同一人：链上地址是不是合约、发过几笔交易",
    prunedBy: "疑似同一人（链上读数）",
  },
  {
    table: "mm_inventory",
    column: "ts",
    unit: "sec",
    keepDays: MM_INV_KEEP_DAYS,
    archive: false,
    what: "成交前 50 名市场每小时的做市商库存（市场卡和回看卡读它）",
    prunedBy: "做市商库存",
  },
  {
    table: "accum_alerts",
    column: "created_at",
    unit: "sec",
    keepDays: ACCUM_RULES.keepDays,
    archive: false,
    what: "拆单累计过档的前向记录",
    prunedBy: "聪明钱共识 + 策略跟单",
  },
  {
    table: "discovery_order_compare",
    column: "evidence_ts",
    unit: "sec",
    keepDays: ORDER_COMPARE_KEEP_DAYS,
    archive: false,
    what: "发现通道按单笔、按合单的并列读数（合单校准）",
    prunedBy: "聪明钱共识 + 策略跟单",
  },
  {
    table: "gate_daily",
    column: "day",
    unit: "day",
    keepDays: GATE_DAILY_KEEP_DAYS,
    archive: false,
    what: "开关与闸门的每日读数",
    prunedBy: "开关与闸门日报（每天一次）",
  },
  {
    table: "position_meta_day",
    column: "day",
    unit: "day",
    keepDays: POSITION_META_KEEP_DAYS,
    archive: false,
    what: "持仓行 metadata 和组合单推断的比对计数",
    prunedBy: "持仓元数据比对落盘（引擎每轮，60 秒节流）",
  },
  {
    table: "perps_series_1m",
    column: "minute",
    unit: "sec",
    keepDays: PERPS_1M_KEEP_DAYS,
    archive: false,
    what: "永续品种 × 分钟：标记价、未平仓（美元）、资金费率、多空人数",
    prunedBy: "永续采集（每小时清一次）",
  },
  {
    table: "perps_series_1h",
    column: "hour",
    unit: "sec",
    keepDays: PERPS_1H_KEEP_DAYS,
    archive: false,
    what: "永续品种 × 小时：由分钟表汇总的开高低收、这一小时结算的资金费率",
    prunedBy: "永续采集（每小时清一次）",
  },
  {
    table: "rewards_day",
    column: "day",
    unit: "sec",
    keepDays: REWARDS_DAY_KEEP_DAYS,
    archive: false,
    what: "有流动性奖励的市场 × UTC 日：那天最后读到的每日奖励、最大价差、最小份数（Z3）",
    prunedBy: "流动性奖励（每轮清一段，8 小时清完一遍）",
  },
  {
    table: "perps_funding_hour",
    column: "hour",
    unit: "sec",
    keepDays: PERPS_1H_KEEP_DAYS,
    archive: false,
    what: "永续品种 × 小时：上游的资金费率结算记录，采集第一次见到一个品种时往回补 30 天（Z2）",
    prunedBy: "永续采集（每小时清一次）",
  },
  {
    table: "perps_positions",
    column: "round",
    unit: "sec",
    keepDays: 1,
    archive: false,
    what: "永续各品种前 1,000 名大户仓位，只留最新一轮和上一轮（每 5 分钟一轮）",
    prunedBy: "永续采集（每写一轮删掉更早的轮）",
  },
  {
    table: "perps_position_reads",
    column: "round",
    unit: "sec",
    keepDays: 1,
    archive: false,
    what: "永续大户仓位每轮每个品种读全没有、上游报的总数、存下几行（T29），只留最新两轮",
    prunedBy: "永续采集（每写一轮删掉更早的轮）",
  },
  {
    table: "perps_events",
    column: "ts",
    unit: "sec",
    keepDays: PERPS_EVENTS_KEEP_DAYS,
    archive: false,
    what: "永续大户相邻两轮比出来的开仓、加仓、减仓、平仓、反手（T29）",
    prunedBy: "永续采集（每小时清一次）",
  },
  {
    table: "perps_liquidations",
    column: "ts",
    unit: "sec",
    keepDays: PERPS_TRADES_KEEP_DAYS,
    archive: false,
    what: "永续成交流水里上游标了爆仓的每一笔（Z5）：只有保险基金接管的那部分，是下限",
    prunedBy: "永续采集（每小时清一次）",
  },
  {
    table: "perps_liq_alerts",
    column: "created_at",
    unit: "sec",
    keepDays: PERPS_TRADES_KEEP_DAYS,
    archive: false,
    what: "频道发过的永续爆仓提醒（Z7）：一次触发一行，同一品种同一方向的冷却从这里读",
    prunedBy: "永续采集（每小时清一次）",
  },
  {
    table: "perps_big_trades",
    column: "ts",
    unit: "sec",
    keepDays: PERPS_TRADES_KEEP_DAYS,
    archive: false,
    what: "永续名义额 ≥ $50,000 的成交（Z5，含爆仓行）",
    prunedBy: "永续采集（每小时清一次）",
  },
  {
    table: "perps_trade_hour",
    column: "hour",
    unit: "sec",
    keepDays: PERPS_TRADE_HOUR_KEEP_DAYS,
    archive: false,
    what: "永续品种 × 小时：主动买入额、主动卖出额、成交笔数、多空爆仓额和笔数（Z5）",
    prunedBy: "永续采集（每小时清一次）",
  },
  {
    table: "ladder_latest",
    column: "read_at",
    unit: "sec",
    keepDays: 1,
    archive: false,
    what: "阶梯盘读数（T34）：事件 × 组只留最新一轮，两小时没再读到的删掉；随时能从 gamma 重读",
    prunedBy: "收益循环（每 10 分钟）",
  },
  {
    table: "new_markets",
    column: "first_seen",
    unit: "sec",
    keepDays: NEW_MARKETS_KEEP_DAYS,
    archive: false,
    what: "市场 WebSocket 推来的新盘（T36）：首次看到的时刻、第一小时每分钟的价格、结算结果；短周期涨跌盘不存",
    prunedBy: "新盘雷达（每小时清一次）",
  },
  {
    table: "holder_comments",
    column: "created_at",
    unit: "sec",
    keepDays: HC_KEEP_DAYS,
    archive: false,
    what: "Polymarket 评论区里持有人的发言（T37）：作者在聪明钱池里或持仓 ≥ $1,000，去掉短的、带链接的、重复的",
    prunedBy: "持仓者发言循环（每 10 分钟）",
  },
  {
    table: "sports_scores",
    column: "ts",
    unit: "sec",
    keepDays: SPORTS_KEEP_DAYS,
    archive: false,
    what: "比分推送里对得上本站事件的比赛（T38）：只在比分或状态变了时一行；官方说明仅供参考、可能延迟",
    prunedBy: "比分连接（每小时清一次）",
  },
  {
    table: "ai_explains",
    column: "created_at",
    unit: "sec",
    keepDays: AI_EXPLAIN_KEEP_DAYS,
    archive: false,
    what: "AI 解读每次调用模型的一行（T41）：输入摘要、输出、核对结果、花费；没有 ANTHROPIC_API_KEY 时是空的",
    prunedBy: "AI 解读那一轮（每 10 分钟）",
  },
  {
    table: "perps_false_checks",
    column: "sampled_at",
    unit: "sec",
    keepDays: PERPS_FALSE_CHECKS_KEEP_DAYS,
    archive: false,
    what: "关口 P2 抽中的永续平仓事件和 10 分钟后重读账户的结果（T30），读数只看 7 天",
    prunedBy: "永续采集（每小时清一次）",
  },
  {
    table: "perps_leaderboard_day",
    column: "day",
    unit: "day",
    keepDays: PERPS_BOARD_KEEP_DAYS,
    archive: false,
    what: "永续周盈亏榜每天前 500 名（T32），画钱包页的名次变化",
    prunedBy: "永续采集（每小时清一次）",
  },
  {
    table: "api_usage_day",
    column: "day",
    unit: "day",
    keepDays: API_USAGE_KEEP_DAYS,
    archive: false,
    what: "每把 API key 每天每组接口的调用数（Y30），用量面板和管理页客户表读它",
    prunedBy: "API 计量（引擎每小时清一次）",
  },
  {
    table: "alert_latency",
    column: "sent_at",
    unit: "sec",
    keepDays: ALERT_LATENCY_KEEP_DAYS,
    archive: false,
    what: "每条发出去的提醒从成交到发出用了多久（一条提醒一个出口一行）",
    prunedBy: "提醒延迟量测（引擎每小时清一次）",
  },
  {
    table: "settle_risk_day",
    column: "day",
    unit: "day",
    keepDays: SETTLE_RISK_DAY_KEEP_DAYS,
    archive: false,
    what: "结算风险分每天一份快照：每个市场的档位、五个因素的分、领先一边和它的价",
    prunedBy: "结算风险分（引擎每天清一次）",
  },
  {
    table: "ability_wallets",
    column: "tested_at",
    unit: "sec",
    keepDays: ABILITY_WALLET_KEEP_DAYS,
    archive: false,
    what: "能力名单的候选钱包和检验结果；名单上的、现在池子里的不清",
    prunedBy: "能力名单（引擎每 10 分钟一轮）",
  },
  {
    table: "ability_bets",
    column: "ts",
    unit: "sec",
    keepDays: ABILITY_BET_KEEP_DAYS,
    archive: false,
    what: "能力名单和现在的聪明钱池并排记的买入和结算",
    prunedBy: "能力名单（引擎每 10 分钟一轮）",
  },
  {
    table: "segment_rules",
    column: "removed_at",
    unit: "sec",
    keepDays: SEGMENT_RULE_KEEP_DAYS,
    archive: false,
    what: "分段重推通过的规则；在用的不清，停用的留到期",
    prunedBy: "分段重推（引擎每 7 天一轮）",
  },
  {
    table: "follow_verdicts",
    column: "created_at",
    unit: "sec",
    keepDays: VERDICT_KEEP_DAYS,
    archive: false,
    what: "每条大额、聪明钱买入提醒（和推送模式的合单首发）的跟单结论和结算后的对错",
    prunedBy: "跟单结论（引擎每小时清一次）",
  },
  {
    table: "chain_fill_check",
    column: "hour",
    unit: "sec",
    keepDays: CHAIN_FILLS.keepDays,
    archive: false,
    what: "链上大额成交和成交流的对账（每小时一行）",
    prunedBy: "链上大额成交对账（每小时一次）",
  },
  {
    table: "order_gap_stats",
    column: "day",
    unit: "day",
    keepDays: GAP_KEEP_DAYS,
    archive: false,
    what: "成交间隔的每日计数（合单校准）",
    prunedBy: "聪明钱共识 + 策略跟单",
  },
  {
    table: "wallet_sync_pairs",
    column: "day",
    unit: "day",
    keepDays: WALLET_SYNC_RULES.keepDays,
    archive: false,
    what: "多钱包同步：几乎同时、同量出手的钱包对，按天按市场计数（合单校准）",
    prunedBy: "聪明钱共识 + 策略跟单",
  },
  {
    table: "order_fills",
    column: "ts",
    unit: "sec",
    keepDays: ORDER_FILLS_KEEP_DAYS,
    archive: false,
    what: "合单的成交明细（合单、链和事件一直留）",
    prunedBy: "大额成交告警（每天一次）",
  },
  {
    table: "order_messages",
    column: "created_at",
    unit: "sec",
    keepDays: ORDER_MESSAGES_KEEP_DAYS,
    archive: false,
    what: "合单消息在各出口的消息编号（原地编辑用）",
    prunedBy: "大额成交告警（每天一次）",
  },
  {
    table: "order_event_merges",
    column: "merged_at",
    unit: "sec",
    keepDays: ORDER_MESSAGES_KEEP_DAYS,
    archive: false,
    what: "同事件合并：哪条链的首发并进了哪条消息",
    prunedBy: "大额成交告警（每天一次）",
  },
  {
    table: "position_builds",
    column: "at",
    unit: "sec",
    keepDays: POSITION_BUILD_RULES.keepDays,
    archive: false,
    what: "被动建仓：两次持仓快照之间成本涨过 $1 万的仓位和看得到的吃单",
    prunedBy: "聪明钱持仓快照（每轮）",
  },
  {
    table: "order_rereads",
    column: "at",
    unit: "sec",
    keepDays: ORDER_FILLS_KEEP_DAYS,
    archive: false,
    what: "合单的点名补读记录（每张合单最多两次）",
    prunedBy: "大额成交告警（每天一次）",
  },
  {
    table: "order_counterparty_reads",
    column: "read_at",
    unit: "sec",
    keepDays: ORDER_FILLS_KEEP_DAYS,
    archive: false,
    what: "合单的对手盘读过没有（页面上点开时读一次）",
    prunedBy: "大额成交告警（每天一次）",
  },
  {
    table: "order_counterparties",
    column: "read_at",
    unit: "sec",
    keepDays: ORDER_FILLS_KEEP_DAYS,
    archive: false,
    what: "合单的对手盘（每个对手一行）",
    prunedBy: "大额成交告警（每天一次）",
  },
  {
    table: "probe_fills",
    column: "ts",
    unit: "sec",
    keepDays: ORDER_FILLS_KEEP_DAYS,
    archive: false,
    what: "试单雷达：首发合单之前 5 分钟以内的小额吃单",
    prunedBy: "大额成交告警（每天一次）",
  },
  {
    table: "big_win_sightings",
    column: "first_seen_at",
    unit: "sec",
    keepDays: BIG_WIN_KEEP_DAYS,
    archive: false,
    what: "大赢家出现记录",
    prunedBy: "大赢家出现记录（每次取榜）",
  },
  {
    table: "markout_crosscheck",
    column: "target_ts",
    unit: "sec",
    keepDays: MARKOUT_RULES.keepSec / DAY_SEC,
    archive: false,
    what: "markout 价格源核对的 v2 读数",
    prunedBy: "markout 价格源核对",
  },
  {
    table: "seen_trades",
    column: "ts",
    unit: "sec",
    keepDays: SEEN_KEEP_SEC / DAY_SEC,
    archive: false,
    what: "成交去重台账",
    prunedBy: "大额成交告警（每天一次）",
  },
  {
    table: "market_tilt_history",
    column: "ts",
    unit: "sec",
    keepDays: TILT_HISTORY_RETENTION_SEC / DAY_SEC,
    archive: false,
    what: "分歧快照",
    prunedBy: "聪明钱共识 + 策略跟单",
  },
  {
    table: "upstream_lag",
    column: "minute",
    unit: "sec",
    keepDays: LAG_KEEP_SEC / DAY_SEC,
    archive: false,
    what: "上游延迟曲线",
    prunedBy: "上游延迟曲线",
  },
  {
    table: "upstream_calls",
    column: "bucket",
    unit: "sec",
    keepDays: UPSTREAM_CALLS_KEEP_SEC / DAY_SEC,
    archive: false,
    what: "上游调用计量",
    prunedBy: "大额成交告警（每小时一次）",
  },
  {
    table: "series_market_5m",
    column: "ts",
    unit: "sec",
    keepDays: SERIES_5M_KEEP_DAYS,
    archive: false,
    what: "全市场快照的 5 分钟读数，卷进小时线之后才删",
    prunedBy: "行情快照",
  },
  {
    table: "series_sweep",
    column: "ts",
    unit: "sec",
    keepDays: SWEEP_LOG_KEEP_DAYS,
    archive: false,
    what: "行情快照每一轮的流水",
    prunedBy: "行情快照",
  },
  {
    table: "series_flow_hour",
    column: "ts",
    unit: "sec",
    keepDays: FLOW_KEEP_DAYS,
    archive: false,
    what: "大单资金流每个小时的流水，跟着小时桶一起清",
    prunedBy: "聪明钱共识 + 策略跟单",
  },
];

/**
 * 有意永久留着的表(下一轮脑暴 W12,2026-12-11):不清,也不该清。登记在这里,存储页才分得清
 * 「设计上就是永久」和「忘了登记保留期」。读数和别的表一样量,额外按近 7 天的增速推一年大约
 * 长多少;不判新旧。拆单聚合的合单、链、事件、盘口、全小单结果和参数快照都是:三层战绩、
 * Gate B、看到消息时跟单、全小单战绩和推送效果复盘按单读全部历史,量级是每天几百到几千行。
 * 和 RETENTION_RULES 互斥(测试守着)。
 */
export interface PermanentTable {
  table: string;
  /** 存的是什么,一句话。 */
  what: string;
  /** 为什么不清:谁读全部历史。 */
  why: string;
}

export const PERMANENT_TABLES: readonly PermanentTable[] = [
  {
    table: "orders",
    what: "合单：同一钱包、同一结果、同一方向、间隔不超过合并间隔的成交并成的一张单",
    why: "三层战绩、Gate B、看到消息时跟单按单读全部历史",
  },
  {
    table: "order_chains",
    what: "合单的跟进链：同一钱包、同一代币、同一方向的首发、加单和卖出",
    why: "钱包页「出手记录」和战绩按链归属，链的根要一直在",
  },
  {
    table: "order_events",
    what: "合单事件：开单、收单、加码、撤退、翻向（推送、Webhook、/api/orders 读它）",
    why: "/api/orders 和事件流按编号翻页，旧编号要能回放",
  },
  {
    table: "order_quotes",
    what: "合单推送那一刻读到的盘口（现价段、延迟出口的定稿）",
    why: "推送效果复盘按它算看到消息时的追价，补不回来",
  },
  {
    table: "order_outcomes",
    what: "全小单合单的结算结果",
    why: "全小单战绩卡读全部历史；收单那一刻是不是全小单事后补不回来",
  },
  {
    table: "order_params",
    what: "合单触发条件的快照，按内容的哈希去重",
    why: "每张单记着按哪套参数合的；只有几十行",
  },
  {
    table: "weekly_reports",
    what: "每周一冻结的上一周周报成绩单（下一轮脑暴 W15）",
    why: "公开页 /weekly/<日期> 是固定地址，发出去的链接要一直打得开；一周一行",
  },
  {
    table: "index_daily",
    what: "四个指数每天定稿的一行（Y27）：聪明钱买入占比、鲸鱼净流入、结算清零额、新钱包押冷门数，全站和品类",
    why: "指数页、嵌入卡和数据接口给的是全部历史，定稿后不改；一个指数一天几行",
  },
  {
    table: "event_recaps",
    what: "大事件的复盘页（Y28）：最后一个市场结算满 24 小时后定稿一次的全部内容",
    why: "/recap/<事件> 是永久链接，定稿后不改；一周几行",
  },
  {
    table: "billing_api_grants",
    what: "买到的 API 套餐（Y30）：谁、哪个套餐、从哪天到哪天、来自哪笔付款，退款时标撤销",
    why: "账单记录，和会员授予一样不删；一笔付款一行",
  },
  {
    table: "partners",
    what: "合作方（Y32）：哪把 key、名字、它自己的下单链接参数、备注",
    why: "管理页手填的配置，一个合作方一行，不随时间增长",
  },
  {
    table: "switch_log",
    what: "开关改动记录：哪个开关、从什么改成什么、什么时候、谁改的（Y2）",
    why: "开关总表的「上次改动」和事后对账要读；只在有人翻开关时才多一行",
  },
  {
    table: "perps_instruments",
    what: "永续每个品种的最新行情（一个品种一行，每分钟覆盖）",
    why: "行数等于品种数，不随时间增长",
  },
  {
    table: "perps_stats_day",
    what: "永续全站每天的成交额、未平仓、手续费",
    why: "一天一行，长期走势要全部历史",
  },
  {
    table: "settle_risk",
    what: "结算风险分：范围内每个市场最新的档位和原因（一个市场一行，每 30 分钟覆盖）",
    why: "行数不超过范围（未平仓量前 500），不随时间增长",
  },
  {
    table: "saved_screens",
    what: "用户在机会榜上保存的筛选（预设和筛选条）",
    why: "每人最多 10 条，账户删掉时一起删，不随时间增长",
  },
  {
    table: "user_wallets",
    what: "用户在「我的持仓」里贴的钱包地址",
    why: "每人最多 3 个，账户删掉时一起删，不随时间增长",
  },
  {
    table: "position_exit_rules",
    what: "用户的「聪明钱减仓」提醒设置",
    why: "一人一条，账户删掉时一起删，不随时间增长",
  },
  {
    table: "perps_funding_rules",
    what: "用户的永续「资金费率提醒」设置",
    why: "一人一条，账户删掉时一起删，不随时间增长",
  },
  {
    table: "perps_whale_rules",
    what: "用户的永续「大户动作提醒」设置",
    why: "一人一条，账户删掉时一起删，不随时间增长",
  },
  {
    table: "perps_liq_rules",
    what: "用户的永续「爆仓提醒」设置（Z7）",
    why: "一人一条，账户删掉时一起删，不随时间增长",
  },
  {
    table: "ladder_alert_rules",
    what: "用户的「阶梯倒挂提醒」设置（T35）",
    why: "一人一条，账户删掉时一起删，不随时间增长",
  },
  {
    table: "new_market_alert_rules",
    what: "用户的「新盘首批大单」提醒设置（T36）",
    why: "一人一条，账户删掉时一起删，不随时间增长",
  },
  {
    table: "holder_comment_events",
    what: "gamma 事件 slug → 数字 id 的缓存和每个事件上次读评论的时刻（T37）",
    why: "一个事件一行，只记未平仓量前 50 的市场所在的事件，增长很慢",
  },
  {
    table: "holder_comment_alert_rules",
    what: "用户的「持仓者发言」提醒设置（T37）",
    why: "一人一条，账户删掉时一起删，不随时间增长",
  },
  {
    table: "user_wallet_groups",
    what: "用户自建的钱包分组（T40）",
    why: "每人最多 5 组，账户删掉时一起删，不随时间增长",
  },
  {
    table: "user_wallet_group_members",
    what: "钱包分组里的钱包（T40）",
    why: "每组最多 50 个，分组删掉时一起删，不随时间增长",
  },
  {
    table: "rewards_latest",
    what: "每个有流动性奖励（≥ $1/天）的市场现在的奖励条件（一个市场一行，每 30 分钟覆盖，Z3）",
    why: "行数不超过有奖励的市场数（12-18 是 7 千多），奖励结束的连着两轮没出现就删，不随时间增长",
  },
  {
    table: "page_visits",
    what: "每一页每天被打开几次（R14）：只有日期、哪一种页面和次数，不记是谁",
    why: "六十来种页面，一天最多六十来行；页面合并前后要能对比",
  },
  {
    table: "whale_stories",
    what: "每日鲸鱼故事（R17）：一天一行，公开了的是 /story/<日期> 的永久链接",
    why: "一天最多一行，一行几 KB",
  },
];

/** 年龄列里的值 → unix 秒:'YYYY-MM-DD' 取那天 0 点(UTC);认不出来给 null。 */
export function oldestToSec(
  value: unknown,
  unit: RetentionRule["unit"],
): number | null {
  if (value == null) return null;
  if (unit === "day") {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      return null;
    }
    const sec = dayStartSec(value);
    return Number.isFinite(sec) ? sec : null;
  }
  const n = Number(value);
  return Number.isFinite(n) ? Math.floor(n) : null;
}

// ---------------------------------------------------------------- 测量

/** 一张表这一次量到的。 */
export interface TableMeasure {
  /** 表名;建表语句本身那棵树记作 sqlite_schema。 */
  name: string;
  /** COUNT(*);量这张表出错时 null。 */
  rows: number | null;
  /** 表本身连同它所有索引占的字节;出错时 null。 */
  bytes: number | null;
  /** 其中索引占的字节;出错时 null。 */
  indexBytes: number | null;
  /** 登记了保留期的表:年龄列里最老的值(unix 秒);空表、没登记的表 null。 */
  oldestSec: number | null;
  /** 量这张表的时刻。 */
  measuredAt: number;
}

export interface StorageTotals {
  pageSize: number;
  pageCount: number;
  /** 空闲页:删掉的行留下、还没还给磁盘的页(VACUUM 才会缩文件)。 */
  freelistCount: number;
  /** 磁盘上主库文件的大小(WAL 里还没写回的页不在里面);内存库 null。 */
  fileBytes: number | null;
  /** WAL 文件的大小;没有这个文件记 0,内存库 null。 */
  walBytes: number | null;
  /** 备份目录里的每日快照(lib/dbBackup.ts,留 7 份)。 */
  backupCount: number;
  backupBytes: number;
  /** 库所在那块盘还剩多少、一共多少;拿不到 null。 */
  diskFreeBytes: number | null;
  diskTotalBytes: number | null;
}

export interface Measurement {
  tables: TableMeasure[];
  totals: StorageTotals;
  /** 几张表没量到,第一条错误。 */
  failed: number;
  firstError: string | null;
}

export interface MeasureDeps {
  nowSec?: () => number;
  /** 两张表之间让出事件循环;默认 setImmediate。 */
  pause?: () => Promise<void>;
  /** 备份目录;默认是库文件旁边的 backups/(lib/dbBackup.ts)。null = 不看。 */
  backupDir?: string | null;
}

const quoteIdent = (name: string): string => `"${name.replace(/"/g, '""')}"`;
const yieldToLoop = (): Promise<void> =>
  new Promise((resolve) => setImmediate(resolve));
const errText = (e: unknown): string =>
  e instanceof Error ? e.message : String(e);
const fileSize = (p: string): number | null => {
  try {
    return fs.statSync(p).size;
  } catch {
    return null;
  }
};

/**
 * 量一遍:每张表 COUNT(*),dbstat 量表和它的每个索引(按名字一棵树一棵树地量,不扫别的),
 * 登记了保留期的表再取一次最老一行。一张表出错只记在这张表上,不影响别的表;dbstat 用不了
 * (编译时没带)这种整体出错直接抛。
 */
export async function measureStorage(
  db: DB,
  deps: MeasureDeps = {},
): Promise<Measurement> {
  const clock = deps.nowSec ?? (() => Math.floor(Date.now() / 1000));
  const pause = deps.pause ?? yieldToLoop;
  const pageBytes = db.prepare(
    "SELECT pgsize FROM dbstat WHERE name = ? AND aggregate = TRUE",
  );
  const objects = db
    .prepare(
      `SELECT type, name, tbl_name AS tbl FROM sqlite_master
        WHERE type IN ('table', 'index') AND rootpage > 0
        ORDER BY name`,
    )
    .all() as { type: "table" | "index"; name: string; tbl: string }[];
  const indexesOf = new Map<string, string[]>();
  for (const o of objects) {
    if (o.type !== "index") continue;
    indexesOf.set(o.tbl, [...(indexesOf.get(o.tbl) ?? []), o.name]);
  }
  // sqlite_schema(建表语句本身那棵树)不在 sqlite_master 里,单独记一行:各行加上空闲页,
  // 正好是整库的页数。
  const names = [
    "sqlite_schema",
    ...objects.filter((o) => o.type === "table").map((o) => o.name),
  ];
  const rules = new Map(RETENTION_RULES.map((r) => [r.table, r]));
  const sizeOf = (btree: string): number =>
    (pageBytes.get(btree) as { pgsize: number } | undefined)?.pgsize ?? 0;

  const tables: TableMeasure[] = [];
  let failed = 0;
  let firstError: string | null = null;
  for (const name of names) {
    const measuredAt = clock();
    try {
      const own = sizeOf(name);
      const indexBytes = (indexesOf.get(name) ?? []).reduce(
        (sum, index) => sum + sizeOf(index),
        0,
      );
      const rows = (
        db.prepare(`SELECT COUNT(*) AS n FROM ${quoteIdent(name)}`).get() as {
          n: number;
        }
      ).n;
      const rule = rules.get(name);
      const oldestSec = rule
        ? oldestToSec(
            (
              db
                .prepare(
                  `SELECT MIN(${quoteIdent(rule.column)}) AS v FROM ${quoteIdent(name)}`,
                )
                .get() as { v: unknown }
            ).v,
            rule.unit,
          )
        : null;
      tables.push({
        name,
        rows,
        bytes: own + indexBytes,
        indexBytes,
        oldestSec,
        measuredAt,
      });
    } catch (e) {
      failed++;
      firstError ??= `${name}: ${errText(e)}`;
      tables.push({
        name,
        rows: null,
        bytes: null,
        indexBytes: null,
        oldestSec: null,
        measuredAt,
      });
    }
    await pause();
  }

  const file = db.name && db.name !== ":memory:" ? path.resolve(db.name) : null;
  const backupDir =
    deps.backupDir === undefined
      ? file
        ? deriveBackupDir(file)
        : null
      : deps.backupDir;
  let backupCount = 0;
  let backupBytes = 0;
  if (backupDir) {
    for (const f of listSnapshots(backupDir)) {
      const size = fileSize(path.join(backupDir, f));
      if (size == null) continue;
      backupCount++;
      backupBytes += size;
    }
  }
  let diskFreeBytes: number | null = null;
  let diskTotalBytes: number | null = null;
  if (file) {
    try {
      const s = fs.statfsSync(path.dirname(file));
      diskFreeBytes = Number(s.bavail) * Number(s.bsize);
      diskTotalBytes = Number(s.blocks) * Number(s.bsize);
    } catch {
      // 拿不到就不报:台账的主体是逐表的读数。
    }
  }
  return {
    tables,
    totals: {
      pageSize: Number(db.pragma("page_size", { simple: true })),
      pageCount: Number(db.pragma("page_count", { simple: true })),
      freelistCount: Number(db.pragma("freelist_count", { simple: true })),
      fileBytes: file ? fileSize(file) : null,
      walBytes: file ? (fileSize(`${file}-wal`) ?? 0) : null,
      backupCount,
      backupBytes,
      diskFreeBytes,
      diskTotalBytes,
    },
    failed,
    firstError,
  };
}

export interface StorageRunSummary {
  day: string;
  tables: number;
  failed: number;
  firstError: string | null;
  ms: number;
  dbBytes: number;
  usedBytes: number;
}

/** 这个 UTC 日量过了没有:一次点查。引擎每小时拿它问「要不要起子进程去量」。 */
export function measuredToday(db: DB, nowSec: number): boolean {
  return (
    db
      .prepare("SELECT 1 FROM storage_ledger_runs WHERE day = ?")
      .get(utcDay(nowSec)) !== undefined
  );
}

/**
 * 每个 UTC 日量一次:今天还没量就量,存进台账,顺手删掉 90 天以前的。量过了给 null。
 * 整体出错(dbstat 用不了)直接抛、不记这一天,下一轮再试。
 *
 * 线上由 scripts/measure-storage.ts 在子进程里调(lib/storageLedgerRun.ts):COUNT(*) 和
 * dbstat 都要把整棵树走一遍,better-sqlite3 是同步的,一张几百 MB 的表在主进程里量会把
 * 告警循环和所有页面一起卡住几秒。
 */
export async function maybeMeasureStorage(
  db: DB,
  deps: MeasureDeps = {},
): Promise<StorageRunSummary | null> {
  const clock = deps.nowSec ?? (() => Math.floor(Date.now() / 1000));
  const startedAt = clock();
  const day = utcDay(startedAt);
  if (measuredToday(db, startedAt)) {
    return null;
  }
  const t0 = Date.now();
  const m = await measureStorage(db, { ...deps, nowSec: clock });
  const ms = Date.now() - t0;
  const finishedAt = clock();
  const t = m.totals;
  const insertTable = db.prepare(
    `INSERT INTO storage_ledger (day, name, row_count, bytes, index_bytes, oldest_sec, measured_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  );
  db.transaction(() => {
    // 同一天量第二次(两个进程开着同一个库)整天替换:删掉的表不该留在当天的读数里。
    db.prepare("DELETE FROM storage_ledger WHERE day = ?").run(day);
    for (const r of m.tables) {
      insertTable.run(
        day,
        r.name,
        r.rows,
        r.bytes,
        r.indexBytes,
        r.oldestSec,
        r.measuredAt,
      );
    }
    db.prepare(
      `INSERT OR REPLACE INTO storage_ledger_runs
         (day, started_at, finished_at, ms, page_size, page_count, freelist_count, file_bytes,
          wal_bytes, backup_count, backup_bytes, disk_free_bytes, disk_total_bytes, tables,
          failed, first_error)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      day,
      startedAt,
      finishedAt,
      ms,
      t.pageSize,
      t.pageCount,
      t.freelistCount,
      t.fileBytes,
      t.walBytes,
      t.backupCount,
      t.backupBytes,
      t.diskFreeBytes,
      t.diskTotalBytes,
      m.tables.length,
      m.failed,
      m.firstError,
    );
    const cut = shiftDay(day, -LEDGER_KEEP_DAYS);
    db.prepare("DELETE FROM storage_ledger WHERE day < ?").run(cut);
    db.prepare("DELETE FROM storage_ledger_runs WHERE day < ?").run(cut);
  })();
  const dbBytes = t.pageCount * t.pageSize;
  return {
    day,
    tables: m.tables.length,
    failed: m.failed,
    firstError: m.firstError,
    ms,
    dbBytes,
    usedBytes: dbBytes - t.freelistCount * t.pageSize,
  };
}

// ---------------------------------------------------------------- 报告

/** 某一天的那次测量,连同算好的几个总数。 */
export interface StorageRun {
  day: string;
  startedAt: number;
  finishedAt: number;
  ms: number;
  /** 量了几张表(含 sqlite_schema),几张没量到。 */
  tables: number;
  failed: number;
  firstError: string | null;
  pageSize: number;
  /** 库的逻辑大小:页数 × 页大小(含 WAL 里已提交、还没写回主文件的页)。 */
  dbBytes: number;
  /** 空闲页占的字节。 */
  freeBytes: number;
  /** dbBytes − freeBytes:表和索引真正占着的。 */
  usedBytes: number;
  fileBytes: number | null;
  walBytes: number | null;
  backupCount: number;
  backupBytes: number;
  diskFreeBytes: number | null;
  diskTotalBytes: number | null;
}

/** 整库和哪一天比、长了多少。 */
export interface StorageGrowth {
  baseDay: string;
  /** 两次测量相隔的天数(按开始测量的时刻,带小数)。 */
  days: number;
  usedBytes: number;
  dbBytes: number;
}

export interface TableLine {
  name: string;
  rows: number | null;
  bytes: number | null;
  indexBytes: number | null;
  /** 占全部表体积(不含空闲页)的比例。 */
  share: number | null;
  /**
   * 和增速基准那天比的变化。那天还没有这张表按 0 算;两边有一边没量到、或台账还不够比,null。
   */
  rowsDelta: number | null;
  bytesDelta: number | null;
  /** 登记过的保留期;没登记 null。 */
  keepDays: number | null;
  archive: boolean;
  /** 登记成有意永久的表(PERMANENT_TABLES,W12)。 */
  permanent: boolean;
  /** SQLite 自己的表(sqlite_schema、sqlite_sequence、sqlite_stat*)。 */
  internal: boolean;
}

export type RetentionVerdict =
  | "unmeasured"
  | "empty"
  | "filling"
  | "full"
  | "overdue";

export interface RetentionLine {
  table: string;
  what: string;
  prunedBy: string;
  keepDays: number;
  archive: boolean;
  rows: number | null;
  bytes: number | null;
  oldestSec: number | null;
  /** 测量那一刻,最老一行有几天(带小数)。 */
  ageDays: number | null;
  verdict: RetentionVerdict;
  /**
   * 还在攒的表(攒了至少一天):按开始到现在的平均日增,攒满保留期时大约多大。还在攒的
   * 表一行都还没清过,所以「现在的体积 ÷ 攒了几天」就是它每天进来多少。
   */
  projectedBytes: number | null;
  /** 超出保留期几天(只在 overdue 时有)。 */
  overdueDays: number | null;
}

/** 有意永久的表这一次的读数(W12)。 */
export interface PermanentLine {
  table: string;
  what: string;
  why: string;
  /** 这一次没量到(或者库里没有这张表)是 null。 */
  rows: number | null;
  bytes: number | null;
  /** 和增速基准那天比的变化,同 TableLine。 */
  bytesDelta: number | null;
  rowsDelta: number | null;
  /** 按这段增速推一年大约长多少字节;台账还不够比、或者增速不到一天是 null。 */
  yearBytes: number | null;
}

export interface StorageReport {
  nowSec: number;
  /** 最近一次测量;一次都还没量过 null。 */
  run: StorageRun | null;
  /** 最近一次测量比 STALE_AFTER_SEC 还旧。 */
  stale: boolean;
  /** 台账里有几天的测量。 */
  days: number;
  growth: StorageGrowth | null;
  /** 最近一次测量的每张表,按体积从大到小。 */
  tables: TableLine[];
  /** 登记了保留期的表,登记顺序(存档表在前)。 */
  retention: RetentionLine[];
  /** 登记成有意永久的表,登记顺序(W12)。 */
  permanent: PermanentLine[];
}

interface RunRow {
  day: string;
  started_at: number;
  finished_at: number;
  ms: number;
  page_size: number;
  page_count: number;
  freelist_count: number;
  file_bytes: number | null;
  wal_bytes: number | null;
  backup_count: number;
  backup_bytes: number;
  disk_free_bytes: number | null;
  disk_total_bytes: number | null;
  tables: number;
  failed: number;
  first_error: string | null;
}

interface LedgerRow {
  name: string;
  row_count: number | null;
  bytes: number | null;
  index_bytes: number | null;
  oldest_sec: number | null;
  measured_at: number;
}

function toRun(r: RunRow): StorageRun {
  const dbBytes = r.page_count * r.page_size;
  const freeBytes = r.freelist_count * r.page_size;
  return {
    day: r.day,
    startedAt: r.started_at,
    finishedAt: r.finished_at,
    ms: r.ms,
    tables: r.tables,
    failed: r.failed,
    firstError: r.first_error,
    pageSize: r.page_size,
    dbBytes,
    freeBytes,
    usedBytes: dbBytes - freeBytes,
    fileBytes: r.file_bytes,
    walBytes: r.wal_bytes,
    backupCount: r.backup_count,
    backupBytes: r.backup_bytes,
    diskFreeBytes: r.disk_free_bytes,
    diskTotalBytes: r.disk_total_bytes,
  };
}

/**
 * 增速的基准:最近一次测量往前至少 7 天里最近的那次;台账还不满 7 天就拿最早的那次
 * (报告上写「近 N 天」)。和最近一次隔不到 12 小时的不算,宁可不给增速。
 */
export function pickGrowthBase<T extends { day: string; started_at: number }>(
  runsNewestFirst: readonly T[],
): T | null {
  const latest = runsNewestFirst[0];
  if (!latest || runsNewestFirst.length < 2) return null;
  const target = shiftDay(latest.day, -GROWTH_WINDOW_DAYS);
  const base =
    runsNewestFirst.find((r) => r.day <= target) ??
    runsNewestFirst[runsNewestFirst.length - 1];
  return latest.started_at - base.started_at >= MIN_GROWTH_SPAN_SEC
    ? base
    : null;
}

/** 一张登记了保留期的表在最近一次测量里的样子。 */
export function retentionLine(
  rule: RetentionRule,
  row: LedgerRow | undefined,
): RetentionLine {
  const head = {
    table: rule.table,
    what: rule.what,
    prunedBy: rule.prunedBy,
    keepDays: rule.keepDays,
    archive: rule.archive,
  };
  const blank = {
    oldestSec: null,
    ageDays: null,
    projectedBytes: null,
    overdueDays: null,
  };
  if (!row || row.row_count == null) {
    return {
      ...head,
      ...blank,
      rows: null,
      bytes: row?.bytes ?? null,
      verdict: "unmeasured",
    };
  }
  if (row.row_count === 0 || row.oldest_sec == null) {
    return {
      ...head,
      ...blank,
      rows: row.row_count,
      bytes: row.bytes,
      verdict: "empty",
    };
  }
  const ageDays = Math.max(0, (row.measured_at - row.oldest_sec) / DAY_SEC);
  const verdict: RetentionVerdict =
    ageDays > rule.keepDays + RETENTION_GRACE_DAYS
      ? "overdue"
      : ageDays >= rule.keepDays * FULL_RATIO
        ? "full"
        : "filling";
  return {
    ...head,
    rows: row.row_count,
    bytes: row.bytes,
    oldestSec: row.oldest_sec,
    ageDays,
    verdict,
    projectedBytes:
      verdict === "filling" && ageDays >= 1 && row.bytes != null
        ? Math.round((row.bytes * rule.keepDays) / ageDays)
        : null,
    overdueDays: verdict === "overdue" ? ageDays - rule.keepDays : null,
  };
}

/** /manage「健康度」页的存储台账(/api/admin/storage)。全是本地读。 */
export function loadStorageReport(db: DB, nowSec: number): StorageReport {
  const runs = db
    .prepare("SELECT * FROM storage_ledger_runs ORDER BY day DESC")
    .all() as RunRow[];
  const latest = runs[0];
  if (!latest) {
    return {
      nowSec,
      run: null,
      stale: false,
      days: 0,
      growth: null,
      tables: [],
      retention: RETENTION_RULES.map((rule) => retentionLine(rule, undefined)),
      permanent: PERMANENT_TABLES.map((p) => permanentLine(p, undefined, null)),
    };
  }
  const rowsOf = (day: string): LedgerRow[] =>
    db
      .prepare(
        `SELECT name, row_count, bytes, index_bytes, oldest_sec, measured_at
           FROM storage_ledger WHERE day = ?`,
      )
      .all(day) as LedgerRow[];

  const run = toRun(latest);
  const baseRow = pickGrowthBase(runs);
  const base = baseRow ? toRun(baseRow) : null;
  const growth: StorageGrowth | null = base
    ? {
        baseDay: base.day,
        days: (run.startedAt - base.startedAt) / DAY_SEC,
        usedBytes: run.usedBytes - base.usedBytes,
        dbBytes: run.dbBytes - base.dbBytes,
      }
    : null;

  const current = rowsOf(run.day);
  const before = base
    ? new Map(rowsOf(base.day).map((r) => [r.name, r]))
    : null;
  const rules = new Map(RETENTION_RULES.map((r) => [r.table, r]));
  const permanentNames = new Set(PERMANENT_TABLES.map((p) => p.table));
  const totalBytes = current.reduce((sum, r) => sum + (r.bytes ?? 0), 0);
  const delta = (
    now: number | null,
    then: LedgerRow | undefined,
    pick: (r: LedgerRow) => number | null,
  ): number | null => {
    if (before == null || now == null) return null;
    if (then == null) return now; // 那天还没有这张表
    const prev = pick(then);
    return prev == null ? null : now - prev;
  };
  const tables: TableLine[] = current
    .map((r) => {
      const then = before?.get(r.name);
      const rule = rules.get(r.name);
      return {
        name: r.name,
        rows: r.row_count,
        bytes: r.bytes,
        indexBytes: r.index_bytes,
        share:
          r.bytes == null || totalBytes === 0 ? null : r.bytes / totalBytes,
        rowsDelta: delta(r.row_count, then, (x) => x.row_count),
        bytesDelta: delta(r.bytes, then, (x) => x.bytes),
        keepDays: rule?.keepDays ?? null,
        archive: rule?.archive ?? false,
        permanent: permanentNames.has(r.name),
        internal: r.name.startsWith("sqlite_"),
      };
    })
    .sort(
      (a, b) =>
        (b.bytes ?? -1) - (a.bytes ?? -1) || a.name.localeCompare(b.name),
    );
  const byName = new Map(current.map((r) => [r.name, r]));
  return {
    nowSec,
    run,
    stale: nowSec - run.finishedAt > STALE_AFTER_SEC,
    days: runs.length,
    growth,
    tables,
    retention: RETENTION_RULES.map((rule) =>
      retentionLine(rule, byName.get(rule.table)),
    ),
    permanent: PERMANENT_TABLES.map((p) => {
      const line = tables.find((t) => t.name === p.table);
      return permanentLine(p, line, growth);
    }),
  };
}

/** 一张有意永久的表的读数行(W12)。纯函数。 */
export function permanentLine(
  p: PermanentTable,
  t: Pick<TableLine, "rows" | "bytes" | "rowsDelta" | "bytesDelta"> | undefined,
  growth: Pick<StorageGrowth, "days"> | null,
): PermanentLine {
  const bytesDelta = t?.bytesDelta ?? null;
  return {
    table: p.table,
    what: p.what,
    why: p.why,
    rows: t?.rows ?? null,
    bytes: t?.bytes ?? null,
    rowsDelta: t?.rowsDelta ?? null,
    bytesDelta,
    yearBytes:
      bytesDelta != null && growth != null && growth.days >= 1
        ? Math.round((Math.max(0, bytesDelta) / growth.days) * 365)
        : null,
  };
}

/** 引擎日志的一行。 */
export function runLogLine(s: StorageRunSummary): string {
  const mb = (n: number) => `${(n / 1024 / 1024).toFixed(1)} MB`;
  return (
    `[storage] ${s.day}: ${s.tables} tables · ${mb(s.usedBytes)} used of ${mb(s.dbBytes)} · ${s.ms} ms` +
    (s.failed > 0 ? ` · ${s.failed} failed (${s.firstError})` : "")
  );
}

// ---------------------------------------------------------------- 磁盘余量通知

const gb = (n: number): string => {
  const v = n / 1024 / 1024 / 1024;
  return v >= 10 ? `${Math.round(v)} GB` : `${v.toFixed(1)} GB`;
};
const mbOrGb = (n: number): string =>
  n >= 1024 * 1024 * 1024 ? gb(n) : `${Math.round(n / 1024 / 1024)} MB`;

/** 运维通知的正文:余量、库和备份各占多少、近几天每天长多少。 */
export function diskAlertText(report: StorageReport): string | null {
  const run = report.run;
  if (!run || !diskLow(run)) return null;
  const ratio = diskFreeRatio(run) as number;
  const lines = [
    `⚠️ 磁盘余量不足两成：剩 ${gb(run.diskFreeBytes as number)}，共 ${gb(run.diskTotalBytes as number)}（${Math.round(ratio * 100)}%）`,
    `数据库 ${mbOrGb(run.dbBytes)}，每日备份 ${run.backupCount} 份共 ${mbOrGb(run.backupBytes)}（和库在同一块盘上）`,
  ];
  const g = report.growth;
  if (g && g.days > 0) {
    const perDay = g.usedBytes / g.days;
    lines.push(
      `近 ${g.days >= 2 ? Math.round(g.days) : g.days.toFixed(1)} 天库里平均每天${perDay >= 0 ? "长" : "减"} ${mbOrGb(Math.abs(perDay))}`,
    );
  }
  lines.push(`${run.day} 量的。哪张表在长，看 /manage 健康度页的存储台账。`);
  return lines.join("\n");
}

/**
 * 最近一次测量的磁盘余量低于两成,而且这次测量还没通知过:推一条运维通知。一次测量只推
 * 一条(测量一天一次),余量回到两成以上就不再推。没有运维通知出口(send 为空)时不记
 * 「已通知」,以后配上了还会推。只读本地表。
 */
export async function maybeDiskAlert(
  db: DB,
  send: ((text: string) => unknown) | null | undefined,
  nowSec: number,
): Promise<boolean> {
  if (!send) return false;
  const report = loadStorageReport(db, nowSec);
  const text = diskAlertText(report);
  if (!text || !report.run) return false;
  const last = db
    .prepare("SELECT value FROM config WHERE key = ?")
    .get(DISK_ALERT_DAY_KEY) as { value: string | null } | undefined;
  if (last?.value === report.run.day) return false;
  await send(text);
  db.prepare("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)").run(
    DISK_ALERT_DAY_KEY,
    report.run.day,
  );
  return true;
}
