import {
  guardExpensive,
  type EnvLike,
  type ExpensiveLimits,
} from "./apiGuard";
import { keyAllows } from "./apiKeys";
import type { DB } from "./db";
import { checkFeedAccess, type FeedAccess } from "./feedAuth";

// 对外契约里 2026-11-03 新增的带 key 端点(持仓榜、组合单雷达、大赢家、市场卡的
// 三个子段、钱包卡)共用的一道门。设计见 docs/signals-api.md「v5 增量」。
//
// 四步,顺序就是语义:
//   1. 鉴权 —— 与 /api/signals 同一个 checkFeedAccess,401/403 的响应体同为
//      `{error}`,订阅方不必为新端点准备第二套鉴权处理;
//   2. 范围 —— 只有按需查询类(会现打上游)要范围:market 或 wallet。零上游的
//      读物不受范围约束,与 §4「视图字段不受范围约束」同一条纪律;
//   3. tier —— 新端点一律 realtime 专属。它们都是**此刻的快照**(每小时一张的
//      持仓、每分钟收的组合单、现查的持有人/结算/曲线/盈亏),汇总只看最新那份,
//      回不到 30 分钟前。延迟档的承诺是「整份数据以 now − 30 分钟为基准」,做不到
//      就不给,而不是给一份实时的、名义上叫延迟的数据;
//   4. 限流 —— 只给会打上游的端点。按 key 计主体预算,全站上限与站内同一条路由
//      **共用同一个桶**:上游配额本来就是同一份,分两个桶只是把同一个天花板切成
//      两半(与 lib/marketCardService 文件头同一条理由)。超限回 429 + Retry-After,
//      与市场深度卡的背压语义一致。

export type ContractAccess = Extract<FeedAccess, { ok: true }>;

export type ContractGate =
  | { ok: true; access: ContractAccess }
  | { ok: false; response: Response };

/** 429 时给的退避建议:限流窗口是 1 分钟。 */
export const CONTRACT_RETRY_AFTER_SEC = 60;

export interface ContractGateOpts {
  /** 端点的中文名,写进 403 的说明里(「持仓榜」「钱包卡」)。 */
  what: string;
  /** 需要的能力范围;零上游的读物不传。 */
  scope?: "market" | "wallet";
  /**
   * 会打上游的端点才传。`route` 填站内同一条路由在 guardExpensive 里的名字,
   * 两边就共用全站上限;`limits.perIp` 在这里是**每把 key** 的每分钟预算。
   */
  rateLimit?: { route: string; limits: ExpensiveLimits };
}

export function gateContract(
  req: Request,
  db: DB,
  opts: ContractGateOpts,
  env: EnvLike = process.env,
): ContractGate {
  const access = checkFeedAccess(req, db, env);
  if (!access.ok) {
    return {
      ok: false,
      response: Response.json(
        { error: access.error },
        { status: access.status },
      ),
    };
  }
  if (opts.scope && !keyAllows(access.busTypes, opts.scope)) {
    return {
      ok: false,
      response: Response.json(
        { error: `scope '${opts.scope}' not granted for this key` },
        { status: 403 },
      ),
    };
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
