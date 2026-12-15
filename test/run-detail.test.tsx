import "./dom.ts";
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import cockpit, { setSpawnHandler, type SpawnCall } from "./mocks/cockpit.ts";
import { RunDetailPage } from "../src/components/RunsPage.tsx";
import { CycleOutcomeTable } from "../src/components/ChecksPage.tsx";
import { SessionContext } from "../src/lib/session.tsx";
import { chat } from "../src/lib/chat-agent.ts";

afterEach(cleanup);

const last = (args: string[]) => args[args.length - 1] ?? "";

// Seven hosts failed: five named, the rest counted.
const STATS: Record<string, object> = { "pc-down": { unreachable: 1 }, "srv": { ok: 4, changed: 2 }, "web": { ok: 5 } };
for (let n = 1; n <= 7; n++) STATS[`lab${n}`] = { ok: 1, failures: 1 };

async function page(stats: Record<string, object>) {
    setSpawnHandler((call: SpawnCall) => {
        const data: Record<string, unknown> = {
            "run.get": {
                id: "r1", kind: "playbook", status: "failed", title: "update", created_at: 1_700_000_000,
                started_at: 1_700_000_000, finished_at: 1_700_000_060, created_by: "anna", options: {}, stats,
            },
        };
        return JSON.stringify({ ok: true, data: data[last(call.args)] ?? null });
    });
    await act(async () => {
        render(<SessionContext.Provider value={{ user: "anna", role: "viewer", rights: [], version: "0", commands: ["run.get"], chat: false }}>
            <RunDetailPage id="r1" />
        </SessionContext.Provider>);
    });
}

test("a run's outcome is told in a line under its title, the hosts that went wrong by name", async () => {
    await page(STATS);
    const line = screen.getByRole("group", { name: "Outcome" }).textContent ?? "";
    assert.equal(line, "1 unreachablepc-down7 failedlab1, lab2, lab3, lab4, lab5 and 2 more1 changed1 OK");
});

test("a run with no hosts yet has no outcome line", async () => {
    await page({});
    assert.equal(screen.queryByRole("group", { name: "Outcome" }) !== null, false);
});

// A playbook that carries on without a host passes: the hosts it carried on without are named.
test("the hosts a rescue or ignore_errors let pass are named, and come first after those that failed", async () => {
    await page({ "pc1": { ok: 4 }, "pc2": { ok: 3, rescued: 1 }, "pc3": { ok: 2, ignored: 1 } });
    const line = screen.getByRole("group", { name: "Outcome" }).textContent ?? "";
    assert.equal(line, "1 rescuedpc21 with errors ignoredpc33 OK");
    const rows = screen.getAllByRole("row").map(row => row.textContent ?? "");
    assert.deepEqual(rows.slice(1, 4).map(text => text.slice(0, 3)), ["pc2", "pc3", "pc1"]);
    assert.equal(screen.getAllByRole("columnheader").map(head => head.textContent).join(","),
        "Host,OK,Changed,Failures,Unreachable,Rescued,Ignored,Skipped");
});

async function helpPage(status: string) {
    setSpawnHandler((call: SpawnCall) => {
        const data: Record<string, unknown> = {
            "run.get": {
                id: "r1", kind: "playbook", status, title: "updates", created_at: 1_700_000_000,
                started_at: status === "queued" ? null : 1_700_000_000, finished_at: status === "running" || status === "queued" ? null : 1_700_000_060,
                created_by: "anna", options: {}, stats: {},
            },
            "run.log": { text: "", offset: 0, more: false },
        };
        return JSON.stringify({ ok: true, data: data[last(call.args)] ?? null });
    });
    await act(async () => {
        render(<SessionContext.Provider value={{ user: "anna", role: "operator", rights: [], version: "0", commands: ["run.get", "run.log"], chat: true }}>
            <RunDetailPage id="r1" />
        </SessionContext.Provider>);
    });
}

const assistance = () => screen.queryByRole("button", { name: "Assistance" });

