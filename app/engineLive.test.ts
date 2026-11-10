import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  LIVE_EVIDENCE_TTL_MS,
  LIVE_POLL_MS,
  SCAN_LOOP,
  liveState,
  scanningFromHealth,
} from "./engineLive";
import { LOOP_STALE_AFTER_SEC, evaluateHealth } from "../lib/health";

const NOW = 1_780_000_000;

const beat = (loop: string, ageSec: number) => ({
  loop,
  lastTs: NOW - ageSec,
  day: "2026-05-28",
  cycles: 10,
  maxGapSec: 5,
});

describe("scanningFromHealth", () => {
  it("扫描循环的名字在健康表里登记过", () => {
    // 这个名字是跨模块的约定:改了循环名,这里要跟着改,否则绿点永远不亮。
    expect(Object.keys(LOOP_STALE_AFTER_SEC)).toContain(SCAN_LOOP);
  });

  it("扫描循环按时跑就是在跑,不管别的循环", () => {
    const report = evaluateHealth(
      [beat("alert", 3), beat("consensus", 9999), beat("market_daily", 99999)],
      NOW,
      NOW - 100_000,
    );
    expect(report.ok).toBe(false); // 接口这时答 503
    expect(scanningFromHealth(report)).toBe(true);
  });

  it("扫描循环超时就不算在跑", () => {
    const report = evaluateHealth(
      [beat("alert", LOOP_STALE_AFTER_SEC.alert + 1), beat("consensus", 5)],
      NOW,
      NOW - 100_000,
    );
    expect(scanningFromHealth(report)).toBe(false);
  });

  it("引擎起来很久了扫描循环却一次都没跑过,不算在跑", () => {
    const report = evaluateHealth([beat("consensus", 5)], NOW, NOW - 100_000);
    const row = report.loops.find((l) => l.loop === SCAN_LOOP);
    expect(row?.lastTs).toBeNull();
    expect(scanningFromHealth(report)).toBe(false);
  });

  it("这个库从来没有引擎跑过(没有任何心跳),不算在跑", () => {
    expect(scanningFromHealth(evaluateHealth([], NOW, null))).toBe(false);
  });

  it("库打不开时的响应体、空值、乱七八糟的形状,都不算在跑", () => {
    for (const body of [
      { ok: false, error: "SQLITE_CANTOPEN" },
      null,
      undefined,
      "ok",
      42,
      { loops: "alert" },
      { loops: [null, 1, "alert"] },
      { loops: [{ loop: "alert" }] },
      { loops: [{ loop: "alert", stale: false, lastTs: null }] },
      { loops: [{ loop: "alert", stale: "false", lastTs: NOW }] },
    ]) {
      expect(scanningFromHealth(body)).toBe(false);
    }
  });
});

describe("liveState", () => {
  const at = 1_000_000;

  it("还没读到任何证据是未知,不是实时", () => {
    expect(liveState(null, at)).toBe("unknown");
  });

  it("刚读到在跑是实时,刚读到没在跑是滞后", () => {
    expect(liveState({ scanning: true, atMs: at }, at + 1_000)).toBe("live");
    expect(liveState({ scanning: false, atMs: at }, at + 1_000)).toBe(
      "lagging",
    );
  });

  it("证据过期以后两种都回到未知", () => {
    const late = at + LIVE_EVIDENCE_TTL_MS + 1;
    expect(liveState({ scanning: true, atMs: at }, late)).toBe("unknown");
    expect(liveState({ scanning: false, atMs: at }, late)).toBe("unknown");
    expect(
      liveState({ scanning: true, atMs: at }, at + LIVE_EVIDENCE_TTL_MS),
    ).toBe("live");
  });

  it("中间丢一次读取不改状态,连着丢两次才过期", () => {
    expect(LIVE_EVIDENCE_TTL_MS).toBeGreaterThan(2 * LIVE_POLL_MS);
    expect(LIVE_EVIDENCE_TTL_MS).toBeLessThan(3 * LIVE_POLL_MS);
  });
});

// 状态怎么判在上面;这一段守的是样式那一头的同一条规矩:圆点**默认**不是绿的。
// 绿色只挂在 data-live="live" 上 —— 组件哪天少写了这个属性、或者多出一种状态,
// 圆点退回灰色,而不是退回「一直绿」。
describe("顶栏圆点的样式", () => {
  const css = readFileSync(join(__dirname, "globals.css"), "utf8").replace(
    /\/\*[\s\S]*?\*\//g,
    "",
  );
  const rule = (selector: string): string => {
    const at = css.indexOf(`\n${selector} {`);
    if (at < 0) throw new Error(`找不到规则: ${selector}`);
    return css.slice(at, css.indexOf("}", at));
  };

  it("没有状态时是灰的,不带绿色也不跳", () => {
    const base = rule(".topbar__clock-dot");
    expect(base).toContain("var(--ww-text-faint)");
    expect(base).not.toContain("--ww-up");
    expect(base).not.toContain("animation");
  });

  it("绿色和跳动只挂在 live 上,滞后是琥珀", () => {
    const live = rule('.topbar__clock[data-live="live"] .topbar__clock-dot');
    expect(live).toContain("var(--ww-up)");
    expect(live).toContain("animation");
    const lagging = rule(
      '.topbar__clock[data-live="lagging"] .topbar__clock-dot',
    );
    expect(lagging).toContain("var(--ww-warn)");
    expect(lagging).not.toContain("animation");
  });

  it("样式里用到的状态名就是 liveState 会给出的那三个", () => {
    const used = new Set(
      [...css.matchAll(/\.topbar__clock\[data-live="([a-z]+)"\]/g)].map(
        (m) => m[1],
      ),
    );
    // unknown 走默认值,不需要自己的规则;出现第四个名字说明两头对不上了。
    for (const name of used) expect(["live", "lagging"]).toContain(name);
    expect(used.has("live")).toBe(true);
    expect(used.has("lagging")).toBe(true);
  });
});
