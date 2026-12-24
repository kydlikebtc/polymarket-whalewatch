import Database from "better-sqlite3";
import { settleWon } from "./outcomeStats";
import { normalizeStoredCategories } from "./categoryMigration";
import { initializeIdentitySchema } from "./identitySchema";
import { initializeDiscordSchema } from "./discordSchema";
import { initializeBillingSchema } from "./billingSchema";
import { initializeApiPlanSchema } from "./apiPlanSchema";
import { initializePartnerSchema } from "./partnersSchema";
import { initializeNotificationsSchema } from "./notifications";
import { initializeWebPushSchema } from "./webPush";
import { initializeSwitchLogSchema } from "./switchLog";
import { initializeSavedScreensSchema } from "./savedScreensSchema";
import { initializeMyPositionsSchema } from "./myPositionsSchema";
import { initializeIndicesSchema } from "./indicesSchema";
import { initializeEventRecapSchema } from "./eventRecapSchema";
import { initializeStorySchema } from "./storySchema";
import { initializePositionMetaSchema } from "./positionMeta";
import { initializeChainFillsSchema } from "./chainFills";
import { initializeAlertLatencySchema } from "./alertLatency";
import { initializePerpsSchema } from "./perps/store";
import { initializePerpsFundingSchema } from "./perps/fundingSchema";
import { initializePerpsBoardSchema } from "./perps/boardSchema";
import { initializeLadderSchema } from "./ladderSchema";
import { initializeNewMarketsSchema } from "./newMarketsSchema";
import { initializeHolderCommentsSchema } from "./holderCommentsSchema";
import { initializeSportsScoresSchema } from "./sportsScoresSchema";
import { initializeWalletGroupsSchema } from "./walletGroupsSchema";
import { initializeAiExplainSchema } from "./aiExplainSchema";
import { initializePerpsWhaleSchema } from "./perps/whaleSchema";
import { initializePerpsLiqSchema } from "./perps/liqSchema";
import { initializeSettleRiskSchema } from "./settleRiskSchema";
import { initializeAbilitySchema } from "./abilitySchema";
import { initializePageVisitSchema } from "./pageVisitSchema";
import { initializeSegmentSchema } from "./segmentSchema";
import { initializeFollowVerdictSchema } from "./followVerdictSchema";
import { initializeOnboardingSchema } from "./onboarding";
import { initializeWeeklyArchiveSchema } from "./weeklyArchive";
import { initializeUpdownSchema } from "./updown/schema";
import { initializeSeriesSchema } from "./seriesSchema";
import { initializeRewardsSchema } from "./rewardsSchema";

/**
 * alerts.payload 里的 conditionId(成交告警与组告警都放在顶层),转小写;不是合法
 * JSON 的行给 NULL,不让坏行把建索引或写入弄挂。idx_alerts_market 建在这个表达式
 * 上,查询里必须一字不差地用它,SQLite 才认得出、走得到索引(2026-11-04,大赢家
 * 回溯要按市场查历史告警;用 LIKE 扫,20 万行一个钱包要 0.4 秒)。
 */
export const ALERT_MARKET_EXPR =
  "lower(CASE WHEN json_valid(payload) THEN json_extract(payload, '$.conditionId') END)";

/** 同上,按成交的钱包查(idx_alerts_wallet):钱包页每次打开都要数近 30 天的提醒,爬虫一天开几千次(R15)。 */
export const ALERT_WALLET_EXPR =
  "lower(CASE WHEN json_valid(payload) THEN json_extract(payload, '$.proxyWallet') END)";

/**
 * 给按天存档里还没有事件 slug 的行补上(加列那一次,见上)。一个 condition_id 在几张表里的
 * slug 取哪个都一样(市场只属于一个事件),先放进一张带主键的临时表再一次更新,不做逐行子查询
 * 扫大表。
 */
export function backfillDailyEventSlugs(db: Database.Database): void {
  db.exec(`
    CREATE TEMP TABLE IF NOT EXISTS _cid_event (condition_id TEXT PRIMARY KEY, event_slug TEXT NOT NULL);
    DELETE FROM _cid_event;
    INSERT OR IGNORE INTO _cid_event (condition_id, event_slug)
      SELECT condition_id, event_slug FROM smart_positions
       WHERE condition_id IS NOT NULL AND event_slug IS NOT NULL AND event_slug != '';
    INSERT OR IGNORE INTO _cid_event (condition_id, event_slug)
      SELECT condition_id, event_slug FROM smart_position_moves
       WHERE condition_id IS NOT NULL AND event_slug IS NOT NULL AND event_slug != '';
    INSERT OR IGNORE INTO _cid_event (condition_id, event_slug)
      SELECT condition_id, event_slug FROM token_map
       WHERE condition_id IS NOT NULL AND event_slug IS NOT NULL AND event_slug != '';
    INSERT OR IGNORE INTO _cid_event (condition_id, event_slug)
      SELECT condition_id, event_slug FROM market_daily
       WHERE condition_id IS NOT NULL AND event_slug IS NOT NULL AND event_slug != '';
    UPDATE smart_positions_daily
       SET event_slug = (SELECT e.event_slug FROM _cid_event e WHERE e.condition_id = smart_positions_daily.condition_id)
     WHERE event_slug IS NULL;
    DROP TABLE _cid_event;
  `);
}

