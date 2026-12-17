import { describe, expect, it, vi } from "vitest";
import { openDb } from "./db";
import {
  deleteDiscordRoute,
  upsertDiscordRoute,
  upsertDiscordTarget,
} from "./discordConfig";
import { setHedgeTagPush } from "./hedgeLegs";
import { getOrderEngineConfig, setOrderEngineConfig } from "./orders/config";
import { setEntityPublic } from "./sameEntity";
import { logSwitch, readLastChanges, readSwitchHistory } from "./switchLog";
import { addTarget, setPaused, updateTarget } from "./tgTargets";

// 开关改动记录（Y2）：各开关自己的写入函数记，前后一样不记。

const T0 = Date.UTC(2026, 11, 17) / 1000;

describe("switch_log", () => {
  it("前后一样不记；最近一次按编号取", () => {
    const db = openDb(":memory:");
    expect(logSwitch(db, "x", "关", "关")).toBe(false);
    logSwitch(db, "x", "关", "开", "管理员", T0);
    logSwitch(db, "x", "开", "关", "管理员", T0 + 60);
    logSwitch(db, "y", null, "开", "管理员", T0 + 30);
    const last = readLastChanges(db);
    expect(last.x).toMatchObject({ from: "开", to: "关", at: T0 + 60 });
    expect(last.y.from).toBeNull();
    expect(readSwitchHistory(db, "x").map((c) => c.to)).toEqual(["关", "开"]);
  });

  it("合单引擎：只记真变了的开关；合单推送按「引擎开着且 push 是 on」算", () => {
    const db = openDb(":memory:");
    const cfg = getOrderEngineConfig(db);
    setOrderEngineConfig(db, { ...cfg, enabled: true }, T0);
    expect(readLastChanges(db)).toEqual({});
    setOrderEngineConfig(
      db,
      { ...getOrderEngineConfig(db), push: "on", mainBasis: "order" },
      T0 + 10,
    );
    const last = readLastChanges(db);
    expect(Object.keys(last).sort()).toEqual(["main_basis", "order_push"]);
    expect(last.order_push).toMatchObject({
      from: "关",
      to: "开",
      at: T0 + 10,
    });
    expect(last.main_basis).toMatchObject({ from: "逐笔", to: "合单" });
    setOrderEngineConfig(
      db,
      { ...getOrderEngineConfig(db), enabled: false },
      T0 + 20,
    );
    expect(readLastChanges(db).order_push).toMatchObject({
      from: "开",
      to: "关",
    });
  });

  it("对冲腿、疑似同一人：翻了才记", () => {
    const db = openDb(":memory:");
    setHedgeTagPush(db, false);
    setEntityPublic(db, true);
    setEntityPublic(db, true);
    const last = readLastChanges(db);
    expect(last.hedge_tag).toBeUndefined();
    expect(readSwitchHistory(db, "same_entity_public")).toHaveLength(1);
  });

  it("全站总览外发：Telegram 目标勾 overview、暂停，Discord 路由增删都记", () => {
    const db = openDb(":memory:");
    const id = addTarget(db, { label: "a", botToken: "t", chatId: "1" });
    expect(readLastChanges(db).overview_outlets).toBeUndefined();
    updateTarget(db, id, { kinds: { overview: true } });
    expect(readLastChanges(db).overview_outlets).toMatchObject({
      from: "关",
      to: "开（Telegram 1 · Discord 0）",
    });
    setPaused(db, id, true);
    expect(readLastChanges(db).overview_outlets.to).toBe("关");
    vi.stubEnv("DISCORD_GUILD_ID", "123456789012345678");
    const target = upsertDiscordTarget(db, {
      label: "c",
      guildId: "123456789012345678",
      channelId: "123456789012345679",
      audience: "dev",
    });
    const route = upsertDiscordRoute(db, {
      targetId: target,
      kind: "overview",
    });
    expect(readLastChanges(db).overview_outlets.to).toBe(
      "开（Telegram 0 · Discord 1）",
    );
    deleteDiscordRoute(db, route);
    expect(readSwitchHistory(db, "overview_outlets")).toHaveLength(4);
    vi.unstubAllEnvs();
  });
});
