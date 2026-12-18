import {
  guardExpensive,
  isPublicDeployment,
  type EnvLike,
  type ExpensiveLimits,
} from "./apiGuard";
import { apiKeyOwnerPlan, keyAllows } from "./apiKeys";
import { planForbidden, type PlanCapability } from "./apiPlanGate";
import { DATA_RATE, type DataPlan } from "./dataApiRules";
import type { DB } from "./db";
import { checkFeedAccess, feedDenied, type FeedAccess } from "./feedAuth";

// 对外契约里 2026-11-03 新增的带 key 端点(持仓榜、组合单雷达、大赢家、市场卡的
// 三个子段、钱包卡)共用的一道门。设计见 docs/signals-api.md「v5 增量」。
//
// 四步,顺序就是语义:
//   1. 鉴权 —— 与 /api/signals 同一个 checkFeedAccess,401/403 的响应体同为
//      `{error}`,订阅方不必为新端点准备第二套鉴权处理;
//   2. 范围 —— 只有按需查询类(会现打上游)要范围:market 或 wallet。零上游的
//      读物不受范围约束,与 §4「视图字段不受范围约束」同一条纪律。合单状态查询
//      (§25)例外,要 large:合单和大额成交是同一类事实,和 bus[]、webhook 里的合单
//      事件同一道范围边界,没有 large 的 key 哪条路径都看不到合单;
//   3. tier —— 新端点一律 realtime 专属。它们都是**此刻的快照**(每小时一张的
//      持仓、每分钟收的组合单、现查的持有人/结算/曲线/盈亏),汇总只看最新那份,
//      回不到 30 分钟前。延迟档的承诺是「整份数据以 now − 30 分钟为基准」,做不到
//      就不给,而不是给一份实时的、名义上叫延迟的数据;
//   4. 限流 —— 只给会打上游的端点。按 key 计主体预算,全站上限与站内同一条路由
//      **共用同一个桶**:上游配额本来就是同一份,分两个桶只是把同一个天花板切成
//      两半(与 lib/marketCardService 文件头同一条理由)。超限回 429 + Retry-After,
//      与市场深度卡的背压语义一致。合单状态查询零上游,也按 key 限流(全站不设
//      上限,lib/orders/apiRules.ts):翻页和逐张查明细是订阅方程序里的循环,写错了
//      会一直打。

export type ContractAccess = Extract<FeedAccess, { ok: true }>;

export type ContractGate =
  | { ok: true; access: ContractAccess }
  | { ok: false; response: Response };

/** 429 时给的退避建议:限流窗口是 1 分钟。 */
export const CONTRACT_RETRY_AFTER_SEC = 60;

export interface ContractGateOpts {
  /** 端点的中文名,写进 403 的说明里(「持仓榜」「钱包卡」)。 */
  what: string;
  /** 需要的能力范围;零上游的读物不传(合单状态查询要 large)。 */
  scope?: "market" | "wallet" | "large";
  /**
   * 会打上游的端点才传。`route` 填站内同一条路由在 guardExpensive 里的名字,
   * 两边就共用全站上限;`limits.perIp` 在这里是**每把 key** 的每分钟预算。
   */
  rateLimit?: { route: string; limits: ExpensiveLimits };
  /**
   * 套餐里要哪项能力(Y30 / T22):实时流要 stream,钱包情报要 walletIntel。只对有套餐的
   * key 生效;老 key 不看(老 key 的实时流照旧只看 realtime)。
   */
  capability?: PlanCapability;
}

export function gateContract(
  req: Request,
  db: DB,
  opts: ContractGateOpts,
  env: EnvLike = process.env,
): ContractGate {
  const access = checkFeedAccess(req, db, env);
  if (!access.ok) return { ok: false, response: feedDenied(access) };
  if (opts.scope && !keyAllows(access.busTypes, opts.scope)) {
    return {
      ok: false,
      response: Response.json(
        { error: `scope '${opts.scope}' not granted for this key` },
        { status: 403 },
      ),
    };
  }
  if (access.apiPlan) {
    // 有套餐的 key(T22):403 正文写明套餐和最低要哪个套餐。
    if (access.tier !== "realtime") {
      return {
        ok: false,
        response: opts.capability
          ? planForbidden(
              db,
              access.apiPlan,
              ["realtimeSignals", opts.capability],
              opts.what,
            )
          : planForbidden(db, access.apiPlan, "realtimeSignals"),
      };
    }
    if (opts.capability && !access.apiPlan.plan[opts.capability]) {
      return {
        ok: false,
        response: planForbidden(db, access.apiPlan, opts.capability, opts.what),
      };
    }
  }
  if (access.tier !== "realtime") {
    return {
      ok: false,
      response: Response.json(
        { error: `${opts.what} requires the realtime tier` },
        { status: 403 },
      ),
    };
  }
  if (opts.rateLimit) {
    const { route, limits } = opts.rateLimit;
    // 主体是 key 本身,不是 IP:订阅方的后端往往一台机器代很多用户,按 IP 计会
    // 把它和同网段的匿名访客挤进一个桶。env 令牌(SIGNAL_FEED_TOKEN)没有行号,
    // 全体共用一个主体。
    const subject = {
      key: access.keyId != null ? `apikey:${access.keyId}` : "feed-token",
      limit: limits.perIp,
    };
    const limited = guardExpensive(req, route, limits, {}, env, subject);
    if (limited) {
      return {
        ok: false,
        response: Response.json(
          { error: "rate limited — retry after the Retry-After seconds" },
          {
            status: 429,
            headers: { "retry-after": String(CONTRACT_RETRY_AFTER_SEC) },
          },
        ),
      };
    }
  }
  return { ok: true, access };
}