test("a run running has Assistance, which asks whether it is stuck; one queued has none", async () => {
    await helpPage("running");
    assert.equal(assistance() !== null, true);
    await act(async () => fireEvent.click(assistance()!));
    const draft = chat.getState().draft;
    assert.equal(draft.startsWith("The run r1 (updates) has been running for "), true);
    assert.equal(draft.includes("Do not cancel the run"), true);
    chat.takeDraft();
    cleanup();
    await helpPage("queued");
    assert.equal(assistance() !== null, false);
});

test("an ended run's Assistance asks to examine how it went", async () => {
    await helpPage("failed");
    await act(async () => fireEvent.click(assistance()!));
    assert.equal(chat.getState().draft.startsWith("Examine the run r1 (updates)"), true);
    chat.takeDraft();
});

test("a workflow's page shows the output of its step running, another chosen by its name without leaving the page", async () => {
    const step = (id: string, name: string, status: string) => ({
        id, name, state: "active", carried: false, error: "", approval: "none", inventory: "", limit: "",
        run: { id: `run-${id}`, kind: "playbook", status, title: name, started_at: 1_700_000_000, finished_at: null, pruned_at: null },
    });
    setSpawnHandler((call: SpawnCall) => {
        const { id } = JSON.parse(call.input ?? "{}") as { id: string };
        const data: Record<string, unknown> = {
            "run.get": {
                id: "r1", kind: "workflow", status: "running", title: "maintain", created_at: 1_700_000_000,
                started_at: 1_700_000_000, finished_at: null, created_by: "anna", options: {}, stats: {},
            },
            "workflow.progress": {
                run: { id: "r1", status: "running" }, resumed_from: null,
                nodes: [step("a", "chkdsk", "successful"), step("b", "optimize", "running")],
                edges: [{ from: "a", to: "b", condition: "success" }],
            },
            "run.log": { text: `output of ${id}`, offset: 9, more: false },
        };
        return JSON.stringify({ ok: true, data: data[last(call.args)] ?? null });
    });
    await act(async () => {
        render(<SessionContext.Provider value={{ user: "anna", role: "operator", rights: [], version: "0", commands: ["run.get", "run.log", "workflow.progress"], chat: false }}>
            <RunDetailPage id="r1" />
        </SessionContext.Provider>);
    });
    const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 100)); });
    const heading = () => screen.queryAllByText(/^Output of /).map(one => one.textContent).join("|");
    const output = () => document.querySelector(".fleet-log")?.textContent ?? "";
    await settle();
    assert.equal(heading(), "Output of optimize");
    // The output of a run going on is read every 1.5 s.
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 1600)); });
    assert.equal(output(), "output of run-b");
    const path = cockpit.location.path.join("/");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "chkdsk" })));
    await settle();
    assert.equal(heading(), "Output of chkdsk");
    assert.equal(output(), "output of run-a");
    assert.equal(cockpit.location.path.join("/"), path);
});

