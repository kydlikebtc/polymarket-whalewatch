# 策略中心第五批：6 个新档设计

日期：2026-09-23
状态：**已确认**（用户 2026-09-23 确认 D1–D10 全部按建议）；实施计划见 `docs/plans/2026-09-23-strategy-tiers-batch5-implementation.md`
来源：第五轮脑暴（同日会话）→ 用户：「什么能做成策略，上策略中心跑」→「先写文档，确认后再动手；
包括策略名称、类型等所有的；涉及的改动也需要 cover 所有地方」。
基线：main = `9e9727b`。文中行号均以此为准。

---

## 0. 一页摘要

| 项               | 现在                                                          | 本批之后                                                     |
| ---------------- | ------------------------------------------------------------- | ------------------------------------------------------------ |
| 档位             | 19（13 正向 + 6 反向）                                        | **25**（+6，全部正向）                                       |
| 检测族（source） | 6                                                             | **8**（+`confluence` 信号共振、+`cohort_follow` 同批新钱包） |
| 页面分组         | 4 族 + 兜底                                                   | **5 族** + 兜底（+「共振」）                                 |
| 通用参数         | maxPrice / freshSec / maxEntryDeviationCents / reverse / side | + `minPrice` / `phase` / `pool` / `minImpact24h`             |
| 市场资料         | META_V = 3                                                    | META_V = 4（+ 开赛时间两个字段）                             |
| 新表             | —                                                             | `skill_pool_daily`（技能池每日快照）                         |
| 种子版本         | follow_seed_v = 4                                             | 5（只追加 6 行，原 19 行逐字节不变）                         |

三条纪律：

1. **原 19 档一个参数、一个字节都不动**；新档从上线时刻起向前记账，不回填历史。
2. **新档推送关（push_enabled = 0）、公开页不露出**（线上已保存的 visibleCodes 白名单不含新 code）；
   /manage 与 `?preview=admin` 全量可见。
3. 每个新档都有明确的对照对象和**预先写下的判断方向**（§2.3），一个月后照此读。

---

## 1. 为什么是这 6 档

2026-09-23 线上公开数据复核（record.csv 2443 条已发布信号 + /api/follow 公开 8 档聚合 +
/api/calibration；扣费后、按市场聚类）：

- 已发布信号池化毛 edge **+0.55 ± 1.19** 个点，扣费后 **−0.46**：整体没有 edge，
  手续费（约 1 个点/股）是决定项。
- 唯一一致的线索是「聪明钱池里的大额」：超级巨鲸 +9.96 ± 4.54（z 2.19），重仓共识
  +7.67 ± 5.16；但它们是 57 个格子里挑出的最好格，过不了多重比较校正，且是嵌套子集。
- 97.5% 的信号是体育；「聪明钱」按赚了多少定义（评分 40% 权重在净盈亏）；证伪登记册
  U-4「相对冲击」数据在库、从未测过。

| 新档                | 要回答的问题                                                     | 依据                                                      |
| ------------------- | ---------------------------------------------------------------- | --------------------------------------------------------- |
| 相对冲击            | 「金额大」没用（F-1）；「相对市场规模大」有没有用？              | 登记册 U-4；F-1 否掉的是绝对金额                          |
| 信号共振            | 多个不同来源先后指向同一边，是不是更准？                         | 早期脑暴「跨信号共振」从未落地                            |
| 同批新钱包          | 同一时段出生的新钱包同向重仓（疑似同一人 / 内幕），跟了赚不赚？  | 检测 08-28 起就在跑，从未接入策略中心；U-1/U-2 的替代观察 |
| 赛前巨鲸 / 滚球巨鲸 | 巨鲸族（目前唯一为正的族）的钱来自开赛前还是开赛后？             | 第四轮 #42；97.5% 是体育                                  |
| 技能共识            | 按「在买入价基础上多赢了多少」选人，比按「赚了多少」选人更准吗？ | 渠道记分卡：全局榜无可检出 edge                           |

---

## 2. 六档总表

### 2.1 名称、代码、类型

| 档名       | code（冻结）           | emoji | source（检测族）          | 页面分组       | 角色     | 对照对象                   |
| ---------- | ---------------------- | ----- | ------------------------- | -------------- | -------- | -------------------------- |
| 相对冲击   | `relative_impact`      | 🪨    | `heavy`（既有）           | 异常大额       | 新假设   | 巨鲸（绝对金额 $50k）      |
| 信号共振   | `signal_confluence`    | 🎼    | `confluence`（**新**）    | 共振（**新**） | 新假设   | 参与共振的各族单档         |
| 同批新钱包 | `fresh_wallet_cohort`  | 🐣    | `cohort_follow`（**新**） | 钱包画像       | 新假设   | 零（价格校准后的零 edge）  |
| 赛前巨鲸   | `whale_follow_pregame` | 🌅    | `heavy`（既有）           | 异常大额       | 切分对照 | 滚球巨鲸、巨鲸             |
| 滚球巨鲸   | `whale_follow_inplay`  | 📺    | `heavy`（既有）           | 异常大额       | 切分对照 | 赛前巨鲸、巨鲸             |
| 技能共识   | `skill_consensus`      | 🎓    | `consensus`（既有）       | 共识           | 池子对照 | 激进（同规则、原聪明钱池） |

（实施修正 2026-09-23：档位码不得与族名相同——`lib/strategyCodes.test.ts` 钉死的不变量——故同批新钱包的 code 取 `fresh_wallet_cohort`；族名 / `source` 仍为 `cohort_follow`。）

六档全部是**正向**档（不配反向对照，见 §10）；全部**推送关、公开页不露出**。

英文名（`lib/xComposer.ts` `STRATEGY_EN` 与 `lib/i18n/dict/follow.ts` 两处逐字一致）：
Relative Impact / Signal Confluence / Fresh-Wallet Cohort / Pre-game Whale / In-play Whale / Skill Consensus。

命名说明：

- **不用「巨鲸·赛前」这种带中点的名字**：walk-forward 挑战者档约定在 code 加 `·t26` 后缀，
  本地清理脚本按名字含「·」删档，带点的名字会被误当成挑战者档。
- **新族不叫 `impact` / `cohort`**：`impact` 与 `lib/priceImpact.ts`（钱包价格影响持久性）撞词；
  `cohort` 已是告警类型与 TG 推送种类的字面量（`alerts.type='cohort'`、`TgKind`），跨枚举同名
  会让 grep 与人读混淆。所以「相对冲击」挂在既有 heavy 族上加一个通用参数，同批族取名 `cohort_follow`。