/** 地址与市场 id 的格式闸(与站内路由同一套正则)。 */
export const CONDITION_ID_RE = /^0x[0-9a-fA-F]{64}$/;
export const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;

// ---------------------------------------------------------------- 数据接口(§23)
//
// 数据接口(2026-11-12,Coinglass 方向第四期 G30)是另一种门:key 可带可不带。
//   1. 不带 key 是免费档(免费账户本来就不发 key),按 IP 限流,和公开端点一样;
//   2. 带了 key 就要对:对不上(错的、吊销了的、主人会员到期了的)回 401,不悄悄降成
//      免费档 —— 订阅方以为拿到的是 90 天小时线、其实是 7 天日线,比报错更难查;
//   3. 对上了的 key 按主人此刻的会员档给历史深度(apiKeyOwnerPlan,到期感知),按 key
//      限流;env 令牌(SIGNAL_FEED_TOKEN)和本地开发是 dev 档;
//   4. 不看范围、不分 realtime / delayed:这些是网站上本来就公开的行情读数,延迟档要护着
//      的是信号。
// 限流放在参数校验之后(lib/dataApiRules 的 DATA_RATE):不带 key 和带 key 的各有一个
// 全站上限,一群匿名访客用完了自己的上限,挤不掉付费的 key。

export interface DataCaller {
  plan: DataPlan;
  /** api_keys 的行号;不带 key、env 令牌和本地开发是 null。 */
  keyId: number | null;
  /** 带了 key(含 env 令牌):按 key 限流,走 key 的那个全站上限。 */
  keyed: boolean;
}

export type DataGate =
  | { ok: true; caller: DataCaller }
  | { ok: false; response: Response };

/** 带了 key 却对不上时的说明。 */
export const DATA_BAD_KEY_ERROR =
  "API key 无效、已吊销或会员已到期（x-feed-token 或 Bearer）；不带 key 按免费档给（日线、近 7 天）";

export function gateData(
  req: Request,
  db: DB,
  env: EnvLike = process.env,
  nowSec: number = Math.floor(Date.now() / 1000),
): DataGate {
  if (!isPublicDeployment(env)) {
    return { ok: true, caller: { plan: "dev", keyId: null, keyed: false } };
  }
  const provided = (
    req.headers.get("x-feed-token") ??
    (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "")
  ).trim();
  if (!provided) {
    return { ok: true, caller: { plan: "free", keyId: null, keyed: false } };
  }
  const bad: DataGate = {
    ok: false,
    response: Response.json({ error: DATA_BAD_KEY_ERROR }, { status: 401 }),
  };
  const access = checkFeedAccess(req, db, env, nowSec);
  // 套餐总桶满了(T22):回套餐的 429,不能说成 key 不对。
  if (!access.ok)
    return access.response ? { ok: false, response: feedDenied(access) } : bad;
  if (access.keyId == null) {
    return { ok: true, caller: { plan: "dev", keyId: null, keyed: true } };
  }
  // 有套餐的 key 按套餐给历史深度;老 key 照旧按主人的会员档。
  if (access.apiPlan) {
    return {
      ok: true,
      caller: {
        plan: access.apiPlan.plan.dataDepth,
        keyId: access.keyId,
        keyed: true,
      },
    };
  }
  const plan = apiKeyOwnerPlan(db, access.keyId, nowSec);
  if (plan == null) return bad;
  return { ok: true, caller: { plan, keyId: access.keyId, keyed: true } };
}

/** 数据接口的限流:超了回 429 + Retry-After,没超是 null。本地开发不限。 */
export function limitData(
  req: Request,
  caller: DataCaller,
  env: EnvLike = process.env,
): Response | null {
  const rate = caller.keyed ? DATA_RATE.key : DATA_RATE.anon;
  const subject = caller.keyed
    ? {
        key: caller.keyId != null ? `apikey:${caller.keyId}` : "feed-token",
        limit: rate.perSubject,
      }
    : undefined;
  const limited = guardExpensive(
    req,
    rate.route,
    { perIp: rate.perSubject, global: rate.global },
    {},
    env,
    subject,
  );
  if (!limited) return null;
  return Response.json(
    { error: "rate limited — retry after the Retry-After seconds" },
    {
      status: 429,
      headers: { "retry-after": String(CONTRACT_RETRY_AFTER_SEC) },
    },
  );
}
