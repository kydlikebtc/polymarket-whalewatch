import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { positionRowToV1 } from "./dataApiV2";
import { openDb } from "./db";
import {
  POSITION_META_FLUSH_MS,
  inferredComboPosition,
  maybeFlushPositionMeta,
  notePositionRow,
  pendingPositionMeta,
  readPositionMeta,
  readPositionMetadata,
  resetPositionMetaForTest,
} from "./positionMeta";

const T0 = Date.UTC(2026, 11, 17, 12, 0, 0);
const row = (o: Record<string, unknown>) => ({
  condition_id: "0xabc",
  outcome_index: 0,
  outcome: "Yes",
  ...o,
});

describe("positionMeta", () => {
  beforeEach(() => resetPositionMetaForTest());
  afterEach(() => resetPositionMetaForTest());

  it("readPositionMetadata:module / module_id / instrument;没有 metadata 为 null", () => {
    expect(
      readPositionMetadata(
        row({ metadata: { module: "binary", module_id: 1 } }),
      ),
    ).toEqual({
      module: "binary",
      moduleId: 1,
      instrument: null,
    });
    expect(
      readPositionMetadata(
        row({
          metadata: {
            module: "directional",
            module_id: 4,
            instrument: { kind: "bucket", index: 2, bucket_count: 5 },
          },
        }),
      ),
    ).toEqual({
      module: "directional",
      moduleId: 4,
      instrument: { kind: "bucket", index: 2, bucketCount: 5 },
    });
    expect(readPositionMetadata(row({}))).toBeNull();
  });

  it("inferredComboPosition:0x03 开头、outcome_index 999、outcome 空串;改过名的 v1 形状同样认", () => {
    expect(inferredComboPosition(row({}))).toBe(false);
    expect(inferredComboPosition(row({ condition_id: "0x03ff" }))).toBe(true);
    expect(inferredComboPosition(row({ outcome_index: 999 }))).toBe(true);
    expect(inferredComboPosition(row({ outcome: " " }))).toBe(true);
    expect(
      inferredComboPosition({
        conditionId: "0x03aa",
        outcomeIndex: 0,
        outcome: "Yes",
      }),
    ).toBe(true);
  });

  it("positionRowToV1 每行记一笔:一致的不计不一致;metadata 说组合单而推断不是(或反过来)计一次并留样本", () => {
    positionRowToV1(row({ metadata: { module: "v1_ctf", module_id: 0 } }));
    positionRowToV1(row({ metadata: { module: "binary", module_id: 1 } }));
    positionRowToV1(
      row({
        condition_id: "0x03aa",
        outcome_index: 999,
        outcome: "",
        metadata: { module: "combo", module_id: 3 },
      }),
    );
    positionRowToV1(row({ metadata: { module: "combo", module_id: 3 } }));
    positionRowToV1(row({ condition_id: "0x03bb" }));
    const day = [...pendingPositionMeta().values()][0];
    expect(day).toMatchObject({
      rows: 5,
      withMeta: 4,
      withModule: 4,
      comboByMeta: 2,
      comboInferred: 2,
      mismatch: 1,
      modules: { v1_ctf: 1, binary: 1, combo: 2 },
    });
    expect(day.samples).toEqual([
      {
        conditionId: "0xabc",
        module: "combo",
        outcomeIndex: 0,
        outcome: "Yes",
      },
    ]);
  });

  it("落盘 60 秒节流、按天累加、modules 合并;近 7 天读数给不一致比例;超过 90 天的删掉", () => {
    const db = openDb(":memory:");
    db.prepare(
      "INSERT INTO position_meta_day (day, rows, updated_at) VALUES ('2026-09-01', 5, 0)",
    ).run();
    notePositionRow(row({ metadata: { module: "binary" } }), T0);
    expect(maybeFlushPositionMeta(db, T0)).toBe(1);
    notePositionRow(row({ metadata: { module: "binary" } }), T0 + 1000);
    notePositionRow(row({ metadata: { module: "combo" } }), T0 + 1000);
    expect(maybeFlushPositionMeta(db, T0 + 1000)).toBe(0);
    expect(maybeFlushPositionMeta(db, T0 + POSITION_META_FLUSH_MS)).toBe(1);
    const s = readPositionMeta(db, 7, T0 + POSITION_META_FLUSH_MS);
    expect(s).toMatchObject({
      days: 1,
      since: "2026-12-17",
      rows: 3,
      withModule: 3,
      mismatch: 1,
      modules: { binary: 2, combo: 1 },
    });
    expect(s.mismatchRate).toBeCloseTo(1 / 3);
    expect(
      db
        .prepare(
          "SELECT COUNT(*) AS n FROM position_meta_day WHERE day = '2026-09-01'",
        )
        .get(),
    ).toEqual({ n: 0 });
    db.close();
  });

  it("没有读数时比例为 null", () => {
    const db = openDb(":memory:");
    expect(readPositionMeta(db, 7, T0)).toMatchObject({
      rows: 0,
      days: 0,
      since: null,
      mismatchRate: null,
    });
    db.close();
  });
});
