import { Dashboard } from "./home/Dashboard";

// 首页:仪表盘(app/home/Dashboard.tsx;Coinglass 方向第二期,2026-11-10)。
//
// 在这之前首页是大单扫描器,筛选条件写在 `/` 的查询串里。扫描器搬到了 /trades(大单流):
// 带着它的参数来的老链接(收藏过的、TG 消息里发过的)转到 /trades,参数原样带上,打开的
// 还是同一张表。不带这些参数的 `/` 是仪表盘。
//
// 跳转不在这里发:这个页面被 app/loading.tsx 包着流式渲染,在这里 redirect() 只发得出
// 一秒后才跳的 meta refresh。它在 proxy.ts 里,规则在 ./home/legacyScanLink(有测试)。
export default function HomePage() {
  return <Dashboard />;
}
