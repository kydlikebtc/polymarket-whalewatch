import { resolveActor } from "../../../lib/actor";
import { openDb } from "../../../lib/db";
import { decayVerdict } from "../../../lib/decaySentinel";
import { withExitCounterfactual } from "../../../lib/exitCounterfactual";
import {
  DEFAULT_FOLLOW_DISPLAY,
  getFollowDisplaySettings,
  type FollowDisplaySettings,
} from "../../../lib/followDisplaySettings";
import {
  applyHistoryDepth,
  toPublicFollowStrategies,
} from "../../../lib/followPublicView";
import { getEventCategories, type EventTaxonomy } from "../../../lib/gamma";
import {
  effectiveTierFor,
  entitlementFor,
  viewerTier,
} from "../../../lib/planEntitlements";
import { getUser } from "../../../lib/users";
import {
  buildFollowView,
  type FollowPositionRow,
  type TaxonomyByCid,
} from "../../../lib/follow";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 展示面配置(lib/followDisplaySettings)在这条路由上有两个作用层次,别混:
//   · visibleCodes / showParams —— **在这里真剥离**(非 admin 请求;admin
//     走全量,与历史行为一致)。未露出的档整条不进响应,参数阈值一个键都
//     不下发 —— 阈值是配方,不能指望客户端替它保密,只改 UI 等于没藏。
//     2026-09-17 起,本路由已经不是"不管谁来问都返回同一份响应"的无鉴权
//     路由了:它仍不要求任何登录凭证就能访问,但会用 resolveActor 解出的
//     身份决定返回多少(见下方"对外投影"注释与 applyHistoryDepth) ——
//     "剥参数"与"按身份裁剪历史"是两条不同的投影规则,都在服务端做完。
//   · cards/curve/matrix/positions —— 只是**转发给前端的渲染开关**
//     (`display`),数据照给。因为优势矩阵与仓位明细吃的是同一份
//     open[]/settled[],按模块剥数据会互相打死(见 followDisplaySettings 顶注)。
//
// `display` 始终返回**真实配置值**,不随请求者变化 —— 它描述的是「这套部署
// 此刻对外展示什么」这一事实,只有一个真相源。管理令牌影响的只有上面那条
// 「剥不剥」,以及它自己的回执 `admin`。
//
// 这两个字段的分工要记牢(2026-09-14 管理预览那轮定的):
//   · `display` = 配置事实。管理预览页的横幅要靠它说「公众此刻看到的是什么」,
//     所以它绝不能被 admin 身份改写 —— 否则预览页会照着自己的视角报告别人
//     的视角,那正是预览最不该出的错。
//   · `admin`   = 这次响应是不是全量。前端据此决定预览门开不开(见
//     app/follow/previewMode.ts),而不是去猜「参数在不在里面」。

/** 渲染开关投影 —— 原样转发配置,不掺任何请求者身份。 */
function displayFlags(s: FollowDisplaySettings) {
  return {
    cards: s.cards,
    curve: s.curve,
    matrix: s.matrix,
    positions: s.positions,
    showParams: s.showParams,
  };
}

// One follow_strategies row as read for the view (params_json parsed in
// buildFollowView; enabled is 0/1; created_at feeds the fund profile — 成立/
// 运行时长/年化 的锚点,seed 时落库,理论上非空但类型对 NULL 宽容).
type StrategyRow = {
  id: number;
  name: string;
  enabled: number;
  params_json: string | null;
  created_at: number | null;
  retired_at: number | null;
};

