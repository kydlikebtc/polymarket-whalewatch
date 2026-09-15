// 对外信号:本机签发订户 key(不经 HTTP,直接写库)。
//   npx tsx scripts/issue-key.ts <label> [realtime|delayed]
// 服务器上跑在容器里时:
//   docker compose exec whalewatch npx tsx scripts/issue-key.ts "订户A" realtime
import "dotenv/config";
import { issueApiKey } from "../lib/apiKeys";
import { openDb } from "../lib/db";
import { ensureDevUser } from "../lib/users";

const [label, tierRaw] = process.argv.slice(2);
if (!label) {
  console.error(
    "用法: npx tsx scripts/issue-key.ts <label> [realtime|delayed](默认 delayed)",
  );
  process.exit(1);
}
const tier = tierRaw === "realtime" ? "realtime" : "delayed";
if (tierRaw && tierRaw !== "realtime" && tierRaw !== "delayed") {
  console.error(`未知 tier "${tierRaw}" — 已按 delayed 签发(宁降级不越权)`);
}

const db = openDb(process.env.DASH_DB ?? "data.sqlite");
try {
  // 每个 key 必有主(2026-09-15 批次 3):按 label 取/建一个 dev 用户。
  // 与 /api/admin/keys 和存量迁移共用 ensureDevUser —— 同 label 复用同一账号。
  const owner = ensureDevUser(db, label, Math.floor(Date.now() / 1000));
  const issued = issueApiKey(db, { label, tier, ownerUserId: owner.id });
  console.log(
    `✅ 已签发 #${issued.id} · ${label} · ${tier} · 归属 dev 用户 #${owner.id}`,
  );
  console.log(`   ${issued.key}`);
  console.log("   明文只显示这一次,库中仅存 sha256 — 请立即保存并交付订户。");
  console.log("   吊销: DELETE /api/admin/keys?id=" + issued.id);
} finally {
  db.close();
}
