import { describe, expect, it } from "vitest";
import {
  fetchAbilityPositions,
  mergeAbilityRows,
  readAbilityRow,
} from "./abilityPositions";

const NOW = 1_798_000_000;
const DAY = 86_400;
const row = (o: Record<string, unknown> = {}) => ({
  condition_id: "0xC1",
  token_id: "t1",
  event_id: "9",
  event_slug: "ev",
  total_size: 1_000,
  avg_price: 0.4,
  realized_pnl: 600,
  unrealized_pnl: 0,
  current_price: 1,
  first_entry_at: NOW - 10 * DAY,
  last_event_at: NOW - 5 * DAY,
  ...o,
});

describe("readAbilityRow", () => {
  it("盈亏等于结算价减买入价的，算拿到结算", () => {
    expect(readAbilityRow(row(), true)).toMatchObject({
      event: "9",
      shares: 1_000,
      avg: 0.4,
      pnl: 600,
      held: true,
    });
    // 归零的输家在还开着的清单里：亏掉全部成本。
    expect(
      readAbilityRow(
        row({ current_price: 0, realized_pnl: 0, unrealized_pnl: -400 }),
        false,
      ),
    ).toMatchObject({ pnl: -400, held: true });
  });

  it("市场结算了但盈亏对不上的（中途卖掉）、没结算的，按中途卖掉算", () => {
    expect(readAbilityRow(row({ realized_pnl: 150 }), true)?.held).toBe(false);
    expect(
      readAbilityRow(
        row({ current_price: 0.6, realized_pnl: 0, unrealized_pnl: 200 }),
        false,
      ),
    ).toMatchObject({ pnl: 200, held: false });
  });

  it("有 total_pnl 就用它；缺关键字段的不算", () => {
    expect(readAbilityRow(row({ total_pnl: 599 }), true)?.pnl).toBe(599);
    expect(readAbilityRow(row({ avg_price: 0 }), true)).toBeNull();
    expect(readAbilityRow(row({ token_id: "" }), true)).toBeNull();
    expect(readAbilityRow(null, true)).toBeNull();
  });
});

describe("mergeAbilityRows", () => {
  const list = (rows: unknown[], truncated = false) => ({ rows, truncated });
  const at = (id: string, first: number, last: number, o = {}) =>
    row({ token_id: id, first_entry_at: first, last_event_at: last, ...o });

  it("没取完的清单只留首次买入不早于截断时刻的，两份用同一个时刻", () => {
    const m = mergeAbilityRows(
      list(
        [
          at("a", NOW - 20 * DAY, NOW - 1 * DAY),
          at("b", NOW - 200 * DAY, NOW - 40 * DAY),
        ],
        true,
      ),
      list([
        at("c", NOW - 60 * DAY, NOW - 60 * DAY),
        at("d", NOW - 30 * DAY, NOW - 30 * DAY),
      ]),
      NOW - 365 * DAY,
    );
    expect(m.from).toBe(NOW - 40 * DAY);
    expect(m.truncated).toBe(true);
    // a（20 天前买）和 d（30 天前买）留下；b、c 首次买入早于 40 天前。
    expect(m.positions).toHaveLength(2);
    expect(m.lastEntryAt).toBe(NOW - 20 * DAY);
  });

  it("两份清单都有的只算一次；没有首次买入时刻的不算", () => {
    const m = mergeAbilityRows(
      list([at("a", NOW - DAY, NOW)]),
      list([at("a", NOW - DAY, NOW), at("z", 0, NOW)]),
      NOW - 365 * DAY,
    );
    expect(m.positions).toHaveLength(1);
    expect(m.truncated).toBe(false);
    expect(m.from).toBe(NOW - 365 * DAY);
  });
});

describe("fetchAbilityPositions", () => {
  it("两份清单都按时间从新到旧取，翻页带同一组条件，还开着的带已归档", async () => {
    const urls: URL[] = [];
    const f = await fetchAbilityPositions("0xw", NOW, {
      maxPages: 2,
      fetcher: (async (u: string) => {
        const url = new URL(u);
        urls.push(url);
        const closed = url.searchParams.get("status") === "CLOSED";
        const cursor = url.searchParams.get("cursor");
        return Response.json({
          data: [row({ token_id: `${closed}-${cursor}` })],
          pagination: {
            has_more: closed && !cursor,
            next_cursor: closed && !cursor ? "c2" : null,
          },
        });
      }) as never,
    });
    expect(f.positions).toHaveLength(3);
    expect(f.truncated).toBe(false);
    expect(urls).toHaveLength(3);
    for (const u of urls) {
      expect(u.searchParams.get("sort_by")).toBe("TIMESTAMP");
      expect(u.searchParams.get("sort_direction")).toBe("DESC");
      expect(u.searchParams.get("start")).toBe(String(NOW - 365 * DAY));
      const open = u.searchParams.get("status") === "OPEN";
      expect(u.searchParams.get("include_archived")).toBe(open ? "true" : null);
    }
    const pages = urls.filter((u) => u.searchParams.get("status") === "CLOSED");
    expect(pages[0].searchParams.get("limit")).toBe("1000");
    expect(pages[1].searchParams.get("cursor")).toBe("c2");
    expect(pages[1].searchParams.get("_cb")).toBe(
      pages[0].searchParams.get("_cb"),
    );
  });

  it("上游出错就抛", async () => {
    await expect(
      fetchAbilityPositions("0xw", NOW, {
        fetcher: (async () => new Response("", { status: 400 })) as never,
      }),
    ).rejects.toThrow("400");
  });
});
