import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { VIEWER_TIERS } from "../../lib/planEntitlements";

// 档位权益 ↔ 运营页编辑器 的同步守卫(模式同 kindsParity)。
// 权益表里有四档,运营页少画一档,那一档的配额就永远改不动。
const SRC = readFileSync(
  join(process.cwd(), "app", "manage", "UsersSection.tsx"),
  "utf8",
);

describe("档位权益 ↔ /manage 编辑器", () => {
  it("每一个 viewer 档在运营页上都编辑得到", () => {
    for (const tier of VIEWER_TIERS) {
      expect(SRC, `运营页缺少档位「${tier}」的权益行`).toMatch(
        new RegExp(`tier:\\s*"${tier}"`),
      );
    }
  });

  it("授予动作在运营页可达(旧的 plan 动作已退役)", () => {
    expect(SRC).toContain('action: "grant"');
    expect(SRC).not.toContain('action: "plan"');
  });
});
