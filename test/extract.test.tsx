import "./dom.ts";
import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { calls, setSpawnHandler, type SpawnCall } from "./mocks/cockpit.ts";
import { FilesPage } from "../src/components/FilesPage.tsx";
import { SessionContext } from "../src/lib/session.tsx";

// Booleans and strings, never elements: a failing assertion prints what it compares.

const TARGET = "/home/anna/fleet/infra/tools/usb.sh";
// What fleet project extracted says of tools/usb.sh: nothing extracted yet, or a state.
let state: string | null;
// What fleet answers to extract when something is in the way.
let inWay: boolean;

beforeEach(() => {
    state = null;
    inWay = false;
    calls.length = 0;
});
afterEach(cleanup);

function backend(call: SpawnCall): string {
    const answer = (data: unknown) => JSON.stringify({ ok: true, data });
    if (call.args[0] === "/usr/bin/fleet") {
        const args = call.args.slice(1);
        if (args.includes("extracted")) {
            if (args.includes("--update")) {
                state = "up to date";
                return JSON.stringify({ files: [], updated: [TARGET] });
            }
            return JSON.stringify({ files: state === null ? [] : [{
                project: "infra", path: "tools/usb.sh", target: TARGET, state,
                ...(state === "behind" ? { diff: "--- a\n+++ b\n-echo one\n+echo two\n" } : {}),
            }], updated: [] });
        }
        const files = [{ path: "tools/usb.sh", target: TARGET, state: inWay ? "in the way" : "new" }];
        return JSON.stringify({ project: "infra", target: TARGET, files });
    }
    const command = call.args[call.args.length - 1];
    switch (command) {
        case "project.list": return answer({ projects: [{ id: "p1", name: "infra", kind: "git" }] });
        case "file.list": return answer({ files: [{ path: "tools/usb.sh", size: 10, executable: true }], directories: ["tools"], truncated: false, editable: false, revision: "r1" });
        case "file.read": return answer({ path: "tools/usb.sh", content: "echo one\n", sha256: "s", binary: false, size: 9 });
        default: return answer(null);
    }
}

async function show(id = "p1", commands = ["file.download"]) {
    setSpawnHandler(backend);
    await act(async () => {
        render(<SessionContext.Provider value={{ user: "anna", role: "admin", rights: [], version: "0", commands, chat: false }}>
            <FilesPage id={id} />
        </SessionContext.Provider>);
    });
    await act(async () => fireEvent.click(within(screen.getByRole("tree")).getByText("usb.sh")));
}

const has = (name: string) => screen.queryAllByRole("button", { name }).length > 0;
const press = (name: string) => act(async () => fireEvent.click(screen.getByRole("button", { name })));
const inDialog = (name: string) => act(async () => fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name })));
const dialogText = () => screen.getByRole("dialog").textContent ?? "";
const fleetCalls = () => calls.filter(call => call.args[0] === "/usr/bin/fleet").map(call => call.args.slice(1).join(" "));

test("an administrator extracts a file of a project into the home, as the user", async () => {
    await show();
    await press("Extract");
    assert.equal(dialogText().includes(`It goes to ${TARGET}`), true);
    await inDialog("Extract");
    assert.equal(dialogText().includes("In your home:") && dialogText().includes(TARGET), true);
    assert.deepEqual(fleetCalls(), [
        "--json project extract --dry-run -- p1 tools/usb.sh",
        "--json project extracted --diff -- p1 tools/usb.sh",
        "--json project extract -- p1 tools/usb.sh",
    ]);
    // Done: nothing left busy, only a way out.
    const buttons = within(screen.getByRole("dialog")).getAllByRole("button").map(button => `${button.textContent}:${(button as HTMLButtonElement).disabled}`);
    assert.equal(buttons.includes("Close:false") && !buttons.some(text => text.startsWith("Extract")), true);
    // As the user: neither sudo nor Cockpit's administrative access.
    assert.equal(calls.filter(call => call.args[0] === "/usr/bin/fleet").every(call => !call.options.superuser), true);
});

test("nothing is extracted over a file in the way", async () => {
    inWay = true;
    await show();
    await press("Extract");
    assert.equal(dialogText().includes("In the way, so nothing would be written:"), true);
    assert.equal((within(screen.getByRole("dialog")).getByRole("button", { name: "Extract" }) as HTMLButtonElement).disabled, true);
});

test("a change of the project is shown before it is taken", async () => {
    state = "behind";
    await show();
    await press("Extract");
    assert.equal(dialogText().includes("Update tools/usb.sh in your home"), true);
    assert.equal(dialogText().includes("+echo two"), true);
    await inDialog("Bring up to date");
    assert.equal(fleetCalls().includes("--json project extracted --update --yes -- p1 tools/usb.sh"), true);
    assert.equal(dialogText().includes("In your home:"), true);
});

test("only an administrator, and only a project's files, are extracted", async () => {
    await show("p1", []);
    assert.equal(has("Extract"), false);
    cleanup();
    await show("i1");
    assert.equal(has("Extract"), false);
    assert.equal(has("Download"), true);
});

test("where the files of a project come from is behind the icon beside its name", async () => {
    await show();
    assert.equal(document.body.textContent?.includes("These files come from a git repository"), false);
    await press("About this page");
    assert.equal(document.body.textContent?.includes("These files come from a git repository"), true);
});
