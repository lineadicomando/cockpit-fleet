import "./dom.ts";
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { setSpawnHandler, type SpawnCall } from "./mocks/cockpit.ts";
import { HostsPage } from "../src/components/HostsPage.tsx";
import { SessionContext } from "../src/lib/session.tsx";

afterEach(cleanup);

const last = (args: string[]) => args[args.length - 1] ?? "";

const state = (host_id: string, check: string, kind: string, value: string, summary: string, suppressed = false) => ({
    host_id, check_id: `${check}-id`, host: host_id, check, kind, inventory_id: "i1", state: value, hard_state: value,
    state_type: "hard", attempt: 0, max_attempts: 3, summary, metrics: [], details: {}, checked_at: 1, changed_at: 1,
    next_at: null, running: false, flapping: false, acknowledged: false, ack_by: "", ack_at: null, ack_comment: "",
    in_maintenance: false, suppressed, stale: false,
});

// pc1 is down: its reachability, and three checks it could not run; srv has a full disk.
const STATES = [
    state("pc1", "ping", "reachability", "critical", "unreachable: timed out"),
    state("pc1", "disk", "disk", "unknown", "the host is unreachable", true),
    state("pc1", "memory", "memory", "unknown", "the host is unreachable", true),
    state("pc1", "cpu", "cpu", "unknown", "the host is unreachable", true),
    state("srv", "disk", "disk", "warning", "/ 91% used"),
];

async function page() {
    window.localStorage.clear();
    setSpawnHandler((call: SpawnCall) => {
        const data: Record<string, unknown> = {
            "inventory.list": { inventories: [{ id: "i1", name: "lab" }] },
            "state.list": { states: STATES, counts: { ok: 0, warning: 1, critical: 1, unknown: 3, pending: 0 } },
            "host.list": { hosts: ["pc1", "srv"].map(id => ({ id, name: id, inventory_id: "i1", inventory: "lab", groups: [], facts: {}, states: {} })) },
        };
        return JSON.stringify({ ok: true, data: data[last(call.args)] ?? null });
    });
    await act(async () => {
        render(<SessionContext.Provider value={{ user: "anna", role: "viewer", rights: [], version: "0", commands: ["state.list"], chat: false }}>
            <HostsPage />
        </SessionContext.Provider>);
    });
}

const rows = () => within(screen.getByRole("grid", { name: "Problems" })).getAllByRole("row").slice(1)
    .map(row => within(row).getAllByRole("button").map(button => button.textContent).slice(0, 2).join(" "));

test("a host that cannot be reached is one problem, the checks it could not run folded in it", async () => {
    await page();
    assert.deepEqual(rows(), ["pc1 ping", "srv disk"]);
    const more = screen.getByRole("button", { name: "And 3 checks it could not run" });
    assert.equal(more.getAttribute("aria-expanded"), "false");
    await act(async () => fireEvent.click(more));
    assert.deepEqual(rows(), ["pc1 ping", "pc1 disk", "pc1 memory", "pc1 cpu", "srv disk"]);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Hide the checks it could not run" })));
    assert.deepEqual(rows(), ["pc1 ping", "srv disk"]);
});
