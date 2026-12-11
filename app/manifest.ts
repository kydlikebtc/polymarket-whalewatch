import type { MetadataRoute } from "next";
import { PWA_COLORS } from "../lib/pwa";

// 网页应用清单(下一轮脑暴 W14):手机上「加到主屏幕」以后像一个应用一样打开,iPhone 上浏览器推送也要
// 先加到主屏幕才能开。Next 把它给成 /manifest.webmanifest,并在每页加 <link rel="manifest">。
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "WhaleWatch",
    short_name: "WhaleWatch",
    description: "Polymarket whale trades and smart-money monitor",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: PWA_COLORS.background,
    theme_color: PWA_COLORS.ink,
    icons: [
      {
        src: "/api/pwa-icon?size=192",
        sizes: "192x192",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/api/pwa-icon?size=512",
        sizes: "512x512",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/api/pwa-icon?size=512",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
  };
}
