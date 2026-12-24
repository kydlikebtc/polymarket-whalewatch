// 策略参数的人类可读描述(「≥3 钱包 · 每钱包 ≥$10,000 · $500/信号 ·
// 偏离≤10¢ · 持有到结算」那一句)。
//
// 2026-09-14 从 app/follow/page.tsx 提到 lib:参数隐藏那一轮之后,同一句话要
// 在两个地方出现 —— 前台 /follow(运营打开 showParams 时)与 /manage 的策略
// 中心区块(始终显示全量,那正是运营用来核对自己藏了什么的地方)。留在页面
// 组件里就必然出现两份实现,而这两份一旦漂移,运营在管理页看到的门槛就不是
// 前台真正会显示的门槛 —— 那是这个区块最不能出的错。
//
// ⚠️ 本模块必须保持**零 server 依赖**:它被 "use client" 的页面 import,
// 一旦牵进 lib/follow.ts 这类模块就会把 better-sqlite3 依赖链拖进浏览器
// bundle(见 app/follow/page.tsx 顶部注释)。所以下面的默认值是**镜像的
// 字面量**而不是从 server 侧 import 的常量。

/**
 * 与 lib/follow.ts(DEFAULT_FRESH_SEC/DEFAULT_MAX_PRICE,均未导出)、
 * lib/disagreement.ts(DEFAULT_DISAGREEMENT.lopsidedTiltPct)同步的展示侧
 * 默认值。与既有的 `maxEntryDeviationCents ?? 10` 同一约定,三侧改动需要
 * 同步维护。
 */
export const DEFAULT_FRESH_SEC_DISPLAY = 900;
export const DEFAULT_MAX_PRICE_DISPLAY = 0.95;
export const DEFAULT_LOPSIDED_TILT_PCT_DISPLAY = 0.7;

/**
 * 展示侧的参数视图。**全部字段可选**,因为这里要同时接住两种来源:
 *   · 管理面/本地开发的全量 params(server 侧 parseParamsView 恒有值);
 *   · 公开响应里被剥过的 params(只剩 source/reverse,见 followPublicView)。
 *
 * 字段缺失与「阈值为 0」含义完全不同 —— 各分支按 `!= null` 判断要不要画出
 * 对应半句,绝不把 undefined 当数字渲染。
 */
export type ParamsView = {
  minWallets?: number;
  minPerWalletUsd?: number;
  sizeUsd?: number;
  exitRule?: string;
  maxEntryDeviationCents?: number;
  source?: string;
  maxPrice?: number;
  freshSec?: number;
  minWalletScore?: number;
  minTotalNetUsd?: number;
  minSingleFillUsd?: number;
  minTiltPct?: number;
  minNetUsd?: number;
  /** heavy_order 的合单合计门槛(拆单聚合 P23)。 */
  minOrderUsd?: number;
  reverse?: boolean;
  // 第五批(设计 §4):phase/pool 是档位身份(见 lib/follow.ts
  // FollowStrategyView.params 同名字段注释),这里用宽类型 string 而不是字面量
  // 联合 —— 本模块既接住 server 侧全量 params(窄类型),也接住公开响应剥离后
  // 的 PublicParams(lib/followPublicView.ts 里就是 string),窄类型会在后者
  // 上报类型错误。其余七个是阈值,与上面几个字段同一套「缺失≠阈值为 0」纪律。
  phase?: string;
  pool?: string;
  minPrice?: number;
  minImpact24h?: number;
  minFamilies?: number;
  minDistinctWallets?: number;
  maxAgeDays?: number;
  birthSpanHours?: number;
  minTotalUsd?: number;
};

/**
 * 翻译函数签名。模块层函数自己不能调 hook,由渲染它们的组件把上下文里的 t
 * 传进来;/manage 是纯中文页面,传 `zh => zh` 即可(见 IDENTITY_T)。
 */
export type TFn = (
  zh: string,
  params?: Record<string, string | number>,
) => string;

/** 中文原样返回 —— 给不做双语的页面(/manage)用。 */
export const IDENTITY_T: TFn = (zh, params) =>
  params
    ? zh.replace(/\{(\w+)\}/g, (m, k) =>
        params[k] != null ? String(params[k]) : m,
      )
    : zh;

/** 千分位整数美元(不带 $ 符号)。 */
export function fmtUsd0(n: number): string {
  return Math.round(n).toLocaleString("en-US");
}

