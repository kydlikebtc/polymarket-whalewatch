"use client";

import { useEffect, useState, type RefObject } from "react";
import { useLang } from "../i18n";
import { copyToClipboard } from "../ui";
import {
  embedSnippet,
  exportFileName,
  panelPng,
  saveBlob,
  type PanelEmbed,
} from "./panelExport";

// 图表面板标题栏最右边的三个小按钮(图表化 V5,2026-11-13):下载 PNG、全屏、复制嵌入
// 代码(只有站里有对应嵌入卡的图才有)。导出的做法在 ./panelExport.ts。按钮自己带
// data-export-skip,不进导出的图。浏览器不支持元素全屏(iPhone 的 Safari)就不出全屏键。

type State = "idle" | "busy" | "done" | "failed";

function Icon({ d }: { d: string }) {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d={d} />
    </svg>
  );
}

const DOWNLOAD = "M8 2.5v7.5M4.75 7 8 10.25 11.25 7M3 13.5h10";
const EXPAND = "M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10";
const SHRINK = "M6 2.5V6H2.5M13.5 6H10V2.5M10 13.5V10h3.5M2.5 10H6v3.5";
const CODE = "M5.5 4.5 2 8l3.5 3.5M10.5 4.5 14 8l-3.5 3.5";
const CHECK = "M3 8.5 6.5 12 13 4.5";

export function PanelActions({
  target,
  title,
  embed,
}: {
  /** 整块面板(下载、全屏的对象)。 */
  target: RefObject<HTMLElement | null>;
  /** 面板标题(文件名用)。 */
  title: string;
  embed?: PanelEmbed;
}) {
  const { t, lang } = useLang();
  const [png, setPng] = useState<State>("idle");
  const [copied, setCopied] = useState<State>("idle");
  const [canFull, setCanFull] = useState(false);
  const [full, setFull] = useState(false);

  useEffect(() => {
    setCanFull(
      typeof document !== "undefined" &&
        document.fullscreenEnabled === true &&
        typeof HTMLElement.prototype.requestFullscreen === "function",
    );
    const on = () =>
      setFull(
        document.fullscreenElement != null &&
          document.fullscreenElement === target.current,
      );
    document.addEventListener("fullscreenchange", on);
    return () => document.removeEventListener("fullscreenchange", on);
  }, [target]);

  const download = async () => {
    const el = target.current;
    if (!el || png === "busy") return;
    setPng("busy");
    const now = new Date();
    try {
      const blob = await panelPng(el, {
        left: t("WhaleWatch · 研究读数，不是信号"),
        right: `${window.location.host} · ${now.toLocaleString(
          lang === "en" ? "en-US" : "zh-CN",
          {
            year: "numeric",
            month: "numeric",
            day: "numeric",
            hour: "2-digit",
            minute: "2-digit",
            hour12: false,
          },
        )}`,
      });
      saveBlob(blob, exportFileName(title, now, window.location.pathname));
      setPng("done");
    } catch {
      setPng("failed");
    }
    setTimeout(() => setPng("idle"), 1500);
  };

  const toggleFull = () => {
    const el = target.current;
    if (!el) return;
    if (document.fullscreenElement) void document.exitFullscreen();
    else void el.requestFullscreen().catch(() => undefined);
  };

  const copy = async () => {
    if (!embed) return;
    const ok = await copyToClipboard(
      embedSnippet(window.location.origin, embed),
    );
    setCopied(ok ? "done" : "failed");
    setTimeout(() => setCopied("idle"), 1500);
  };

  const pngLabel =
    png === "busy"
      ? t("正在生成图片…")
      : png === "done"
        ? t("已下载")
        : png === "failed"
          ? t("这个浏览器生成不了图片")
          : t("下载 PNG");
  const copyLabel =
    copied === "done"
      ? t("已复制嵌入代码")
      : copied === "failed"
        ? t("没能复制，换个浏览器试试")
        : t("复制嵌入代码");

  return (
    <div className="panel-actions" data-export-skip>
      <button
        type="button"
        className="panel-actions__btn"
        title={pngLabel}
        aria-label={pngLabel}
        disabled={png === "busy"}
        onClick={() => void download()}
      >
        <Icon d={png === "done" ? CHECK : DOWNLOAD} />
      </button>
      {canFull ? (
        <button
          type="button"
          className="panel-actions__btn"
          title={full ? t("退出全屏") : t("全屏")}
          aria-label={full ? t("退出全屏") : t("全屏")}
          aria-pressed={full}
          onClick={toggleFull}
        >
          <Icon d={full ? SHRINK : EXPAND} />
        </button>
      ) : null}
      {embed ? (
        <button
          type="button"
          className="panel-actions__btn"
          title={copyLabel}
          aria-label={copyLabel}
          onClick={() => void copy()}
        >
          <Icon d={copied === "done" ? CHECK : CODE} />
        </button>
      ) : null}
      <span className="panel-actions__live" aria-live="polite">
        {png !== "idle" ? pngLabel : copied !== "idle" ? copyLabel : ""}
      </span>
    </div>
  );
}
