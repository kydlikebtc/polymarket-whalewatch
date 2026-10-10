import LoginView from "./LoginView";
import { getDiscordOAuthStatus } from "../../lib/discordOAuth";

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
// 不存在。结果是线上该值恒为空串，登录页上的按钮**全部无声消失**。
// (2026-09-15 上线后实测到，本地没发现是因为 dev 会读 .env.local。)
//
// 那次事故最难受的不是按钮没了，是**没有任何提示说明为什么**。所以
// LoginView 现在在 botUsername 为空时明说「未配置 TELEGRAM_BOT_USERNAME」，
// 而不是少画一个按钮 —— 2026-09-16 移除 Login Widget 后这条路径成了唯一
// 入口，静默失败会让整页变成一张没有出口的白卡。
//
// 服务端读还有个附带好处：换一只 bot 只要改 .env 重启，不必重建镜像。
export default function LoginPage() {
  return (
    <LoginView botUsername={process.env.TELEGRAM_BOT_USERNAME?.trim() ?? ""} discordConfigured={getDiscordOAuthStatus().configured} />
  );
}