// 家族专属半句:不同 source 读的是完全不同的门槛字段,硬套「≥N 钱包」的共识
// 话术会把 7/12 档显示成「≥0 钱包 · 每钱包 ≥$0」——这几个字段在非 consensus
// 策略的 params_json 里压根不存在,是 parseParamsView 的展示占位,不是"这一
// 档真的门槛是 0"。minWalletScore/minTotalNetUsd/minSingleFillUsd/
// minTiltPct/minNetUsd 这五个参数也是在这里第一次被渲染出来。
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

function sourceCoreHintBase(p: ParamsView, source: string, t: TFn): string {
  switch (source) {
    case "consensus": {
      const parts = [
        // `?? 0` 只为让类型闭合,不是展示兜底:阈值字段缺失只发生在参数被
        // 剥离的公开响应上,而那时整行都不渲染(调用点由 display.showParams
        // 守卫,见 StrategyCard / StrategyDetailDialog / StrategyListRow)。
        // 所以这里的 0 永远不会出现在屏幕上 —— 别把它当成「阈值为 0」的
        // 展示口径,那是本函数顶部注释警告过的另一回事。
        t("≥{n} 钱包", { n: p.minWallets ?? 0 }),
        t("每钱包 ≥${v}", { v: fmtUsd0(p.minPerWalletUsd ?? 0) }),
      ];
      if (p.minWalletScore != null)
        parts.push(t("钱包评分≥{n}", { n: p.minWalletScore }));
      // 重仓共识(A4)最容易被望文生义的地方:"重仓"说的是触发信号的那批
      // 聪明钱自己的总净买规模,不是我们自己的仓位——我们的仓位统一是下面
      // 「$X/信号」那一句(12 档 sizeUsd 全是 $500)。两句故意分开写、用词
      // 也刻意不同("总投入" vs "/信号"),不让读者把两个数字看成同一件事。
      if (p.minTotalNetUsd != null)
        parts.push(t("聪明钱总投入 ≥${v}", { v: fmtUsd0(p.minTotalNetUsd) }));
      return parts.join(" · ");
    }
    case "heavy": {
      const parts = [t("单笔 ≥${v}", { v: fmtUsd0(p.minSingleFillUsd ?? 0) })];
      if (p.minWalletScore != null)
        parts.push(t("钱包评分≥{n}", { n: p.minWalletScore }));
      // 第五批「相对冲击」:看这一笔占该市场 24h 成交量的比例,不看绝对金额。
      if (p.minImpact24h != null)
        parts.push(
          t("占 24h 成交量 ≥{pct}%", { pct: Math.round(p.minImpact24h * 100) }),
        );
      return parts.join(" · ");
    }
    case "heavy_order": {
      // 拆单聚合 P23:巨鲸档按合单 —— 同一钱包、同一结果、同一方向的成交并成一张,合计过线。
      const parts = [
        t("一张合单合计 ≥${v}", { v: fmtUsd0(p.minOrderUsd ?? 0) }),
      ];
      if (p.minWalletScore != null)
        parts.push(t("钱包评分≥{n}", { n: p.minWalletScore }));
      return parts.join(" · ");
    }
    case "segment":
      // R8:规则每周重推,具体是哪几段写在管理页,这里只说办法。
      return t("一笔买入落在每周重推通过的品类和价格段");
    case "lopsided": {
      // minTiltPct 是 C1(detectLopsidedCandidates)真会读的开关——
      // `params.minTiltPct ?? DEFAULT_DISAGREEMENT.lopsidedTiltPct`,不是像
      // minPerSideUsd 那样的纯文档字段。缺省时展示侧按同一个默认值(0.7)
      // 兜底,与实际生效值保持一致(见 DEFAULT_LOPSIDED_TILT_PCT_DISPLAY)。
      const pct = Math.round(
        (p.minTiltPct ?? DEFAULT_LOPSIDED_TILT_PCT_DISPLAY) * 100,
      );
      return t("一边倒分歧 · 主导边占比≥{pct}%", { pct });
    }
    case "resolved":
      // C2 没有任何逐策略可调阈值——detectResolvedCandidates 只看上一轮
      // 分歧快照 + 本轮现金流是否"认输"(isCapitulating),不读 params 的
      // 任何字段(minPerSideUsd 与 C1 一样是纯文档字段,两个 detector 都不
      // 读它)。如实描述触发条件,不假装存在一个可调数字。
      return t("分歧解除 · 少数边由净买转净卖");
    case "lone_wolf": {
      const parts = [t("单钱包信号")];
      if (p.minWalletScore != null)
        parts.push(t("钱包评分≥{n}", { n: p.minWalletScore }));
      if (p.minNetUsd != null)
        parts.push(t("净买≥${v}", { v: fmtUsd0(p.minNetUsd) }));
      return parts.join(" · ");
    }
    case "early_winner": {
      const parts = [t("早期赢家渠道钱包")];
      if (p.minNetUsd != null)
        parts.push(t("净买≥${v}", { v: fmtUsd0(p.minNetUsd) }));
      return parts.join(" · ");
    }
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
    default:
      // 未知 source:不假装认识它的专属字段,只把原始值报出来——提醒这张卡
      // 需要有人回来给 sourceCoreHint/familyOf 补一支,而不是编造一句看似
      // 正常、实则杜撰的门槛描述。
      return t("source={s}(未接入展示层)", { s: source });
  }
}

