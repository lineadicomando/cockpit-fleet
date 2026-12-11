import "./dom.ts";
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import cockpit from "cockpit";
import { calls, setSpawnHandler, type SpawnCall } from "./mocks/cockpit.ts";
import { CheckDetailPage } from "../src/components/CheckDetailPage.tsx";
import { SessionContext } from "../src/lib/session.tsx";
import type { CheckState, Role } from "../src/lib/types.ts";

afterEach(cleanup);

const last = (args: string[]) => args[args.length - 1] ?? "";

const state = (host_id: string, host: string, value: CheckState["state"], summary: string, stale = false) => ({
    host_id, check_id: "c1", host, check: "data-disk", kind: "disk", inventory_id: "i1", state: value,
    hard_state: value ?? "ok", state_type: "hard", attempt: 0, max_attempts: 3, summary, metrics: [], details: {},
    checked_at: 1_700_000_000, changed_at: null, next_at: null, running: false, flapping: false,
    acknowledged: false, ack_by: "", ack_at: null, ack_comment: "", in_maintenance: false, paused: false, suppressed: false, open_problem: (value ?? "ok") !== "ok", stale,
}) as CheckState;

const CHECK = {
    id: "c1", name: "data-disk", kind: "disk", inventory_id: "i1", inventory: "room-1", group: "pc",
    interval: 300, retry_interval: 60, max_attempts: 3, params: {}, thresholds: {}, effective_thresholds: {},
    machine_credential_id: null, project_id: null, playbook: "", become: false, enabled: true,
    resume_at: null, disabled_by: "", disabled_at: null, disabled_note: "",
    states: { ok: 1, warning: 0, critical: 1, unknown: 0, pending: 0 }, stale: 1, checking: false,
    last_cycle: { id: "r9", status: "successful", created_at: 1_700_000_000, started_at: 1_700_000_000, finished_at: 1_700_000_010 },
    hosts: [state("h1", "pc01", "ok", "used 40%", true), state("h2", "pc02", "critical", "used 95%")],
    changes: [{ host_id: "h2", host: "pc02", ts: 1_700_000_000, state: "critical", state_type: "hard", summary: "used 95%" }],
};

function backend() {
    setSpawnHandler((call: SpawnCall) => {
        const data: Record<string, unknown> = {
            "check.get": CHECK,
            "run.list": { runs: [{ id: "r9", kind: "check", status: "successful", title: "room-1: 2 hosts", created_at: 1_700_000_000, started_at: 1_700_000_000, finished_at: 1_700_000_010, options: {} }] },
            "check.run": { runs: [], cycles: ["r10"] },
        };
        return JSON.stringify({ ok: true, data: data[last(call.args)] ?? null });
    });
}

const COMMANDS: Record<string, string[]> = {
    viewer: ["check.get", "run.list"],
    operator: ["check.get", "run.list", "check.run", "state.ack", "check.disable", "check.enable"],
};

async function page(role: Role) {
    backend();
    await act(async () => {
        render(<SessionContext.Provider value={{ user: "anna", role, rights: [], version: "0", commands: COMMANDS[role], chat: false }}>
            <CheckDetailPage id="c1" />
        </SessionContext.Provider>);
    });
}

test("a check's page lists its hosts worst first, its cycles and the changes on them", async () => {
    await page("viewer");
    const hosts = within(screen.getByRole("grid", { name: "On its hosts" })).getAllByRole("row").slice(1)
        .map(row => row.textContent ?? "").filter(text => text.includes("pc0"));
    assert.equal(hosts.length, 2);
    assert.equal(hosts[0].includes("pc02"), true);
    assert.equal(within(screen.getByRole("grid", { name: "Recent cycles" })).queryByText("room-1: 2 hosts") !== null, true);
    assert.equal(within(screen.getByRole("grid", { name: "Changes of state" })).queryByRole("button", { name: "pc02" }) !== null, true);
    // An OK that is stale says so, and the check counts it.
    const stale = hosts.findIndex(text => text.includes("Not updated"));
    assert.equal(stale, 1);
    assert.equal(screen.queryByText("1 not updated") !== null, true);
    // A viewer checks nothing now, nor acknowledges.
    assert.equal(screen.queryByRole("button", { name: "Check now" }) !== null, false);
    assert.equal(screen.queryByRole("button", { name: "Acknowledge" }) !== null, false);
});

test("a host of the check opens the host's page, coming back to the check", async () => {
    const went: unknown[][] = [];
    const go = cockpit.location.go;
    const path = cockpit.location.path;
    cockpit.location.go = (...args: unknown[]) => { went.push(args); };
    (cockpit.location as { path: string[] }).path = ["checks", "c1"];
    try {
        await page("viewer");
        const grid = screen.getByRole("grid", { name: "On its hosts" });
        fireEvent.click(within(grid).getByRole("button", { name: "pc02" }));
        assert.deepEqual(went[0], [["hosts", "h2"], { from: "checks/c1" }]);
    } finally {
        cockpit.location.go = go;
        (cockpit.location as { path: string[] }).path = path;
    }
});