- **emoji**：🐣 是有意复用——它在 11 处代码里都表示「同批新钱包」这同一个概念（告警类型、
  TG 推送种类、市场卡标签），新档跟的正是这类检测。其余 5 个已 grep 核实全仓零占用；
  🔗（存证链占 16 处）、🎯（55 处）、⏳（22 处）、🏟️（钱包档案占 1 处）因已被占用而弃用。
  🪨 与 🌅 延续巨鲸族「水」的意象（小池塘里扔进大石头 / 海上日出）。

### 2.2 参数（种子 JSON，逐字）

通用默认由 `parseStrategy` 兜底，与既有 v2 起的种子同一风格省略：`exitRule="settlement"`（持有到
结算）、`maxPrice=0.95`、`maxEntryDeviationCents=10`、`freshSec=900`。

| 档名       | params_json                                                                                                                                             |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 相对冲击   | `{"source":"heavy","minSingleFillUsd":5000,"minImpact24h":0.3,"minPrice":0.05,"sizeUsd":500}`                                                           |
| 信号共振   | `{"source":"confluence","minFamilies":2,"minDistinctWallets":2,"minPrice":0.05,"sizeUsd":500}`                                                          |
| 同批新钱包 | `{"source":"cohort_follow","maxAgeDays":7,"birthSpanHours":48,"minWallets":3,"minPerWalletUsd":2000,"minTotalUsd":10000,"minPrice":0.05,"sizeUsd":500}` |
| 赛前巨鲸   | `{"source":"heavy","minSingleFillUsd":50000,"phase":"pregame","sizeUsd":500}`                                                                           |
| 滚球巨鲸   | `{"source":"heavy","minSingleFillUsd":50000,"phase":"inplay","sizeUsd":500}`                                                                            |
| 技能共识   | `{"source":"consensus","minWallets":2,"minPerWalletUsd":5000,"pool":"skill","sizeUsd":500}`                                                             |

取舍：

- **对照档只差一个维度**。赛前 / 滚球巨鲸 = 巨鲸种子（`lib/db.ts:620`）逐字节 + `phase`；
  技能共识 = 激进的检测字段（`lib/db.ts:566-575`）+ `pool`。这三档**不加** `minPrice`——多一个维度，
  就说不清差异来自哪里。公开数据集里巨鲸最低入场价 0.105、激进 0.085，近零入场在这两族不出现。
- **三个新假设档统一加 `minPrice: 0.05`**：与 maxPrice 0.95 对称，杜绝 0.0005 这类近零入场
  （公开数据集里早期赢家跟投已出现；份额 = 500 ÷ 0.0005 = 100 万股，一笔若赢会记入 +$999,500
  纸面盈利，淹没整档战绩）。
- **同批新钱包的门槛与现有同批出生告警 `DEFAULT_COHORT`（`lib/cohortBirth.ts:31-37`）逐项相同**，
  写进参数而不是写死在代码里——参数指纹、walk-forward 变体、/manage 全量视图都看得见。
- 相对冲击的 $5k 下限只是防噪声，真正起作用的是 30%。

### 2.3 预先写下的判断方向（一个月后照此读）

| 档               | 看什么              | 算「有用」                          | 算「没用」                  |
| ---------------- | ------------------- | ----------------------------------- | --------------------------- |
| 相对冲击         | 扣费后价格校准 edge | > 0，且优于巨鲸同期                 | ≤ 0                         |
| 信号共振         | 同上                | 高于参与共振的各族单档同期          | 不高于单档                  |
| 同批新钱包       | 同上                | > 0                                 | ≤ 0                         |
| 赛前 vs 滚球巨鲸 | 两档 edge 之差      | 一边明显更高 → 巨鲸族的钱来自那一边 | 无差别                      |
| 技能共识 vs 激进 | 两档 edge 之差      | 技能共识更高                        | 不更高 → 「技能」定义无增量 |

口径：扣费后、按市场聚类（CRVE）、配**市场等权均值**（结算口径下「按市场中位数」会退化——单个市场的
贡献只能是 1−p 或 −p，中位数只反映是否过半市场赢了）。样本不足就写「样本不足」。一个月大概率达不到
显著，读的是方向和量级；正式判定交给月度 walk-forward（§8.2）。

频率预期：赛前 + 滚球巨鲸之和应接近巨鲸（差额是非体育、缺开赛时间的市场）；技能共识 ≤ 激进；
其余三档无法事先估计，上线第一周实测。

（实施修正 2026-09-24：「非体育市场缺开赛时间」不成立——2026-09-24 抽样头部 500 个活跃市场，有 38 个
非体育市场也带 `gameStartTime`。赛前 / 滚球巨鲸因此也会切进这类「窗口进行中」的非体育市场，两档之和与
巨鲸的差额比上面预想的小，两档本身也不是纯体育样本。一个月后读这两档时，按 walk-forward 的体育切分
（仅体育 / 仅非体育）看，不直接拿整档数字当「体育赛前 vs 滚球」的结论。）

---

## 3. 两个新检测族

### 3.1 `confluence` 信号共振

**目的**：同一市场同一边，被 ≥2 个**不同检测族**、≥2 个**不同钱包**先后看多。

**形态**：自包含纯函数 detector（新文件 `lib/sourceConfluence.ts`）。在同一份 `(trades, ctx)` 上，
用一组**冻结的参考参数**把其余各族的 detector 重跑一遍，统计每个 `(conditionId, outcome)` 被哪些族命中。

为什么不读 `strategy_signals` / `follow_positions`：两者只记「过了各档护栏、真的开了仓」的信号。
被 maxPrice、偏离护栏、取价失败拦下的信号不落库（护栏在 INSERT 之前，`lib/follow.ts:690-783`），
读库会系统性漏计。也不读「其它已启用档各自的阈值」：同族多档阈值不同，「信哪一档」没有唯一答案。

参考参数（代码常量 `CONFLUENCE_REFERENCE`，取各族**最宽松的正向档**）：

| 族            | 参考档       | 参数                  |
| ------------- | ------------ | --------------------- |
| consensus     | 激进         | ≥2 钱包 · 每钱包 ≥$5k |
| heavy         | 巨鲸         | 单笔 ≥$50k            |
| lopsided      | 一边倒分歧   | 倾斜 ≥0.7 · 主导边    |
| resolved      | 分歧解除     | （无可调阈值）        |
| lone_wolf     | 高分独狼     | 评分 ≥90 · 净买 ≥$10k |
| early_winner  | 早期赢家跟投 | 净买 ≥$5k             |
| cohort_follow | 同批新钱包   | DEFAULT_COHORT        |

