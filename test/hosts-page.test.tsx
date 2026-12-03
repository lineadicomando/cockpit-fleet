import "./dom.ts";
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import cockpit, { setSpawnHandler, type SpawnCall } from "./mocks/cockpit.ts";
import { HostsPage } from "../src/components/HostsPage.tsx";
import { SessionContext } from "../src/lib/session.tsx";

afterEach(cleanup);

const last = (args: string[]) => args[args.length - 1] ?? "";

const state = (host_id: string, check: string, kind: string, value: string, hard: string, summary: string) => ({
    host_id, check_id: `${check}-id`, host: host_id, check, kind, inventory_id: "i1", state: value, hard_state: hard,
    state_type: value === hard ? "hard" : "soft", attempt: 1, max_attempts: 3, summary, metrics: [], details: {}, checked_at: 1, changed_at: 1,
    next_at: null, running: false, flapping: false, acknowledged: false, ack_by: "", ack_at: null, ack_comment: "",
    in_maintenance: false, suppressed: false, open_problem: hard !== "ok", stale: false,
});

// As state.list has the problems: none of pc1, which cannot be reached. srv
// has a full disk, confirmed, and a busy processor, not confirmed yet.
const STATES = [
    state("srv", "disk", "disk", "warning", "warning", "/ 91% used"),
    state("srv", "cpu", "cpu", "warning", "ok", "load 9"),
];

let went: [string[], Record<string, string>][] = [];

async function page(options: Record<string, string> = {}) {
    window.localStorage.clear();
    went = [];
    cockpit.location.options = options;
    cockpit.location.go = (...args: unknown[]) => { went.push([args[0] as string[], (args[1] ?? {}) as Record<string, string>]); };
    setSpawnHandler((call: SpawnCall) => {
        const data: Record<string, unknown> = {
            "inventory.list": { inventories: [{ id: "i1", name: "lab" }] },
            "state.list": { states: STATES, counts: { ok: 0, warning: 2, critical: 0, unknown: 3, pending: 0 } },
            "host.list": {
                hosts: [["pc1", false], ["srv", true]].map(([id, reachable]) => ({
                    id, name: id, inventory_id: "i1", inventory: "lab", groups: [], facts: {}, states: {}, reachable,
                })),
            },
        };
        return JSON.stringify({ ok: true, data: data[last(call.args)] ?? null });
    });
    await act(async () => {
        render(<SessionContext.Provider value={{ user: "anna", role: "viewer", rights: [], version: "0", commands: ["state.list"], chat: false }}>
            <HostsPage />
        </SessionContext.Provider>);
    });
}

const rows = (name: string) => within(screen.getByRole("grid", { name })).getAllByRole("row").slice(1)
    .map(row => within(row).getAllByRole("button").map(button => button.textContent).slice(0, 2).join(" "));

test("the problems are those the Overview counts, the hosts that cannot be reached apart", async () => {
    await page({ show: "problems" });
    assert.deepEqual(rows("Problems").sort(), ["srv cpu", "srv disk"]);
    const text = document.body.textContent ?? "";
    assert.equal(text.includes("1 open problem · 1 not confirmed yet · 1 host cannot be reached"), true);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Show them" })));
    assert.equal(JSON.stringify(went), JSON.stringify([[["hosts"], { show: "hosts", reach: "unreachable" }]]));
});

test("a link to the hosts that cannot be reached lists them alone, the filter shown", async () => {
    await page({ show: "hosts", reach: "unreachable" });
    assert.deepEqual(rows("Hosts").map(row => row.split(" ")[0]), ["pc1"]);
    const text = document.body.textContent ?? "";
    assert.equal(text.includes("Cannot be reached"), true);
    assert.equal(text.includes("Shown: 1 of 2"), true);
});
