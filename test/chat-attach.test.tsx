import "./dom.ts";
import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import React, { useSyncExternalStore } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { dropToAttach, useAttaching } from "../src/components/Attachments.tsx";
import { Composer } from "../src/components/ChatPage.tsx";
import type { TextItem } from "../src/lib/acp.ts";
import { MessageAttachments } from "../src/components/Attachments.tsx";
import { chat } from "../src/lib/chat-agent.ts";
import type { ChatState } from "../src/lib/chat.ts";

const PNG = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1])], "shot.png");
const LOG = new File(["0x800f0954"], "cbs.log");
const PDF = new File(["%PDF-1.7"], "a.pdf");

const set = (change: Partial<ChatState>) => (chat as unknown as { set(change: Partial<ChatState>): void }).set(change);
const sent: string[] = [];
chat.send = async text => { sent.push(text); };

function Page() {
    const state = useSyncExternalStore(chat.subscribe, chat.getState);
    const attaching = useAttaching();
    return <div data-testid="page" {...dropToAttach(attaching)}><Composer state={state} attaching={attaching} /></div>;
}

beforeEach(() => { sent.length = 0; chat.typed = ""; });
afterEach(cleanup);

async function page(images = true) {
    set({ phase: "ready", images, attached: [] });
    await act(async () => { render(<Page />); });
}
// Reading a file takes some turns of the event loop.
const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
const box = () => screen.getByLabelText("Message");
const names = () => chat.getState().attached.map(one => one.name);
const sendDisabled = () => screen.getByRole("button", { name: "Send" }).getAttribute("aria-disabled") === "true";

// Whether the page took the paste for itself.
async function paste(files: File[], types: string[]): Promise<boolean> {
    let left = true;
    await act(async () => { left = fireEvent.paste(box(), { clipboardData: { files, types } }); });
    await settle();
    return !left;
}

test("a screenshot pasted is attached, shown, sent alone, and may be taken away", async () => {
    await page();
    assert.equal(sendDisabled(), true);
    assert.equal(await paste([PNG], ["Files"]), true);
    assert.deepEqual(names(), ["shot.png"]);
    const picture = screen.getByLabelText("Show shot.png").querySelector("img")?.getAttribute("src");
    assert.equal(picture, "data:image/png;base64,iVBORw0KGgoB");
    assert.equal(screen.queryByText(/check that they show no password/) !== null, true);
    assert.equal(sendDisabled(), false);
    await act(async () => { fireEvent.keyDown(box(), { key: "Enter" }); });
    assert.deepEqual(sent, [""]);
    await act(async () => { fireEvent.click(screen.getByLabelText("Remove shot.png")); });
    assert.deepEqual(names(), []);
    assert.equal(sendDisabled(), true);
});

test("a paste with a text in it is a text, whatever else the clipboard holds", async () => {
    await page();
    assert.equal(await paste([PNG], ["text/plain", "text/html", "Files"]), false);
    assert.equal(await paste([], ["text/plain"]), false);
    assert.deepEqual(names(), []);
});

test("files dropped are attached, those that cannot be are said, and the browser does not open them", async () => {
    await page();
    let left = true;
    await act(async () => { left = fireEvent.drop(screen.getByTestId("page"), { dataTransfer: { files: [PNG, PDF, LOG], types: ["Files"] } }); });
    await settle();
    assert.equal(left, false);
    assert.deepEqual(names(), ["shot.png", "cbs.log"]);
    assert.equal(screen.queryByText(/a\.pdf: a PDF cannot be attached/) !== null, true);
    // Said of the message being written, not of the next.
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Send" })); });
    assert.equal(sent.length, 1);
    assert.equal(screen.queryByText(/a\.pdf: a PDF cannot be attached/) !== null, false);
});

test("an agent that takes no images is said so, and one attached before holds the message", async () => {
    await page(false);
    await paste([PNG], ["Files"]);
    assert.deepEqual(names(), []);
    assert.equal(screen.queryByText("shot.png: this assistant takes no images.") !== null, true);
    await act(async () => { set({ attached: [{ kind: "image", name: "old.png", mimeType: "image/png", data: "AA==", size: 1 }] }); });
    assert.equal(screen.queryByText(/remove them to send the message/) !== null, true);
    assert.equal(sendDisabled(), true);
});

test("a message shows its image whole when asked, and its text with how much of it went", async () => {
    const item: TextItem = { kind: "user", text: "", attachments: [
        { kind: "image", name: "", mimeType: "image/png", data: "AA==", size: 1 },
        { kind: "text", name: "cbs.log", text: "the end", size: 2048, tail: 1024 },
    ] };
    await act(async () => { render(<MessageAttachments attachments={item.attachments!} />); });
    await act(async () => { fireEvent.click(screen.getByLabelText("Show Image")); });
    assert.equal(screen.queryByRole("dialog") !== null, true);
    assert.equal(screen.queryByText("the end") !== null, false);
    await act(async () => { fireEvent.click(screen.getByText("cbs.log (the last 1.0 KiB of 2.0 KiB)", { selector: "*" })); });
    assert.equal(screen.queryByText("the end") !== null, true);
});