不计票：反向档、「逆势少数边」（side = minor 的对照档）、共振自身。

**判定**：对每个 `(cid, outcome)`，把命中的族按各自 formationTs 升序排，第 `minFamilies` 个族到位
即共振成立。

- `formationTs` = 第 minFamilies 个族的 formationTs（条件补齐的时刻）；
- `referencePrice` = 该族给出的 referencePrice；
- `wallets` = 各族 wallets 的并集（按地址去重，netUsd 取各族中最大值，score 原样透传）；
- 并集钱包数 < `minDistinctWallets` → 不成立。这是为了防止同一钱包的一笔 $50k、评分 90 的单同时
  触发巨鲸与高分独狼、被算成两族；
- 子 detector 的新鲜度用 6h（整个窗口）回看；共振自身的新鲜度（freshSec 900）按成立时刻判断。
  所以部署后第一轮不会给 6 小时前就已成立的共振补开仓。

（实施修正 2026-09-24：「按各族 formationTs 排序」有三族不成立——巨鲸的 formationTs 是金额最大那笔、
分歧解除恒为本轮、同批是组员最后一笔成交（买卖都算），都可能晚于该族条件首次成立的时刻，终审复审实测会把
早已成立的共振续成新鲜并开仓。实现改为：共振里每族的「到场时刻」一律取该族条件在窗口内首次成立时刻的
**下界**，按到场时刻排序，补齐那一族的到场时刻即共振的 formationTs。consensus / lopsided / lone_wolf /
early_winner 沿用 formationTs（本来就是跨线 / 形成时刻）；heavy 取最早一笔达标成交；resolved 取上轮分歧
快照（`ctx.prevTilt`）的 ts，缺快照 → 该候选不计票；cohort_follow 取组员里第 minWallets 个「首笔 BUY」的
时刻，凑不齐 → 不计票。这样（以本轮 6h 窗口所见为准）新鲜度闸门只会错杀新鲜的共振，不会放行早已成立的共振；已知窄残余：某族在窗口里消失后重现、heavy 最早与最大两笔来自不同钱包、同批组员中途换人，这几种情况下「下界」可能不严格。改写只在共振内部，
巨鲸 / 分歧解除 / 同批新钱包各档与告警链路不变；每个成立的共振记一行构成日志（各族到场时刻、补齐族、
补齐时刻）。）

**已知结构**：consensus 与 lopsided 在分歧市场互斥（ctx.contested），不会同时命中；预计最常见的组合是
heavy + consensus、heavy + lopsided、任一族 + cohort_follow。

**失败处理**：任一子 detector 抛错 → 视为该族本轮未命中并记日志，不影响其它族。窗口被截断时整轮
detector 本来就全部跳过（既有纪律，`lib/followCandidate.ts` DetectorCtx 注释）。

**成本**：每 5 分钟多跑一遍其它族的检测，纯内存计算，零上游请求。

### 3.2 `cohort_follow` 同批新钱包

**目的**：跟随同批出生检测——≥3 个出生时刻相近（48 小时内）、年龄 ≤7 天的新钱包，在同一市场同一边
各自净买 ≥$2k、合计 ≥$10k。

**形态**：新文件 `lib/sourceCohortFollow.ts`，把现成纯函数 `detectCohorts(trades, ages, opts, nowSec)`
（`lib/cohortBirth.ts:99-104`）适配成 Detector 签名。`ages` 由 runFollowCycle 每轮从 `wallet_age`
缓存预取（**只读缓存、不探测上游**，与 `readCachedAges` `lib/cohortBirth.ts:315-328` 同口径），
放进 `DetectorCtx.walletAges`。

为什么不读 alerts 里的 cohort 告警：同批出生检测在同一个共识循环里排在 runFollowCycle **之后**
（`worker/embeddedEngine.ts:452-493`），读告警要晚一轮（5 分钟）。直接在同一份窗口上跑同一个纯函数，
结果与告警逐条一致，且没有延迟。

**字段**：

- `formationTs` = `CohortGroup.lastTs`（代码已定性为该组的计时锚点，`lib/cohortBirth.ts:66-67`）；
- `referencePrice` = `CohortGroup.avgBuyPrice`（按美元加权）；
- `wallets` = 组内钱包（score = null：它们是新钱包，不在聪明钱池）；
- `walletCount` / `totalNetUsd` = 组的对应字段。

**已知偏差（写进卡片说明）**：只能看到年龄已缓存的钱包。`wallet_age` 覆盖约 43% 且**不随机**
（只在特定检测触发时才查），所以这一档看到的是「被查过年龄的新钱包群」，不是全部新钱包群。
它是向前观察的起点，不是 U-1/U-2 的正式检验。

这是第一个**不依赖聪明钱池**的档。

---

## 4. 四个新通用参数

四个参数都遵循「显式合法才生效、缺失静默退默认、非法留痕退默认」（与 side / reverse 同一纪律，
`lib/follow.ts:325-442`）。**默认值下行为与今天逐字节相同**，原 19 档不受影响。

（实施修正 2026-09-24：「非法留痕退默认」没有照做——实现是**显式写了但非法 → 整条策略跳过并留痕**
（fail-closed），缺失仍静默不启用。这四个字段定义的是档的身份或核心门槛，非法值静默退默认会让档悄悄
变成另一个档（非法 `phase` 退默认，「赛前巨鲸」就成了「巨鲸」），宁可少一档也不要影子策略。共振的
`minFamilies` / `minDistinctWallets` 同一纪律，须为 ≥2 的整数。）

| 参数           | 取值                     | 默认        | 在哪一步判                      | 作用于                                           |
| -------------- | ------------------------ | ----------- | ------------------------------- | ------------------------------------------------ |
| `minImpact24h` | (0, 1]                   | 不启用      | 开仓循环·拿到市场资料后、取价前 | 任意族（本批只有相对冲击用）                     |
| `phase`        | `"pregame"` / `"inplay"` | 不启用      | 同上                            | 任意族（本批只有赛前 / 滚球巨鲸用）              |
| `pool`         | `"default"` / `"skill"`  | `"default"` | 检测前（换聪明钱标签表）        | 读 ctx.smart 的族：consensus / heavy / lone_wolf |
| `minPrice`     | (0, 1)                   | 0（不启用） | 与 maxPrice 同一处              | 任意族                                           |

### 4.1 `minImpact24h`（相对冲击）

