import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Story, StoryFill } from "./story";
import {
  STORY_IMAGE_TEXT,
  storyBet,
  storyCents,
  storyHeadline,
  storyResult,
  usdExact,
  type StoryLang,
} from "./storyText";

// 鲸鱼故事的分享图（下一轮优化 R17，1200×675，中英各一张）。路由在 app/api/og/story/route.tsx。
// satori 只有 flexbox，多个子元素的 div 要写明 display:flex。
//
// 字体自带（lib/storyFonts，Noto Sans SC 裁出来的一小份）：图上有中文，而 next/og 遇到字体里没有的字会
// 去 Google Fonts 现取，取不到整张图就是 500。所以模板里的字都在子集里，市场名这些上游来的字先过
// drawable()，画不出来的换成最接近的字母或者去掉。

export const STORY_IMAGE_SIZE = { width: 1200, height: 675 } as const;

const INK = "#081d35";
const BLUE = "#2a78d6";
const GREEN = "#00a186";
const RED = "#dc3545";
const DIM = "#6c757d";
const LINE = "#e9ecef";
const WASH = "#f8f9fa";

const PLAIN: Record<string, string> = {
  "‘": "'",
  "’": "'",
  "“": '"',
  "”": '"',
  "–": "-",
  "—": "-",
  "…": "...",
  "\u00a0": " ",
  ł: "l",
  Ł: "L",
  ı: "i",
  đ: "d",
  Đ: "D",
};

/** 上游来的字里画不出来的换掉：重音字母去掉重音，别的（表情、别的文字）去掉。 */
export function drawable(s: string): string {
  let out = "";
  for (const ch of s) {
    const swap = PLAIN[ch];
    if (swap != null) out += swap;
    else if (ch >= " " && ch <= "ÿ" && !(ch >= "\u007f" && ch < "\u00a0"))
      out += ch;
    else
      out += ch
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[^ -~]/g, "");
  }
  return out.replace(/\s+/g, " ").trim();
}

const clip = (s: string, n: number): string =>
  s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s;

export interface StoryFont {
  name: string;
  data: Buffer;
  weight: 400 | 700;
  style: "normal";
}

let fonts: StoryFont[] | null = null;

export function storyFonts(): StoryFont[] {
  const read = (file: string) =>
    readFileSync(join(process.cwd(), "lib", "storyFonts", file));
  fonts ??= [
    {
      name: "Story",
      data: read("NotoSansSC-story-Regular.otf"),
      weight: 400,
      style: "normal",
    },
    {
      name: "Story",
      data: read("NotoSansSC-story-Bold.otf"),
      weight: 700,
      style: "normal",
    },
  ];
  return fonts;
}

const clock = (sec: number): string =>
  new Date(sec * 1000).toISOString().slice(11, 16);
const date = (sec: number): string =>
  new Date(sec * 1000).toISOString().slice(0, 10);

/** 图上最多画几根：再多就两两合并，每根至少看得见。 */
const MAX_BARS = 150;

export function storyBars(rows: readonly StoryFill[]): number[] {
  let bars = rows.map((r) => r[1]);
  while (bars.length > MAX_BARS) {
    const next: number[] = [];
    for (let i = 0; i < bars.length; i += 2)
      next.push(bars[i] + (bars[i + 1] ?? 0));
    bars = next;
  }
  return bars;
}

const CHART_H = 132;
/** 少于这么多笔时柱子画不出形状，换成三个数。 */
const MIN_BARS = 8;

