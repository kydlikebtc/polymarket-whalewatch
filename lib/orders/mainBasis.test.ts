import { describe, expect, it } from "vitest";
import { openDb, type DB } from "../db";
import { settleWon } from "../outcomeStats";
import { formatRecordLine, walletSignalRecord } from "../signalRecord";
import type { Trade } from "../types";
import {
  DEFAULT_ORDER_ENGINE,
  getOrderEngineConfig,
  normalizeOrderEngineConfig,
  setOrderEngineConfig,
} from "./config";
import { fakeWallet } from "./fixtures/dec03";
import { DEC03_END, runDec03 } from "./fixtures/dec03Run";
import {
  mainBasisField,
  pushRecordLine,
  walletRecordLineFor,
} from "./mainBasis";
import {
  loadWalletRecordLayers,
  walletOrderSignalRecord,
} from "./recordLayers";

// 主口径（闸门 B 之后）。验收：
//   1. 默认逐笔：推送里的战绩行和改动前同一个调用、同一行字；两个站内战绩接口不多字段；
//   2. 切到合单：战绩行写「该钱包按合单」，读数就是钱包页三层表合单那一行；
//   3. 配置：认不出来的值按逐笔；管理接口只认 fill、order；随时能切回。

/** 这个代币的告警按 rp 结算，won 按每一行自己的成交价判。 */
function settleAsset(db: DB, asset: string, rp: number): void {
  const rows = db.prepare("SELECT id, payload FROM alerts").all() as {
    id: number;
    payload: string;
  }[];
  const put = db.prepare(
    `INSERT OR REPLACE INTO alert_outcomes (alert_id, resolved, resolution_price, won, checked_at)
     VALUES (?, 1, ?, ?, 0)`,
  );
  for (const r of rows) {
    const p = JSON.parse(r.payload) as Trade;
    if (p.asset !== asset) continue;
    const won = settleWon(p.side, p.price, rp);
    put.run(r.id, rp, won == null ? null : won ? 1 : 0);
  }
}

async function caseA(): Promise<DB> {
  const db = openDb(":memory:");
  await runDec03(db, true);
  settleAsset(db, "61872865", 1);
  return db;
}

describe("验收 1 · 默认逐笔，逐字节不变", () => {
  it("默认配置是逐笔；推送的战绩行就是原来那个调用", async () => {
    const db = await caseA();
    expect(DEFAULT_ORDER_ENGINE.mainBasis).toBe("fill");
    expect(getOrderEngineConfig(db).mainBasis).toBe("fill");
    const w = fakeWallet(5);
    const before = formatRecordLine(
      "该钱包",
      walletSignalRecord(db, w, { nowSec: DEC03_END }),
    );
    expect(before).toBe("📐 该钱包 30d 信号:4/4 中（样本不足）");
    expect(pushRecordLine(db, w, DEC03_END)).toBe(before);
    // 没有已结算样本的钱包：两种口径都不写这一行。
    expect(pushRecordLine(db, fakeWallet(999), DEC03_END)).toBeNull();
    expect(
      walletRecordLineFor(db, fakeWallet(999), DEC03_END, "order"),
    ).toBeNull();
    db.close();
  });

  it("站内战绩接口不多字段", () => {
    const db = openDb(":memory:");
    expect(mainBasisField(db)).toEqual({});
    db.close();
  });
});

describe("验收 2 · 切到合单", () => {
  it("战绩行写「该钱包按合单」，读数是三层表合单那一行；切回逐笔回到原来那行", async () => {
    const db = await caseA();
    const w = fakeWallet(5);
    setOrderEngineConfig(
      db,
      { ...getOrderEngineConfig(db), mainBasis: "order" },
      DEC03_END,
    );
    const layers = loadWalletRecordLayers(db, w, DEC03_END).layers;
    expect(walletOrderSignalRecord(db, w, DEC03_END)).toEqual(layers.order);
    expect(pushRecordLine(db, w, DEC03_END)).toBe(
      "📐 该钱包按合单 30d 信号:1/1 中（样本不足）",
    );
    expect(mainBasisField(db)).toEqual({ mainBasis: "order" });

    setOrderEngineConfig(
      db,
      { ...getOrderEngineConfig(db), mainBasis: "fill" },
      DEC03_END,
    );
    expect(pushRecordLine(db, w, DEC03_END)).toBe(
      "📐 该钱包 30d 信号:4/4 中（样本不足）",
    );
    expect(mainBasisField(db)).toEqual({});
    db.close();
  });

  it("合单层读失败时回落到逐笔那一行（标签照旧，不把逐笔的数写成合单）", async () => {
    const db = await caseA();
    const w = fakeWallet(5);
    db.exec("DROP TABLE order_fills");
    expect(walletRecordLineFor(db, w, DEC03_END, "order")).toBe(
      "📐 该钱包 30d 信号:4/4 中（样本不足）",
    );
    db.close();
  });
});

describe("验收 3 · 配置", () => {
  it("只认 fill、order，别的值按逐笔", () => {
    expect(normalizeOrderEngineConfig({ mainBasis: "order" }).mainBasis).toBe(
      "order",
    );
    for (const v of ["fill", "ORDER", 1, true, null, undefined]) {
      expect(normalizeOrderEngineConfig({ mainBasis: v }).mainBasis).toBe(
        "fill",
      );
    }
  });
});
