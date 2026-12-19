import type { DB } from "./db";

// 行情序列的表(Coinglass 方向第一期,2026-11-10)。
//
// 每 5 分钟把 gamma 上按 24h 成交排前 1,000 的市场存一轮快照,一天近 30 万行,而引擎、
// 网站和库都在同一个进程、同一个文件里(2026-11-10 定的:不改架构)。所以这几张表不照
// 仓库里别的表那样写(66 个字符的 condition_id、REAL、再加一个二级索引,实测一行
// 200–500 字节),而是:
//
//   - 市场用整数 id(series_market 这张字典),不重复存 condition_id;
//   - 价格和价差存万分之一的整数(0.5 → 5000),金额存整美元;
//   - WITHOUT ROWID,行直接按主键聚在一起,不另建二级索引;
//   - 没有读数的列是 NULL,不是 0。
//
// 实测(SQLite 3.53,4 KB 页,VACUUM 之后):5 分钟快照一行 25 字节,小时线和日线一行
// 37 字节。5 分钟快照一天约 7 MB,留 14 天;小时线一天不到 1 MB,留 400 天;日线一直留。
//
// 聚簇键跟着读法走:
//   - series_market_5m 按 (ts, market_id):每轮 1,000 行追加在尾部,只碰十来页;清理是
//     从头部按时间整段删;把一小时卷成小时线也是一段连续的扫描。要是按 (market_id, ts)
//     聚,每轮 1,000 行落在 1,000 个不同的页上,一天多写出几个 GB 的 WAL。
//   - series_market_1h / _1d 按 (market_id, ts):它们一小时、一天才写一次,而读的都是
//     「这个市场的一段」(市场卡的图、接口里的市场历史),一个市场的行挨在一起。
//
// 各列的口径:
//   - series_market_5m / _1h / _1d 的 vol 都是**累计成交**(gamma 的 volumeNum,整美元),
//     是这个桶里最后一个读数。某一小时、某一天成交了多少 = 相邻两行相减;中间缺了行
//     (市场掉出前 1,000、引擎停过)就是不知道,不是 0,也不能把一段空档的量算到一个桶上。
//   - _1h / _1d 的 o / h / l / c 是第一个结果的价格在这个桶里的开、高、低、收;liq、spread
//     是桶里最后一个读数;n 是这个桶里有几个 5 分钟读数(小时线满的是 12)。
//   - _1h / _1d 的 oi 是单个市场的未平仓量(整美元),由逐小时未平仓量那条循环写,行情
//     快照不碰它。
//   - series_cat_1h 是每个整点拍一次的分品类合计(当时开着的前 1,000 个市场):市场数、
//     事件数、24h 成交、流动性、事件未平仓量(同一个事件只算一次)。category、
//     subcategory 为 '' 表示没有。
//   - series_global 是全站读数:未平仓量(/v2/oi 的 GLOBAL 行)和 PUSD 总量,每 10 分钟
//     一行。
//   - series_vol_1h 是每个整点小时的全站成交(图表化 V6,2026-11-13,首页「全站走势」读它):
//     卷线卷完一小时,把这一小时有累计成交读数的市场逐个拿这一小时的累计成交减上一小时的,
//     加起来(整美元)。listed 是这一小时有累计成交读数的市场数,markets 是两头都有、而且
//     没往回走的那些(只有它们算进 vol)。上一小时没读数的市场(刚进前 1,000、引擎停过)
//     不算,所以 markets 比 listed 少很多的小时是下限;markets 为 0 是不知道,不是 0。一小时
//     一行,一直留。
//   - series_sweep 是每一轮快照的流水(读了几页、几个市场、完整不完整),「三天、99%
//     完整」那道关卡读它。
//   - market_latest 是每个市场最新的一行(宽表,REAL),页面读它;一天没再进前 1,000 的
//     市场删掉,所以它有界(一两千行),不用紧凑写法。
//   - series_flow_1h 是大单资金流的小时桶(lib/flowBuckets.ts):一行 = 一个小时里一个
//     市场、一个档位的买卖金额(整美元)和笔数,只在有成交时才有行。按 (ts, market_id,
//     bucket) 聚:写是整小时覆盖写,落在表尾;读全站、分品类的小时合计是一段连续的
//     扫描,读一个市场的一段是每小时一次主键前缀定位,所以也不另建二级索引。market_id
//     有两个保留值:0 是不在字典里的市场合计,-1 是短周期盘合计。
//   - series_flow_hour 是资金流每个小时的流水:读到了这一小时的哪一刻、多少笔、多少钱、
//     最后一次重算在什么时候。through 不到整点 + 1 小时就是这一小时没读全。fills / usd 是
//     全站单笔 ≥ $2,000 的合计;fills_10k / usd_10k 到 fills_1m / usd_1m(第三期 ⑥b)是同一批
//     成交里单笔不小于 $10,000、$50,000、$100,000、$1,000,000 的,按单笔金额分档的面板读它们。
//     这四条线以前的老行:$10,000、$50,000 两条补列时从 2、3 档算好补上,$100,000、
//     $1,000,000 那时候没分,是 NULL(不知道,不是 0)。buy、buy_10k、buy_50k(第三期 ⑧)是
//     $2,000、$10,000、$50,000 三条线里主动买入的金额,卖出 = 那条线的金额 − 买入;
//     smart_* / fresh_* 是聪明钱、新钱包两层(4、5 档)的全站笔数、金额和其中的买入。这几列
//     补列时从逐市场的行一次算齐(同一批成交),所以老行也有。ord_*(拆单聚合 S24,P22)是
//     按合单分档的一组:这一小时开始的合单几张、多少钱,合计不小于 $10,000 到 $1,000,000
//     四条线的,以及 $2,000、$10,000、$50,000 三条线里买入合单的金额(lib/flowBuckets.ts 的
//     FLOW_ORDER_COLUMNS)。NULL = 这个小时没按合单分过:上线之前的小时、窗口没盖住开头的
//     小时都是 NULL,补列时不补。
//   - settle_wipeout 是结算清零记录(lib/settleWipeout.ts):一个结算了的市场一行,记输的
//     一侧(结算价为 0 的那个结果)在上游按份额排的前 100 名持有人里有多少人、多少份额、
//     多少建仓成本归了零。标题这些自己带着(结算的市场不一定进过字典),market_id 是
//     字典里有它时的 id。holders 为 NULL = 这个市场的名单没读到。它一天两百来行,用的
//     是普通写法(TEXT 的 condition_id,按结算时间一个索引),一直留。
//   - settle_wipeout_loser 是每个市场清零成本最多的 10 个钱包。按 (closed_at,
//     wipeout_id, rank) 聚:按天读是一段连续的扫描,清理是从表头按时间整段删。留 400 天。
//   - market_latest 的 token0 / token1 是两个结果在 CLOB 上的 token id(行情快照写);
//     book_* 是领先那一边的卖一盘口(第三期 ④ 尾盘年化那条循环写,lib/tailBooks.ts):
//     读的时刻、读的是哪一边(0 / 1)、最优卖价、最优卖价上挂的钱、往上 1 美分以内挂的钱
//     (美元)。行情快照的写入不碰 book_*,和 oi / oi_at 一样。
//   - neg_risk_sum 是负风险事件的价格加总(第三期 ④,lib/negRiskSums.ts):一行 = 一个事件
//     里的一组互斥结果(grp 是 gamma 的 negRiskMarketID,没有时是 ''),每 10 分钟读一次
//     24h 成交最大的 150 个负风险事件。卖一、买一、展示价各自的加总和两边的吃单手续费,
//     还有这一组几个结果、几个有报价、几个还没开放。两个小时没再读到的行删掉,所以它
//     有界(一两百行),用普通写法。
//   - cross_pair 是跨平台价差(第五期 G18,lib/kalshiSweep.ts):一行 = Polymarket 一个
//     市场的一边(side 0 是第一个结果,Yes/No 市场就是 Yes)按标题配上的 Kalshi 一个市场,
//     带着配对时的两边名字、两层的分(事件、结果)和 Kalshi 那边最近一次读到的报价(美元,
//     0–1;成交和未平仓量是张数,一张到期付 $1)。Polymarket 一边的价格不存,页面从
//     market_latest 现读。每 10 分钟给配上的事件重读一遍,一个事件读到了就整个事件换掉,
//     不再配得上的删掉,一天没再读到的删掉,所以它有界(几百行),用普通写法。Kalshi 的
//     事件目录(两万多个)不进库,只在引擎内存里。
//
// 都是上游不给历史的读数:5 分钟快照卷进小时线之后才删,小时线、日线、分品类、全站这
// 几张删了就补不回来。只给展示页和数据接口读,不进战绩、评分、信号和推送。
//
// 建表语句是 IF NOT EXISTS,稳态下 openDb 不写库(每个请求都会走到这里)。

