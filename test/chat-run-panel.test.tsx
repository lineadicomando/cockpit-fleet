import "./dom.ts";
import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import React, { useState } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import cockpit, { calls, setSpawnHandler, type SpawnCall } from "./mocks/cockpit.ts";
import { RunPanelToggle, WithRunPanel, useRunPanel } from "../src/components/ChatRunPanel.tsx";
import { SessionRuns } from "../src/components/ChatPage.tsx";
import type { ChatState } from "../src/lib/chat.ts";
import { runFollowed } from "../src/lib/runs.ts";
import { SessionContext } from "../src/lib/session.tsx";
import type { ChatInfo, ChatSessionRuns } from "../src/lib/types.ts";

const last = (args: string[]) => args[args.length - 1] ?? "";
const view = (width: number) => (window as unknown as { happyDOM: { setViewport(to: { width: number }): void } }).happyDOM.setViewport({ width });

beforeEach(() => {
    window.localStorage.clear();
    view(1600);
    setSpawnHandler((call: SpawnCall) => {
        const { id } = JSON.parse(call.input ?? "{}") as { id: string };
        const command = last(call.args);
        if (command === "run.get") {
            const kind = id === "flow" ? "workflow" : id === "scan" ? "netscan" : "playbook";
            return JSON.stringify({ ok: true, data: {
                id, kind, status: "successful", title: id, created_at: 1_700_000_000, started_at: 1_700_000_000, finished_at: 1_700_000_060,
                created_by: "anna", options: {}, stats: {}, pruned_at: id === "old" ? 1_700_900_000 : null,
            } });
        }
        if (command === "run.log") return JSON.stringify({ ok: true, data: { text: `output of ${id}`, offset: 9, more: false } });
        return JSON.stringify({ ok: true, data: { run: { id, status: "successful" }, nodes: [], edges: [], resumed_from: null } });
    });
});
afterEach(cleanup);

const run = (id: string, status = "running") => ({ id, title: `Run ${id}`, status });
// A run not ended is running, or queued when its name says so.
const runs = (not_ended: string[], ended: string[] = []): ChatSessionRuns => ({
    launched: 1, allowed: 5, granted: 0, not_ended: not_ended.map(id => run(id, id.startsWith("q") ? "queued" : "running")),
    ended: ended.map(id => run(id, "successful")),
});

let mounts = 0;
function Inside() {
    useState(() => { mounts++; });
    return <textarea aria-label="Message" />;
}

function Page({ sessionRuns }: { sessionRuns: ChatSessionRuns | null }) {
    const panel = useRunPanel();
    return (
        <>
            <RunPanelToggle panel={panel} />
            <WithRunPanel panel={panel} state={{ fleetSession: "s1", sessionRuns } as unknown as ChatState}><Inside /></WithRunPanel>
        </>
    );
}

function page(sessionRuns: ChatSessionRuns | null, commands = ["run.get", "run.log"]) {
    return (
        <SessionContext.Provider value={{ user: "anna", role: "operator", rights: [], version: "0", commands, chat: true }}>
            <Page sessionRuns={sessionRuns} />
        </SessionContext.Provider>
    );
}

const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 30)); });
const toggle = () => screen.getByRole("button", { name: "Output of the runs" });
const isOpen = () => screen.queryAllByRole("region", { name: "Output of the runs" }).length === 1;
const output = () => document.querySelector(".fleet-log")?.textContent ?? "";

async function open(sessionRuns: ChatSessionRuns | null, commands?: string[]) {
    const shown = render(page(sessionRuns, commands));
    await act(async () => fireEvent.click(toggle()));
    await settle();
    return shown;
}

test("the panel is closed at first, and asks for nothing", async () => {
    render(page(runs(["r1"])));
    await settle();
    assert.equal(isOpen(), false);
    assert.equal(toggle().getAttribute("aria-expanded"), "false");
    assert.equal(toggle().classList.contains("pf-m-primary"), false);
    assert.equal(calls.length, 0);
});

test("open, it shows the run's output; what is beside it is not mounted again, and closing gives the focus back", async () => {
    mounts = 0;
    await open(runs(["r1"]));
    assert.equal(isOpen(), true);
    assert.equal(output(), "output of r1");
    // The button alone names the panel and says that it is open.
    assert.equal(toggle().getAttribute("aria-expanded"), "true");
    assert.equal(toggle().classList.contains("pf-m-primary"), true);
    assert.equal(screen.queryAllByRole("heading").length, 0);
    assert.equal(calls.some(call => last(call.args) === "run.events"), false);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Close the output of the runs" })));
    assert.equal(isOpen(), false);
    assert.equal(toggle().classList.contains("pf-m-primary"), false);
    assert.equal(document.activeElement === toggle(), true);
    assert.equal(mounts, 1);
});

