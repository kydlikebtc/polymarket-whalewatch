import { ImageResponse } from "next/og";
import { PWA_COLORS } from "../../../lib/pwa";

// 加到主屏幕(PWA)和浏览器推送通知用的图标(下一轮脑暴 W14)。镜像里不带 public/,所以现画:
// 深蓝底、白字「WW」、一道绿色的浪。整幅铺满,字在中间六成以内,当 maskable 图标裁成圆也不缺。
// 只认几种尺寸,别的回 192。

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SIZES = [96, 192, 512] as const;

export function GET(req: Request): Response {
  const asked = Number(new URL(req.url).searchParams.get("size"));
  const size = (SIZES as readonly number[]).includes(asked) ? asked : 192;
  const res = new ImageResponse(
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        background: PWA_COLORS.ink,
      }}
    >
      <div
        style={{
          color: PWA_COLORS.text,
          fontSize: Math.round(size * 0.34),
          fontWeight: 700,
          letterSpacing: -Math.round(size * 0.02),
          lineHeight: 1,
        }}
      >
        WW
      </div>
      <div
        style={{
          marginTop: Math.round(size * 0.06),
          width: Math.round(size * 0.42),
          height: Math.max(2, Math.round(size * 0.05)),
          borderRadius: size,
          background: PWA_COLORS.accent,
        }}
      />
    </div>,
    { width: size, height: size },
  );
  res.headers.set("cache-control", "public, max-age=86400");
  return res;
}
