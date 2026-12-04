import { z } from "zod";
import { checkWriteAccess, guardExpensive } from "../../../../lib/apiGuard";
import { openDb } from "../../../../lib/db";
import {
  DEFAULT_FOLLOW_DISPLAY,
  getFollowDisplaySettings,
  setFollowDisplaySettings,
  strategyKey,
} from "../../../../lib/followDisplaySettings";
import { isShadowParams } from "../../../../lib/shadowStrategy";
import { strategyCode } from "../../../../lib/strategyCodes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// /manage 的「策略中心(展示)」区块数据接口。全部动作走 ADMIN_TOKEN,与其它
// admin 路由同一姿态。
//
// 职责边界刻意划在「配置」这一侧:本路由只管开关与逐档露出白名单,**不返回
// 任何战绩数据**。管理页要看的全量净值/胜率/仓位,直接带令牌打 /api/follow
// (那条路由对 admin 返全量)—— 不在这里把同一份聚合再实现一遍,那会立刻
// 产生两个会漂移的真相源。
//
// 这里返回的 strategies[] 只是**点名用的清单**:档名 + 冻结档位码 + 当前是否
// 露出。运营勾选时提交的是 key(code,手工档回退档名),不是自增 id —— id 跨
// 部署不稳定,拿它当白名单会在换一台部署时静默指向另一档。

const Body = z.object({
  cards: z.boolean(),
  curve: z.boolean(),
  matrix: z.boolean(),
  positions: z.boolean(),
  showParams: z.boolean(),
  // null = 全档露出;[] = 一档都不露出。两者含义不同,都必须能提交。
  visibleCodes: z.array(z.string()).nullable(),
});

const LIMITS = { perIp: 60, global: 120 };

function openDash() {
  return openDb(process.env.DASH_DB ?? "data.sqlite");
}

type StrategyRow = {
  name: string;
  enabled: number;
  params_json: string | null;
};

/**
 * 档位清单:档名 · 冻结档位码 · 白名单键 · 当前是否露出。
 *
 * 影子档(拆单聚合 P23)不在这张清单里:公开页不管白名单怎么配都不列它
 * (lib/followPublicView),列出来让运营勾选,勾了也露不出来。
 */
function listStrategies(
  db: ReturnType<typeof openDash>,
  visibleCodes: string[] | null,
) {
  const rows = (
    db
      .prepare(
        "SELECT name, enabled, params_json FROM follow_strategies ORDER BY id",
      )
      .all() as StrategyRow[]
  ).filter((r) => !isShadowParams(r.params_json));
  return rows.map((r) => ({
    name: r.name,
    // null 是诚实的:运营手工建的档没有对外码(见 lib/strategyCodes)。
    // UI 据此提示「该档只能按档名点名」。
    code: strategyCode(r.name),
    key: strategyKey(r.name),
    enabled: r.enabled === 1,
    visible: visibleCodes == null || visibleCodes.includes(strategyKey(r.name)),
  }));
}

export async function GET(req: Request) {
  const access = checkWriteAccess(req);
  if (!access.ok) {
    return Response.json({ error: access.error }, { status: access.status });
  }
  const limited = guardExpensive(req, "admin-follow-display", LIMITS, {});
  if (limited) return limited;
  const db = openDash();
  try {
    const settings = getFollowDisplaySettings(db);
    return Response.json({
      settings,
      defaults: DEFAULT_FOLLOW_DISPLAY,
      strategies: listStrategies(db, settings.visibleCodes),
    });
  } finally {
    db.close();
  }
}

export async function POST(req: Request) {
  const access = checkWriteAccess(req);
  if (!access.ok) {
    return Response.json({ error: access.error }, { status: access.status });
  }
  const limited = guardExpensive(req, "admin-follow-display", LIMITS, {});
  if (limited) return limited;
  let body: z.infer<typeof Body>;
  try {
    body = Body.parse(await req.json());
  } catch {
    return Response.json({ error: "invalid body" }, { status: 400 });
  }
  const db = openDash();
  try {
    // setFollowDisplaySettings 自己会归一化白名单(去空白/去重/丢非串)——
    // 这里不重复一遍规则,回读结果告诉 UI 实际生效的是什么。
    setFollowDisplaySettings(db, body);
    const settings = getFollowDisplaySettings(db);
    return Response.json({
      settings,
      strategies: listStrategies(db, settings.visibleCodes),
    });
  } finally {
    db.close();
  }
}
