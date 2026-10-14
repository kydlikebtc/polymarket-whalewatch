"use client";

import { useState, type MouseEvent } from "react";
import { useLang } from "../i18n";

/**
 * 详情弹窗「轮明细」标题条右侧的「导出 CSV」(/api/updown/cycles.csv)。本身是普通链接:页面公开时
 * 浏览器按 Content-Disposition 直接下载,也能右键另存 / 复制地址。预览模式(?preview=admin,页面还没
 * 公开)下导出端点只认 x-admin-token,而链接带不了请求头 —— 点击时改成带令牌 fetch、存成文件
 * (同 /manage 走查报告下载的写法),否则管理员看得到的数据却导不出来。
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
  const onClick = async (e: MouseEvent<HTMLAnchorElement>) => {
    const token = preview
      ? (window.localStorage.getItem("adminToken") ?? "")
      : "";
    if (!token) return; // 公开访问:走浏览器默认下载
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const res = await fetch(href, {
        cache: "no-store",
        headers: { "x-admin-token": token },
      });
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
      <a
        className="ds-btn ds-btn--sm"
        href={href}
        onClick={onClick}
        aria-busy={busy}
      >
        {t("导出 CSV")}
      </a>
    </span>
  );
}