function Bars({ story, lang }: { story: Story; lang: StoryLang }) {
  const b = story.body;
  const bars = storyBars(b.rows);
  const max = Math.max(...bars, 1);
  const gap = bars.length > 60 ? 2 : bars.length > 25 ? 4 : 8;
  return (
    <div style={{ display: "flex", flexDirection: "column", width: "100%" }}>
      <div
        style={{
          display: "flex",
          alignItems: "flex-end",
          gap,
          height: CHART_H,
          borderBottom: `2px solid ${LINE}`,
        }}
      >
        {bars.map((v, i) => (
          <div
            key={i}
            style={{
              display: "flex",
              flexGrow: 1,
              flexBasis: 0,
              height: Math.max(4, Math.round((v / max) * (CHART_H - 6))),
              backgroundColor: BLUE,
              borderRadius: 3,
            }}
          />
        ))}
      </div>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          color: DIM,
          fontSize: 21,
          marginTop: 8,
        }}
      >
        <div style={{ display: "flex" }}>{clock(b.firstTs)} UTC</div>
        <div style={{ display: "flex" }}>{STORY_IMAGE_TEXT[lang].chart}</div>
        <div style={{ display: "flex" }}>{clock(b.lastTs)} UTC</div>
      </div>
    </div>
  );
}

/** 笔数太少时的三个数。 */
function Tiles({ story, lang }: { story: Story; lang: StoryLang }) {
  const b = story.body;
  const text = STORY_IMAGE_TEXT[lang];
  const tiles = [
    { label: text.size, value: usdExact(b.usd) },
    { label: text.price, value: storyCents(b.vwap) },
    { label: text.payout, value: usdExact(b.shares) },
  ];
  return (
    <div style={{ display: "flex", gap: 20, width: "100%" }}>
      {tiles.map((x) => (
        <div
          key={x.label}
          style={{
            display: "flex",
            flexDirection: "column",
            flexGrow: 1,
            flexBasis: 0,
            backgroundColor: WASH,
            border: `1px solid ${LINE}`,
            borderRadius: 16,
            padding: "22px 26px",
          }}
        >
          <div style={{ display: "flex", color: DIM, fontSize: 23 }}>
            {x.label}
          </div>
          <div
            style={{
              display: "flex",
              fontSize: 46,
              fontWeight: 700,
              marginTop: 8,
            }}
          >
            {x.value}
          </div>
        </div>
      ))}
    </div>
  );
}

export function StoryImage({
  story,
  lang,
  host,
}: {
  story: Story;
  lang: StoryLang;
  host: string;
}) {
  const text = STORY_IMAGE_TEXT[lang];
  const facts = {
    ...story.body,
    title: clip(drawable(story.body.title), 78),
    outcome: clip(drawable(story.body.outcome), 34),
  };
  const headline = storyHeadline(facts, lang);
  const { state } = story.outcome;
  const color = state === "won" ? GREEN : state === "lost" ? RED : INK;
  return (
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        backgroundColor: "#fff",
        color: INK,
        padding: "44px 56px",
        fontFamily: "Story",
        fontSize: 28,
      }}
    >
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          fontSize: 26,
        }}
      >
        <div style={{ display: "flex", fontWeight: 700 }}>
          WhaleWatch · {text.kicker}
        </div>
        <div style={{ display: "flex", color: DIM }}>
          {date(story.body.firstTs)}
        </div>
      </div>

      <div
        style={{
          display: "flex",
          fontSize: headline.length > 30 ? 60 : 70,
          fontWeight: 700,
          lineHeight: 1.15,
          marginTop: 26,
        }}
      >
        {headline}
      </div>
      <div style={{ display: "flex", fontSize: 33, marginTop: 18 }}>
        {storyBet(facts, lang)}
      </div>
      <div style={{ display: "flex", color: DIM, fontSize: 27, marginTop: 8 }}>
        {facts.title}
      </div>

      <div style={{ display: "flex", flexGrow: 1, alignItems: "center" }}>
        {story.body.fills >= MIN_BARS ? (
          <Bars story={story} lang={lang} />
        ) : (
          <Tiles story={story} lang={lang} />
        )}
      </div>

      <div
        style={{
          display: "flex",
          alignSelf: "flex-start",
          backgroundColor: WASH,
          borderLeft: `8px solid ${color}`,
          color,
          fontSize: 32,
          fontWeight: 700,
          padding: "12px 22px",
        }}
      >
        {storyResult(facts, story.outcome, lang)}
      </div>

      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          color: DIM,
          fontSize: 21,
          marginTop: 24,
        }}
      >
        <div style={{ display: "flex" }}>{host}</div>
        <div style={{ display: "flex" }}>{text.foot}</div>
      </div>
    </div>
  );
}