export function openDb(path = "data.sqlite") {
  const db = new Database(path);
  db.pragma("journal_mode = WAL");
  db.exec(`
    CREATE TABLE IF NOT EXISTS seen_trades (dedup_key TEXT PRIMARY KEY, ts INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS smart_wallets (address TEXT PRIMARY KEY, score REAL, realized_pnl REAL, win_rate REAL, roi REAL, volume REAL, consistency REAL, is_whitelist INTEGER DEFAULT 0, updated_at INTEGER, source TEXT);
    CREATE TABLE IF NOT EXISTS token_map (token_id TEXT PRIMARY KEY, condition_id TEXT, question TEXT, outcome TEXT, slug TEXT, event_slug TEXT, updated_at INTEGER);
    CREATE TABLE IF NOT EXISTS alerts (id INTEGER PRIMARY KEY AUTOINCREMENT, type TEXT, dedup_key TEXT, payload TEXT, created_at INTEGER);
    CREATE TABLE IF NOT EXISTS config (key TEXT PRIMARY KEY, value TEXT);
    CREATE TABLE IF NOT EXISTS wallet_age (wallet TEXT PRIMARY KEY, first_ts INTEGER, fetched_at INTEGER);
    CREATE TABLE IF NOT EXISTS wallet_stats (wallet TEXT PRIMARY KEY, win_rate REAL, realized_pnl REAL, roi REAL, settled_count INTEGER, truncated INTEGER, markets_traded INTEGER, fetched_at INTEGER, economic_pnl REAL, wallet_income REAL, pnl_7d REAL, pnl_30d REAL, pnl_curve TEXT);
    CREATE TABLE IF NOT EXISTS market_meta (condition_id TEXT PRIMARY KEY, meta_json TEXT, fetched_at INTEGER);
    CREATE TABLE IF NOT EXISTS event_category (event_slug TEXT PRIMARY KEY, category TEXT, subcategory TEXT, fetched_at INTEGER);
    CREATE TABLE IF NOT EXISTS consensus_state (condition_id TEXT, outcome TEXT, wallet_count INTEGER, total_usd REAL, last_alert_ts INTEGER, PRIMARY KEY (condition_id, outcome));
    CREATE TABLE IF NOT EXISTS alert_outcomes (alert_id INTEGER PRIMARY KEY, price_10m REAL, price_1h REAL, price_24h REAL, resolved INTEGER DEFAULT 0, resolution_price REAL, won INTEGER, checked_at INTEGER);
    CREATE TABLE IF NOT EXISTS wallet_candidates (address TEXT NOT NULL, channel TEXT NOT NULL, condition_id TEXT NOT NULL, evidence_ts INTEGER, usd REAL, price REAL, note TEXT, title TEXT, slug TEXT, event_slug TEXT, outcome TEXT, created_at INTEGER, PRIMARY KEY (address, channel, condition_id));
    CREATE TABLE IF NOT EXISTS early_winner_scans (condition_id TEXT PRIMARY KEY, scanned_at INTEGER, trades_scanned INTEGER, truncated INTEGER);
    CREATE TABLE IF NOT EXISTS config_history (id INTEGER PRIMARY KEY AUTOINCREMENT, key TEXT NOT NULL, value TEXT, changed_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS pool_purges (address TEXT PRIMARY KEY, reason TEXT NOT NULL, purged_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS heartbeats (loop TEXT PRIMARY KEY, last_ts INTEGER NOT NULL, day TEXT NOT NULL, cycles INTEGER NOT NULL, max_gap_sec INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS cycle_metrics (id INTEGER PRIMARY KEY AUTOINCREMENT, loop TEXT NOT NULL, ts INTEGER NOT NULL, window_trades INTEGER, window_usd REAL, raw_groups INTEGER, contested_dropped INTEGER, fired INTEGER);
    CREATE INDEX IF NOT EXISTS idx_cycle_metrics_ts ON cycle_metrics(loop, ts);
    CREATE TABLE IF NOT EXISTS market_daily (day TEXT NOT NULL, condition_id TEXT NOT NULL, title TEXT, slug TEXT, event_slug TEXT, category TEXT, subcategory TEXT, trades INTEGER NOT NULL, volume_usd REAL NOT NULL, wallet_count INTEGER NOT NULL, top_outcome TEXT, one_sided REAL, small_usd REAL, small_net_usd REAL, small_top_outcome TEXT, whale_usd REAL, whale_net_usd REAL, whale_top_outcome TEXT, price_first REAL, price_last REAL, covered_from_sec INTEGER, truncated INTEGER DEFAULT 0, wash_usd REAL, max_fill_usd REAL, PRIMARY KEY (day, condition_id));
    CREATE INDEX IF NOT EXISTS idx_market_daily_day ON market_daily(day);
    CREATE TABLE IF NOT EXISTS follow_strategies (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, enabled INTEGER DEFAULT 1, params_json TEXT, created_at INTEGER, push_enabled INTEGER DEFAULT 0, retired_at INTEGER, retired_reading TEXT, push_resumed_at INTEGER);
    CREATE TABLE IF NOT EXISTS follow_positions (id INTEGER PRIMARY KEY AUTOINCREMENT, strategy_id INTEGER, condition_id TEXT, outcome TEXT, asset TEXT, outcome_index INTEGER, title TEXT, event_slug TEXT, entry_ts INTEGER, entry_price REAL, smart_avg_price REAL, size_usd REAL, shares REAL, status TEXT, exit_ts INTEGER, exit_price REAL, realized_pnl REAL, formation_ts INTEGER, formation_price REAL, markout_30m REAL, markout_2h REAL, exec_price REAL, exec_best_ask REAL, exec_filled_usd REAL, fee_usd REAL, book_cap_1c REAL, book_cap_3c REAL, UNIQUE(strategy_id, condition_id, outcome));
    CREATE TABLE IF NOT EXISTS strategy_signals (id INTEGER PRIMARY KEY AUTOINCREMENT, strategy_id INTEGER NOT NULL, position_id INTEGER, condition_id TEXT NOT NULL, outcome TEXT NOT NULL, outcome_index INTEGER, asset TEXT, title TEXT, slug TEXT, event_slug TEXT, formation_ts INTEGER NOT NULL, reference_price REAL, wallet_count INTEGER, total_net_usd REAL, entry_price REAL, size_usd REAL, emitted_at INTEGER NOT NULL, settled INTEGER DEFAULT 0, settled_ts INTEGER, exit_price REAL, won INTEGER, realized_pnl REAL, wallets_json TEXT, UNIQUE(strategy_id, condition_id, outcome));
    CREATE INDEX IF NOT EXISTS idx_strategy_signals_emitted ON strategy_signals(emitted_at);
    CREATE TABLE IF NOT EXISTS signal_deliveries (signal_id INTEGER NOT NULL, event TEXT NOT NULL, channel TEXT NOT NULL, delivered_at INTEGER, status TEXT NOT NULL, PRIMARY KEY (signal_id, event, channel));
    CREATE TABLE IF NOT EXISTS api_keys (id INTEGER PRIMARY KEY AUTOINCREMENT, key_hash TEXT NOT NULL UNIQUE, label TEXT NOT NULL, tier TEXT NOT NULL DEFAULT 'delayed', created_at INTEGER NOT NULL, revoked_at INTEGER, last_used_at INTEGER, bus_types TEXT);
    CREATE TABLE IF NOT EXISTS webhook_endpoints (id INTEGER PRIMARY KEY AUTOINCREMENT, api_key_id INTEGER NOT NULL, url TEXT NOT NULL, secret TEXT NOT NULL, active INTEGER DEFAULT 1, consecutive_failures INTEGER DEFAULT 0, last_error TEXT, created_at INTEGER NOT NULL, bus_types TEXT);
    CREATE TABLE IF NOT EXISTS bus_defs (id INTEGER PRIMARY KEY AUTOINCREMENT, source_type TEXT NOT NULL, label TEXT NOT NULL, params_json TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS bus_deliveries (bus_signal_id INTEGER NOT NULL, channel TEXT NOT NULL, status TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY (bus_signal_id, channel));
    CREATE TABLE IF NOT EXISTS market_tilt_history (condition_id TEXT NOT NULL, ts INTEGER NOT NULL, lead_outcome TEXT, minor_outcome TEXT, minor_net_usd REAL, tilt_pct REAL, PRIMARY KEY (condition_id, ts));
    CREATE TABLE IF NOT EXISTS x_posts (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, dedup_key TEXT NOT NULL, alert_id INTEGER, text TEXT NOT NULL, has_link INTEGER NOT NULL DEFAULT 0, est_cost_usd REAL NOT NULL DEFAULT 0, x_post_id TEXT, status TEXT NOT NULL, created_at INTEGER NOT NULL);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_x_posts_kind_dedup ON x_posts(kind, dedup_key);
    CREATE INDEX IF NOT EXISTS idx_x_posts_created_at ON x_posts(created_at);
    CREATE INDEX IF NOT EXISTS idx_token_map_condition ON token_map(condition_id);
    CREATE TABLE IF NOT EXISTS position_exit_sims (position_id INTEGER NOT NULL, rule TEXT NOT NULL, exited INTEGER NOT NULL, exit_offset_sec INTEGER, exit_price REAL, pnl REAL NOT NULL, PRIMARY KEY (position_id, rule));
    CREATE TABLE IF NOT EXISTS position_path_stats (position_id INTEGER PRIMARY KEY, points INTEGER NOT NULL, mae_cents REAL, mfe_cents REAL, fetched_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS x_accounts (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL UNIQUE, screen_name TEXT NOT NULL, access_token TEXT NOT NULL, access_secret TEXT NOT NULL, is_active INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, last_post_at INTEGER);
    CREATE TABLE IF NOT EXISTS bus_signals (id INTEGER PRIMARY KEY AUTOINCREMENT, source_type TEXT NOT NULL, dedup_key TEXT NOT NULL, condition_id TEXT, title TEXT, payload TEXT NOT NULL, emitted_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS market_window_cache (condition_id TEXT PRIMARY KEY, trades_json TEXT NOT NULL, newest_ts INTEGER NOT NULL, built_at INTEGER NOT NULL, truncated INTEGER NOT NULL DEFAULT 0, persisted_at INTEGER NOT NULL);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_bus_signals_type_dedup ON bus_signals(source_type, dedup_key);
    CREATE INDEX IF NOT EXISTS idx_bus_signals_emitted ON bus_signals(emitted_at);
    CREATE TABLE IF NOT EXISTS x_oauth_pending (oauth_token TEXT PRIMARY KEY, oauth_token_secret TEXT NOT NULL, created_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS tg_targets (id INTEGER PRIMARY KEY AUTOINCREMENT, label TEXT NOT NULL, bot_token TEXT NOT NULL, chat_id TEXT NOT NULL, kinds TEXT NOT NULL, delay_min INTEGER NOT NULL DEFAULT 0, paused INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, last_ok_at INTEGER, last_error TEXT, last_error_at INTEGER, consecutive_failures INTEGER NOT NULL DEFAULT 0, UNIQUE(bot_token, chat_id));
    CREATE TABLE IF NOT EXISTS walkforward_reports (id INTEGER PRIMARY KEY AUTOINCREMENT, created_at INTEGER NOT NULL, window_from INTEGER NOT NULL, window_to INTEGER NOT NULL, grid_size INTEGER NOT NULL, config_json TEXT NOT NULL, report_json TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS upstream_calls (bucket INTEGER NOT NULL, label TEXT NOT NULL, calls INTEGER NOT NULL DEFAULT 0, transient INTEGER NOT NULL DEFAULT 0, rate_limited INTEGER NOT NULL DEFAULT 0, errors INTEGER NOT NULL DEFAULT 0, ms INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (bucket, label));
    CREATE TABLE IF NOT EXISTS signal_digests (day TEXT PRIMARY KEY, digest TEXT NOT NULL, prev TEXT NOT NULL, count INTEGER NOT NULL, params_digest TEXT, created_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS skill_pool_daily (day TEXT NOT NULL, wallet TEXT NOT NULL, nc INTEGER NOT NULL, n_rows INTEGER NOT NULL, edge REAL NOT NULL, shrunk REAL NOT NULL, eligible INTEGER NOT NULL, computed_at INTEGER NOT NULL, PRIMARY KEY (day, wallet));
    CREATE INDEX IF NOT EXISTS idx_alerts_created_at ON alerts(created_at);
    CREATE INDEX IF NOT EXISTS idx_alerts_market ON alerts(${ALERT_MARKET_EXPR}, created_at);
    CREATE INDEX IF NOT EXISTS idx_alerts_wallet ON alerts(${ALERT_WALLET_EXPR}, created_at);
    CREATE INDEX IF NOT EXISTS idx_candidates_evidence_ts ON wallet_candidates(evidence_ts);
    CREATE INDEX IF NOT EXISTS idx_market_tilt_history_ts ON market_tilt_history(ts);
    CREATE INDEX IF NOT EXISTS idx_upstream_calls_bucket ON upstream_calls(bucket);
    CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY AUTOINCREMENT, tg_chat_id TEXT UNIQUE, tg_username TEXT, label TEXT, plan TEXT NOT NULL DEFAULT 'free', status TEXT NOT NULL DEFAULT 'active', created_at INTEGER NOT NULL, last_login_at INTEGER);
    CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
    CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);
    CREATE TABLE IF NOT EXISTS tg_link_codes (code TEXT PRIMARY KEY, tg_chat_id TEXT NOT NULL, tg_username TEXT, created_at INTEGER NOT NULL, consumed_at INTEGER);
    CREATE INDEX IF NOT EXISTS idx_link_codes_created ON tg_link_codes(created_at);
  `);
  // 上游调用计量的 4xx 计数(2026-12-11,下一轮脑暴 W9,lib/upstreamAlarm.ts):答 4xx(429 除外)
  // 的次数和这一分钟里最后一个这样的状态码。旧行是 0 和 NULL(那时没数),计量表只留 24 小时,
  // 一天以后全是新行。
  for (const col of [
    "client_errors INTEGER NOT NULL DEFAULT 0",
    "last_client_status INTEGER",
  ]) {
    try {
      db.prepare(`ALTER TABLE upstream_calls ADD COLUMN ${col}`).run();
    } catch {
      // column already present
    }
  }
  // 用户体系三表(2026-09-15,docs/plans/2026-09-15-user-system-design.md)。
  // 两处列约束是设计结论而非笔误,改之前请先读设计文档:
  //
  //   users.tg_chat_id **可空** —— dev 用户由 admin 在 /manage 创建、没有
  //     Telegram(它存在的意义是持有 API key)。SQLite 的 UNIQUE 不把 NULL 之间
  //     视作相等,多个 dev 用户因而天然共存;「必须有 chat_id」的约束下沉到
  //     登录路径(只有 upsertUserByTgChat 写这一列),不放在表结构上。
  //
  //   tg_link_codes.tg_chat_id **非空** —— 登录码由 bot 签发,签发那一刻归属
  //     就已确定,不存在「已签发但未认领」的中间态。正是这个中间态让反过来的
  //     流程(网页签发、任意点击者认领)可被会话固定攻击:攻击者签发码、诱导
  //     受害者点击,即可拿到受害者的 session。列上的 NOT NULL 是那条结论在
  //     schema 层的落点。

  // tg_targets 多租户化(2026-09-15 批次 2)。
  //
  //   owner_user_id —— NULL 表示**广播频道**(一对多,不属于任何人),这是正常
  //     状态,不是待填。用户私聊行才带 owner。注意与 api_keys 的刻意不对称:
  //     那边迁移后恒非空(每个 key 必有主),因为个人凭证和广播通道性质不同。
  //
  //   delivery_key —— NULL 表示按 `tg:${id}` 生成。现网两条 env 通道的历史键
  //     是 tg_public / tg_paid(lib/tgTargets.ts 注释写明「不能改」);批次 2
  //     把它们迁成真实 DB 行时必须保留旧键,否则 signal_deliveries 台账断代,
  //     所有已投递过的信号会被判成「未投递」而**重推一遍**。
  try {
    db.prepare("ALTER TABLE tg_targets ADD COLUMN owner_user_id INTEGER").run();
  } catch {
    // column already present
  }
  try {
    db.prepare("ALTER TABLE tg_targets ADD COLUMN delivery_key TEXT").run();
  } catch {
    // column already present
  }
  // 逐档订阅(2026-09-15):JSON 数组,元素是 followDisplaySettings.strategyKey()
  // (= 对外稳定档位码,手工档回退档名)。
  //
  //   NULL = 收**全部已开启对外投递的档**(push_enabled=1)。现网两条广播频道
  //     保持这个值,行为与加列前逐字一致 —— 加一列不该改变任何既有投递。
  //   []   = 一档都不收(合法状态:用户取消了所有勾选)。
  //
  // ⚠️ 存 code 不存 id:follow_strategies.id 是自增行号,同一档在新库是 7、
  // 在从 v1 升上来的库里是 9(见 lib/strategyCodes.ts 头注)。存 id 会在换一台
  // 部署时静默指向另一档 —— 那是「以为订了 A,其实收到 B」。
  try {
    db.prepare("ALTER TABLE tg_targets ADD COLUMN strategy_codes TEXT").run();
  } catch {
    // column already present
  }
  // api_keys 认主(2026-09-15 批次 3 迁移后恒非空)。存量 key 迁到 dev 用户名下,
  // 消除「NULL = 运营者手工发的」这一隐式语义 —— 留着它,每处查询都得写
  // `IS NULL OR = ?`,漏一处就是越权或漏查。
  try {
    db.prepare("ALTER TABLE api_keys ADD COLUMN owner_user_id INTEGER").run();
  } catch {
    // column already present
  }
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_tg_targets_owner ON tg_targets(owner_user_id);
    CREATE INDEX IF NOT EXISTS idx_api_keys_owner ON api_keys(owner_user_id);
  `);
  // 档位到期(2026-09-17,docs/plans/2026-09-17-monetization-design.md §5.2)。
  //   NULL = 不到期。free 恒为 NULL;paid/dev 由 grantPlan 写入。到期扫描
  //   (lib/users.ts expirePlans)挂在引擎清理槽,把到期行写回 free 并记台账。
  try {
    db.prepare("ALTER TABLE users ADD COLUMN plan_until INTEGER").run();
  } catch {
    // column already present
  }
  // 授予台账:只 INSERT,没有 UPDATE/DELETE 路径 —— 对账依据不能被改写。
  // 外键命名沿用 owner_user_id(2026-09-15 §3.3:x_accounts.user_id 是 X 平台
  // 的 uid,裸 user_id 会让读代码的人误判)。
  db.exec(`
    CREATE TABLE IF NOT EXISTS plan_grants (id INTEGER PRIMARY KEY AUTOINCREMENT, owner_user_id INTEGER NOT NULL, action TEXT NOT NULL, from_plan TEXT NOT NULL, to_plan TEXT NOT NULL, until_ts INTEGER, note TEXT, created_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_plan_grants_owner ON plan_grants(owner_user_id, id);
  `);
  // wallet_stats gained markets_traded (the high-frequency market-maker
  // classifier) after the table already shipped; add it to pre-existing DBs.
  // Harmless "duplicate column" on fresh DBs where CREATE TABLE already has it.
  try {
    db.prepare(
      "ALTER TABLE wallet_stats ADD COLUMN markets_traded INTEGER",
    ).run();
  } catch {
    // column already present
  }
  // ...and economic_pnl (2026-11-03): the all-in P/L read from the same
  // user-pnl request as the net P/L, shown beside the score and never in it.
  // No wallet_stats_v bump: nothing cached changes meaning, so old rows just
  // read NULL (unknown) until their next 24h refresh instead of the whole
  // pool refetching at once.
  try {
    db.prepare("ALTER TABLE wallet_stats ADD COLUMN economic_pnl REAL").run();
  } catch {
    // column already present
  }
  // ...and wallet_income (2026-11-06, round two U9): rebates, rewards, yield and
  // referrals from the same read, for the 「靠返佣奖励」 tag (lib/walletTags.ts).
  // Display only, same rule as economic_pnl: old rows read NULL until their
  // next refresh.
  try {
    db.prepare("ALTER TABLE wallet_stats ADD COLUMN wallet_income REAL").run();
  } catch {
    // column already present
  }
  // ...and pnl_7d / pnl_30d (2026-11-11, Coinglass phase 3 ⑥): how much the net
  // P/L moved over the last 7 and 30 days, from the same read (now a month-long
  // series, lib/walletStats.pnlChangeOver). Display only (/whales), same rule:
  // old rows read NULL until their next refresh.
  for (const col of ["pnl_7d", "pnl_30d"]) {
    try {
      db.prepare(`ALTER TABLE wallet_stats ADD COLUMN ${col} REAL`).run();
    } catch {
      // column already present
    }
  }
  // ...and pnl_curve (2026-11-14, charting item V23): the same month's daily
  // cumulative P/L points as JSON `[[ts, dollars], …]`, for the /whales 30-day
  // sparkline (lib/walletStats.pnlCurveOf). Display only, same rule: old rows
  // read NULL (no line) until their next refresh.
  try {
    db.prepare("ALTER TABLE wallet_stats ADD COLUMN pnl_curve TEXT").run();
  } catch {
    // column already present
  }

  // api_keys 增订阅范围(bus_types):JSON 数组,记录该 key 订阅哪些信号类型。
  // NULL = 全部(既有 key 的语义不变,升级不会让任何订阅方突然收不到数据)。
  try {
    db.prepare("ALTER TABLE api_keys ADD COLUMN bus_types TEXT").run();
  } catch {
    // column already present
  }
  // webhook_endpoints 增逐端点推送类型(bus_types,2026-08-19):JSON 数组。
  // NULL = **仅策略信号** —— 与 api_keys 的「NULL = 全部」刻意相反:存量端点
  // 若在总线开启的瞬间突然收到陌生事件类型,消费方 4xx 会累计连败直至熔断,
  // 反而砸掉它本来正常的策略投递。新类型必须显式勾选。
  try {
    db.prepare("ALTER TABLE webhook_endpoints ADD COLUMN bus_types TEXT").run();
  } catch {
    // column already present
  }
  // event_category gained subcategory(二级分类,2026-08-13:体育按 NBA/MLB/
  // 足球等联盟拆分,详见 lib/gamma.ts SUBCATEGORIES 与设计文档
  // docs/plans/2026-08-13-event-subcategory-design.md)。三态语义:NULL =
  // 老缓存行尚未按新税法回填(getEventCategories 视为 miss 懒回填),
  // '' = 已抓取但无二级(known-none,与 category 的 '' 同一纪律),
  // 其余 = 二级标签英文原文(展示层译中)。老库靠这条 ALTER 拿到列。
  try {
    db.prepare("ALTER TABLE event_category ADD COLUMN subcategory TEXT").run();
  } catch {
    // column already present
  }
  // 归到一级品类之前的原始标签(下一轮优化 R4,lib/categoryTaxonomy.ts):标签里没有一级品类的
  // 事件才有,别的是 NULL。
  try {
    db.prepare("ALTER TABLE event_category ADD COLUMN category_raw TEXT").run();
  } catch {
    // column already present
  }
  // smart_wallets gained source (first-discoverer channel attribution: which
  // pipeline put the wallet in the pool — 'leaderboard', 'category:<cat>',
  // 'discovered:<channel>') after the table shipped; add it to pre-existing
  // DBs (idempotent duplicate-column swallow, same as markets_traded above).
  try {
    db.prepare("ALTER TABLE smart_wallets ADD COLUMN source TEXT").run();
  } catch {
    // column already present
  }
  // wallet_candidates gained full market context (title / market slug / event
  // slug / outcome) after the table shipped — the evidence detail on /discovery
  // used to show only a 40-char truncated title inside the note. Legacy rows
  // start NULL (the UI falls back to the note) and heal by two paths: a
  // re-observation of the behavior refreshes them through recordEvidence, and
  // the engine's backfillEvidenceMarketContext pass fills the rest straight
  // from gamma (early_winner markets are scanned exactly once, so upsert-time
  // healing alone could never reach that channel's legacy rows).
  for (const col of ["title", "slug", "event_slug", "outcome"]) {
    try {
      db.prepare(`ALTER TABLE wallet_candidates ADD COLUMN ${col} TEXT`).run();
    } catch {
      // column already present
    }
  }
  // follow_positions gained the formation/markout attribution columns after the
  // table already shipped (P1 信号触发改造):formation_ts/formation_price 记录
  // 共识「形成时刻」与彼时价格,markout_30m/markout_2h 惰性回填形成后 30min/2h
  // 的市价 —— 量化「延迟成本」用。红线:这些列只用于归因展示,绝不参与
  // realized_pnl。同 markets_traded 的写法:老库 ALTER 补列,新库 CREATE TABLE
  // 已含 → "duplicate column" 静默。
  // exec_*:执行层归因(开仓瞬间盘口快照模拟吃单)。exec_price=模拟成交均价、
  // exec_best_ask=彼时最优卖价、exec_filled_usd=盘口实际能吃下的金额(<size_usd
  // = 薄盘部分成交)。红线同上:只归因展示,绝不参与 realized_pnl。
  for (const col of [
    "formation_ts INTEGER",
    "formation_price REAL",
    "markout_30m REAL",
    "markout_2h REAL",
    "exec_price REAL",
    "exec_best_ask REAL",
    "exec_filled_usd REAL",
    // 协议 taker 费(开仓时按成交价与 gamma feeSchedule 算)。null = 未知
    // (费率表缺失/市场 meta 拿不到),0 = 该市场确实免费。红线同 exec_*:
    // 只做归因展示,不改写 realized_pnl 的定义 —— 历史数字不被静默重写。
    // 老仓恒为 null:费率表是当前值而非成交时刻值,回填会造出一个看不出
    // 是估算的估算值。
    "fee_usd REAL",
    // 容量标尺(2026-08-28 第一梯队五件套):开仓瞬间 ask 簿的 +1¢/+3¢ 带内
    // 深度(USD)——「跟随资金吃穿该带之前的最大容量」。盘口无历史,老仓恒
    // null,不回填;红线同 exec_*:纯归因展示,不参与开仓判定与 realized_pnl。
    "book_cap_1c REAL",
    "book_cap_3c REAL",
  ]) {
    try {
      db.prepare(`ALTER TABLE follow_positions ADD COLUMN ${col}`).run();
    } catch {
      // column already present
    }
  }
  // market_daily 洗量/单笔最大(2026-08-28 第二梯队八件套):同钱包当日往返
  // 配对量(单腿口径,展示层 ×2/volume 得占比)与当日单笔最大名义额(无鲸
  // 异动的精确材料 —— whale_usd=0 挡不住 $30k 单)。老日份恒 NULL,不回填:
  // 聚合窗口早已滚出,回填只能造假数。
  for (const col of ["wash_usd REAL", "max_fill_usd REAL"]) {
    try {
      db.prepare(`ALTER TABLE market_daily ADD COLUMN ${col}`).run();
    } catch {
      // column already present
    }
  }
  // alert_outcomes 10 分钟标记(2026-08-28 八件套):价格影响持久性的「初动」
  // 端。历史价不可变,老行经回填循环的 price_10m IS NULL 候选分支滴灌补齐
  // (每轮 ≤500 条既有预算,一次到位永不重取)。
  try {
    db.prepare("ALTER TABLE alert_outcomes ADD COLUMN price_10m REAL").run();
  } catch {
    // column already present
  }
  // alert_outcomes 一分钟标记(拆单聚合 P6,2026-12-03):成交后 1、5、15 分钟的价格,
  // 可跟性报告用(lib/orders/followReport.ts)。只给加列之后的买入大额提醒回填:加列的
  // 时刻记在 config 的 outcome_minute_since(只在没有这个键时写一次),更早的行一直是
  // 空值,不往回补。回填规则见 lib/alertOutcomes.ts。先读后写:稳态下打开库不写任何
  // 东西,别的连接拿着写锁时也不会卡住(seriesSchema / identitySchema 的稳态测试)。
  for (const col of ["price_1m REAL", "price_5m REAL", "price_15m REAL"]) {
    try {
      db.prepare(`ALTER TABLE alert_outcomes ADD COLUMN ${col}`).run();
    } catch {
      // column already present
    }
  }
  if (
    !db.prepare("SELECT 1 FROM config WHERE key = 'outcome_minute_since'").get()
  ) {
    db.prepare(
      "INSERT OR IGNORE INTO config (key, value) VALUES ('outcome_minute_since', ?)",
    ).run(String(Math.floor(Date.now() / 1000)));
  }
  // strategy_signals gained wallets_json(2026-08-28,walk-forward v2 前置,
  // 设计见 docs/plans/2026-08-28-signal-forward-facts-design.md):触发钱包 +
  // 检测时评分 + 逐钱包金额的 JSON 快照 —— score 维与真逐钱包阈值只能向前记、
  // 无法回填,这列就是可回放窗口的起点(NULL = 早于本批的行,自描述)。
  // 红线:纯归因,不参与任何开仓判定,不进任何对外载荷(投影惰性有守卫测试)。
  try {
    db.prepare(
      "ALTER TABLE strategy_signals ADD COLUMN wallets_json TEXT",
    ).run();
  } catch {
    // column already present
  }
  // follow_strategies gained push_enabled(对外信号批次 0):该档触发买入是否
  // 进对外投递总线。默认 0 —— 放开哪几档是「先静默测量一周、按战绩放开」的
  // 运营决策(见 docs/plans/2026-08-13-external-signal-system-design.md §4.6),
  // 绝不是部署副作用。老库靠这条 ALTER 拿到列;新库 CREATE TABLE 已含。
  try {
    db.prepare(
      "ALTER TABLE follow_strategies ADD COLUMN push_enabled INTEGER DEFAULT 0",
    ).run();
  } catch {
    // column already present
  }
  // 策略退役(2026-12-24,R7,lib/strategyRetire.ts):自动撤下的时刻和当时的读数;push_resumed_at 是
  // 运营者重新打开推送的时刻,退役规则从那一刻重新攒样本。
  for (const col of [
    "retired_at INTEGER",
    "retired_reading TEXT",
    "push_resumed_at INTEGER",
  ]) {
    try {
      db.prepare(`ALTER TABLE follow_strategies ADD COLUMN ${col}`).run();
    } catch {
      // column already present
    }
  }
  // discovery_gate v1 (version-gated like wallet_age_v — several routes open
  // a connection per request, so unconditional writes here would contend for
  // the WAL lock on every request):
  //  1. Backfill source for legacy rows. Auto rows (is_whitelist=0) can ONLY
  //     have come from leaderboard seeding — the sole write path before the
  //     discovery channels existed — so this is attribution, not guesswork.
  //     Manually-flagged rows keep an honest NULL (origin unknowable).
  //  2. Purge category rows written by the first channel-③ build, which
  //     seeded them WITHOUT the admission quality gate (a category board's
  //     tail is not a quality bar). Rebuildable cache: clearing the seed-day
  //     marker forces the next cycle to re-seed, and the gated path re-admits
  //     only the specialists whose track record passes.
  const gateVer = db
    .prepare("SELECT value FROM config WHERE key = 'discovery_gate_v'")
    .get() as { value: string | null } | undefined;
  if (gateVer?.value !== "1") {
    db.prepare(
      "UPDATE smart_wallets SET source = 'leaderboard' WHERE source IS NULL AND is_whitelist = 0",
    ).run();
    const purged = db
      .prepare(
        "DELETE FROM smart_wallets WHERE source LIKE 'category:%' AND is_whitelist = 0",
      )
      .run().changes;
    db.prepare("DELETE FROM config WHERE key = 'smart_seed_last_day'").run();
    db.prepare(
      "INSERT OR REPLACE INTO config (key, value) VALUES ('discovery_gate_v', '1')",
    ).run();
    if (purged > 0) {
      console.log(
        `[db] discovery_gate v1: purged ${purged} ungated category row(s) — next seed re-admits through the quality gate`,
      );
    }
  }
  // pool_pnl_reaudit v1 (P0.4, version-gated): the admission gate's win-rate
  // channel used to skip netPnl, letting a 58%-win-rate / −$87k wallet into
  // the pool (small wins, big losses). The gate now requires netPnl > 0; this
  // one-time sweep re-audits the EXISTING pool for exactly that loophole:
  // gate-admitted members (discovered:% / category:% — leaderboard members
  // never passed this gate) whose cached stats show the win-rate bar met but
  // a non-positive net P/L. Narrow on purpose: rows with missing stats are
  // NOT purged (evidence of losing required, absence of stats is not).
  // wallet_stats.realized_pnl physically stores netPnl (see lib/walletStats).
  // Purged wallets land in pool_purges ('purged:pnl') for traceability; the
  // tightened gate blocks their re-admission going forward.
  const pnlReauditVer = db
    .prepare("SELECT value FROM config WHERE key = 'pool_pnl_reaudit_v'")
    .get() as { value: string | null } | undefined;
  if (pnlReauditVer?.value !== "1") {
    db.prepare(
      `INSERT OR REPLACE INTO pool_purges (address, reason, purged_at)
       SELECT sw.address, 'purged:pnl', strftime('%s','now')
       FROM smart_wallets sw
       JOIN wallet_stats ws ON ws.wallet = sw.address
       WHERE sw.is_whitelist = 0
         AND (sw.source LIKE 'discovered:%' OR sw.source LIKE 'category:%')
         AND ws.win_rate >= 0.55 AND ws.settled_count >= 10
         AND ws.realized_pnl IS NOT NULL AND ws.realized_pnl <= 0`,
    ).run();
    const purgedPnl = db
      .prepare(
        `DELETE FROM smart_wallets WHERE address IN
           (SELECT address FROM pool_purges WHERE reason = 'purged:pnl')`,
      )
      .run().changes;
    db.prepare(
      "INSERT OR REPLACE INTO config (key, value) VALUES ('pool_pnl_reaudit_v', '1')",
    ).run();
    if (purgedPnl > 0) {
      console.log(
        `[db] pool_pnl_reaudit v1: purged ${purgedPnl} high-win-rate/negative-pnl member(s) — see pool_purges`,
      );
    }
  }
  // One alert row per (type, dedup_key): running the embedded engine and the
  // standalone worker against the same db is a documented deployment, and their
  // check-then-act race could double-insert. The one-time cleanup removes any
  // duplicates created before the unique index existed (keeps the oldest row).
  // Version-gated like wallet_age_v below: the GROUP BY sweep scans the whole
  // alerts table, and several dashboard routes open a fresh connection per
  // request — ungated, it re-ran a table-sized WRITE on every request,
  // contending with the worker's WAL lock for zero benefit after the first
  // pass (the unique index prevents any new duplicates).
  const dedupVer = db
    .prepare("SELECT value FROM config WHERE key = 'alerts_dedup_v'")
    .get() as { value: string | null } | undefined;
  if (dedupVer?.value !== "1") {
    const swept = db
      .prepare(
        `DELETE FROM alerts WHERE dedup_key IS NOT NULL AND id NOT IN (
           SELECT MIN(id) FROM alerts GROUP BY type, dedup_key
         )`,
      )
      .run().changes;
    db.prepare(
      "INSERT OR REPLACE INTO config (key, value) VALUES ('alerts_dedup_v', '1')",
    ).run();
    if (swept > 0) {
      console.log(
        `[db] alerts dedup v1 sweep: removed ${swept} duplicate row(s)`,
      );
    }
  }
  db.prepare(
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_alerts_type_dedup ON alerts(type, dedup_key)",
  ).run();
  // wallet_age v2: earlier builds could PERMANENTLY cache a wrong first_ts —
  // the upstream sort occasionally misbehaves and the CDN then serves the
  // mis-sorted payload, so "first row of the ASC query" was sometimes a much
  // later activity. The cache rebuilds lazily from verified probes, so the
  // one-time purge below is cheap; the marker keeps it from re-running.
  const ageVer = db
    .prepare("SELECT value FROM config WHERE key = 'wallet_age_v'")
    .get() as { value: string | null } | undefined;
  if (ageVer?.value !== "2") {
    db.prepare("DELETE FROM wallet_age").run();
    db.prepare(
      "INSERT OR REPLACE INTO config (key, value) VALUES ('wallet_age_v', '2')",
    ).run();
  }
  // alert_outcomes v2: `won` used to be judged against a fixed 0.5 divider
  // regardless of the fill price — a BUY@0.9 settling at 0.6 (a real
  // 0.3/share loss) was cached as ✅. Settlements are immutable, so the wrong
  // verdicts never self-heal: rescore every cached settled row from
  // resolution_price + the payload's fill price (settleWon). The marker keeps
  // this one-time backfill from re-running; unreadable payloads are skipped.
  const wonVer = db
    .prepare("SELECT value FROM config WHERE key = 'outcome_won_v'")
    .get() as { value: string | null } | undefined;
  if (wonVer?.value !== "2") {
    const rows = db
      .prepare(
        `SELECT ao.alert_id AS id, ao.resolution_price AS rp, ao.won AS won,
                a.type AS type, a.payload AS payload
           FROM alert_outcomes ao JOIN alerts a ON a.id = ao.alert_id
          WHERE ao.resolved = 1 AND ao.resolution_price IS NOT NULL`,
      )
      .all() as {
      id: number;
      rp: number;
      won: number | null;
      type: string | null;
      payload: string | null;
    }[];
    const upd = db.prepare(
      "UPDATE alert_outcomes SET won = ? WHERE alert_id = ?",
    );
    let corrected = 0;
    db.transaction(() => {
      for (const r of rows) {
        try {
          const p = JSON.parse(r.payload ?? "") as Record<string, unknown>;
          // Consensus groups are tracked as a synthetic BUY at avgBuyPrice
          // (mirrors parseTrackable in lib/alertOutcomes).
          const side = r.type === "consensus" ? "BUY" : p.side;
          const entry = r.type === "consensus" ? p.avgBuyPrice : p.price;
          if ((side !== "BUY" && side !== "SELL") || typeof entry !== "number")
            continue;
          const won = settleWon(side, entry, r.rp);
          const wonInt = won == null ? null : won ? 1 : 0;
          if (wonInt !== r.won) {
            upd.run(wonInt, r.id);
            corrected++;
          }
        } catch {
          // Malformed payload — leave the cached verdict untouched.
        }
      }
      db.prepare(
        "INSERT OR REPLACE INTO config (key, value) VALUES ('outcome_won_v', '2')",
      ).run();
    })();
    if (rows.length > 0) {
      console.log(
        `[db] outcome_won v2 backfill: rescored ${rows.length} settled rows vs fill price, corrected ${corrected}`,
      );
    }
  }
  // wallet_stats versioning — bump to purge the cached stats and re-seed the
  // whitelist whenever the stat SEMANTICS change:
  //  v2: added the survivorship patch (held-to-zero losers from /positions) so
  //      pure-closed win rates stop reading a fake 100%.
  //  v3: the displayed pnl is now the AUTHORITATIVE net P/L from user-pnl-api
  //      (the realized_pnl column stores it), not the /closed-positions sum —
  //      which was sorted by realizedPnl DESC and truncated at 400 rows, feeding
  //      a winners-only slice that inflated pnl AND win rate. The page cap was
  //      also raised. Purge so every wallet re-fetches under the new pipeline.
  //  v4: winRate/roi are now NULL for a TRUNCATED record (the fetched top slice
  //      is winner-biased, so a high-frequency wallet read a fake ~100% win rate
  //      and inflated roi that are unrecoverable). Purge so cached truncated rows
  //      recompute to null instead of serving the old fake numbers for 24h.
  //  v5: high-frequency market makers (>=1000 distinct markets traded) are now
  //      classified up front and skip win-rate entirely (markets_traded column).
  //      Purge so cached rows re-fetch and populate markets_traded / the label.
  const statsVer = db
    .prepare("SELECT value FROM config WHERE key = 'wallet_stats_v'")
    .get() as { value: string | null } | undefined;
  if (statsVer?.value !== "5") {
    db.prepare("DELETE FROM wallet_stats").run();
    // smart_wallets.realized_pnl now means netPnl, but existing rows hold the old
    // biased closed-sum. NULL it (can't DELETE the rows — that would drop manual
    // is_whitelist flags): board-present wallets get a correct netPnl on the next
    // re-seed, off-board rows (incl. manual whitelist that may never re-appear on
    // a board) show "—" instead of a wrong value mislabeled "净盈亏".
    db.prepare("UPDATE smart_wallets SET realized_pnl = NULL").run();
    db.prepare("DELETE FROM config WHERE key = 'smart_seed_last_day'").run();
    db.prepare(
      "INSERT OR REPLACE INTO config (key, value) VALUES ('wallet_stats_v', '5')",
    ).run();
  }
  // follow_strategies seed v1→v2: paper follow-the-consensus simulation ships
  // with two built-in strategies (保守/激进). Version-gated like wallet_stats_v
  // above so the seed INSERT runs once per DB — dashboard routes open a fresh
  // connection per request, and INSERT OR IGNORE alone would keep probing the
  // unique index on every open for zero benefit after the first pass.
  //
  // v2(Task 12,12 档扩充):新增 10 档(A3-A5 共识族质量/总额/新鲜度门槛 /
  // B1-B3 单笔巨额族 / C1 一边倒分歧 / C2 分歧解除 / D1 高分独狼 / D2 早期
  // 赢家跟投)。红线:「保守」「激进」这两条生产策略已经积累了几周的仓位与
  // 战绩,历史仓是按旧参数开的 —— 改它们的任何字段都会让这条策略的战绩失去
  // 意义(不再对应任何一套一致的规则),故 v2 只 INSERT 新增的 10 条,绝不
  // UPDATE 既有两条。
  //
  // v3(第 13 档):新增「逆势少数边」—— 复用 lopsided source(见
  // lib/followCandidate.ts StrategyParams.side),跟同一批一边倒市场的
  // 少数边,是 C1「一边倒分歧」的对照组,不是新信号类型。同一条红线延续:
  // v3 只 INSERT 这新增的 1 条,既有 12 条(含 v1 的保守/激进与 v2 的 10 档)
  // 一个字段都不动。
  //
  // v4(6 个反向对照档,2026-08-13,设计见 docs/plans/2026-08-13-reverse-
  // control-design.md):线上真实战绩显示 6 档深度负 EV(巨鲸 37%/−33.9%、
  // 巨鲸精英 10%/−82%、超级巨鲸 40%/−29.8%、分歧解除 33%/−32.7%、高分独狼
  // 0%/−100%、早期赢家跟投 48%/−18.7%),各配一个「同信号、买对面」的镜像档
  // 持续对照观察(机制:params reverse:true + 开仓循环 reverseCandidate 翻边,
  // 见 lib/reverse.ts;逆势少数边 +38.9% 已实证这个模式,故不给一边倒分歧
  // 重复建档)。红线不变:v4 只 INSERT 这 6 条,既有 13 条一个字段都不动;
  // 6 条的检测参数必须与被镜像档逐字节相同(仅多 reverse:true)—— 参数分叉
  // 的"对照"不是对照,follow.db.test.ts 的配对测试直接断言这条。
  //
  // v5(第五批 6 个新档,2026-09-23,设计见 docs/plans/2026-09-23-strategy-
  // tiers-batch5-design.md §2):三个"既有信号加通用门槛"档(相对冲击 = 巨鲸
  // + minImpact24h、赛前/滚球巨鲸 = 巨鲸 + phase)+ 两个复用 Task 6/7 新检测
  // 族的档(信号共振 = confluence、同批新钱包 = cohort_follow)+ 一个复用
  // consensus 但换钱包池的档(技能共识 = consensus + pool:"skill")。红线
  // 不变:v5 只 INSERT 这 6 条,既有 19 条一个字段都不动;INSERT 不带
  // push_enabled → 表默认 0(推送关),enabled 默认 1。
  //
  // v6(拆单聚合 P23,2026-12-04,规格见 docs/plans/2026-12-04-split-order-
  // aggregation-phase3.md):新增影子档「巨鲸（合单影子）」—— heavy_order source(巨鲸档
  // 按合单的版本,lib/sourceHeavy.ts detectHeavyOrderCandidates),参数带 shadow:true:
  // 只做纸面记录,不推送、不进 /record 和 /follow 的公开读数(lib/shadowStrategy.ts)。
  // 红线不变:v6 只 INSERT 这 1 条,既有 25 条一个字段都不动;INSERT 不带 push_enabled
  // → 表默认 0。
  //
  // 门控条件从 !== "2" 改成 !== "3" 再到 !== "4" 再到 !== "5" 再到 !== "6"(单个 if 块
  // 继续整体加宽,与 v1→v2 同一手法),而不是在这个 if 块后面另开一个并列的
  // `if (!== "3")`:
  //   1. 并列写法会有两个问题 —— 语法上 `ins` 是块作用域 const,第二个 if 块
  //      看不见第一个块里声明的 `ins`,会需要重复 db.prepare 或直接报错;
  //      语义上更隐蔽的坑是,若把原 `!== "1"` 条件原样留在第一个 if 里,
  //      marker 一旦推进到 "2","2" !== "1" 依然成立 —— 第一个 if 会在
  //      **每次** openDb 时重新触发,把 marker 写回 "1",下次打开又触发第二
  //      个 if 写回 "2",两个 if 在其后每次开库时来回震荡,完全违背版本门控
  //      "只跑一次"的设计初衷(见上面这段注释开头的理由)。
  //   2. 单个加宽的 if 块没有这个问题:marker 一旦是 "2",整个块直接跳过。
  //   3. 块内重跑「保守」「激进」+ v2 那 10 档的 ins.run(...) 全部是安全的
  //      no-op —— INSERT OR IGNORE + name 的 UNIQUE 约束保证:名字已存在时,
  //      SQLite 连新值都不看就跳过整条 INSERT,既有行(含 params_json)不会
  //      被触碰,更不会被覆盖。这也是下面几条路径都成立的原因:
  //        - 全新库(marker 不存在):表是空的,26 条(v1 的 2 条 + v2 的
  //          10 条 + v3 的 1 条 + v4 的 6 条 + v5 的 6 条 + v6 的 1 条)全部
  //          真实插入。
  //        - 既有 v1 库(marker="1",只有保守/激进):这两条 INSERT 命中
  //          UNIQUE 静默跳过;其余 23 条全部真实插入。
  //        - 既有 v2 库(marker="2",已有 12 条):前 12 条静默跳过,v3+v4+v5
  //          共 13 条真实插入。
  //        - 既有 v3 库(marker="3",已有 13 条):前 13 条静默跳过,v4+v5
  //          共 12 条真实插入。
  //        - 既有 v4 库(marker="4",已有 19 条):前 19 条静默跳过,v5 的 6 条
  //          和 v6 的 1 条真实插入。
  //        - 既有 v5 库(marker="5",已有 25 条):前 25 条静默跳过,只有 v6
  //          的 1 条真实插入 —— 这是当前生产库会走的路径。
  //   同样的 OR IGNORE 语义也覆盖了另一种情况:如果运维手工改过某条策略的
  //   名字、或手工加过同名策略,这里会静默跳过 —— 这是期望行为(不覆盖用户
  //   的手工修改),不是 bug。
  const followVer = db
    .prepare("SELECT value FROM config WHERE key = 'follow_seed_v'")
    .get() as { value: string | null } | undefined;
  if (followVer?.value !== "7") {
    const ins = db.prepare(
      "INSERT OR IGNORE INTO follow_strategies (name, enabled, params_json, created_at) VALUES (?,1,?,?)",
    );
    const now = Math.floor(Date.now() / 1000);
    // maxEntryDeviationCents: 进场价偏离护栏(¢),现价偏离聪明钱均价超阈不开仓。
    // 仅影响全新安装;既有库的 params_json 缺该字段时由 lib/follow parseStrategy
    // 按同值默认兜底,故无需 bump follow_seed_v 做迁移。
    // ⚠️ 这两条 ins.run(...)(保守/激进)必须逐字节保持原样 —— 见上方红线说明。
    ins.run(
      "保守",
      JSON.stringify({
        minWallets: 3,
        minPerWalletUsd: 10000,
        sizeUsd: 500,
        exitRule: "settlement",
        maxEntryDeviationCents: 10,
      }),
      now,
    );
    ins.run(
      "激进",
      JSON.stringify({
        minWallets: 2,
        minPerWalletUsd: 5000,
        sizeUsd: 500,
        exitRule: "settlement",
        maxEntryDeviationCents: 10,
      }),
      now,
    );
    // v2 新增的 10 档。全部继承 exitRule/maxEntryDeviationCents/maxPrice/
    // freshSec 的默认值(parseStrategy 兜底,不必逐条写死 —— 将来调默认值时
    // 不用改 12 处)。source 均已在 FOLLOW_SOURCE_KINDS(lib/followCandidate.ts)
    // 注册,逐条核实过对应 detector 的必需参数都在场,不会成为开不出仓的死档:
    //   consensus 三档(A3-A5)靠 minWallets/minPerWalletUsd 通过 parseStrategy
    //     的强制校验;heavy 两档(B1-B2)与 lone_wolf/early_winner 各自的必需
    //     字段(minSingleFillUsd / minWalletScore+minNetUsd / minNetUsd)都在
    //     对应 detector(sourceHeavy.ts/sourceWallet.ts)读取的字段里。
    const seeds: [string, Record<string, unknown>][] = [
      // A3 精英共识:consensus + 质量门槛(仅 score>=80 的钱包计入 minWallets)。
      [
        "精英共识",
        {
          source: "consensus",
          minWallets: 2,
          minPerWalletUsd: 5000,
          minWalletScore: 80,
          sizeUsd: 500,
        },
      ],
      // A4 重仓共识:consensus + 总额门槛(不看人数,看总净买 >= $100k)。
      [
        "重仓共识",
        {
          source: "consensus",
          minWallets: 2,
          minPerWalletUsd: 5000,
          minTotalNetUsd: 100000,
          sizeUsd: 500,
        },
      ],
      // A5 首发共识:consensus + 更紧的新鲜度闸门(300s,抢在共识刚形成时跟)。
      [
        "首发共识",
        {
          source: "consensus",
          minWallets: 3,
          minPerWalletUsd: 10000,
          freshSec: 300,
          sizeUsd: 500,
        },
      ],
      // B1 巨鲸:heavy,单笔 BUY notional >= $50k。
      ["巨鲸", { source: "heavy", minSingleFillUsd: 50000, sizeUsd: 500 }],
      // B2 超级巨鲸:heavy,单笔 >= $150k(金额门槛的边际收益)。
      ["超级巨鲸", { source: "heavy", minSingleFillUsd: 150000, sizeUsd: 500 }],
      // B3 巨鲸精英:heavy + 质量门槛(score>=80,金额 × 质量交叉)。
      [
        "巨鲸精英",
        {
          source: "heavy",
          minSingleFillUsd: 50000,
          minWalletScore: 80,
          sizeUsd: 500,
        },
      ],
      // C1 一边倒分歧:lopsided。minTiltPct/minPerSideUsd 在这里是给人看的
      // 口径说明,不是 detectLopsidedCandidates 实际读取的开关字段 —— 该
      // detector 只消费 runFollowCycle 用 DEFAULT_DISAGREEMENT(lib/
      // disagreement.ts,同为 tiltPct>=0.7 / minPerSideUsd=$5000)预先算好的
      // ctx.contested,不会为每条策略单独重跑一遍分歧检测(理由见
      // lib/sourceLopsided.ts 文件头注释:避免出现"detectDisagreement 标了
      // balanced 但 C1 却跟了"的自相矛盾)。minPerSideUsd 数值上与
      // DEFAULT_DISAGREEMENT 一致,但改这个数字不会改变本档任何实际行为
      // (无害冗余,不是死档风险 —— detectLopsidedCandidates 没有任何"必需
      // 字段缺失即返回 []"的校验,永远会跑,只是产出多少取决于 ctx.contested)。
      [
        "一边倒分歧",
        {
          source: "lopsided",
          minTiltPct: 0.7,
          minPerSideUsd: 5000,
          sizeUsd: 500,
        },
      ],
      // C2 分歧解除:resolved。minPerSideUsd 同上是文档值而非开关 ——
      // detectResolvedCandidates 完全不读 params.minPerSideUsd,判定只看
      // ctx.prevTilt(上一轮由 DEFAULT_DISAGREEMENT 写入的快照)与本轮现金流
      // 口径(isCapitulating),见 lib/sourceResolved.ts。同 C1,不是死档风险。
      ["分歧解除", { source: "resolved", minPerSideUsd: 5000, sizeUsd: 500 }],
      // D1 高分独狼:lone_wolf,score>=90 且净买(净股数口径)>= $10k ——
      // 两个字段都是 detectLoneWolfCandidates/detectWalletCandidates 的必需
      // 参数,缺一即恒空候选。
      [
        "高分独狼",
        {
          source: "lone_wolf",
          minWalletScore: 90,
          minNetUsd: 10000,
          sizeUsd: 500,
        },
      ],
      // D2 早期赢家跟投:early_winner,净买 >= $5k —— 比 D1 的 $10k 松,是
      // 有意为之:D2 的钱包筛选轴(early_winner 渠道成员资格)已经比 D1 的
      // score 更严格地把关过身份,金额门槛可以松一些。detectEarlyWinnerCandidates
      // 与 D1 共用 detectWalletCandidates,同样读 params.minNetUsd 作为 floor。
      [
        "早期赢家跟投",
        { source: "early_winner", minNetUsd: 5000, sizeUsd: 500 },
      ],
      // v3 新增,第 13 档 —— 逆势少数边:仍是 lopsided source,靠 side:"minor"
      // 跟同一批一边倒市场的少数边(sides[1]),而不是「一边倒分歧」跟的主导边
      // (sides[0])。这不是一个新信号类型,是 C1 的对照组:主导边持续赢说明
      // qualityWeight/tilt 判据有效,少数边若也持续赢则说明评分体系可能有
      // 盲区,或少数派掌握了权重算法看不见的信息——两档共用同一批 contested
      // 市场、同一个倾斜形成时刻(detectLopsidedCandidates 里 side="minor"
      // 分支仍取 sides[0].formationTs,理由见 lib/sourceLopsided.ts 函数头
      // 注释),只在跟哪一边这一步分叉,战绩才可比。
      // minTiltPct/minPerSideUsd 与「一边倒分歧」种子同一套说明:前者是
      // detectLopsidedCandidates 真会读的开关(`params.minTiltPct ??
      // DEFAULT_DISAGREEMENT.lopsidedTiltPct`);minPerSideUsd 是给人看的
      // 口径说明而非开关字段,detector 不读它,数值上抄自 DEFAULT_DISAGREEMENT
      // 只为与 C1 保持一致,不是死档风险。side 才是真正让这一档区别于 C1 的
      // 开关字段。
      [
        "逆势少数边",
        {
          source: "lopsided",
          side: "minor",
          minTiltPct: 0.7,
          minPerSideUsd: 5000,
          sizeUsd: 500,
        },
      ],
      // ---- v4 新增:6 个反向对照档(见本 if 块顶部 v4 注释)。每条的检测
      // 参数逐字节抄自被镜像的正向档,只多一个 reverse:true —— detector 纯
      // 函数 + 参数相同 ⇒ 候选集相同,两档只在开仓侧"买哪一边"分叉,战绩
      // 才可比。字段顺序刻意统一为「source, reverse, ...正向档其余字段」,
      // follow.db.test.ts 的配对测试剥掉 reverse 后与正向档深比较相等。
      // 一边倒分歧不在此列:它的对照「逆势少数边」v3 已建(+38.9% 领先中)。
      [
        "反巨鲸",
        {
          source: "heavy",
          reverse: true,
          minSingleFillUsd: 50000,
          sizeUsd: 500,
        },
      ],
      [
        "反超级巨鲸",
        {
          source: "heavy",
          reverse: true,
          minSingleFillUsd: 150000,
          sizeUsd: 500,
        },
      ],
      [
        "反巨鲸精英",
        {
          source: "heavy",
          reverse: true,
          minSingleFillUsd: 50000,
          minWalletScore: 80,
          sizeUsd: 500,
        },
      ],
      [
        "反分歧解除",
        {
          source: "resolved",
          reverse: true,
          minPerSideUsd: 5000,
          sizeUsd: 500,
        },
      ],
      [
        "反高分独狼",
        {
          source: "lone_wolf",
          reverse: true,
          minWalletScore: 90,
          minNetUsd: 10000,
          sizeUsd: 500,
        },
      ],
      [
        "反早期赢家",
        {
          source: "early_winner",
          reverse: true,
          minNetUsd: 5000,
          sizeUsd: 500,
        },
      ],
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
        {
          source: "heavy",
          minSingleFillUsd: 50000,
          phase: "pregame",
          sizeUsd: 500,
        },
      ],
      [
        "滚球巨鲸",
        {
          source: "heavy",
          minSingleFillUsd: 50000,
          phase: "inplay",
          sizeUsd: 500,
        },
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
      // v6(拆单聚合 P23):影子档「巨鲸（合单影子）」。门槛照抄「巨鲸」(5 万、$500/信号,
      // 新鲜度和偏离护栏走默认值),只把「单笔」换成「一张合单的合计」。shadow:true 让它
      // 只做纸面记录:管理接口拒绝打开推送,各个出口在发之前再判一次。
      [
        "巨鲸（合单影子）",
        {
          source: "heavy_order",
          minOrderUsd: 50000,
          sizeUsd: 500,
          shadow: true,
        },
      ],
      // v7(R8,2026-12-24):「分段优选」。规则不写在这里 —— 每周用最近 50 天重推一次
      // (lib/segmentPass.ts),前 35 天和后 15 天都成立的才进来;一条都没有时这一档不开仓。
      // source 用新值,老代码不认识就整条跳过,回滚时不会变成别的档。
      ["分段优选", { source: "segment", minPrice: 0.05, sizeUsd: 500 }],
    ];
    for (const [name, params] of seeds) {
      ins.run(name, JSON.stringify(params), now);
    }
    db.prepare(
      "INSERT OR REPLACE INTO config (key, value) VALUES ('follow_seed_v', '7')",
    ).run();
  }
  // 聪明钱持仓榜(2026-11-03,lib/smartPositions.ts)。smart_positions 是最新一次
  // 快照:每个池子钱包每个市场每一边一行,整钱包替换,可以重建(下一轮快照就补
  // 回来)。smart_positions_daily 是按天的存档(每天最后一次快照,≥ 2 个钱包的
  // 一边才存,留 180 天):以后要不要当信号验证,看的就是它,删了补不回来。
  db.exec(`
    CREATE TABLE IF NOT EXISTS smart_positions (wallet TEXT NOT NULL, condition_id TEXT NOT NULL, outcome_index INTEGER NOT NULL, outcome TEXT, title TEXT, slug TEXT, event_slug TEXT, end_date TEXT, name TEXT, size REAL NOT NULL, cost_usd REAL NOT NULL, cur_price REAL, value_usd REAL NOT NULL, first_entry_at INTEGER, last_event_at INTEGER, mergeable INTEGER NOT NULL DEFAULT 0, fetched_at INTEGER NOT NULL, PRIMARY KEY (wallet, condition_id, outcome_index));
    CREATE INDEX IF NOT EXISTS idx_smart_positions_fetched ON smart_positions(fetched_at);
    CREATE TABLE IF NOT EXISTS smart_positions_daily (day TEXT NOT NULL, condition_id TEXT NOT NULL, outcome_index INTEGER NOT NULL, outcome TEXT, title TEXT, wallets INTEGER NOT NULL, value_usd REAL NOT NULL, cost_usd REAL NOT NULL, size REAL NOT NULL, cur_price REAL, first_entry_min INTEGER, first_entry_max INTEGER, hedged INTEGER NOT NULL DEFAULT 0, snapshot_ts INTEGER NOT NULL, event_slug TEXT, PRIMARY KEY (day, condition_id, outcome_index));
  `);
  // 持仓变动流(2026-11-04,lib/positionMoves.ts)。smart_positions_wallets 记每个
  // 钱包表里那份持仓是哪一刻、是不是整本(没有下一页)取到的 —— 下一轮拿它判断
  // 「不见了」能不能算清仓;held_at 是读空了先不信的那一轮。可以重建(丢了只是
  // 下一轮不比)。smart_position_moves 是每轮比出来的新开 / 加仓 / 减仓 / 清仓,
  // 主键里的 ts 是快照时刻(同一轮的变动同一个 ts),留 30 天;删了补不回来。
  db.exec(`
    CREATE TABLE IF NOT EXISTS smart_positions_wallets (wallet TEXT PRIMARY KEY, fetched_at INTEGER NOT NULL, complete INTEGER NOT NULL, held_at INTEGER);
    CREATE TABLE IF NOT EXISTS smart_position_moves (ts INTEGER NOT NULL, prev_ts INTEGER NOT NULL, wallet TEXT NOT NULL, condition_id TEXT NOT NULL, outcome_index INTEGER NOT NULL, kind TEXT NOT NULL, size_before REAL NOT NULL, size_after REAL NOT NULL, cost_before REAL NOT NULL, cost_after REAL NOT NULL, price REAL, usd REAL NOT NULL, outcome TEXT, title TEXT, slug TEXT, event_slug TEXT, end_date TEXT, name TEXT, confirmed_at INTEGER, PRIMARY KEY (ts, wallet, condition_id, outcome_index));
    CREATE INDEX IF NOT EXISTS idx_smart_position_moves_wallet ON smart_position_moves(wallet, ts);
    CREATE INDEX IF NOT EXISTS idx_smart_position_moves_condition ON smart_position_moves(condition_id, ts);
  `);
  // 清仓什么时候不再会被撤回(2026-11-04,第二轮 N1):那个钱包下一次取到并比过持仓的
  // 时刻,或者它的行过了 24 小时被清掉、离开了池子的那一轮(lib/smartPositions.ts)。
  // 只有清仓用这一列,别的变动不会撤回。个人规则的持仓变动事件等它非空才推清仓。
  // 加列那一刻已有的清仓一律记成在它自己的时刻确认:它们早过了推送窗口,不该在下一轮
  // 被当成「刚确认」的一批推出去。
  try {
    db.prepare(
      "ALTER TABLE smart_position_moves ADD COLUMN confirmed_at INTEGER",
    ).run();
    db.prepare(
      "UPDATE smart_position_moves SET confirmed_at = ts WHERE kind = 'exit'",
    ).run();
  } catch {
    // column already present
  }
  // 按天存档带上事件 slug(2026-11-14,图表化 V25):/holdings 的「聪明钱敞口 · 按品类」把每天
  // 的存档按事件的品类(event_category)加。往后写存档时直接带上(lib/smartPositions.ts 的
  // writeDaily);加列那一刻已有的行从本地几张带 condition_id 和事件 slug 的表里补(持仓快照、
  // 持仓变动、token 映射、每日成交),补不到的留 NULL,读的时候算「其他」。
  try {
    db.prepare(
      "ALTER TABLE smart_positions_daily ADD COLUMN event_slug TEXT",
    ).run();
    backfillDailyEventSlugs(db);
  } catch {
    // column already present
  }
  // 持仓快照带上事件名和档名(2026-12-11,下一轮脑暴 W6):/v2/positions 的行 12-04 起带
  // event_title、group_item_title,持仓表拿它把多结果事件写成「档名 + 事件名」。老行是 NULL,
  // 下一轮快照(一小时内)整本替换后就有了。smart_cheap_positions 是「低价埋伏」视图的那张表
  // (lib/cheapPositions.ts):池内钱包均价 ≤ 5¢、成本 ≥ $500 的仓,每 3 小时按均价从低到高取
  // 一遍,每个钱包整本替换;和 smart_positions 同一组列。可以重建(丢了等下一遍)。
  for (const col of ["event_title", "group_item_title"]) {
    try {
      db.prepare(`ALTER TABLE smart_positions ADD COLUMN ${col} TEXT`).run();
    } catch {
      // column already present
    }
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS smart_cheap_positions (wallet TEXT NOT NULL, condition_id TEXT NOT NULL, outcome_index INTEGER NOT NULL, outcome TEXT, title TEXT, slug TEXT, event_slug TEXT, end_date TEXT, name TEXT, size REAL NOT NULL, cost_usd REAL NOT NULL, cur_price REAL, value_usd REAL NOT NULL, first_entry_at INTEGER, last_event_at INTEGER, mergeable INTEGER NOT NULL DEFAULT 0, fetched_at INTEGER NOT NULL, event_title TEXT, group_item_title TEXT, PRIMARY KEY (wallet, condition_id, outcome_index));
    CREATE INDEX IF NOT EXISTS idx_smart_cheap_positions_fetched ON smart_cheap_positions(fetched_at);
  `);
  // 持仓信号验证(2026-11-04,lib/holdingsValidation.ts)。一行 = 按天存档里一边
  // 第一次出现(≥ 2 个池内钱包)的那天,以及之后取到的入场价、1/3/7 天标记和结算价;
  // censored = 存档第一天就有、不算事件的边(留着是为了它不会重新「第一次出现」)。
  // 只给 /manage 的验证报告看,不进告警、信号和战绩。价格和结算可以重取,第一次
  // 出现的那天要靠存档(留 180 天),删了只能从剩下的存档重来。
  db.exec(`
    CREATE TABLE IF NOT EXISTS holdings_signal_events (condition_id TEXT NOT NULL, outcome_index INTEGER NOT NULL, day TEXT NOT NULL, snapshot_ts INTEGER NOT NULL, censored INTEGER NOT NULL DEFAULT 0, gap_before INTEGER NOT NULL DEFAULT 0, title TEXT, outcome TEXT, wallets INTEGER NOT NULL, value_usd REAL NOT NULL, snapshot_price REAL, first_entry_max INTEGER, meta_at INTEGER, meta_found INTEGER NOT NULL DEFAULT 0, token_id TEXT, fee_rate REAL, entry_price REAL, entry_source TEXT, price_1d REAL, price_3d REAL, price_7d REAL, series_at INTEGER, series_failed_at INTEGER, resolved INTEGER NOT NULL DEFAULT 0, resolution_price REAL, resolved_seen_at INTEGER, created_at INTEGER NOT NULL, PRIMARY KEY (condition_id, outcome_index));
    CREATE INDEX IF NOT EXISTS idx_holdings_signal_events_ts ON holdings_signal_events(snapshot_ts);
  `);
  // 组合单雷达(2026-11-03,lib/comboFills.ts)。combo_fills 是成交流里一直被跳过
  // 的组合单(串关)成交,单独收下、留 90 天;combos / combo_legs 是每个组合单的
  // 腿(按钱包查到的),腿价乘积只记第一次查到的那一刻。三张都只给 /combos 展示,
  // 不进告警、信号和战绩;删了只丢展示历史(成交流不会回放)。
  db.exec(`
    CREATE TABLE IF NOT EXISTS combo_fills (key TEXT PRIMARY KEY, tx_hash TEXT NOT NULL, wallet TEXT NOT NULL, combo_id TEXT NOT NULL, position_id TEXT NOT NULL, side TEXT NOT NULL, size REAL NOT NULL, price REAL NOT NULL, usd REAL NOT NULL, ts INTEGER NOT NULL, title TEXT, name TEXT, seen_at INTEGER);
    CREATE INDEX IF NOT EXISTS idx_combo_fills_ts ON combo_fills(ts);
    CREATE INDEX IF NOT EXISTS idx_combo_fills_combo ON combo_fills(combo_id);
    CREATE TABLE IF NOT EXISTS combos (combo_id TEXT PRIMARY KEY, legs_total INTEGER, yes_position_id TEXT, no_position_id TEXT, legs_product REAL, product_at INTEGER, status TEXT, legs_resolved INTEGER, first_fetched_at INTEGER, fetched_at INTEGER, attempts INTEGER NOT NULL DEFAULT 0, next_try_at INTEGER, last_error TEXT);
    CREATE TABLE IF NOT EXISTS combo_legs (combo_id TEXT NOT NULL, leg_index INTEGER NOT NULL, position_id TEXT, condition_id TEXT, market_id TEXT, outcome_index INTEGER, outcome TEXT, question TEXT, slug TEXT, event_slug TEXT, event_title TEXT, end_date TEXT, status TEXT, resolved_at INTEGER, price REAL, PRIMARY KEY (combo_id, leg_index));
  `);
  // 市场卡「出现在哪些组合单里」(第二轮 U10,2026-11-06,lib/marketCombos.ts)按腿的
  // 市场反查组合单:有 condition id 的按它,只有持仓接口给的腿(没有真市场 id)按 slug。
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_combo_legs_condition ON combo_legs(condition_id);
    CREATE INDEX IF NOT EXISTS idx_combo_legs_slug ON combo_legs(slug);
  `);
  // 钱包档案「这个钱包的组合单」(第二轮 U8,2026-11-06,lib/walletCombos.ts)按钱包读。
  db.exec(
    "CREATE INDEX IF NOT EXISTS idx_combo_fills_wallet ON combo_fills(wallet, ts)",
  );
  // 组合单成交是什么时候收进来的(2026-11-04,第二轮 N1)。ts 是上游的成交时刻,成交流
  // 每分钟读一次、上游还有延迟,收进来时可能已经过去好几分钟;个人规则的组合单事件按
  // 本站收到的时刻(和查到腿的时刻里晚的那个)推,不然晚到的成交会落在通知游标后面漏掉。
  // 加列那一刻已有的行记成 ts:它们早过了推送窗口。
  try {
    db.prepare("ALTER TABLE combo_fills ADD COLUMN seen_at INTEGER").run();
    db.prepare("UPDATE combo_fills SET seen_at = ts").run();
  } catch {
    // column already present
  }
  // 未平仓量快照(2026-11-03,lib/oiSnapshot.ts)。snap_day 是 UTC 日,一行 = 那天
  // 0 点后(前一天的成交聚合出来之后)读到的这个市场的未平仓量,read_at 是实际读数
  // 时刻;neg_risk 来自 gamma(1 = 负风险盘,NULL = 还没查到)。只给 /pulse 的
  // 「未平仓量」标签页展示,留 35 天;上游没有历史,删了补不回来。
  db.exec(`
    CREATE TABLE IF NOT EXISTS market_oi (snap_day TEXT NOT NULL, condition_id TEXT NOT NULL, value REAL NOT NULL, read_at INTEGER NOT NULL, neg_risk INTEGER, PRIMARY KEY (snap_day, condition_id));
    CREATE INDEX IF NOT EXISTS idx_market_oi_condition ON market_oi(condition_id);
  `);
  // 大赢家线索(2026-11-04,lib/winnerLeads.ts)。一行 = 一个第一次出现在大赢家
  // 视图里时还不在池子里的钱包(已知做市的不记):第一次看到的时刻、当时的状态和
  // 那一笔赢利;pool_at 是之后每天对池子时第一次发现它进了池子的那一刻。只给发现页
  // 的「线索」一行和对外大赢家的 leads 看,不写候选、不进漏斗;删了从头记起。
  db.exec(`
    CREATE TABLE IF NOT EXISTS winner_leads (wallet TEXT PRIMARY KEY, first_seen_at INTEGER NOT NULL, first_status TEXT NOT NULL, category TEXT NOT NULL, kind TEXT NOT NULL, condition_id TEXT, title TEXT, pnl_usd REAL NOT NULL, resolved_at INTEGER NOT NULL, best_pnl_usd REAL NOT NULL, last_seen_at INTEGER NOT NULL, pool_at INTEGER, pool_source TEXT);
  `);
  // 大赢家出现记录(2026-11-04,第二轮 N1,lib/bigWinSightings.ts)。一行 = 一笔大赢
  // (钱包 + 那个仓 + 结算时刻)第一次被本站看到的时刻、在哪一份榜上、第几名;个人规则的
  // 「大赢家」事件从这里取。留 30 天;上游榜单只有今天和本周,删了的那几笔补不回来,
  // 但只是研究读数,丢了不动任何公开数字。
  db.exec(`
    CREATE TABLE IF NOT EXISTS big_win_sightings (win_key TEXT PRIMARY KEY, wallet TEXT NOT NULL, kind TEXT NOT NULL, condition_id TEXT, event_slug TEXT, title TEXT, name TEXT, pnl_usd REAL NOT NULL, cost_usd REAL NOT NULL, payout_usd REAL NOT NULL, resolved_at INTEGER NOT NULL, first_seen_at INTEGER NOT NULL, board TEXT NOT NULL, rank INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_big_win_sightings_seen ON big_win_sightings(first_seen_at);
  `);
  // 官方盈利榜(2026-11-11,Coinglass 方向第三期 ⑥,lib/officialBoards.ts)。一行 = 一张
  // 榜(period:day / week / month / all,全站、按盈利排)上的一个钱包:名次、上游给的名字、
  // 这段时间的盈亏和成交(份数,不是美元)、读到的时刻。引擎每 10 分钟读一次,每张榜读到
  // 了就整张换掉,没读到就留着上一份,所以有界(四张 × 100 行)。只给 /whales 的官方榜
  // 展示,可以重建(下一轮重新读),不进候选、准入、评分和推送。
  db.exec(`
    CREATE TABLE IF NOT EXISTS official_board (period TEXT NOT NULL, rank INTEGER NOT NULL, wallet TEXT NOT NULL, name TEXT, pnl REAL NOT NULL, volume REAL, read_at INTEGER NOT NULL, PRIMARY KEY (period, wallet));
  `);
  // 上游延迟曲线(2026-11-04,lib/upstreamLag.ts)。一行 = 引擎在这一分钟问到的
  // Polymarket Data API 自报的新鲜度:minute 是分钟桶的起点,verdict 沿用
  // lib/upstreamStatus 的五种结论,lag_sec 只在量到了(ok / slow)时有值。留 24 小时,
  // 给 /status 画曲线;上游 /v2/status 没有历史,删了补不回来。
  db.exec(`
    CREATE TABLE IF NOT EXISTS upstream_lag (minute INTEGER PRIMARY KEY, checked_at INTEGER NOT NULL, verdict TEXT NOT NULL, lag_sec REAL, worst TEXT);
  `);
  // 重仓市场结算进度(2026-11-04,lib/holdingsSettlement.ts)。settlement_watch 一行 =
  // 持仓榜前列一个市场最近一次查到的 UMA 结算进度(/v2/resolutions),phase_since 是
  // 本站第一次看到这个状态的那一轮,next_check_at 为 NULL = 已结算、不再查;可以重建
  // (下一轮重新查)。settlement_changes 是每次状态变了记一行(第一次看到就已在挑战期、
  // 争议中或已结算的也记),留 90 天,给个人规则的结算事件用;删了补不回来。都只展示,
  // 不进告警、信号和战绩,结算判定仍只看 gamma。
  db.exec(`
    CREATE TABLE IF NOT EXISTS settlement_watch (condition_id TEXT PRIMARY KEY, phase TEXT NOT NULL, status TEXT, verdict TEXT, contested INTEGER NOT NULL DEFAULT 0, extended_review INTEGER NOT NULL DEFAULT 0, expected_at INTEGER, updated_at INTEGER, resolved_at INTEGER, was_arbitrated INTEGER, phase_since INTEGER NOT NULL, checked_at INTEGER NOT NULL, next_check_at INTEGER);
    CREATE TABLE IF NOT EXISTS settlement_changes (id INTEGER PRIMARY KEY AUTOINCREMENT, condition_id TEXT NOT NULL, at INTEGER NOT NULL, from_phase TEXT, to_phase TEXT NOT NULL, verdict TEXT, contested INTEGER NOT NULL DEFAULT 0, title TEXT);
    CREATE INDEX IF NOT EXISTS idx_settlement_changes_at ON settlement_changes(at);
    CREATE INDEX IF NOT EXISTS idx_settlement_changes_condition ON settlement_changes(condition_id, at);
  `);
  // 结算说明(2026-12-11,下一轮脑暴 W3,lib/clarifications.ts)。一行 = gamma
  // /market-clarifications 的一条说明:市场开始交易以后贴上去的「这个市场按什么结算」。market_id
  // 是 gamma 的数字 id,condition_id 是本站对上的(对不上是 NULL,lookup_tries 记按 id 问过几轮);
  // visible_at 是本站看到它贴出来(state success 或没给、showInFrontend 不是 false)的时刻,
  // primed = 1 是铺底或晚补读到的旧说明,不出事件。按 first_seen_at 留 365 天;上游有全部历史,
  // 删了可以重读。只喂市场卡和个人规则的研究读数,不进告警、信号和战绩。
  db.exec(`
    CREATE TABLE IF NOT EXISTS market_clarifications (id INTEGER PRIMARY KEY, market_id INTEGER, event_id INTEGER, question_id TEXT, condition_id TEXT, content TEXT NOT NULL, state TEXT, show INTEGER, tx_hash TEXT, created_at INTEGER, tx_at INTEGER, first_seen_at INTEGER NOT NULL, visible_at INTEGER, primed INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL, lookup_tries INTEGER NOT NULL DEFAULT 0);
    CREATE INDEX IF NOT EXISTS idx_market_clarifications_condition ON market_clarifications(condition_id);
    CREATE INDEX IF NOT EXISTS idx_market_clarifications_visible ON market_clarifications(visible_at);
    CREATE INDEX IF NOT EXISTS idx_market_clarifications_seen ON market_clarifications(first_seen_at);
    -- 做市商库存偏斜(下一轮脑暴 W19,lib/mmInventory.ts):成交前 50 名的市场每小时一行,前 100 名持有人里
    -- 已识别做市商两边各持多少股。ts = 整点小时;top_json = 净持仓最大的几个做市商。存 90 天。
    CREATE TABLE IF NOT EXISTS mm_inventory (condition_id TEXT NOT NULL, ts INTEGER NOT NULL, read_at INTEGER NOT NULL, outcome0 TEXT, outcome1 TEXT, price0 REAL, price1 REAL, holders0 INTEGER NOT NULL, holders1 INTEGER NOT NULL, mm_wallets INTEGER NOT NULL, shares0 REAL NOT NULL, shares1 REAL NOT NULL, top_json TEXT, PRIMARY KEY (condition_id, ts));
    CREATE INDEX IF NOT EXISTS idx_mm_inventory_ts ON mm_inventory(ts);
    -- 疑似同一人(下一轮脑暴 W18,lib/sameEntity.ts、lib/sameEntityChain.ts):从 Polygon 节点读的钱包入金。
    -- - wallet_chain:一个钱包一行。第一笔活动前后转进来的第一笔抵押币是谁打的(funder;via = transfer 转账
    --   本身 / receipt 同一笔交易里 / sender 交易发起人),funding_status = ok | nofunder | none | partial |
    --   old(太老,公共节点读不到) | noage | error。按 read_at 留 365 天。
    -- - chain_addresses:地址是不是合约、发过几笔交易(热钱包、中继发过成千上万笔)。按 read_at 留 30 天。
    -- 只给管理页和(开关打开后)钱包页的「疑似同一人」读,不进告警、推送和战绩。
    CREATE TABLE IF NOT EXISTS wallet_chain (wallet TEXT PRIMARY KEY, read_at INTEGER NOT NULL, first_ts INTEGER, funding_status TEXT NOT NULL, funder TEXT, via TEXT, fund_tx TEXT, fund_usd REAL, fund_symbol TEXT, error TEXT);
    CREATE INDEX IF NOT EXISTS idx_wallet_chain_funder ON wallet_chain(funder);
    CREATE INDEX IF NOT EXISTS idx_wallet_chain_read ON wallet_chain(read_at);
    CREATE TABLE IF NOT EXISTS chain_addresses (address TEXT PRIMARY KEY, contract INTEGER, sent INTEGER, read_at INTEGER NOT NULL);
  `);
  // 结算说明上一次按 id 问 gamma 的时刻(W3 补查):试满三轮以后每 6 小时再问一次。老行是 NULL。
  try {
    db.prepare(
      "ALTER TABLE market_clarifications ADD COLUMN lookup_at INTEGER",
    ).run();
  } catch {
    // column already present
  }
  // 钱包「跟得上」评分(2026-12-11,下一轮脑暴 W7,lib/walletFollow.ts)。一行 = 一个钱包近 90 天
  // 买入大额提醒晚 1、5、15 分钟(和合单推送那一刻)跟进去、扣吃单费后的回报和结论。引擎每 6 小时
  // 整张表重算一遍,可以随时重建,不登记保留期。
  db.exec(`
    CREATE TABLE IF NOT EXISTS wallet_follow_scores (wallet TEXT PRIMARY KEY, verdict TEXT NOT NULL, basis TEXT NOT NULL, legs_json TEXT NOT NULL, fee_unknown INTEGER NOT NULL DEFAULT 0, after_close INTEGER NOT NULL DEFAULT 0, computed_at INTEGER NOT NULL);
  `);
  // 钱包持仓日历(2026-12-11,下一轮脑暴 W2,lib/positionSnapshot.ts)。一行 = 一个钱包一个已收盘 UTC 日
  // 收盘时的仓(上游 /v2/positions/snapshot,一天定了不再变):合计照上游的,仓只留市值最大的 500 个。
  // 钱包页有人点开才去读;是缓存,读到 30 天后清(写入时顺手清)。
  db.exec(`
    CREATE TABLE IF NOT EXISTS wallet_snapshot_days (wallet TEXT NOT NULL, day TEXT NOT NULL, summary_json TEXT, rows_json TEXT NOT NULL, rows_read INTEGER NOT NULL DEFAULT 0, truncated INTEGER NOT NULL DEFAULT 0, fetched_at INTEGER NOT NULL, PRIMARY KEY (wallet, day));
    CREATE INDEX IF NOT EXISTS idx_wallet_snapshot_days_fetched ON wallet_snapshot_days(fetched_at);
  `);
  // 挑战期到几点(2026-12-11,下一轮脑暴 W4):V2 市场 UMA 这一轮提议的 expires_at,只在挑战期里
  // 有值。老行是 NULL,下一轮查到就补上。
  try {
    db.prepare(
      "ALTER TABLE settlement_watch ADD COLUMN challenge_ends_at INTEGER",
    ).run();
  } catch {
    // column already present
  }
  // 拆单累计过档(2026-11-05,第二轮 U12,lib/accumAlerts.ts)。一行 = 引擎看到一个钱包在
  // 一个市场一个结果上拆单买入、留存成本过了一档(或升了一档)的那一刻:当时的金额、买入
  // 均价、窗口里最后一笔的价格、钱包在不在池子里。Telegram 的「拆单累计」和个人规则的
  // 同名事件都从这里来;不写 alerts,不进战绩、信号和记分卡。留 180 天,是以后决定进不进
  // /record 的前向记录;窗口滚过去就看不到当时的样子,删了补不回来。
  db.exec(`
    CREATE TABLE IF NOT EXISTS accum_alerts (id INTEGER PRIMARY KEY AUTOINCREMENT, wallet TEXT NOT NULL, condition_id TEXT NOT NULL, outcome_index INTEGER NOT NULL, outcome TEXT, asset TEXT, title TEXT, slug TEXT, event_slug TEXT, tier_usd INTEGER NOT NULL, exposure_usd REAL NOT NULL, buy_usd REAL NOT NULL, sell_usd REAL NOT NULL, buy_count INTEGER NOT NULL, max_buy_usd REAL NOT NULL, avg_buy_price REAL NOT NULL, price_at REAL, first_ts INTEGER NOT NULL, last_ts INTEGER NOT NULL, wallet_status TEXT, covered_sec INTEGER, window_sec INTEGER NOT NULL, floor_usd REAL NOT NULL, rule_version INTEGER NOT NULL, created_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_accum_alerts_key ON accum_alerts(wallet, condition_id, outcome_index, created_at);
    CREATE INDEX IF NOT EXISTS idx_accum_alerts_created ON accum_alerts(created_at);
  `);
  // accum_alerts 的结算结果(拆单聚合 P7,2026-12-03):resolved(0/1)、这个结果的结算价、按买入
  // 均价判的输赢(settleWon,平局是 NULL)、上一次查结算的时刻。结果回填循环每轮按预算补
  // (lib/accumOutcomes.ts),上线以来的行都补,不只是加列之后的;没结算的结算价和输赢一直是
  // NULL。只给 /manage 的拆单累计评估读,不进推送、战绩和任何已发布的数字。缺列时才写。
  for (const col of [
    "resolved INTEGER NOT NULL DEFAULT 0",
    "resolution_price REAL",
    "won INTEGER",
    "checked_at INTEGER",
    // 这一条从哪来(2026-12-07,建仓层并进拆单累计):'window' 是近 6 小时窗口里的拆单(原来的
    // 那一种,旧行都是它),'build' 是建仓层(lib/orders/buildAccum.ts)跨小时、跨天串起来的。
    // 拆单累计评估和建仓层对照只读 'window'。
    "source TEXT NOT NULL DEFAULT 'window'",
  ]) {
    try {
      db.prepare(`ALTER TABLE accum_alerts ADD COLUMN ${col}`).run();
    } catch {
      // column already present
    }
  }
  // 结算口径核对(2026-11-05,第二轮 U16,lib/settlementCrosscheck.ts)。一行 = 一个本站结算过
  // (或还有没结算信号)的市场,在 /v2/resolutions 和 /v2/tokens 上最近一次问到的样子:阶段、
  // 结果、链上结算时刻、token 的结算价和结果名。只是上游答复的缓存,删了引擎会一轮轮重查回来;
  // 不进结算、战绩、信号和告警,/manage「阈值重推」页的核对报告从这里读。
  db.exec(`
    CREATE TABLE IF NOT EXISTS settlement_crosscheck (condition_id TEXT PRIMARY KEY, res_phase TEXT, res_status TEXT, res_verdict TEXT, res_resolved_at INTEGER, res_contested INTEGER NOT NULL DEFAULT 0, tok_state TEXT, tok_verdict TEXT, tok_price0 REAL, tok_price1 REAL, tok_outcome0 TEXT, tok_outcome1 TEXT, attempts INTEGER NOT NULL DEFAULT 0, checked_at INTEGER NOT NULL, error TEXT);
  `);
  // markout 价格源核对(2026-11-05,第二轮 U17,lib/markoutCrosscheck.ts)。一行 = 一个已发布的
  // markout 读数(告警的 10 分钟 / 1 小时 / 24 小时,跟单仓的形成价 / 30 分钟 / 2 小时)在
  // /v2/prices-history 上按同一条取点规矩重算的结果,外加目标时刻前后 5 分钟、30 分钟的价格
  // 区间。只是上游答复的缓存,删了引擎会重查(只要还在 v2 一分钟数据的保留期里);留 90 天,
  // 不进成绩、战绩、告警和跟单,/manage「阈值重推」页的核对报告从这里读。
  db.exec(`
    CREATE TABLE IF NOT EXISTS markout_crosscheck (kind TEXT NOT NULL, ref_id INTEGER NOT NULL, mark TEXT NOT NULL, target_ts INTEGER NOT NULL, v2_price REAL, v2_ts INTEGER, near_lo REAL, near_hi REAL, win_lo REAL, win_hi REAL, points INTEGER NOT NULL DEFAULT 0, attempts INTEGER NOT NULL DEFAULT 0, checked_at INTEGER NOT NULL, error TEXT, PRIMARY KEY (kind, ref_id, mark));
    CREATE INDEX IF NOT EXISTS idx_markout_crosscheck_target ON markout_crosscheck(target_ts);
  `);
  // 存储台账(2026-11-06,第二轮 U18,lib/storageLedger.ts)。storage_ledger 一行 = 某个 UTC 日
  // 量到的一张表:行数、表连同它的索引占的字节、其中索引的字节,登记了保留期的表还有最老一行
  // 的时刻(unix 秒);量这张表出错时这几列为 NULL。storage_ledger_runs 一行 = 那天的这次测量:
  // 页大小、页数、空闲页、主库文件和 WAL 的大小、备份目录、磁盘余量、花了多久、几张表没量到。
  // 都留 90 天,只给 /manage「健康度」页看;删了只丢以前的读数(过去的大小量不回来,增速从头
  // 攒),不动任何公开数字。
  db.exec(`
    CREATE TABLE IF NOT EXISTS storage_ledger (day TEXT NOT NULL, name TEXT NOT NULL, row_count INTEGER, bytes INTEGER, index_bytes INTEGER, oldest_sec INTEGER, measured_at INTEGER NOT NULL, PRIMARY KEY (day, name));
    CREATE TABLE IF NOT EXISTS storage_ledger_runs (day TEXT PRIMARY KEY, started_at INTEGER NOT NULL, finished_at INTEGER NOT NULL, ms INTEGER NOT NULL, page_size INTEGER NOT NULL, page_count INTEGER NOT NULL, freelist_count INTEGER NOT NULL, file_bytes INTEGER, wal_bytes INTEGER, backup_count INTEGER NOT NULL, backup_bytes INTEGER NOT NULL, disk_free_bytes INTEGER, disk_total_bytes INTEGER, tables INTEGER NOT NULL, failed INTEGER NOT NULL, first_error TEXT);
  `);
  // 成交间隔的每日计数(2026-12-03,拆单聚合 S7,lib/orders/gapStats.ts)。一行 = 某个 UTC 日
  // 的一类计数:kind 是 gap(每笔成交和同键上一笔的间隔落进哪个桶)、sess60/90/120/180(按各
  // 候选间隔切出的合单,在收单那天计)或 cover(处理了几秒、缺了几秒、几轮);n 是笔数、张数或
  // 秒数,usd 是金额。只存计数,不存逐笔成交;处理到哪里记在 config 的 order_gap_through。留
  // 400 天,只给 /manage「阈值重推」页的「合单校准」看,不进推送,不动任何公开数字。
  db.exec(`
    CREATE TABLE IF NOT EXISTS order_gap_stats (day TEXT NOT NULL, kind TEXT NOT NULL, bucket TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 0, usd REAL NOT NULL DEFAULT 0, PRIMARY KEY (day, kind, bucket));
  `);
  // 开关与闸门的每日读数(2026-12-17,Y1,lib/gateDaily.ts)。一行 = 某个 UTC 日的一个编号:结论
  // (ready/wait/thin/na)、开关当时开没开、一句话读数、原始读数(JSON)和读了多少毫秒。引擎每天算一次,
  // 接在每日自检后面发运维出口,管理页的开关总表读它。留 400 天;删了只丢以前的读数,不动任何公开数字。
  db.exec(`
    CREATE TABLE IF NOT EXISTS gate_daily (day TEXT NOT NULL, gate_id TEXT NOT NULL, verdict TEXT NOT NULL, state TEXT, text TEXT NOT NULL, wait_days INTEGER, reading TEXT NOT NULL, ms INTEGER NOT NULL, computed_at INTEGER NOT NULL, PRIMARY KEY (day, gate_id));
  `);
  // 链上大额成交对账(2026-12-17,Y4,lib/chainFills.ts)。一小时一行:链上吃单 ≥ $10k 的笔数和金额、本地对上
  // 的、按市场确认才找到的、漏掉的和样本。只给 /manage 健康度看,不动任何公开数字。留 90 天。
  initializeChainFillsSchema(db);
  initializeAlertLatencySchema(db);
  initializePerpsSchema(db);
  // 结算风险分(2026-12-17,Y24,lib/settleRisk.ts)。settle_risk 每个市场最新一行(只留这一轮的范围),
  // settle_risk_day 每天一份快照、留 400 天给回看。研究读数,开关 settle_risk_public 打开之前不对外。
  initializeSettleRiskSchema(db);
  initializeFollowVerdictSchema(db);
  // 能力名单和它跟现在聪明钱池的并排记录(2026-12-24,R6,lib/abilityList.ts)。
  initializeAbilitySchema(db);
  // 分段重推里在用和停用的规则(2026-12-24,R8,lib/segmentPass.ts)。
  initializeSegmentSchema(db);
  initializePageVisitSchema(db);
  // 持仓行 metadata 和本站组合单推断的比对(2026-12-17,Y3,lib/positionMeta.ts)。一天一行,只给 /manage
  // 健康度看,不动任何公开数字。留 90 天。
  initializePositionMetaSchema(db);
  // 合单引擎(2026-12-03,拆单聚合 S10,lib/orders/engine.ts、lib/orders/store.ts)。同一钱包、
  // 同一结果代币、同一方向、间隔不超过 gapSec 的成交并成一张合单,触发了才落库:
  // - orders:一张合单。open_key(钱包、代币、方向、首笔时间)唯一,两个进程抢同一张时兜底;
  //   root_id / seq 是所属跟进链的根和链里第几次出手(根为 0)。合计只算成功写进 order_fills
  //   的成交。永久。
  // - order_fills:合单里的一笔成交,主键 dedup_key 和 alerts.dedup_key 同一个算法,一查就能
  //   对上逐笔提醒;caught_at 是引擎第一次抓到它的时刻(延迟读数用;引擎开始抓之前就发生的成交为
  //   NULL,那时它没在跑)。留 90 天。
  // - order_chains:跟进链,同一钱包、同一代币、同一方向的累计;tracking_until 之前同键的成交
  //   一到就挂上来。永久。
  // - order_events:开单、收单这些该让读者知道的变化,(root_id, kind, seq) 唯一;影子运行时
  //   push_state 留空。永久。
  // - order_params:触发条件的快照,按内容的哈希去重。永久。
  // - order_messages(S11):一条合单消息在一个出口(tg、discord)里的消息编号,原地编辑用。
  //   (event_id, outlet, target_key) 唯一;rendered_rev / rendered_hash 是最近一次发出或编辑时
  //   链的版本号和正文的哈希,落后于链的才再编辑;编辑不了的标 dead。role 是 root(这条链在
  //   这个出口的根消息,跟着链编辑)或 reply(S12 的加码、撤退、清仓回复,发出后不改)。留 30 天。
  // - order_quotes(S13):合单推送一次读盘口的结果,现价段和之后的可跟性统计用。kind 是 post
  //   (每条发出的首发一行)、final(收单时的定稿编辑)、follow(加码、撤退、清仓的回复);
  //   status 是 ok、timeout、error,或者 pending(首发之后排着等后台读)、expired(排了 5 分钟
  //   没轮到)。读不到时价格列留空,不写 0。(event_id, kind) 唯一。永久。
  // - order_rereads(S15):合单的点名补读,一张合单最多两行,kind 是 fire(触发时)或 close(收单
  //   时),(order_id, kind) 是主键,两个进程抢同一次补读时兜底。status 是 running(读着)、ok、
  //   error、timeout(45 秒没回来)、dropped(开关关掉时还没落库的);start_ts、end_ts 是读的时间窗
  //   (首笔到末笔之后一个合并间隔);added、added_usd 是计入合计的小单,maker、maker_usd 是落库
  //   但不计入的挂单成交;truncated 是上游的页数用完了还有(这时不写挂单成交)。补读写进 order_fills
  //   的行 source 是 reread,挂单成交 taker 和 counted 都是 0。留 90 天,和 order_fills 一起清。
  // - order_outcomes(S17):全小单合单的结算结果。收单时还是全小单的根合单(small_only = 1,没有
  //   alerts 行)收单那一刻记一行(resolved = 0),结果回填循环补 resolved、resolution_price、
  //   won、checked_at(lib/orders/outcomes.ts)。战绩归属以收单时的状态为准:收单之后才进来锚点的
  //   合单照样留着。单独记,不进逐笔和合单两种口径的战绩。永久。
  // 影子运行只落库,不推送,不动 alerts 和任何已发布的数字;合单推送打开后才写 order_messages
  // 和 order_quotes。
  db.exec(`
    CREATE TABLE IF NOT EXISTS orders (id INTEGER PRIMARY KEY AUTOINCREMENT, open_key TEXT NOT NULL UNIQUE, root_id INTEGER, seq INTEGER NOT NULL, role TEXT NOT NULL, flip_of INTEGER, wallet TEXT NOT NULL, asset TEXT NOT NULL, side TEXT NOT NULL, condition_id TEXT NOT NULL, outcome TEXT, outcome_index INTEGER, title TEXT, slug TEXT, event_slug TEXT, first_ts INTEGER NOT NULL, last_ts INTEGER NOT NULL, fills INTEGER NOT NULL DEFAULT 0, usd REAL NOT NULL DEFAULT 0, shares REAL NOT NULL DEFAULT 0, vwap REAL, min_price REAL, max_price REAL, anchored INTEGER NOT NULL DEFAULT 0, anchored_usd REAL NOT NULL DEFAULT 0, small_only INTEGER NOT NULL DEFAULT 0, state TEXT NOT NULL DEFAULT 'open', close_reason TEXT, closed_at INTEGER, fired_at INTEGER NOT NULL, mode TEXT NOT NULL, rev INTEGER NOT NULL DEFAULT 0, smart INTEGER NOT NULL DEFAULT 0, params_hash TEXT, rule_version INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_orders_key ON orders(wallet, asset, side, last_ts);
    CREATE INDEX IF NOT EXISTS idx_orders_root ON orders(root_id, seq);
    CREATE INDEX IF NOT EXISTS idx_orders_state ON orders(state);
    CREATE INDEX IF NOT EXISTS idx_orders_fired ON orders(fired_at);
    CREATE INDEX IF NOT EXISTS idx_orders_market ON orders(condition_id, fired_at);
    CREATE TABLE IF NOT EXISTS order_fills (dedup_key TEXT PRIMARY KEY, order_id INTEGER NOT NULL, root_id INTEGER NOT NULL, ts INTEGER NOT NULL, usd REAL NOT NULL, size REAL NOT NULL, price REAL NOT NULL, tx TEXT, anchored INTEGER NOT NULL DEFAULT 0, taker INTEGER NOT NULL DEFAULT 1, counted INTEGER NOT NULL DEFAULT 1, source TEXT NOT NULL DEFAULT 'feed', caught_at INTEGER);
    CREATE INDEX IF NOT EXISTS idx_order_fills_order ON order_fills(order_id);
    CREATE INDEX IF NOT EXISTS idx_order_fills_root ON order_fills(root_id);
    CREATE INDEX IF NOT EXISTS idx_order_fills_ts ON order_fills(ts);
    CREATE TABLE IF NOT EXISTS order_chains (root_id INTEGER PRIMARY KEY, wallet TEXT NOT NULL, asset TEXT NOT NULL, side TEXT NOT NULL, condition_id TEXT NOT NULL, flip_asset TEXT, orders INTEGER NOT NULL DEFAULT 0, fills INTEGER NOT NULL DEFAULT 0, usd REAL NOT NULL DEFAULT 0, shares REAL NOT NULL DEFAULT 0, vwap REAL, anchored_usd REAL NOT NULL DEFAULT 0, exit_usd REAL NOT NULL DEFAULT 0, exit_shares REAL NOT NULL DEFAULT 0, known_usd REAL, known_tier INTEGER, last_notify_at INTEGER, pending_add INTEGER NOT NULL DEFAULT 0, exit_level INTEGER NOT NULL DEFAULT 0, flip_root_id INTEGER, flipped_at INTEGER, tracking_until INTEGER NOT NULL, ended_reason TEXT, mode TEXT NOT NULL, rev INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_order_chains_key ON order_chains(wallet, asset, side, tracking_until);
    CREATE INDEX IF NOT EXISTS idx_order_chains_until ON order_chains(tracking_until);
    CREATE TABLE IF NOT EXISTS order_events (id INTEGER PRIMARY KEY AUTOINCREMENT, root_id INTEGER NOT NULL, order_id INTEGER NOT NULL, kind TEXT NOT NULL, seq INTEGER NOT NULL, usd REAL NOT NULL, anchored_usd REAL NOT NULL, known_before REAL, tier INTEGER, payload TEXT NOT NULL, mode TEXT NOT NULL, push_state TEXT NOT NULL DEFAULT '', claimed_at INTEGER, created_at INTEGER NOT NULL, UNIQUE (root_id, kind, seq));
    CREATE TABLE IF NOT EXISTS order_params (hash TEXT PRIMARY KEY, json TEXT NOT NULL, created_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_order_events_push ON order_events(mode, push_state, kind);
    CREATE INDEX IF NOT EXISTS idx_order_events_created ON order_events(created_at);
    CREATE TABLE IF NOT EXISTS order_messages (id INTEGER PRIMARY KEY AUTOINCREMENT, root_id INTEGER NOT NULL, event_id INTEGER NOT NULL, outlet TEXT NOT NULL, target_key TEXT NOT NULL, chat_id TEXT NOT NULL, message_id TEXT NOT NULL, role TEXT NOT NULL, rendered_rev INTEGER NOT NULL, rendered_hash TEXT, state TEXT NOT NULL DEFAULT 'live', created_at INTEGER NOT NULL, edited_at INTEGER, UNIQUE (event_id, outlet, target_key));
    CREATE INDEX IF NOT EXISTS idx_order_messages_root ON order_messages(root_id, outlet, state);
    CREATE INDEX IF NOT EXISTS idx_order_messages_created ON order_messages(created_at);
    CREATE TABLE IF NOT EXISTS order_quotes (id INTEGER PRIMARY KEY AUTOINCREMENT, root_id INTEGER NOT NULL, order_id INTEGER NOT NULL, event_id INTEGER NOT NULL, kind TEXT NOT NULL, status TEXT NOT NULL, at INTEGER NOT NULL, last_fill_ts INTEGER NOT NULL, vwap REAL, best_ask REAL, best_bid REAL, ask_100 REAL, retention REAL, stale INTEGER NOT NULL DEFAULT 0, UNIQUE (event_id, kind));
    CREATE INDEX IF NOT EXISTS idx_order_quotes_root ON order_quotes(root_id);
    CREATE INDEX IF NOT EXISTS idx_order_quotes_kind ON order_quotes(kind, at);
    CREATE INDEX IF NOT EXISTS idx_order_quotes_pending ON order_quotes(id) WHERE status = 'pending';
    CREATE TABLE IF NOT EXISTS order_rereads (order_id INTEGER NOT NULL, kind TEXT NOT NULL, root_id INTEGER NOT NULL, status TEXT NOT NULL, at INTEGER NOT NULL, done_at INTEGER, start_ts INTEGER NOT NULL, end_ts INTEGER NOT NULL, taker_rows INTEGER, all_rows INTEGER, added INTEGER NOT NULL DEFAULT 0, added_usd REAL NOT NULL DEFAULT 0, maker INTEGER NOT NULL DEFAULT 0, maker_usd REAL NOT NULL DEFAULT 0, truncated INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (order_id, kind));
    CREATE INDEX IF NOT EXISTS idx_order_rereads_at ON order_rereads(at);
    CREATE TABLE IF NOT EXISTS order_outcomes (order_id INTEGER PRIMARY KEY, resolved INTEGER NOT NULL DEFAULT 0, resolution_price REAL, won INTEGER, checked_at INTEGER);
    CREATE INDEX IF NOT EXISTS idx_order_outcomes_pending ON order_outcomes(checked_at) WHERE resolved = 0;
    -- 同事件合并（2026-12-05，拆单聚合 S30，P28，lib/orders/eventMerge.ts）：一行是并进别的链那条消息的
    -- 一条链（root_id），leader_root_id 是消息原本属于的那条链。只在开关开着、首发真的合进去时写。
    CREATE TABLE IF NOT EXISTS order_event_merges (root_id INTEGER PRIMARY KEY, leader_root_id INTEGER NOT NULL, merged_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_order_event_merges_leader ON order_event_merges(leader_root_id);
    -- 被动建仓（2026-12-05，拆单聚合 S32，P30，lib/passiveBuilds.ts）：持仓快照循环替换一个钱包之前，成本比
    -- 上一次快照涨了 $10,000 以上的（钱包、市场、结果）一行，带两次快照之间看得到的吃单、挂单金额。留 90 天。
    CREATE TABLE IF NOT EXISTS position_builds (wallet TEXT NOT NULL, condition_id TEXT NOT NULL, outcome_index INTEGER NOT NULL, outcome TEXT, title TEXT, event_slug TEXT, prev_at INTEGER NOT NULL, at INTEGER NOT NULL, d_size REAL NOT NULL, d_cost REAL NOT NULL, taker_usd REAL NOT NULL DEFAULT 0, maker_usd REAL NOT NULL DEFAULT 0, PRIMARY KEY (wallet, condition_id, outcome_index, at));
    CREATE INDEX IF NOT EXISTS idx_position_builds_at ON position_builds(at);
  `);
  // 试单雷达(2026-12-05,拆单聚合 S33,P31,lib/orders/probes.ts):首发合单触发时那一次点名补读往前
  // 多读 5 分钟,同一代币、同一方向、首笔之前、低于 $2,000 的吃单记一行(只看聪明钱池、近 30 天没碰过
  // 这个市场的)。lead_sec 是比合单首笔早几秒。按 ts 留 90 天,和 order_fills 一起清。只给管理页看。
  db.exec(`
    CREATE TABLE IF NOT EXISTS probe_fills (order_id INTEGER NOT NULL, dedup_key TEXT NOT NULL, root_id INTEGER NOT NULL, wallet TEXT NOT NULL, asset TEXT NOT NULL, condition_id TEXT NOT NULL, ts INTEGER NOT NULL, usd REAL NOT NULL, price REAL NOT NULL, lead_sec INTEGER NOT NULL, found_at INTEGER NOT NULL, PRIMARY KEY (order_id, dedup_key));
    CREATE INDEX IF NOT EXISTS idx_probe_fills_ts ON probe_fills(ts);
  `);
  // 多钱包同步(2026-12-05,拆单聚合 S34,P32,lib/orders/walletSync.ts):共识窗口里同一代币、同一方向、
  // 两个钱包相隔 ≤ 2 秒、金额相差 ≤ 10% 的两笔记一次。一行 = 某个 UTC 日、一对钱包(小写、字典序)、
  // 一个市场;syncs 次数,usd 两笔合计。留 30 天。研究读数,只给管理页看,不说这对钱包是同一个人。
  db.exec(`
    CREATE TABLE IF NOT EXISTS wallet_sync_pairs (day TEXT NOT NULL, wallet_a TEXT NOT NULL, wallet_b TEXT NOT NULL, condition_id TEXT NOT NULL, syncs INTEGER NOT NULL DEFAULT 0, usd REAL NOT NULL DEFAULT 0, PRIMARY KEY (day, wallet_a, wallet_b, condition_id));
  `);
  // 链上订单哈希校准(2026-12-05,拆单聚合 S35,P33,lib/orders/hashCalibration.ts):研究脚本在运行器或
  // 自己的电脑上读 Polygon 回执,按订单哈希核对合单的分组,结果经管理员接口写回来。一次一行,留 90 天。
  db.exec(`
    CREATE TABLE IF NOT EXISTS order_hash_calibration (run_at INTEGER PRIMARY KEY, since INTEGER NOT NULL, orders INTEGER NOT NULL, consistent INTEGER NOT NULL, split INTEGER NOT NULL, merged INTEGER NOT NULL, unknown INTEGER NOT NULL, txs INTEGER NOT NULL, tx_errors INTEGER NOT NULL);
  `);
  // 合单的对手盘(2026-12-05,拆单聚合 S28,P26,lib/orders/counterparty.ts):页面上点开一张合单时
  // 按市场读一次成交(连挂单方),同一笔交易里被它吃掉的挂单方按钱包合计。
  // - order_counterparty_reads:这张合单读过了。status 是 ok,或者 out_of_reach(上游往回翻不到它的
  //   首笔);fills 是这个钱包自己吃单的笔数(按交易),matched_fills 是其中找到了对手的;oldest_ts、
  //   pages 是上游翻到哪里、翻了几页。一张合单一行,读过就不再调上游。
  // - order_counterparties:每个对手一行,金额(份额 × 成交价)、份额、行数,读的时刻在不在聪明钱
  //   名单上(smart、smart_label 是名单标签)、是不是做市商(mm)。
  // 两张都按 read_at 留 90 天(跟成交明细),和 order_fills 一起清。只给页面看,不进推送和契约。
  db.exec(`
    CREATE TABLE IF NOT EXISTS order_counterparty_reads (order_id INTEGER PRIMARY KEY, read_at INTEGER NOT NULL, status TEXT NOT NULL, fills INTEGER NOT NULL, matched_fills INTEGER NOT NULL, oldest_ts INTEGER, pages INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_order_counterparty_reads_at ON order_counterparty_reads(read_at);
    CREATE TABLE IF NOT EXISTS order_counterparties (order_id INTEGER NOT NULL, wallet TEXT NOT NULL, usd REAL NOT NULL, shares REAL NOT NULL, rows INTEGER NOT NULL, smart INTEGER NOT NULL DEFAULT 0, smart_label TEXT, mm INTEGER NOT NULL DEFAULT 0, read_at INTEGER NOT NULL, PRIMARY KEY (order_id, wallet));
    CREATE INDEX IF NOT EXISTS idx_order_counterparties_at ON order_counterparties(read_at);
  `);
  // 合单口径战绩开始并排的时刻(拆单聚合 S23,P21;键名即 lib/orders/recordLayers.ts 的
  // ORDER_RECORD_SINCE_KEY):这一版第一次打开库时写一次,之后不改,写法和 outcome_minute_since
  // 一样。管理页闸门 B 的「并排天数」从它算。先读后写:稳态下打开库不写任何东西。
  if (
    !db.prepare("SELECT 1 FROM config WHERE key = 'order_record_since'").get()
  ) {
    db.prepare(
      "INSERT OR IGNORE INTO config (key, value) VALUES ('order_record_since', ?)",
    ).run(String(Math.floor(Date.now() / 1000)));
  }
  // 发现通道按合单的并列读数(拆单聚合 S25,P23,lib/discovery.ts 的 recordOrderCompare)。一行 =
  // 一个(钱包、通道、市场)在拆单或内幕通道上按单笔、按合单两种判法各过没过(只升不降),以及
  // 笔数、张数、平均每笔和平均每张的金额(跟最新的观察走)。只给 /manage「合单校准」的对照卡片
  // 看:证据表 wallet_candidates 和入池判定都不读它。按最后一笔买入的时间留 30 天,写的时候顺手清。
  db.exec(`
    CREATE TABLE IF NOT EXISTS discovery_order_compare (address TEXT NOT NULL, channel TEXT NOT NULL, condition_id TEXT NOT NULL, by_fill INTEGER NOT NULL, by_order INTEGER NOT NULL, fills INTEGER NOT NULL, orders INTEGER NOT NULL, avg_fill_usd REAL NOT NULL, avg_order_usd REAL NOT NULL, evidence_ts INTEGER NOT NULL, title TEXT, slug TEXT, outcome TEXT, first_seen INTEGER NOT NULL, last_seen INTEGER NOT NULL, PRIMARY KEY (address, channel, condition_id));
    CREATE INDEX IF NOT EXISTS idx_discovery_order_compare_ts ON discovery_order_compare(evidence_ts);
  `);
  // 每个初始化器在稳态库上必须只读(建表 IF NOT EXISTS 已存在时不取锁;补种 /
  // 回填先用只读探针确认有活再写)。openDb 每个请求、每个 tick 都跑一遍,而一条
  // 0 行的 INSERT 或 BEGIN IMMEDIATE 照样抢 WAL 写锁,撞上别的写者就等满 5 s
  // busy 超时抛 SQLITE_BUSY。identitySchema.test.ts / billingSchema.test.ts
  // 各有一条「第二连接持写事务时打开不抛错」的测试守这条线。
  initializeIdentitySchema(db);
  initializeDiscordSchema(db);
  initializeBillingSchema(db);
  // API 套餐和计量(Y30 / T21,lib/apiPlanStore.ts、lib/apiUsage.ts):api_keys.api_plan、商品类别、
  // API 授予、每天的调用数(400 天)。要在 billing 表之后。
  initializeApiPlanSchema(db);
  // 合作方(Y32 / T25,lib/partners.ts):一把 key 一个,存它自己的下单链接参数。永久,行数很少。
  initializePartnerSchema(db);
  initializeNotificationsSchema(db);
  // 浏览器推送的订阅(下一轮脑暴 W14,lib/webPush.ts)。
  initializeWebPushSchema(db);
  // 开关改动记录(Y2,lib/switchLog.ts):开关总表的「上次改动」。永久,行数很少。
  initializeSwitchLogSchema(db);
  // 保存的机会榜筛选(Y23 / T14,lib/savedScreens.ts):每人最多 10 条,账户删掉时触发器一起删。
  initializeSavedScreensSchema(db);
  // 我的持仓体检(Y16 / T15,lib/myPositions.ts):用户贴的钱包(每人 3 个)和「聪明钱减仓」提醒(一人一条)。
  initializeMyPositionsSchema(db);
  // 永续资金费率提醒(Y7 / T28,lib/perps/funding.ts):一人一条,账户删掉时触发器一起删。
  initializePerpsFundingSchema(db);
  initializePerpsWhaleSchema(db);
  // 永续爆仓提醒(Z7,lib/perps/liqAlerts.ts):频道发过的提醒 90 天,个人规则一人一条。
  initializePerpsLiqSchema(db);
  initializePerpsBoardSchema(db);
  initializeLadderSchema(db);
  // 新盘雷达(Y13 / T36,lib/newMarkets.ts):WebSocket 推来的新盘 90 天,「新盘首批大单」提醒一人一条。
  initializeNewMarketsSchema(db);
  initializeHolderCommentsSchema(db);
  // 比分流录制(Y14 / T38,lib/sportsScores.ts):只在比分或状态变了时写一行,30 天。
  initializeSportsScoresSchema(db);
  // 钱包关注夹(Y17 / T40,lib/walletGroups.ts):用户自建的钱包分组,每人 5 组、每组 50 个钱包。
  initializeWalletGroupsSchema(db);
  // AI 解读(Y18 / T41,lib/aiExplain.ts):每次调模型一行,90 天。没有 ANTHROPIC_API_KEY 时表是空的。
  initializeAiExplainSchema(db);
  // 指数(Y27 / T16,lib/indices.ts):四个指数每天定稿一行,永久保留。
  initializeIndicesSchema(db);
  // 事件复盘(Y28 / T18,lib/eventRecap.ts):大事件结算满 24 小时后定稿一页,永久保留。
  initializeEventRecapSchema(db);
  // 每日鲸鱼故事(R17,lib/story.ts):一天一行,永久保留。
  initializeStorySchema(db);
  // 首访三步引导记到哪一步(下一轮脑暴 W17,lib/onboarding.ts)。
  initializeOnboardingSchema(db);
  // 周报存档(下一轮脑暴 W15,lib/weeklyArchive.ts):每周一冻一份上一周的成绩单。
  initializeWeeklyArchiveSchema(db);
  initializeUpdownSchema(db);
  initializeSeriesSchema(db);
  // 流动性奖励(Z3,lib/rewards.ts):有奖励的市场每个一行(每 30 分钟覆盖),每天的读数留 400 天。
  initializeRewardsSchema(db);
  // 已经存下的品类归到一级品类,只跑一次(下一轮优化 R4,lib/categoryMigration.ts)。
  normalizeStoredCategories(db);
  return db;
}
export type DB = ReturnType<typeof openDb>;
