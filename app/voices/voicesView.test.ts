import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { HolderComment } from "../../lib/holderComments";
import { LangProvider } from "../i18n";
import { VoiceQuote } from "./VoiceQuote";
import { agoText, marketText, positionText, whoText } from "./voicesView";

const t = (zh: string, p?: Record<string, string | number>) =>
  zh.replace(/\{(\w+)\}/g, (_, k: string) => String(p?.[k] ?? ""));

const W = "0x" + "ab".repeat(20);
const base: HolderComment = {
  id: 1,
  eventSlug: "ev",
  eventTitle: "Event",
  conditionId: "0x" + "a".repeat(64),
  marketTitle: "Will X win?",
  wallet: W,
  author: "alice",
  body: "I hold yes.",
  createdAt: 1_000,
  positionUsd: 12_000,
  outcome: "Yes",
  smart: true,
  reactions: 0,
  isReply: false,
};

describe("voicesView", () => {
  it("作者、持仓、时间、市场", () => {
    expect(whoText(base)).toBe("alice");
    expect(whoText({ ...base, author: null })).toBe("0xabab…abab");
    expect(positionText(base, t)).toBe("持有 Yes $12K");
    expect(positionText({ ...base, outcome: null }, t)).toBe("持有 $12K");
    expect(positionText({ ...base, positionUsd: null }, t)).toBeNull();
    expect(agoText(30, t)).toBe("1 分钟前");
    expect(agoText(5 * 3600, t)).toBe("5 小时前");
    expect(agoText(3 * 86_400, t)).toBe("3 天前");
    expect(marketText({ ...base, marketTitle: null })).toBe("Event");
  });
});

describe("VoiceQuote", () => {
  it("含脚本标签的评论显示为纯文本（转义，不成为标签）", () => {
    const html = renderToStaticMarkup(
      createElement(
        LangProvider,
        { initial: "zh", englishUrl: false, children: null },
        createElement(VoiceQuote, {
          c: {
            ...base,
            author: "<b>bob</b>",
            body: '<script>alert("x")</script><img src=x onerror=alert(1)> hi',
          },
          t,
          nowSec: 4_600,
          showMarket: true,
        }),
      ),
    );
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<img");
    expect(html).not.toContain("<b>bob");
    expect(html).toContain("&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;");
    expect(html).toContain("&lt;b&gt;bob&lt;/b&gt;");
    expect(html).toContain('href="/market/0x' + "a".repeat(64) + '"');
    expect(html).toContain("1 小时前");
  });
});
