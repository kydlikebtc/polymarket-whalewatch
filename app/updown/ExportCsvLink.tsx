"use client";

import { useRef, useState } from "react";
import { useLang } from "../i18n";

/**
 * 详情弹窗「轮明细」标题条右侧的「导出 CSV」(/api/updown/cycles.csv)。一律 fetch → blob 存文件,
 * 从不让浏览器直接导航到导出地址:429(限流)/ 404(未公开)/ 500 的响应就不会顶掉 /updown 页面,
 * 失败时按钮旁一行「导出失败:…」。预览模式(?preview=admin,页面还没公开)下请求带 x-admin-token ——
 * 导出端点只认它(同 /manage 走查报告下载的写法)。下载在飞时按钮置灰,再用 ref 挡住同一帧里的连点
 * (状态更新要等下一次渲染才生效),不会同时起两次下载。
 */
export function ExportCsvLink({
  href,
  preview,
}: {
  href: string;
  preview: boolean;
}) {
  const { t } = useLang();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const download = async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    try {
      const headers: Record<string, string> = {};
      const token = preview
        ? (window.localStorage.getItem("adminToken") ?? "")
        : "";
      if (token) headers["x-admin-token"] = token;
      const res = await fetch(href, { cache: "no-store", headers });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const blob = await res.blob();
      const name =
        res.headers
          .get("content-disposition")
          ?.match(/filename="([^"]+)"/)?.[1] ?? "updown-cycles.csv";
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = name;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };
  return (
    <span
      style={{
        marginLeft: "auto",
        display: "inline-flex",
        alignItems: "center",
        gap: "var(--s-2)",
      }}
    >
      {error ? (
        <span className="ds-hint down">
          {t("导出失败：{msg}", { msg: error })}
        </span>
      ) : null}
      <button
        type="button"
        className="ds-btn ds-btn--sm"
        onClick={() => void download()}
        disabled={busy}
        aria-busy={busy}
      >
        {t("导出 CSV")}
      </button>
    </span>
  );
}
