// 刷新控件的状态判定 —— 纯函数,RefreshControl(app/ui.tsx)消费。
//
// 2026-10-30 UI 评审前,「刷新」在各页有三种长相、三套文案:扫描页是开关 +
// 蓝底主按钮、时间在左;策略中心是主按钮 + 复选框、时间在右;涨跌模拟单叫
// 「刷新数据 / 每 30 秒自动刷新 / 更新于」。统一成一个组件之后,「现在这页的
// 数是不是新的」由状态点一处回答:
//   live    绿点 —— 有数据、自动刷新开着、上一次没失败
//   paused  灰点 —— 有数据、自动刷新关着(数字停在那一刻)
//   loading 蓝点脉动 —— 正在拉
//   failed  红点 —— 上一次拉取失败(页上若还有数,是旧的)
//   idle    灰点 —— 还一次都没拉成功过
// 判定顺序即优先级:正在拉 > 失败 > 有没有数据 > 自动刷新开没开。

export type RefreshState = "live" | "paused" | "loading" | "failed" | "idle";

export function refreshState(args: {
  loading: boolean;
  failed: boolean;
  hasData: boolean;
  auto: boolean;
}): RefreshState {
  const { loading, failed, hasData, auto } = args;
  if (loading) return "loading";
  if (failed) return "failed";
  if (!hasData) return "idle";
  return auto ? "live" : "paused";
}
