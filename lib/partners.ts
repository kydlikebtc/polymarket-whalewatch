import type { DB } from "./db";
import {
  cleanPairs,
  marketUrlWith,
  parseReferralLink,
  type ReferralPairs,
} from "./polymarketLinks";

// 合作方（Builder 合作包，Y32，T25；docs/plans/2026-12-17-y-series-phase3.md「T25 Builder 合作包」）。
//
// 下单机器人和交易终端接我们的信号，成交记在它们自己的 builder 码上。一把 API key 最多一个合作方，
// 合作方存一组它自己的下单链接参数（管理页贴一个 Polymarket 分享链接，和推荐链接同一套校验）。用在
// 两处，都只对它自己：
//   - 发给这把 key 的 Webhook（bus 事件）和实时流（item、order）多一个 links 字段，links.trade 是带
//     它参数的事件页链接。没有合作方记录的 key（包括全部老 key）收到的东西逐字节不变 —— 字段不是
//     null，是根本不出现。
//   - 小组件 /embed/smart-money/{conditionId}?partner=<合作方 id>：下单按钮带它的参数。id 不对就用本站
//     的推荐参数，不报错。

/** 合作方名字最长多少字。 */
export const PARTNER_NAME_MAX = 80;
/** 备注最长多少字。 */
export const PARTNER_NOTE_MAX = 500;

export interface Partner {
  id: number;
  keyId: number;
  name: string;
  /** 它自己的下单链接参数（预测盘）；空 = 链接不带参数。 */
  params: ReferralPairs;
  /** 当初贴进来的链接（只给管理页看）。 */
  source: string | null;
  createdAt: number;
  updatedAt: number;
  note: string | null;
}

type Row = {
  id: number;
  key_id: number;
  name: string;
  link_params: string;
  created_at: number;
  updated_at: number;
  note: string | null;
};

function fromRow(r: Row): Partner {
  let params: ReferralPairs = [];
  let source: string | null = null;
  try {
    const j = JSON.parse(r.link_params) as Record<string, unknown>;
    params = cleanPairs(j.prediction);
    source = typeof j.source === "string" ? j.source : null;
  } catch {
    // 坏值当没填:链接不带参数,不让一行坏数据挡住投递。
  }
  return {
    id: r.id,
    keyId: r.key_id,
    name: r.name,
    params,
    source,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    note: r.note,
  };
}

export function listPartners(db: DB): Partner[] {
  return (db.prepare("SELECT * FROM partners ORDER BY id").all() as Row[]).map(
    fromRow,
  );
}

export function getPartner(db: DB, id: number): Partner | null {
  if (!Number.isSafeInteger(id) || id <= 0) return null;
  const r = db.prepare("SELECT * FROM partners WHERE id = ?").get(id) as
    | Row
    | undefined;
  return r ? fromRow(r) : null;
}

/** 这把 key 的合作方;没有是 null(投递和实时流每次都问,走 key_id 的唯一索引)。 */
export function partnerForKey(db: DB, keyId: number | null): Partner | null {
  if (keyId == null) return null;
  const r = db.prepare("SELECT * FROM partners WHERE key_id = ?").get(keyId) as
    | Row
    | undefined;
  return r ? fromRow(r) : null;
}

export interface PartnerInput {
  /** 改哪一个;不给 = 新建。 */
  id?: number | null;
  keyId: number;
  name: string;
  /** 一个 Polymarket 分享链接,只取其中的查询参数;null 或空串 = 不带参数。 */
  link: string | null;
  note?: string | null;
}

export type PartnerSave =
  | { ok: true; partner: Partner; dropped: string[] }
  | { ok: false; status: 400 | 404 | 409; error: string };

/** 新建或改一个合作方。key 要存在且没吊销;一把 key 只能挂一个合作方。 */
export function savePartner(
  db: DB,
  input: PartnerInput,
  nowSec: number = Math.floor(Date.now() / 1000),
): PartnerSave {
  const name = input.name.trim();
  if (name === "" || name.length > PARTNER_NAME_MAX) {
    return {
      ok: false,
      status: 400,
      error: `名字要 1–${PARTNER_NAME_MAX} 个字`,
    };
  }
  const note = (input.note ?? "").trim();
  if (note.length > PARTNER_NOTE_MAX) {
    return {
      ok: false,
      status: 400,
      error: `备注最多 ${PARTNER_NOTE_MAX} 个字`,
    };
  }
  const key = db
    .prepare("SELECT id FROM api_keys WHERE id = ? AND revoked_at IS NULL")
    .get(input.keyId) as { id: number } | undefined;
  if (!key) {
    return { ok: false, status: 404, error: "没有这把 key,或者已经吊销" };
  }
  let params: ReferralPairs = [];
  let dropped: string[] = [];
  const link = (input.link ?? "").trim();
  if (link !== "") {
    const parsed = parseReferralLink(link);
    if (!parsed.ok) return { ok: false, status: 400, error: parsed.error };
    params = parsed.pairs;
    dropped = parsed.dropped;
  }
  const json = JSON.stringify({
    prediction: params,
    ...(link !== "" ? { source: link } : {}),
  });
  const taken = db
    .prepare("SELECT id FROM partners WHERE key_id = ?")
    .get(input.keyId) as { id: number } | undefined;
  if (taken && taken.id !== (input.id ?? null)) {
    return {
      ok: false,
      status: 409,
      error: `这把 key 已经是合作方 #${taken.id} 的了`,
    };
  }
  let id: number;
  if (input.id != null) {
    const r = db
      .prepare(
        "UPDATE partners SET key_id = ?, name = ?, link_params = ?, note = ?, updated_at = ? WHERE id = ?",
      )
      .run(input.keyId, name, json, note || null, nowSec, input.id);
    if (r.changes === 0) {
      return { ok: false, status: 404, error: "没有这个合作方" };
    }
    id = input.id;
  } else {
    id = Number(
      db
        .prepare(
          "INSERT INTO partners (key_id, name, link_params, created_at, updated_at, note) VALUES (?, ?, ?, ?, ?, ?)",
        )
        .run(input.keyId, name, json, nowSec, nowSec, note || null)
        .lastInsertRowid,
    );
  }
  return { ok: true, partner: getPartner(db, id)!, dropped };
}

export function deletePartner(db: DB, id: number): boolean {
  return db.prepare("DELETE FROM partners WHERE id = ?").run(id).changes > 0;
}

/** 载荷里给合作方的链接。 */
export interface PartnerLinks {
  /** 带合作方下单参数的 Polymarket 事件页链接;这件事没有事件 slug 时是 null。 */
  trade: string | null;
}

export function partnerLinks(
  eventSlug: string | null | undefined,
  partner: Pick<Partner, "params">,
): PartnerLinks {
  return {
    trade: eventSlug ? marketUrlWith(eventSlug, partner.params) : null,
  };
}
