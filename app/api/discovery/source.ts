import { openDb } from "../../../lib/db";
import {
  buildDiscoveryView,
  readDiscoverySlowParts,
  splitEvidence,
  type DiscoverySlowParts,
} from "../../../lib/discoveryView";
import { packJson, type PackedJson } from "../../../lib/packedJson";
import { createStaleCache } from "../../../lib/promiseCache";

// 发现页两个接口(行、证据明细)共用的那一次计算(下一轮优化 R12,2026-12-24)。
//
// 在这之前每次打开发现页都现算一遍:渠道记分卡、名人堂、交易风格各把全部告警扫一遍,线上要三四秒,
// 期间别的请求都在等;响应 1.7 MB,一多半是展开一行才看得到的证据明细。现在:
//   - 那三样半小时算一次,过期了先给旧的,回头再算;
//   - 漏斗和名单一分钟算一次(引擎 5 分钟写一轮证据),同样先给旧的;
//   - 证据明细单独一个接口,页面展开一行或者搜索时才取。
const MIN = 60_000;
const slowParts = createStaleCache<DiscoverySlowParts>(30 * MIN, 24 * 60 * MIN);
const packs = createStaleCache<{ rows: PackedJson; evidence: PackedJson }>(
  MIN,
  15 * MIN,
);

const path = (): string => process.env.DASH_DB ?? "data.sqlite";

function withDb<T>(read: (db: ReturnType<typeof openDb>) => T): T {
  const db = openDb(path());
  try {
    return read(db);
  } finally {
    db.close();
  }
}

export function discoveryPacks(): Promise<{
  rows: PackedJson;
  evidence: PackedJson;
}> {
  return packs(path(), async () => {
    const slow = await slowParts(path(), () =>
      withDb((db) => readDiscoverySlowParts(db)),
    );
    const view = withDb((db) => buildDiscoveryView(db, undefined, slow));
    const { rows, evidence } = splitEvidence(view);
    return { rows: packJson(rows), evidence: packJson({ evidence }) };
  });
}
