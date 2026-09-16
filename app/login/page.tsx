import LoginView from "./LoginView";

// Node runtime + 动态渲染：bot 用户名在**运行时**读，不能被预渲染进静态产物。
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 登录页的服务端壳。
//
// 它存在的唯一理由是**把 bot 用户名从运行时环境读出来**再交给客户端组件。
//
// ⚠️ 不要改回 `process.env.NEXT_PUBLIC_TELEGRAM_BOT_USERNAME`：
// `NEXT_PUBLIC_*` 是 **构建时** 内联进客户端 bundle 的，而本项目的 env 全部
// 走 docker-compose 的 `env_file: .env` —— 那是**运行时**注入，构建时根本
// 不存在。结果是线上该值恒为空串：Login Widget 不渲染、深链按钮也不渲染，
// 登录页只剩一句「去 Telegram 发 /login」的提示。
// (2026-09-15 上线后实测到，本地没发现是因为 dev 会读 .env.local。)
//
// 服务端读还有个附带好处：换一只 bot 只要改 .env 重启，不必重建镜像。
export default function LoginPage() {
  return (
    <LoginView botUsername={process.env.TELEGRAM_BOT_USERNAME?.trim() ?? ""} />
  );
}
