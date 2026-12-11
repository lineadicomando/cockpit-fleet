// Images and texts attached to a message for the assistant: a screenshot of
// almost 5 MB pasted from the clipboard, files chosen and dropped, one that
// cannot be attached, all of it sent through Cockpit to the agent and shown
// again after a reload, under Cockpit's own policy. The agent is that of the
// tests, which tells the digest of what it got. Data: 'browser.sh setup chat'.

import { createHash } from "node:crypto";

const button = (s, name) => s.app.getByRole("button", { name: s.t(name), exact: true });
const box = s => s.app.getByRole("textbox", { name: s.t("Message"), exact: true });
const picture = s => s.app.locator(".fleet-chat-message .fleet-chat-picture img");
const attached = s => s.app.locator(".fleet-chat-attached .fleet-chat-attachment");
const fail = text => { throw new Error(text); };

// An image the policy refused, or that is not one, has no width.
async function drawn(s, image, width) {
    await s.see(image);
    let found = 0;
    for (let n = 0; n < 50 && !found; n++) {
        found = await image.first().evaluate(one => one.naturalWidth);
        if (!found) await s.page.waitForTimeout(100);
    }
    if (found !== width) fail(`an image ${found} pixels wide, not ${width}`);
}

// The conversation follows what comes, images included, whose size is known late.
async function atEnd(s) {
    await s.page.waitForTimeout(700);
    const left = await s.app.locator(".fleet-chat-log").evaluate(log => log.scrollHeight - log.scrollTop - log.clientHeight);
    if (left > 40) fail(`the conversation is ${left} pixels from its end`);
}

const digest = async image => createHash("sha256")
    .update(Buffer.from((await image.first().getAttribute("src")).split(",")[1], "base64")).digest("hex");

async function start(s) {
    // The risks of the profile, accepted once per account.
    await s.see(button(s, "Start the assistant"));
    const accept = s.app.locator("#chat-accept");
    if (await accept.isVisible()) await accept.check();
    await s.click(button(s, "Start the assistant"));
    await s.see(box(s));
    await s.see(button(s, "Attach"));
}

let sent = "";

