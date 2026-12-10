import "./dom.ts";
import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { undo } from "@codemirror/commands";
import { EditorView } from "@codemirror/view";
import { calls, setSpawnHandler, type SpawnCall } from "./mocks/cockpit.ts";
import { FilesPage } from "../src/components/FilesPage.tsx";
import { SessionContext } from "../src/lib/session.tsx";

// Booleans and strings, never elements: a failing assertion prints what it compares.

// What is saved: the files of an inventory written here, as anyone leaves them.
let saved: Map<string, string>;
let revision: number;
// The files a draft that waits changes, and whether main did too.
let drafted: { path: string; conflict: boolean }[];
// The merges the backend refuses, and the paths it was last asked to merge.
let refusals = 0;
let merged: string[] | null = null;
// How the syntax check asked for goes: still running, then this.
let checkRun: { status: string; lint?: string } = { status: "running" };
const change = (path: string, content: string | null) => {
    if (content === null) saved.delete(path);
    else saved.set(path, content);
    revision++;
};

let inventory = 0;
beforeEach(() => {
    saved = new Map([["hosts.yaml", "one: 1\ntwo: 2\nthree: 3\n"]]);
    revision = 1;
    drafted = [];
    refusals = 0;
    merged = null;
    checkRun = { status: "running" };
    inventory++;
});
afterEach(cleanup);

// A file of a name of its own for each test: what is open is kept by inventory.
const id = () => `i${inventory}`;

function backend(call: SpawnCall): string {
    const command = call.args[call.args.length - 1];
    const params = JSON.parse(call.input || "{}");
    const answer = (data: unknown) => JSON.stringify({ ok: true, data });
    const refuse = (code: string, message: string) => JSON.stringify({ ok: false, error: { code, message } });
    const now = saved.get(params.path);
    switch (command) {
        case "inventory.list": return answer({ inventories: [{ id: id(), name: "room", kind: "managed" }] });
        case "file.list": return answer({
            files: [...saved].map(([path, text]) => ({ path, size: text.length })), directories: [], truncated: false, editable: true, revision: `r${revision}`,
        });
        case "file.read": return now === undefined ? refuse("not_found", "no such file")
            : answer({ path: params.path, content: now, sha256: `sha of ${now}`, binary: false, size: now.length });
        case "file.history": return answer({ commits: [{ revision: "r2", author: "anna", time: 1_700_000_000, subject: "Take 1 change from a draft" }] });
        case "draft.list": return answer({ drafts: drafted.length ? [{
            id: id(), name: "room", kind: "inventory", draft: "s1", revision: "d1", author: "anna", time: 1_700_000_000,
            changes: drafted.length, conflicts: 0, files: drafted,
        }] : [] });
        case "draft.diff": return answer({
            draft: "s1", revision: "d1", author: "anna", time: 1_700_000_000, text: "", cut: false, checks: [],
            changes: drafted.map(change => ({ ...change, status: "changed", directory: false })),
        });
        case "draft.merge":
            if (refusals > 0) {
                refusals--;
                return refuse("conflict", "the draft changed since it was shown");
            }
            merged = params.paths;
            change("hosts.yaml", "from: draft\n");
            drafted = [];
            return answer({ revision: `r${revision}`, left: 0, discarded: true });
        case "file.write":
            if (params.expected !== (now === undefined ? "" : `sha of ${now}`)) return refuse("conflict", "hosts.yaml was changed by someone else: reload it");
            change(params.path, params.content);
            return answer({ revision: `r${revision}`, sha256: `sha of ${params.content}`, check_run_id: null });
        case "file.check": return answer({ run_id: "c1" });
        case "run.get": return answer({ id: "c1", status: checkRun.status, options: { lint: checkRun.lint }, error: null });
        case "run.log": return answer({ text: "", offset: 0, more: false });
        default: return answer(null);
    }
}

async function show() {
    setSpawnHandler(backend);
    await act(async () => {
        render(<SessionContext.Provider value={{ user: "anna", role: "admin", rights: [], version: "0", commands: ["draft.list"], chat: false }}>
            <FilesPage id={id()} />
        </SessionContext.Provider>);
    });
}

async function openHosts() {
    await show();
    await act(async () => fireEvent.click(within(screen.getByRole("tree")).getByText("hosts.yaml")));
}

