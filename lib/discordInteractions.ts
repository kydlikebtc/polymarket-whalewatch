import { createPublicKey, verify } from "crypto";
import { z } from "zod";
import type { DB } from "./db";
import { discordCredentials, discordPublicUrl, DiscordSnowflake, getDiscordSettings } from "./discordConfig";
import { getUserByDiscordId } from "./userIdentities";
import { effectiveTierFor } from "./planEntitlements";
import { discordServicesMenu, type DiscordEmbed } from "./discordServices";
export function verifyDiscordSignature(rawBody: string, signature: string, timestamp: string, publicKey: string, nowSec = Math.floor(Date.now() / 1000)): boolean {
    if (!/^\d{10,12}$/.test(timestamp) || !/^[\da-f]{128}$/i.test(signature) || !/^[\da-f]{64}$/i.test(publicKey) || Math.abs(Number(timestamp) - nowSec) > 300)
        return false;
    try {
        const key = createPublicKey({ key: Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), Buffer.from(publicKey, "hex")]), format: "der", type: "spki" });
        return verify(null, Buffer.from(timestamp + rawBody), key, Buffer.from(signature, "hex"));
    }
    catch {
        return false;
    }
}
export interface DiscordInteractionResponse {
    type: number;
    data?: {
        flags?: number;
        content?: string;
        embeds?: DiscordEmbed[];
        allowed_mentions?: {
            parse: string[];
        };
    };
}
const privateReply = (content: string, embeds?: DiscordEmbed[]): DiscordInteractionResponse => ({ type: 4, data: { flags: 64, content: content.slice(0, 1900), ...(embeds?.length ? { embeds } : {}), allowed_mentions: { parse: [] } } });
const Interaction = z.object({ id: DiscordSnowflake, application_id: DiscordSnowflake, type: z.number().int(), token: z.string().min(1).max(300).optional(), guild_id: DiscordSnowflake.optional(), member: z.object({ user: z.object({ id: DiscordSnowflake }) }).optional(), user: z.object({ id: DiscordSnowflake }).optional(), data: z.object({ name: z.string().max(50).optional(), custom_id: z.string().max(100).optional(), options: z.array(z.object({ name: z.string().max(50), value: z.union([z.string().max(300), z.number(), z.boolean()]) })).max(5).optional() }).optional() });
const QUERIES = new Set(["market", "wallet", "strategy", "record", "brief", "pulse", "scan", "consensus", "smart", "accumulation", "disagreement", "selftest", "research"]);
export function handleDiscordInteraction(db: DB, input: unknown, nowSec = Math.floor(Date.now() / 1000)): DiscordInteractionResponse {
    const r = Interaction.safeParse(input);
    if (!r.success)
        return privateReply("请求格式无效。请重新使用斜杠命令。");
    const i = r.data, c = discordCredentials();
    if (i.application_id !== c.applicationId)
        return privateReply("应用不匹配。");
    if (i.type === 1)
        return { type: 1 };
    const existing = db.prepare("SELECT response_json FROM discord_interactions WHERE id=?").get(i.id) as {
        response_json: string;
    } | undefined;
    if (existing)
        return JSON.parse(existing.response_json) as DiscordInteractionResponse;
    return db.transaction(() => {
        const replay = db.prepare("SELECT response_json FROM discord_interactions WHERE id=?").get(i.id) as {
            response_json: string;
        } | undefined;
        if (replay)
            return JSON.parse(replay.response_json) as DiscordInteractionResponse;
        let response: DiscordInteractionResponse;
        const userId = i.member?.user.id ?? i.user?.id;
        const command = i.type === 3 ? i.data?.custom_id?.replace(/^ww:/, "") : i.data?.name;
        const user = userId ? getUserByDiscordId(db, userId) : null;
        const url = discordPublicUrl();
        if (i.guild_id && i.guild_id !== c.guildId)
            response = privateReply("此应用仅服务已配置的官方服务器。");
        else if (!userId || ![2, 3].includes(i.type))
            response = privateReply("不支持此交互。");
        else if (command === "services") {
            const menu = discordServicesMenu();
            response = privateReply(menu.content, menu.embeds);
        }
        else if (command === "help")
            response = privateReply(`使用 /services 查看所有网站服务，包括扫描、共识、发现、拆单、分歧、自测、研究、市场卡、钱包、策略、战绩和市场脉搏。\n/account 查看账户；/membership 查看会员。查询结果仅本人可见。\n网站使用指南：${url}/docs\n网站登录或绑定：${url}/me\n研究用途模拟信号 · 非投资建议 · 只读非托管`);
        else if (!user)
            response = privateReply(`请先登录网站并绑定当前 Discord 账号：${url}/me。已有 Telegram 账户请从账户中心绑定，避免新建独立账户。`);
        else if (user.status !== "active")
            response = privateReply("账户已暂停，查询与会员服务不可用。请联系网站运营者。");
        else if (command === "account" || command === "membership") {
            const tier = effectiveTierFor(user, nowSec);
            const sync = db.prepare("SELECT status FROM discord_role_sync WHERE discord_user_id=?").get(userId) as {
                status: string;
            } | undefined;
            response = privateReply(`账户 #${user.id}\n当前会员：${tier}\n到期：${user.planUntil ? new Date(user.planUntil * 1000).toISOString() : "无固定期限"}\nDiscord 角色：${sync?.status ?? "等待同步"}\n管理会员与连接：${url}/me`);
        }
        else if (["orders", "redeem", "buy"].includes(command ?? ""))
            response = privateReply(`在网站会员中心安全查看订单、购买或兑换：${url}/me。Discord 不接收支付信息或兑换码。`);
        else if (QUERIES.has(command ?? "") && !getDiscordSettings(db).enabled)
            response = privateReply(`Discord 查询服务尚未启用，请在网站查看：${url}`);
        else if (QUERIES.has(command ?? "") && i.token) {
            const options = Object.fromEntries((i.data?.options ?? []).map(o => [o.name, o.value]));
            const valid = command === "market" ? /^0x[\da-f]{64}$/i.test(String(options.condition ?? "")) : command === "wallet" || (command === "selftest" && options.address != null) ? /^0x[\da-f]{40}$/i.test(String(options.address ?? "")) : true;
            if (!valid)
                response = privateReply(command === "market" ? "请提供有效的 0x 市场 condition ID（64 位十六进制）。" : "请提供有效的 0x 钱包地址（40 位十六进制）。");
            else {
                const pending = (db.prepare("SELECT COUNT(*) AS n FROM discord_queries WHERE discord_user_id=? AND status IN ('pending','running') AND expires_at>?").get(userId, nowSec) as {
                    n: number;
                }).n;
                if (pending >= 3)
                    response = privateReply("已有查询在处理中，请稍后再试。");
                else {
                    db.prepare("INSERT INTO discord_queries(interaction_id,discord_user_id,application_id,token,command,options_json,created_at,due_at,expires_at) VALUES(?,?,?,?,?,?,?,?,?)").run(i.id, userId, i.application_id, i.token, command, JSON.stringify(options), nowSec, nowSec, nowSec + 14 * 60);
                    response = { type: 5, data: { flags: 64 } };
                }
            }
        }
        else
            response = privateReply("未知命令。请使用 /help。");
        db.prepare("INSERT INTO discord_interactions(id,response_json,created_at) VALUES(?,?,?)").run(i.id, JSON.stringify(response), nowSec);
        // Keep signed request receipts for the entire token lifetime; expired query tokens are removed separately.
        db.prepare("DELETE FROM discord_interactions WHERE created_at<?").run(nowSec - 86400);
        return response;
    })();
}
