import {
  isStrategyVisible,
  type FollowDisplaySettings,
} from "./followDisplaySettings";

// /api/follow 的对外投影:按白名单过滤档位 + 剥掉每档的参数阈值。
//
// 与 cardPublicView 的分档不同,这里**是保密,不是契约稳定性** —— 策略参数
// (≥N 钱包 · 每钱包 ≥$X · $Y/信号 · 偏离≤N¢ · 持有到结算)是这套系统的配方,
// 运营决定不再对外公开它。所以判据不是「页面不渲染」而是「序列化之后的字节
// 里没有这些值」:剥参数不能指望客户端替它保密,只改 UI 等于安全剧场,必须
// 在服务端做完。
//
// 带有效管理令牌的请求不走这个函数,直接拿全量(见 app/api/follow/route.ts)。
// 对其余请求者,2026-09-17 起 /api/follow 还会在这一步之后按 viewer 档位
// (resolveActor 解出的身份)追加一层历史深度裁剪(见本文件下方
// applyHistoryDepth)—— 剥参数这条规则与按身份裁剪历史是两回事,别混:
// 前者对所有非 admin 身份一视同仁,后者才随身份变化。

/**
 * 公开面保留的四个参数字段。
 *
 * 它们不是阈值,是档位的**身份**:source 决定这一档画在哪个信号族下
 * (app/follow/page.tsx 的 familyOf),reverse 决定要不要挂「反向对照」标签。
 * 一并剥掉会让页面把所有档全堆进同一族、并且认不出对照档 —— 那是功能损坏,
 * 不是信息收窄。两者都不泄露任何门槛数值。
 */
export type PublicParams = {
  source?: string;
  reverse?: boolean;
  phase?: string;
  pool?: string;
  /**
   * showParams=true 时其余参数字段原样透传,false 时这里一个键都没有。
   *
   * 索引签名是**诚实**而不是偷懒:这个函数的返回形状本来就随配置变,写死成
   * 「只有两个字段」会让类型在 showParams=true 这条分支上说谎。代价是丢了
   * 拼写检查 —— 可接受,因为这个对象是动态投影出来的,本来就没有静态形状。
   */
  [key: string]: unknown;
};

/** 投影只读这两个字段,其余原样透传 —— 故泛型只约束到这个最小面。 */
type StrategyLike = {
  name: string;
  params: Record<string, unknown>;
};

export type PublicFollowStrategy<T extends StrategyLike> = Omit<T, "params"> & {
  params: PublicParams;
};

/**
 * 剥参数:显式挑出要保留的键,而不是 delete 掉不要的。
 *
 * 白名单式投影在「以后有人给 params 加了新字段」时是安全默认 —— 新字段不会
 * 因为没人记得更新黑名单而悄悄流到公开面。这一点比写法简洁更重要。
 */
function stripParams(params: Record<string, unknown>): PublicParams {
  const out: PublicParams = {};
  if (typeof params.source === "string") out.source = params.source;
  if (typeof params.reverse === "boolean") out.reverse = params.reverse;
  // 第五批(设计 D3):phase / pool 同 source / reverse 一样是档位身份 ——
  // 档名「赛前巨鲸」「技能共识」本身已说明,不泄露任何门槛数值。
  if (typeof params.phase === "string") out.phase = params.phase;
  if (typeof params.pool === "string") out.pool = params.pool;
  return out;
}

/**
 * 过滤 + 剥离,返回新数组新对象(入参不动 —— 同一份视图还要喂给管理面)。
 *
 * 未露出的档**整条剔除**而不是只藏它的卡片:净值曲线、优势矩阵、仓位明细
 * 全都是从 strategies[] 派生的,源头拿掉才不会出现「卡片没了但曲线里还有
 * 它那条线」这种自相矛盾的页面。
 *
 * 影子档(拆单聚合 P23,params.shadow === true)不管白名单怎么配都整条剔除:它只做
 * 纸面记录,公开读数里没有它;带令牌的管理视图不走这个函数,照列。
 */
export function toPublicFollowStrategies<T extends StrategyLike>(
  strategies: T[],
  settings: FollowDisplaySettings,
): PublicFollowStrategy<T>[] {
  return strategies
    .filter((s) => s.params.shadow !== true)
    .filter((s) => isStrategyVisible(s.name, settings.visibleCodes))
    .map((s) => ({
      ...s,
      params: settings.showParams
        ? ({ ...s.params } as PublicParams)
        : stripParams(s.params),
    }));
}

type DepthLike = {
  open: unknown[];
  settled: { exit_ts: number | null }[];
};

/**
 * 历史深度投影(2026-09-17,设计 §5.6):按 viewer 档位裁剪仓位历史。
 *
 *   null → 不动(付费全量,返回同一引用,便于测试断言「真的没碰」)。
 *   0    → open 与 settled 皆空(匿名)。
 *   N    → settled 只留 exit_ts 在最近 N 天内的行;open 是当前状态,不是历史,
 *          保留。
 *
 * 这是**数据层**的裁剪,不是渲染开关:优势矩阵与仓位明细吃的就是这两个数组,
 * 只关渲染对登录用户是安全剧场。卡片与净值曲线读 metrics,不受影响。
 * 与 toPublicFollowStrategies 一样返回新数组新对象,入参不动。
 */
export function applyHistoryDepth<T extends DepthLike>(
  strategies: T[],
  historyDays: number | null,
  nowSec: number,
): T[] {
  if (historyDays === null) return strategies;
  if (historyDays <= 0) {
    return strategies.map((s) => ({ ...s, open: [], settled: [] }));
  }
  const floor = nowSec - historyDays * 86_400;
  return strategies.map((s) => ({
    ...s,
    settled: s.settled.filter((p) => p.exit_ts != null && p.exit_ts >= floor),
  }));
}
