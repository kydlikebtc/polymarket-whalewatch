"use client";

import { useId, useState } from "react";
import type { ExecStyle } from "../lib/orders/execStyle";
import { execStyleLabel, execStyleRulesText } from "./execStyleView";
import { useLang } from "./i18n";
import { Tag } from "./ui";

// 执行方式的小标签（拆单聚合 S31，P29）：标签旁边一个问号，点开在下面写判法（触屏上也点得开）。
export function ExecStyleTag({ style }: { style: ExecStyle }) {
  const { t } = useLang();
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <span className="exec-style">
      <Tag>{execStyleLabel(style, t)}</Tag>
      <button
        type="button"
        className="exec-style__help"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-label={t("执行方式怎么判")}
        title={t("执行方式怎么判")}
        onClick={() => setOpen((v) => !v)}
      >
        ?
      </button>
      {open ? (
        <span id={id} className="exec-style__rules">
          {execStyleRulesText(t).map((l) => (
            <span key={l}>{l}</span>
          ))}
        </span>
      ) : null}
    </span>
  );
}
