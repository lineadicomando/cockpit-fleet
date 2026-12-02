// The Agent Client Protocol as the chat page speaks it: JSON-RPC 2.0, one
// message per line, on the standard input and output of the agent. Nothing
// here knows about Cockpit: bytes come in through feed() and go out through
// the function given to the connection.

import { attachmentOf, type Attachment } from "./attachments.ts";

export class AcpError extends Error {
    readonly code: number;

    constructor(code: number, message: string) {
        super(message);
        this.name = "AcpError";
        this.code = code;
    }
}

// What the agent answers to a prompt when it has no login to its model.
export const AUTH_REQUIRED = -32000;

type Json = Record<string, unknown>;

function isObject(value: unknown): value is Json {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

export class Connection {
    // The line under way, in the pieces it came in.
    private partial: string[] = [];
    private nextId = 1;
    private readonly pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
    private readonly send: (line: string) => void;
    private readonly onNotification: (method: string, params: Json) => void;
    private readonly onRequest: (method: string, params: Json) => Promise<unknown>;

    constructor(
        send: (line: string) => void,
        onNotification: (method: string, params: Json) => void,
        onRequest: (method: string, params: Json) => Promise<unknown>,
    ) {
        this.send = send;
        this.onNotification = onNotification;
        this.onRequest = onRequest;
    }

    // Output arrives in pieces that end anywhere: a line is handled when whole.
    // Only the new piece is searched: a line may be of megabytes (an image of a
    // conversation replayed), and what came before holds no end of line.
    feed(chunk: string): void {
        const lines = chunk.split("\n");
        const rest = lines.pop() ?? "";
        for (const line of lines) {
            this.partial.push(line);
            const whole = this.partial.join("");
            this.partial = [];
            if (whole.trim()) this.handle(whole);
        }
        if (rest) this.partial.push(rest);
    }

    request<T>(method: string, params: object): Promise<T> {
        const id = this.nextId++;
        return new Promise<T>((resolve, reject) => {
            this.pending.set(id, { resolve: resolve as (value: unknown) => void, reject });
            this.write({ jsonrpc: "2.0", id, method, params });
        });
    }

    notify(method: string, params: object): void {
        this.write({ jsonrpc: "2.0", method, params });
    }

    // The agent is gone: whoever waits for an answer gets none.
    close(reason: string): void {
        for (const waiting of this.pending.values()) waiting.reject(new AcpError(0, reason));
        this.pending.clear();
    }

    private write(message: object): void {
        this.send(JSON.stringify(message) + "\n");
    }

    private handle(line: string): void {
        let message: unknown;
        try {
            message = JSON.parse(line);
        } catch {
            return;
        }
        if (!isObject(message)) return;
        const params = isObject(message.params) ? message.params : {};
        if (typeof message.method === "string") {
            const id = message.id;
            if (id === undefined || id === null) {
                this.onNotification(message.method, params);
                return;
            }
            this.onRequest(message.method, params).then(
                result => this.write({ jsonrpc: "2.0", id, result }),
                ex => this.write({
                    jsonrpc: "2.0",
                    id,
                    error: { code: ex instanceof AcpError ? ex.code : -32603, message: ex instanceof Error ? ex.message : String(ex) },
                }),
            );
            return;
        }
        const waiting = typeof message.id === "number" ? this.pending.get(message.id) : undefined;
        if (!waiting) return;
        this.pending.delete(message.id as number);
        if (isObject(message.error)) {
            const code = typeof message.error.code === "number" ? message.error.code : -32603;
            waiting.reject(new AcpError(code, String(message.error.message ?? "")));
        } else {
            waiting.resolve(message.result);
        }
    }
}

// --- the conversation ---------------------------------------------------------------

// "interrupted" is the page's: a call Claude's program ended as refused
// because the agent was stopped in it (CLAUDE_REJECTED).
export type ToolStatus = "pending" | "in_progress" | "completed" | "failed" | "interrupted";

export interface ToolItem {
    kind: "tool";
    id: string;
    // What the agent calls it, and the tool of ours it is, when it is one.
    title: string;
    tool: string;
    status: ToolStatus;
    input: unknown;
    output: string;
}

// A notice is a message the page sent the agent in the person's place (that
// runs have ended), marked so that it is told apart when replayed.
export interface TextItem {
    kind: "user" | "notice" | "agent" | "thought" | "error" | "interrupted";
    text: string;
    // What the person attached to the message, which comes after its text.
    attachments?: Attachment[];
}

export const NOTICE_MARK = "[Fleet] ";

// What Claude's program writes in a conversation when the agent is stopped
// within a turn (the page closed or reloaded, "Stop", a question refused): a
// message in the person's name, and the call under way ended as refused.
// Known by its words, which a new version of the program may change.
export const CLAUDE_INTERRUPTED = "[Request interrupted by user";
export const CLAUDE_REJECTED = "The user doesn't want to proceed with this tool use.";

// Said by the page, not by the agent: the session went on in another profile.
export interface ProfileItem {
    kind: "profile";
    profile: string;
}

export type Item = TextItem | ToolItem | ProfileItem;

const MAX_OUTPUT = 20000;
// The name the page gives fleet-mcp in a session, and so the prefix of its tools.
export const MCP_SERVER = "cockpit-fleet";
const TOOL_PREFIX = `mcp__${MCP_SERVER}__`;

// Whether the agent said which tool a call is for (Claude's _meta), rather
// than the page reading it from the title, which the model words.
export function namedByAgent(toolCall: unknown): boolean {
    if (!isObject(toolCall) || !isObject(toolCall._meta) || !isObject(toolCall._meta.claudeCode)) return false;
    const name = toolCall._meta.claudeCode.toolName;
    return typeof name === "string" && name.startsWith(TOOL_PREFIX);
}

// The agent's own tool a call is for ("WebSearch"), as the agent names it in
// an update of the call; "" when it does not say. Never from the title.
export function agentTool(toolCall: unknown): string {
    if (!isObject(toolCall) || !isObject(toolCall._meta) || !isObject(toolCall._meta.claudeCode)) return "";
    const name = toolCall._meta.claudeCode.toolName;
    return typeof name === "string" ? name : "";
}

// The tool of fleet-mcp a call is for, or "" when it is something else.
export function fleetTool(toolCall: unknown): string {
    if (!isObject(toolCall)) return "";
    const meta = isObject(toolCall._meta) && isObject(toolCall._meta.claudeCode) ? toolCall._meta.claudeCode : {};
    for (const name of [meta.toolName, toolCall.title]) {
        if (typeof name === "string" && name.startsWith(TOOL_PREFIX)) return name.slice(TOOL_PREFIX.length);
    }
    return "";
}

function textOf(content: unknown): string {
    if (isObject(content) && content.type === "text" && typeof content.text === "string") return content.text;
    return "";
}

// What a tool answered, from the content of its call.
function outputOf(update: Json): string | null {
    if (Array.isArray(update.content)) {
        const text = update.content.map(part => (isObject(part) ? textOf(part.content) : "")).filter(Boolean).join("\n");
        if (text) return text.slice(0, MAX_OUTPUT);
    }
    if (update.rawOutput !== undefined && update.rawOutput !== null) {
        const raw = typeof update.rawOutput === "string" ? update.rawOutput : JSON.stringify(update.rawOutput, null, 2);
        return raw.slice(0, MAX_OUTPUT);
    }
    return null;
}

const STATUSES: ToolStatus[] = ["pending", "in_progress", "completed", "failed"];

function append(items: Item[], kind: TextItem["kind"], text: string): Item[] {
    if (!text) return items;
    const last = items[items.length - 1];
    if (last && last.kind === kind && !last.attachments) return [...items.slice(0, -1), { kind, text: last.text + text }];
    return [...items, { kind, text }];
}

// An attachment replayed goes with the message it follows, or is one of its own.
function attach(items: Item[], attachment: Attachment): Item[] {
    const last = items[items.length - 1];
    if (last && last.kind === "user") return [...items.slice(0, -1), { ...last, attachments: [...(last.attachments ?? []), attachment] }];
    return [...items, { kind: "user", text: "", attachments: [attachment] }];
}

// One "session/update" applied to the conversation; what it does not show
// (the agent's commands, its modes, its usage) leaves it as it was.
export function applyUpdate(items: Item[], update: unknown): Item[] {
    if (!isObject(update)) return items;
    switch (update.sessionUpdate) {
    case "user_message_chunk": {
        const attachment = attachmentOf(update.content);
        if (attachment) return attach(items, attachment);
        const text = textOf(update.content);
        if (text.startsWith(CLAUDE_INTERRUPTED)) return [...items, { kind: "interrupted", text: "" }];
        const notice = text.startsWith(NOTICE_MARK) || items[items.length - 1]?.kind === "notice";
        return append(items, notice ? "notice" : "user", text);
    }
    case "agent_message_chunk":
        return append(items, "agent", textOf(update.content));
    case "agent_thought_chunk":
        return append(items, "thought", textOf(update.content));
    case "tool_call":
    case "tool_call_update": {
        const id = String(update.toolCallId ?? "");
        const known = items.find((item): item is ToolItem => item.kind === "tool" && item.id === id);
        const status = STATUSES.find(one => one === update.status);
        const tool: ToolItem = {
            kind: "tool",
            id,
            title: typeof update.title === "string" ? update.title : known?.title ?? "",
            tool: fleetTool(update) || known?.tool || "",
            status: status ?? known?.status ?? "pending",
            input: update.rawInput ?? known?.input ?? null,
            output: outputOf(update) ?? known?.output ?? "",
        };
        if (tool.status === "failed" && tool.output.startsWith(CLAUDE_REJECTED)) tool.status = "interrupted";
        return known ? items.map(item => (item === known ? tool : item)) : [...items, tool];
    }
    default:
        return items;
    }
}

// --- permissions --------------------------------------------------------------------

export interface PermissionOption {
    optionId: string;
    name: string;
    kind: string;
}

// The answer to a permission request. "Always" is kept by the page, for the
// session: the agent's own option of that kind would write a rule in the
// user's settings, so it is never the one chosen.
export function permissionOutcome(options: unknown, allow: boolean): { outcome: Json } {
    const wanted = allow ? "allow_once" : "reject_once";
    const list = Array.isArray(options) ? options.filter(isObject) : [];
    const option = list.find(one => one.kind === wanted);
    if (!option || typeof option.optionId !== "string") return { outcome: { outcome: "cancelled" } };
    return { outcome: { outcome: "selected", optionId: option.optionId } };
}
