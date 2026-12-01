import { test } from "node:test";
import assert from "node:assert/strict";
import { AttachmentRefused, MAX_IMAGE, MAX_IMAGES, MAX_TEXT, attachmentOf, promptBlocks, readAttachment, refused, type Attachment } from "../src/lib/attachments.ts";

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const file = (name: string, ...parts: (string | number[] | Uint8Array)[]) =>
    new File(parts.map(part => (typeof part === "string" ? part : new Uint8Array(part))), name);

async function why(one: File): Promise<string> {
    try {
        await readAttachment(one);
    } catch (ex) {
        return ex instanceof AttachmentRefused ? ex.code : String(ex);
    }
    return "";
}

function utf16(text: string, big = false): number[] {
    const units = Array.from({ length: text.length }, (_, at) => text.charCodeAt(at));
    return units.flatMap(unit => (big ? [unit >> 8, unit & 0xff] : [unit & 0xff, unit >> 8]));
}

test("an image is known by its first bytes, whatever its name says", async () => {
    const found = await readAttachment(file("notes.txt", PNG, [1, 2]));
    assert.deepEqual(found, { kind: "image", name: "notes.txt", mimeType: "image/png", data: Buffer.from([...PNG, 1, 2]).toString("base64"), size: 10 });
    const type = async (...parts: (string | number[])[]) => { const one = await readAttachment(file("a", ...parts)); return one.kind === "image" && one.mimeType; };
    assert.equal(await type([0xff, 0xd8, 0xff, 0xe0]), "image/jpeg");
    assert.equal(await type("GIF89a", [0, 0]), "image/gif");
    assert.equal(await type("RIFF", [0, 0, 0, 0], "WEBPVP8 "), "image/webp");
    // SVG is a text like another, never shown as an image.
    const svg = await readAttachment(file("a.svg", "<svg/>"));
    assert.equal(svg.kind, "text");
});

test("what cannot be attached is refused with why", async () => {
    assert.equal(await why(file("a.pdf", "%PDF-1.7\n")), "pdf");
    assert.equal(await why(file("a.bin", [0, 1, 2, 3])), "type");
    assert.equal(await why(file("latin1.txt", [0x70, 0x65, 0x72, 0x63, 0x68, 0xe9, 0x21])), "type");
    assert.equal(await why(file("a.txt")), "empty");
    assert.equal(await why(file("big.png", PNG, new Uint8Array(MAX_IMAGE - 7))), "image-size");
    assert.equal(await why(file("fits.png", PNG, new Uint8Array(MAX_IMAGE - 8))), "");
    assert.equal(await why(file("big.bin", new Uint8Array(MAX_TEXT + 10).fill(0xff))), "type");
    const gone = file("gone", "x");
    gone.slice = () => { throw new Error("NotReadableError"); };
    assert.equal(await why(gone), "unreadable");
});

test("a text is read in UTF-8, or in UTF-16 with its mark", async () => {
    const text = async (one: File) => { const found = await readAttachment(one); return found.kind === "text" ? found.text : ""; };
    assert.equal(await text(file("a", "perché\r\n")), "perché\r\n");
    assert.equal(await text(file("a", [0xef, 0xbb, 0xbf], "x")), "x");
    assert.equal(await text(file("a", [0xff, 0xfe], utf16("perché"))), "perché");
    assert.equal(await text(file("a", [0xfe, 0xff], utf16("perché", true))), "perché");
});

test("of a text too long the end is kept, from a whole character, and it is said", async () => {
    // Every alignment of the characters with the cut.
    for (const before of ["", "a", "ab", "abc"]) {
        const content = before + "é€😀".repeat(MAX_TEXT / 4) + "\nlast";
        const found = await readAttachment(file("a.log", content));
        assert.ok(found.kind === "text" && content.endsWith(found.text), "an end of the text, unbroken");
        assert.ok(found.kind === "text" && found.tail <= MAX_TEXT && found.tail > MAX_TEXT - 4);
        assert.equal(found.size, Buffer.byteLength(content));
    }
    for (const before of ["", "a"]) {
        for (const big of [false, true]) {
            const content = before + "😀".repeat(MAX_TEXT / 4 + 10) + "\nlast";
            const found = await readAttachment(file("a.log", big ? [0xfe, 0xff] : [0xff, 0xfe], utf16(content, big)));
            assert.ok(found.kind === "text" && content.endsWith(found.text) && found.text.length > 1000);
        }
    }
});

test("a message takes so many images, and so much text", () => {
    const image: Attachment = { kind: "image", name: "a", mimeType: "image/png", data: "AA==", size: 1 };
    const text: Attachment = { kind: "text", name: "a", text: "x".repeat(MAX_TEXT), size: MAX_TEXT, tail: 0 };
    const images = Array.from({ length: MAX_IMAGES }, () => image);
    assert.equal(refused(images.slice(1), image), null);
    assert.equal(refused(images, image), "image-count");
    assert.equal(refused(images, text), null);
    assert.equal(refused([text], text), null);
    assert.equal(refused([text, text], text), "text-size");
    assert.equal(refused([text, text], image), null);
});

test("a text is told from what was written by its mark, and read back the same", async () => {
    const back = (one: Attachment) => promptBlocks("", [one]).map(attachmentOf)[0];
    const whole: Attachment = { kind: "text", name: "a (1).log", text: "\n[Fleet attachment] not me\n", size: 27, tail: 0 };
    assert.deepEqual(back(whole), whole);
    const cut: Attachment = { kind: "text", name: "a.log", text: "end", size: 900, tail: 3 };
    assert.deepEqual(promptBlocks("", [cut]), [{ type: "text", text: "[Fleet attachment] a.log (the last 3 of 900 bytes)\nend" }]);
    assert.deepEqual(back(cut), cut);
    assert.equal(attachmentOf({ type: "text", text: "see [Fleet attachment] a.log\n" }), null);
    // A name cannot end the line of the mark.
    const odd = await readAttachment(file(`a\nb${String.fromCharCode(0x2028)}c`, "x"));
    assert.equal(odd.name, "a b c");
});