const editor = () => EditorView.findFromDOM((document.querySelector(".fleet-code") as HTMLElement).shadowRoot!.querySelector(".cm-editor") as HTMLElement)!;
const text = () => editor().state.doc.toString();
const type = (what: string) => act(async () => editor().dispatch({ changes: { from: 0, insert: what } }));
const says = (what: string) => screen.queryAllByText(what).length > 0;
const press = (name: string) => act(async () => fireEvent.click(screen.getByRole("button", { name })));
const saveOff = () => (screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled;
const written = () => calls.filter(call => call.args[call.args.length - 1] === "file.write").length;

const CHANGED = "This file was changed elsewhere: what is shown is the version saved now";
const CONFLICT = "This file was changed elsewhere while you were editing it";
const GONE = "This file was deleted elsewhere";

// The page left for the assistant's, and come back to.
async function awayAndBack(meanwhile: () => void) {
    cleanup();
    meanwhile();
    await show();
}

test("an open file with no changes shows what the assistant saved meanwhile", async () => {
    await openHosts();
    await awayAndBack(() => change("hosts.yaml", "one: 1\ntwo: 22\nthree: 3\n"));
    assert.equal(text(), "one: 1\ntwo: 22\nthree: 3\n");
    assert.equal(says(CHANGED) && document.body.textContent!.includes("Take 1 change from a draft"), true);
    await type("# mine\n");
    await press("Save");
    assert.equal(saved.get("hosts.yaml"), "# mine\none: 1\ntwo: 22\nthree: 3\n");
    assert.equal(says(CHANGED), false);
});

test("changes not saved stay, and are compared, then kept", async () => {
    await openHosts();
    await type("# mine\n");
    await awayAndBack(() => change("hosts.yaml", "one: 1\ntwo: 22\nthree: 3\n"));
    assert.equal(text(), "# mine\none: 1\ntwo: 2\nthree: 3\n");
    assert.equal(says(CONFLICT) && saveOff(), true);
    await press("Compare");
    const lines = [...document.querySelectorAll(".fleet-diff span")].map(line => line.textContent!.trim());
    assert.deepEqual(lines.filter(line => /^[-+]/.test(line)), ["+# mine", "-two: 22", "+two: 2"]);
    await act(async () => fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Keep mine" })));
    assert.equal(says(CONFLICT) || saveOff(), false);
    await press("Save");
    assert.equal(saved.get("hosts.yaml"), "# mine\none: 1\ntwo: 2\nthree: 3\n");
});

test("the saved version taken can be undone in the editor", async () => {
    await openHosts();
    await type("# mine\n");
    await awayAndBack(() => change("hosts.yaml", "two: 22\n"));
    await press("Take the saved version");
    assert.equal(text(), "two: 22\n");
    assert.equal(says(CONFLICT), false);
    assert.equal(saveOff(), true);
    await act(async () => { undo(editor()); });
    assert.equal(text(), "# mine\none: 1\ntwo: 2\nthree: 3\n");
    assert.equal(saveOff(), false);
});

test("a save refused for a change not seen yet offers the same choice", async () => {
    await openHosts();
    await type("# mine\n");
    change("hosts.yaml", "two: 22\n");
    await press("Save");
    assert.equal(written(), 1);
    assert.equal(says(CONFLICT), true);
    assert.equal(says("hosts.yaml was changed by someone else: reload it"), false);
    assert.equal(text(), "# mine\none: 1\ntwo: 2\nthree: 3\n");
});

test("the page finds a change by itself, also while it is shown", async t => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    await openHosts();
    change("hosts.yaml", "two: 22\n");
    for (let turn = 0; turn < 3; turn++) await act(async () => { t.mock.timers.tick(10_000); });
    assert.equal(text(), "two: 22\n");
});

test("a file deleted elsewhere keeps its text, to be saved again", async () => {
    await openHosts();
    await awayAndBack(() => change("hosts.yaml", null));
    assert.equal(says(GONE), true);
    await press("Save it again");
    assert.equal(saved.get("hosts.yaml"), "one: 1\ntwo: 2\nthree: 3\n");
    assert.equal(says(GONE), false);
});

test("a change of this page is not told as someone else's", async () => {
    await openHosts();
    await type("# mine\n");
    await press("Save");
    assert.equal(written(), 1);
    assert.equal(says(CHANGED) || says(CONFLICT), false);
});

test("a file with Windows line ends opens with nothing to save", async () => {
    saved.set("hosts.yaml", "one: 1\r\ntwo: 2\r\n");
    await openHosts();
    assert.equal(saveOff(), true);
});

const checkButton = () => screen.getByRole("button", { name: /Check syntax/ }) as HTMLButtonElement;

test("the button of a syntax check waits for it, then takes the colour of how it went", async t => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    await openHosts();
    await act(async () => fireEvent.click(checkButton()));
    assert.equal(checkButton().disabled, true);
    assert.equal(checkButton().classList.contains("pf-m-in-progress"), true);
    checkRun = { status: "successful", lint: "findings" };
    for (let turn = 0; turn < 3; turn++) await act(async () => { t.mock.timers.tick(1000); });
    assert.equal(checkButton().disabled, false);
    assert.equal(checkButton().className.includes("fleet-check-warning"), true);
    assert.equal(says("The syntax is correct; ansible-lint has remarks"), true);
    await type("# mine\n");
    assert.equal(checkButton().className.includes("fleet-check-"), false);
});

