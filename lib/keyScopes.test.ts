import { describe, it, expect } from "vitest";
import {
  ALL_SCOPES,
  CAPABILITY_SCOPES,
  EVENT_SCOPE,
  KEY_SCOPES,
  PUSHABLE_SCOPES,
  PUSHABLE_TYPES,
  scopeForEvent,
  scopeLabel,
  WEBHOOK_TYPE_SCOPES,
  WEBHOOK_TYPES,
} from "./keyScopes";
import { BUS_WEBHOOK_TYPES } from "./busWebhook";
import { SELF_SERVE_SCOPES } from "./selfServeKeys";

describe("keyScopes", () => {
  it("每一项都有非空展示名 —— 漏了 UI 上就是一个裸 key", () => {
    for (const s of ALL_SCOPES) {
      expect(s.type.length).toBeGreaterThan(0);
      expect(s.label.length).toBeGreaterThan(0);
    }
  });

  it("可推送域 ⊂ key 范围域,且差集正是非事件能力", () => {
    for (const t of PUSHABLE_TYPES) expect(KEY_SCOPES).toContain(t);
    const diff = KEY_SCOPES.filter((t) => !PUSHABLE_TYPES.includes(t));
    expect(diff.sort()).toEqual(CAPABILITY_SCOPES.map((s) => s.type).sort());
  });

  it("非事件能力不得出现在 webhook 端点的可勾选类型里", () => {
    // 深度卡是拉取的,没有事件可推。让它出现在勾选框里是一个服务端会拒收的
    // 无意义选项 —— 这正是当初把 market 塞进共用清单时冒出来的那个别扭。
    for (const c of CAPABILITY_SCOPES) {
      expect(BUS_WEBHOOK_TYPES as readonly string[]).not.toContain(c.type);
      expect(PUSHABLE_TYPES).not.toContain(c.type);
    }
  });

  it("端点可勾选的类型 = bus 的 webhook 类型 + strategy —— 两边各自维护必然分叉", () => {
    // strategy 走既有策略投递轨,不是 bus 事件,差集只允许是它。
    const bus = BUS_WEBHOOK_TYPES as readonly string[];
    expect(WEBHOOK_TYPES.filter((t) => !bus.includes(t))).toEqual(["strategy"]);
    for (const t of bus) expect(WEBHOOK_TYPES).toContain(t);
  });

  it("可推送的范围 = 端点可勾选的类型减去不单开范围的事件类型", () => {
    // 合单事件(order)能勾,但不是一个范围:key 的范围和自助开 key 的范围都不变。
    expect(WEBHOOK_TYPES.filter((t) => !PUSHABLE_TYPES.includes(t))).toEqual(
      Object.keys(EVENT_SCOPE),
    );
    for (const t of PUSHABLE_TYPES) expect(WEBHOOK_TYPES).toContain(t);
    expect(KEY_SCOPES).not.toContain("order");
    expect(SELF_SERVE_SCOPES).not.toContain("order");
  });

  it("不单开范围的事件类型按一个已有的可推送范围放行:order 按 large", () => {
    expect(scopeForEvent("order")).toBe("large");
    for (const scope of Object.values(EVENT_SCOPE)) {
      expect(PUSHABLE_TYPES).toContain(scope);
    }
    for (const t of PUSHABLE_TYPES) expect(scopeForEvent(t)).toBe(t);
    expect(scopeLabel("order")).toContain("合单");
    expect(WEBHOOK_TYPE_SCOPES.map((s) => s.type)).toEqual([...WEBHOOK_TYPES]);
  });

  it("未知类型的展示名回落成裸 key,不抛错", () => {
    expect(scopeLabel("nope")).toBe("nope");
    expect(scopeLabel("market")).toContain("深度卡");
    expect(scopeLabel("wallet")).toContain("钱包");
  });

  it("PUSHABLE_SCOPES 与 PUSHABLE_TYPES 同源,顺序一致", () => {
    expect(PUSHABLE_SCOPES.map((s) => s.type)).toEqual([...PUSHABLE_TYPES]);
  });
});
