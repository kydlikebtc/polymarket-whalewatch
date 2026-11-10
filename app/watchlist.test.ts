import { describe, expect, it } from "vitest";
import { parseWatch, toggleWatch, WATCH_MAX } from "./watchlist";

const cid = (n: number): string => "0x" + n.toString(16).padStart(64, "0");

describe("parseWatch", () => {
  it("没存过、坏了、不是数组:空", () => {
    expect(parseWatch(null)).toEqual([]);
    expect(parseWatch("")).toEqual([]);
    expect(parseWatch("{bad")).toEqual([]);
    expect(parseWatch('{"a":1}')).toEqual([]);
  });

  it("只留合法的市场 id,转小写,去重,保持先后", () => {
    const upper = cid(0xab).toUpperCase().replace("0X", "0x");
    expect(
      parseWatch(
        JSON.stringify([cid(2), "nope", 7, upper, cid(2), cid(0xab), null]),
      ),
    ).toEqual([cid(2), cid(0xab)]);
  });

  it("最多留 WATCH_MAX 个", () => {
    const many = Array.from({ length: WATCH_MAX + 20 }, (_, i) => cid(i + 1));
    expect(parseWatch(JSON.stringify(many))).toHaveLength(WATCH_MAX);
  });
});

describe("toggleWatch", () => {
  it("没有就加在最后,有就拿掉", () => {
    expect(toggleWatch([cid(1)], cid(2))).toEqual([cid(1), cid(2)]);
    expect(toggleWatch([cid(1), cid(2)], cid(1))).toEqual([cid(2)]);
  });

  it("大小写不同算同一个;不是市场 id 的不加", () => {
    const upper = cid(0xab).toUpperCase().replace("0X", "0x");
    expect(toggleWatch([cid(0xab)], upper)).toEqual([]);
    expect(toggleWatch([cid(1)], "hello")).toEqual([cid(1)]);
  });

  it("满了挤掉最早加的", () => {
    const full = Array.from({ length: WATCH_MAX }, (_, i) => cid(i + 1));
    const next = toggleWatch(full, cid(9999));
    expect(next).toHaveLength(WATCH_MAX);
    expect(next[0]).toBe(cid(2));
    expect(next[next.length - 1]).toBe(cid(9999));
  });

  it("不改原数组", () => {
    const list = [cid(1)];
    toggleWatch(list, cid(2));
    expect(list).toEqual([cid(1)]);
  });
});
