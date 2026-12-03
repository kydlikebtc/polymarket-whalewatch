import { createHash } from "crypto";
import { DiscordSnowflake, discordCredentials } from "./discordConfig";
export interface DiscordClientDeps {
    fetchFn?: typeof fetch;
    botToken?: string;
}
export class DiscordApiError extends Error {
    constructor(public status: number, public retryAfterSec = 0, public global = false, public uncertain = false) {
        super(uncertain ? "Discord request outcome unknown" : `Discord API returned ${status}`);
        this.name = "DiscordApiError";
    }
}
/** No server response text, URL, token or thrown transport message escapes this boundary. */
export async function discordRequest<T>(path: string, method: string, body?: unknown, deps: DiscordClientDeps & {
    webhook?: boolean;
} = {}): Promise<T> {
    if (!/^\/(?:guilds|channels|users|applications|webhooks)\/[A-Za-z\d_/@.\-]+$/.test(path) || path.includes(".."))
        throw new Error("Invalid Discord API path");
    const botToken = deps.botToken ?? discordCredentials().botToken;
    if (!deps.webhook && !botToken)
        throw new Error("Discord bot is not configured");
    let response: Response;
    try {
        response = await (deps.fetchFn ?? fetch)(`https://discord.com/api/v10${path}`, {
            method, headers: { "Content-Type": "application/json", ...(!deps.webhook ? { Authorization: `Bot ${botToken}` } : {}) },
            ...(body === undefined ? {} : { body: JSON.stringify(body) }), redirect: "error", signal: AbortSignal.timeout(8000),
        });
    }
    catch {
        throw new DiscordApiError(0, 0, false, true);
    }
    if (response.status === 204)
        return undefined as T;
    let data: any;
    try {
        data = await response.json();
    }
    catch {
        data = null;
    }
    if (!response.ok) {
        const raw = Number(data?.retry_after ?? response.headers.get("retry-after") ?? 1);
        const retry = response.status === 429 ? Math.max(1, Math.min(86400, Math.ceil(Number.isFinite(raw) ? raw : 1))) : 0;
        throw new DiscordApiError(response.status, retry, data?.global === true, response.status >= 500);
    }
    return data as T;
}
export function discordText(text: string, max = 1800): string {
    return text.replace(/\u0000/g, "").slice(0, max);
}
export async function sendDiscordMessage(channelId: string, content: string, deps: DiscordClientDeps & {
    eventKey?: string;
    /** 回复同一频道里的这条消息（合单的跟进，拆单聚合 S11）；原消息没了照发成独立消息。 */
    replyTo?: string;
} = {}): Promise<{
    id: string;
}> {
    DiscordSnowflake.parse(channelId);
    if (deps.replyTo != null) DiscordSnowflake.parse(deps.replyTo);
    const nonce = deps.eventKey ? createHash("sha256").update(`${channelId}:${deps.eventKey}`).digest("hex").slice(0, 24) : undefined;
    const result = await discordRequest<{
        id: string;
    }>(`/channels/${channelId}/messages`, "POST", {
        content: discordText(content), allowed_mentions: { parse: [] }, ...(nonce ? { nonce, enforce_nonce: true } : {}),
        ...(deps.replyTo != null ? { message_reference: { message_id: deps.replyTo, fail_if_not_exists: false } } : {}),
    }, deps);
    if (!result?.id)
        throw new DiscordApiError(0, 0, false, true);
    return { id: result.id };
}
/** 原地改一条已发出的消息的正文（合单消息，拆单聚合 S11）。不提醒读者，也不改提及设置。 */
export async function editDiscordMessage(channelId: string, messageId: string, content: string, deps: DiscordClientDeps = {}): Promise<void> {
    DiscordSnowflake.parse(channelId);
    DiscordSnowflake.parse(messageId);
    await discordRequest<unknown>(`/channels/${channelId}/messages/${messageId}`, "PATCH", {
        content: discordText(content), allowed_mentions: { parse: [] },
    }, deps);
}
export async function sendDiscordDirectMessage(recipientId: string, content: string, deps: DiscordClientDeps & {
    eventKey?: string;
    beforeSend?: () => void;
} = {}): Promise<{
    id: string;
}> {
    DiscordSnowflake.parse(recipientId);
    let dm: {
        id: string;
    };
    try {
        dm = await discordRequest<{
            id: string;
        }>("/users/@me/channels", "POST", { recipient_id: recipientId }, deps);
    }
    catch (e) {
        // Creating/opening an existing DM is idempotent and has not posted user content.
        if (e instanceof DiscordApiError && e.uncertain)
            throw new DiscordApiError(0, 5, false, false);
        throw e;
    }
    if (!dm?.id)
        throw new Error("Discord DM channel unavailable");
    // Keep caller authorization errors intact; opening a DM may outlive an entitlement.
    deps.beforeSend?.();
    return sendDiscordMessage(dm.id, content, deps);
}
export function safeDiscordError(error: unknown): string {
    return error instanceof DiscordApiError ? error.message : "Discord operation failed; check configuration and permissions";
}
