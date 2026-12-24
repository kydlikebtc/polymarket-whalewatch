// Bare specifier on purpose (same as lib/dbBackup.ts): the webpack fallback can't resolve
// the "node:" scheme in the instrumentation bundle.
import { spawn } from "child_process";
import { parseConfig } from "../lib/config";
import { publicUrlMissingInProduction } from "../lib/siteDefaults";
import { openDb, type DB } from "../lib/db";
import { getLargeTrades, getTradesWindowDeep, getWalletTrades } from "../lib/polymarket";
import { maybePruneSeen, seenKeySet } from "../lib/seen";
import { pruneLoginCodes } from "../lib/linkCodes";
import { pruneSessions } from "../lib/sessions";
import { expirePlans } from "../lib/users";
import { reconcileBillingMemberships } from "../lib/billing";
import { runDiscordCycle } from "../lib/discordDelivery";
import { runNotificationsCycle } from "../lib/notificationDelivery";
import { prunePersistedWindows } from "../lib/marketWindowStore";
import { runCohortCycle } from "../lib/cohortBirth";
import { dedupKey } from "../lib/trades";
import { sendMessage } from "../lib/telegram";
import {
  makeKindSender,
  makeOrderSender,
  markSendResult,
  migrateEnvTargets,
  resolveTargets,
  type TgKind,
} from "../lib/tgTargets";
import { getWalletAges } from "../lib/walletAge";
import { getWalletStats } from "../lib/walletStats";
import { getAlertConditions } from "../lib/alertConditions";
import { runAlertCycle } from "../lib/alertEngine";
import {
  getAllSmartTags,
  getSmartTags,
  isSeedInFlight,
  maybeDailySeed,
} from "../lib/smartWallets";
import { LEADERBOARD_CATEGORIES } from "../lib/leaderboard";
import { getMarketMeta } from "../lib/gamma";
import { runConsensusCycle } from "../lib/consensus";
import { runAccumCycle, type BuildAccumCandidate } from "../lib/accumAlerts";
import { detectBuildAccumCandidates } from "../lib/orders/buildAccum";
import { accumMetaReader, runAccumOutcomeCycle } from "../lib/accumOutcomes";
import { flowLogLine, runFlowBuckets } from "../lib/flowBuckets";
import { runGapStats } from "../lib/orders/gapStats";
import { runWalletSync } from "../lib/orders/walletSync";
import {
  alertSmartTags,
  noteAbilityTrades,
  runAbilityPass,
  settleAbilityBets,
} from "../lib/abilityList";
import { fetchAbilityPositions } from "../lib/abilityPositions";
import { maybeApiSale } from "../lib/apiSale";
import { maybeRetireStrategies } from "../lib/strategyRetire";
import { maybeDailyStory, settleStories } from "../lib/story";
import { renderSegmentMessage, runSegmentPass } from "../lib/segmentPass";
import { getOrderEngineConfig, markPushAlertIds, orderPushLive } from "../lib/orders/config";
import { OrderEngine } from "../lib/orders/engine";
import { rereadVia } from "../lib/orders/reread";
import { roundBeats, runAlertRound } from "../lib/orders/alertRound";
import { OrderDelivery } from "../lib/orders/delivery";
import { OrderQuoteReader } from "../lib/orders/quotes";
import { NoticePrices } from "../lib/orders/personal";
import { runOrderOutcomeCycle } from "../lib/orders/outcomes";
import { maybePruneOrderFills, maybePruneOrderMessages } from "../lib/orders/store";
import {
  backfillEvidenceMarketContext,
  collectFirehoseEvidence,
} from "../lib/discovery";
import { maybeDailyDiscovery } from "../lib/admission";
import { stampWinnerLeads } from "../lib/winnerLeads";
import { runFollowCycle, type FollowCycleResult } from "../lib/follow";
import { maybeComputeSkillPool } from "../lib/skillPool";
import { fetchAskBook, fetchBook } from "../lib/orderBook";
import {
  createPriceReaders,
  fetchPriceAt,
} from "../lib/priceHistory";
import { runExitSimBackfill } from "../lib/exitCounterfactual";
import {
  MARKET_DAILY_MAX_DEPTH,
  runMarketDailyCycle,
  SMALL_MIN_USD,
} from "../lib/marketDaily";
import { createUpdownRunner } from "../lib/updown/loop";
import { LoopTimer } from "../lib/loopTimer";
import { createNewMarketsRunner } from "../lib/newMarkets";
import {
  newMarketAlertLogLine,
  recordNewMarketAlertRun,
  runNewMarketAlertPass,
} from "../lib/newMarketAlerts";
import { createSportsScoresRunner } from "../lib/sportsScores";
import { aiExplainAvailable, runAiExplainPass } from "../lib/aiExplain";
import {
  HC_STEP_SEC,
  holderCommentsLogLine,
  holderCommentsNeedsWarn,
  runHolderCommentsPass,
} from "../lib/holderComments";
import {
  holderCommentAlertLogLine,
  recordHolderCommentAlertRun,
  runHolderCommentAlertPass,
} from "../lib/holderCommentAlerts";
import { maybeSnapshotSmartPositions } from "../lib/smartPositions";
import { cheapLogLine, maybeRunCheapPass } from "../lib/cheapPositions";
import { runComboPass } from "../lib/comboFills";
import { runOiSnapshot } from "../lib/oiSnapshot";
import {
  runHoldingsValidation,
  VALIDATION_EVERY_MIN,
} from "../lib/holdingsValidation";
import { runSettlementWatch } from "../lib/holdingsSettlement";
import { refreshBigWinSightings } from "../lib/bigWinSightings";
import {
  CROSSCHECK_RULES,
  runSettlementCrosscheck,
} from "../lib/settlementCrosscheck";
import { MARKOUT_RULES, runMarkoutCrosscheck } from "../lib/markoutCrosscheck";
import { maybeDiskAlert } from "../lib/storageLedger";
import { createStorageMeasurer } from "../lib/storageLedgerRun";
import {
  fillSweepCategories,
  runMarketSweep,
  sweepLogLine,
  SWEEP_STEP_SEC,
} from "../lib/marketSnapshot";
import { marketAlertLogLine, runMarketAlerts } from "../lib/marketAlerts";
import { recordGlobalSeries } from "../lib/seriesGlobal";
import { hourlyOiLogLine, runHourlyOi } from "../lib/seriesOi";
import {
  hourOf as seriesHourOf,
  rollupLogLine,
  runSeriesRollup,
} from "../lib/seriesRollup";
import {
  runWipeoutPass,
  WIPEOUT_STEP_SEC,
  wipeoutHourLine,
  wipeoutWarnLine,
} from "../lib/settleWipeout";
import { YIELD_STEP_SEC } from "../lib/yieldRules";
import {
  ladderAlertLogLine,
  recordLadderAlertRun,
  runLadderAlertPass,
} from "../lib/ladderAlerts";
import { runYieldPass, yieldLogLine, yieldNeedsWarn } from "../lib/yieldSweep";
import {
  createKalshiCatalog,
  KALSHI_STEP_SEC,
  kalshiLogLine,
  kalshiNeedsWarn,
  runKalshiPass,
} from "../lib/kalshiSweep";
import {
  BOARDS_STEP_SEC,
  boardsLogLine,
  boardsNeedWarn,
  runBoardsPass,
} from "../lib/officialBoards";
import {
  REWARDS_STEP_SEC,
  rewardsLogLine,
  rewardsNeedWarn,
  runRewardsPass,
} from "../lib/rewards";
import {
  rewardsBooksLogLine,
  rewardsBooksNeedWarn,
  runRewardsBooks,
} from "../lib/rewardsBooks";
import {
  CLARIFY_STEP_SEC,
  clarifyLogLine,
  clarifyNeedsWarn,
  runClarifyPass,
} from "../lib/clarifications";
import {
  MM_INV_STEP_SEC,
  mmInventoryLogLine,
  mmInventoryNeedsWarn,
  runMmInventoryPass,
} from "../lib/mmInventory";
import {
  ENTITY_CHAIN,
  entityChainLogLine,
  runEntityChainPass,
} from "../lib/sameEntityChain";
import { maybeRunWalletFollowPass } from "../lib/walletFollow";
import {
  FollowVerdictPass,
  getVerdictPush,
  pruneFollowVerdicts,
  settleFollowVerdicts,
} from "../lib/followVerdict";
import {
  getSettleRiskPublic,
  pruneSettleRisk,
  readSettleRisk,
  runSettleRisk,
  SETTLE_RISK_STEP_SEC,
  settleRiskLogLine,
} from "../lib/settleRisk";
import {
  FUNDING_STEP_SEC,
  perpsFundingLogLine,
  recordFundingRun,
  runPerpsFundingPass,
} from "../lib/perps/funding";
import {
  EXIT_STEP_SEC,
  positionExitLogLine,
  recordExitRun,
  runPositionExitPass,
} from "../lib/myPositions";
import { SETTLE_TICK_MIN } from "../lib/holdingsRules";
import { COMBO_POLL_SEC } from "../lib/comboRules";
import { withSendHealth, wrapSendWithHealth } from "../lib/telegramHealth";
import {
  createBackfillState,
  runOutcomeBackfillCycle,
} from "../lib/outcomeBackfill";
import {
  beat,
  getEngineStart,
  getHeartbeats,
  markEngineStart,
  maybeDailySelfCheck,
} from "../lib/heartbeat";
import { maybeAutoSwitch } from "../lib/autoSwitch";
import {
  maybeGateDaily,
  readGateDaily,
  renderGateSection,
} from "../lib/gateDaily";
import { maybeUpstreamAlarm } from "../lib/upstreamAlarm";
import { maybeRunSignalHealth } from "../lib/signalHealth";
import { maybeFlushUpstreamMeter } from "../lib/upstreamMeter";
import { maybeFlushPositionMeta } from "../lib/positionMeta";
import { maybeChainFillCheck } from "../lib/chainFills";
import { refreshReferralParams } from "../lib/referral";
import { maybePruneAlertLatency } from "../lib/alertLatency";
import { maybePruneApiUsage } from "../lib/apiUsage";
import {
  isPerpsCollectOn,
  PERPS_POSITIONS_SEC,
  PERPS_TICK_SEC,
  PerpsCollector,
  perpsLogLine,
  readPerpsRun,
} from "../lib/perps/loop";
import {
  PERPS_TRADES_STEP_SEC,
  perpsTradesLogLine,
} from "../lib/perps/trades";
import {
  perpsWhaleLogLine,
  recordWhaleRun,
  runPerpsWhalePass,
} from "../lib/perps/whaleAlerts";
import {
  perpsLiqLogLine,
  recordLiqRun,
  runPerpsLiqPass,
} from "../lib/perps/liqAlerts";
import {
  checkDueCloses,
  falseCheckLogLine,
  sampleCloses,
} from "../lib/perps/falseCheck";
import { portfolioBudget } from "../lib/perps/portfolioBudget";
import { recordUpstreamLag } from "../lib/upstreamLag";
import { readUpstreamStatus } from "../lib/upstreamStatus";
import { runTgContentCycle } from "../lib/tgContent";
import { freezeWeeklyReports } from "../lib/weeklyArchive";
import { freezeIndices, freezeLogLine } from "../lib/indices";
import { freezeRecaps } from "../lib/eventRecap";
import { createBackupState, maybeDailyBackup } from "../lib/dbBackup";
import { evaluateHealth } from "../lib/health";
import { runDeliveryCycle, type DeliveryChannel } from "../lib/signalDelivery";
import { maybeDailySignalDigest } from "../lib/signalDigest";
import {
  listActiveWebhooks,
  makeWebhookChannel,
  webhookWantsType,
} from "../lib/webhookDelivery";
import { runBusWebhookCycle } from "../lib/busWebhook";
import { runBotCycle, type BotUpdate } from "../lib/botCommands";
import { countOwnerlessKeys, migrateKeysToDevUsers } from "../lib/apiKeys";
import { buildMarketCard, resolveMarketInput } from "../lib/marketCard";
import { createXClient } from "../lib/xPublisher";
import { markPosted, resolveXCreds } from "../lib/xAccounts";
import { getXKindSwitches } from "../lib/xSettings";
import { getXBroadcastParams } from "../lib/xParams";
import { getXTemplates } from "../lib/xTemplates";
import { projectBusSignals } from "../lib/signalBus";
import { runXBroadcastCycle } from "../lib/xBroadcast";
import { runPregameCycle } from "../lib/xPregame";
import { runSettledCycle } from "../lib/xSettled";
import { runScorecardCycle } from "../lib/xScorecard";
import { maybeWeeklyPost } from "../lib/xWeekly";
import { runPulseCycle } from "../lib/xPulse";
import { maybeRecapPost } from "../lib/xRecap";

// Guarded singleton PER PROCESS: instrumentation may call this more than once
// within a runtime, and the flag makes repeat calls no-ops. It does NOT guard
// across processes — running the Next app AND `npm run worker` concurrently
// gives two engines on the same db. Alert rows stay deduped (unique
// (type, dedup_key) index + INSERT OR IGNORE) and Telegram pushes are
// claim-locked (claim-then-send in runAlertCycle / runConsensusCycle), so the
// two-process setup no longer double-pushes — only consensus TTL reminders can
// still rarely overlap; prefer running one or the other regardless.
let started = false;

// 事件复盘定稿多久看一次(Y28,T18)。
const RECAP_CHECK_GAP_MS = 10 * 60_000;
let lastRecapCheckAt = 0;

const SECONDS_PER_DAY = 86400;

// Startup backfill cap: on restart we resume from the last seen trade, but
// never further back than this — a long-dead engine must not replay hours of
// history (the single /trades page wouldn't reach much deeper anyway).
const BACKFILL_CAP_SEC = 30 * 60;

// Startup connectivity ping (opt-in via TELEGRAM_STARTUP_PING, default off):
// same "monitor online" idea as scripts/test-telegram, pushed through the
// health-wrapped send so a failed ping immediately lands in the telegramHealth
// counters. Fire-and-forget — must never delay the first poll cycle.
export const STARTUP_PING_HTML =
  "🟢 Polymarket 监控已上线 · Telegram 推送通道连通性验证";

export function maybeStartupPing(
  send: ((html: string) => Promise<void>) | undefined,
  enabled: boolean,
): void {
  if (!send || !enabled) return;
  send(STARTUP_PING_HTML).then(
    () => console.log("[engine] startup ping sent — Telegram channel OK"),
    (e) =>
      console.error(
        "[engine] startup ping FAILED — check TELEGRAM_BOT_TOKEN / TELEGRAM_CHANNEL_ID / bot channel permission:",
        e,
      ),
  );
}

// Startup replay boundary. Resume from the newest seen_trades.ts so a restart/
// deploy gap is backfilled instead of becoming a permanent blind window;
// clamped to [now - capSec, now] (cap long outages, ignore future ts from
// clock skew). A cold db (no seen rows) starts at "now" — no historical storm.
export function computeMinTimestamp(
  maxSeenTs: number | null,
  nowSec: number,
  capSec: number,
): number {
  if (maxSeenTs == null) return nowSec;
  return Math.min(nowSec, Math.max(maxSeenTs, nowSec - capSec));
}

/**
 * Start the continuously-running alert engine.
 *
 * - Writes to the SAME SQLite file the dashboard reads (openDb default
 *   `data.sqlite`, overridable via DASH_DB so engine + dashboard always agree).
 * - Telegram is OPTIONAL: push only when both creds are set (telegramEnabled);
 *   otherwise matches are still recorded to the `alerts` table.
 * - minTimestamp resumes from MAX(seen_trades.ts) capped at BACKFILL_CAP_SEC
 *   (see computeMinTimestamp): restart gaps are backfilled, deep history and
 *   cold-db starts are not replayed.
 * - Reads conditions fresh from the `config` table every cycle, so dashboard
 *   edits take effect on the next poll.
 */
/**
 * follow 轮的 engine 级摘要行。全零轮静默(null)—— 5 分钟一轮,无事不刷屏。
 * 但 sigReconciled>0 的「纯对账轮」不再静默:结算回填被吞(SQLITE_BUSY/磁盘)
 * 后由对账补齐,这个计数持续非零是回填路径在坏的唯一信号,此前只藏在
 * `[follow] cycle done` 里靠 grep 才看得到。运营页同一读数见
 * lib/adminOverview.ts ops.settlementReconcile。
 */
/**
 * engine 级的一行跟单周期汇总。全零轮返回 null(静默);opened / settled /
 * sigReconciled 任一非零照旧开口;stuck(市场已终局却结算不了)或 metaMissing
 * (gamma 查不到 meta)非零同样开口 —— 2026-09-28 之前这两种状态在 engine 级
 * 完全不可见。组合盘存量不在这两个数里(它们是永久状态,[follow] 侧每小时一行)。
 */
export function followCycleSummary(r: FollowCycleResult): string | null {
  if (
    r.opened === 0 &&
    r.settled === 0 &&
    r.sigReconciled === 0 &&
    r.stuck === 0 &&
    r.metaMissing === 0
  )
    return null;
  let line = `[engine] follow cycle: opened ${r.opened}, settled ${r.settled}, sigReconciled ${r.sigReconciled}`;
  if (r.sigReconciled > 0) {
    line +=
      " (结算回填漏网已由对账补齐;持续非零 = 回填路径在坏,查 [follow] 日志的「对账补齐 / 对账写入失败」)";
  }
  // 结算滞留(2026-09-28 cs2-eye-k271):市场已终局却结算不了的仓、以及 gamma
  // 查不到 meta 的仓,此前在 engine 级完全不可见。非零就开口,细节在同轮的
  // [follow] 结算滞留 / meta 缺失 两行,逐仓核查用 scripts/settle-audit.ts。
  if (r.stuck > 0 || r.metaMissing > 0) {
    line +=
      `, stuck ${r.stuck}, metaMissing ${r.metaMissing}` +
      " (结算滞留:closed 市场仍 open 的仓 / gamma 查不到 meta 的仓,见同轮 [follow] 结算滞留 / meta 缺失 行;npx tsx scripts/settle-audit.ts 逐仓核查)";
  }
  return line;
}