冲击 = 候选的触发成交额 ÷ 该市场 gamma `volume24hr`。heavy 族候选的 `totalNetUsd` 就是那一笔的成交额
（`lib/sourceHeavy.ts:89`）。

- 与告警卡片上的 `impact24h` **同一口径**（`lib/gamma.ts:559,580-581`：`tradeUsd / meta.volume24hr`），
  告警卡和策略中心里的「占 24h 成交量」是同一个数。
- 不用 6h 窗口自己算分母：窗口只含 ≥$2k 的成交（分母偏小、冲击被高估），且窗口按「现在」滚动，
  对较早的成交会切掉一截。
- `volume24hr` 缺失或为 0 → 跳过并记日志。
- 已知误差：市场资料缓存最长 1 小时，`volume24hr` 可能还没包含这一笔，冲击略高估。与告警卡片是同一个
  误差，接受。

### 4.2 `phase`（赛前 / 滚球）

开赛时刻 `start` = 市场资料的 `gameStartTime`（gamma 原样格式 `2026-09-23 08:00:00+00`，空格分隔、
`+00` 结尾），缺失时退 `eventStartTime`（ISO）；两者都缺 → 两档都不开。09-23 已实测 gamma 返回这两个字段。

| 档      | 形成时刻（鲸鱼成交） | 开仓时刻（现在） |
| ------- | -------------------- | ---------------- |
| pregame | < start              | < start          |
| inplay  | ≥ start              | ≥ start          |

开仓时刻也要落在同一相位：开赛前形成、但因取价失败拖到开赛后才开仓的，赛前档跳过，否则赛前档会混进
滚球价格。

**术语区隔**：`lib/xPregame.ts` 的「赛前」是「距计划结束 1–6 小时」（按 endDate，`lib/xPregame.ts:20-22,143-147`），
不是开赛时间。新代码与日志一律写 `pregame(by gameStartTime)`，页面文案写「开赛前」。

**顺带收益**：`gameStartTime` 是静态字段。META_V 升级后，**所有档、所有历史仓位**都能用 market_meta
现算赛前 / 滚球，不需要给 follow_positions 加列。将来想看「激进·赛前」这类切分，直接查询即可。

### 4.3 `pool`（技能池）

`pool: "skill"` 时，runFollowCycle 在调用该档 detector 前把 `ctx.smart` 换成 `ctx.skillSmart`
（= 当前聪明钱池 ∩ 技能池达标钱包）；detector 本身零改动，保持纯函数。技能池快照缺失或超过 48 小时
→ 该档本轮无候选，并在 /manage 标红（§5.5）。定义见 §5。

### 4.4 `minPrice`（最低入场价）

与 `maxPrice` 同一个 if 块：`entry < minPrice` → 跳过并记日志。反向档作用于翻边后的入场价（与 maxPrice 同理）。

### 4.5 开仓循环护栏顺序（改动后）

```
翻边(reverse) → 查重 → 已结算? → [新] phase → [新] minImpact24h → 取现价 → 现价有效?
→ maxPrice 与 [新] minPrice → 形成价 → 偏离护栏 → 盘口/费用归因(不阻塞) → INSERT
```

新增的两道放在「拿到市场资料之后、取价之前」：市场资料在所有 detector 跑完后才统一取
（`lib/follow.ts:640-653`），而取价要花上游请求，不合格的候选没必要多花一次。这与 maxPrice 先于
偏离护栏是同一个理由。

---

## 5. 技能池

### 5.1 定义

对当前聪明钱池里的每个非做市钱包，取它**已结算**的 smart / consensus 告警，逐行计算：

> 贡献 = 赢(1) / 输(0) − 买入时的隐含概率 − 每股手续费

即「在买入价基础上多赢了多少」，扣掉手续费。这正是渠道记分卡与名人堂已在用的口径：
`lib/channelScorecard.ts:174-364`（`loadScorecardRows` / `groupOf`）、`lib/walletLeague.ts:100-162`
（`contribOf`）。胜负用 `lib/outcomeStats.ts:38-62` 的 `settleWon` 按各自入场价重判；手续费无法定价
的行整行剔除，不当 0。

- `nc` = 去重市场数；`edge` = 行均值；
- **收缩**：`shrunk = edge × nc / (nc + K)`，K = 10，小样本往 0 拉。项目里目前没有收缩实现，需新写；
- **达标**：`nc ≥ 10` 且 `shrunk ≥ +0.02`（2 个百分点）。

例：10 个市场时需要原始 edge ≥ 4 个点；40 个市场时需要 ≥ 2.5 个点。

### 5.2 为什么只能是当前池的子集

实时检测只认 `ctx.smart` 里的钱包：sourceConsensus / sourceHeavy 都要求 `ctx.smart.get(wallet)` 存在
且非做市（`lib/consensus.ts:124`、`lib/sourceHeavy.ts:54`）。已离池钱包在实时窗口里本来就不可见。
把高分离池钱包重新纳入追踪属于结构性变更，不在本批。

### 5.3 不前视

每天 UTC 00:30 计算一次，只用计算时刻之前已结算的告警，写入 `skill_pool_daily`（每天每钱包一行）。
检测时读最新一天的快照。

历史回放的「截至某日」口径需要一个结算时刻。`alert_outcomes` 只有 `checked_at`（`lib/db.ts:17`），
实现时须先核实 resolved = 1 之后它不会被再次覆盖；若会被覆盖，回放只做描述性参考，不进正式结论。

### 5.4 存储

```sql
CREATE TABLE IF NOT EXISTS skill_pool_daily (
  day         TEXT    NOT NULL,  -- UTC 日期 YYYY-MM-DD
  wallet      TEXT    NOT NULL,  -- 小写地址
  nc          INTEGER NOT NULL,  -- 去重市场数
  n_rows      INTEGER NOT NULL,
  edge        REAL    NOT NULL,  -- 行均值（概率点，扣费后）
  shrunk      REAL    NOT NULL,
  eligible    INTEGER NOT NULL,  -- 0/1
  computed_at INTEGER NOT NULL,
  PRIMARY KEY (day, wallet)
);
```

每天约数百行，只增不删（与 alerts「证据永久保留」同一纪律），体量可忽略。

### 5.5 运维可见性

- 计算挂在既有的每日任务节奏上（与每日种子同一日门控），**不新增循环、不新增上游调用**（纯 SQL + 纯函数）；
- /manage 健康页加一张「技能池」卡：达标钱包数 / 候选钱包数 / 最近计算时间，超过 48 小时标红
  （此时技能共识不开仓）。

