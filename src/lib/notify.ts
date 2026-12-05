// The settings of a notification channel as the form edits them: every field
// a string, whatever the kind, so that changing kind loses nothing typed.

import type { Facet } from "./filters.ts";
import { hasWords } from "./search.ts";
import type { Channel, ChannelKind, NotifyEvent, NotifyRule, RuleScope } from "./types.ts";

export interface ChannelForm {
    chat_id: string;
    server: string;
    url: string;
    method: string;
    template: string;
    header: string;
    host: string;
    port: string;
    security: string;
    username: string;
    sender: string;
    recipients: string;
    homeserver: string;
    room_id: string;
}

export const TELEGRAM_SERVER = "https://api.telegram.org";
export const DEFAULT_TEMPLATE = '{"text": "$text"}';

export const EMPTY_FORM: ChannelForm = {
    chat_id: "", server: TELEGRAM_SERVER, url: "", method: "POST", template: DEFAULT_TEMPLATE,
    header: "Authorization", host: "", port: "", security: "starttls", username: "", sender: "",
    recipients: "", homeserver: "", room_id: "",
};

// Addresses one per line, or separated by commas or spaces.
export function splitRecipients(text: string): string[] {
    return text.split(/[\s,;]+/).map(part => part.trim()).filter(Boolean);
}

// What channel.create and channel.update take for a kind. The backend checks it.
export function settingsOf(kind: ChannelKind, form: ChannelForm): Record<string, unknown> {
    switch (kind) {
    case "telegram":
        return { chat_id: form.chat_id.trim(), server: form.server.trim() || TELEGRAM_SERVER };
    case "webhook":
        return { url: form.url.trim(), method: form.method, template: form.template.trim() || DEFAULT_TEMPLATE, header: form.header.trim() || "Authorization" };
    case "smtp": {
        const settings: Record<string, unknown> = {
            host: form.host.trim(), security: form.security, username: form.username.trim(),
            sender: form.sender.trim(), recipients: splitRecipients(form.recipients),
        };
        // Empty: the port of the kind of security.
        if (form.port.trim()) settings.port = Number(form.port.trim());
        return settings;
    }
    case "matrix":
        return { homeserver: form.homeserver.trim(), room_id: form.room_id.trim() };
    }
}

export function formOf(channel: Channel): ChannelForm {
    const form: ChannelForm = { ...EMPTY_FORM };
    for (const [key, value] of Object.entries(channel.settings)) {
        if (!(key in form)) continue;
        (form as unknown as Record<string, string>)[key] = Array.isArray(value) ? value.join("\n") : String(value);
    }
    return form;
}

// Where a channel sends to, in a few words, for the list.
export function destination(channel: Channel): string {
    const settings = channel.settings as Record<string, string & string[]>;
    switch (channel.kind) {
    case "telegram":
        return settings.chat_id;
    case "webhook":
        return settings.url;
    case "smtp":
        return (settings.recipients ?? []).join(", ");
    case "matrix":
        return settings.room_id;
    }
}

// The list of rules: by channel, event and whether each is on; its text
// finds a rule by name, channel, what it is about and its events, as the
// row names them (LABELS, translated).
export const ruleFacets: Facet<NotifyRule>[] = [
    { key: "channel", values: rule => [rule.channel_id] },
    { key: "event", values: rule => rule.events },
    { key: "enabled", values: rule => [rule.enabled ? "on" : "off"] },
];

export function matchesRule(rule: NotifyRule, text: string, labels: { events: Record<string, string>; scopes: Record<RuleScope, string> }): boolean {
    return hasWords([rule.name, rule.channel, rule.scope_name, rule.group, labels.scopes[rule.scope],
        ...rule.events.map((event: NotifyEvent) => labels.events[event] ?? event)], text);
}

// The filters of the notifications sent, asked of the backend: one channel,
// one state; their keys in the address apart from the rules'.
export const OUTBOX_FACETS: Facet<never>[] = [
    { key: "outbox_channel", values: () => [] },
    { key: "outbox_state", values: () => [] },
];