export function initializeSeriesSchema(db: DB): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS series_market (
      id INTEGER PRIMARY KEY,
      condition_id TEXT NOT NULL UNIQUE,
      slug TEXT,
      title TEXT,
      event_slug TEXT,
      outcome0 TEXT,
      outcome1 TEXT,
      end_ts INTEGER,
      first_seen INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS series_market_5m (
      ts INTEGER NOT NULL,
      market_id INTEGER NOT NULL,
      price INTEGER,
      spread INTEGER,
      liq INTEGER,
      vol INTEGER,
      PRIMARY KEY (ts, market_id)
    ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS series_market_1h (
      market_id INTEGER NOT NULL,
      ts INTEGER NOT NULL,
      o INTEGER,
      h INTEGER,
      l INTEGER,
      c INTEGER,
      vol INTEGER,
      liq INTEGER,
      spread INTEGER,
      oi INTEGER,
      n INTEGER NOT NULL,
      PRIMARY KEY (market_id, ts)
    ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS series_market_1d (
      market_id INTEGER NOT NULL,
      ts INTEGER NOT NULL,
      o INTEGER,
      h INTEGER,
      l INTEGER,
      c INTEGER,
      vol INTEGER,
      liq INTEGER,
      spread INTEGER,
      oi INTEGER,
      n INTEGER NOT NULL,
      PRIMARY KEY (market_id, ts)
    ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS series_cat_1h (
      ts INTEGER NOT NULL,
      category TEXT NOT NULL,
      subcategory TEXT NOT NULL,
      markets INTEGER NOT NULL,
      events INTEGER NOT NULL,
      vol24 INTEGER,
      liq INTEGER,
      oi INTEGER,
      PRIMARY KEY (ts, category, subcategory)
    ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS series_global (
      ts INTEGER PRIMARY KEY,
      oi INTEGER,
      pusd INTEGER,
      read_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS series_vol_1h (
      ts INTEGER PRIMARY KEY,
      vol INTEGER NOT NULL,
      markets INTEGER NOT NULL,
      listed INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS series_sweep (
      ts INTEGER PRIMARY KEY,
      started_at INTEGER NOT NULL,
      ms INTEGER NOT NULL,
      pages INTEGER NOT NULL,
      listed INTEGER NOT NULL,
      stored INTEGER NOT NULL,
      complete INTEGER NOT NULL,
      error TEXT
    );
    CREATE TABLE IF NOT EXISTS market_latest (
      condition_id TEXT PRIMARY KEY,
      market_id INTEGER,
      rank INTEGER NOT NULL,
      seen_at INTEGER NOT NULL,
      slug TEXT,
      title TEXT,
      event_slug TEXT,
      event_title TEXT,
      series_slug TEXT,
      category TEXT,
      subcategory TEXT,
      outcome0 TEXT,
      outcome1 TEXT,
      price REAL,
      price1 REAL,
      last_trade REAL,
      bid REAL,
      ask REAL,
      spread REAL,
      ch1h REAL,
      ch24h REAL,
      ch7d REAL,
      vol24 REAL,
      vol1w REAL,
      vol1m REAL,
      vol_total REAL,
      liq REAL,
      event_oi REAL,
      event_vol24 REAL,
      event_liq REAL,
      oi REAL,
      oi_at INTEGER,
      end_ts INTEGER,
      start_ts INTEGER,
      neg_risk INTEGER NOT NULL DEFAULT 0,
      accepting INTEGER NOT NULL DEFAULT 1,
      short_window INTEGER NOT NULL DEFAULT 0,
      fees_enabled INTEGER NOT NULL DEFAULT 0,
      fee_rate REAL,
      fee_exponent REAL,
      fee_type TEXT,
      uma_status TEXT,
      token0 TEXT,
      token1 TEXT,
      book_at INTEGER,
      book_side INTEGER,
      book_ask REAL,
      book_ask_usd REAL,
      book_depth_usd REAL,
      holding_rewards INTEGER,
      gamma_id INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_market_latest_seen ON market_latest(seen_at);
    CREATE TABLE IF NOT EXISTS series_flow_1h (
      ts INTEGER NOT NULL,
      market_id INTEGER NOT NULL,
      bucket INTEGER NOT NULL,
      buy0 INTEGER NOT NULL,
      sell0 INTEGER NOT NULL,
      buy1 INTEGER NOT NULL,
      sell1 INTEGER NOT NULL,
      n INTEGER NOT NULL,
      PRIMARY KEY (ts, market_id, bucket)
    ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS series_flow_hour (
      ts INTEGER PRIMARY KEY,
      through INTEGER NOT NULL,
      fills INTEGER NOT NULL,
      usd INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      ord_n INTEGER,
      ord_usd INTEGER,
      ord_n_10k INTEGER,
      ord_usd_10k INTEGER,
      ord_n_50k INTEGER,
      ord_usd_50k INTEGER,
      ord_n_100k INTEGER,
      ord_usd_100k INTEGER,
      ord_n_1m INTEGER,
      ord_usd_1m INTEGER,
      ord_buy INTEGER,
      ord_buy_10k INTEGER,
      ord_buy_50k INTEGER,
      fills_10k INTEGER,
      usd_10k INTEGER,
      fills_50k INTEGER,
      usd_50k INTEGER,
      fills_100k INTEGER,
      usd_100k INTEGER,
      fills_1m INTEGER,
      usd_1m INTEGER,
      buy INTEGER,
      buy_10k INTEGER,
      buy_50k INTEGER,
      smart_fills INTEGER,
      smart_usd INTEGER,
      smart_buy INTEGER,
      fresh_fills INTEGER,
      fresh_usd INTEGER,
      fresh_buy INTEGER
    );
    CREATE TABLE IF NOT EXISTS settle_wipeout (
      id INTEGER PRIMARY KEY,
      condition_id TEXT NOT NULL UNIQUE,
      closed_at INTEGER NOT NULL,
      read_at INTEGER NOT NULL,
      market_id INTEGER,
      slug TEXT,
      title TEXT,
      event_slug TEXT,
      event_title TEXT,
      loser INTEGER NOT NULL,
      loser_name TEXT,
      winner_name TEXT,
      neg_risk INTEGER NOT NULL DEFAULT 0,
      vol INTEGER,
      holders INTEGER,
      capped INTEGER NOT NULL DEFAULT 0,
      shares INTEGER,
      cost INTEGER,
      cost_holders INTEGER,
      cost_shares INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_settle_wipeout_closed ON settle_wipeout(closed_at);
    CREATE TABLE IF NOT EXISTS settle_wipeout_loser (
      closed_at INTEGER NOT NULL,
      wipeout_id INTEGER NOT NULL,
      rank INTEGER NOT NULL,
      wallet TEXT NOT NULL,
      shares INTEGER NOT NULL,
      cost INTEGER,
      both_sides INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (closed_at, wipeout_id, rank)
    ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS neg_risk_sum (
      event_slug TEXT NOT NULL,
      grp TEXT NOT NULL,
      read_at INTEGER NOT NULL,
      title TEXT,
      augmented INTEGER NOT NULL DEFAULT 0,
      markets INTEGER NOT NULL,
      quoted INTEGER NOT NULL,
      inactive INTEGER NOT NULL,
      mid REAL,
      ask REAL,
      bid REAL,
      fee_ask REAL,
      fee_bid REAL,
      lead_label TEXT,
      lead_price REAL,
      vol24 REAL,
      oi REAL,
      end_ts INTEGER,
      PRIMARY KEY (event_slug, grp)
    );
    CREATE TABLE IF NOT EXISTS cross_pair (
      condition_id TEXT NOT NULL,
      side INTEGER NOT NULL,
      pm_event TEXT NOT NULL,
      pm_label TEXT NOT NULL,
      kind TEXT NOT NULL,
      ticker TEXT NOT NULL,
      event_ticker TEXT NOT NULL,
      series_ticker TEXT,
      kalshi_title TEXT NOT NULL,
      kalshi_sub TEXT,
      kalshi_label TEXT,
      single INTEGER NOT NULL DEFAULT 0,
      event_score REAL NOT NULL,
      leg_score REAL NOT NULL,
      status TEXT,
      close_ts INTEGER,
      yes_bid REAL,
      yes_ask REAL,
      last_price REAL,
      volume_24h REAL,
      open_interest REAL,
      quoted_at INTEGER NOT NULL,
      PRIMARY KEY (condition_id, side)
    );
    CREATE INDEX IF NOT EXISTS idx_cross_pair_event ON cross_pair(pm_event);
  `);
  // 第三期 ④ 给 market_latest 加的列,老库补上。先看表结构:稳态下这一步只读。
  const have = new Set(
    (
      db.prepare("PRAGMA table_info(market_latest)").all() as {
        name: string;
      }[]
    ).map((c) => c.name),
  );
  for (const [name, type] of LATEST_ADDED_COLUMNS) {
    if (!have.has(name)) {
      db.exec(`ALTER TABLE market_latest ADD COLUMN ${name} ${type}`);
    }
  }
  // 跨市场对冲识别(下一轮脑暴 W20)按事件找互斥事件里的别的选项。建在补列之后:测试里的老库可能
  // 只建了几列,没有 event_slug 就不建(真库建表语句里一直有)。
  if (have.has("event_slug")) {
    db.exec(
      "CREATE INDEX IF NOT EXISTS idx_market_latest_event ON market_latest(event_slug)",
    );
  }
  // 第三期 ⑥b 给 series_flow_hour 加的四条线,老库补上。同样先看表结构,稳态下只读。
  const flowHave = new Set(
    (
      db.prepare("PRAGMA table_info(series_flow_hour)").all() as {
        name: string;
      }[]
    ).map((c) => c.name),
  );
  const flowMissing = FLOW_HOUR_ADDED_COLUMNS.filter((c) => !flowHave.has(c));
  if (flowMissing.length > 0) {
    db.transaction(() => {
      for (const name of flowMissing) {
        db.exec(`ALTER TABLE series_flow_hour ADD COLUMN ${name} INTEGER`);
      }
      if (flowMissing.includes("fills_10k")) backfillFlowLines(db);
      if (flowMissing.includes("buy")) backfillFlowSides(db);
    })();
  }
  // 拆单聚合 S24(P22)按合单分档的几列,老库补上;不补数:已经存下的小时没按合单分过,留 NULL。
  // 同样先看表结构,稳态下只读。
  const orderMissing = FLOW_HOUR_ORDER_COLUMNS.filter((c) => !flowHave.has(c));
  if (orderMissing.length > 0) {
    db.transaction(() => {
      for (const name of orderMissing) {
        db.exec(`ALTER TABLE series_flow_hour ADD COLUMN ${name} INTEGER`);
      }
    })();
  }
}

/**
 * 拆单聚合 S24(P22)以后才有的 series_flow_hour 列,按合单分档(lib/flowBuckets.ts 的
 * FLOW_ORDER_COLUMNS,这里不 import 它,理由同上;测试对着它)。建表语句里排在 ⑥b 那几列前面,
 * 老库补列时加在表尾:列的先后不碍事,写和读都按列名。
 */
export const FLOW_HOUR_ORDER_COLUMNS: readonly string[] = [
  "ord_n",
  "ord_usd",
  "ord_n_10k",
  "ord_usd_10k",
  "ord_n_50k",
  "ord_usd_50k",
  "ord_n_100k",
  "ord_usd_100k",
  "ord_n_1m",
  "ord_usd_1m",
  "ord_buy",
  "ord_buy_10k",
  "ord_buy_50k",
];

/** 第三期 ⑥b(2026-11-11)以后才有的 series_flow_hour 列:建表语句里有,老库靠补列。 */
export const FLOW_HOUR_ADDED_COLUMNS: readonly string[] = [
  "fills_10k",
  "usd_10k",
  "fills_50k",
  "usd_50k",
  "fills_100k",
  "usd_100k",
  "fills_1m",
  "usd_1m",
  // 第三期 ⑧(同一天,资金流向页):主动买入的三条线,聪明钱、新钱包两层的合计。
  "buy",
  "buy_10k",
  "buy_50k",
  "smart_fills",
  "smart_usd",
  "smart_buy",
  "fresh_fills",
  "fresh_usd",
  "fresh_buy",
];

/**
 * 补列时给已经存下的小时补上 $10,000、$50,000 两条线:它们就是资金流小时桶 2、3 档
 * (lib/flowBuckets.ts 的 FLOW_BUCKET.mid / large;这里不 import 它,免得 db.ts 绕一圈引回
 * 自己)。和那一小时的 fills / usd 是同一次重算写下的同一批成交。一小时里没有 2、3 档的行
 * 就是没有这么大的成交,是 0。$100,000、$1,000,000 两条线那时候没分,留 NULL。只在补列
 * 那一次跑。
 */
function backfillFlowLines(db: DB): void {
  db.exec(`
    UPDATE series_flow_hour SET fills_10k = 0, usd_10k = 0, fills_50k = 0, usd_50k = 0;
    UPDATE series_flow_hour
       SET fills_10k = agg.n10, usd_10k = agg.u10, fills_50k = agg.n50, usd_50k = agg.u50
      FROM (
        SELECT ts,
               SUM(n) AS n10,
               SUM(buy0 + sell0 + buy1 + sell1) AS u10,
               SUM(CASE WHEN bucket = 3 THEN n ELSE 0 END) AS n50,
               SUM(CASE WHEN bucket = 3 THEN buy0 + sell0 + buy1 + sell1 ELSE 0 END) AS u50
          FROM series_flow_1h
         WHERE bucket IN (2, 3)
         GROUP BY ts
      ) AS agg
     WHERE series_flow_hour.ts = agg.ts;
  `);
}

/**
 * 补列时给已经存下的小时补上第三期 ⑧ 的几列:主动买入按 1–3 档(单笔 ≥ $2,000)、2–3 档
 * (≥ $10,000)、3 档(≥ $50,000)加,聪明钱、新钱包是 4、5 档(档位号同上,写死在这里)。
 * 和那一小时的 fills / usd 是同一次重算写下的同一批成交,逐行四舍五入过,所以和 usd 可能
 * 差一两美元。一小时里没有那一档的行就是 0。只在补列那一次跑。
 */
function backfillFlowSides(db: DB): void {
  db.exec(`
    UPDATE series_flow_hour
       SET buy = 0, buy_10k = 0, buy_50k = 0,
           smart_fills = 0, smart_usd = 0, smart_buy = 0,
           fresh_fills = 0, fresh_usd = 0, fresh_buy = 0;
    UPDATE series_flow_hour
       SET buy = agg.b, buy_10k = agg.b10, buy_50k = agg.b50,
           smart_fills = agg.sn, smart_usd = agg.su, smart_buy = agg.sb,
           fresh_fills = agg.fn, fresh_usd = agg.fu, fresh_buy = agg.fb
      FROM (
        SELECT ts,
               SUM(CASE WHEN bucket IN (1, 2, 3) THEN buy0 + buy1 ELSE 0 END) AS b,
               SUM(CASE WHEN bucket IN (2, 3) THEN buy0 + buy1 ELSE 0 END) AS b10,
               SUM(CASE WHEN bucket = 3 THEN buy0 + buy1 ELSE 0 END) AS b50,
               SUM(CASE WHEN bucket = 4 THEN n ELSE 0 END) AS sn,
               SUM(CASE WHEN bucket = 4 THEN buy0 + sell0 + buy1 + sell1 ELSE 0 END) AS su,
               SUM(CASE WHEN bucket = 4 THEN buy0 + buy1 ELSE 0 END) AS sb,
               SUM(CASE WHEN bucket = 5 THEN n ELSE 0 END) AS fn,
               SUM(CASE WHEN bucket = 5 THEN buy0 + sell0 + buy1 + sell1 ELSE 0 END) AS fu,
               SUM(CASE WHEN bucket = 5 THEN buy0 + buy1 ELSE 0 END) AS fb
          FROM series_flow_1h
         GROUP BY ts
      ) AS agg
     WHERE series_flow_hour.ts = agg.ts;
  `);
}

/** 第三期 ④(2026-11-11)以后才有的 market_latest 列:建表语句里有,老库靠补列。 */
export const LATEST_ADDED_COLUMNS: readonly (readonly [string, string])[] = [
  ["token0", "TEXT"],
  ["token1", "TEXT"],
  ["book_at", "INTEGER"],
  ["book_side", "INTEGER"],
  ["book_ask", "REAL"],
  ["book_ask_usd", "REAL"],
  ["book_depth_usd", "REAL"],
  // 持仓奖励(下一轮脑暴 W5,2026-12-11):gamma 的 holdingRewardsEnabled,1 / 0;NULL = 行里没有这个字段。
  ["holding_rewards", "INTEGER"],
  // gamma 自己的数字 id(2026-12-18):market_id 是本站字典的 id,按 gamma id 对市场(结算说明)用这一列。
  ["gamma_id", "INTEGER"],
];