test("it opens as its user left it, not as another did", async () => {
    await open(runs(["r1"]));
    cleanup();
    render(page(runs(["r1"])));
    await settle();
    assert.equal(isOpen(), true);
    cleanup();
    window.localStorage.setItem("cockpit-fleet.chat-runs-open.bob", "true");
    window.localStorage.removeItem("cockpit-fleet.chat-runs-open.anna");
    render(page(runs(["r1"])));
    await settle();
    assert.equal(isOpen(), false);
});

test("the width kept is used, one not understood is not", async () => {
    const basis = () => screen.getByRole("region", { name: "Output of the runs" }).style.getPropertyValue("--pf-v6-c-drawer__panel--md--FlexBasis");
    window.localStorage.setItem("cockpit-fleet.chat-runs-width.anna", "712");
    await open(null);
    assert.equal(basis(), "712px");
    cleanup();
    window.localStorage.clear();
    window.localStorage.setItem("cockpit-fleet.chat-runs-width.anna", "wide");
    await open(null);
    assert.equal(basis(), "45%");
});

test("a narrow frame, or who may not read the output, is not offered it", async () => {
    window.localStorage.setItem("cockpit-fleet.chat-runs-open.anna", "true");
    view(1100);
    render(page(runs(["r1"])));
    await settle();
    assert.equal(screen.queryAllByRole("button").length, 0);
    assert.equal(isOpen(), false);
    cleanup();
    view(1600);
    render(page(runs(["r1"]), ["run.get"]));
    await settle();
    assert.equal(screen.queryAllByRole("button").length, 0);
    assert.equal(calls.length, 0);
});

// The runs not ended, above the message box, open the output where it is
// offered; elsewhere each run is a link to its page.
function Runs({ sessionRuns }: { sessionRuns: ChatSessionRuns }) {
    const panel = useRunPanel();
    const state = { fleetSession: "s1", profile: "assisted", sessionRuns, runsError: "" } as unknown as ChatState;
    return <WithRunPanel panel={panel} state={state}><SessionRuns state={state} info={{ modes: {} } as unknown as ChatInfo} panel={panel} /></WithRunPanel>;
}
function WithRuns({ sessionRuns }: { sessionRuns: ChatSessionRuns }) {
    return (
        <SessionContext.Provider value={{ user: "anna", role: "operator", rights: [], version: "0", commands: ["run.get", "run.log"], chat: true }}>
            <Runs sessionRuns={sessionRuns} />
        </SessionContext.Provider>
    );
}

test("the runs not ended open the output beside the conversation, or link each run where it is not offered", async () => {
    render(<WithRuns sessionRuns={runs(["r1"])} />);
    await settle();
    assert.equal(screen.queryAllByRole("button", { name: "Run r1" }).length, 0);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "1 run it launched has not ended" })));
    await settle();
    assert.equal(isOpen(), true);
    cleanup();
    window.localStorage.clear();
    view(1100);
    render(<WithRuns sessionRuns={runs(["r1"])} />);
    await settle();
    assert.equal(screen.queryAllByRole("button", { name: "Run r1" }).length, 1);
    assert.equal(screen.queryAllByRole("button", { name: "1 run it launched has not ended" }).length, 0);
});

test("it follows the newest run running, else the newest ended, until one is chosen", async () => {
    const shown = await open(runs(["r1"]));
    // One queued behind it is not shown before it starts.
    shown.rerender(page(runs(["r1", "q2"])));
    await settle();
    assert.equal(output(), "output of r1");
    shown.rerender(page(runs(["r2", "r3"], ["r1"])));
    await settle();
    assert.equal(output(), "output of r3");
    // Once the newest has ended, another still running is shown.
    shown.rerender(page(runs(["r2"], ["r1", "r3"])));
    await settle();
    assert.equal(output(), "output of r2");
    await act(async () => fireEvent.change(screen.getByRole("combobox", { name: "Run shown" }), { target: { value: "r1" } }));
    await settle();
    assert.equal(output(), "output of r1");
    shown.rerender(page(runs(["r4"], ["r1", "r3", "r2"])));
    await settle();
    assert.equal(output(), "output of r1");
    await act(async () => fireEvent.change(screen.getByRole("combobox", { name: "Run shown" }), { target: { value: "" } }));
    await settle();
    assert.equal(output(), "output of r4");
});

