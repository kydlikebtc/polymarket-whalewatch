import type { DB } from "./db";
import { createHash } from "crypto";
import { DiscordSnowflake, discordCredentials, discordInstallUrl, discordPublicUrl, discordPublicDelaySec, getDiscordSettings, setDiscordSettings, listDiscordTargets, upsertDiscordTarget, upsertDiscordRoute, type DiscordKind } from "./discordConfig";
import { discordRequest, type DiscordClientDeps } from "./discordClient";
import { assertSafeMembershipRoles, type DiscordRole } from "./discordRoles";
export const DISCORD_COMMANDS = [
    { name: "help", description: "查询帮助与网站入口" },
    { name: "account", description: "仅自己可见的账户信息" },
    { name: "membership", description: "会员与角色同步状态" },
    { name: "services", description: "所有网站服务与能力说明" },
    { name: "scan", description: "查询最近大额成交告警台账摘要" },
    { name: "consensus", description: "查询已落库聪明钱共识摘要" },
    { name: "smart", description: "查询钱包发现漏斗与聪明钱池" },
    { name: "accumulation", description: "查询部分已缓存市场的拆单累计摘要" },
    { name: "disagreement", description: "查询部分已缓存市场的聪明钱分歧" },
    { name: "selftest", description: "用缓存战绩进行钱包自测或打开网页", options: [{ type: 3, name: "address", description: "可选：0x 开头的钱包地址", required: false, min_length: 42, max_length: 42 }] },
    { name: "research", description: "查询渠道研究摘要与校准页面入口" },
    { name: "pulse", description: "查询最近完整 UTC 日市场脉搏" },
    { name: "market", description: "查询市场信号卡", options: [{ type: 3, name: "condition", description: "0x 开头的市场 condition ID", required: true, min_length: 66, max_length: 66 }] },
    { name: "wallet", description: "查询钱包缓存战绩与近期信号", options: [{ type: 3, name: "address", description: "0x 开头的钱包地址", required: true, min_length: 42, max_length: 42 }] },
    { name: "strategy", description: "查询公开策略动态" },
    { name: "record", description: "查询公开发出信号的战绩" },
    { name: "brief", description: "查询最新完整 UTC 日市场简报" },
].map(c => ({ ...c, type: 1, default_member_permissions: null, dm_permission: false }));
type ChannelSpec = {
    key: string;
    name: string;
    parent: string | null;
    audience: "public" | "member" | "staff";
    kind?: DiscordKind;
    chat?: boolean;
    topic?: string;
};
const CHANNELS: ChannelSpec[] = [
    { key: "welcome", name: "WhaleWatch · 入门", parent: null, audience: "public" },
    { key: "start", name: "开始使用", parent: "welcome", audience: "public", topic: "从这里了解 WhaleWatch、连接网站账户与选择服务。" },
    { key: "membership", name: "会员中心", parent: "welcome", audience: "public", topic: "管理会员、订单与兑换。已有网站账户请先登录原账户，再连接 Discord。" },
    { key: "announcements", name: "公告", parent: "welcome", audience: "public", topic: "WhaleWatch 服务更新、维护通知与社区公告。" },
    { key: "public", name: "WhaleWatch · 公开体验", parent: null, audience: "public" },
    { key: "public-signals", name: "公开信号", parent: "public", audience: "public", kind: "large", topic: "延迟公开的大额成交信号；查看原始市场与事实摘要。" },
    { key: "public-record", name: "公开战绩", parent: "public", audience: "public", kind: "strategy_settle", topic: "已发布策略信号的结算记录；模拟结果与统计口径以网站说明为准。" },
    { key: "member", name: "WhaleWatch · 会员实时", parent: null, audience: "member" },
    { key: "large", name: "大额成交", parent: "member", audience: "member", kind: "large", topic: "会员大额成交通知：市场、方向、金额与关联钱包。" },
    { key: "consensus", name: "聪明钱共识", parent: "member", audience: "member", kind: "consensus", topic: "会员聪明钱共识通知：多个钱包的同向交易与市场信号。" },
    { key: "strategy", name: "策略动态", parent: "member", audience: "member", kind: "strategy_entry", topic: "已启用策略的信号与结算动态；完整记录在网站查看。" },
    { key: "cohort", name: "新钱包异动", parent: "member", audience: "member", kind: "cohort", topic: "新钱包与同批钱包异动通知，附观察依据和关联市场。" },
    { key: "discovery", name: "聪明钱发现", parent: "member", audience: "member", kind: "discovery", topic: "钱包发现与聪明钱候选通知；筛选方法和战绩在网站查看。" },
    { key: "research", name: "WhaleWatch · 研究与服务", parent: null, audience: "member" },
    { key: "pulse", name: "每日简报", parent: "research", audience: "member", kind: "pulse", topic: "完整 UTC 日的市场脉搏与重点市场摘要。" },
    { key: "reports", name: "战报与周报", parent: "research", audience: "member", kind: "scorecard", topic: "策略战报与每周复盘，保留样本范围和统计口径。" },
    { key: "tools", name: "工具查询", parent: "research", audience: "member", topic: "使用 /services 浏览服务；市场、钱包和研究查询结果仅调用者可见。" },
    { key: "chat", name: "交流", parent: "research", audience: "member", chat: true, topic: "会员交流市场观察与研究方法。每条消息间隔 5 秒。" },
    { key: "ops", name: "WhaleWatch · 运营", parent: null, audience: "staff" },
    { key: "health", name: "系统告警", parent: "ops", audience: "staff", topic: "运营专用：服务检查、投递故障与维护记录。" },
    { key: "role-errors", name: "会员同步异常", parent: "ops", audience: "staff", topic: "运营专用：会员身份组同步问题与处理记录。" },
];
type Overwrite = {
    id: string;
    type: number;
    allow: string;
    deny: string;
};
export interface DiscordChannel {
    id: string;
    guild_id?: string;
    name?: string;
    type: number;
    parent_id?: string | null;
    topic?: string | null;
    position?: number;
    permission_overwrites?: Overwrite[];
}
function saved(db: DB, key: string): string | null { return (db.prepare("SELECT discord_id FROM discord_resources WHERE resource_key=?").get(key) as {
    discord_id: string;
} | undefined)?.discord_id ?? null; }
function remember(db: DB, key: string, id: string, now: number) { db.prepare("INSERT INTO discord_resources(resource_key,discord_id,updated_at) VALUES(?,?,?) ON CONFLICT(resource_key) DO UPDATE SET discord_id=excluded.discord_id,updated_at=excluded.updated_at").run(key, id, now); }
function overwrites(spec: ChannelSpec, guild: string, bot: string, member: string, dev: string, staff: string): Overwrite[] {
    const out: Overwrite[] = [{ id: guild, type: 0, allow: spec.audience === "public" ? "1024" : "0", deny: spec.audience === "public" ? "2048" : "3072" }, { id: bot, type: 1, allow: "84992", deny: "0" }, { id: staff, type: 0, allow: "3072", deny: "0" }];
    if (spec.audience === "member")
        for (const role of [member, dev])
            out.push({ id: role, type: 0, allow: spec.chat ? "3072" : "1024", deny: spec.chat ? "0" : "2048" });
    return out;
}
export function discordMemberPanel() {
    const url = discordPublicUrl();
    return { content: "**WhaleWatch 会员中心**\n网站、Telegram 与 Discord 共用一份账户权益。已有账户请在网站绑定 Discord。账户信息与查询结果仅本人可见。", allowed_mentions: { parse: [] }, components: [{ type: 1, components: [{ type: 2, style: 1, label: "我的会员", custom_id: "ww:membership" }, { type: 2, style: 2, label: "我的账户", custom_id: "ww:account" }, { type: 2, style: 2, label: "我的订单", custom_id: "ww:orders" }] }, { type: 1, components: [{ type: 2, style: 2, label: "兑换会员", custom_id: "ww:redeem" }, { type: 2, style: 2, label: "购买会员", custom_id: "ww:buy" }, { type: 2, style: 5, label: "进入网站", url: `${url}/me` }] }] };
}
/** Preview has zero HTTP side effects. Apply converges resources and overwrites before publishing a panel. */
export async function setupDiscordGuild(db: DB, deps: DiscordClientDeps & {
    apply?: boolean;
    nowSec?: number;
} = {}) {
    const c = discordCredentials(), now = deps.nowSec ?? Math.floor(Date.now() / 1000);
    const operations = ["确保 WhaleWatch Member / Dev / Staff 三个无全局权限角色", ...CHANNELS.map(s => `${s.audience === "public" ? "公开" : "私有"}${s.parent ? "频道" : "分类"}：${s.name}`), `覆盖注册 ${DISCORD_COMMANDS.length} 个官方服务器命令`, "创建或更新会员面板", "登记目标和路由（保持全局启用状态不变）"];
    if (!deps.apply)
        return { apply: false, operations, installUrl: discordInstallUrl(), guildId: c.guildId || null };
    if (!DiscordSnowflake.safeParse(c.guildId).success || !DiscordSnowflake.safeParse(c.applicationId).success || !(deps.botToken ?? c.botToken) || !discordPublicUrl())
        throw new Error("Configure Discord application, guild, bot token and PUBLIC_URL before applying setup");
    // A shared lease prevents simultaneous CLI/admin setup from creating duplicate resources.
    const claimed = db.transaction(() => { const lock = db.prepare("SELECT value FROM discord_state WHERE key='setup_lock_until'").get() as {
        value: string;
    } | undefined; if (Number(lock?.value ?? 0) > now)
        return false; db.prepare("INSERT INTO discord_state(key,value) VALUES('setup_lock_until',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(String(now + 300)); return true; })();
    if (!claimed)
        throw new Error("Discord setup is already running; retry shortly");
    try {
        const roles = await discordRequest<DiscordRole[]>(`/guilds/${c.guildId}/roles`, "GET", undefined, deps);
        const channels = await discordRequest<DiscordChannel[]>(`/guilds/${c.guildId}/channels`, "GET", undefined, deps);
        const me = await discordRequest<{
            id: string;
        }>("/users/@me", "GET", undefined, deps);
        DiscordSnowflake.parse(me.id);
        remember(db, "bot-user", me.id, now);
        const roleIds: Record<string, string> = {};
        const cfg = getDiscordSettings(db);
        for (const [key, name] of [["member", "WhaleWatch Member"], ["dev", "WhaleWatch Dev"], ["staff", "WhaleWatch Staff"]]) {
            const configured = key === "member" ? cfg.memberRoleId : key === "dev" ? cfg.devRoleId : "";
            const id = configured || saved(db, `role:${key}`);
            let role = id ? roles.find(r => r.id === id) : undefined;
            if (configured && !role)
                throw new Error("Configured membership role no longer exists; clear it before setup");
            if (!role) {
                const matches = roles.filter(r => r.name === name && !r.managed);
                if (matches.length > 1)
                    throw new Error("Ambiguous existing Discord role name");
                role = matches[0];
            }
            if (role)
                assertSafeMembershipRoles(roles, [role.id], c.guildId);
            else {
                role = await discordRequest<DiscordRole>(`/guilds/${c.guildId}/roles`, "POST", { name, permissions: "0", mentionable: false, hoist: false }, deps);
                roles.push(role);
            }
            DiscordSnowflake.parse(role.id);
            roleIds[key] = role.id;
            remember(db, `role:${key}`, role.id, now);
        }
        setDiscordSettings(db, { memberRoleId: roleIds.member, devRoleId: roleIds.dev });
        const channelIds: Record<string, string> = {};
        for (const spec of CHANNELS) {
            const parent = spec.parent ? channelIds[spec.parent] : null;
            const stored = saved(db, `channel:${spec.key}`);
            let channel = stored ? channels.find(ch => ch.id === stored) : undefined;
            if (!channel) {
                const matches = channels.filter(ch => ch.type === (spec.parent ? 0 : 4) && ch.name === spec.name && (spec.parent ? ch.parent_id === parent : true));
                if (matches.length > 1)
                    throw new Error("Ambiguous existing Discord channel name");
                channel = matches[0];
            }
            const body = { name: spec.name, type: spec.parent ? 0 : 4, permission_overwrites: overwrites(spec, c.guildId, me.id, roleIds.member, roleIds.dev, roleIds.staff), ...(spec.parent ? { parent_id: parent, topic: spec.topic ?? "", rate_limit_per_user: spec.chat ? 5 : 0 } : {}) };
            if (channel) {
                if (channel.type !== body.type)
                    throw new Error("Managed Discord channel has incompatible type");
                await discordRequest(`/channels/${channel.id}`, "PATCH", body, deps);
            }
            else {
                channel = await discordRequest<DiscordChannel>(`/guilds/${c.guildId}/channels`, "POST", body, deps);
                channels.push(channel);
            }
            DiscordSnowflake.parse(channel.id);
            channelIds[spec.key] = channel.id;
            remember(db, `channel:${spec.key}`, channel.id, now);
            if (spec.kind) {
                const existing = listDiscordTargets(db).find(t => t.channelId === channel!.id);
                const targetId = existing?.id ?? upsertDiscordTarget(db, { label: spec.name, guildId: c.guildId, channelId: channel.id, audience: spec.audience === "public" ? "public" : "member" }, now);
                // Preserve an operator's existing route filters/delay/enabled state.
                const add = (kind: DiscordKind, enabled = true) => { if (!db.prepare("SELECT id FROM discord_routes WHERE target_id=? AND kind=?").get(targetId, kind))
                    upsertDiscordRoute(db, { targetId, kind, enabled, delaySec: spec.audience === "public" && kind !== "strategy_settle" ? discordPublicDelaySec() : 0 }, now); };
                add(spec.kind);
                if (spec.key === "strategy")
                    add("strategy_settle");
                if (spec.key === "reports")
                    add("weekly");
                // 每日聪明钱动向(2026-11-04)和日榜同一个频道,路由先建成暂停的:新能力默认关,
                // 运营者在 /manage → Discord → 推送规则里恢复才推。
                if (spec.key === "pulse") {
                    add("moves", false);
                    // 全站总览(2026-11-12,G29,每 4 小时一条)也在这个频道,同样先建成暂停的。
                    add("overview", false);
                }
            }
        }
        await discordRequest(`/applications/${c.applicationId}/guilds/${c.guildId}/commands`, "PUT", DISCORD_COMMANDS, deps);
        let panelId = saved(db, "member-panel");
        const panel = discordMemberPanel();
        const panelNonce = createHash("sha256").update(`member-panel:${c.guildId}`).digest("hex").slice(0, 24);
        if (!panelId) {
            // Recover a successful panel POST whose local acknowledgement was lost. This read-only
            // welcome channel is bot-owned, so a managed panel stays within the most recent 50 messages.
            const recent = await discordRequest<Array<{
                id: string;
                author?: {
                    id: string;
                };
                components?: Array<{
                    components?: Array<{
                        custom_id?: string;
                    }>;
                }>;
            }>>(`/channels/${channelIds.membership}/messages`, "GET", undefined, deps);
            panelId = recent.find(m => m.author?.id === me.id && m.components?.some(row => row.components?.some(b => b.custom_id === "ww:membership")))?.id ?? null;
            if (panelId)
                remember(db, "member-panel", panelId, now);
        }
        if (panelId) {
            try {
                await discordRequest(`/channels/${channelIds.membership}/messages/${panelId}`, "PATCH", panel, deps);
            }
            catch (e) {
                // A known-deleted panel is safe to recreate; unknown transport outcomes must not create a duplicate.
                if (!(e instanceof Error && "status" in e && e.status === 404))
                    throw e;
                const made = await discordRequest<{
                    id: string;
                }>(`/channels/${channelIds.membership}/messages`, "POST", { ...panel, nonce: panelNonce, enforce_nonce: true }, deps);
                remember(db, "member-panel", made.id, now);
            }
        }
        else {
            const made = await discordRequest<{
                id: string;
            }>(`/channels/${channelIds.membership}/messages`, "POST", { ...panel, nonce: panelNonce, enforce_nonce: true }, deps);
            remember(db, "member-panel", made.id, now);
        }
        return { apply: true, operations, guildId: c.guildId, roles: roleIds, channels: channelIds };
    }
    finally {
        db.prepare("DELETE FROM discord_state WHERE key='setup_lock_until'").run();
    }
}
/** Audits effective channel-level access conservatively before private broadcasts. */
export async function assertDiscordTargetAccess(db: DB, target: {
    guildId: string;
    channelId: string;
    audience: "public" | "member" | "dev";
}, deps: DiscordClientDeps = {}): Promise<void> {
    const c = discordCredentials();
    if (target.guildId !== c.guildId)
        throw new Error("Target is outside configured guild");
    const channel = await discordRequest<DiscordChannel>(`/channels/${target.channelId}`, "GET", undefined, deps);
    assertChannelAudience(db, target, channel);
}
function assertChannelAudience(db: DB, target: { guildId: string; audience: "public" | "member" | "dev" }, channel: DiscordChannel): void {
    const c = discordCredentials();
    if (channel.guild_id !== c.guildId || ![0, 5].includes(channel.type))
        throw new Error("Target is not a text channel in configured guild");
    if (target.audience === "public")
        return;
    const cfg = getDiscordSettings(db), required = target.audience === "dev" ? cfg.devRoleId : cfg.memberRoleId;
    if (!required)
        throw new Error("Membership role is not configured");
    const own = saved(db, "bot-user") ?? c.applicationId, staff = saved(db, "role:staff");
    const allowRoles = new Set([required, staff, ...(target.audience === "member" ? [cfg.devRoleId] : [])].filter(Boolean));
    const overwrites = channel.permission_overwrites ?? [];
    const view = (s: string) => { try {
        return (BigInt(s) & 1024n) !== 0n;
    }
    catch {
        return false;
    } };
    const everyone = overwrites.find(o => o.type === 0 && o.id === c.guildId);
    if (!everyone || !view(everyone.deny) || view(everyone.allow))
        throw new Error("Private channel is visible to everyone");
    if (!overwrites.some(o => o.type === 0 && o.id === required && view(o.allow) && !view(o.deny)))
        throw new Error("Required membership role cannot view channel");
    for (const overwrite of overwrites)
        if (view(overwrite.allow) && !(overwrite.type === 0 ? allowRoles.has(overwrite.id) : overwrite.id === own))
            throw new Error("Private channel has an unrelated role or member allow overwrite");
}
export interface DiscordChannelChoice {
    id: string;
    name: string;
    categoryName: string | null;
    canSend: boolean;
    audiences: Array<"public" | "member" | "dev">;
}
/** Read only the configured guild; never expose tokens or raw member data to the dashboard. */
export async function listDiscordGuildChannels(db: DB, deps: DiscordClientDeps = {}) {
    const c = discordCredentials();
    if (!DiscordSnowflake.safeParse(c.guildId).success || !DiscordSnowflake.safeParse(c.applicationId).success)
        throw new Error("请先配置 Discord 应用与服务器 ID");
    const [guild, channels, roles, bot] = await Promise.all([
        discordRequest<{ id: string; name: string }>(`/guilds/${c.guildId}`, "GET", undefined, deps),
        discordRequest<DiscordChannel[]>(`/guilds/${c.guildId}/channels`, "GET", undefined, deps),
        discordRequest<DiscordRole[]>(`/guilds/${c.guildId}/roles`, "GET", undefined, deps),
        discordRequest<{ user: { id: string }; roles: string[] }>(`/guilds/${c.guildId}/members/${c.applicationId}`, "GET", undefined, deps),
    ]);
    const own = bot.user.id;
    let base = 0n;
    for (const role of roles)
        if (role.id === c.guildId || bot.roles.includes(role.id)) base |= BigInt(role.permissions);
    function canSend(channel: DiscordChannel): boolean {
        if (base & 8n) return true;
        let permissions = base;
        const ow = channel.permission_overwrites ?? [];
        const everyone = ow.find(o => o.type === 0 && o.id === c.guildId);
        if (everyone) permissions = (permissions & ~BigInt(everyone.deny)) | BigInt(everyone.allow);
        let allow = 0n, deny = 0n;
        for (const o of ow.filter(o => o.type === 0 && bot.roles.includes(o.id))) {
            allow |= BigInt(o.allow); deny |= BigInt(o.deny);
        }
        permissions = (permissions & ~deny) | allow;
        const member = ow.find(o => o.type === 1 && o.id === own);
        if (member) permissions = (permissions & ~BigInt(member.deny)) | BigInt(member.allow);
        return (permissions & 3072n) === 3072n;
    }
    const choices: DiscordChannelChoice[] = channels.filter(ch => [0, 5].includes(ch.type)).sort((a, b) => (a.position ?? 0) - (b.position ?? 0)).map(channel => {
        const audiences: DiscordChannelChoice["audiences"] = ["public"];
        for (const audience of ["member", "dev"] as const) {
            try { assertChannelAudience(db, { guildId: c.guildId, audience }, { ...channel, guild_id: channel.guild_id ?? c.guildId }); audiences.push(audience); }
            catch { /* An audience is available only after the existing privacy audit passes. */ }
        }
        return { id: channel.id, name: channel.name ?? channel.id, categoryName: channels.find(parent => parent.id === channel.parent_id)?.name ?? null, canSend: canSend(channel), audiences };
    });
    return { guildId: guild.id, guildName: guild.name, channels: choices };
}
export async function validateDiscordTarget(db: DB, target: { guildId: string; channelId: string; audience: "public" | "member" | "dev" }, deps: DiscordClientDeps = {}): Promise<void> {
    if (target.guildId !== discordCredentials().guildId) throw new Error("只能配置当前 Discord 服务器的频道");
    const catalog = await listDiscordGuildChannels(db, deps);
    const channel = catalog.channels.find(ch => ch.id === target.channelId);
    if (!channel) throw new Error("该频道不属于当前服务器，或不是文字频道");
    if (!channel.canSend) throw new Error("Bot 无法在此频道查看或发送消息，请先调整频道权限");
    if (!channel.audiences.includes(target.audience)) throw new Error("该频道权限不符合所选会员范围，请先检查私有频道与身份组设置");
}
export async function checkDiscordGuild(db: DB, deps: DiscordClientDeps = {}) {
    const c = discordCredentials(), cfg = getDiscordSettings(db);
    const roles = await discordRequest<DiscordRole[]>(`/guilds/${c.guildId}/roles`, "GET", undefined, deps);
    assertSafeMembershipRoles(roles, [cfg.memberRoleId, cfg.devRoleId], c.guildId);
    const targets = [];
    for (const t of listDiscordTargets(db)) {
        try {
            await assertDiscordTargetAccess(db, t, deps);
            targets.push({ id: t.id, ok: true });
        }
        catch {
            targets.push({ id: t.id, ok: false });
        }
    }
    return { guildId: c.guildId, rolesConfigured: Boolean(cfg.memberRoleId), targets };
}