export default {
    title: "Attachments for the assistant",
    start: "#/chat",
    policy: true,
    steps: [
        {
            name: "a screenshot of almost 5 MB pasted is attached",
            run: async (s) => {
                await start(s);
                await s.page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
                // Noise, which a PNG cannot make smaller.
                await s.page.evaluate(async () => {
                    const canvas = document.createElement("canvas");
                    [canvas.width, canvas.height] = [1300, 1250];
                    const context = canvas.getContext("2d");
                    const pixels = context.createImageData(canvas.width, canvas.height);
                    for (let at = 0; at < pixels.data.length; at += 65536) crypto.getRandomValues(pixels.data.subarray(at, at + 65536));
                    for (let at = 3; at < pixels.data.length; at += 4) pixels.data[at] = 255;
                    context.putImageData(pixels, 0, 0);
                    const png = await new Promise(resolve => canvas.toBlob(resolve, "image/png"));
                    await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
                });
                await box(s).focus();
                await s.page.keyboard.press("Control+v");
                await drawn(s, attached(s).locator("img"), 1300);
                console.log(`  ${await attached(s).first().innerText()}`);
                sent = await digest(attached(s).locator("img"));
            },
        },
        {
            name: "a text chosen is attached, a PDF is refused with why, one is taken away",
            run: async (s) => {
                const line = "2026-12-01 12:00:00, Info CBS Failed to resolve package [0x800f0954]\r\n";
                await s.app.locator(".fleet-chat input[type=file]").setInputFiles([
                    { name: "CBS.log", mimeType: "text/plain", buffer: Buffer.from(line.repeat(5000)) },
                    { name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("not this one") },
                    { name: "manual.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.7\n") },
                ]);
                await s.see(s.app.getByText(s.t("{{name}}: a PDF cannot be attached; attach a screenshot of the page that matters.", { name: "manual.pdf" })));
                await s.see(attached(s).filter({ hasText: "CBS.log" }));
                await s.click(s.app.getByRole("button", { name: s.t("Remove {{name}}", { name: "notes.txt" }), exact: true }));
                await attached(s).filter({ hasText: "notes.txt" }).waitFor({ state: "detached" });
                await s.page.screenshot({ path: "/out/attached.png" });
            },
        },
        {
            name: "sent, they reach the agent whole",
            run: async (s) => {
                await s.type(box(s), "what is wrong here?");
                const begun = Date.now();
                await s.page.keyboard.press("Enter");
                await s.see(s.app.getByText(sent), 120_000);
                console.log(`  answered in ${Date.now() - begun} ms`);
                await s.see(s.app.getByText(/\[Fleet attachment\] CBS\.log \(the last \d+ of \d+ bytes\)/));
                await attached(s).first().waitFor({ state: "detached" });
                await drawn(s, picture(s), 1300);
                await s.page.screenshot({ path: "/out/sent.png" });
            },
        },
        {
            name: "an image dropped on the conversation is attached and sent alone",
            run: async (s) => {
                const frame = s.page.frame({ name: "cockpit1:localhost/fleet" });
                await frame.locator(".fleet-chat-log").evaluate(async log => {
                    const canvas = document.createElement("canvas");
                    [canvas.width, canvas.height] = [64, 48];
                    canvas.getContext("2d").fillRect(8, 8, 20, 20);
                    const png = await new Promise(resolve => canvas.toBlob(resolve, "image/png"));
                    const dataTransfer = new DataTransfer();
                    dataTransfer.items.add(new File([png], "drop.png", { type: "image/png" }));
                    log.dispatchEvent(new DragEvent("drop", { dataTransfer, bubbles: true, cancelable: true }));
                });
                await drawn(s, attached(s).locator("img"), 64);
                await s.click(button(s, "Send"));
                await s.see(s.app.getByText(/Attached: image\/png \d{2,4} /));
                await s.app.locator(".fleet-chat-message .fleet-chat-picture").nth(1).waitFor();
                // What the page asks for after an answer ends before the reload.
                await s.page.waitForTimeout(2_000);
            },
        },
        {
            name: "after a reload the conversation opened again shows them, the image whole",
            run: async (s) => {
                await s.refresh();
                await start(s);
                const begun = Date.now();
                await s.choose(s.app.getByRole("combobox", { name: s.t("Earlier conversations") }), "what is wrong here?");
                await drawn(s, picture(s), 1300);
                console.log(`  replayed in ${Date.now() - begun} ms`);
                if (await digest(picture(s)) !== sent) fail("the image replayed is not the one sent");
                await s.see(s.app.getByText(/\[Fleet attachment\] CBS\.log/));
                if (await picture(s).count() !== 2) fail("not two images");
                await s.click(s.app.locator(".fleet-chat-message").getByRole("button", { name: /^CBS\.log/ }));
                await s.see(s.app.locator(".fleet-chat-message pre").filter({ hasText: "0x800f0954" }));
                await s.click(s.app.locator(".fleet-chat-message .fleet-chat-picture").first());
                await drawn(s, s.app.getByRole("dialog").locator("img"), 1300);
                await s.page.screenshot({ path: "/out/whole.png" });
            },
        },
        {
            name: "the conversation follows what comes, unless scrolled up to be read",
            run: async (s) => {
                await s.page.keyboard.press("Escape");
                await s.app.getByRole("dialog").waitFor({ state: "detached" });
                await s.click(button(s, "New conversation"));
                const say = async (n, image) => {
                    if (image) await s.app.locator(".fleet-chat input[type=file]").setInputFiles({ name: `${n}.png`, mimeType: "image/png", buffer: image });
                    if (image) await drawn(s, attached(s).locator("img"), 64);
                    await box(s).fill(`${n}: ${"one line\n".repeat(12)}`);
                    await s.page.keyboard.press("Enter");
                    await s.app.locator(".fleet-chat-agent").nth(n).waitFor();
                };
                const image = await s.page.evaluate(async () => {
                    const canvas = document.createElement("canvas");
                    [canvas.width, canvas.height] = [64, 480];
                    canvas.getContext("2d").fillRect(0, 0, 64, 480);
                    return canvas.toDataURL("image/png").split(",")[1];
                });
                for (let n = 0; n < 6; n++) {
                    await say(n, n % 2 ? Buffer.from(image, "base64") : null);
                    await atEnd(s);
                }
                const top = () => s.app.locator(".fleet-chat-log").evaluate(log => log.scrollTop);
                await s.app.locator(".fleet-chat-log").hover();
                await s.page.mouse.wheel(0, -300);
                await s.page.waitForTimeout(500);
                const read = await top();
                await say(6, null);
                await s.page.waitForTimeout(700);
                if (Math.abs(await top() - read) > 2) fail("scrolled up, it moved");
            },
        },
    ],
};