（实施修正 2026-09-24：快照没有与每日种子共用日门控，而是**独立的一道门**——共识循环里 runFollowCycle
之前调用 `maybeComputeSkillPool`，每个 UTC 日过了 00:30 后的第一轮算一次，是否已算过看
`config.skill_pool_meta` 里的 day（给隔夜结算的告警留回填时间，见 `lib/skillPool.ts` 文件头）。仍然不新增
循环、不新增上游调用；失败只记日志，技能档沿用旧快照，超过 48 小时自动停开。）

### 5.6 上线前一次性回放（描述性，可选）

技能共识 = 激进的检测规则只数技能池钱包，是激进的**收紧**。所以上线前可以用 08-28 以来激进档带
`wallets_json` 的仓位做一次回放：保留「触发钱包里 ≥2 个在当日技能池」的仓位，看这个子集的 edge。
只作描述、不作结论（样本约一个月，且与本设计同一段历史）。主要目的是上线前确认技能池不会太小：
达标钱包 < 10 个时，这一档几乎开不出仓。

---

## 6. 数据层改动

1. **MarketMeta 加两个字段**（`lib/gamma.ts:14-42`）：`gameStartTime: string | null`、
   `eventStartTime: string | null`，按既有惯例设为必填；normalize（`:147-171`）原样取字符串。
   解析函数：把 `lib/earlyWinner.ts:41-51` 的 `parseClosedTime`（处理空格分隔 + `+00`）提到
   `lib/gamma.ts` 共用，改名 `parseGammaTs`，earlyWinner 改为引用；新增 `marketStartTs(meta)`
   （gameStartTime 优先、退 eventStartTime）。
2. **META_V 3 → 4**（`lib/gamma.ts:242`）：已结算市场是永久缓存，不升版则老行永远没有新字段
   （META_V 注释写明的既定规则，与 08-13 加 `clobTokenIds` 时 2 → 3 同构）。代价：所有已缓存市场
   在下次被访问时各重抓一次（每请求 20 个，`lib/gamma.ts:9`），之后照旧永久缓存。
3. **新表 `skill_pool_daily`**（§5.4），在 `lib/db.ts` 建表。
4. **DetectorCtx 加两个必填字段**（`lib/followCandidate.ts:104-113`）：`skillSmart: Map<string, SmartTag>`、
   `walletAges: Record<string, number>`。runFollowCycle 在既有 `earlyWinnerWallets` 预取旁边
   （`lib/follow.ts:583-607`）一次性组装，两者都只读库。信号共振不需要新 ctx 字段。
5. **种子 v4 → v5**：`lib/db.ts:543-546` 门控改为 `!== "5"`；`:585-763` 数组末尾追加 6 行；
   `:767-769` 写回 `'5'`。同一个 if 块整体加宽（不并列新开，理由见该处既有注释）；前 19 行逐字节
   不动；INSERT 不带 push_enabled，走表默认 0（`lib/db.ts:27,274`）。
6. **不改**：follow_positions 表结构、strategy_signals、查重键 UNIQUE(strategy_id, condition_id, outcome)、
   wallets_json 的形状（技能分可以由 skill_pool_daily 按日期还原，不往 wallets_json 加键）。

---

## 7. 全部改动清单

> 来源：三路只读核查（代码触点 / 数据可行性 / 页面文档运营页），并与历史上两次加档批次
> （12 档扩充 `37a4c72..c77838c`、反向对照 `72ec34e..91954cc`）实际改动的文件交叉核对，无遗漏。
>
> 历史教训：前两批加档时，文档、多语言、档位码都是事后另开批次补的（api-access.md 的 code 表
> 08-21、09-14 才补上）。本批要求**同一个 PR 一次改完**。

### 7.1 引擎与数据（lib/、worker/）

| 文件                                               | 改什么                                                                                                                                                                                                                                                                                                                                             |
| -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `lib/followCandidate.ts:34-41`                     | `FOLLOW_SOURCE_KINDS` 加 `confluence`、`cohort_follow`                                                                                                                                                                                                                                                                                             |
| `lib/followCandidate.ts:104-113`                   | `DetectorCtx` 加 `skillSmart`、`walletAges`                                                                                                                                                                                                                                                                                                        |
| `lib/followCandidate.ts:138-190`                   | `StrategyParams` 加 `minPrice?` `phase?` `pool?` `minImpact24h?` `minFamilies?` `minDistinctWallets?` `maxAgeDays?` `birthSpanHours?` `minTotalUsd?`                                                                                                                                                                                               |
| `lib/followCandidate.ts:203-210`                   | `DETECTORS` 注册两个新 detector                                                                                                                                                                                                                                                                                                                    |
| `lib/sourceConfluence.ts`（新）                    | §3.1                                                                                                                                                                                                                                                                                                                                               |
| `lib/sourceCohortFollow.ts`（新）                  | §3.2                                                                                                                                                                                                                                                                                                                                               |
| `lib/skillPool.ts`（新）                           | §5：计算、收缩、写快照、读最新快照                                                                                                                                                                                                                                                                                                                 |
| `lib/follow.ts:325-442`（parseStrategy）           | 新参数校验与默认（§4 纪律）                                                                                                                                                                                                                                                                                                                        |
| `lib/follow.ts:583-607`                            | ctx 组装：预取技能池、钱包年龄                                                                                                                                                                                                                                                                                                                     |
| `lib/follow.ts:608-619`                            | `pool = "skill"` 时换 `ctx.smart`                                                                                                                                                                                                                                                                                                                  |
| `lib/follow.ts:693-732`                            | 新增 phase / minImpact24h 两道护栏；maxPrice 块加 minPrice                                                                                                                                                                                                                                                                                         |
| `lib/follow.ts:1526-1565, 1610-1673`               | `FollowStrategyView.params` 与 `parseParamsView` 加新字段（后者是白名单函数，不加则新字段到不了前端）                                                                                                                                                                                                                                              |
| `lib/gamma.ts:14-42, 147-171, 242`                 | MarketMeta 两字段、normalize、META_V 3→4、`parseGammaTs`、`marketStartTs`                                                                                                                                                                                                                                                                          |
| `lib/earlyWinner.ts:41-51`                         | `parseClosedTime` 改为引用 `parseGammaTs`                                                                                                                                                                                                                                                                                                          |
| `lib/db.ts`                                        | 建 `skill_pool_daily`；种子 v5                                                                                                                                                                                                                                                                                                                     |
| `lib/strategyCodes.ts:32-59`                       | 加 6 个 code（冻结契约）                                                                                                                                                                                                                                                                                                                           |
| `lib/xComposer.ts:1149-1169`                       | `STRATEGY_EN` 加 6 个英文名（键集合被 strategyCodes 测试校验）                                                                                                                                                                                                                                                                                     |
| `lib/walkforward.ts:105-179`（buildEntryVariants） | 加 confluence 分支（不同钱包数 + 1）与 cohort_follow 分支（同批钱包数 + 1、每钱包均值 ×1.5 / ×2）；所有族加一个 `minPrice = 0.05` 收紧变体（§8.2）。（实施计划阶段修正：冲击比例与命中族数开仓时都未落库、不可回放，故不做 minImpact24h 与 minFamilies 变体。）不加分支会被兜进 `else`（lone_wolf / early_winner 的 minNetUsd 语义），生成错误变体 |
| `lib/followParamsHint.ts:33-48, 88-152`            | `ParamsView` 加字段；`sourceCoreHintBase` 加两个 case；新参数的门槛半句（§7.5，仅 showParams 时显示）                                                                                                                                                                                                                                              |
| `lib/followPublicView.ts`                          | `stripParams` 白名单：`phase` / `pool` 算不算身份（D3）；阈值类新参数自动被剥离                                                                                                                                                                                                                                                                    |
| `worker/embeddedEngine.ts`                         | 挂每日技能池计算（与每日种子同一日门控）；FollowCycleDeps 若有变化同步传参（`:453-469`）                                                                                                                                                                                                                                                           |
| 过期注释                                           | `lib/paramsDigest.ts:60`、`lib/signalCatalog.ts:40`、`lib/followParamsHint.ts:171-174`、`lib/followCardView.ts:370-372`（「19 档」「六族」「第 17 档」）                                                                                                                                                                                           |