// follow_positions row read for the view: exactly the FollowPositionRow columns
// PLUS event_slug + title — the route needs the slug to look up each position's
// event category, and the /follow board wants the human market title next to the
// outcome. PLUS the formation/markout attribution columns(P1 三段成本分解:
// formation_ts/formation_price 是共识形成时刻与彼时市价,markout_30m/2h 是形成后
// 30min/2h 的回填价;老仓位/取价失败为 null,前端逐行兜底)。这些额外列在传给
// buildFollowView 时结构无害(它只读 FollowPositionRow 字段),原样流入 open/settled
// 数组,客户端无需额外请求即可渲染延迟成本与 markout。
// PLUS asset(CLOB token id):持仓中列表「当前价」列需要它按 token 惰性取价
// (见 app/useCurrentPrices.ts),之前这条 SQL 没选它——不是这张表没有这一列
// (follow_positions 建表时就有 asset,写入侧 lib/follow.ts 一直在填),只是
// 之前的视图不需要它,选出来才第一次流到客户端。
type PositionRow = FollowPositionRow & {
  asset: string;
  event_slug: string;
  title: string;
  formation_ts: number | null;
  formation_price: number | null;
  markout_30m: number | null;
  markout_2h: number | null;
  // 执行层归因:开仓瞬间盘口快照模拟吃单。exec_price=模拟成交均价、
  // exec_best_ask=彼时最优卖价、exec_filled_usd=盘口能吃下的金额。老仓 null。
  exec_price: number | null;
  exec_best_ask: number | null;
  exec_filled_usd: number | null;
  // 容量标尺:开仓瞬间 +1¢/+3¢ 带内深度(USD)。metrics 聚合成中位数供卡片
  // 与详情面板展示;老仓 null。
  book_cap_1c: number | null;
  book_cap_3c: number | null;
};

