import "./dom.ts";
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { setSpawnHandler, type SpawnCall } from "./mocks/cockpit.ts";
import { TemplatesPage } from "../src/components/TemplatesPage.tsx";
import { SessionContext } from "../src/lib/session.tsx";
import type { Inventory, Template } from "../src/lib/types.ts";

afterEach(cleanup);

// On aula-1 by default, where it last ran; aula-2 allowed too.
const PING: Template = {
    id: "t1", name: "ping", project_id: "p1", playbook: "ping.yml", inventory_id: "i1", inventory_ids: ["i2"], any_inventory: false,
    machine_credential_id: null, vault_credential_ids: [], limit_hosts: "", tags: [], skip_tags: [], extra_vars: {}, variable_set_ids: [],
    survey: [], forks: null, verbosity: 0, become: false, approval: "none", needs_approval: false,
    last_run: { id: "r1", status: "failed", created_at: 1_700_000_000, finished_at: null, inventory_id: "i1" },
    last_runs: { i1: { id: "r1", status: "failed", created_at: 1_700_000_000, finished_at: null, inventory_id: "i1" } },
};

async function page() {
    window.localStorage.clear();
    setSpawnHandler((call: SpawnCall) => {
        const data: Record<string, unknown> = {
            "template.list": { templates: [PING] },
            "schedule.list": { schedules: [] },
            "project.list": { projects: [{ id: "p1", name: "school", starter: false }] },
            "inventory.list": { inventories: [["i1", "aula-1"], ["i2", "aula-2"]].map(([id, name]) => ({ id, name, starter: false }) as Inventory) },
        };
        return JSON.stringify({ ok: true, data: data[call.args[call.args.length - 1] ?? ""] ?? null });
    });
    await act(async () => {
        render(<SessionContext.Provider value={{ user: "anna", role: "operator", rights: [], version: "0", commands: ["template.list", "run.start"], chat: false }}>
            <TemplatesPage />
        </SessionContext.Provider>);
    });
}

// Booleans and strings, never elements: a failing assertion prints what it compares.
test("filtered on an inventory, grouped by it or not, a template is listed and launched there alone", async () => {
    await page();
    const rows = () => screen.getAllByRole("row").filter(row => within(row).queryByText("ping"));
    const heads = () => [...document.querySelectorAll(".fleet-group-row")].map(row => row.querySelector("strong")?.textContent);
    assert.deepEqual(heads(), ["aula-1", "aula-2"]);
    fireEvent.change(screen.getByLabelText("Inventory"), { target: { value: "i2" } });
    assert.deepEqual(heads(), ["aula-2"]);
    fireEvent.click(screen.getByRole("button", { name: "No grouping" }));
    assert.equal(rows().length, 1);
    assert.equal(within(rows()[0]).queryByText("aula-2") !== null, true);
    assert.equal(within(rows()[0]).queryByText("Never here") !== null, true);
    await act(async () => fireEvent.click(within(rows()[0]).getByRole("button", { name: "Launch" })));
    assert.equal((within(screen.getByRole("dialog")).getByLabelText(/^Inventory/) as HTMLSelectElement).value, "i2");
});
