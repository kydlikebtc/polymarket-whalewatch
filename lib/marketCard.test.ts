import { describe, expect, it } from "vitest";
import { resolveMarketInput } from "./marketCard";

// 市场卡落地页的解析:market slug 先查,查不到再按事件 slug 查。事件下有几个市场时
// 回候选,并带上事件短名(落地页据此链到事件页 /event/[slug],第二轮 N3)。

const CID_A = `0x${"a".repeat(64)}`;
const CID_B = `0x${"b".repeat(64)}`;

/** keyset 路由的假上游:markets 永远空,events 按 slug 回给定的行。 */
const gamma = (events: Record<string, unknown>[]) => async (url: string) => {
  const u = new URL(url);
  if (u.pathname.startsWith("/markets")) {
    return new Response(JSON.stringify({ markets: [], next_cursor: null }));
  }
  const slug = u.searchParams.get("slug");
  return new Response(
    JSON.stringify({
      events: events.filter((e) => e.slug === slug),
      next_cursor: null,
    }),
  );
};

describe("resolveMarketInput · 事件 slug", () => {
  it("事件下有几个市场:回候选和事件短名(取事件行上的写法)", async () => {
    const r = await resolveMarketInput(
      "https://polymarket.com/event/nba-champion-2027",
      gamma([
        {
          slug: "nba-champion-2027",
          markets: [
            { conditionId: CID_A, question: "Celtics?" },
            { conditionId: CID_B, question: "Thunder?" },
            { question: "Placeholder without a conditionId" },
          ],
        },
      ]),
    );
    expect(r).toEqual({
      kind: "candidates",
      candidates: [
        { conditionId: CID_A, question: "Celtics?" },
        { conditionId: CID_B, question: "Thunder?" },
      ],
      eventSlug: "nba-champion-2027",
    });
  });

  it("事件下只有一个市场:直接给 conditionId", async () => {
    const r = await resolveMarketInput(
      "solo-event",
      gamma([{ slug: "solo-event", markets: [{ conditionId: CID_A }] }]),
    );
    expect(r).toEqual({ kind: "cid", conditionId: CID_A });
  });

  it("什么都没查到:报错", async () => {
    const r = await resolveMarketInput("nothing-here", gamma([]));
    expect(r.kind).toBe("error");
  });
});