test("an operator checks it now, on all its hosts, or acknowledges a problem", async () => {
    await page("operator");
    const header = screen.getAllByRole("button", { name: "Check now" });
    // One for the check, one for each host.
    assert.equal(header.length, 3);
    await act(async () => fireEvent.click(header[0]));
    const run = calls.filter(call => last(call.args) === "check.run").pop();
    assert.deepEqual(JSON.parse(run?.input ?? ""), { id: "c1" });
    assert.equal(screen.getAllByRole("button", { name: "Acknowledge" }).length, 1);
});

test("an operator turns the check off from its page, until a time", async () => {
    await page("operator");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Turn off" })));
    await act(async () => fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Turn off" })));
    const sent = calls.filter(call => last(call.args) === "check.disable").pop();
    const input = JSON.parse(sent?.input ?? "{}");
    assert.deepEqual([input.ids, typeof input.resume_at], [["c1"], "number"]);
});

test("the hosts of a check are shown a page at a time, a filter from the first page", async () => {
    const hosts = CHECK.hosts;
    CHECK.hosts = Array.from({ length: 120 }, (_, i) => state(`h${i}`, `pc${String(i).padStart(3, "0")}`, "ok", "used 40%"));
    try {
        window.localStorage.clear();
        await page("viewer");
        const rows = () => within(screen.getByRole("grid", { name: "On its hosts" })).getAllByRole("button")
            .map(button => button.textContent ?? "").filter(text => /^pc\d{3}$/.test(text));
        assert.equal(rows().length, 50);
        await act(async () => fireEvent.click(screen.getAllByRole("button", { name: "Go to the next page" })[0]));
        assert.equal(rows()[0], "pc050");
        await act(async () => fireEvent.change(screen.getByRole("textbox", { name: "Filter hosts" }), { target: { value: "pc1" } }));
        assert.deepEqual([rows().length, rows()[0]], [20, "pc100"]);
    } finally {
        CHECK.hosts = hosts;
    }
});

test("the hosts of a check are filtered by state from the address, paused apart", async () => {
    const hosts = CHECK.hosts;
    const paused = { ...state("h3", "pc03", "critical", "unreachable"), paused: true };
    CHECK.hosts = [...hosts, paused, state("h4", "pc04", null, "")];
    const options = cockpit.location.options;
    const went: unknown[][] = [];
    const go = cockpit.location.go;
    cockpit.location.go = (...args: unknown[]) => { went.push(args); };
    (cockpit.location as { options: Record<string, unknown> }).options = { state: "critical", from: "overview" };
    try {
        await page("viewer");
        const shown = () => within(screen.getByRole("grid", { name: "On its hosts" })).getAllByRole("button")
            .map(button => button.textContent ?? "").filter(text => /^pc\d+$/.test(text));
        // A host whose checks are paused is not under its old state.
        assert.deepEqual(shown(), ["pc02"]);
        assert.equal(screen.queryByText("Shown: 1 of 4") !== null, true);
        cleanup();
        (cockpit.location as { options: Record<string, unknown> }).options = { state: ["paused", "pending"] };
        await page("viewer");
        assert.deepEqual(shown().sort(), ["pc03", "pc04"]);
        // Removing the filter keeps the other options of the address.
        (cockpit.location as { options: Record<string, unknown> }).options = { state: "critical", from: "overview" };
        cleanup();
        await page("viewer");
        await act(async () => fireEvent.click(screen.getByRole("button", { name: "Clear all filters" })));
        assert.deepEqual(went.pop()?.[1], { from: "overview" });
    } finally {
        CHECK.hosts = hosts;
        cockpit.location.go = go;
        (cockpit.location as { options: Record<string, unknown> }).options = options;
    }
});

test("a host that may be off and cannot be reached is shown as not reached, under its own state", async () => {
    const hosts = CHECK.hosts;
    const off = { ...state("h3", "pc03", "critical", "unreachable: timed out"), suppressed: true, open_problem: false };
    CHECK.hosts = [...hosts, off];
    const options = cockpit.location.options;
    (cockpit.location as { options: Record<string, unknown> }).options = { state: "unreachable" };
    try {
        await page("viewer");
        const rows = within(screen.getByRole("grid", { name: "On its hosts" })).getAllByRole("row").slice(1)
            .map(row => row.textContent ?? "").filter(text => text.includes("pc0"));
        assert.deepEqual(rows.map(text => [text.includes("pc03"), text.includes("Not reached"), text.includes("Critical")]), [[true, true, false]]);
        // Nothing to acknowledge: it is no problem.
        cleanup();
        (cockpit.location as { options: Record<string, unknown> }).options = {};
        await page("operator");
        assert.equal(screen.getAllByRole("button", { name: "Acknowledge" }).length, 1);
    } finally {
        CHECK.hosts = hosts;
        (cockpit.location as { options: Record<string, unknown> }).options = options;
    }
});