核实过、**无需改动**：`lib/reverse.ts`（与 source 无关）；`lib/strategyFeed.ts` / `signalDelivery.ts` /
`recordFeed.ts` / `datasetExport.ts`（source 当不透明字符串直通）；`lib/busDefs.ts` / `freePlanKinds.ts` /
`planEntitlements.ts`（另一套枚举）；`lib/paramsDigest.ts` 的逻辑；`scripts/walkforward.ts:162-163`
`needTilt`（新族默认 false，安全）；`lib/decaySentinel.ts`、`lib/exitCounterfactual.ts`、
`lib/followAnalysis.ts` / `followInsights.ts`（按档泛化）。

### 7.2 测试

| 文件                                                                                               | 改什么                                                                                                                                     |
| -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `lib/follow.db.test.ts:21-41, 48-68`                                                               | 档名集合 19 → 25；source 映射加 6 条                                                                                                       |
| `lib/follow.db.test.ts`（:317 / 425 / 536 / 597 / 601 等）                                         | 硬编码 `toBe(19)` → 25                                                                                                                     |
| `lib/follow.db.test.ts`（新增）                                                                    | **v4 → v5 升级测试**：前 19 行逐字节不变、新增 6 行、push_enabled = 0。目前没有 v4 → v5 这条路径的测试，而 v4 正是生产版本                 |
| `lib/strategyCodes.test.ts:43, 49, 126`                                                            | 键集合覆盖与 golden 快照                                                                                                                   |
| `lib/followPublicView.test.ts:19-64`                                                               | `SECRET_KEYS` 加新阈值键；断言 showParams = false 时新阈值键全部被剥                                                                       |
| `lib/gamma.test.ts`（约 278-300）                                                                  | META_V = 3 的老缓存行升版重抓一次；`parseGammaTs` 两种格式                                                                                 |
| `lib/followCycle.test.ts`（≥9 处）、`reverse.test.ts`、`alertOutcomes.test.ts`、`xPregame.test.ts` | MarketMeta 字面量补两字段（类型检查会逐一报出）                                                                                            |
| `lib/source{Consensus,Heavy,Lopsided,Resolved,Wallet}.test.ts`、`follow.test.ts`                   | DetectorCtx 字面量补两字段                                                                                                                 |
| `lib/sourceConfluence.test.ts`（新）                                                               | 两族同向成立；同一钱包触发两族不成立；反向档与逆势少数边不计票；formationTs = 补齐时刻；子 detector 抛错隔离                               |
| `lib/sourceCohortFollow.test.ts`（新）                                                             | 与 detectCohorts 逐条一致；年龄未缓存的钱包不计入；字段映射                                                                                |
| `lib/skillPool.test.ts`（新）                                                                      | 不前视；收缩数学；做市剔除；最少市场数；手续费不可定价行剔除；快照过期时技能档不开仓                                                       |
| `lib/follow.test.ts`、`followCycle.test.ts`（新增用例）                                            | parseStrategy 新参数校验；phase 四种情况（赛前 / 滚球 / 缺开赛时间 / 跨相位）；minImpact24h（含 volume 缺失）；minPrice；pool = skill 换表 |
| `lib/walkforward.test.ts`（新增用例）                                                              | 新分支生成的变体正确，不被兜进 else                                                                                                        |
| 自动兜底（不用手改，但会拦住漏改）                                                                 | `lib/apiDocsContract.test.ts`（api-access.md 档表、README 档数）、`lib/docsPlansIndexParity.test.ts`（文档索引）                           |

注意：多语言覆盖测试（`lib/i18n/coverage.test.ts`）只扫 `t("字面量")`。档名走 `t(s.name)` 变量调用，
扫不到——6 个英文档名漏填不会报错，只会在英文界面露出中文，需要人工核对。

### 7.3 展示层（app/）

| 文件                                                                                           | 改什么                                                                                            |
| ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `app/follow/page.tsx:415`                                                                      | `FamilyKey` 加 `"confluence"`                                                                     |
| `app/follow/page.tsx:417-464`                                                                  | `FAMILY_META`：新增「共振」族；「异常大额」「共识」「钱包画像」三族 blurb 各补一句（文案见 §7.5） |
| `app/follow/page.tsx:466-472`                                                                  | `FAMILY_ORDER` 插入 confluence（wallet 之后、other 之前）                                         |
| `app/follow/page.tsx:486-501`                                                                  | `familyOf`：confluence → confluence；cohort_follow → wallet                                       |
| `app/follow/page.tsx:523-557`                                                                  | `STRATEGY_EMOJI` 加 6 个（§2.1），按既有注释格式写选择理由                                        |
| `app/follow/page.tsx:168-197`                                                                  | 页面本地的 `FollowStrategyView.params` 镜像类型同步加字段                                         |
| `app/follow/page.tsx:3955`                                                                     | 「12 档一起跟所需的总资金」**早已过期**（19 档时就没改），改成不带数字的说法                      |
| `app/follow/page.tsx` 注释（180 / 409 / 598 / 1575 / 3018 / 3216 / 3357 / 3401 / 3536 / 4251） | 过期计数注释                                                                                      |
| `app/guide.ts:209, 211, 213`                                                                   | 「19 档」「6 个反向对照」→ 按 D4 的口径改                                                         |
| `app/manage/page.tsx:77`、`app/ui.tsx:255`、`app/api-docs/page.tsx:38`                         | 过期注释                                                                                          |

