// 策略中心的「管理预览」模式(2026-09-14)。
//
// 用途:运营在 /manage 收窄了展示面之后,需要一个**所见即所得**的地方确认
// 自己藏了什么 —— 管理页那张表是摘要(档位/参数/四个读数),回答不了「前台
// 那四块原样长什么样」。于是给 /follow 加一条 `?preview=admin`:带管理令牌
// 时忽略所有展示开关、显示全档与完整参数。
//
// ⚠️ URL 参数**不是**权限。服务端只认 `x-admin-token` 头(见
// app/api/follow/route.ts),这个参数唯一的作用是让前端决定「要不要把
// localStorage 里的管理令牌发出去」。手改 URL 的访客一个字节的额外信息
// 都拿不到。
//
// ⚠️ 令牌不生效时**明确拒绝,不静默降级**(2026-09-14 用户定向):早先的
// 设计是退回公开视图照常渲染,但那样运营分不清「我在看预览」和「我在看
// 公众视角」—— 一个用来核对"藏对了没有"的页面,最不能让人误读的就是
// 它此刻站在谁的视角。这与 /manage 探针失败一律锁死是同一条纪律。

export type DisplayFlags = {
  cards: boolean;
  curve: boolean;
  matrix: boolean;
  positions: boolean;
  showParams: boolean;
};

/**
 * 旧响应(没有 display 字段)的兜底:四块照画保持既有观感,参数不画。
 *
 * 兜底绝不能比配置更宽松 —— 一次响应降级就把刚藏起来的阈值又画出来,
 * 是这里最糟的失效方式。
 */
export const DISPLAY_FALLBACK: DisplayFlags = {
  cards: true,
  curve: true,
  matrix: true,
  positions: true,
  showParams: false,
};

const PREVIEW_QUERY = "preview";
const PREVIEW_VALUE = "admin";

/** 预览入口的 URL(管理页那枚按钮用)。 */
export const PREVIEW_HREF = `/follow?${PREVIEW_QUERY}=${PREVIEW_VALUE}`;

/**
 * 只认 `?preview=admin` 这一个精确值(大小写敏感)。
 *
 * 不接受 `?preview=1` / `true` / `Admin` 之类的近似写法:这个开关改变的是
 * 「页面要不要把管理令牌发出去」,判据越窄越好,不给「猜对了就进」留余地。
 */
export function isPreviewRequested(search: string): boolean {
  try {
    return new URLSearchParams(search).get(PREVIEW_QUERY) === PREVIEW_VALUE;
  } catch {
    // 手工拼坏的 query 不该让整页崩 —— 当成没请求预览。
    return false;
  }
}

/**
 * 预览门的三态。
 *
 *  · `off`     —— 没请求预览,这是给公众的普通页面。
 *  · `granted` —— 请求了预览,且服务端确认这次响应是全量。
 *  · `denied`  —— 请求了预览,但服务端没认这把令牌(没验证过 / 过期 / 改错)。
 *                 此时页面**不渲染任何策略内容**,只给一道门和去 /manage 的
 *                 出口 —— 而不是退回公开视图装作没事。
 */
export type PreviewGate = "off" | "granted" | "denied";

export function previewGate(preview: boolean, admin: boolean): PreviewGate {
  if (!preview) return "off";
  return admin ? "granted" : "denied";
}

/**
 * 实际渲染用的展示开关。
 *
 * @param configured 服务端下发的**真实配置**(`display`)——它永远描述「这套
 *   部署此刻对外展示什么」,不随请求者变化,预览横幅要靠它说真话。
 * @param gate       预览门的状态。
 *
 * 只有 `granted` 才放开。两个前置条件缺一不可,理由各不相同:
 *  · 没拿到全量就放开 → 页面会去画一份根本不存在的数据(参数已被剥,
 *    门槛条会渲染成一排空值);
 *  · 没显式请求就放开 → 开发态 checkWriteAccess 恒放行,本地每次访问都会
 *    看到全量,于是「参数到底藏没藏住」在本地永远验不出来,还会让人误以为
 *    改动没生效。判据必须是「显式请求」而不是「恰好拿到了全量」。
 */
export function effectiveDisplay(
  configured: DisplayFlags,
  gate: PreviewGate,
): DisplayFlags {
  if (gate !== "granted") return configured;
  return {
    cards: true,
    curve: true,
    matrix: true,
    positions: true,
    showParams: true,
  };
}
