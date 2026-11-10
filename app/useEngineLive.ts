"use client";

import { useEffect, useState } from "react";
import {
  LIVE_POLL_MS,
  scanningFromHealth,
  type LiveEvidence,
} from "./engineLive";

// 顶栏小圆点的证据:每分钟读一次公开的 /api/health,记下「扫描循环是不是在按时
// 跑」和读到的时刻。状态怎么判在 engineLive.ts(纯函数,有测试),这里只管取数。
//
// - 标签页在后台时不读(没人在看,省掉这些请求);回到前台立刻补读一次。
// - 读不到(断网、服务重启中)不改旧证据:旧证据自己会过期,过期后圆点变灰。
//   不能把「读不到」当成「滞后」—— 那是访客自己的网络问题,不是引擎的。
// - 接口本身很轻:一次 SQLite 点查心跳表,不碰上游。
export function useEngineLive(): LiveEvidence | null {
  const [evidence, setEvidence] = useState<LiveEvidence | null>(null);
  useEffect(() => {
    let stopped = false;
    const check = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const res = await fetch("/api/health", { cache: "no-store" });
        const body: unknown = await res.json();
        if (!stopped) {
          setEvidence({
            scanning: scanningFromHealth(body),
            atMs: Date.now(),
          });
        }
      } catch {
        // 留着旧证据,等它过期。
      }
    };
    void check();
    const id = setInterval(() => void check(), LIVE_POLL_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible") void check();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopped = true;
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);
  return evidence;
}