核实过、**无需改动**：`app/follow/DeepAnalysis.tsx`（六维度按赛道，与族正交）、优势矩阵与详情弹窗、
`app/sitemap.ts`；净值曲线配色（`lib/followCardView.ts` 容量 13 色 × 2 线型 = 26 ≥ 25，只剩 1 格余量，记技术债）。

### 7.4 运营页（/manage）

| 位置                                     | 改什么                                                                                              |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `app/manage/SignalsSection.tsx:15-22`    | `SOURCE_LABEL` 加两个 source 的中文名（推送开关表靠它显示族名）                                     |
| `app/manage/FollowDisplaySection.tsx:18` | 注释计数；表格按接口数据渲染，6 个新档自动出现                                                      |
| `app/manage/HealthSection.tsx`           | 新增「技能池」卡（§5.5）                                                                            |
| 线上配置（运营动作，不是代码）           | 已保存的 visibleCodes 白名单**不加**新 code → 新档公开页不露出；要露出时在「📈 策略中心(展示)」勾选 |

核实过、**无需改动**：`WalkforwardSection`、`TaxonomyOverview`（按接口动态渲染）。

### 7.5 多语言与文案（lib/i18n/dict/）

| 文件                  | 改什么                                                                                     |
| --------------------- | ------------------------------------------------------------------------------------------ |
| `follow.ts:299-314`   | 族说明英译：新增「共振」族；三族 blurb 新增句的英译                                        |
| `follow.ts:317-335`   | 6 个档名英译（与 `xComposer.ts` `STRATEGY_EN` 逐字一致；测试只校验键集合，不校验内容相等） |
| `follow.ts:313`       | 「12 tiers … 12 peaks」过期译文同步订正                                                    |
| `follow.ts`（新增键） | 下面的门槛半句与技能池卡文案                                                               |
| `guide.ts:207-210`    | 与 `app/guide.ts` 同步                                                                     |

拟用文案（中文，英译同步）：

- 「共振」族 blurb：不同来源的信号先后指向同一边，是否比单一来源更可信——「信号共振」要求至少两个
  不同检测族、至少两个不同钱包看多同一边。
- 「异常大额」补句：「赛前巨鲸」「滚球巨鲸」把「巨鲸」按开赛时间一分为二，看它的钱来自开赛前还是
  开赛后；「相对冲击」不看绝对金额，看这一笔占该市场 24 小时成交量的比例。
- 「共识」补句：「技能共识」与「激进」规则相同，只是计票的钱包换成技能池（按「在买入价基础上多赢了
  多少」选出）——两档成对读，差异就是选人方法的价值。
- 「钱包画像」补句：「同批新钱包」看的是一群几乎同时出生的新钱包同向重仓——画像是「新」而不是
  「好」；只能看到年龄已缓存的钱包（约四成，且不随机）。
- 门槛半句：`≥{n} 个检测族 · ≥{m} 个不同钱包同向`；`≥{n} 个 ≤{d} 天新钱包 · {h} 小时内出生 ·
每个净买 ≥${v} · 合计 ≥${t}`；`占 24h 成交量 ≥{pct}%`；`仅开赛前` / `仅滚球（开赛后）`；
  `仅技能池钱包计票`；`入场价 ≥{p}`。

### 7.6 对外文档与项目文档

| 文件                                               | 改什么                                                                                                                          | 自动测试兜底    |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | --------------- |
| `docs/api-access.md:364, 434, 500`                 | 「19 档」→ 25                                                                                                                   | 有（LIVE_DOCS） |
| `docs/api-access.md:436-445`                       | source 族表加 `confluence`、`cohort_follow` 两行（中文名 / 在检测什么 / formationTs 语义）                                      | **无**，人工    |
| `docs/api-access.md:447-467`                       | code 表加 6 行                                                                                                                  | 有（双向核对）  |
| `docs/api-access.md:1153`（§16）                   | 新增变更记录：`strategy.source` 新增两个取值（对订阅方是 additive，但按枚举写死的客户端需要知道）；部署当天参数指纹会变（§8.1） | 无              |
| `docs/signals-api.md:247-249`                      | 「19 档」计数                                                                                                                   | **无**，最易漏  |
| `README.md:46, 73, 228`、`README.zh-CN.md:45, 223` | 档数 19 → 25                                                                                                                    | 有（正则）      |
| `README.md:73`、`README.zh-CN.md:72`               | 「6 detector families / 6 个 detector 族」→ 8                                                                                   | **无**，人工    |
| `ARCHITECTURE.md:161, 163-165, 290, 333`           | 「19 seeded strategies」「six pure detector functions」「Six of the 19」「all 19 strategies」「the 19 strategy definitions」    | **无**，人工    |
| `docs/README.md`                                   | 登记本设计文档（本次已做）；实施计划确认后再登记一次                                                                            | 有（parity）    |
| `CHANGELOG.md`                                     | 新批次条目，按 2026-09-17 条目的格式：叙事段 + 「对真实用户可见的变化」逐条                                                     | 无              |

---

## 8. 与既有机制的关系

### 8.1 推送、存证链、公开数据集、X、TG

新档 push_enabled = 0 → 不进投递查询（`lib/strategyFeed.ts:235,320` `WHERE st.push_enabled=1`），
不进每日存证、公开数据集、X、TG。strategy_signals 仍会记录新档的开仓事实（对每档无差别写入，
`lib/follow.ts:850-886`），将来开推送时不需要补数据。

（实施修正 2026-09-24：「不进 X、TG」对周报原本不成立——`lib/xWeekly.ts` 的 `buildWeeklyReport`
不看 push_enabled、按全部档聚合，同时喂给 OG 周报图卡、TG 周报与 X 周报，新档（以及线上已隐藏的老档）
会在公开周报里被点名（如「Best: Fresh-Wallet Cohort」），旁边却是一条点进去看不到该档的 /follow
链接。现改为只统计公开页 /follow 露出的档（与公开页同一份 `visibleCodes`，null = 全部露出），
逐档行与合计（结算数、胜负、盈亏）一起剥离。连带效果是有意的：线上当前已隐藏的老档也从周报里消失，
周报合计的口径从「全部档」变成「公开页露出的档」。）

