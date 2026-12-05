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

let went: [string[], Record<string, string | string[]>][] = [];

let asked: { command: string; input: string }[] = [];
// Hosts besides pc1 and srv, for a long list.
let more: string[] = [];

async function page(options: Record<string, string | string[]> = {}, inventories = [{ id: "i1", name: "lab" }]) {
    window.localStorage.clear();
    went = [];
    asked = [];
    cockpit.location.options = options;
    cockpit.location.go = (...args: unknown[]) => { went.push([args[0] as string[], (args[1] ?? {}) as Record<string, string | string[]>]); };
    setSpawnHandler((call: SpawnCall) => {
        const data: Record<string, unknown> = {
            "inventory.list": { inventories },
            "check.list": { checks: [{ id: "disk-id", inventory_id: "i1", enabled: true }, { id: "cpu-id", inventory_id: "i1", enabled: true }] },
            "state.list": { states: STATES, counts: { ok: 1, warning: 1, critical: 0, unknown: 0, pending: 0, unreachable: 3 } },
            "host.list": {
                hosts: [["pc1", false], ["srv", true], ...more.map(id => [id, true])].map(([id, reachable]) => ({
                    id, name: id, inventory_id: "i1", inventory: "lab", groups: [], facts: {}, states: {}, reachable, checked: true,
                })),
            },
        };
        asked.push({ command: last(call.args), input: call.input ?? "" });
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

test("a counter of problems lists the open problems of its state", async () => {
    await page({ show: "hosts" });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Show the open problems: Warning" })));
    assert.equal(JSON.stringify(went[went.length - 1]), JSON.stringify([["hosts"], { state: "warning", confirmed: "yes" }]));
    cleanup();
    // There: the confirmed warning alone, as many as the counter says.
    await page({ show: "problems", state: "warning", confirmed: "yes" });
    assert.deepEqual(rows("Problems"), ["srv disk"]);
    assert.equal((document.body.textContent ?? "").includes("Shown: 1 of 2"), true);
});

test("a filter is chosen on the page, each choice saying how many it leaves", async () => {
    await page({ show: "hosts" });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Reachability" })));
    const options = screen.getAllByRole("menuitem").map(item => item.textContent);
    assert.deepEqual(options, ["Can be reached (1)", "Cannot be reached (1)", "Not verified yet (0)"]);
    await act(async () => fireEvent.click(within(screen.getByRole("menuitem", { name: /Cannot be reached/ })).getByRole("checkbox")));
    assert.equal(JSON.stringify(went[went.length - 1]), JSON.stringify([["hosts"], { reach: "unreachable" }]));
    // A host that cannot be reached ran no check: grey, not unknown.
    assert.equal((document.body.textContent ?? "").includes("Not reachable"), true);
});

test("the grid is of one inventory: with several, one is chosen first", async () => {
    await page({ show: "grid" }, [{ id: "i1", name: "lab" }, { id: "i2", name: "office" }]);
    const text = document.body.textContent ?? "";
    assert.equal(text.includes("Choose an inventory to see its grid"), true);
    assert.equal(text.includes("lab (2 hosts · 2 checks)"), true);
    // Not every state of the fleet: the problems alone, for the counters.
    const states = asked.filter(call => call.command === "state.list").map(call => JSON.parse(call.input));
    assert.equal(states.every(params => params.problems === true), true);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: /^lab/ })));
    assert.equal(JSON.stringify(went[went.length - 1]), JSON.stringify([["hosts"], { inventory: "i1" }]));
    cleanup();
    // With one inventory alone, the grid at once.
    await page({ show: "grid" });
    assert.equal((document.body.textContent ?? "").includes("Choose an inventory"), false);
    assert.equal(asked.some(call => call.command === "state.list" && JSON.parse(call.input).problems === false), true);
});

test("a long list of hosts is drawn a page at a time", async () => {
    more = Array.from({ length: 118 }, (_, i) => `pc${String(i + 2).padStart(3, "0")}`);
    try {
        await page({ show: "hosts" });
        assert.equal(rows("Hosts").length, 50);
        await act(async () => fireEvent.click(screen.getAllByRole("button", { name: "Go to the last page" })[0]));
        assert.equal(rows("Hosts").length, 20);
        // Another view goes back to the first page.
        await act(async () => fireEvent.click(screen.getByRole("button", { name: "Grid" })));
        await act(async () => fireEvent.click(screen.getByRole("button", { name: "Hosts" })));
        assert.equal(rows("Hosts").length, 50);
    } finally {
        more = [];
    }
});
