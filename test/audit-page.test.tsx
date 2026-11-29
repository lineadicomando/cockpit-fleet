import "./dom.ts";
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { calls, setSpawnHandler, type SpawnCall } from "./mocks/cockpit.ts";
import { AuditPage } from "../src/components/AuditPage.tsx";
import { SessionContext } from "../src/lib/session.tsx";
import type { AuditEntry } from "../src/lib/types.ts";

afterEach(cleanup);

const last = (args: string[]) => args[args.length - 1] ?? "";

const ENTRIES: AuditEntry[] = [
    {
        id: 2, ts: 1_700_000_100, user: "anna", role: "admin", command: "template.update", outcome: "ok", detail: "",
        params: '{"id": "t0123456789ab", "inventory_id": "i0123456789ab", "name": "deploy"}', via: "", profile: "",
        objects: [
            { field: "id", id: "t0123456789ab", kind: "template", name: "deploy" },
            { field: "inventory_id", id: "i0123456789ab", kind: "inventory", name: "" },
        ],
    },
    { id: 1, ts: 1_700_000_000, user: "anna", role: "admin", command: "whoami", outcome: "denied", detail: "no", params: "{}", via: "", profile: "", objects: [] },
];

// What audit.list was asked, last first.
const asked = () => calls.filter(call => last(call.args) === "audit.list").map(call => JSON.parse(call.input ?? "{}"));

async function page() {
    setSpawnHandler((call: SpawnCall) => JSON.stringify({ ok: true, data: last(call.args) === "audit.list" ? { entries: ENTRIES, more: false } : null }));
    await act(async () => {
        render(<SessionContext.Provider value={{ user: "anna", role: "admin", rights: [], version: "0", commands: ["audit.list", "template.update", "template.list", "check.run"], chat: false }}>
            <AuditPage />
        </SessionContext.Provider>);
    });
}

test("a record names its objects, one gone said so, and its parameters on request", async () => {
    await page();
    assert.equal(screen.queryByRole("button", { name: "deploy" }) !== null, true);
    assert.equal(screen.queryByRole("button", { name: "i0123456789ab" }) !== null, true);
    assert.equal(screen.getAllByText("Gone").length, 1);
    // An empty set of parameters has nothing to open.
    assert.equal(screen.getAllByRole("button", { name: "Parameters" }).length, 1);
});

test("an object, an area and an outcome filter the records on the backend", async () => {
    await page();
    assert.deepEqual(asked().pop(), { limit: 50 });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "deploy" })));
    assert.deepEqual(asked().pop(), { limit: 50, object: "t0123456789ab" });
    await act(async () => fireEvent.change(screen.getByLabelText("Filter by action"), { target: { value: "template" } }));
    await act(async () => fireEvent.change(screen.getByLabelText("Filter by outcome"), { target: { value: "denied" } }));
    await act(async () => fireEvent.click(screen.getByLabelText("Only done for an agent")));
    assert.deepEqual(asked().pop(), { limit: 50, object: "t0123456789ab", command: "template", outcome: "denied", agents: true });
    // The areas are those of the commands.
    const areas = [...(screen.getByLabelText("Filter by action") as HTMLSelectElement).options].map(option => option.value);
    assert.deepEqual(areas, ["", "audit", "check", "template"]);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Clear all filters" })));
    assert.deepEqual(asked().pop(), { limit: 50 });
});

test("a user typed filters once the typing pauses", async () => {
    await page();
    fireEvent.change(screen.getByLabelText("Filter by user"), { target: { value: "piero " } });
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 500)); });
    assert.deepEqual(asked().pop(), { limit: 50, user: "piero" });
});