/** 完整参数提示(详情弹窗 / 管理页镜像用)。 */
export function paramsHint(p: ParamsView, t: TFn): string {
  // exitRule 缺失同样只发生在被剥离的公开响应上(那时整行不渲染),按开仓侧
  // 默认值闭合类型 —— 见 sourceCoreHintBase 里 `?? 0` 那段注释。
  const exit =
    (p.exitRule ?? "settlement") === "settlement"
      ? t("持有到结算")
      : (p.exitRule ?? "settlement");
  // 偏离护栏:字段缺失(旧响应)按 10 兜底,与 lib/follow 开仓侧默认一致。
  const maxDev = p.maxEntryDeviationCents ?? 10;
  const freshSec = p.freshSec ?? DEFAULT_FRESH_SEC_DISPLAY;
  const maxPrice = p.maxPrice ?? DEFAULT_MAX_PRICE_DISPLAY;
  const parts = [
    sourceCoreHint(p, t),
    t("${v}/信号", { v: fmtUsd0(p.sizeUsd ?? 0) }),
    t("偏离≤{n}¢", { n: maxDev }),
  ];
  // 新鲜度/价格上限是全局护栏,目前只有「首发共识」把新鲜度收紧到 5
  // 分钟——只在偏离默认值时才画出来,避免其余各卡都重复同一句无差别信息
  // (价格上限当前没有任何一档覆盖默认值,但未来若加专项价格带档位,这里
  // 已经能正确画出来)。
  if (freshSec !== DEFAULT_FRESH_SEC_DISPLAY) {
    parts.push(t("新鲜度≤{n}分", { n: Math.round(freshSec / 60) }));
  }
  if (maxPrice !== DEFAULT_MAX_PRICE_DISPLAY) {
    parts.push(t("价格≤{n}¢", { n: Math.round(maxPrice * 100) }));
  }
  parts.push(exit);
  return parts.join(" · ");
}

// 卡片用的精简参数提示:只留跨档差异化的门槛(sourceCoreHint)+ 偏离默认值
// 的护栏覆盖(新鲜度/价格上限,与 paramsHint 同一套判断,重复写一遍是因为
// 只有两个廉价的 !== 比较,不值得为此把 paramsHint 拆成"核心部分+统一部分"
// 两段——那样反而会改变 paramsHint 现有的拼接顺序,给一个已经在跑的函数
// 引入不必要的风险)。丢掉的是各档全都一样的三项:$/信号、偏离护栏本身的
// 数值、持有到结算——完整版 paramsHint 原样搬进了详情弹窗(见
// StrategyDetailDialog),不是丢了,只是卡片不重复。目标 1 行,而不是原来
// 320px 卡宽下常见的 3 行。
export function cardParamsHint(p: ParamsView, t: TFn): string {
  const freshSec = p.freshSec ?? DEFAULT_FRESH_SEC_DISPLAY;
  const maxPrice = p.maxPrice ?? DEFAULT_MAX_PRICE_DISPLAY;
  const parts = [sourceCoreHint(p, t)];
  if (freshSec !== DEFAULT_FRESH_SEC_DISPLAY) {
    parts.push(t("新鲜度≤{n}分", { n: Math.round(freshSec / 60) }));
  }
  if (maxPrice !== DEFAULT_MAX_PRICE_DISPLAY) {
    parts.push(t("价格≤{n}¢", { n: Math.round(maxPrice * 100) }));
  }
  return parts.join(" · ");
}
