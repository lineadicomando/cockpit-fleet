import "./dom.ts";
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { FileManager, type FileOps, type FileWords } from "../src/components/FileManager.tsx";
import { UploadsElsewhere } from "../src/components/UploadsElsewhere.tsx";
import type { Loaded } from "../src/lib/hooks.ts";
import type { Listed, Listing, Stored } from "../src/lib/store.ts";
import { cancelUpload, closeUploads, progressOf, useUploads, type UploadItem } from "../src/lib/uploads.ts";

const WORDS: FileWords = {
    root: "Store", top: "the top of the store", searchAll: "Search the store", inAll: "In the whole store",
    listLabel: "Files", empty: "The store is empty", emptyFolder: "This folder is empty", emptyBody: "Upload files.",
    missing: "This folder is gone", hint: "Drop files here", incomplete: "Not everything is listed",
};

interface Sent {
    path: string;
    progress: (sent: number) => void;
    finish: () => void;
    fail: () => void;
    cancels: number;
}

let sent: Sent[] = [];
let reloads = 0;
let items: UploadItem[] = [];

function Watch() {
    items = useUploads().items;
    return null;
}

function Page({ list: shown }: { list: boolean }) {
    const ops: FileOps = {
        move: async () => {}, copy: async () => ({}), remove: async () => {}, mkdir: async () => {}, download: async () => null,
        upload: async (_file, path, _replace, progress, still) => {
            if (!still()) return null;
            let settle: { resolve: (value: Stored) => void; reject: (error: Error) => void };
            const done = new Promise<Stored>((resolve, reject) => { settle = { resolve, reject }; });
            const one: Sent = {
                path, progress, cancels: 0,
                finish: () => settle.resolve({} as Stored),
                fail: () => settle.reject(new Error("no room")),
            };
            sent.push(one);
            return { done, cancel: () => { one.cancels++; settle.reject(new Error("cancelled")); } };
        },
    };
    const data: Listing<Listed> = { files: [], directories: [], complete: true };
    const list: Loaded<Listing<Listed>> = { data, error: null, loading: false, reload: () => {} };
    return (
        <>
            <Watch />
            <UploadsElsewhere />
            {shown && (
                <FileManager<Listed> kind="store" directory="" go={() => {}} list={list} data={data} reload={() => { reloads++; }}
                    can={{ upload: true, move: true, copy: true, delete: true }} ops={ops} words={WORDS} columns={[]}
                    openFile={() => {}} deleteText={() => ""} />
            )}
        </>
    );
}

async function choose(container: HTMLElement, ...names: string[]) {
    const input = container.querySelector('input[type="file"]')!;
    const files = names.map(name => new File([new Uint8Array(100)], name));
    await act(async () => { fireEvent.change(input, { target: { files } }); });
}

const states = () => items.map(item => `${item.path} ${item.state}`);
const elsewhere = () => screen.queryByRole("button", { name: /^Store: / })?.textContent ?? "";
const press = (name: string) => act(async () => { fireEvent.click(screen.getByRole("button", { name })); });

afterEach(async () => {
    await act(async () => { items.forEach(cancelUpload); });
    await act(async () => { closeUploads("store"); });
    cleanup();
    sent = [];
    reloads = 0;
});

test("uploads go on, one after the other, with their page left, and are there when it is back", async () => {
    const view = render(<Page list />);
    await choose(view.container, "a.iso", "b.iso");
    assert.equal(elsewhere(), "");
    await act(async () => view.rerender(<Page list={false} />));
    await act(async () => sent[0].progress(50));
    assert.equal(elsewhere(), "Store: 2 uploads under way (25%)");
    assert.equal(progressOf(items).percent, 25);
    assert.equal(sent[0].cancels, 0);
    await act(async () => sent[0].finish());
    assert.deepEqual(sent.map(one => one.path), ["a.iso", "b.iso"]);
    assert.deepEqual(states(), ["a.iso done", "b.iso sending"]);
    await act(async () => view.rerender(<Page list />));
    assert.equal(elsewhere(), "");
    await press("Cancel");
    assert.equal(sent[1].cancels, 1);
    assert.deepEqual(states(), ["a.iso done", "b.iso cancelled"]);
});

test("the list is read again after the last upload only", async () => {
    const view = render(<Page list />);
    await choose(view.container, "a", "b");
    await act(async () => sent[0].finish());
    assert.equal(reloads, 0);
    await act(async () => sent[1].finish());
    assert.equal(reloads, 1);
});

test("one that failed with its page left is told, then resumed", async () => {
    const view = render(<Page list />);
    await choose(view.container, "a");
    await act(async () => view.rerender(<Page list={false} />));
    await act(async () => sent[0].fail());
    assert.equal(elsewhere(), "Store: 1 upload failed");
    await act(async () => view.rerender(<Page list />));
    assert.equal(screen.queryByText("no room") !== null, true);
    await press("Resume");
    assert.deepEqual(states(), ["a sending"]);
    await act(async () => sent[1].finish());
    assert.deepEqual(states(), ["a done"]);
});

test("a cancelled upload can be resumed, and the next one canceled", async () => {
    const view = render(<Page list />);
    await choose(view.container, "a");
    await press("Cancel");
    await press("Resume");
    assert.equal(sent.length, 2);
    assert.deepEqual(states(), ["a sending"]);
    await press("Cancel");
    assert.equal(sent[1].cancels, 1);
});

test("closing the tab asks while uploads go on, whatever is shown", async () => {
    const asks = () => {
        const event = new Event("beforeunload", { cancelable: true });
        window.dispatchEvent(event);
        return event.defaultPrevented;
    };
    const view = render(<Page list />);
    assert.equal(asks(), false);
    await choose(view.container, "a");
    await act(async () => view.rerender(<Page list={false} />));
    assert.equal(asks(), true);
    await act(async () => sent[0].finish());
    assert.equal(asks(), false);
});
