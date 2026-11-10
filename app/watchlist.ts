"use client";

import { useCallback, useEffect, useState } from "react";

// 自选市场(Coinglass 方向第二期)。只存在访客自己的浏览器里(localStorage),不登录、
// 不上传、不进任何服务端表。它只管「总表里先看哪些行」;要收到通知,用的是 /me 里的
// 个人规则(WatchButton),两件事互不相干。

export const WATCH_KEY = "ww.watch.markets";
/** 最多记这么多个,免得一个坏脚本把 localStorage 写满。 */
export const WATCH_MAX = 500;

const CID_RE = /^0x[0-9a-f]{64}$/;

/** 读本机存的自选:坏的、不是市场 id 的一律丢掉,去重,保持先后。 */
export function parseWatch(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const v = JSON.parse(raw) as unknown;
    if (!Array.isArray(v)) return [];
    const out: string[] = [];
    const seen = new Set<string>();
    for (const x of v) {
      if (typeof x !== "string") continue;
      const cid = x.toLowerCase();
      if (!CID_RE.test(cid) || seen.has(cid)) continue;
      seen.add(cid);
      out.push(cid);
      if (out.length >= WATCH_MAX) break;
    }
    return out;
  } catch {
    return [];
  }
}

/** 加星或去星;满了就挤掉最早加的那个。 */
export function toggleWatch(list: readonly string[], cid: string): string[] {
  const id = cid.toLowerCase();
  if (!CID_RE.test(id)) return [...list];
  if (list.includes(id)) return list.filter((x) => x !== id);
  const next = [...list, id];
  return next.length > WATCH_MAX ? next.slice(next.length - WATCH_MAX) : next;
}

/**
 * 自选市场。首帧是空的(服务端渲染没有 localStorage),挂载后读本机;别的标签页改了
 * 也跟着变。ready 之前不要把「只看自选」的空结果当成「没有自选」。
 */
export function useWatchlist(): {
  ready: boolean;
  list: string[];
  has: (cid: string) => boolean;
  toggle: (cid: string) => void;
} {
  const [ready, setReady] = useState(false);
  const [list, setList] = useState<string[]>([]);

  useEffect(() => {
    const read = (): void => {
      try {
        setList(parseWatch(localStorage.getItem(WATCH_KEY)));
      } catch {
        // localStorage 不可用(隐私模式等):这一次访问里照常能加星,只是不记住。
      }
    };
    read();
    setReady(true);
    const onStorage = (e: StorageEvent): void => {
      if (e.key === WATCH_KEY || e.key === null) read();
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const toggle = useCallback((cid: string) => {
    setList((prev) => {
      const next = toggleWatch(prev, cid);
      try {
        localStorage.setItem(WATCH_KEY, JSON.stringify(next));
      } catch {
        // 存不下就只在这一次访问里生效
      }
      return next;
    });
  }, []);

  const has = useCallback((cid: string) => list.includes(cid), [list]);

  return { ready, list, has, toggle };
}