export function startAlertEngine(): void {
  if (process.env.WHALEWATCH_ENGINE_ENABLED === "0") return;
  if (started) return;
  started = true;

  const cfg = parseConfig(process.env);
  if (publicUrlMissingInProduction(process.env)) {
    console.warn(
      `[config] PUBLIC_URL is not set: links in pushes, share images and the sitemap point at ${cfg.publicUrl}. ` +
        "Set PUBLIC_URL to this site's https origin in .env.",
    );
  }
  const dbPath = process.env.DASH_DB || "data.sqlite";
  const db: DB = openDb(dbPath);
  // 推荐参数（Y26）：启动先读一次，之后每轮开头按 60 秒节流重读，推送里的 Polymarket 链接跟着带上。
  refreshReferralParams(db, { force: true });
  // Membership and new delivery channels have their own loops. Slow provider
  // requests must never hold the collection, Telegram or webhook polling cycle.
  async function membershipLoop() {
    try { reconcileBillingMemberships(db); }
    catch { console.error("[membership] reconciliation failed; inspect billing audit"); }
    setTimeout(membershipLoop, 30_000);
  }
  // 有延迟的 Discord 路由的合单卡片（拆单聚合 S16）渲染之前读 CLOB 的盘口：这个循环自己一个读取器
  // （每轮最多 8 次，同一个代币 30 秒内复用），只在有卡片到期时读。
  const discordQuotes = new OrderQuoteReader((asset, timeoutMs) => fetchBook(asset, timeoutMs));
  // 跟单结论(Y21 T9/T10,lib/followVerdict.ts):自己一个盘口读取器(每轮 8 次,30 秒复用)。下面的结论循环
  // 每 15 秒一轮用它;推送开关(verdict_push)开着时,提醒循环在推送前也用它给买入组下结论,共用同一份预算。
  // 结算风险分(T12)公开开关开着时,高风险市场的结论判「别追」;关着时不看风险。
  const verdictPass = new FollowVerdictPass(
    db,
    new OrderQuoteReader((asset, timeoutMs) => fetchBook(asset, timeoutMs)),
    {
      risk: (c) =>
        getSettleRiskPublic(db) ? (readSettleRisk(db, c.conditionId)?.tier ?? null) : null,
    },
  );
  async function discordLoop() {
    try { await runDiscordCycle(db, { quotes: discordQuotes }); }
    catch { console.error("[discord] cycle failed; inspect Discord delivery status"); }
    setTimeout(discordLoop, 5_000);
  }
  // 个人规则的最大追价(拆单聚合 S22):通知循环自己一个盘口读取器(每轮最多 8 次,同一个代币 30 秒内复用,
  // 1.5 秒超时),只在有规则设了最大追价、别的条件都匹配时才读;同一个事件只判一次。
  const notifyPrices = new NoticePrices(new OrderQuoteReader((asset, timeoutMs) => fetchBook(asset, timeoutMs)));
  async function notificationsLoop() {
    try { await runNotificationsCycle(db, { prices: notifyPrices }); }
    catch { console.error("[notifications] cycle failed; inspect delivery status"); }
    setTimeout(notificationsLoop, 30_000);
  }
  setTimeout(membershipLoop, 1_000);
  setTimeout(discordLoop, 10_000);
  setTimeout(notificationsLoop, 50_000);
  // TG 投递目标:全部是库行。env 的 TELEGRAM_BOT_TOKEN/CHANNEL_ID 在启动时
  // **一次性迁成真实行**(幂等),之后 resolveTargets 不再看 env ——
  // 旧的「库里没行才回退 env」语义在多租户下会反转成事故:第一个用户注册
  // 插入一行,现网两条频道当场静默停推。详见 lib/tgTargets.migrateEnvTargets。
  try {
    const migrated = migrateEnvTargets(
      db,
      {
        botToken: cfg.telegramBotToken,
        alertChatId: cfg.telegramChannelId,
        signalChatId: cfg.telegramSignalChannelId,
        publicDelayMin: cfg.signalPublicDelayMin,
      },
      Math.floor(Date.now() / 1000),
    );
    if (migrated > 0) {
      console.log(`[engine] 已把 ${migrated} 条 env TG 通道迁成库行`);
    }
  } catch (e) {
    console.error("[engine] TG env 通道迁移失败:", e);
  }
  // 存量 api_keys 认主(2026-09-15 批次 3,幂等):一个 key 一个同名 dev 用户。
  // 同样挂在启动而不是手工脚本 —— 否则会留下「代码已部署但迁移没跑」的窗口,
  // 那期间所有存量 key 在 /api/me/keys 与运营列表里都是无主状态。
  try {
    const moved = migrateKeysToDevUsers(db, Math.floor(Date.now() / 1000));
    if (moved > 0) {
      console.log(`[engine] 已把 ${moved} 把存量 API key 收编到 dev 用户名下`);
    }
    // 断言留在运行时:迁移没跑干净是静默的,必须当场可见。
    const left = countOwnerlessKeys(db);
    if (left > 0) {
      console.error(`[engine] ⚠️ 仍有 ${left} 把无主 API key —— 迁移未跑干净`);
    }
  } catch (e) {
    console.error("[engine] API key 认主迁移失败:", e);
  }
  // 按类型建 sender:每类只发给勾选了它的目标,一个频道挂了不拖累其他。
  // 每次调用重新解析,所以后台改完开关下一条消息就生效,无需重启。
  // undefined = 当前没有目标要这一类 → 调用方整段跳过(沿用既有的
  // `send?: ...` 可选语义)。
  const kindSender = (kind: TgKind) => {
    const raw = makeKindSender(db, kind);
    // Health-instrumented:连续失败计数落 config 表(/api/alerts →
    // alerts 页红条),超阈值推一条自诊断。错误原样 rethrow,claim 回滚 /
    // 毒帖语义不变 —— 见 lib/telegramHealth。
    return raw ? wrapSendWithHealth(db, raw) : undefined;
  };
  // 大单与共识分别走自己的类型:以前两者共用一个 send,后台无法只关其一。
  const sendLarge = kindSender("large");
  const sendConsensus = kindSender("consensus");
  // 同批出生(2026-08-28):默认关,运营者在投递目标勾选后下一轮生效。
  const sendCohort = kindSender("cohort");
  // 拆单累计过档(2026-11-05,第二轮 U12):研究读数,默认关,同一条纪律。
  const sendAccum = kindSender("accumulation");
  // 内容引擎三类(2026-09-07):日榜 / 每日战报 / 周报。此前只有 X 一个出口,
  // 而那条管道实测触达 0.17% —— 最值得读的内容进的是最差的渠道。全部默认关。
  const sendPulseContent = kindSender("pulse");
  const sendScorecardContent = kindSender("scorecard");
  const sendWeeklyContent = kindSender("weekly");
  // 每日聪明钱动向(2026-11-04,第二轮 N2):研究读数,不是信号;默认关。
  const sendMovesContent = kindSender("moves");
  // 全站总览(2026-11-12,G29,每 4 小时一条):行情读数,不是信号;默认关。
  const sendOverviewContent = kindSender("overview");
  // 运维通知(日报自检 / 断更 / 熔断通报 / 存证摘要 / 启动 ping)。
  const sendOps = kindSender("ops");
  // Backfill window: resume from the last seen trade (bounded by the cap) so a
  // restart/deploy gap no longer permanently swallows the trades that landed
  // during the downtime. The pre-window backlog is seeded as seen by the first
  // runAlertCycle, so the window only ever replays forward.
  const nowStartSec = Math.floor(Date.now() / 1000);
  const maxSeenTs = (
    db.prepare("SELECT MAX(ts) AS ts FROM seen_trades").get() as {
      ts: number | null;
    }
  ).ts;
  const minTimestamp = computeMinTimestamp(
    maxSeenTs,
    nowStartSec,
    BACKFILL_CAP_SEC,
  );
  console.log(
    `[engine] backfill window ${((nowStartSec - minTimestamp) / 60).toFixed(1)} min` +
      ` (maxSeenTs=${maxSeenTs ?? "none — cold db"}, minTimestamp=${minTimestamp}, cap=${BACKFILL_CAP_SEC / 60}min)`,
  );

  // walletAge.getWalletAges returns firstActivityTs (unix sec) | null per
  // wallet, with FAILED lookups ABSENT from the map. The engine needs ageDays,
  // so convert here; absent wallets stay absent (Object.entries skips them) so
  // runAlertCycle can defer those trades instead of dropping them for good.
  const getAges = async (
    wallets: string[],
  ): Promise<Record<string, number | null>> => {
    const firstTsByWallet = await getWalletAges(db, wallets);
    const now = Math.floor(Date.now() / 1000);
    const out: Record<string, number | null> = {};
    for (const [w, firstTs] of Object.entries(firstTsByWallet)) {
      out[w] =
        typeof firstTs === "number" ? (now - firstTs) / SECONDS_PER_DAY : null;
    }
    return out;
  };

  // Fetch at a SAFE floor, not the raw configured minUsd: the Data API's
  // server-side filterAmount is fast when matches are DENSE (low threshold) but
  // the origin times out (~5.75s → 408) when they're SPARSE (high threshold,
  // scanning deep history to fill a page). So we fetch at min(minUsd, SAFE_FLOOR)
  // — a superset of any higher configured minUsd — and let runAlertCycle apply
  // the exact (higher) minUsd in memory. The floor never EXCEEDS minUsd, so a
  // low-threshold config (e.g. $500) still sees its trades.
  const SAFE_FLOOR = 10_000;
  // Steady-state page size, downshifted from the old single 1000-row page: on
  // a 4s cadence the page is overwhelmingly already-seen rows, so 250 cuts
  // ~75% of the per-cycle bandwidth/parse cost. A genuinely hot cycle (a full
  // page of entirely-unseen in-window rows) tops up with offset pages back to
  // the old 1000-row depth instead of silently dropping the overflow.
  const POLL_PAGE_LIMIT = 250;
  const POLL_MAX_PAGES = 4; // 4 × 250 = the previous single-page depth
  // 合单引擎（拆单聚合 S10）：骑在这条循环上，和逐笔规则共用每一轮的那一次抓取
  // （lib/orders/alertRound.ts）。进程启动时它开着，回看起点往前放 maxSpanSec：重启丢了内存里的
  // 候选会话，靠第一轮重新吃这段成交补回合计（早于起算时刻的只计入合计，不触发）；逐笔规则照旧
  // 把这段当回补窗口之前的旧账标成已见，不会提醒。关着启动时抓取和改动前完全一样。点名补读（S15）：
  // 新落库的合单在触发和收单时按钱包、时间窗再读一次 /v2/trades（连挂单的一次、只要吃单的一次），
  // 每轮最多开始 6 次，读在后台、之后一轮落库；开关是配置里的 rereadOnFire。
  const orderEngine = new OrderEngine({
    db,
    getSmart: (wallets) => alertSmartTags(db, wallets, getSmartTags),
    getAges,
    getMarketMeta: (conditionIds) => getMarketMeta(db, conditionIds),
    rereadTrades: rereadVia(getWalletTrades),
  });
  // 合单推送（拆单聚合 S11）的 Telegram 投递：推送开着时引擎写正式模式的事件，这里每轮发根消息、
  // 原地编辑（lib/orders/delivery.ts）。发送器每轮重新取（目标在管理页改完下一轮生效）；发送记
  // 推送健康，自诊断走大额那一类的发送器。限速器的状态跨轮保留，所以只建一个。现价段（S13）读
  // CLOB 的盘口（每轮最多 8 次，同一个代币 30 秒内复用），只在合单推送开着、有消息要发时读。名单外
  // 钱包的战绩（S14）：首发发出去时库里没有的钱包在后台用 getWalletStats 查（一次一个，每 5 分钟最多
  // 20 个），结果写回 wallet_stats，查到后补到消息上。
  const orderDelivery = new OrderDelivery({
    db,
    sender: () => makeOrderSender(db),
    wrapPost: (run) =>
      withSendHealth(db, run, async (html) => {
        await makeKindSender(db, "large")?.(html);
      }),
    getSmart: (wallets) => alertSmartTags(db, wallets, getSmartTags),
    getMarketMeta: (conditionIds) => getMarketMeta(db, conditionIds),
    getAges,
    publicUrl: cfg.publicUrl,
    getBook: (asset, timeoutMs) => fetchBook(asset, timeoutMs),
    lookupWalletStats: async (wallet) =>
      (await getWalletStats(db, [wallet]))[wallet.toLowerCase()] != null,
  });
  const orderCfgAtStart = getOrderEngineConfig(db);
  const orderLookbackSec = orderCfgAtStart.enabled
    ? orderCfgAtStart.maxSpanSec
    : 0;
  let orderEngineStartedOnce = false;
  // The floor is computed per cycle (conditions and the order engine's config
  // are read fresh each cycle), so fetchTrades takes it as an argument rather
  // than closing over a startup value.
  const fetchTrades = (floorUsd: number) =>
    getLargeTrades(floorUsd, POLL_PAGE_LIMIT, {
      // Stop paginating at the startup backfill boundary — deeper rows are
      // pre-window backlog runAlertCycle would drop anyway (with the order
      // engine on at startup, maxSpanSec further back: see above).
      sinceSec: minTimestamp - orderLookbackSec,
      maxPages: POLL_MAX_PAGES,
      // Batched seen probe, one indexed IN(...) query per full page (the
      // all-time feed always fills page 0, so this runs ~once per cycle —
      // sub-ms): once a page touches already-processed trades, deeper pages
      // are old news and the top-up stops.
      hasSeenAny: (rows) =>
        seenKeySet(
          db,
          rows.map((t) => dedupKey(t)),
        ).size > 0,
    });

  console.log(
    `[engine] starting · db=${dbPath} · telegram=${
      cfg.telegramEnabled ? "on" : "off (records to SQLite only)"
    } · interval=${cfg.pollIntervalMs}ms`,
  );

  // Start marker for the health grace period: a loop that throws on EVERY
  // pass never writes a heartbeat row, so "rows we have are fresh" would rate
  // the worst failure as healthy. evaluateHealth compares this against the
  // per-loop thresholds to call an expected-but-absent loop stale.
  markEngineStart(db, nowStartSec);

  maybeStartupPing(sendOps, cfg.telegramStartupPing);

  async function loop() {
    try {
      refreshReferralParams(db);
      // Daily (UTC) smart-wallet seeding from the official leaderboards —
      // global boards plus the six category boards (channel ③: specialists
      // the global top-100 structurally misses). Fire and forget: seeding can
      // take a while (per-wallet /closed-positions enrichment) and must never
      // delay the 4s alert cycle.
      maybeDailySeed(db, { categories: [...LEADERBOARD_CATEGORIES] })
        ?.then((r) =>
          console.log(
            `[engine] smart-wallet seed: ${r.seeded} wallets (${r.enriched} enriched)`,
          ),
        )
        .catch((e) => console.error("[engine] smart-wallet seed failed", e));

      // Daily (UTC) discovery run: the early-winner settled-market sweep
      // (channel ②) followed by the admission gate that graduates recurrent,
      // quality-checked candidates into the pool. Same fire-and-forget
      // posture as seeding, but SERIALIZED behind it: both gates open on the
      // same UTC-midnight tick, and stacking the seed's enrichment fan-out
      // with the settled-market sweep would slam data-api's rate budget while
      // the 4s alert loop shares it. Discovery starts on the first tick after
      // the seed lands.
      if (!isSeedInFlight()) {
        maybeDailyDiscovery(db)
          ?.then((r) =>
            console.log(
              `[engine] discovery: ${r.scan.scanned} settled market(s) swept · ` +
                `${r.admission.admitted} admitted / ${r.admission.evaluated} evaluated`,
            ),
          )
          .catch((e) => console.error("[engine] discovery run failed", e))
          // 大赢家线索对一次池子(lib/winnerLeads):播种与准入是池子一天里变的
          // 时刻,两者都跑完了再对。纯本地一条 UPDATE,失败只打日志。
          .finally(() => {
            try {
              const n = stampWinnerLeads(db, Math.floor(Date.now() / 1000));
              if (n > 0) {
                console.log(`[engine] winner leads: ${n} now in the pool`);
              }
            } catch (e) {
              console.error("[engine] winner-lead pool check failed", e);
            }
          });
      }

      // Daily seen_trades retention prune (synchronous, day-gated, sub-ms on
      // the steady-state table): the dedup ledger otherwise grows without
      // bound and every seenKeySet IN(...) probe and startup MAX(ts) scan
      // pays for it. 7d retention dwarfs every fetch window (see
      // maybePruneSeen), so this can never resurrect a duplicate alert.
      maybePruneSeen(db);
      // 合单成交明细（order_fills）留 90 天，同一个每天一次的清理槽；合单、链和事件一直留。
      try {
        const removed = maybePruneOrderFills(db, Math.floor(Date.now() / 1000));
        if (removed != null && removed > 0) {
          console.log(`[orders] daily prune: removed ${removed} order fill(s) older than 90d`);
        }
      } catch (e) {
        console.error("[orders] order_fills prune failed:", e);
      }
      // 合单消息的编号（order_messages）留 30 天：跟进链最长 24 小时，过了就不会再编辑。
      try {
        const removed = maybePruneOrderMessages(db, Math.floor(Date.now() / 1000));
        if (removed != null && removed > 0) {
          console.log(`[orders] daily prune: removed ${removed} order message id(s) older than 30d`);
        }
      } catch (e) {
        console.error("[orders] order_messages prune failed:", e);
      }

      // 用户体系的两张短命表(2026-09-15)。挂在这里而不是新起一个循环:
      // 单容器单进程是部署硬约束,新增常驻逻辑一律做成既有循环的一部分。
      // 两者都只删「已经没用的行」(过期会话 / 过期或已消费的登录码),
      // 与上面的 seen 保留期同属一类清理;失败不该影响告警主链路,故吞掉。
      try {
        const nowSec = Math.floor(Date.now() / 1000);
        pruneSessions(db, nowSec);
        pruneLoginCodes(db, nowSec);
        // 档位到期(2026-09-17):到期行写回 free 并记台账。放在同一清理槽,
        // 不新增循环。每条到期都留一行日志 —— 「付了钱怎么突然收不到」这类
        // 工单,第一手证据就是它。
        for (const e of expirePlans(db, nowSec)) {
          console.log(
            `[engine] plan expired: user #${e.id} ${e.fromPlan} → free (until=${new Date(e.untilTs * 1000).toISOString()})`,
          );
        }
      } catch (e) {
        console.error("[engine] user-system prune failed:", e);
      }

      const conditions = getAlertConditions(db);
      const orderConfig = getOrderEngineConfig(db);
      // One fetch per cycle, handed to both the per-fill rule and the order
      // engine (lib/orders/alertRound.ts). Neither side's failure leaks into
      // the other: a throwing alert cycle still lets the engine finish with
      // what was fetched, and an engine error is only logged here.
      const round = await runAlertRound({
        engine: orderEngine,
        conditions,
        orderConfig,
        baseFloorUsd: Math.min(conditions.minUsd, SAFE_FLOOR),
        fetchTrades,
        runAlert: ({ fetchTrades: fetchOnce, onMatched, perFillPush }) =>
          runAlertCycle({
            db,
            fetchTrades: fetchOnce,
            conditions,
            getAges,
            // 能力名单的开关(R6,默认关)打开后按那份名单认聪明钱,关着时就是现在的池子。
            getSmart: (wallets) => alertSmartTags(db, wallets, getSmartTags),
            getMarketMeta: (conditionIds) => getMarketMeta(db, conditionIds),
            // 合单推送开着时逐笔规则只入库，Telegram 由下面的投递发（S11）。
            send: perFillPush ? sendLarge : undefined,
            minTimestamp,
            publicUrl: cfg.publicUrl,
            onMatched,
            // 结论进推送(T10):开关关着时不给,这一步不存在。
            verdicts: getVerdictPush(db) ? verdictPass : undefined,
          }),
        // 记下这一轮逐笔规则写的提醒行推没推（Discord 按它分逐笔事件和合单事件）。
        notePushMode: (live) =>
          markPushAlertIds(db, live, Math.floor(Date.now() / 1000)),
        nowSec: Math.floor(Date.now() / 1000),
        // 进程启动时就开着：起算时刻是逐笔规则的回补起点，回看 maxSpanSec；中途才打开的从
        // 打开那一刻算，不回看。
        startAt: () => {
          const first = !orderEngineStartedOnce && orderLookbackSec > 0;
          orderEngineStartedOnce = true;
          return first
            ? { startTs: minTimestamp, lookbackSec: orderLookbackSec }
            : { startTs: Math.floor(Date.now() / 1000), lookbackSec: 0 };
        },
        // 合单推送的投递：只读正式模式的事件，推送没开过时只是几次带索引的空查询。
        deliver: () =>
          orderDelivery.runRound({
            nowSec: Math.floor(Date.now() / 1000),
            // 推送关着时，名单外钱包的后台查询和静默编辑（S14）都停：排着的清掉。
            walletLookups: orderPushLive(orderConfig),
            minUsd: conditions.minUsd,
            editMinGapSec: orderConfig.editMinGapSec,
            quoteAfterSec: orderConfig.quoteAfterSec,
            staleRetention: orderConfig.staleRetention,
            // 同事件合并（S30）：默认关；关着时投递和改动之前一样。
            eventMerge: orderConfig.eventMerge,
          }),
      });
      // 合单引擎这一轮：出错只记日志；关着的轮次也打心跳（这一步跑完了，只是什么都不做），
      // 抓取失败、引擎没跑的那一轮不打（roundBeats）。
      if (round.orders.status === "error") {
        console.error("[orders] round error", round.orders.error);
      } else if (round.orders.status === "disabled" && round.orders.switched) {
        // 关掉引擎的那一轮收掉了正式链（推送开着时关的）：根消息接着改到定稿。
        const s = round.orders.switched;
        console.log(
          `[orders] engine switched off: ${s.ended} live chain(s) ended, ${s.closed} open order(s) closed`,
        );
      } else if (round.orders.status === "ok") {
        const r = round.orders.result;
        if (r.created > 0 || r.closed > 0 || r.anchored > 0 || r.switched > 0 || r.adds > 0 || r.exits > 0 || r.rereads > 0 || r.rereadsDone > 0) {
          console.log(
            `[orders] round: ${r.ingested} fill(s) in, ${r.created} order(s) written (${r.opened} new chain(s), ${r.flips} flip(s)), ${r.appended} appended, ${r.anchored} anchor(s), ${r.closed} closed, ${r.adds} add(s), ${r.exits} exit(s) (${r.closedOut} closed out), ${r.dropped} candidate(s) dropped, ${r.switched} chain(s) ended by the push switch; rereads ${r.rereads} started, ${r.rereadsDone} done (${r.rereadsFailed} failed), ${r.rereadFills} small fill(s) $${Math.round(r.rereadUsd)} counted, ${r.makerFills} maker fill(s) $${Math.round(r.makerUsd)} not counted, ${r.closeWaiting} close(s) waiting`,
          );
        }
      }
      if (round.delivery.status === "error") {
        console.error("[orders] delivery error", round.delivery.error);
      } else if (round.delivery.status === "ok" && (round.delivery.result.calls > 0 || round.delivery.result.quotes > 0 || round.delivery.result.lookups > 0)) {
        const d = round.delivery.result;
        console.log(
          `[orders] delivery: ${d.sent} sent, ${d.replies} repl${d.replies === 1 ? "y" : "ies"}, ${d.folded} folded, ${d.superseded} superseded, ${d.failed} failed, ${d.expired} expired, ${d.finals} final(s), ${d.edits} edit(s), ${d.refreshed} silent edit(s), ${d.calls} Telegram call(s), ${d.quotes} book read(s), ${d.lookups} wallet lookup(s)`,
        );
      }
      if (roundBeats(round).orders) beat(db, "orders");
      // 逐笔规则抛错的那一轮照旧往外抛，不打 alert 心跳（和改动前一样）。
      if (!round.alert.ok) throw round.alert.error;
      const fired = round.alert.fired;
      if (fired > 0) console.log(`[engine] cycle fired ${fired} alert(s)`);
      // Liveness: beat AFTER a successful cycle (a beat means "this loop
      // completed", not "this loop was scheduled"), then the day-gated
      // self-check digest — cheap config read per tick, same pattern as
      // maybeDailySeed above.
      beat(db, "alert");
      // 上游计量落盘搭最快的循环(内部节流 30s,自己吞异常)。挂在这里而不是
      // 单开循环:计量的对象就是这条循环打出去的绝大多数请求,它活着计量才
      // 有意义;它死了 /api/health 早就红了。
      maybeFlushUpstreamMeter(db);
      // 持仓行 metadata 比对(Y3)同样搭这条循环落盘(内部 60 秒节流,自己吞异常)。
      maybeFlushPositionMeta(db);
      // 链上大额成交对账(Y4):上一个整点小时过了 10 分钟还没读就在后台读一次(每小时 ≤ 10 次节点调用,
      // 同一时刻只有一个在飞,自己吞异常,不挡这条循环)。
      void maybeChainFillCheck(db);
      // 提醒延迟量测（Y25）：90 天以前的行一小时清一次。
      maybePruneAlertLatency(db);
      maybePruneApiUsage(db);
      // 开关与闸门的每日读数（Y1）：今天没算过就算一遍（同步，算完才往下走，所以紧接着的自检能读到
      // 今天的行），刚变成「可以开」的各发一条运维消息。
      maybeGateDaily(db, sendOps).catch((e) =>
        console.error("[gate-daily] failed", e),
      );
      // 开关自己开、自己关（R10，lib/autoSwitch.ts）：5 分钟看一次异常，每日读数连续 3 天达标的一天最多开一个；
      // 每次变动发一条运维消息。
      maybeAutoSwitch(db, sendOps).catch((e) =>
        console.error("[auto-switch] failed", e),
      );
      // 策略退役(R7,lib/strategyRetire.ts):一天判一次,结算满 200 笔没赢过预期的从推送里撤下。
      maybeRetireStrategies(db, sendOps).catch((e) =>
        console.error("[strategy-retire] failed", e),
      );
      // $29 档的开卖条件(R19,lib/apiSale.ts):一天看一次,三关都过的那天提醒运营者一次;开卖由他点。
      maybeApiSale(db, sendOps).catch((e) =>
        console.error("[api-sale] failed", e),
      );
      maybeDailySelfCheck(db, sendOps, undefined, {
        publicUrl: cfg.publicUrl,
        extra: () => renderGateSection(readGateDaily(db)),
      }).catch((e) => console.error("[heartbeat] self-check push failed", e));
    } catch (e) {
      console.error("[engine] cycle error", e);
    }
    setTimeout(loop, cfg.pollIntervalMs);
  }

  loop();

  // --- Smart-money consensus loop ---------------------------------------
  // Every 5 minutes: pull a 6h window at a $2k floor and alert when >=2
  // whitelist wallets have each net-bought >=$5k of the SAME outcome. Runs on
  // its own cadence because the window fetch (up to 20 pages) is far heavier
  // than the 4s tick; state-table dedup means only formations/escalations push.
  const CONSENSUS_INTERVAL_MS = 5 * 60_000;
  const CONSENSUS_WINDOW_SEC = 6 * 3600;
  const CONSENSUS_FLOOR_USD = 2000;
  // Set once the market snapshot loop (further down) has made its first
  // attempt in this process. The hourly flow buckets name markets by the
  // snapshot's dictionary ids and write a finished hour for good, so they wait
  // for it: this loop first runs at 30s, the snapshot at 70s, and on a fresh
  // deploy (or after a long stop) the dictionary would otherwise be empty (or
  // stale) for the hours that first cycle finalizes.
  let snapshotTried = false;

  async function consensusLoop() {
    try {
      // ONE deep window fetch per cycle, shared by consensus detection and
      // the firehose discovery pass — the discovery channels ride the fetch
      // the consensus loop was already paying for.
      // The moment the fetch starts: the window only sees fills before it
      // (pages are walked newest-first). The hourly flow buckets below use it
      // as their "now", however long the consumers ahead of them take.
      const windowAtSec = Math.floor(Date.now() / 1000);
      const win = await getTradesWindowDeep({
        minUsd: CONSENSUS_FLOOR_USD,
        sinceSec: windowAtSec - CONSENSUS_WINDOW_SEC,
      });
      const smart = getAllSmartTags(db);
      const fired = await runConsensusCycle({
        db,
        fetchWindow: async () => win,
        getSmart: () => smart,
        send: sendConsensus,
        // Coverage-log denominator: fetchWindow's effectiveSinceSec is
        // measured against this requested window.
        windowSec: CONSENSUS_WINDOW_SEC,
        publicUrl: cfg.publicUrl,
      });
      if (fired > 0) {
        console.log(`[engine] consensus cycle fired ${fired} alert(s)`);
      }
      // Channel ① (echo / splitter / insider) over the same window. Fire and
      // forget: a discovery failure must never disturb the consensus cadence.
      collectFirehoseEvidence(db, win.trades, smart).catch((e) =>
        console.error("[discovery] firehose collection failed", e),
      );
      // Consensus follow (paper) over the SAME window — it used to run its
      // own 5-minute loop with an identical getTradesWindowDeep, doubling the
      // deep-fetch load (2 sweeps × 20 pages, twice per 5 min) with a stagger
      // that drifted with cycle duration. Sharing the fetch halves the load,
      // pins follow to the exact rows consensus/firehose saw, and hands
      // `truncated` through so runFollowCycle can refuse to open positions on
      // an untrustworthy (shortened) window. Own try/catch: a follow failure
      // must never disturb the consensus cadence either.
      try {
        // 技能池每日快照(第五批):纯 SQL + 纯函数、零上游,每个 UTC 日 00:30
        // 后首轮算一次;失败只记日志 —— 技能档沿用旧快照,超 48h 自动停开。
        try {
          maybeComputeSkillPool(db);
        } catch (e) {
          console.warn("[engine] 技能池计算失败(技能档沿用旧快照):", e);
        }
        const followResult = await runFollowCycle({
          db,
          fetchWindow: async () => ({
            trades: win.trades,
            truncated: win.truncated,
          }),
          getSmart: () => smart,
          fetchPrice: (asset, tsSec) => fetchPriceAt(asset, tsSec),
          // 形成价:只取 ≤formationTs 的历史点(atOrBefore)防前视偏差 —— 形成后
          // 价格通常朝进场方向移动,取"之后的最近点"会系统性低估延迟成本。
          fetchFormationPrice: (asset, tsSec) =>
            fetchPriceAt(asset, tsSec, { atOrBefore: true }),
          // 执行层归因:开仓瞬间盘口快照模拟吃单(exec_*)。每轮新开仓通常
          // 0~5 笔,一仓一次 /book 请求,失败落 null 不阻塞开仓。
          fetchBook: (asset) => fetchAskBook(asset),
          getMeta: (cids) => getMarketMeta(db, cids),
        });
        // 全零轮静默;sigReconciled>0 的纯对账轮也要在 engine 级可见 —— 见
        // followCycleSummary 的函数头注释。
        const followLine = followCycleSummary(followResult);
        if (followLine) console.log(followLine);
      } catch (e) {
        console.error("[engine] follow cycle error", e);
      }
      // 同批出生检测(第五个深窗口消费者,2026-08-28):N 个几乎同时出生的
      // 新钱包同向进场。零新增上游 —— 成交用本轮已抓的 win.trades,年龄走
      // wallet_age 缓存裸读(缓存没有=不知道,绝不现场抓)。自带 try/catch:
      // 检测失败不得扰动共识节奏(follow 同款隔离)。
      try {
        const cohortFired = await runCohortCycle({
          db,
          trades: win.trades,
          send: sendCohort,
          publicUrl: cfg.publicUrl,
        });
        if (cohortFired > 0) {
          console.log(`[engine] cohort cycle fired ${cohortFired} alert(s)`);
        }
      } catch (e) {
        console.error("[engine] cohort cycle error", e);
      }
      // 拆单累计过档(第六个深窗口消费者,2026-11-05,第二轮 U12):同一钱包拆成多笔
      // 小于 $10k 的买入、留存成本过档就记一条(lib/accumAlerts),有目标要就推 TG。零新增
      // 上游 —— 成交用本轮已抓的 win.trades,钱包读数只读本地表。自带 try/catch:失败
      // 不得扰动共识节奏(与同批出生同款隔离)。
      try {
        // 建仓层并进拆单累计(2026-12-07,lib/orders/buildAccum.ts):合单引擎开着、buildAccum
        // 开着才读;关着时不传,拆单累计逐字节不变。读失败只丢这一部分,窗口里的照常判。
        let buildCandidates: BuildAccumCandidate[] | undefined;
        const oc = getOrderEngineConfig(db);
        if (oc.enabled && oc.buildAccum) {
          try {
            buildCandidates = detectBuildAccumCandidates(
              db,
              Math.floor(Date.now() / 1000),
              { windowSec: CONSENSUS_WINDOW_SEC },
            );
          } catch (e) {
            console.error("[engine] build accumulation read error", e);
          }
        }
        const accum = await runAccumCycle({
          db,
          trades: win.trades,
          buildCandidates,
          truncated: win.truncated,
          effectiveSinceSec: win.effectiveSinceSec,
          windowSec: CONSENSUS_WINDOW_SEC,
          floorUsd: CONSENSUS_FLOOR_USD,
          send: sendAccum,
          publicUrl: cfg.publicUrl,
        });
        if (accum.recorded > 0) {
          console.log(
            `[engine] accumulation: ${accum.candidates} group(s) over a tier · ${accum.recorded} new · ${accum.pushed} pushed` +
              (accum.overflow > 0 ? ` · ${accum.overflow} in the summary` : ""),
          );
        }
      } catch (e) {
        console.error("[engine] accumulation cycle error", e);
      }
      // 大单资金流的小时桶(第七个深窗口消费者,2026-11-10,Coinglass 方向第一期 ②):
      // 把窗口里的成交按 (小时, 市场, 档位) 汇总进 series_flow_1h(lib/flowBuckets)。
      // 零新增上游,只读本地表;每轮把窗口完整覆盖、还没定稿的小时整个重算。买卖有一边
      // 没抓到的窗口不写。只是研究读数,不进告警和信号。自带 try/catch:失败不得扰动
      // 共识节奏。日志只在定稿了一个小时的那一轮打(一小时一行)。启动后要等行情快照
      // 跑过第一轮(snapshotTried)才开始:市场用的是快照字典里的 id。
      if (snapshotTried) {
        try {
          const flowLine = flowLogLine(
            await runFlowBuckets({
              db,
              trades: win.trades,
              effectiveSinceSec: win.effectiveSinceSec,
              sideFailed: win.sideFailed,
              floorUsd: CONSENSUS_FLOOR_USD,
              windowAtSec,
              smart,
            }),
          );
          if (flowLine) console.log(flowLine);
        } catch (e) {
          console.error("[engine] flow buckets error", e);
        }
      }
      // 成交间隔的每日计数(第八个深窗口消费者,2026-12-03,拆单聚合 S7):同一钱包、同一结果、
      // 同一方向的相邻成交隔多久,各候选间隔下切出几张合单(lib/orders/gapStats)。零新增上游,
      // 只读本轮已抓的 win.trades;处理到哪里记在 config,写库时按它认领(两个引擎同库也不重复),
      // 每笔只算一次;买卖有一边没抓到的窗口跳过,窗口够不着的那段记成缺口。只给管理页「合单校准」
      // 定闸门 A,不进推送。自带 try/catch:失败不得扰动共识节奏。
      try {
        const gaps = runGapStats({
          db,
          trades: win.trades,
          windowAtSec,
          effectiveSinceSec: win.effectiveSinceSec,
          truncated: win.truncated,
          sideFailed: win.sideFailed,
          conditions: getAlertConditions(db),
        });
        if (gaps.missingSec > 0) {
          console.warn(
            `[engine] order gaps: ${gaps.missingSec}s not covered by the window — recorded as a gap`,
          );
        }
        if (gaps.claimedElsewhere) {
          console.log(
            "[engine] order gaps: this stretch was already counted by another engine process",
          );
        }
      } catch (e) {
        console.error("[engine] order gap stats error", e);
      }
      // 多钱包同步(第九个深窗口消费者,2026-12-05,拆单聚合 S34):同一代币、同一方向、两个钱包相隔
      // ≤ 2 秒、金额相差 ≤ 10% 的两笔记一对(lib/orders/walletSync)。零新增上游,处理到哪里记在 config,
      // 写库时认领,每笔只算一次。研究读数,只给管理页。自带 try/catch:失败不得扰动共识节奏。
      try {
        const sync = runWalletSync({
          db,
          trades: win.trades,
          windowAtSec,
          effectiveSinceSec: win.effectiveSinceSec,
          sideFailed: win.sideFailed,
        });
        if (sync.claimedElsewhere) {
          console.log(
            "[engine] wallet sync: this stretch was already counted by another engine process",
          );
        }
      } catch (e) {
        console.error("[engine] wallet sync error", e);
      }
      // 能力名单(第十个深窗口消费者,2026-12-24,R6,lib/abilityList.ts):$2,000 以上的买入记进候选,
      // 两份名单上的钱包再记并排。零新增上游,处理到哪里记在 config,写库时认领。自带 try/catch:失败
      // 不得扰动共识节奏。
      try {
        noteAbilityTrades({
          db,
          trades: win.trades,
          windowAtSec,
          effectiveSinceSec: win.effectiveSinceSec,
          sideFailed: win.sideFailed,
        });
      } catch (e) {
        console.error("[engine] ability note error", e);
      }
      // 市场深度卡的窗口存档清理。存档表**不受内存 LRU 约束** —— 内存工作集
      // 封顶 200 个市场,但库里每个被访问过的市场都会留一行,不清就随访问过的
      // 市场数无限涨。超过 24h 的行整个窗口都已滚出下界,读回来也是骗人。
      // 由引擎做而非请求侧:清理是运维动作,不该让某个倒霉的用户请求付这笔钱。
      try {
        const dropped = prunePersistedWindows(
          db,
          Math.floor(Date.now() / 1000),
        );
        if (dropped > 0) {
          console.log(
            `[marketWindow] pruned ${dropped} stale window archive(s)`,
          );
        }
      } catch (e) {
        console.error("[marketWindow] prune failed", e);
      }

      // 统一信号总线:把本轮刚落库的告警/新入池成员投影进 bus_signals。
      // 纯本地读写(有测试钉死无网络),失败不得扰动共识节奏。
      try {
        projectBusSignals(db, Math.floor(Date.now() / 1000));
      } catch (e) {
        console.error("[signalBus] projection failed", e);
      }
      beat(db, "consensus");
    } catch (e) {
      console.error("[engine] consensus cycle error", e);
    }
    setTimeout(consensusLoop, CONSENSUS_INTERVAL_MS);
  }

  // First pass shortly after start (gives the daily seed a head start on a
  // fresh install; an empty whitelist just skips the cycle).
  setTimeout(consensusLoop, 30_000);

  // --- Legacy-evidence market-context backfill ---------------------------
  // Evidence rows written before wallet_candidates gained title/slug/
  // event_slug can't all self-heal through the upsert (early_winner markets
  // are scanned exactly once; firehose rows only refresh when the behavior
  // recurs) — so heal them directly from gamma. One pass right after start
  // fixes the /discovery detail view within a minute of deploying the
  // migration; afterwards the pass is a free no-op (SELECT finds no NULL-title
  // rows), and the slow 6h cadence only serves gamma-transient retries.
  const BACKFILL_INTERVAL_MS = 6 * 3600_000;
  async function evidenceBackfillLoop() {
    try {
      await backfillEvidenceMarketContext(db);
    } catch (e) {
      console.error("[discovery] evidence market-context backfill failed", e);
    }
    setTimeout(evidenceBackfillLoop, BACKFILL_INTERVAL_MS);
  }
  setTimeout(evidenceBackfillLoop, 60_000);

  // --- Alert-outcome backfill loop ---------------------------------------
  // The validation loop's 1h/24h follow-through + settlement backfill used to
  // run only when someone VIEWED the alerts page (/api/alert-outcomes), so
  // the hit-rate statistics covered a biased "was looked at" sample and went
  // dark whenever nobody opened the dashboard. This loop makes the worker
  // sweep every non-terminal alert itself — the win-rate denominator is the
  // full alert history, watched or not. Per-alert cost is bounded by
  // computeAlertOutcomes' own semantics (immutable-price caching, 6h
  // null-retry backoff, cached gamma meta); the cycle only picks candidates.
  const OUTCOME_BACKFILL_INTERVAL_MS = 10 * 60_000;
  // 后台补数的历史价(结果回填、反事实退出、持仓核对)共用一条节拍:/v2/prices-history 限流
  // 200 次 / 10 秒,这三条循环合计最多约 83 次,积压再大也不挤占复盘图、跟单现价这些要即时答
  // 的读数(lib/priceHistory.ts createPriceReaders)。
  const backgroundPrices = createPriceReaders();
  const outcomeBackfillState = createBackfillState();
  const backupState = createBackupState();
  async function outcomeBackfillLoop() {
    try {
      const r = await runOutcomeBackfillCycle(db, outcomeBackfillState, {
        outcomes: {
          getMeta: (cids) => getMarketMeta(db, cids),
          fetchPrice: backgroundPrices.fetchPriceAt,
          fetchMinute: backgroundPrices.fetchMinuteMarks,
        },
      });
      if (r.processed > 0) {
        console.log(
          `[engine] outcome backfill: ${r.processed} processed · ` +
            `${r.updated} tracked · ${r.pending} pending` +
            (r.newlyUntrackable > 0
              ? ` · ${r.newlyUntrackable} untrackable skipped`
              : "") +
            (r.wrapped ? " · sweep complete" : " · sweep continues next cycle"),
        );
      }
      beat(db, "outcome_backfill");
      // 拆单累计提醒的结算结果(拆单聚合 P7,lib/accumOutcomes.ts):骑同一个 10 分钟载波,
      // 每轮最多查 200 个市场(最多 20 次 gamma 查询,缓存里有的不花);上线以来的行部署后
      // 几轮补齐。上游一个市场都没取回来的那一轮什么都不写,下一轮再来(accumMetaReader)。
      // 失败只 warn,不扰回填、心跳和载波节奏。
      try {
        const ac = await runAccumOutcomeCycle(db, {
          getMeta: accumMetaReader(db),
        });
        if (ac.markets > 0) {
          console.log(
            `[accum-outcomes] ${ac.markets} market(s) checked · ` +
              `${ac.settled} settled · ${ac.pending} pending` +
              (ac.unchecked > 0 ? ` · ${ac.unchecked} never checked` : ""),
          );
        }
      } catch (e) {
        console.error("[accum-outcomes] cycle error", e);
      }
      // 全小单合单的结算结果(拆单聚合 P15,lib/orders/outcomes.ts):同一个载波、同一套办法,
      // order_outcomes 里没结算的合单每轮最多查 200 个市场;第一次跑时补上线之前收单的全小单
      // 根合单。失败只 warn。
      try {
        const oc = await runOrderOutcomeCycle(db, {
          getMeta: accumMetaReader(db),
        });
        if (oc.markets > 0 || oc.seeded > 0) {
          console.log(
            `[order-outcomes] ${oc.markets} market(s) checked · ` +
              `${oc.settled} settled · ${oc.pending} pending` +
              (oc.unchecked > 0 ? ` · ${oc.unchecked} never checked` : "") +
              (oc.seeded > 0 ? ` · ${oc.seeded} seeded` : ""),
          );
        }
      } catch (e) {
        console.error("[order-outcomes] cycle error", e);
      }
      // 能力名单并排记录的结算(R6,lib/abilityList.ts):同一个载波、同一套办法,每轮最多查 200 个
      // 市场,多半已经在市场信息的本地缓存里。失败只 warn。
      try {
        const ab = await settleAbilityBets(db, accumMetaReader(db));
        if (ab.settled > 0) {
          console.log(
            `[ability] ${ab.markets} market(s) checked · ${ab.settled} bet(s) settled`,
          );
        }
      } catch (e) {
        console.error("[ability] settle error", e);
      }
      // 每日鲸鱼故事的结果(R17,lib/story.ts):没结算的一小时查一次,一天一条,多半在缓存里。
      try {
        const st = await settleStories(db, accumMetaReader(db));
        if (st > 0) console.log(`[story] ${st} settled`);
      } catch (e) {
        console.error("[story] settle error", e);
      }
      // Daily SQLite snapshot rides this 10-minute carrier (same piggyback
      // pattern as the self-check on the alert loop). Fire and forget: the
      // online-backup API never blocks the engine's writes, and a backup
      // failure must never disturb the backfill cadence.
      // 反事实退出路径回填(2026-08-16):骑同一 10min 载波,每轮 ≤5 次上游
      // 请求;存量排空后稳态 ≈ 每天新结算的几仓。失败只 warn,不扰载波节奏。
      try {
        const es = await runExitSimBackfill(db, {
          fetchSeries: backgroundPrices.fetchPriceSeries,
        });
        if (es.processed > 0 || es.failed > 0) {
          console.log(
            `[exit-sim] backfilled ${es.processed}, failed ${es.failed}, pending ${es.pending}`,
          );
        }
      } catch (e) {
        console.error("[exit-sim] backfill cycle error", e);
      }
      maybeDailyBackup(db, backupState)
        .then((r) => {
          if (r) {
            console.log(
              `[backup] daily snapshot ${r.file}` +
                (r.pruned.length ? ` · pruned ${r.pruned.length} old` : ""),
            );
          }
        })
        .catch((e) => console.error("[backup] daily snapshot failed", e));
    } catch (e) {
      console.error("[engine] outcome backfill failed", e);
    }
    setTimeout(outcomeBackfillLoop, OUTCOME_BACKFILL_INTERVAL_MS);
  }
  // First pass at 90s: staggered behind the consensus loop (30s, which now
  // also carries firehose + follow on its shared window) and the evidence
  // backfill (60s) so startup doesn't stack fetches.
  setTimeout(outcomeBackfillLoop, 90_000);

  // --- Market-daily aggregation (内容引擎共享底座) ------------------------
  // UTC 午夜后把昨天的 24h 窗口一次性聚合进 market_daily(/pulse 的数据层)。
  // 30min 轮询只是「查一下昨天做了没」,真正的抓取每天至多一次;抓取失败不写
  // 日标记、下一轮重试(lib/marketDaily.ts 的裁决)。
  //
  // 心跳(2026-09-07 补):此前这里刻意不 beat,理由写的是「日节拍配 1h 默认
  // 阈值必然假警报」—— 那个理由把 beat 读成了「聚合跑了一次」,而 beat 的
  // 定义是「一轮跑完了」。轮次就是这 30 分钟一次的检查,按它配阈值(3h =
  // 连挂 6 轮,见 lib/health)完全成立,而代价是此前这是全engine唯一一个
  // **静默失效面**:它挂了 /api/health 照样 200,/pulse 只会安静地停在旧的
  // 一天。beat 只在 cycle 未抛时打 —— 连续抓取失败必须能把这条循环判红。
  const MARKET_DAILY_INTERVAL_MS = 30 * 60_000;
  async function marketDailyLoop() {
    try {
      await runMarketDailyCycle(db, {
        fetchWindow: (sinceSec) =>
          // v2 has no 3000-row wall: the daily sweep reads the whole day
          // (the page guard is sized from the depth).
          getTradesWindowDeep({
            minUsd: SMALL_MIN_USD,
            sinceSec,
            maxDepth: MARKET_DAILY_MAX_DEPTH,
          }),
      });
      beat(db, "market_daily");
    } catch (e) {
      console.error("[engine] market-daily aggregation failed", e);
    }
    setTimeout(marketDailyLoop, MARKET_DAILY_INTERVAL_MS);
  }
  // 150s 首跑:错峰在共识(30s)/证据回填(60s)/结算回填(90s)之后。
  setTimeout(marketDailyLoop, 150_000);

  // --- 聪明钱持仓快照(/holdings,2026-11-03) ---------------------------
  // 每 10 分钟问一次「到点没有」:离上一轮开始满 55 分钟才真拍(整轮失败的话
  // 10 分钟后重试),所以重启不会连拍。一轮 = 池子里每个非做市钱包一次
  // /v2/positions,3 路并发(lib/smartPositions.ts);拍完和上一份比出持仓变动
  // (lib/positionMoves.ts),清仓候选的市场状态读 gamma 缓存。
  //
  // **刻意不打心跳**:这是只读展示的循环。进 lib/health 的阈值表,它一停
  // /api/health 就 503,而投递循环(deliveryLoop 的 checkHealth)看的正是这个
  // 结论 —— 一张展示页的上游故障会冻结对外信号投递;不进阈值表、只打心跳,
  // 又会落到 1 小时的默认阈值上,和这个循环的小时节拍贴脸,照样误报。快照时刻
  // 存在 config(smart_positions_run),页面超过 3 小时没新快照自己标琥珀。
  const SMART_POSITIONS_TICK_MS = 10 * 60_000;
  async function smartPositionsLoop() {
    try {
      const r = await maybeSnapshotSmartPositions(db);
      if (r) {
        const line =
          `[smart-positions] ${r.ok}/${r.pool} wallets · ${r.rows} rows · ${r.moves} moves` +
          (r.skippedMm > 0 ? ` · ${r.skippedMm} market makers skipped` : "") +
          (r.truncated > 0 ? ` · ${r.truncated} truncated at page cap` : "") +
          (r.held > 0 ? ` · ${r.held} empty books held back` : "") +
          (r.exitsUnconfirmed > 0
            ? ` · ${r.exitsUnconfirmed} exits unconfirmed (market state unknown)`
            : "") +
          (r.retracted > 0 ? ` · ${r.retracted} exits retracted` : "") +
          (r.failed > 0 ? ` · ${r.failed} failed (${r.firstError})` : "");
        if (r.failed > 0) console.warn(line);
        else console.log(line);
      }
    } catch (e) {
      console.error("[engine] smart-positions snapshot failed", e);
    }
    setTimeout(smartPositionsLoop, SMART_POSITIONS_TICK_MS);
  }
  // 200s 首跑:排在每日市场聚合(150s)之后,启动时不和它抢上游。
  setTimeout(smartPositionsLoop, 200_000);

  // --- 低价埋伏(/holdings「低价埋伏」视图,2026-12-11,下一轮脑暴 W6) ------------
  // 每 10 分钟问一次「到点没有」:离上一遍开始满 3 小时差 5 分钟才真取(整遍失败 30 分钟后
  // 重试)。一遍 = 池子里每个非做市钱包按均价从低到高问 /v2/positions,2 路并发,一般一页
  // (lib/cheapPositions.ts)。和持仓快照同一个理由不打心跳;时刻存在 config
  // (cheap_positions_run),页面超过 8 小时没新的自己标琥珀。
  const CHEAP_POSITIONS_TICK_MS = 10 * 60_000;
  async function cheapPositionsLoop() {
    try {
      const r = await maybeRunCheapPass(db);
      if (r) {
        const line = cheapLogLine(r);
        if (r.failed > 0) console.warn(line);
        else console.log(line);
      }
    } catch (e) {
      console.error("[engine] cheap-positions pass failed", e);
    }
    setTimeout(cheapPositionsLoop, CHEAP_POSITIONS_TICK_MS);
  }
  // 25 分钟首跑:等第一张持仓快照(200s 起,几百个钱包一分钟上下)拍完,不和它抢同一个路由的额度。
  setTimeout(cheapPositionsLoop, 1_500_000);

  // --- 组合单雷达(/combos,2026-11-03) ---------------------------------
  // 每分钟读一次成交流里新出现的组合单成交(≥ $1,000;主告警一直跳过它们),
  // 给新组合单查腿、刷新还没结算完的(lib/comboFills.ts)。只收下来给页面看,
  // 不进告警、信号和战绩。
  //
  // **刻意不打心跳**,理由与持仓快照相同:展示页的上游故障不该让 /api/health
  // 变红、冻结对外投递。每轮的情况存在 config(combo_poll),页面超过 15 分钟
  // 没读到成交流自己标琥珀。
  const COMBO_TICK_MS = COMBO_POLL_SEC * 1000;
  async function comboLoop() {
    try {
      const r = await runComboPass(db);
      const line =
        `[combos] +${r.inserted} fills · ${r.detailsOk} legs fetched` +
        (r.refreshed > 0 ? ` · ${r.refreshed} refreshed` : "") +
        (r.detailsFailed > 0 ? ` · ${r.detailsFailed} lookups failed` : "") +
        (r.gap ? ` · feed gap after ${r.pages} pages` : "") +
        (r.ok ? "" : ` · feed failed (${r.error})`);
      if (!r.ok || r.gap || r.detailsFailed > 0) console.warn(line);
      else if (r.inserted > 0 || r.detailsOk > 0 || r.refreshed > 0) {
        console.log(line);
      }
    } catch (e) {
      console.error("[engine] combo pass failed", e);
    }
    setTimeout(comboLoop, COMBO_TICK_MS);
  }
  // 220s 首跑:排在持仓快照(200s)之后。
  setTimeout(comboLoop, 220_000);

  // --- 未平仓量快照(/pulse 的「未平仓量」标签页,2026-11-03) ----------------
  // 每 10 分钟问一次「今天拍了没」:UTC 0 点后等前一天的成交聚合写完(最晚等到 3 点)
  // 再给近 3 天有成交的市场各读一次 /v2/oi,4 路并发;读失败的 10 分钟后补读,
  // 一天最多 3 轮。6 点还没开拍就等明天(lib/oiSnapshot.ts)。
  //
  // **刻意不打心跳**,理由与持仓快照相同。页面按快照日子自己判断旧不旧。
  const OI_TICK_MS = 10 * 60_000;
  async function oiLoop() {
    try {
      const r = await runOiSnapshot(db);
      if (r.ran || r.negRiskLooked > 0) {
        const line =
          `[oi] ${r.day}: +${r.fetched} readings` +
          (r.missing > 0 ? ` · ${r.missing} without a row` : "") +
          (r.failed > 0 ? ` · ${r.failed} failed` : "") +
          (r.negRiskLooked > 0
            ? ` · neg-risk ${r.negRiskFound}/${r.negRiskLooked}`
            : "") +
          (r.purged > 0 ? ` · purged ${r.purged}` : "");
        if (r.failed > 0) console.warn(line);
        else console.log(line);
      }
    } catch (e) {
      console.error("[engine] oi snapshot failed", e);
    }
    setTimeout(oiLoop, OI_TICK_MS);
  }
  // 240s 首跑:排在组合单(220s)之后。
  setTimeout(oiLoop, 240_000);

  // --- 持仓信号验证(/manage「阈值重推」页,2026-11-04) ----------------------
  // 每小时一轮:按天存档里新出现的边记成事件,给它们问 gamma(token、费率、结算),
  // 再取到期的价格史(入场价、1/3/7 天标记),每一步都有上限,积压的下一轮接着做
  // (lib/holdingsValidation.ts)。只是研究读数,不进告警、信号和战绩。
  //
  // **刻意不打心跳**,理由与持仓快照相同。每轮的情况存在 config
  // (holdings_validation_run),报告上写着上一轮是什么时候。
  const HOLDINGS_VALIDATION_TICK_MS = VALIDATION_EVERY_MIN * 60_000;
  async function holdingsValidationLoop() {
    try {
      const r = await runHoldingsValidation(db, {
        fetchSeries: backgroundPrices.fetchPriceSeries,
      });
      if (
        r.newEvents > 0 ||
        r.newCensored > 0 ||
        r.newlyResolved > 0 ||
        r.seriesFetched > 0 ||
        r.seriesFailed > 0
      ) {
        const line =
          `[holdings-validation] +${r.newEvents} events` +
          (r.newCensored > 0
            ? ` · ${r.newCensored} sides already held on the archive's first day`
            : "") +
          (r.newlyResolved > 0 ? ` · ${r.newlyResolved} resolved` : "") +
          ` · ${r.seriesFetched} price series` +
          (r.seriesBacklog > 0 ? ` · ${r.seriesBacklog} still due` : "") +
          (r.seriesFailed > 0
            ? ` · ${r.seriesFailed} failed (${r.firstError})`
            : "");
        if (r.seriesFailed > 0) console.warn(line);
        else console.log(line);
      }
    } catch (e) {
      console.error("[engine] holdings validation failed", e);
    }
    setTimeout(holdingsValidationLoop, HOLDINGS_VALIDATION_TICK_MS);
  }
  // 260s 首跑:排在未平仓量(240s)之后。
  setTimeout(holdingsValidationLoop, 260_000);

  // --- 重仓市场结算进度(/holdings,2026-11-04) -------------------------------
  // 每 10 分钟一轮:持仓榜前 50 个市场里到点的,各问一次 /v2/resolutions(挑战期、争议中、
  // 已过结束时间的每轮都问,其余每小时一次,已结算的不再问;每轮最多 30 个),存状态、
  // 记变化(lib/holdingsSettlement.ts)。只是展示,不进告警、信号和战绩。
  //
  // **刻意不打心跳**,理由与持仓快照相同。每轮的情况存在 config(settlement_watch_run),
  // /status「展示页的数据」和持仓榜各自按 30 分钟没有成功的一轮标旧。
  const SETTLEMENT_WATCH_TICK_MS = SETTLE_TICK_MIN * 60_000;
  async function settlementWatchLoop() {
    try {
      const r = await runSettlementWatch(db);
      if (r.checked > 0 || r.changes > 0) {
        const line =
          `[settlement-watch] ${r.checked - r.failed}/${r.checked} checked of ${r.tracked} tracked` +
          (r.due > r.checked ? ` · ${r.due - r.checked} still due` : "") +
          (r.changes > 0 ? ` · ${r.changes} changes` : "") +
          (r.failed > 0 ? ` · ${r.failed} failed (${r.firstError})` : "");
        if (r.failed > 0) console.warn(line);
        else console.log(line);
      }
    } catch (e) {
      console.error("[engine] settlement watch failed", e);
    }
  }
  // 新盘雷达(T36)收到 market_resolved、这个市场在表里还没结算时会叫醒它(LoopTimer:正在跑不叫醒,
  // 两轮开始至少隔 2 分钟);平时仍是每 10 分钟一轮。
  const settlementWatchTimer = new LoopTimer(settlementWatchLoop, {
    minGapMs: 120_000,
    nextMs: () => SETTLEMENT_WATCH_TICK_MS,
  });
  // 280s 首跑:排在持仓信号验证(260s)之后,持仓快照(200s)多半已经拍完第一张。
  settlementWatchTimer.start(280_000);

  // --- 大赢家出现记录(个人规则的大赢家事件,第二轮 N1,2026-11-04) -----------------
  // 每 5 分钟看一眼:有生效的规则订了「大赢家」、距上次取超过 30 分钟,才取一次「今天 ·
  // 全站」的大赢家(一个请求,lib/bigWinSightings.ts)。没人订就一个请求都不打。页面和
  // 对外接口取到的快照也会记,这一份只是保证没人看页面的时候不漏。
  //
  // **刻意不打心跳**:它只喂个人通知里的研究读数,停了不该让 /api/health 变红、连累投递。
  async function bigWinSightingsLoop() {
    try {
      const r = await refreshBigWinSightings(db);
      if (r.status === "ok" && r.added > 0) {
        console.log(`[big-win-sightings] ${r.added} new of ${r.wins} on today's board`);
      } else if (r.status === "failed") {
        console.warn(`[big-win-sightings] fetch failed (${r.error}); next try in 30 min`);
      }
    } catch (e) {
      console.error("[engine] big-win sightings failed", e);
    }
    setTimeout(bigWinSightingsLoop, 5 * 60_000);
  }
  // 300s 首跑:排在结算进度(280s)之后。
  setTimeout(bigWinSightingsLoop, 300_000);

  // --- 结算口径核对(/manage「阈值重推」页,第二轮 U16,2026-11-05) -----------------
  // 每 10 分钟一轮:本站按 gamma 结算过的市场(和还有没结算信号的市场)里到点的,各问一次
  // /v2/resolutions 和 /v2/tokens,存下答复(lib/settlementCrosscheck.ts,每轮最多 60 个)。
  // 只出报告,不改任何结算、战绩和已发布的数字;换不换结算源由人看了报告再定。
  //
  // **刻意不打心跳**,理由与持仓快照相同。每轮的情况存在 config(settlement_crosscheck_run),
  // 报告上写着上一轮是什么时候。
  async function settlementCrosscheckLoop() {
    try {
      const r = await runSettlementCrosscheck(db);
      if (r.checked > 0) {
        const line =
          `[settlement-crosscheck] ${r.checked - r.failed}/${r.checked} checked of ${r.population} markets` +
          (r.due > r.checked ? ` · ${r.due - r.checked} still due` : "") +
          (r.failed > 0 ? ` · ${r.failed} failed (${r.firstError})` : "");
        if (r.failed > 0) console.warn(line);
        else console.log(line);
      }
    } catch (e) {
      console.error("[engine] settlement crosscheck failed", e);
    }
    setTimeout(settlementCrosscheckLoop, CROSSCHECK_RULES.tickMin * 60_000);
  }
  // 320s 首跑:排在大赢家出现记录(300s)之后。
  setTimeout(settlementCrosscheckLoop, 320_000);

  // --- markout 价格源核对(/manage「阈值重推」页,第二轮 U17,2026-11-05) -----------
  // 每 10 分钟一轮:已发布的 markout 读数(告警成绩的 10 分钟 / 1 小时 / 24 小时市价,跟单仓的
  // 形成价和形成后 30 分钟 / 2 小时市价)里到点的,在 /v2/prices-history 上按同一条取点规矩
  // 重算一遍,存下读数(lib/markoutCrosscheck.ts,每轮最多 100 条)。只出报告,不改任何
  // 已发布的数字;换不换价格源由人看了报告再定。
  //
  // **刻意不打心跳**,理由与持仓快照相同。每轮的情况存在 config(markout_crosscheck_run),
  // 报告上写着上一轮是什么时候。
  async function markoutCrosscheckLoop() {
    try {
      const r = await runMarkoutCrosscheck(db);
      if (r.checked > 0) {
        const line =
          `[markout-crosscheck] ${r.checked} items, ${r.requests - r.failed}/${r.requests} windows read of ${r.population} in reach` +
          (r.due > r.checked ? ` · ${r.due - r.checked} still due` : "") +
          (r.failed > 0 ? ` · ${r.failed} failed (${r.firstError})` : "");
        if (r.failed > 0) console.warn(line);
        else console.log(line);
      }
    } catch (e) {
      console.error("[engine] markout crosscheck failed", e);
    }
    setTimeout(markoutCrosscheckLoop, MARKOUT_RULES.tickMin * 60_000);
  }
  // 340s 首跑:排在结算口径核对(320s)之后。
  setTimeout(markoutCrosscheckLoop, 340_000);

  // --- 存储台账(/manage「健康度」页,第二轮 U18,2026-11-06) ----------------------
  // 每小时问一次「今天量了没有」:没量就给每张表数行数、用 dbstat 量体积(连索引),再记下
  // 库文件、WAL、备份目录和磁盘余量,一天一份存进台账(lib/storageLedger.ts,留 90 天)。
  // 纯本地读,零上游。整体出错不记这一天,下一个小时再试。
  //
  // 量这一步在**子进程**里做(2026-11-10,lib/storageLedgerRun.ts):数行数和 dbstat 都要
  // 把整棵树走一遍,同步的,大表会把这个进程卡住几秒。子进程起不来就退回进程内量。
  // 量完看一眼磁盘余量:不到两成推一条运维通知,一次测量最多一条。
  //
  // **刻意不打心跳**,理由与持仓快照相同。台账页按最近一次测量的时刻自己判旧(36 小时)。
  const STORAGE_TICK_MS = 60 * 60_000;
  const storageMeasurer = createStorageMeasurer({
    // --no-install:tsx 必须已经在 node_modules 里(镜像和工作区都有),不让 npx 现场去
    // registry 拉包。和 /api/admin/walkforward 起重推是同一条命令形状。
    spawn: (dbFile) =>
      spawn(
        "npx",
        ["--no-install", "tsx", "scripts/measure-storage.ts", dbFile],
        {
          cwd: process.cwd(),
          env: process.env,
          stdio: ["ignore", "pipe", "pipe"],
        },
      ),
  });
  async function storageLedgerLoop() {
    try {
      const r = await storageMeasurer.tick(db);
      if (r) {
        if (r.warn) console.warn(r.line);
        else console.log(r.line);
      }
    } catch (e) {
      console.error("[engine] storage ledger failed", e);
    }
    try {
      const alerted = await maybeDiskAlert(
        db,
        sendOps,
        Math.floor(Date.now() / 1000),
      );
      if (alerted) console.warn("[storage] disk is under 20% free: ops alert sent");
    } catch (e) {
      console.error("[engine] disk alert failed", e);
    }
    setTimeout(storageLedgerLoop, STORAGE_TICK_MS);
  }
  // 360s 首跑:排在 markout 价格源核对(340s)之后。
  setTimeout(storageLedgerLoop, 360_000);

  // --- 上游故障告警(下一轮脑暴 W9,2026-12-11) ---------------------------------
  // 每 5 分钟读一遍上游调用计量的近一小时(本地表,零上游):某个调用点的请求大半答 4xx
  // (429 除外),推一条运维通知,恢复了再推一条(规则见 lib/upstreamAlarm.ts)。不打心跳:
  // 它停了不该让 /api/health 503;状态在 /manage 健康度的上游调用卡上。
  const UPSTREAM_ALARM_TICK_MS = 5 * 60_000;
  async function upstreamAlarmLoop() {
    try {
      const r = await maybeUpstreamAlarm(
        db,
        sendOps,
        Math.floor(Date.now() / 1000),
      );
      if (r.sent > 0 || r.failed > 0) {
        console.warn(
          `[upstreamAlarm] sent ${r.sent}, failed ${r.failed} · active ${r.active.join(", ") || "none"}`,
        );
      }
    } catch (e) {
      console.error("[engine] upstream alarm failed", e);
    }
    setTimeout(upstreamAlarmLoop, UPSTREAM_ALARM_TICK_MS);
  }
  // 10 分钟首跑:计量每分钟落盘,启动后先攒一段,不拿刚启动那几分钟的零星失败判定。
  setTimeout(upstreamAlarmLoop, 600_000);

  // --- 信号健康度(下一轮脑暴 W8,2026-12-11) ----------------------------------------
  // 每 30 分钟问一次,离上一次满 6 小时才真判(lib/signalHealth.ts):各类告警近 30 天按成交价调整
  // 的超额和 1 小时 markout,和前 90 天比;掉到基线以下给运维出口推一条,恢复了再推一条。只读本地
  // 表,不调上游,不改任何门槛。不打心跳:它停了不该让 /api/health 503;读数在 /manage「阈值重推
  // → 信号健康度」。
  async function signalHealthLoop() {
    try {
      const r = await maybeRunSignalHealth(
        db,
        sendOps,
        Math.floor(Date.now() / 1000),
      );
      if (r) {
        console.log(
          `[signal-health] ${r.below.length ? `below baseline: ${r.below.join(", ")}` : "all at or above baseline"} · sent ${r.sent} · ${r.ms} ms`,
        );
      }
    } catch (e) {
      console.error("[engine] signal health failed", e);
    }
    setTimeout(signalHealthLoop, 30 * 60_000);
  }
  // 15 分钟首跑:排在上游故障告警(10 分钟)之后。
  setTimeout(signalHealthLoop, 900_000);

  // --- 行情快照(Coinglass 方向第一期,2026-11-10) ------------------------------
  // 每 5 分钟把 gamma 上按 24h 成交排前 1,000 的开着的市场读一遍(10 次请求),存进
  // market_latest(每个市场最新一行,以后的总表读它)和 series_market_5m(紧凑历史,
  // lib/marketSnapshot.ts);每 10 分钟存一行全站未平仓量和 PUSD 总量
  // (lib/seriesGlobal.ts,各一次请求);再把过完的小时卷成小时线、日线并分批清理
  // (lib/seriesRollup.ts,纯本地)。分类只读本地缓存,缺的每轮最多补查 40 个事件。
  //
  // 对齐到每个 5 分钟格的第 20 秒,不随这一轮花了多久漂:历史里的缺口只该是引擎没在跑
  // 或者上游没答上来。四步各自 try/catch,一步出错不拦后面的步。完整的一轮每小时只记
  // 一行日志(每个整点后的第一轮),不完整的每一轮都记。
  //
  // **刻意不打心跳**,理由与持仓快照相同:只喂展示页,不该一停就让 /api/health 变 503。
  // 运行状态在 /manage「健康度」页的行情快照卡上(每一轮都记在 series_sweep 里),公开的
  // 那一行在 /status「展示页的数据」里(lib/displayLoops.ts 的 market_snapshot)。
  const SNAPSHOT_OFFSET_MS = 20_000;
  const untilNextSweep = () => {
    const step = SWEEP_STEP_SEC * 1000;
    const ms = Date.now() % step;
    return ms < SNAPSHOT_OFFSET_MS
      ? SNAPSHOT_OFFSET_MS - ms
      : step - ms + SNAPSHOT_OFFSET_MS;
  };
  let lastSweepLogHour = -1;
  async function marketSnapshotLoop() {
    try {
      const r = await runMarketSweep(db);
      if (!r.skipped) {
        if (!r.complete) {
          console.warn(sweepLogLine(r));
        } else if (seriesHourOf(r.slot) !== lastSweepLogHour) {
          lastSweepLogHour = seriesHourOf(r.slot);
          console.log(sweepLogLine(r));
        }
      }
    } catch (e) {
      console.error("[engine] market snapshot failed", e);
    }
    // 成没成都算跑过了:资金流小时桶从下一轮共识检测开始写(见 snapshotTried)。
    snapshotTried = true;
    try {
      await fillSweepCategories(db);
    } catch (e) {
      console.error("[engine] snapshot category lookup failed", e);
    }
    // 行情提醒(第四期 G27):个人规则里的价格穿越、1 小时异动、成交放量跟着这一轮快照算,
    // 排在补品类之后(规则的品类筛选要用)。规则点名、不在前 1,000 里的市场按 id 补查,
    // 每轮最多 100 个(lib/marketAlerts.ts);翻转了的进个人通知,投递还是通知那条循环。
    try {
      const line = marketAlertLogLine(await runMarketAlerts(db));
      if (line) console.log(line);
    } catch (e) {
      console.error("[engine] market alerts failed", e);
    }
    try {
      await recordGlobalSeries(db);
    } catch (e) {
      console.error("[engine] global series failed", e);
    }
    try {
      const line = rollupLogLine(await runSeriesRollup(db));
      if (line) console.log(line);
    } catch (e) {
      console.error("[engine] series rollup failed", e);
    }
    setTimeout(marketSnapshotLoop, untilNextSweep());
  }
  // 70s 首跑:让开启动时告警、涨跌盘、共识、证据回填几条循环的第一轮。
  setTimeout(marketSnapshotLoop, 70_000);

  // --- 逐小时未平仓量(Coinglass 方向第一期 ②,2026-11-10) ----------------------
  // 行情快照读不到单个市场的未平仓量(只有事件的),要一个市场一个市场地问
  // /v2/oi?condition=。每个整点小时给成交前 500 名里的市场各问一次:每 5 分钟一批 60 个、
  // 3 路并发、按排名从前往后,9 轮问完,剩下 3 轮给读失败的重问(lib/seriesOi.ts)。写
  // market_latest.oi / oi_at 和这一小时小时线的 oi 列。
  //
  // 排在每个 5 分钟格的第 150 秒:行情快照(第 20 秒起,平时几秒)这时已经把总表刷过了。
  // 首轮等到启动 100 秒之后的第一个这样的时刻,保证第一轮快照已经跑完。
  //
  // **刻意不打心跳**,理由与行情快照相同。读到了多少在 /manage「健康度」页的行情快照
  // 卡上。日志:有失败的轮次每轮一行警告,读完一小时的那一轮一行。
  const HOURLY_OI_OFFSET_MS = 150_000;
  const untilNextOiPass = (notBeforeMs = 0) => {
    const step = SWEEP_STEP_SEC * 1000;
    const ms = Date.now() % step;
    let wait =
      ms < HOURLY_OI_OFFSET_MS
        ? HOURLY_OI_OFFSET_MS - ms
        : step - ms + HOURLY_OI_OFFSET_MS;
    while (wait < notBeforeMs) wait += step;
    return wait;
  };
  let lastOiDoneHour = -1;
  async function hourlyOiLoop() {
    try {
      const r = await runHourlyOi(db);
      const line = hourlyOiLogLine(r);
      if (line?.level === "warn") {
        console.warn(line.line);
      } else if (line && r.hour !== lastOiDoneHour) {
        lastOiDoneHour = r.hour;
        console.log(line.line);
      }
    } catch (e) {
      console.error("[engine] hourly oi failed", e);
    }
    setTimeout(hourlyOiLoop, untilNextOiPass());
  }
  setTimeout(hourlyOiLoop, untilNextOiPass(100_000));

  // --- 结算清零记录(Coinglass 方向第一期 ③,2026-11-10) --------------------------
  // 预测市场里最接近「爆仓」的是结算:输的一侧建仓花的钱归零。每 10 分钟从 gamma 按结算
  // 时刻列出新结算的市场(累计成交 $100,000 以上、一赢一输、不是短周期盘),给还没记的各
  // 问一次 /v2/holders,把输的一侧前 100 名持有人的人数、份额、建仓成本记成一行
  // settle_wipeout,清零最多的 10 个钱包记进 settle_wipeout_loser(lib/settleWipeout.ts)。
  // 平时一轮是 1 次列表请求加一两次持有人请求;落后时一轮最多读 30 个市场。
  //
  // 排在每个 10 分钟格的第 270 秒:让开行情快照(每 5 分钟的第 20 秒)和逐小时未平仓量
  // (第 150 秒起,最多 90 秒)。首轮等到启动 130 秒之后的第一个这样的时刻:行情快照的
  // 第一轮已经跑完,市场字典里有 id 可对。
  //
  // **刻意不打心跳**,理由与行情快照相同。记了多少在 /manage「健康度」页的行情快照卡上。
  // 日志:有没读成的、放弃的、漏了一段的轮次每轮一行警告;每小时一行上一小时记了多少。
  const WIPEOUT_OFFSET_MS = 270_000;
  const untilNextWipeoutPass = (notBeforeMs = 0) => {
    const step = WIPEOUT_STEP_SEC * 1000;
    const ms = Date.now() % step;
    let wait =
      ms < WIPEOUT_OFFSET_MS
        ? WIPEOUT_OFFSET_MS - ms
        : step - ms + WIPEOUT_OFFSET_MS;
    while (wait < notBeforeMs) wait += step;
    return wait;
  };
  let lastWipeoutLogHour = -1;
  async function wipeoutLoop() {
    try {
      const warn = wipeoutWarnLine(await runWipeoutPass(db));
      if (warn) console.warn(warn);
      const hour = seriesHourOf(Math.floor(Date.now() / 1000)) - 3600;
      if (hour !== lastWipeoutLogHour) {
        lastWipeoutLogHour = hour;
        const line = wipeoutHourLine(db, hour);
        if (line) console.log(line);
      }
    } catch (e) {
      console.error("[engine] settlement wipe-out failed", e);
    }
  }
  // 新盘雷达(T36)收到累计成交够门槛的市场结算时叫醒它(3 分钟后,两轮开始至少隔 5 分钟);平时仍按 10 分钟的格。
  const wipeoutTimer = new LoopTimer(wipeoutLoop, {
    minGapMs: 300_000,
    nextMs: () => untilNextWipeoutPass(),
  });
  wipeoutTimer.start(untilNextWipeoutPass(130_000));

  // --- 新盘雷达(Y13,T36,2026-12-18) ------------------------------------------
  // 单独一条市场 WebSocket,打开扩展事件(lib/newMarkets.ts):new_market 记进 new_markets 并订它一小时的报价
  // (第一小时的价格路径),market_resolved 把结算进度表里的这个市场改成现在查、叫醒上面两个循环。连接的任何
  // 失败只记在它自己的状态里(config new_markets_ws,每分钟写一次),不碰成交采集。NEW_MARKETS_WS=0 关掉这条连接。
  // 「新盘首批大单」提醒每 5 分钟看一次新进的大单告警(lib/newMarketAlerts.ts,站点开关默认关,关着只挪游标)。
  // **刻意不打心跳**:只是展示和研究读数。
  if (process.env.NEW_MARKETS_WS !== "0") {
    const newMarkets = createNewMarketsRunner(db, {
      wakeSettlement: (ms) => settlementWatchTimer.wake(ms),
      wakeWipeout: (ms) => wipeoutTimer.wake(ms),
    });
    // 90s 首连:行情快照第一轮(20s 起)写完 market_latest,种子资产才有。
    setTimeout(() => {
      try {
        newMarkets.start();
      } catch (e) {
        console.error("[engine] new-markets start failed", e);
      }
    }, 90_000);
    setInterval(() => {
      try {
        newMarkets.tick(Math.floor(Date.now() / 1000));
      } catch (e) {
        console.error("[engine] new-markets tick failed", e);
      }
    }, 60_000);
  }
  // --- 比分流录制(Y14 / T38,2026-12-18) ---------------------------------------------------
  // 单独一条 WebSocket 连 Polymarket 的比分推送(wss://sports-api.polymarket.com/ws,不用订阅,服务端 ping 我们回 pong),
  // 对得上本站认得的事件(行情快照两天内见过的、新盘表里的)的比赛,只在比分或状态变了时写一行 sports_scores
  // (lib/sportsScores.ts)。对不上的只计数。官方说明比分仅供参考、可能延迟:只给市场卡的比分时间轴和「比分变化后」
  // 标签用,不进任何信号。状态每分钟写进 config sports_scores_ws。SPORTS_SCORES=0 关掉这条连接。**刻意不打心跳。**
  if (process.env.SPORTS_SCORES !== "0") {
    const sports = createSportsScoresRunner(db);
    // 100s 首连:行情快照第一轮写完 market_latest,认得的事件才有。
    setTimeout(() => {
      try {
        sports.start();
      } catch (e) {
        console.error("[engine] sports scores start failed", e);
      }
    }, 100_000);
    setInterval(() => {
      try {
        sports.tick();
      } catch (e) {
        console.error("[engine] sports scores tick failed", e);
      }
    }, 60_000);
  }
  function newMarketAlertLoop() {
    try {
      const nowSec = Math.floor(Date.now() / 1000);
      const r = runNewMarketAlertPass(db, nowSec);
      recordNewMarketAlertRun(db, r, nowSec);
      if (!r.skipped && (r.notices > 0 || r.hits > 0)) console.log(newMarketAlertLogLine(r));
    } catch (e) {
      console.error("[engine] new-market alert pass failed", e);
    }
    setTimeout(newMarketAlertLoop, 5 * 60_000);
  }
  setTimeout(newMarketAlertLoop, 150_000);

  // --- 尾盘年化与加总偏离(Coinglass 方向第三期 ④,2026-11-11) ---------------------
  // /yield 两张表要的两样上游读数,每 10 分钟一轮(lib/yieldSweep.ts):
  //   - 负风险事件的价格加总:行情快照里成交最大的 150 个负风险事件,十个一批问 gamma
  //     /events(15 次请求),存进 neg_risk_sum(lib/negRiskSums.ts);
  //   - 尾盘市场领先一边的卖一盘口:年化最高的 300 个尾盘市场各问一次 CLOB /book(隔 50
  //     毫秒一次),记到 market_latest 的 book_* 几列(lib/tailBooks.ts)。
  // 尾盘年化本身只用行情快照里的数,在页面的读取层现算,不在这里。
  //
  // 排在每个 10 分钟格的第 350 秒:行情快照的第二轮(第 320 秒起,平时几秒)这时已经写完,
  // 逐小时未平仓量(第 450 秒起)还没开始;一轮最多 4 分半,平时一分钟上下。首轮等到启动
  // 160 秒之后的第一个这样的时刻:行情快照的第一轮已经跑完,总表里有市场可挑。
  //
  // **刻意不打心跳**,理由与行情快照相同。读到了多少在 /manage「健康度」页的行情快照卡上。
  // 日志:要警告的轮次(有一批事件没读到、超时、一成以上的盘口没读到)每轮一行警告;别的
  // 每个整点后的第一轮一行。
  const YIELD_OFFSET_MS = 350_000;
  const untilNextYieldPass = (notBeforeMs = 0) => {
    const step = YIELD_STEP_SEC * 1000;
    const ms = Date.now() % step;
    let wait =
      ms < YIELD_OFFSET_MS ? YIELD_OFFSET_MS - ms : step - ms + YIELD_OFFSET_MS;
    while (wait < notBeforeMs) wait += step;
    return wait;
  };
  let lastYieldLogHour = -1;
  async function yieldLoop() {
    try {
      const r = await runYieldPass(db);
      const hour = seriesHourOf(r.startedAt);
      if (yieldNeedsWarn(r)) {
        console.warn(yieldLogLine(r));
      } else if (hour !== lastYieldLogHour) {
        lastYieldLogHour = hour;
        console.log(yieldLogLine(r));
      }
    } catch (e) {
      console.error("[engine] yield pass failed", e);
    }
    // 阶梯倒挂提醒(Y12,T35,lib/ladderAlerts.ts):读这一轮刚写的阶梯读数,零上游。站点开关 ladder_alerts
    // 默认关,关着时只记一行「没跑」。
    try {
      const nowSec = Math.floor(Date.now() / 1000);
      const r = runLadderAlertPass(db, nowSec);
      recordLadderAlertRun(db, r, nowSec);
      if (!r.skipped && (r.notices > 0 || r.over > 0))
        console.log(ladderAlertLogLine(r));
    } catch (e) {
      console.error("[engine] ladder alert pass failed", e);
    }
    setTimeout(yieldLoop, untilNextYieldPass());
  }
  setTimeout(yieldLoop, untilNextYieldPass(160_000));

  // --- 官方盈利榜(Coinglass 方向第三期 ⑥,2026-11-11) -----------------------------
  // /whales 的官方榜:Polymarket 全站盈利榜日、周、月、全部四张,各前 100 名,每 10 分钟
  // 读一轮(四次 /v2/leaderboard 请求,lib/officialBoards.ts),读到一张换一张。
  //
  // 排在每个 10 分钟格的第 100 秒:行情快照的第一轮(第 20 秒起)平时几秒就完,逐小时未平仓
  // 量(第 150 秒)还没开始;问的是 data-api,和 gamma 的读数不抢额度,四次请求一两秒就完。
  // 首轮等到启动 60 秒之后的第一个这样的时刻。
  //
  // **刻意不打心跳**,理由与行情快照相同。读到了多少在 /manage「健康度」页的行情快照卡上。
  // 日志:有一张榜没读到的轮次一行警告;别的每个整点后的第一轮一行。
  const BOARDS_OFFSET_MS = 100_000;
  const untilNextBoardsPass = (notBeforeMs = 0) => {
    const step = BOARDS_STEP_SEC * 1000;
    const ms = Date.now() % step;
    let wait =
      ms < BOARDS_OFFSET_MS
        ? BOARDS_OFFSET_MS - ms
        : step - ms + BOARDS_OFFSET_MS;
    while (wait < notBeforeMs) wait += step;
    return wait;
  };
  let lastBoardsLogHour = -1;
  async function boardsLoop() {
    try {
      const r = await runBoardsPass(db);
      const hour = seriesHourOf(r.startedAt);
      if (boardsNeedWarn(r)) {
        console.warn(boardsLogLine(r));
      } else if (hour !== lastBoardsLogHour) {
        lastBoardsLogHour = hour;
        console.log(boardsLogLine(r));
      }
    } catch (e) {
      console.error("[engine] official boards pass failed", e);
    }
    setTimeout(boardsLoop, untilNextBoardsPass());
  }
  setTimeout(boardsLoop, untilNextBoardsPass(60_000));

  // --- 结算说明(下一轮脑暴 W3,2026-12-11) ------------------------------------------
  // gamma /market-clarifications 最新的说明,每 10 分钟读一轮(lib/clarifications.ts):按 id
  // 从新到旧一页 100 条,碰到存过的就停,平时一次请求;对不上市场的按 id 问 gamma(每轮最多
  // 20 个 id,开着的、已关的各一次)。市场卡的「结算说明」和个人规则的同名事件读它存下的表。
  //
  // 排在每个 10 分钟格的第 250 秒:行情快照的第一轮(第 20 秒起)和官方榜(第 100 秒)早完了,
  // 逐小时未平仓量(第 150 秒)平时也完了,尾盘年化(第 350 秒)还没开始。首轮等到启动 120 秒
  // 之后的第一个这样的时刻:行情快照的第一轮已经写完,说明能对上市场。
  //
  // **刻意不打心跳**,理由与行情快照相同。读到了多少在 /manage「健康度」页的行情快照卡上。
  // 日志:出错的轮次一行警告;别的每个整点后的第一轮一行。
  const CLARIFY_OFFSET_MS = 250_000;
  const untilNextClarifyPass = (notBeforeMs = 0) => {
    const step = CLARIFY_STEP_SEC * 1000;
    const ms = Date.now() % step;
    let wait =
      ms < CLARIFY_OFFSET_MS
        ? CLARIFY_OFFSET_MS - ms
        : step - ms + CLARIFY_OFFSET_MS;
    while (wait < notBeforeMs) wait += step;
    return wait;
  };
  let lastClarifyLogHour = -1;
  async function clarifyLoop() {
    try {
      const r = await runClarifyPass(db);
      const hour = seriesHourOf(r.startedAt);
      if (clarifyNeedsWarn(r)) {
        console.warn(clarifyLogLine(r));
      } else if (hour !== lastClarifyLogHour) {
        lastClarifyLogHour = hour;
        console.log(clarifyLogLine(r));
      }
    } catch (e) {
      console.error("[engine] clarifications pass failed", e);
    }
    setTimeout(clarifyLoop, untilNextClarifyPass());
  }
  setTimeout(clarifyLoop, untilNextClarifyPass(120_000));

  // --- 做市商库存偏斜(下一轮脑暴 W19,2026-12-11) ------------------------------------
  // 成交前 50 名的市场每小时各问一次 /v2/holders,数出前 100 名持有人里已识别做市商两边各持
  // 多少股,存进 mm_inventory(lib/mmInventory.ts)。每 10 分钟一轮,一轮最多 25 个这一小时
  // 还没读的市场,平时整点后头两轮读完。市场卡的「做市商库存」和 /manage 的回看卡读它。
  //
  // 排在每个 10 分钟格的第 390 秒:结算说明(第 250 秒)、结算清零(第 270 秒)、尾盘年化(第
  // 350 秒起)平时都完了,跨平台价差(第 500 秒)还没开始。首轮等到启动 150 秒之后的第一个这样
  // 的时刻:行情快照的第一轮已经写完,有市场可读。
  //
  // **刻意不打心跳**,理由与行情快照相同。读到了多少在 /manage「健康度」页的行情快照卡上。
  // 日志:有失败、收手了的轮次一行警告;读到东西的每个整点后的第一轮一行。
  const MM_INV_OFFSET_MS = 390_000;
  const untilNextMmPass = (notBeforeMs = 0) => {
    const step = MM_INV_STEP_SEC * 1000;
    const ms = Date.now() % step;
    let wait =
      ms < MM_INV_OFFSET_MS
        ? MM_INV_OFFSET_MS - ms
        : step - ms + MM_INV_OFFSET_MS;
    while (wait < notBeforeMs) wait += step;
    return wait;
  };
  let lastMmLogHour = -1;
  async function mmInventoryLoop() {
    try {
      const r = await runMmInventoryPass(db);
      if (mmInventoryNeedsWarn(r)) {
        console.warn(mmInventoryLogLine(r));
      } else if (r.stored > 0 && r.hour !== lastMmLogHour) {
        lastMmLogHour = r.hour;
        console.log(mmInventoryLogLine(r));
      }
    } catch (e) {
      console.error("[engine] mm inventory pass failed", e);
    }
    setTimeout(mmInventoryLoop, untilNextMmPass());
  }
  setTimeout(mmInventoryLoop, untilNextMmPass(150_000));

  // --- 持仓者发言(Y15 / T37,2026-12-18) --------------------------------------------------
  // 未平仓量前 50 的市场所在的事件,每小时读一次 Polymarket 评论区(gamma /comments,带持仓、只要持有人),
  // 作者在聪明钱池里或持仓 ≥ $1,000 的留下(lib/holderComments.ts)。每 10 分钟一轮,一轮最多 25 个这一小时
  // 还没读的事件,和做市商库存同一个节奏。每轮之后跑一次「持仓者发言」个人提醒(站点开关默认关,关着只挪游标)。
  //
  // 排在每个 10 分钟格的第 420 秒:做市商库存(第 390 秒)用的是 Data API,这里是 gamma;链上读数(第 450 秒)
  // 用的是 Polygon 节点。首轮等到启动 170 秒之后。**刻意不打心跳**:只是展示读数,读不到不影响别的。
  // HOLDER_COMMENTS=0 关掉整条循环。
  if (process.env.HOLDER_COMMENTS !== "0") {
    const HC_OFFSET_MS = 420_000;
    const untilNextHcPass = (notBeforeMs = 0) => {
      const step = HC_STEP_SEC * 1000;
      const ms = Date.now() % step;
      let wait =
        ms < HC_OFFSET_MS ? HC_OFFSET_MS - ms : step - ms + HC_OFFSET_MS;
      while (wait < notBeforeMs) wait += step;
      return wait;
    };
    let lastHcLogHour = -1;
    const holderCommentsLoop = async () => {
      try {
        const r = await runHolderCommentsPass(db);
        if (holderCommentsNeedsWarn(r)) {
          console.warn(holderCommentsLogLine(r));
        } else if (r.stored > 0 && r.hour !== lastHcLogHour) {
          lastHcLogHour = r.hour;
          console.log(holderCommentsLogLine(r));
        }
      } catch (e) {
        console.error("[engine] holder comments pass failed", e);
      }
      try {
        const nowSec = Math.floor(Date.now() / 1000);
        const a = runHolderCommentAlertPass(db, nowSec);
        recordHolderCommentAlertRun(db, a, nowSec);
        if (!a.skipped && a.notices > 0) console.log(holderCommentAlertLogLine(a));
      } catch (e) {
        console.error("[engine] holder comment alert pass failed", e);
      }
      setTimeout(holderCommentsLoop, untilNextHcPass());
    };
    setTimeout(holderCommentsLoop, untilNextHcPass(170_000));
  }

  // --- AI 解读(Y18 / T41,2026-12-18) ------------------------------------------------------
  // 没有 ANTHROPIC_API_KEY 时整条不出现。有 key 时每 10 分钟一轮(格里第 540 秒),站点开关 ai_explain 开着才调模型:
  // 先看冻结了还没解读的周报,再看未平仓量前 200 里 1 小时变动 ≥ 15 分的市场(一轮最多 5 个),每次调用前按当天的
  // 次数(300)和花费上限(config ai_explain_daily_usd,默认 $5)停。结果只在管理页预览(lib/aiExplain.ts)。
  // **刻意不打心跳**。AI_EXPLAIN=0 关掉。
  if (process.env.AI_EXPLAIN !== "0" && aiExplainAvailable()) {
    const AI_STEP_MS = 600_000;
    const AI_OFFSET_MS = 540_000;
    const untilNextAiPass = (notBeforeMs = 0) => {
      const ms = Date.now() % AI_STEP_MS;
      let wait = ms < AI_OFFSET_MS ? AI_OFFSET_MS - ms : AI_STEP_MS - ms + AI_OFFSET_MS;
      while (wait < notBeforeMs) wait += AI_STEP_MS;
      return wait;
    };
    const aiExplainLoop = async () => {
      try {
        const r = await runAiExplainPass(db, Math.floor(Date.now() / 1000));
        if (r.ran > 0 || r.stopped) console.log(`[ai-explain] ran ${r.ran}, ok ${r.ok}${r.stopped ? `, stopped by daily ${r.stopped} cap` : ""}`);
      } catch (e) {
        console.error("[engine] ai explain pass failed", e instanceof Error ? e.message : "error");
      }
      setTimeout(aiExplainLoop, untilNextAiPass());
    };
    setTimeout(aiExplainLoop, untilNextAiPass(200_000));
  }

  // --- 疑似同一人的链上读数(下一轮脑暴 W18,2026-12-11) ---------------------------------
  // 每 10 分钟一轮,按 Polygon 节点的调用预算(一轮最多 60 次、2 分钟)读一批候选钱包的第一笔入金是谁打
  // 的,存进 wallet_chain、chain_addresses(lib/sameEntityChain.ts)。候选 = 同步出手够格的钱包对两边 +
  // 近 7 天大额、聪明钱成交最多的 300 个。默认用公共节点,只读新钱包;设了 ENTITY_RPC_URLS 不限。
  // 管理页「疑似同一人」卡片和(开关打开后)钱包页读它。
  //
  // 排在每个 10 分钟格的第 450 秒:做市商库存(第 390 秒)平时已经读完,跨平台价差(第 500 秒)用的是别的
  // 上游。首轮等到启动 200 秒之后。**刻意不打心跳**:只是研究读数,读不到不影响别的。
  // 日志:有错的轮次一行警告;读到东西的一天一行。
  const ENTITY_OFFSET_MS = 450_000;
  const untilNextEntityPass = (notBeforeMs = 0) => {
    const step = ENTITY_CHAIN.stepSec * 1000;
    const ms = Date.now() % step;
    let wait =
      ms < ENTITY_OFFSET_MS
        ? ENTITY_OFFSET_MS - ms
        : step - ms + ENTITY_OFFSET_MS;
    while (wait < notBeforeMs) wait += step;
    return wait;
  };
  let lastEntityLogDay = "";
  async function entityChainLoop() {
    try {
      const r = await runEntityChainPass(db);
      const day = new Date(r.at * 1000).toISOString().slice(0, 10);
      if (r.errors > 0) {
        console.warn(entityChainLogLine(r));
      } else if (r.funding > 0 && day !== lastEntityLogDay) {
        lastEntityLogDay = day;
        console.log(entityChainLogLine(r));
      }
    } catch (e) {
      console.error("[engine] same-entity chain pass failed", e);
    }
    setTimeout(entityChainLoop, untilNextEntityPass());
  }
  setTimeout(entityChainLoop, untilNextEntityPass(200_000));

  // --- 钱包「跟得上」评分(下一轮脑暴 W7,2026-12-11) ----------------------------------
  // 每 30 分钟问一次,离上一次满 6 小时才真算(lib/walletFollow.ts):近 90 天买入大额提醒晚 1、5、15
  // 分钟的价和合单推送那一刻的卖一价,扣吃单费,按钱包整张表重算。只读本地表,不调上游。/whales
  // 的「跟得上」列、钱包页的同名一块和个人规则「只推跟得上的钱包」读它。
  //
  // **刻意不打心跳**:只是展示和一个默认关的规则过滤,停了不该让 /api/health 变红。上一次算的时刻
  // 存在 config(wallet_follow_run),页面上旧了标琥珀。
  async function walletFollowLoop() {
    try {
      const r = maybeRunWalletFollowPass(db, Math.floor(Date.now() / 1000));
      if (r) {
        console.log(
          `[wallet-follow] ${r.wallets} wallets from ${r.rows} alerts + ${r.pushRows} pushes in ${r.ms} ms · ` +
            `${r.verdicts.followable} followable, ${r.verdicts.runsAway} runs away, ` +
            `${r.verdicts.unprofitable} unprofitable, ${r.verdicts.thin} thin`,
        );
      }
    } catch (e) {
      console.error("[engine] wallet follow pass failed", e);
    }
    setTimeout(walletFollowLoop, 30 * 60_000);
  }
  // 420s 首跑:排在大赢家出现记录(300s)、结算核对(320s 起)之后,本地表都已经开好。
  setTimeout(walletFollowLoop, 420_000);

  // --- 能力名单(R6,2026-12-24,lib/abilityList.ts) ------------------------------------
  // 每 10 分钟测最多 12 个钱包:各读一遍近一年的持仓(通常 2 次请求,最多 6 次),跑随机检验,再重排
  // 名单;一个钱包 7 天测一次,715 个池子钱包大约 10 小时测完一遍。检验每算 12 毫秒让出一次事件
  // 循环。默认只和现在的聪明钱池并排记录,不动提醒;**刻意不打心跳**(同上)。
  async function abilityLoop() {
    try {
      const r = await runAbilityPass({
        db,
        fetchPositions: (wallet, nowSec) =>
          fetchAbilityPositions(wallet, nowSec),
      });
      if (r) {
        console.log(
          `[ability] tested ${r.tested} wallet(s), ${r.failed} failed · ${r.listed} on the list · ${r.ms} ms`,
        );
      }
    } catch (e) {
      console.error("[engine] ability pass failed", e);
    }
    setTimeout(abilityLoop, 10 * 60_000);
  }
  // 460s 首跑:排在跟得上评分(420s)之后,开机那几分钟不和别的循环挤上游。
  setTimeout(abilityLoop, 460_000);

  // --- 分段重推(R8,2026-12-24,lib/segmentPass.ts) --------------------------------------
  // 每 7 天用最近 50 天的聪明钱买入重推一次「分段优选」档的规则,每小时看一眼到没到时候。只读本地
  // 告警和结算,零上游;规则有进有出时给运维群一条。刻意不打心跳(同上)。
  async function segmentLoop() {
    try {
      const run = runSegmentPass(db);
      if (run) {
        console.log(
          `[segment] ${run.samples} sample(s) · tried ${run.tried} · train ${run.trainPassed} · passed ${run.passed} · +${run.added.length} -${run.removed.length}`,
        );
        const html = renderSegmentMessage(run);
        if (html) await sendOps?.(html);
      }
    } catch (e) {
      console.error("[engine] segment pass failed", e);
    }
    setTimeout(segmentLoop, 60 * 60_000);
  }
  // 520s 首跑:排在能力名单(460s)之后。
  setTimeout(segmentLoop, 520_000);

  // --- 跟单结论(Y21,T9,lib/followVerdict.ts) ---------------------------------------
  // 每 15 秒一轮:给 10 分钟内入库、还没有结论的大额 / 聪明钱买入(和推送模式的合单首发)读一次卖一价,
  // 按规则 v1 下结论存进 follow_verdicts。自己一个盘口读取器(每轮最多 8 次,同一个代币 30 秒内复用,
  // 1.5 秒超时),不占提醒循环的时间。每 10 分钟给已结算的补对错,每小时清 400 天以前的。只在 /alerts
  // 和 /manage 显示,不进推送、战绩页和对外接口;不打心跳。
  let lastVerdictSettle = 0;
  let lastVerdictPrune = 0;
  async function followVerdictLoop() {
    const nowSec = Math.floor(Date.now() / 1000);
    try {
      const r = await verdictPass.run(nowSec);
      if (r.written > 0 || r.deferred > 0) {
        console.log(
          `[follow-verdict] ${r.written} written (follow ${r.byVerdict.follow}, pricey ${r.byVerdict.pricey}, ` +
            `avoid ${r.byVerdict.avoid}, none ${r.byVerdict.none}), ${r.deferred} deferred, ${r.skipped} hedge` +
            (r.thresholds ? "" : " · thresholds not set"),
        );
      }
      if (nowSec - lastVerdictSettle >= 600) {
        lastVerdictSettle = nowSec;
        settleFollowVerdicts(db, nowSec);
      }
      if (nowSec - lastVerdictPrune >= 3600) {
        lastVerdictPrune = nowSec;
        pruneFollowVerdicts(db, nowSec);
      }
    } catch (e) {
      console.error("[engine] follow verdict pass failed", e);
    }
    setTimeout(followVerdictLoop, 15_000);
  }
  setTimeout(followVerdictLoop, 45_000);

  // --- 结算风险分(Y24,T12,lib/settleRisk.ts) ---------------------------------------
  // 每 30 分钟一轮:行情快照里未平仓量前 500 的市场按规则 v1 打低 / 中 / 高并写原因,存进 settle_risk,
  // 每天一份快照进 settle_risk_day。退出深度要读盘口和持有人名单,每轮最多 60 个市场(3 个并发),
  // 读过的 6 小时内沿用。每天清一次 400 天以前的快照。公开要等开关 settle_risk_public(默认关);
  // 关着时只在 /manage 的回看卡上看得到。不打心跳。
  let lastSettleRiskPrune = 0;
  async function settleRiskLoop() {
    const nowSec = Math.floor(Date.now() / 1000);
    try {
      const r = await runSettleRisk(db, { nowSec });
      console.log(settleRiskLogLine(r));
      if (nowSec - lastSettleRiskPrune >= 86_400) {
        lastSettleRiskPrune = nowSec;
        pruneSettleRisk(db, nowSec);
      }
    } catch (e) {
      console.error("[engine] settle risk pass failed", e);
    }
    setTimeout(settleRiskLoop, SETTLE_RISK_STEP_SEC * 1000);
  }
  // 首轮在启动 11 分钟后:行情快照(第 620 秒)的第一轮已经写完,有市场可打分。
  setTimeout(settleRiskLoop, 660_000);

  // --- 聪明钱减仓提醒(Y16,T15,lib/myPositions.ts) -----------------------------------
  // 每小时一轮:开了提醒(position_exit_rules)的付费用户的钱包读一次持仓(全站最多 200 个,3 个并发),
  // 用户持有的那一边聪明钱 24 小时少了超过设定比例就进他的通知。站点开关 my_position_exit 默认关,
  // 关着时这一轮只记一行「没跑」。不打心跳。
  async function positionExitLoop() {
    const nowSec = Math.floor(Date.now() / 1000);
    try {
      const r = await runPositionExitPass(db, { nowSec });
      recordExitRun(db, r, nowSec);
      if (!r.skipped) console.log(positionExitLogLine(r));
    } catch (e) {
      console.error("[engine] position exit pass failed", e);
    }
    setTimeout(positionExitLoop, EXIT_STEP_SEC * 1000);
  }
  // 首轮在启动 13 分钟后:持仓快照和行情快照的第一轮都已经写完。
  setTimeout(positionExitLoop, 780_000);

  // --- 永续资金费率提醒(Y7,T28,lib/perps/funding.ts) --------------------------------
  // 每小时一轮:开了提醒(perps_funding_rules)的付费用户,按各自的门槛看最新行情里每个品种的每期费率,同一个
  // 品种 6 小时内只推一次。只读本地表,零上游。站点开关 perps_funding_alerts 默认关,关着时只记一行「没跑」。
  function perpsFundingLoop() {
    const nowSec = Math.floor(Date.now() / 1000);
    try {
      const r = runPerpsFundingPass(db, nowSec);
      recordFundingRun(db, r, nowSec);
      if (!r.skipped) console.log(perpsFundingLogLine(r));
    } catch (e) {
      console.error("[engine] perps funding pass failed", e);
    }
    setTimeout(perpsFundingLoop, FUNDING_STEP_SEC * 1000);
  }
  // 首轮在启动 14 分钟后:永续采集已经跑过十几轮行情。
  setTimeout(perpsFundingLoop, 840_000);

  // --- 跨平台价差(Coinglass 方向第五期 G18,2026-11-12) -----------------------------
  // /compare 要的 Kalshi 读数,每 10 分钟一轮(lib/kalshiSweep.ts):翻 Kalshi 开着的事件
  // 目录(两万多个,只放在这个进程的内存里,翻完一遍以后每 6 小时重翻),和行情快照里成交
  // 最大的 500 个事件按标题配对,给配上的前 200 个事件 20 个一批读 Kalshi 的报价,存进
  // cross_pair。问的是 Kalshi,不占 Polymarket 的额度;两次请求之间隔 400 毫秒。
  //
  // 排在每个 10 分钟格的第 500 秒:逐小时未平仓量的第二轮(第 450 秒起)和尾盘年化(第 350
  // 秒起)平时这时已经跑完,下一格的行情快照(第 620 秒)还没开始。一轮最多 4 分半:目录要
  // 重翻的那一轮最长,平时十来秒。首轮等到启动 180 秒之后的第一个这样的时刻:行情快照的
  // 第一轮已经写完,有事件可配。进程刚起来的头一两轮只翻目录,翻完一遍才配。
  //
  // **刻意不打心跳**,理由与行情快照相同。读到了多少在 /manage「健康度」页的行情快照卡上。
  // 日志:要警告的轮次(有一批报价没读到、超时、出错而什么都没读到)每轮一行警告;别的每个
  // 整点后的第一轮一行。
  const KALSHI_OFFSET_MS = 500_000;
  const untilNextKalshiPass = (notBeforeMs = 0) => {
    const step = KALSHI_STEP_SEC * 1000;
    const ms = Date.now() % step;
    let wait =
      ms < KALSHI_OFFSET_MS
        ? KALSHI_OFFSET_MS - ms
        : step - ms + KALSHI_OFFSET_MS;
    while (wait < notBeforeMs) wait += step;
    return wait;
  };
  const kalshiCatalog = createKalshiCatalog();
  let lastKalshiLogHour = -1;
  async function kalshiLoop() {
    try {
      const r = await runKalshiPass(db, kalshiCatalog);
      const hour = seriesHourOf(r.startedAt);
      if (kalshiNeedsWarn(r)) {
        console.warn(kalshiLogLine(r));
      } else if (hour !== lastKalshiLogHour) {
        lastKalshiLogHour = hour;
        console.log(kalshiLogLine(r));
      }
    } catch (e) {
      console.error("[engine] kalshi pass failed", e);
    }
    setTimeout(kalshiLoop, untilNextKalshiPass());
  }
  setTimeout(kalshiLoop, untilNextKalshiPass(180_000));

  // --- 流动性奖励(Z3,2026-12-18) -------------------------------------------------
  // /rewards 和市场卡的「流动性奖励」要的读数,每 30 分钟一轮(lib/rewards.ts):按每日奖励从高到低翻 CLOB
  // 奖励列表(一页 500 行),读到某页最后一行 < $1/天、翻到头或第 20 页就停,存进 rewards_latest 和
  // rewards_day。12-18 实测 15 页、16 秒上下。读完接着读每日奖励前 200 的市场的盘口、算估算门槛(Z4,
  // lib/rewardsBooks.ts),4 次请求,一两秒。
  //
  // 排在每个 30 分钟格的第 560 秒(第 9 分 20 秒、第 39 分 20 秒):问的是 CLOB,不和 gamma、data-api 的
  // 读数抢额度;10 分钟格里第 540 秒以后没有别的循环开跑。首轮等到启动 200 秒之后的第一个这样的时刻。
  //
  // **刻意不打心跳**,理由与行情快照相同。读到了多少在 /manage「健康度」页的行情快照卡上。
  // 日志:要警告的轮次(出错、读满页数上限、一页都没读到)每轮一行警告;别的每个整点后的第一轮一行。
  const REWARDS_OFFSET_MS = 560_000;
  const untilNextRewardsPass = (notBeforeMs = 0) => {
    const step = REWARDS_STEP_SEC * 1000;
    const ms = Date.now() % step;
    let wait =
      ms < REWARDS_OFFSET_MS
        ? REWARDS_OFFSET_MS - ms
        : step - ms + REWARDS_OFFSET_MS;
    while (wait < notBeforeMs) wait += step;
    return wait;
  };
  let lastRewardsLogHour = -1;
  async function rewardsLoop() {
    try {
      const r = await runRewardsPass(db);
      const hour = seriesHourOf(r.startedAt);
      const hourly = hour !== lastRewardsLogHour;
      lastRewardsLogHour = hour;
      if (rewardsNeedWarn(r)) {
        console.warn(rewardsLogLine(r));
      } else if (hourly) {
        console.log(rewardsLogLine(r));
      }
      // Z4:读完列表接着读每日奖励前 200 的市场的盘口(POST /books,4 次请求),算估算门槛,补一批事件品类
      // (lib/rewardsBooks.ts)。列表这一轮没读到也照样读:用的是上一轮还在列表上的市场。
      const b = await runRewardsBooks(db);
      if (rewardsBooksNeedWarn(b)) {
        console.warn(rewardsBooksLogLine(b));
      } else if (hourly) {
        console.log(rewardsBooksLogLine(b));
      }
    } catch (e) {
      console.error("[engine] rewards pass failed", e);
    }
    setTimeout(rewardsLoop, untilNextRewardsPass());
  }
  setTimeout(rewardsLoop, untilNextRewardsPass(200_000));

  // --- 永续采集(Y5,T7,lib/perps/loop.ts) -------------------------------------------
  // 每分钟 tickers(对齐到每分钟第 20 秒),每 5 分钟大户仓位一轮(约 50 秒,上一轮没跑完就跳过)。两条共用
  // 一个请求闸门(两次请求至少隔 250 毫秒)。config perps_collect 写 "0" 就停。只采集,不打心跳,不对外。
  const perpsCollector = new PerpsCollector(db);
  let lastPerpsLogHour = -1;
  const untilPerpsMinute = () => {
    const ms = Date.now() % 60_000;
    return ms < 20_000 ? 20_000 - ms : 80_000 - ms;
  };
  async function perpsTickLoop() {
    try {
      await perpsCollector.tick();
    } catch (e) {
      console.error("[engine] perps tick failed", e);
    }
    setTimeout(perpsTickLoop, untilPerpsMinute());
  }
  async function perpsPositionsLoop() {
    try {
      if (await perpsCollector.positions()) {
        const r = readPerpsRun(db);
        const hour = Math.floor(Date.now() / 3_600_000);
        if (r && (r.lastError || hour !== lastPerpsLogHour)) {
          lastPerpsLogHour = hour;
          console.log(perpsLogLine(r));
        }
        await perpsWhaleAfterRound();
      }
    } catch (e) {
      console.error("[engine] perps positions failed", e);
    }
    setTimeout(perpsPositionsLoop, PERPS_POSITIONS_SEC * 1000);
  }
  // --- 永续大户动作推送和关口 P2 的误报核对(Y8,T30,lib/perps/whaleAlerts.ts、falseCheck.ts) ------
  // 每轮仓位写完、事件认完以后:个人规则入队、Telegram 发一条(勾了 perps_whale 的目标,默认不勾);站点开关
  // perps_whale_alerts 默认关,关着时只把游标挪到最新。误报核对不看开关(关口读数就是为了决定开不开):每轮抽
  // 最多 2 个平仓、每小时最多 20 个,10 分钟后读 portfolio 核对,每分钟一次、和钱包页共用全站预算。
  async function perpsWhaleAfterRound() {
    const nowSec = Math.floor(Date.now() / 1000);
    try {
      const pass = runPerpsWhalePass(db, nowSec);
      let telegram: "sent" | "failed" | "none" = "none";
      if (pass.telegram) {
        const send = kindSender("perps_whale");
        if (send) {
          try {
            await send(pass.telegram);
            telegram = "sent";
          } catch (e) {
            telegram = "failed";
            console.error("[engine] perps whale telegram failed", e);
          }
        }
      }
      recordWhaleRun(db, { ...pass.result, telegram }, nowSec);
      if (!pass.result.skipped) console.log(perpsWhaleLogLine(pass.result));
    } catch (e) {
      console.error("[engine] perps whale pass failed", e);
    }
    try {
      sampleCloses(db, nowSec);
    } catch (e) {
      console.error("[engine] perps close sampling failed", e);
    }
  }
  async function perpsFalseCheckLoop() {
    try {
      if (isPerpsCollectOn(db)) {
        const r = await checkDueCloses(db, Math.floor(Date.now() / 1000), {
          read: (address) => perpsCollector.portfolio(address),
          take: () => portfolioBudget.take("check"),
        });
        if (r.checked || r.failed || r.gaveUp) console.log(falseCheckLogLine(r));
      }
    } catch (e) {
      console.error("[engine] perps false check failed", e);
    }
    setTimeout(perpsFalseCheckLoop, 60_000);
  }
  setTimeout(perpsFalseCheckLoop, 200_000);
  setTimeout(perpsTickLoop, untilPerpsMinute() + PERPS_TICK_SEC * 1000);
  setTimeout(perpsPositionsLoop, 150_000);
  // --- 永续成交与爆仓(Z5,lib/perps/trades.ts) ----------------------------------------
  // 每 2 分钟一轮(对齐到偶数分钟的第 40 秒,不和每分钟第 20 秒的行情挤在一起):成交额前 8 的品种每轮读,其余每
  // 10 分钟一次,一轮最多 30 个请求。过同一个闸门和 429 退避,开关跟着 perps_collect。有新爆仓、出错、读满上限或
  // 没轮到的品种时打一行日志,否则每小时一行。
  let lastTradesLogHour = -1;
  const untilTradesStep = () => {
    const step = PERPS_TRADES_STEP_SEC * 1000;
    const ms = Date.now() % step;
    return ms < 40_000 ? 40_000 - ms : step + 40_000 - ms;
  };
  async function perpsTradesLoop() {
    try {
      const r = await perpsCollector.trades();
      if (r) {
        const hour = Math.floor(Date.now() / 3_600_000);
        if (
          r.liqs ||
          r.error ||
          r.capped ||
          r.skipped ||
          r.rateLimited ||
          hour !== lastTradesLogHour
        ) {
          lastTradesLogHour = hour;
          console.log(perpsTradesLogLine(r));
        }
        await perpsLiqAfterRound();
      }
    } catch (e) {
      console.error("[engine] perps trades failed", e);
    }
    setTimeout(perpsTradesLoop, untilTradesStep());
  }
  // --- 永续爆仓提醒(Z7,lib/perps/liqAlerts.ts) ----------------------------------------
  // 每轮成交流水写完以后:频道规则(一串 ≥ $250k 或 5 分钟 ≥ $1M,同一品种同一方向 15 分钟冷却)记下提醒、
  // Telegram 发一条(勾了 perps_liquidation 的目标,默认不勾),Discord 从提醒表出事件;个人规则入队。站点开关
  // perps_liq_alerts 默认关,关着时只把游标挪到最新。
  async function perpsLiqAfterRound() {
    const nowSec = Math.floor(Date.now() / 1000);
    try {
      const pass = runPerpsLiqPass(db, nowSec);
      let telegram: "sent" | "failed" | "none" = "none";
      if (pass.telegram) {
        const send = kindSender("perps_liquidation");
        if (send) {
          try {
            await send(pass.telegram);
            telegram = "sent";
          } catch (e) {
            telegram = "failed";
            console.error("[engine] perps liquidation telegram failed", e);
          }
        }
      }
      recordLiqRun(db, { ...pass.result, telegram }, nowSec);
      if (!pass.result.skipped) console.log(perpsLiqLogLine(pass.result));
    } catch (e) {
      console.error("[engine] perps liquidation pass failed", e);
    }
  }
  setTimeout(perpsTradesLoop, untilTradesStep() + PERPS_TRADES_STEP_SEC * 1000);

  // --- 上游延迟曲线(/status,2026-11-04) --------------------------------------
  // 每分钟问一次 Polymarket 的 /v2/status,记一行(lib/upstreamLag.ts),/status 画近
  // 24 小时的曲线。对齐到每分钟的第 5 秒,不随这一轮花了多久漂:曲线上的缺口只该是
  // 引擎没在跑。结论变了才打一行日志(慢了 / 恢复了 / 判不了),不是每分钟一行。
  //
  // **刻意不打心跳**,理由与持仓快照相同。readUpstreamStatus 永不抛:没答上来也是
  // 一行读数(unreachable)。
  const LAG_OFFSET_MS = 5_000;
  // 下一个「某分钟的第 5 秒」:这一轮拖过了整分钟、在 0–5 秒之间结束时,等到这一分钟
  // 的第 5 秒,不跳过整整一分钟。
  const untilNextMinute = () => {
    const ms = Date.now() % 60_000;
    return ms < LAG_OFFSET_MS ? LAG_OFFSET_MS - ms : 60_000 - ms + LAG_OFFSET_MS;
  };
  let lastLagVerdict: string | null = null;
  async function upstreamLagLoop() {
    try {
      const r = await readUpstreamStatus();
      recordUpstreamLag(db, r);
      if (r.verdict !== lastLagVerdict) {
        const line =
          `[upstream-lag] ${r.verdict}` +
          (r.freshness?.lagSec != null
            ? ` · ${r.freshness.lagSec}s behind (${r.freshness.worst ?? "?"})`
            : "") +
          (r.error ? ` · ${r.error}` : "");
        if (r.verdict === "ok") console.log(line);
        else console.warn(line);
        lastLagVerdict = r.verdict;
      }
    } catch (e) {
      console.error("[engine] upstream lag record failed", e);
    }
    setTimeout(upstreamLagLoop, untilNextMinute());
  }
  setTimeout(upstreamLagLoop, untilNextMinute());

  // --- 涨跌模拟单(/updown)录制与结算循环(2026-10-13) ---------------------
  // 每 10 秒一拍:发现下一窗口市场、挂起 / 收尾各轮(每个市场一条 WebSocket 连接:
  // 挂起时开、收尾评估完覆盖率后关)、经 gamma 结算、裁剪。循环**始终**跳动,settings.enabled 只决定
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

  // --- Bot query loop (🎯 市场信号卡) ------------------------------------
  // DM the bot a Polymarket link / slug / conditionId → the market signal
  // card comes back as a reply (composition shared with /api/market, so bot
  // and dashboard can never disagree). Long-poll getUpdates; replies are
  // best-effort. SINGLE-POLLER: Telegram 409s a second concurrent getUpdates
  // consumer per token — in the documented dual-engine deployment run the
  // bot in ONE process only (same caution as the startup ping).
  if (cfg.telegramEnabled) {
    const BOT_POLL_GAP_MS = 2000;
    // Register the bot's menu commands (the ☰ button next to the input box)
    // — idempotent, fire-and-forget: a registration failure only costs the
    // menu, DM'ing the bot still works.
    //
    // /login 排第一(2026-09-15):它是这条链路体验上唯一能优化的一环 ——
    // Telegram 不允许 bot 主动给未交互过的用户发消息,而深链 ?start= 的 payload
    // 只在「首次打开该 bot」时自动发送,老用户点深链只会进到聊天界面。所以必须
    // 由用户在 TG 侧发起一次动作,菜单把那次动作从「打字」压到「点一下」。
    // (让网页自动完成登录不行 —— 会把会话固定攻击放回来,见 lib/linkCodes.ts。)
    fetch(`https://api.telegram.org/bot${cfg.telegramBotToken}/setMyCommands`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        commands: [
          { command: "login", description: "🔑 获取网页登录链接" },
          { command: "connect", description: "连接 Telegram 到已登录的网站账户" },
          { command: "card", description: "🎯 市场信号卡：查询任意市场" },
          { command: "wallet", description: "👛 钱包卡：发钱包地址查评分、战绩、盈亏、大仓" },
          { command: "holdings", description: "🐋 聪明钱持仓榜前 5" },
          { command: "help", description: "使用说明" },
        ],
      }),
      signal: AbortSignal.timeout(10_000),
    })
      .then((r) => {
        if (!r.ok) throw new Error(`setMyCommands ${r.status}`);
        console.log("[bot] menu commands registered (/login /connect /card /wallet /holdings /help)");
      })
      .catch((e) => console.error("[bot] setMyCommands failed:", e));
    const getUpdatesFn = async (offset: number): Promise<BotUpdate[]> => {
      const url =
        `https://api.telegram.org/bot${cfg.telegramBotToken}/getUpdates` +
        `?offset=${offset}&timeout=20&allowed_updates=%5B%22message%22%5D`;
      const res = await fetch(url, { signal: AbortSignal.timeout(25_000) });
      if (!res.ok) throw new Error(`getUpdates ${res.status}`);
      const j = (await res.json()) as { ok: boolean; result?: BotUpdate[] };
      return j.ok && Array.isArray(j.result) ? j.result : [];
    };
    async function botLoop() {
      try {
        const r = await runBotCycle(db, {
          getUpdatesFn,
          // Reply goes to the ASKING chat, not the alert channel — fresh
          // creds per send with the chat id swapped in.
          send: (chatId, html, buttons) =>
            sendMessage(
              { botToken: cfg.telegramBotToken, chatId: String(chatId) },
              html,
              buttons ? { buttons } : {},
            ),
          buildCard: (cid) => buildMarketCard(db, cid),
          resolve: (input) => resolveMarketInput(input),
          publicUrl: cfg.publicUrl,
        });
        if (r.cards > 0) {
          console.log(`[bot] answered ${r.cards} market-card query(ies)`);
        }
      } catch (e) {
        console.error("[bot] cycle error", e);
      }
      setTimeout(botLoop, BOT_POLL_GAP_MS);
    }
    setTimeout(botLoop, 10_000);
  }

  // --- X (Twitter) auto-broadcast loop ------------------------------------
  // alerts 表即队列的纯消费侧(lib/xBroadcast 文件头有完整架构论证):
  // 60s 一轮消费大单/共识告警,10 分钟一次赛前聚合扫描,周一 13:00 UTC 后
  // 发一条周报图卡。X 侧任何失败只记日志 —— 与 Telegram 主链路物理隔离。
  // 预算:本地 $X_MONTHLY_BUDGET_USD 台账 fail-closed(xQuota),X 后台的
  // spending cap 是第二道保险。
  if (cfg.xAppConfigured) {
    const X_LOOP_MS = 60_000;
    const PREGAME_GAP_MS = 10 * 60_000;
    let lastPregameAt = 0;
    // 发帖凭据每轮解析(不缓存):/manage 里切换授权账号后,下一轮 ≤60s
    // 自动改用新账号,无需重启引擎。client 按凭据缓存,凭据没变就复用同一个。
    let cached: {
      token: string;
      client: ReturnType<typeof createXClient>;
    } | null = null;
    let warnedNoCreds = false;
    async function xLoop() {
      try {
        const creds = resolveXCreds(db, cfg);
        if (!creds) {
          // 没有任何可用账号:静默待命(只提示一次,不刷屏)。授权一个账号
          // 或补上 .env 的 access token 后,下一轮自动开工。
          if (!warnedNoCreds) {
            warnedNoCreds = true;
            console.log(
              "[engine] X broadcast idle — no authorized account yet (授权入口:/manage 的「𝕏 播报账号」区)",
            );
          }
          beat(db, "x_broadcast");
          setTimeout(xLoop, X_LOOP_MS);
          return;
        }
        warnedNoCreds = false;
        if (!cached || cached.token !== creds.accessToken) {
          cached = {
            token: creds.accessToken,
            client: createXClient({
              apiKey: cfg.xApiKey,
              apiSecret: cfg.xApiSecret,
              accessToken: creds.accessToken,
              accessSecret: creds.accessSecret,
            }),
          };
          console.log(
            `[engine] X broadcast posting as ${creds.screenName ? `@${creds.screenName}` : "(env token)"} (${creds.source})`,
          );
        }
        const xClient = cached.client;
        // 内容类型开关、数字参数与文案模板每轮读一次(与凭据同款即时性):
        // /manage 上关掉某类/改了上限、预算或文案,下一轮就按新值执行,
        // 无需重启。
        const kinds = getXKindSwitches(db);
        const params = getXBroadcastParams(db, {
          budgetUsd: cfg.xMonthlyBudgetUsd,
          whaleMinTradeUsd: cfg.xMinTradeUsd,
        });
        const templates = getXTemplates(db);
        const spendCaps = {
          dailySpendCapUsd: params.dailySpendCapUsd,
          weeklySpendCapUsd: params.weeklySpendCapUsd,
        };
        const posted = await runXBroadcastCycle({
          db,
          client: xClient,
          budgetUsd: params.budgetUsd,
          minTradeUsd: params.whaleMinTradeUsd,
          whaleDailyCap: params.whaleDailyCap,
          consensusDailyCap: params.consensusDailyCap,
          whaleSirenUsd: params.whaleSirenUsd,
          templates,
          ...spendCaps,
          kinds,
        });
        if (kinds.pregame && Date.now() - lastPregameAt >= PREGAME_GAP_MS) {
          lastPregameAt = Date.now();
          await runPregameCycle({
            db,
            client: xClient,
            getMeta: (cids) => getMarketMeta(db, cids),
            budgetUsd: params.budgetUsd,
            dailyCap: params.pregameDailyCap,
            minH: params.pregameMinH,
            maxH: params.pregameMaxH,
            template: templates.pregame,
            ...spendCaps,
          });
        }
        const weekly = kinds.weekly
          ? await maybeWeeklyPost({
              db,
              client: xClient,
              ogOrigin: cfg.xOgOrigin,
              publicUrl: cfg.publicUrl,
              budgetUsd: params.budgetUsd,
              postUtcHour: params.weeklyUtcHour,
              template: templates.weekly,
              movesCard: kinds.weeklyMoves,
              ...spendCaps,
            })
          : false;
        // 市场脉搏日帖(日榜/分歧,默认全关):昨日聚合就绪且到设定时刻后
        // 各至多一帖。数据与 /pulse 页同源(buildPulse,零上游)。
        const pulsePosted =
          kinds.pulse || kinds.divergence
            ? await runPulseCycle({
                db,
                client: xClient,
                budgetUsd: params.budgetUsd,
                postUtcHour: params.pulseUtcHour,
                kinds: { pulse: kinds.pulse, divergence: kinds.divergence },
                templates: {
                  pulse: templates.pulse,
                  divergence: templates.divergence,
                },
                ...spendCaps,
              })
            : 0;
        // 结算战报(默认关):给已发过的信号帖 self-reply 补结果。放在
        // 播报之后 —— 新信号的时效性永远优先于回顾旧信号。
        const settled = kinds.settled
          ? await runSettledCycle({
              db,
              client: xClient,
              budgetUsd: params.budgetUsd,
              dailyCap: params.settledDailyCap,
              template: templates.settled,
              ...spendCaps,
            })
          : 0;
        // 每日战报榜(默认关):到点后把昨日战果聚成一条**主帖**。与上面的
        // self-reply 是两层 —— 那层是挂在原帖下的凭证,这层负责让它被看见
        // (自回复在 X 上没有独立分发,见 lib/xScorecard 文件头)。
        const card = kinds.scorecard
          ? await runScorecardCycle({
              db,
              client: xClient,
              budgetUsd: params.budgetUsd,
              postUtcHour: params.scorecardUtcHour,
              template: templates.scorecard,
              ...spendCaps,
            })
          : false;
        // 事件复盘帖(Y28,默认关):最近 3 天定稿的复盘,一轮至多一帖,一天至多 2 帖,配复盘图、不带链接。
        const recapPosted = kinds.recap
          ? await maybeRecapPost({
              db,
              client: xClient,
              ogOrigin: cfg.xOgOrigin,
              budgetUsd: params.budgetUsd,
              template: templates.recap,
              ...spendCaps,
            })
          : false;
        // 账号活跃度打点(/manage 据此显示「最近发帖」)。只对库里的授权
        // 账号打点 —— env 回退模式没有对应的行。
        if (
          creds.source === "db" &&
          creds.userId &&
          (posted > 0 || weekly || settled > 0 || pulsePosted > 0 || card || recapPosted)
        ) {
          markPosted(db, creds.userId, Math.floor(Date.now() / 1000));
        }
        // 心跳:beat 表示"这轮跑完了"。x_broadcast 不在 health 的期望清单里
        // (可选功能,未配置的部署不该因它报 stale),有 beat 时按默认阈值判活。
        beat(db, "x_broadcast");
      } catch (e) {
        console.error("[engine] x broadcast cycle error", e);
      }
      setTimeout(xLoop, X_LOOP_MS);
    }
    // 错峰启动:consensus 30s / evidence 60s / backfill 90s 之间。
    setTimeout(xLoop, 45_000);
    // 启动日志打的是**生效值**(库里的后台配置优先,env 只是默认):值本身
    // 每轮可变,这行只描述开工时刻的状态。
    const bootParams = getXBroadcastParams(db, {
      budgetUsd: cfg.xMonthlyBudgetUsd,
      whaleMinTradeUsd: cfg.xMinTradeUsd,
    });
    console.log(
      `[engine] X broadcast enabled · 60s cadence · budget $${bootParams.budgetUsd}/mo · whale floor $${bootParams.whaleMinTradeUsd} · params live-tunable via /manage`,
    );
  }

  // --- 对外信号投递循环(第七个循环,批次 1) -----------------------------
  // 消费 strategy_signals 台账、扇出到已配置的通道。信号产生(followCycle)
  // 与投递在此彻底解耦:通道一个都没配时循环整个不启动(fail-closed),
  // 引擎其余六个循环零感知。幂等/失败语义见 lib/signalDelivery.ts 文件头。
  {
    const DELIVERY_INTERVAL_MS = 30_000;
    // 策略信号通道 = 每个勾了 strategy 的投递目标一条。延迟(免费/付费分层
    // 的唯一杠杆)从全局配置下沉成了目标自己的属性 —— 同一批信号可以既
    // 实时发 VIP 群、又延迟 15 分钟发公开频道,后台随时改。
    //
    // ⚠️ key 取 target.deliveryKey 而不是现编:signal_deliveries 主键含
    // channel,换键会把历史上投过的信号全部重投一遍。从 env 迁过来的两行因此
    // 在 delivery_key 列里保留了现网原键(tg_paid / tg_public),详见 lib/tgTargets。
    const buildTgChannels = (): DeliveryChannel[] =>
      resolveTargets(db)
        .filter((t) => t.kinds.strategy)
        .map((t) => ({
          key: t.deliveryKey,
          minEmitAgeSec: t.delayMin * 60,
          // 逐档订阅(2026-09-15):null = 收全部已开启对外投递的档,
          // 现网两条广播频道就是这个值。
          strategyKeys: t.strategyKeys,
          send: async (html: string) => {
            try {
              await sendMessage(t.creds, html);
              if (t.id != null) markSendResult(db, t.id, { ok: true });
            } catch (e) {
              if (t.id != null) {
                markSendResult(db, t.id, {
                  ok: false,
                  error: e instanceof Error ? e.message : String(e),
                });
              }
              // 原样抛:signalDelivery 自己有 claim 回滚 / 毒消息语义,
              // 这里只负责记账,不改变它的失败处理。
              throw e;
            }
          },
        }));
    // 循环无条件启动:webhook 端点是运行时经 admin API 登记的 DB 行,每轮
    // 重新拉取 —— 新登记的端点 30s 内生效,零重启。TG 通道一个没配且当轮
    // 也无 webhook 时,runDeliveryCycle 对空通道数组是纯 no-op。
    async function deliveryLoop() {
      try {
        // 熔断通报走运营者告警频道(best-effort):订户端点死了,沉默是
        // 最贵的故障形态。策略投递与 bus 分流共用这一个通报口。
        const notifyDisabled = (
          endpoint: { id: number; url: string },
          error: string,
        ) => {
          sendOps?.(
            `⚠️ webhook 端点 #${endpoint.id} 连续失败已熔断停用(${error})\n${endpoint.url}`,
          ).catch(() => {});
        };
        const checkHealth = () => ({
          ok: evaluateHealth(
            getHeartbeats(db),
            Math.floor(Date.now() / 1000),
            getEngineStart(db),
          ).ok,
        });
        const webhookChannels = listActiveWebhooks(db)
          // 策略投递只给「想要 strategy」的端点:key 授权 ∧ 端点勾选
          // (存量端点勾选为 NULL = 仅策略,行为不变)。bus 类型走下方
          // runBusWebhookCycle 按 sourceType 分流 —— 2026-08-19 起两条轨并行。
          .filter((ep) => webhookWantsType(ep, "strategy"))
          .map((ep) =>
            makeWebhookChannel(db, ep, {
              onDisabled: notifyDisabled,
            }),
          );
        // 每轮重建:后台改了目标/开关/延迟,30s 内自动生效 —— 与
        // webhook 端点每轮重新拉取同一套即时性承诺。
        const channels = [...buildTgChannels(), ...webhookChannels];
        if (channels.length > 0) {
          const r = await runDeliveryCycle({
            db,
            channels,
            publicUrl: cfg.publicUrl,
            // 引擎停跳时冻结投递(宁静默不误导)。delivery 自己的 beat 在
            // 循环末尾无条件打点,冻结轮也算活着 —— 停跳判定只由其余循环触发。
            checkHealth,
          });
          if (r.sent > 0) {
            console.log(`[delivery] pushed ${r.sent} message(s)`);
          }
          if (r.skippedStale > 0) {
            console.warn(
              `[delivery] ${r.skippedStale} stale signal(s) skipped (never pushed — too old to act on)`,
            );
          }
          // 每日存证 digest 搭投递载波(day-gated,claim-first),发公开频道。
          // fire-and-forget:存证失败绝不扰动投递节奏。
          maybeDailySignalDigest(db, sendOps)
            .then((d) => {
              if (d?.sent) {
                console.log(
                  `[digest] 存证 ${d.day} · ${d.count} 条 · ${d.digest.slice(0, 16)}…` +
                    (d.paramsChanged === true ? " · ⚠️ 参数指纹变了" : ""),
                );
              }
            })
            .catch((e) => console.error("[digest] 存证推送失败", e));
        }
        // 内容引擎产物发 TG(日榜/战报/周报)。搭投递载波的理由与存证 digest
        // 逐字相同:同一条 30s 循环、同一套 claim-first 日门、同样 fire-and-
        // forget。**放在 channels 判空之外**——内容三类走的是自己的 kind
        // sender,与「有没有策略投递通道」无关;放里面等于让一个不相干的
        // 条件把它们关掉(存证 digest 至今就吃着这个亏)。
        // 周报存档(下一轮脑暴 W15):周一 01:00 UTC 以后冻上一周,放在 TG 周报之前,让它读得到。
        // 平时只读一个标记就返回;出错只打日志,周报照旧现算。
        try {
          const frozen = freezeWeeklyReports(db, Math.floor(Date.now() / 1000));
          if (frozen > 0) console.log(`[weeklyArchive] 冻结了 ${frozen} 周的周报`);
        } catch (e) {
          console.error("[weeklyArchive] 冻结失败", e);
        }
        // 指数定稿(Y27,T16,lib/indices.ts):前一天的数在 UTC 00:20 定稿(结算清零额 08:10),首次运行
        // 从数据最早的那天回填(一轮最多 120 天、20 秒)。平时只读四个游标就返回;出错只打日志。
        try {
          const r = freezeIndices(db, Math.floor(Date.now() / 1000));
          if (r.rows > 0 || r.more || Object.values(r.byIndex).some((b) => b.days > 0))
            console.log(freezeLogLine(r));
        } catch (e) {
          console.error("[indices] 定稿失败", e);
        }
        // 每日鲸鱼故事(R17,lib/story.ts):UTC 1 点以后挑一次,存成草稿,把预览和文案发给运营者;公开不
        // 公开只由他点。平时读一个标记就返回。不等它:核对成交要读上游。
        maybeDailyStory(db, {
          readTrades: (q) =>
            getWalletTrades(
              {
                wallet: q.wallet,
                condition: q.conditionId,
                start: q.start,
                end: q.end,
                takerOnly: false,
              },
              { maxPages: 4 },
            ),
          getMeta: accumMetaReader(db),
          base: cfg.publicUrl,
          send: async (m) => {
            await makeKindSender(db, "ops", {
              sender: (creds, html) =>
                sendMessage(creds, html, {
                  buttons: m.buttons,
                  preview: m.preview ?? undefined,
                }),
            })?.(m.html);
          },
        })
          .then((day) => {
            if (day) console.log(`[story] ${day} 挑好了,等运营者过目`);
          })
          .catch((e) => console.error("[story] 挑故事失败", e));
        // 事件复盘定稿(Y28,T18,lib/eventRecap.ts):大事件最后一个市场结算满 24 小时后定稿一页,
        // 之后不改。十分钟看一次(一轮最多 5 页);出错只打日志。
        if (Date.now() - lastRecapCheckAt >= RECAP_CHECK_GAP_MS) {
          lastRecapCheckAt = Date.now();
          try {
            const r = freezeRecaps(db, Math.floor(Date.now() / 1000));
            if (r.frozen.length > 0)
              console.log(`[recap] 定稿 ${r.frozen.length} 页:${r.frozen.join(", ")}`);
          } catch (e) {
            console.error("[recap] 定稿失败", e);
          }
        }
        runTgContentCycle({
          db,
          senders: {
            pulse: sendPulseContent,
            scorecard: sendScorecardContent,
            weekly: sendWeeklyContent,
            moves: sendMovesContent,
            overview: sendOverviewContent,
          },
          publicUrl: cfg.publicUrl,
        })
          .then((n) => {
            if (n > 0) console.log(`[tgContent] 发出 ${n} 条内容帖`);
          })
          .catch((e) => console.error("[tgContent] 循环异常", e));
        // bus 类型的 webhook 分流(独立于 TG/策略通道,勾了类型才投;
        // 冻结纪律同上,内部自吞失败,永不抛)。
        const busR = await runBusWebhookCycle(db, {
          checkHealth,
          onDisabled: notifyDisabled,
        });
        if (busR.sent > 0) {
          console.log(`[delivery] webhook bus pushed ${busR.sent} event(s)`);
        }
        beat(db, "delivery");
      } catch (e) {
        console.error("[delivery] cycle error", e);
      }
      setTimeout(deliveryLoop, DELIVERY_INTERVAL_MS);
    }
    // 45s 首跑:错开 consensus(30s)/evidence(60s),且首轮 followCycle
    // (最早 30s+)落台账前投递本来就无事可做。
    setTimeout(deliveryLoop, 45_000);
    const bootTg = buildTgChannels();
    console.log(
      bootTg.length > 0
        ? `[delivery] signal delivery loop enabled (${bootTg
            .map((c) => `${c.key}@${c.minEmitAgeSec / 60}min`)
            .join(", ")} + runtime webhooks)`
        : "[delivery] delivery loop running (无 TG 策略信号目标 — 仅 webhook;在 /manage 的「TG 推送」里添加目标并勾选「策略信号」即可启用)",
    );
  }

  // --- Dead-man's switch: outbound health ping ---------------------------
  // The heartbeat digest and /api/health both go SILENT when the engine dies
  // — by design an external service must notice the silence. With
  // HEALTHCHECK_PING_URL set (healthchecks.io / Uptime Kuma push monitor),
  // the engine GETs the URL every minute while every loop is fresh; a hang or
  // death stops the pings and the service alerts the operator through a
  // channel independent of this process AND of Telegram. Skipping the ping on
  // stale loops (instead of pinging "I'm half alive") is what turns a silent
  // loop hang into the same alarm as full process death.
  if (cfg.healthcheckPingUrl) {
    const HEALTH_PING_INTERVAL_MS = 60_000;
    async function healthPingLoop() {
      try {
        const report = evaluateHealth(
          getHeartbeats(db),
          Math.floor(Date.now() / 1000),
          getEngineStart(db),
        );
        if (report.ok) {
          const res = await fetch(cfg.healthcheckPingUrl, {
            signal: AbortSignal.timeout(10_000),
          });
          if (!res.ok) throw new Error(`ping ${res.status}`);
        } else {
          console.warn(
            `[health] skip external ping — ${
              report.staleLoops.length
                ? `stale loops: ${report.staleLoops.join(",")}`
                : (report.reason ?? "unhealthy")
            }`,
          );
        }
      } catch (e) {
        console.error("[health] external ping failed", e);
      }
      setTimeout(healthPingLoop, HEALTH_PING_INTERVAL_MS);
    }
    // First ping after the startup stagger (consensus 30s, backfill 90s) so a
    // fresh boot doesn't spend its first minutes "unhealthy" for no reason.
    setTimeout(healthPingLoop, 120_000);
    console.log("[health] dead-man's switch ping enabled (60s cadence)");
  }
}
