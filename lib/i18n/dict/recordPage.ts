// 公开战绩页（app/record，Y29 / T19，2026-12-17）的字典分片。键=中文原文，值=英文译文。
// 已有面板（合单三层、看到消息时跟单、提醒时延、战绩曲线）的字在别的分片；这里是页头、各档卡、结算雷达和
// 存证复算。数字相关的口径句逐句对应，不意译。别的分片里已有的键不重复放。
export const DICT_RECORD_PAGE: Record<string, string> = {
  "「基准」是市场同价位预期的命中率，高过它才算跑赢；纸面盈亏是全部时间的。点名字看那一档的明细。":
    "The baseline is the hit rate the market priced in at the same entry prices; only a rate above it beats the market. Paper P&L covers all time. Click a name for that strategy's detail.",
  "60 秒缓存 · 无脚本 · 自带署名回链 · 加 ?theme=dark 得深色版":
    "60-second cache · no script · carries its own credit link · add ?theme=dark for the dark version",
  "CC BY 4.0 · 署名本站": "CC BY 4.0 · credit this site",
  "CSV 是便利导出,不是存证载体 —— 防篡改校验走上方存证链":
    "The CSV is a convenience export, not the attestation itself; tamper checks go through the attestation chain above",
  "Polymarket 官方结算接口(UMA 结算进度),每个市场一次查询,全站共用 2 分钟缓存":
    "Polymarket's official resolution endpoint (UMA progress), one query per market, a 2-minute cache shared site-wide",
  "UMA 投票": "UMA vote",
  "UTC 日": "UTC day",
  "{n} 个市场上游没有结算记录":
    "{n} markets have no resolution record upstream",
  "{n} 个市场是没见过的结算状态":
    "{n} markets are in a resolution state not seen before",
  "{n} 个市场这次没查到,稍后自动重试":
    "{n} markets could not be read this time; retrying automatically later",
  "{n} 天全部相符(导出 {rows} 条已发布信号)":
    "All {n} days match ({rows} published signals in the export)",
  "「导出多行」通常是良性的:摘要算完之后那条信号才投递成功。摘要自 2026-09-07 起改在 06:00 UTC 结算(过了投递补发窗口,成员集已冻结),此后不该再出现这一类。":
    "“Extra rows in the export” is usually harmless: the signal was delivered only after the digest was computed. Since 2026-09-07 digests settle at 06:00 UTC (after the redelivery window, with the membership frozen), so this should no longer happen.",
  上游已结算: "Resolved upstream",
  "上游给的预计结算时间(托管提议到期);上游原话:不是保证的截止时间":
    "The expected resolution time given upstream (when the hosted proposal expires); in their words, not a guaranteed deadline",
  "下载全量 CSV 数据集": "Download the full CSV dataset",
  争议中: "Disputed",
  "入场价本身就是市场给的概率,跑赢它才是本事 —— 所以命中数旁必印市场同价位预期;基准% = 市场预期命中数 ÷ 已结算数":
    "The entry price is the market's own probability, and only beating it counts, so the hit count always comes with what the market expected at the same prices; baseline % = expected hits ÷ settled",
  公开信号战绩: "Public signal record",
  目前领先: "Leading now",
  分段优选: "Segment Pick",
  已退役: "Retired",
  已停推: "Alerts off",
  "推送中的策略里，结算满 100 笔、赢过买入价对应的预期、超出最多的一个。领先不等于已经证明有效，看下面的判词。":
    "Of the strategies still sending alerts, the one that beats its entry prices by the most, with at least 100 settled. Leading is not proof that it works: read the verdict below.",
  "{day} 从推送里撤下：纸面跟单结算 {settled} 笔，赢 {wins}，按买入价本来该赢 {implied}，没有赢过预期。后台继续记，已发出的信号照常结算。":
    "Alerts stopped on {day}: {settled} paper trades settled, {wins} won, and the entry prices alone implied {implied}, so it did not beat them. It is still recorded in the background, and signals already sent will settle as usual.",
  "分母:只含已结算信号,盈亏 $0 的平局不入;":
    "Denominator: settled signals only; $0 pushes are left out;",
  前链接不上: "does not chain to the day before",
  即将结算: "Resolving soon",
  "发过信号的档位：{names}": "Strategies that signalled it: {names}",
  口径三声明: "Three things to know",
  "只统计经信号通道公开发出过的买入信号 —— 全量纸面履历见策略中心。":
    "Counts only buy signals sent publicly through the signal channels; the full paper history is in the strategy center.",
  "各档独立:同一市场常被多档重叠开仓,战绩不可跨档相加。":
    "Each strategy stands alone: the same market is often entered by several strategies, so records cannot be added across strategies.",
  "命中 / 未中按结算价与开仓侧判定;盈亏 $0 的平局不入分母":
    "Hit or miss is judged from the settlement price and the side taken; $0 pushes are left out of the denominator",
  "在你的浏览器里跑:拉公开 CSV,按 id 升序逐日复算 sha256 链,和本页公布的摘要比对。服务端不参与计算 —— 由被验证方跑的验证器证明不了任何事。":
    "Runs in your browser: it fetches the public CSV, recomputes the sha256 chain day by day in id order and compares it with the digests on this page. The server takes no part; a checker run by the party being checked proves nothing.",
  "基准 {pct}": "baseline {pct}",
  "复算中…": "Recomputing…",
  "复算最近 {n} 天": "Recompute the last {n} days",
  "复算最近 1 天": "Recompute the last day",
  始于: "Since",
  存证链: "Attestation chain",
  "尚无公开发布的信号 —— 台账静默积累中;全量纸面履历见":
    "No signals published yet; the ledger is filling up quietly. The full paper history is in the",
  "尚无结算样本 —— 结算回填后此表开始记账;全量纸面履历见":
    "No settled sample yet; this table starts once settlements are filled in. The full paper history is in the",
  "尚无结算样本 —— 胜率与超额要等第一条结算判定落地。":
    "No settled sample yet; hit rate and excess wait for the first settled call.",
  嵌入此战绩卡: "Embed this record card",
  已发布: "Published",
  "已发布、未结算的信号所在的 {n} 个市场 · {at} 查询":
    "{n} markets with published, unsettled signals · checked {at}",
  "已发布信号逐行台账,含未结算行 —— 分母诚实。":
    "One row per published signal, unsettled rows included, so the denominator is honest.",
  "已发布的信号都已结算,雷达上没有待结算的市场。":
    "Every published signal has settled; nothing is waiting on the radar.",
  "已有提议,在挑战期内 · 按预计结算时间排":
    "Proposed and in the challenge period · by expected resolution time",
  "已有提议,在挑战期内": "Proposed, in the challenge period",
  "已结算信号的模拟跟单盈亏合计,不含真实执行成本;任一行缺结算回填盈亏则整格不给数":
    "Total simulated P&L of settled signals, without real execution costs; if any row lacks a filled-in P&L, no number is shown",
  已结算明细: "Settled signals",
  已过预计时间: "Past the expected time",
  "市场 / 信号": "Market / signal",
  "平局 · 不入分母": "Push · not counted",
  待提议: "Awaiting proposal",
  "或在命令行:": "Or on the command line: ",
  "拉取 CSV 失败:HTTP {status}": "Could not fetch the CSV: HTTP {status}",
  "挑战期内的那份提议;重新提议过的取最新一份。提议不是结果,挑战期内可被质疑":
    "The proposal in its challenge period; if re-proposed, the latest one. A proposal is not a result and can be disputed during the challenge period",
  "提议被质疑,或已交 UMA 投票": "Proposal disputed, or sent to a UMA vote",
  数据出口: "Data export",
  "最近 {n} 条": "Latest {n}",
  "最近存证 {day}": "Latest attestation {day}",
  查询失败: "Query failed",
  "模拟跟单盈亏,不含真实执行成本;缺结算回填盈亏的行印「—」":
    "Simulated P&L without real execution costs; rows without a filled-in P&L show “—”",
  "每 UTC 日向公开 TG 频道发布昨日已发布信号的摘要 —— 事后删改任何一条,摘要必变。摘要在 06:00 UTC 结算,此时昨日的投递补发窗口已关闭,成员集不会再变。":
    "Every UTC day a digest of the previous day's published signals goes to the public Telegram channel; changing or deleting any of them afterwards changes the digest. Digests settle at 06:00 UTC, when the previous day's redelivery window has closed and the set can no longer change.",
  "没有被质疑或在投票中的市场。": "No market is disputed or in a vote.",
  "相符 {ok} · 内容不符 {bad} · 导出缺行 {missing} · 导出多行 {extra} · 断链 {broken}":
    "Match {ok} · content differs {bad} · rows missing {missing} · extra rows {extra} · broken links {broken}",
  "眼下没有在挑战期内的提议。":
    "No proposal is in its challenge period right now.",
  "研究用途 · 非投资建议 · 只读非托管。":
    "For research · not investment advice · read-only and non-custodial.",
  "约 {n} 分钟后": "in about {n} min",
  "约 {n} 天后": "in about {n} days",
  "约 {n} 小时后": "in about {n} h",
  "纸面 · 只计已结算 · 不可跨档相加":
    "Paper · settled only · not additive across strategies",
  "纸面:入场与盈亏是模拟跟单数字,不含真实执行成本;":
    "Paper: entries and P&L are simulated follows without real execution costs;",
  结算时间: "Settled at",
  "结算进度这次没查到 —— 上面的战绩不受影响。":
    "Resolution progress could not be read this time; the record above is not affected.",
  结算雷达: "Resolution radar",
  自己验一遍存证链: "Check the attestation chain yourself",
  "表内「—」是判不了,不是零:老仓无成交价 / 结算价未回填 / 盈亏未回填,三者都不计命中也不计未中。":
    "A “—” in the table means it cannot be judged, not zero: an old position with no fill price, a settlement price not yet filled in, or a P&L not yet filled in. None of them counts as a hit or a miss.",
  "被质疑:首个提议被质疑,等有人重新提议;UMA 投票:重新提议又被质疑,交给 UMA 投票裁决":
    "Disputed: the first proposal was challenged and awaits a new one; UMA vote: the new proposal was challenged too and goes to a UMA vote",
  被质疑或交投票的那份提议: "The proposal that was disputed or sent to a vote",
  该日进入摘要的已发布信号条数: "Published signals in that day's digest",
  "超额 {x}": "Excess {x}",
  "命中率 · 基准": "Hit rate · baseline",
  "已结算 / 已发布": "Settled / published",
  "已结算 = 有胜负判定的已发布信号,盈亏 $0 的平局不进分母;已发布 = 经信号通道公开发出的条数,含尚未结算的":
    "Settled = published signals with a win/loss result, $0 pushes left out of the denominator; published = signals sent publicly through the channels, unsettled ones included",
  "{hits} 中": "{hits} hit",
  样本少: "small sample",
  "不到 {n} 条,只写几中几,不给百分数":
    "Fewer than {n} settled: shown as a count, not a percentage",
  按信号发出的时刻框: "Windows count signals by the time they were sent",
  还没人提议结果: "No one has proposed a result yet",
  "这个阶段开始的时间(上游最近一次结算事件)":
    "When this stage began (the latest resolution event upstream)",
  "这次只查了 {n} 个(已过结束时间、或已有结算动静的优先)":
    "Only {n} were checked this time (past their end time or with resolution activity first)",
  "进 = 信号发出时的成交价,结算 = 结算回填价(单位 ¢);老仓没有形成价、或结算价未回填时印「—」":
    "In = the fill price when the signal went out, settle = the settlement price filled in (in ¢); old positions with no formation price, or a settlement price not yet filled in, show “—”",
  "重新提议又被质疑,交 UMA 投票":
    "Re-proposed and disputed again, sent to a UMA vote",
  "链上已结算,本站战绩回填会跟上(结算判定仍以 gamma 为准)":
    "Resolved on chain; this site's record will catch up (results still follow gamma)",
  链尾: "Chain tail",
  "链式 sha256:每条摘要都把前一日链尾算进去,消息带 Telegram 官方时间戳、不可编辑;任何人可按 CSV 明细逐条复算":
    "Chained sha256: each digest includes the previous day's tail, and the messages carry Telegram's own timestamps and cannot be edited; anyone can recompute them from the CSV rows",
  阶段: "Stage",
  "雷达只读 UMA 结算进度,不改战绩:提议在挑战期内可被质疑,战绩只在结算回填后记账;预计结算时间是上游估计,不是保证。":
    "The radar only reads UMA resolution progress and does not change the record: a proposal can be disputed during its challenge period, the record counts only once settlement is filled in, and the expected time is an upstream estimate, not a promise.",
  "首个提议被质疑,等重新提议": "First proposal disputed, awaiting a new one",
  独狼: "Lone wolf",
  与信号同向: "Same side as the signal",
  与信号反向: "Against the signal",
  各档方向不一: "Strategies on different sides",
  相符: "Match",
  内容与公布值不符: "Content differs from the published digest",
  "导出里的行少于摘要记录 —— 有行被删掉了":
    "Fewer rows in the export than in the digest: rows were deleted",
  "导出里的行多于摘要记录 —— 多为摘要算完后才投递成功":
    "More rows in the export than in the digest: usually delivered after the digest was computed",
  "。": ".",
  信号条数: "Signals",
  核对结果: "Check",
  // LatencyPanel 的 LABEL 以变量传给 t(),覆盖率扫描看不见。
  大额: "Large trades",
};
