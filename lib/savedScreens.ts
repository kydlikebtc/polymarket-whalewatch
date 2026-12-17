import { z } from "zod";
import type { DB } from "./db";
import {
  isScreenPreset,
  parseScreenParams,
  SCREEN_LIMIT,
  SCREEN_NAME_MAX,
  SCREEN_PRESETS,
  type SavedScreen,
} from "./savedScreensRules";

// 保存的机会榜筛选(Y23 / T14,2026-12-17):登录用户把机会榜上的一个预设和筛选条存下来,下次一点就回到
// 这个样子;其中两个预设能变成提醒规则(lib/savedScreensRules.ts 的 screenRuleHref,预填表单、用户确认保存)。
// 表在 lib/savedScreensSchema.ts。只存「打开时的样子」,不发任何东西。

export const SavedScreenInput = z.object({
  id: z.number().int().positive().optional(),
  name: z.string().trim().min(1).max(SCREEN_NAME_MAX),
  preset: z.enum(SCREEN_PRESETS),
  params: z.unknown().optional(),
});

/** 一条请求被拒的原因,文案直接给页面。 */
export class SavedScreenError extends Error {
  constructor(
    message: string,
    readonly code: "limit" | "missing",
  ) {
    super(message);
    this.name = "SavedScreenError";
  }
}

interface Row {
  id: number;
  name: string;
  preset: string;
  params: string;
  created_at: number;
  updated_at: number;
}

function toScreen(r: Row): SavedScreen | null {
  if (!isScreenPreset(r.preset)) return null;
  let params: unknown = null;
  try {
    params = JSON.parse(r.params);
  } catch {
    // 读不出来按默认参数打开
  }
  return {
    id: r.id,
    name: r.name,
    preset: r.preset,
    params: parseScreenParams(params),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

/** 一个用户保存的筛选,先存的在前。回退后的代码不认识的预设不列(行留着)。 */
export function listSavedScreens(db: DB, userId: number): SavedScreen[] {
  const rows = db
    .prepare(
      "SELECT id,name,preset,params,created_at,updated_at FROM saved_screens WHERE user_id=? ORDER BY id",
    )
    .all(userId) as Row[];
  return rows.map(toScreen).filter((s): s is SavedScreen => s !== null);
}

/**
 * 新建或改一条(带 id 是改,只能改自己的)。新建时已经有 SCREEN_LIMIT 条就拒绝。
 * 数和插在同一个写事务里,两个请求同时到也不会超过上限。
 */
export function saveSavedScreen(
  db: DB,
  userId: number,
  input: unknown,
  nowSec = Math.floor(Date.now() / 1000),
): SavedScreen {
  const v = SavedScreenInput.parse(input);
  const params = JSON.stringify(parseScreenParams(v.params));
  const id = db
    .transaction((): number => {
      if (v.id) {
        const r = db
          .prepare(
            "UPDATE saved_screens SET name=?, preset=?, params=?, updated_at=? WHERE id=? AND user_id=?",
          )
          .run(v.name, v.preset, params, nowSec, v.id, userId);
        if (!r.changes) throw new SavedScreenError("这条筛选不存在", "missing");
        return v.id;
      }
      const { n } = db
        .prepare("SELECT COUNT(*) AS n FROM saved_screens WHERE user_id=?")
        .get(userId) as { n: number };
      if (n >= SCREEN_LIMIT) {
        throw new SavedScreenError(
          `最多保存 ${SCREEN_LIMIT} 条筛选，请先在个人页删掉一条`,
          "limit",
        );
      }
      return Number(
        db
          .prepare(
            "INSERT INTO saved_screens(user_id,name,preset,params,created_at,updated_at) VALUES(?,?,?,?,?,?)",
          )
          .run(userId, v.name, v.preset, params, nowSec, nowSec)
          .lastInsertRowid,
      );
    })
    .immediate();
  const row = db
    .prepare(
      "SELECT id,name,preset,params,created_at,updated_at FROM saved_screens WHERE id=?",
    )
    .get(id) as Row;
  return toScreen(row)!;
}

export function deleteSavedScreen(db: DB, userId: number, id: number): boolean {
  return (
    db
      .prepare("DELETE FROM saved_screens WHERE id=? AND user_id=?")
      .run(id, userId).changes > 0
  );
}