// Read-only: strategies + their paper positions + per-strategy metrics. No live
// upstream fetch except the (cached, degradable) event-category enrichment.
export async function GET(req: Request) {
  // 响应随 x-admin-token 变化。force-dynamic 已让 Next 发 private/no-store
  // (中间缓存因此本来就不该存它),Vary 是把这件事**显式写进契约**:任何
  // 将来被塞到这条路由前面的缓存层,都不该把一份全量响应发给公众。
  // 2026-09-17 起响应还随会话 cookie 变(历史深度按档位裁剪),中间缓存不得跨身份复用。
  const headers = { Vary: "x-admin-token, cookie" };
  try {
    const db = openDb(process.env.DASH_DB ?? "data.sqlite");
    try {
      const strategies = db
        .prepare(
          "SELECT id, name, enabled, params_json, created_at, retired_at FROM follow_strategies ORDER BY id",
        )
        .all() as StrategyRow[];

      const positions = db
        .prepare(
          `SELECT id, strategy_id, condition_id, outcome, asset, title, event_slug, size_usd,
                  entry_price, smart_avg_price, shares, status, entry_ts,
                  exit_ts, exit_price, realized_pnl,
                  formation_ts, formation_price, markout_30m, markout_2h,
                  exec_price, exec_best_ask, exec_filled_usd, fee_usd,
                  book_cap_1c, book_cap_3c
             FROM follow_positions`,
        )
        .all() as PositionRow[];

      // Categories live in EVENT TAGS (getEventCategories → slug -> 税法
      // {一级, 二级})。A fetch/DB failure degrades to {} so every position
      // reads "未分类" — the strategy/position/metrics payload is the product;
      // category is enrichment and must not be able to fail the whole endpoint.
      const slugs = [
        ...new Set(positions.map((p) => p.event_slug).filter(Boolean)),
      ];
      let catBySlug: Record<string, EventTaxonomy> = {};
      try {
        catBySlug = await getEventCategories(db, slugs);
      } catch (e) {
        console.warn(
          "[/api/follow] getEventCategories failed, 全部按未分类降级:",
          e,
        );
      }
      const taxByCid: TaxonomyByCid = {};
      for (const p of positions) {
        taxByCid[p.condition_id] = catBySlug[p.event_slug] ?? null;
      }

      const view = buildFollowView(strategies, positions, taxByCid);
      // 反事实退出摘要:bulk 读已回填的模拟结果附到每档视图上。任何失败只
      // 降级为"无摘要"(面板省略该块),绝不拖垮整个接口。
      let out = view.strategies;
      try {
        out = withExitCounterfactual(db, out);
      } catch (e) {
        console.warn("[/api/follow] exitCounterfactual 附加失败,降级省略:", e);
      }
      // 衰变哨兵:同款降级纪律 —— 序贯监控挂不上就整块省略,主 payload 不陪葬。
      try {
        const byStrategy = new Map<number, PositionRow[]>();
        for (const p of positions) {
          const arr = byStrategy.get(p.strategy_id) ?? [];
          arr.push(p);
          byStrategy.set(p.strategy_id, arr);
        }
        out = out.map((v) => ({
          ...v,
          decay: decayVerdict(byStrategy.get(v.id) ?? []),
        }));
      } catch (e) {
        console.warn("[/api/follow] 衰变哨兵现算失败,降级省略:", e);
      }
      // 对外投影(2026-09-14 展示面可配置 + 2026-09-17 历史深度):
      //   admin(管理令牌)→ 全量,与从前一致;
      //   其余 → 先按白名单过滤档位、剥参数阈值,再按 viewer 档位裁剪仓位
      //          历史(匿名 0 天、免费 30 天、付费全量,出厂值见
      //          lib/planEntitlements)。
      // resolveActor 在非公开部署恒回 admin —— 本地开发看到的一直是全量。
      const nowSec = Math.floor(Date.now() / 1000);
      const settings = getFollowDisplaySettings(db);
      const actor = resolveActor(req, db, nowSec);
      // tier 过 effectiveTierFor(2026-09-17 最终评审 F1),不直接用
      // actor.plan:resolveActor 给的 Actor 只带 plan,不带 planUntil ——
      // 到期扫描一旦没跑起来,plan 会继续显示 paid/dev,匿名/admin 分支不
      // 受影响(它们没有到期这回事)。用户分支补查一次用户行,fail closed
      // 到 free 的历史深度 —— 用户在两次查询之间被删的极端情况同样按 free。
      const tier =
        actor?.kind === "user"
          ? effectiveTierFor(
              getUser(db, actor.userId) ?? {
                plan: "free" as const,
                planUntil: null,
              },
              nowSec,
            )
          : viewerTier(actor);
      const admin = tier === "admin";
      const historyDays = admin ? null : entitlementFor(db, tier).historyDays;
      const payload = admin
        ? out
        : applyHistoryDepth(
            toPublicFollowStrategies(out, settings),
            historyDays,
            nowSec,
          );
      return Response.json(
        {
          strategies: payload,
          display: displayFlags(settings),
          // 服务端给的事实,不是前端的猜测:true ⟺ strategies 是未经投影的
          // 全量(全档 + 完整 params)。管理预览的门只认它。
          admin,
          // 这一屏是按谁的档位投影的。depthLimited=true 时页面不渲染优势矩阵
          // 与仓位明细(半份数据算出的统计是错的),改给升级提示。
          viewer: { tier, historyDays, depthLimited: historyDays !== null },
        },
        { headers },
      );
    } finally {
      db.close();
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("[/api/follow] failed:", message);
    // Degrade to HTTP 200 + { strategies: [], error } like every other read-only
    // route (consensus/accumulation): the page reads the body's error field and
    // renders a graceful callout instead of a hard fetch rejection on a 500.
    // display 给默认值:库都打不开就读不到配置,而此时页面要渲染的是错误
    // 提示,给一份「四块全开」的默认不会泄露任何东西(strategies 是空的)。
    return Response.json(
      {
        strategies: [],
        error: message,
        display: displayFlags(DEFAULT_FOLLOW_DISPLAY),
        // 库都打不开就无从判定身份,一律按非全量报 —— 预览门宁可关着,
        // 也不要在一份空 payload 上说「这是全量」。
        admin: false,
      },
      { headers },
    );
  }
}