test("a workflow's page draws its steps as a graph where it fits, the conditions of its links told", async () => {
    const step = (id: string, name: string, status: string, state = "active") => ({
        id, name, state, carried: false, error: "", approval: "none", inventory: "", limit: "",
        run: { id: `run-${id}`, kind: "playbook", status, title: name, started_at: 1_700_000_000, finished_at: null, pruned_at: null },
    });
    setSpawnHandler((call: SpawnCall) => {
        const data: Record<string, unknown> = {
            "run.get": {
                id: "r1", kind: "workflow", status: "running", title: "maintain", created_at: 1_700_000_000,
                started_at: 1_700_000_000, finished_at: null, created_by: "anna", options: {}, stats: {},
            },
            "workflow.progress": {
                run: { id: "r1", status: "running" }, resumed_from: null,
                nodes: [step("a", "chkdsk", "failed", "failure"), step("b", "repair", "running"), step("c", "optimize", "successful", "success"),
                    step("d", "report", "queued", "ready")],
                edges: [{ from: "a", to: "c", condition: "success" }, { from: "a", to: "b", condition: "failure" }, { from: "c", to: "d", condition: "always" },
                    { from: "b", to: "d", condition: "always" }],
            },
            "run.log": { text: "", offset: 0, more: false },
        };
        return JSON.stringify({ ok: true, data: data[last(call.args)] ?? null });
    });
    // happy-dom lays nothing out: a box as wide as a large screen.
    const width = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth");
    Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 2000 });
    try {
        await act(async () => {
            render(<SessionContext.Provider value={{ user: "anna", role: "operator", rights: [], version: "0", commands: ["run.get", "run.log", "workflow.progress"], chat: false }}>
                <RunDetailPage id="r1" />
            </SessionContext.Provider>);
        });
        await act(async () => { await new Promise(resolve => setTimeout(resolve, 100)); });
        assert.equal(document.querySelector(".fleet-wfg") !== null, true);
        assert.equal(document.querySelectorAll(".fleet-wfg-arrows .fleet-wfg-link > path").length, 4);
        // Each link where it is in the run: chkdsk failed, so its link on success is left; repair still runs.
        assert.equal([...document.querySelectorAll(".fleet-wfg-arrows .fleet-wfg-link")].map(link => link.getAttribute("class")).join("|"),
            "fleet-wfg-link fleet-wfg-success fleet-wfg-left|fleet-wfg-link fleet-wfg-failure fleet-wfg-taken|"
            + "fleet-wfg-link fleet-wfg-always fleet-wfg-taken|fleet-wfg-link fleet-wfg-always fleet-wfg-waiting");
        assert.equal(document.querySelector(".fleet-wfg-arrows")?.getAttribute("aria-hidden"), "true");
        assert.equal(screen.getByRole("list", { name: "Steps" }).textContent?.includes("after chkdsk, if it fails"), true);
        // Each condition by its mark, not by colour alone.
        assert.equal([...document.querySelectorAll(".fleet-wfg-legend > li")].map(item => item.textContent).join("|"), "Taken|Not taken|On success|✕On failure|±Either way");
    } finally {
        if (width) Object.defineProperty(HTMLElement.prototype, "clientWidth", width);
        else delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth;
    }
});

test("a run on many hosts shows its result per host a page at a time, those that failed first", async () => {
    const stats: Record<string, object> = {};
    for (let n = 1; n <= 120; n++) stats[`pc${String(n).padStart(3, "0")}`] = n === 77 ? { failures: 1 } : { ok: 1 };
    window.localStorage.clear();
    await page(stats);
    const hosts = () => screen.getAllByRole("grid").find(grid => grid.getAttribute("aria-label") === "Result per host")!
        .querySelectorAll("tbody tr");
    assert.equal(hosts().length, 50);
    assert.equal(hosts()[0].textContent?.slice(0, 5), "pc077");
    await act(async () => fireEvent.click(screen.getAllByRole("button", { name: "Go to the last page" })[0]));
    assert.equal(hosts().length, 20);
});

test("what a cycle found on many hosts is shown a page at a time, the worst first", async () => {
    const results = Array.from({ length: 120 }, (_, i) => ({
        host: `pc${String(i).padStart(3, "0")}`, check_id: "c1", check: "disk", state: i === 99 ? "critical" : "ok", summary: "",
    }));
    window.localStorage.clear();
    setSpawnHandler(() => JSON.stringify({ ok: true, data: { run_id: "r1", status: "successful", results } }));
    await act(async () => { render(<CycleOutcomeTable id="r1" status="successful" />); });
    const rows = () => [...screen.getByRole("grid", { name: "What the cycle found" }).querySelectorAll("tbody tr")];
    assert.deepEqual([rows().length, rows()[0].textContent?.slice(0, 5)], [50, "pc099"]);
    await act(async () => fireEvent.click(screen.getAllByRole("button", { name: "Go to the last page" })[0]));
    assert.equal(rows().length, 20);
});