**参数指纹部署当天会变**：`lib/paramsDigest.ts` 对全部 follow_strategies 行做一个全局指纹
（`:71-122, 140-142`），加 6 行后，部署当天的指纹与前一天不同。这是设计上的刻意行为（它只表达
「这一天规则动过」），但 CHANGELOG 与 api-access §16 要写明「新增 6 档，原 19 档参数未变」，
免得订阅方误读成老档被改了。

### 8.2 月度重推（walk-forward）

- 新档出生即「薄档」：可评估的折至少需要两周完整样本，最早第二个月才能进入正式评估。
- 赛前 / 滚球巨鲸、相对冲击自动继承 heavy 族变体；技能共识自动继承 consensus 族变体；两个新族按 §7.1
  加变体分支（只做可回放的维度：钱包数 + 1 等；冲击比例与命中族数未落库，不做变体）。
- **`minPrice = 0.05` 作为所有族的收紧变体**：walk-forward 只允许回放收紧方向，所以可以在原 19 档的
  历史仓位上回答「原档加最低价会怎样」——这是处理原档近零入场的正规渠道，不用改原档（见 D2）。
  代价是网格变大、多重比较分母随之变大。

### 8.3 自动覆盖、不用改

衰变哨兵、退出反事实、深度分析六维度、优势矩阵、账户推演、付费档历史深度投影、/manage 全量预览，
都按档泛化，新档自动出现。

### 8.4 上游预算

两个新 detector 与技能池计算都是纯函数 + 读库，零新增上游调用。新增上游只有两处：

1. 新档开仓时的取价 / 形成价 / 盘口（每仓 ≤3 次，与既有档相同）；
2. META_V 升级引起的一次性重抓。

（实施修正 2026-09-24：上面的清单不全，还有两处随新档自然增加，都走既有路径、无需新代码：① 新档的候选
市场同样进 runFollowCycle 每轮一次的 `getMeta`，缓存未命中就打 gamma——相对冲击的单笔下限只有 $5k，候选
市场比巨鲸（$50k）宽得多，是其中的主要增量；② 新档开出的仓会进 markout 回填（每仓 30m / 2h 各一次取价，
共 2 次）与退出反事实回填（每仓一次），两者都已按轮封顶（markout 每列每轮 ≤10 仓，退出反事实每轮 ≤5 仓），
只会排队、不会放大单轮请求。）

部署后在 /manage 上游计量表观察一周。

---

## 9. 上线与验证

1. 部署（docker compose 重建）。
2. /manage「📈 策略中心(展示)」看到 25 档；公开 /follow 仍是原来的 8 档（白名单未加新 code）。
3. /manage 健康页「技能池」卡有数字、时间是今天。达标钱包 < 10 → 技能共识几乎不会开仓，需要回来调
   门槛（改门槛 = 新挑战者档，不改原档）。
4. 日志：各新档 detector 候选数；phase 判定分布（赛前 / 滚球 / 缺开赛时间 / 跨相位）；minImpact24h
   与 minPrice 的拦截数。第一周统计各新档每日开仓数。
5. 一个月后按 §2.3 读结果；第二个月进入 walk-forward 正式评估。

---

## 10. 不做什么

- 不改原 19 档任何参数；不回填历史仓位；不为新档伪造历史入场。
- 不开推送、不公开露出（需要时另行决定）。
- 不接新上游：Data API v2 的持有人盈亏 / 结算过程 / 盈亏构成接口留给下一批。
- 不把离池钱包重新纳入实时追踪。
- 本批不做挂单跟随、持有到开赛卖出、跟随离场（都需要引擎新能力，属于第 4 批）。
- 不给新档配反向对照：先看正向结果；既有惯例是「负 EV 明显才配」。
- 不修「追价成本」的展示口径（一边倒分歧那个约 +600 万的异常显示）：它会改变原档展示与 /api/follow
  字段的数值，另立小批次（D9）。

---

## 11. 需要确认的决策点

| #   | 问题                                                                                                                                                                                                                                                            | 建议                                                                                      |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| D1  | 6 个档名、code、emoji、英文名（§2.1）                                                                                                                                                                                                                           | 按表                                                                                      |
| D2  | 原 19 档的近零入场（公开数据集已有 0.0005）：① 本批不动；② 加全局 0.01 下限——会改变原档行为，触碰「原档不改」的红线                                                                                                                                             | ①。原档加下限的效果先用 walk-forward 的 minPrice 收紧变体回放出来（§8.2），看了数字再决定 |
| D3  | `phase` / `pool` 在公开响应里算「身份」（公开，像 source / reverse）还是「阈值」（剥离）                                                                                                                                                                        | 算身份、公开：档名「赛前巨鲸」「技能共识」本身已经说明了                                  |
| D4  | /guide 说明书的档数口径：引擎总档数，还是公开可见档数                                                                                                                                                                                                           | 写引擎总数：「25 档（含 6 个反向对照，部分档默认不公开）」                                |
| D5  | 技能池门槛：≥10 个市场、K = 10、收缩后 ≥ +2 个点；上线前做不做 §5.6 的一次性回放                                                                                                                                                                                | 按此门槛；做回放                                                                          |
| D6  | 新档是否公开露出                                                                                                                                                                                                                                                | 先不露出，跑满一个月再决定                                                                |
| D7  | 信号共振的参考门槛取各族「最宽松正向档」（§3.1）                                                                                                                                                                                                                | 按表                                                                                      |
| D8  | 相对冲击：单笔 ≥$5k 且占 24h 成交量 ≥30%                                                                                                                                                                                                                        | 按此                                                                                      |
| D9  | 「追价成本」展示口径（乘份额导致近零入场时爆表）是否另立小批次修                                                                                                                                                                                                | 另立小批次；本批不动                                                                      |
| D10 | 工作区里 4 个与本批无关的纯格式化改动（`ARCHITECTURE.md`、第四轮脑暴文档、`worker/embeddedEngine.ts`、`lib/paramsDigest.ts`）。改动时刻都落在只读核查 agent 运行期间，而这些 agent 没有写文件的工具——疑似 Prettier 钩子在「读文件」时也会格式化尚未格式化的文件 | 还原，不混进本批；钩子触发范围由你决定是否调整                                            |

确认后的下一步：写实施计划（`docs/plans/2026-09-23-strategy-tiers-batch5-implementation.md`，按 TDD
拆成 Task），再按计划实现。
