import { afterEach, describe, expect, it, vi } from "vitest";
import { ImageResponse } from "next/og";
import type { Story, StoryFill } from "./story";
import {
  drawable,
  STORY_IMAGE_SIZE,
  StoryImage,
  storyBars,
  storyFonts,
} from "./storyImage";
import type { StoryOutcome } from "./storyText";

const rows = (n: number): StoryFill[] =>
  Array.from({ length: n }, (_, i) => [1_797_967_080 + i * 90, 1_000 + i, 0.5]);

const story = (outcome: StoryOutcome, fills: number, title: string): Story => ({
  day: "2026-12-24",
  status: "published",
  previewKey: "k",
  createdAt: 0,
  decidedAt: 0,
  outcome,
  body: {
    v: 1,
    wallet: "0x1",
    conditionId: "0xc",
    outcome: "Atlético Łódź 🐋",
    outcomeIndex: 0,
    title,
    slug: null,
    eventSlug: null,
    category: null,
    subcategory: null,
    usd: 458_979,
    shares: 882_652,
    vwap: 0.52,
    fills,
    firstTs: 1_797_967_080,
    lastTs: 1_797_967_080 + fills * 90,
    maxFillUsd: 1,
    minPrice: 0.5,
    maxPrice: 0.5,
    smart: false,
    walletPnl: null,
    walletMarkets: null,
    rows: rows(fills),
  },
});

afterEach(() => vi.unstubAllGlobals());

describe("StoryImage", () => {
  // 字体里缺一个字，next/og 就会去网上取：这里网络一律不通，取就失败。
  it(
    "draws every wording without the network",
    { timeout: 60_000 },
    async () => {
      const asked: string[] = [];
      const real = globalThis.fetch;
      vi.stubGlobal("fetch", async (...a: Parameters<typeof fetch>) => {
        const url = String(a[0] instanceof Request ? a[0].url : a[0]);
        if (/^(data|file|blob):/.test(url)) return real(...a);
        asked.push(url);
        throw new Error(`no network in tests: ${url}`);
      });
      const cases: Story[] = [
        story({ state: "won", price: 1 }, 36, "Miami (OH) vs. Delaware"),
        story(
          { state: "lost", price: 0 },
          1,
          "“Quotes” – dashes — и кириллица",
        ),
        story({ state: "split", price: 0.5 }, 8, "Eight"),
        story({ state: "split", price: 0.5 }, 300, "T".repeat(200)),
        story({ state: "open", price: 0.61 }, 2, "Şampiyon 东京 €100?"),
        story({ state: "unknown", price: null }, 3, "Ünder/øver 2½"),
      ];
      for (const s of cases)
        for (const lang of ["zh", "en"] as const) {
          const res = new ImageResponse(
            StoryImage({ story: s, lang, host: "site.test" }),
            { ...STORY_IMAGE_SIZE, fonts: storyFonts() },
          );
          const png = Buffer.from(await res.arrayBuffer());
          expect(png.subarray(1, 4).toString()).toBe("PNG");
        }
      expect(asked).toEqual([]);
    },
  );

  it("swaps what the font cannot draw", () => {
    expect(drawable("Atlético Łódź 🐋")).toBe("Atlético Lódz");
    expect(drawable("“A” – B…")).toBe('"A" - B...');
    expect(drawable("東京 wins")).toBe("wins");
  });

  it("merges bars until they fit, keeping the total", () => {
    const bars = storyBars(rows(300));
    expect(bars).toHaveLength(150);
    const sum = (xs: number[]) => xs.reduce((s, x) => s + x, 0);
    expect(sum(bars)).toBe(sum(rows(300).map((r) => r[1])));
  });
});
