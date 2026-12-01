// What a person attaches to a message for the assistant: images and texts,
// read and checked here, sent by the page to the agent in the prompt and
// nowhere else. A text goes as a text of the prompt under a mark of the page,
// which is how it is told from what was written when it is replayed.

import { fileBase64 } from "./upload.ts";

export interface ImageAttachment {
    kind: "image";
    // "" when replayed: the agent keeps no name of an image.
    name: string;
    mimeType: string;
    // Base64.
    data: string;
    size: number;
}

export interface TextAttachment {
    kind: "text";
    name: string;
    text: string;
    // The bytes of the file, and how many of them, from its end, are in the
    // text when it is not whole; 0 when it is.
    size: number;
    tail: number;
}

export type Attachment = ImageAttachment | TextAttachment;

// Why a file is not attached.
export type Refusal = "pdf" | "type" | "empty" | "unreadable" | "image-size" | "image-count" | "text-size" | "no-images";

export class AttachmentRefused extends Error {
    readonly code: Refusal;

    constructor(code: Refusal) {
        super(code);
        this.name = "AttachmentRefused";
        this.code = code;
    }
}

const KIB = 1024;
// Claude's agent reduces a larger image by itself; the provider's limit is
// 10 MB in base64, 5 on some platforms, for an agent that does not.
export const MAX_IMAGE = 5 * KIB * KIB;
export const MAX_IMAGES = 5;
// What a text adds stays in the conversation, sent again at every message.
export const MAX_TEXT = 128 * KIB;
export const MAX_TEXTS = 256 * KIB;

// What an image may be shown as, when it is read and when it is replayed:
// never SVG, which is a document.
export const IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"];

export const ATTACHMENT_MARK = "[Fleet attachment] ";

function ascii(bytes: Uint8Array, from: number, to: number): string {
    return String.fromCharCode(...bytes.subarray(from, to));
}

// The type of an image by its first bytes: a name and a declared type may lie.
export function imageType(bytes: Uint8Array): string {
    if (ascii(bytes, 0, 8) === "\x89PNG\r\n\x1a\n") return "image/png";
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
    if (["GIF87a", "GIF89a"].includes(ascii(bytes, 0, 6))) return "image/gif";
    if (ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 12) === "WEBP") return "image/webp";
    return "";
}

// A name on one line, as the mark needs it.
function oneLine(name: string): string {
    return name.replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, " ").trim().slice(0, 100) || "file";
}

function byteLength(text: string): number {
    return new TextEncoder().encode(text).length;
}

async function bytesOf(blob: Blob): Promise<Uint8Array> {
    return new Uint8Array(await blob.arrayBuffer());
}

// Decodes strictly; CUT when more bytes follow, which may be the rest of a character.
function decode(encoding: string, bytes: Uint8Array, cut = false): string {
    let text: string;
    try {
        text = new TextDecoder(encoding, { fatal: true }).decode(bytes, { stream: cut });
    } catch {
        throw new AttachmentRefused("type");
    }
    // A binary file may happen to decode.
    if (text.includes("\0")) throw new AttachmentRefused("type");
    return text;
}

// A text in UTF-8, or in UTF-16 with its mark (as Windows PowerShell writes);
// of one too long, its end, which is where a log says what went wrong.
async function readText(file: Blob, name: string, head: Uint8Array): Promise<TextAttachment> {
    const encoding = head[0] === 0xff && head[1] === 0xfe ? "utf-16le"
        : head[0] === 0xfe && head[1] === 0xff ? "utf-16be" : "utf-8";
    if (file.size <= MAX_TEXT) {
        return { kind: "text", name, text: decode(encoding, await bytesOf(file)), size: file.size, tail: 0 };
    }
    decode(encoding, head, true);
    let end = await bytesOf(file.slice(file.size - MAX_TEXT));
    if (encoding === "utf-8") {
        // Not from the middle of a character.
        let from = 0;
        while (from < 3 && (end[from] & 0xc0) === 0x80) from++;
        end = end.subarray(from);
    } else if ((file.size - MAX_TEXT) % 2) {
        end = end.subarray(1);
    }
    if (encoding !== "utf-8" && end.length >= 2) {
        const unit = encoding === "utf-16le" ? end[1] : end[0];
        // The second half of a pair.
        if (unit >= 0xdc && unit <= 0xdf) end = end.subarray(2);
    }
    return { kind: "text", name, text: decode(encoding, end), size: file.size, tail: end.length };
}

// Reads a file to attach, or throws AttachmentRefused.
export async function readAttachment(file: File): Promise<Attachment> {
    const name = oneLine(file.name);
    if (!file.size) throw new AttachmentRefused("empty");
    try {
        const head = await bytesOf(file.slice(0, 4 * KIB));
        const mimeType = imageType(head);
        if (mimeType) {
            if (file.size > MAX_IMAGE) throw new AttachmentRefused("image-size");
            return { kind: "image", name, mimeType, data: await fileBase64(file), size: file.size };
        }
        if (ascii(head, 0, 5) === "%PDF-") throw new AttachmentRefused("pdf");
        return await readText(file, name, head);
    } catch (ex) {
        if (ex instanceof AttachmentRefused) throw ex;
        // A folder dropped, a file moved meanwhile.
        throw new AttachmentRefused("unreadable");
    }
}

// Why ONE may not be added to those attached to a message, or null.
export function refused(attached: Attachment[], one: Attachment): Refusal | null {
    if (one.kind === "image") {
        return attached.filter(other => other.kind === "image").length >= MAX_IMAGES ? "image-count" : null;
    }
    const total = [...attached, one].reduce((sum, other) => sum + (other.kind === "text" ? byteLength(other.text) : 0), 0);
    return total > MAX_TEXTS ? "text-size" : null;
}

// The blocks of a prompt: what was written first, then what is attached.
export function promptBlocks(text: string, attachments: Attachment[]): object[] {
    return [
        ...(text.trim() ? [{ type: "text", text }] : []),
        ...attachments.map(one => (one.kind === "image"
            ? { type: "image", data: one.data, mimeType: one.mimeType }
            : { type: "text", text: `${ATTACHMENT_MARK}${one.name}${one.tail ? ` (the last ${one.tail} of ${one.size} bytes)` : ""}\n${one.text}` })),
    ];
}

const MARKED = /^\[Fleet attachment\] ([^\n]*?)(?: \(the last (\d+) of (\d+) bytes\))?\n/;

// The attachment a block of a message is, when it is replayed: null when it is
// what the person wrote, or nothing the page shows.
export function attachmentOf(content: unknown): Attachment | null {
    if (typeof content !== "object" || content === null) return null;
    const block = content as Record<string, unknown>;
    if (block.type === "image") {
        if (typeof block.data !== "string" || !block.data) return null;
        if (typeof block.mimeType !== "string" || !IMAGE_TYPES.includes(block.mimeType)) return null;
        return { kind: "image", name: "", mimeType: block.mimeType, data: block.data, size: Math.floor(block.data.length * 3 / 4) };
    }
    if (block.type !== "text" || typeof block.text !== "string") return null;
    const found = MARKED.exec(block.text);
    if (!found) return null;
    const text = block.text.slice(found[0].length);
    return { kind: "text", name: found[1], text, size: found[3] ? Number(found[3]) : byteLength(text), tail: Number(found[2] ?? 0) };
}
