import "./dom.ts";
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { calls, setSpawnHandler, type SpawnCall } from "./mocks/cockpit.ts";
import { ChecksPage } from "../src/components/ChecksPage.tsx";
import { SessionContext } from "../src/lib/session.tsx";
import type { CheckDef, Role } from "../src/lib/types.ts";

afterEach(cleanup);

const last = (args: string[]) => args[args.length - 1] ?? "";
const NOW = Math.floor(Date.now() / 1000);

function check(id: string, name: string, inventory: string, more: Partial<CheckDef> = {}): CheckDef {
    return {
        id, name, kind: "disk", inventory_id: inventory, inventory, group: "all", interval: 300, retry_interval: 60, max_attempts: 3,
        params: {}, thresholds: {}, effective_thresholds: {}, machine_credential_id: null, project_id: null, playbook: "", become: false,
        enabled: true, resume_at: null, disabled_by: "", disabled_at: null, disabled_note: "",
        states: { ok: 1, warning: 0, critical: 0, unknown: 0, pending: 0, unreachable: 0 }, stale: 0, checking: false, last_cycle: null, ...more,
    };
}

const CHECKS = [
    check("c1", "lab-disk", "lab"),
    check("c2", "lab-cpu", "lab"),
    check("c3", "office-mem", "office", { enabled: false, resume_at: NOW + 3600, disabled_by: "anna", disabled_at: NOW, disabled_note: "closed" }),
];

function backend() {
    setSpawnHandler((call: SpawnCall) => {
        const data: Record<string, unknown> = {
            "check.list": { checks: CHECKS },
            "maintenance.list": { maintenances: [], now: NOW },
            "check.catalog": { catalog: [] },
            "inventory.list": { inventories: [{ id: "lab", name: "lab", starter: false }] },
            "host.list": { hosts: [{ id: "h1", inventory_id: "lab", inventory: "lab", name: "pc01", address: "", groups: ["pc"] }] },
            "maintenance.create": {},
            "credential.list": { credentials: [] },
            "project.list": { projects: [] },
            "check.disable": { ids: [] },
            "check.enable": { ids: [] },
        };
        return JSON.stringify({ ok: true, data: data[last(call.args)] ?? null });
    });
}

const READS = ["check.list", "maintenance.list", "check.catalog", "inventory.list", "host.list", "credential.list", "project.list"];
const COMMANDS: Record<string, string[]> = {
    viewer: READS,
    operator: [...READS, "check.run", "check.disable", "check.enable", "maintenance.create", "maintenance.delete"],
};

async function page(role: Role) {
    calls.length = 0;
    backend();
    await act(async () => {
        render(<SessionContext.Provider value={{ user: "anna", role, rights: [], version: "0", commands: COMMANDS[role], chat: false }}>
            <ChecksPage />
        </SessionContext.Provider>);
    });
}

const sent = (name: string) => {
    const call = calls.filter(item => last(item.args) === name).pop();
    return call ? JSON.parse(call.input ?? "{}") : null;
};
// "Turn off" opens the dialog, whose own "Turn off" confirms.
const turnOff = () => screen.getByRole("button", { name: "Turn off" });
const confirm = () => within(screen.getByRole("dialog")).getByRole("button", { name: "Turn off" });
const ticked = (name: string) => (screen.getByRole("checkbox", { name }) as HTMLInputElement).checked;

test("an operator turns a group of checks off until turned on, and those off for a while on again", async () => {
    await page("operator");
    assert.equal(screen.queryByText(/1 check is off until/) !== null, true);
    await act(async () => fireEvent.click(screen.getByRole("checkbox", { name: "Select lab" })));
    assert.equal(ticked("Select lab"), true);
    await act(async () => fireEvent.click(turnOff()));
    fireEvent.click(screen.getByRole("radio", { name: "Until they are turned on again" }));
    fireEvent.change(screen.getByLabelText("Why"), { target: { value: " Office closed " } });
    await act(async () => fireEvent.click(confirm()));
    const disabled = sent("check.disable");
    assert.deepEqual([[...disabled.ids].sort().join(","), disabled.comment, "resume_at" in disabled], ["c1,c2", "Office closed", false]);
    // Done, the selection is cleared.
    assert.equal(ticked("Select lab"), false);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Turn them on now" })));
    assert.deepEqual(sent("check.enable").ids, ["c3"]);
});

test("by default checks come back by themselves at a time to come", async () => {
    await page("operator");
    // A group with no problem starts closed: opened, its rows are there to select.
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "lab" })));
    await act(async () => fireEvent.click(screen.getByRole("checkbox", { name: "Select lab-disk" })));
    await act(async () => fireEvent.click(turnOff()));
    assert.equal(screen.queryByText("Turn off lab-disk") !== null, true);
    await act(async () => fireEvent.click(confirm()));
    const disabled = sent("check.disable");
    assert.deepEqual(disabled.ids, ["c1"]);
    assert.equal(disabled.resume_at > NOW && disabled.resume_at <= NOW + 2 * 86400, true);
});

test("a viewer selects nothing and turns nothing off", async () => {
    await page("viewer");
    assert.equal(screen.queryAllByRole("checkbox").length, 0);
    assert.equal(screen.queryByRole("button", { name: "Turn off" }) !== null, false);
    assert.equal(screen.queryByText(/1 check is off until/) !== null, true);
    assert.equal(screen.queryByText("Turn them on now") !== null, false);
});

test("a maintenance window can pause the checks of its hosts", async () => {
    await page("operator");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "New maintenance window" })));
    fireEvent.click(screen.getByRole("radio", { name: "A group of hosts" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Pause the checks too" }));
    assert.equal(screen.queryByText(/its checks do not run/) !== null, true);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Create" })));
    const input = sent("maintenance.create");
    assert.deepEqual([input.inventory_id, input.group, input.pause_checks], ["lab", "all", true]);
});

test("the menu of a check offers to edit it first, then to turn it off", async () => {
    COMMANDS.admin = [...COMMANDS.operator, "check.update", "check.delete"];
    window.localStorage.clear();
    await page("admin");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "lab" })));
    const row = screen.getByRole("checkbox", { name: "Select lab-disk" }).closest("tr") as HTMLElement;
    await act(async () => fireEvent.click(within(row).getByRole("button", { name: "Actions" })));
    assert.deepEqual(screen.getAllByRole("menuitem").map(item => item.textContent), ["Edit", "Turn off", "Delete"]);
});