const DRAFT = "A draft of the assistant changes this file";
const UNSAVED = "Files to merge are open with changes of yours that were not saved";

test("an open file says that a draft changes it, until it is merged", async () => {
    drafted = [{ path: "hosts.yaml", conflict: false }];
    await openHosts();
    assert.equal(says(DRAFT), true);
    await act(async () => fireEvent.click(screen.getAllByRole("button", { name: "Review" })[1]));
    assert.equal(says(UNSAVED), false);
    await press("Merge into main");
    assert.equal(says(DRAFT), false);
    assert.equal(text(), "from: draft\n");
    assert.equal(says(CHANGED), true);
});

test("a draft of other files is not told on this one, a conflict is", async () => {
    drafted = [{ path: "other.yaml", conflict: false }];
    await openHosts();
    assert.equal(says(DRAFT), false);
    cleanup();
    drafted = [{ path: "hosts.yaml", conflict: true }];
    await show();
    assert.equal(says(`${DRAFT}, which was changed here too since: it cannot be merged as it is`), true);
});

test("a merge refused keeps the files left out of it", async () => {
    drafted = [{ path: "hosts.yaml", conflict: false }, { path: "other.yaml", conflict: false }];
    refusals = 1;
    await openHosts();
    await act(async () => fireEvent.click(screen.getAllByRole("button", { name: "Review" })[1]));
    const box = () => document.getElementById("draft-change-other.yaml") as HTMLInputElement;
    await act(async () => fireEvent.click(box()));
    await press("Merge the chosen files");
    assert.equal(says("the draft changed since it was shown"), true);
    assert.equal(box().checked, false);
    await press("Merge the chosen files");
    assert.equal(JSON.stringify(merged), JSON.stringify(["hosts.yaml"]));
});

test("the review warns of a text not saved, which the merge leaves in the editor", async () => {
    drafted = [{ path: "hosts.yaml", conflict: false }];
    await openHosts();
    await type("# mine\n");
    await act(async () => fireEvent.click(screen.getAllByRole("button", { name: "Review" })[1]));
    assert.equal(says(UNSAVED), true);
    await press("Merge into main");
    assert.equal(text(), "# mine\none: 1\ntwo: 2\nthree: 3\n");
    assert.equal(says(CONFLICT), true);
});

test("the review on a draft's own page warns of what was not saved in it", async () => {
    drafted = [{ path: "hosts.yaml", conflict: false }];
    setSpawnHandler(backend);
    await act(async () => {
        render(<SessionContext.Provider value={{ user: "anna", role: "admin", rights: [], version: "0", commands: ["draft.list"], chat: false }}>
            <FilesPage id={id()} draft="s1" />
        </SessionContext.Provider>);
    });
    await act(async () => fireEvent.click(within(screen.getByRole("tree")).getByText("hosts.yaml")));
    await type("# mine\n");
    await press("Review and merge");
    assert.equal(says("Files of the draft have changes of yours that were not saved"), true);
    assert.equal(says(UNSAVED), false);
});