test("with no run, an output deleted or not for this role, and a workflow, it says so and reads none", async () => {
    await open(runs([]));
    assert.equal(screen.queryAllByText("No run yet").length, 1);
    for (const [id, said] of [["old", /was deleted on/], ["scan", /is shown to operators/]] as const) {
        cleanup();
        window.localStorage.clear();
        await open(runs([id]));
        assert.equal(screen.queryAllByText(said).length, 1);
    }
    cleanup();
    window.localStorage.clear();
    await open(runs(["flow"]));
    assert.equal(calls.some(call => last(call.args) === "workflow.progress"), true);
    assert.equal(calls.some(call => last(call.args) === "run.log"), false);
});

test("a workflow shows the output of its step running, else the first failed, else another chosen by its name", async () => {
    let running = true;
    const step = (id: string, name: string, status: string | null, started = 0) => ({
        id, name, state: status === null ? "waiting" : "active", carried: false, error: "", approval: "none", inventory: "", limit: "",
        run: status ? { id: `run-${id}`, kind: "playbook", status, title: name, started_at: 1_700_000_000 + started, finished_at: null, pruned_at: null } : null,
    });
    setSpawnHandler((call: SpawnCall) => {
        const { id } = JSON.parse(call.input ?? "{}") as { id: string };
        const command = last(call.args);
        if (command === "run.get") {
            return JSON.stringify({ ok: true, data: { id, kind: "workflow", status: "running", title: id, created_at: 1_700_000_000, started_at: 1_700_000_000, finished_at: null,
                created_by: "anna", options: {}, stats: {}, pruned_at: null } });
        }
        if (command === "run.log") return JSON.stringify({ ok: true, data: { text: `output of ${id}`, offset: 9, more: false } });
        return JSON.stringify({ ok: true, data: { run: { id, status: "running" }, resumed_from: null,
            nodes: [step("a", "chkdsk", "successful"), step("b", "wim-scan", running ? "running" : "failed", 60), step("c", "sfc", null)],
            edges: [{ from: "a", to: "b", condition: "success" }, { from: "b", to: "c", condition: "success" }] } });
    });
    // The output of a run going on is read every 1.5 s.
    const poll = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 1600)); });
    await open(runs(["flow"]));
    await settle();
    const heading = () => screen.queryAllByText(/^Output of (?!the runs$)/).map(one => one.textContent).join("|");
    assert.equal(heading(), "Output of wim-scan");
    await poll();
    assert.equal(output(), "output of run-b");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "chkdsk" })));
    await settle();
    assert.equal(heading(), "Output of chkdsk");
    assert.equal(output(), "output of run-a");
    assert.equal(screen.getByRole("button", { name: "chkdsk" }).getAttribute("aria-pressed"), "true");
    assert.equal(screen.queryAllByRole("button", { name: "sfc" }).length, 0);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Follow the workflow" })));
    await poll();
    assert.equal(output(), "output of run-b");
    // Failed, it is still the one shown; the steps' names do not leave the chat.
    running = false;
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 2100)); });
    assert.equal(heading(), "Output of wim-scan");
    assert.equal(cockpit.location.path.length, 0);
});

test("the run opens on its page, which goes back to the chat", async () => {
    const gone: unknown[][] = [];
    const go = cockpit.location.go;
    cockpit.location.path = ["chat"];
    cockpit.location.go = (...args: unknown[]) => { gone.push(args); };
    try {
        await open(runs(["r1"]));
        await act(async () => fireEvent.click(screen.getByRole("button", { name: "Open the run" })));
        assert.deepEqual(gone, [[["runs", "r1"], { from: "chat" }]]);
    } finally {
        cockpit.location.go = go;
        cockpit.location.path = [];
    }
});

test("the run followed is the newest running, else the newest ended, else the newest launched", () => {
    assert.equal(runFollowed(null), "");
    assert.equal(runFollowed(runs([])), "");
    assert.equal(runFollowed(runs(["q1", "q2"])), "q2");
    assert.equal(runFollowed(runs(["q3"], ["a", "b"])), "b");
    assert.equal(runFollowed(runs(["r1", "r2", "q3"], ["a"])), "r2");
});
