import "./dom.ts";
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { calls, setSpawnHandler, type SpawnCall } from "./mocks/cockpit.ts";
import { WorkflowSteps, WorkflowsPage } from "../src/components/WorkflowsPage.tsx";
import { SessionContext } from "../src/lib/session.tsx";
import type { Inventory, Role, Template, Workflow, WorkflowNode } from "../src/lib/types.ts";

afterEach(cleanup);

// A way of grouping, among the buttons of "Group by" (a column's header may have the same name).
const groupBy = (label: string) => fireEvent.click(screen.getAllByRole("button", { name: label }).find(button => button.closest(".pf-v6-c-toggle-group"))!);

// An existing workflow of several steps opens them folded.
const expandAll = (dialog: HTMLElement) => act(async () => fireEvent.click(within(dialog).getByRole("button", { name: "Expand all" })));

const last = (args: string[]) => args[args.length - 1] ?? "";
const inventory = (id: string, name: string) => ({ id, name, starter: false }) as Inventory;
const template = (id: string, name: string, approval = "none") => ({ id, name, project_id: "p1", approval, survey: [], any_inventory: true }) as unknown as Template;
const node = (id: string, template_id: string, name = ""): WorkflowNode =>
    ({ id, name, template_id, limit: "", answers: {}, approval: "none", needs_approval: false });
const run = (id: string, status: string) => ({ id, status, created_at: 1_700_000_000 }) as Workflow["last_run"] & object;

// backup, then update on success or restore on failure, then reboot anyway; on
// room-1 or room-2, chosen at launch, or each step's own; its last run on room-2.
const MAINTAIN: Workflow = {
    id: "w1", name: "maintain", description: "", project_id: null, inventory_id: null, launch_inventory_ids: [], inventory_ids: ["i1", "i2"],
    needs_inventory: false, created_at: 0, updated_at: 0, extra_vars: { wf_tolerant: true }, variable_set_ids: ["v1"],
    forks: 3, verbosity: null, limit: "lab1",
    nodes: [node("a", "t1", "backup"), { ...node("b", "t2"), forks: 1 }, node("c", "t3", "restore"), node("d", "t4")],
    edges: [
        { from: "a", to: "b", condition: "success" },
        { from: "a", to: "c", condition: "failure" },
        { from: "b", to: "d", condition: "always" },
        { from: "c", to: "d", condition: "always" },
    ],
    last_run: run("r1", "failed"), last_runs: { i2: run("r1", "failed") },
};

function backend(workflows = [MAINTAIN]) {
    setSpawnHandler((call: SpawnCall) => {
        const command = last(call.args);
        const data: Record<string, unknown> = {
            "workflow.list": { workflows },
            "template.list": { templates: [template("t1", "backup"), template("t2", "update"), template("t3", "restore"), template("t4", "reboot", "confirm")] },
            "schedule.list": { schedules: [{ id: "s1", workflow_id: "w1", template_id: null }] },
            "project.list": { projects: [{ id: "p1", name: "office", starter: false }] },
            "inventory.list": { inventories: [inventory("i1", "room-1"), inventory("i2", "room-2")] },
            "varset.list": { variable_sets: [{ id: "v1", name: "tolerant" }, { id: "v2", name: "office" }] },
            "workflow.launch": { id: "r2", title: "maintain" },
        };
        return JSON.stringify({ ok: true, data: data[command] ?? null });
    });
}

// The commands of each role that the page asks about.
const COMMANDS: Record<string, string[]> = {
    viewer: ["workflow.list"],
    operator: ["workflow.list", "workflow.launch"],
    admin: ["workflow.list", "workflow.launch", "workflow.create", "workflow.update", "workflow.delete"],
};

async function page(role: Role, workflows?: Workflow[]) {
    window.localStorage.clear();
    backend(workflows);
    await act(async () => {
        render(<SessionContext.Provider value={{ user: "anna", role, rights: [], version: "0", commands: COMMANDS[role], chat: false }}>
            <WorkflowsPage />
        </SessionContext.Provider>);
    });
}

test("the workflows are listed under each inventory they may run on, with their last run there", async () => {
    await page("viewer");
    groupBy("Inventory");
    const heads = [...document.querySelectorAll(".fleet-group-row")].map(row => row.querySelector("strong")?.textContent);
    assert.deepEqual(heads, ["room-1", "room-2", "Each step's own inventory"]);
    const rows = screen.getAllByRole("row").filter(row => within(row).queryByText("maintain"));
    assert.equal(rows.length, 3);
    // On room-1 never, its last on room-2 muted; on room-2 its own.
    assert.ok(within(rows[0]).getByText("Never here"));
    assert.ok(within(rows[0]).getByText("Last on room-2:"));
    assert.ok(within(rows[1]).getByText("Failed"));
    // A viewer launches nothing; the schedule that launches it is counted.
    // Booleans, never elements: a failing assertion prints what it compares, and an element of happy-dom is endless.
    assert.equal(within(rows[1]).queryByRole("button", { name: "Launch" }) !== null, false);
    assert.ok(within(rows[1]).getByRole("button", { name: "1" }));
});

test("the steps are in columns, alternatives and steps run anyway marked", async () => {
    await page("viewer");
    const row = screen.getAllByRole("row").find(item => within(item).queryByText("maintain"))!;
    const columns = within(row).getByRole("list", { name: "Steps in order" });
    const items = within(columns).getAllByRole("listitem").map(item => item.textContent);
    assert.deepEqual(items, ["backup", "updaterestore · if it fails", "reboot · anyway (waits for a confirmation)"]);
});

test("a workflow is launched from a group on that group's inventory", async () => {
    await page("operator");
    groupBy("Inventory");
    const rows = screen.getAllByRole("row").filter(row => within(row).queryByText("maintain"));
    await act(async () => fireEvent.click(within(rows[1]).getByRole("button", { name: "Launch" })));
    const dialog = screen.getByRole("dialog");
    assert.equal((within(dialog).getByLabelText(/^Inventory/) as HTMLSelectElement).value, "i2");
    await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: "Launch" })));
    const launch = calls.find(call => last(call.args) === "workflow.launch");
    assert.deepEqual(JSON.parse(launch?.input ?? ""), { id: "w1", inventory_id: "i2" });
});

test("filtered on an inventory and not grouped by it, a workflow is launched there", async () => {
    await page("operator");
    fireEvent.change(screen.getByLabelText("Inventory"), { target: { value: "i1" } });
    fireEvent.click(screen.getByRole("button", { name: "No grouping" }));
    const rows = screen.getAllByRole("row").filter(row => within(row).queryByText("maintain"));
    assert.equal(rows.length, 1);
    assert.equal(within(rows[0]).queryByText("Never here") !== null, true);
    await act(async () => fireEvent.click(within(rows[0]).getByRole("button", { name: "Launch" })));
    assert.equal((within(screen.getByRole("dialog")).getByLabelText(/^Inventory/) as HTMLSelectElement).value, "i1");
});

test("Launch offers the inventories by name, whatever order the backend gives", async () => {
    const original = MAINTAIN.inventory_ids;
    MAINTAIN.inventory_ids = ["i2", "i1"];
    try {
        await page("operator");
        const row = screen.getAllByRole("row").find(item => within(item).queryByText("maintain"))!;
        await act(async () => fireEvent.click(within(row).getByRole("button", { name: "Launch" })));
        const select = within(screen.getByRole("dialog")).getByLabelText(/^Inventory/) as HTMLSelectElement;
        assert.deepEqual([...select.options].map(option => option.textContent).filter(text => text?.startsWith("room")), ["room-1", "room-2"]);
    } finally {
        MAINTAIN.inventory_ids = original;
    }
});

// With nothing to choose, Launch still asks first, the steps in sight.
test("a workflow on its own inventory is launched only once confirmed", async () => {
    const own = { ...MAINTAIN, inventory_id: "i1", inventory_ids: null };
    const original = MAINTAIN;
    Object.assign(MAINTAIN, own);
    try {
        await page("operator");
        const row = screen.getAllByRole("row").find(item => within(item).queryByText("maintain"))!;
        await act(async () => fireEvent.click(within(row).getByRole("button", { name: "Launch" })));
        assert.equal(calls.some(call => last(call.args) === "workflow.launch"), false);
        const dialog = screen.getByRole("dialog");
        assert.ok(within(dialog).getByText("Every step runs on room-1."));
        assert.ok(within(dialog).getByRole("list", { name: "Steps in order" }));
        await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: "Launch" })));
        const launches = calls.filter(call => last(call.args) === "workflow.launch");
        const launch = launches[launches.length - 1];
        assert.deepEqual(JSON.parse(launch?.input ?? ""), { id: "w1" });
    } finally {
        Object.assign(original, { inventory_id: null, inventory_ids: ["i1", "i2"] });
    }
});

test("a workflow listing inventories names them, a launch chooses one of them, the form keeps or narrows them", async () => {
    const listing = { ...MAINTAIN, launch_inventory_ids: ["i2", "i1"], inventory_ids: ["i2", "i1"], needs_inventory: true };
    await page("admin", [listing]);
    const row = () => screen.getAllByRole("row").find(item => within(item).queryByText("maintain"))!;
    assert.equal(within(row()).queryByText("Inventories: room-1, room-2") !== null, true);
    await act(async () => fireEvent.click(within(row()).getByRole("button", { name: "Launch" })));
    let dialog = screen.getByRole("dialog");
    assert.equal(within(dialog).queryByText("Every step runs on the inventory chosen, among those the workflow lists.") !== null, true);
    const select = within(dialog).getByLabelText(/^Inventory/) as HTMLSelectElement;
    assert.deepEqual([...select.options].map(option => option.textContent), ["Choose an inventory", "room-1", "room-2"]);
    await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" })));

    await act(async () => fireEvent.click(within(row()).getByRole("button", { name: "Actions" })));
    await act(async () => fireEvent.click(screen.getByRole("menuitem", { name: "Edit" })));
    dialog = screen.getByRole("dialog");
    assert.equal(within(dialog).queryByText("Every launch chooses one of these inventories, and every step runs on it.") !== null, true);
    await expandAll(dialog);
    // Under each of the four steps.
    assert.equal(within(dialog).queryAllByText("Runs on the inventory chosen at launch, among room-1, room-2.").length, 4);
    await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: "Save" })));
    let updates = calls.filter(call => last(call.args) === "workflow.update");
    let sent = JSON.parse(updates[updates.length - 1]?.input ?? "{}");
    assert.deepEqual([sent.inventory_id, sent.launch_inventory_ids], [null, ["i2", "i1"]]);

    // One left is the workflow's own inventory.
    await act(async () => fireEvent.click(within(row()).getByRole("button", { name: "Actions" })));
    await act(async () => fireEvent.click(screen.getByRole("menuitem", { name: "Edit" })));
    dialog = screen.getByRole("dialog");
    await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: "Remove room-2" })));
    assert.equal(within(dialog).queryByText("Every step runs on this inventory.") !== null, true);
    await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: "Save" })));
    updates = calls.filter(call => last(call.args) === "workflow.update");
    sent = JSON.parse(updates[updates.length - 1]?.input ?? "{}");
    assert.deepEqual([sent.inventory_id, sent.launch_inventory_ids], ["i1", []]);
});

test("a filter that leaves nothing says so, and clears", async () => {
    await page("viewer");
    fireEvent.change(screen.getByLabelText("Filter by feature"), { target: { value: "unscheduled" } });
    assert.ok(screen.getByText("No workflow matches the filters"));
    fireEvent.click(screen.getAllByRole("button", { name: "Clear all filters" })[0]);
    assert.equal(screen.queryByText("No workflow matches the filters") !== null, false);
    // By project, the one of its steps: one row.
    assert.equal(screen.getAllByRole("row").filter(row => within(row).queryByText("maintain")).length, 1);
});

test("by project at first, a workflow shows its last run on each inventory, and its launch chooses none", async () => {
    await page("operator");
    const heads = [...document.querySelectorAll(".fleet-group-row")].map(row => row.querySelector("strong")?.textContent);
    assert.deepEqual(heads, ["office"]);
    const row = screen.getAllByRole("row").find(item => within(item).queryByText("maintain"))!;
    const marks = [...row.querySelectorAll(".fleet-outcome")].map(mark => mark.getAttribute("aria-label"));
    assert.deepEqual(marks, ["room-1: Never", "room-2: Failed", "Each step's own: Never"]);
    await act(async () => fireEvent.click(within(row).getByRole("button", { name: "Launch" })));
    assert.equal((within(screen.getByRole("dialog")).getByLabelText(/^Inventory/) as HTMLSelectElement).value, "");
});

test("the steps of a run that could not be read are asked for again", async () => {
    let refused = 1;
    setSpawnHandler((call: SpawnCall) => {
        if (last(call.args) === "workflow.progress" && refused-- > 0) {
            return JSON.stringify({ ok: false, error: { code: "unavailable", message: "database is locked" } });
        }
        return JSON.stringify({ ok: true, data: {
            run: { id: "r1", status: "successful" }, resumed_from: null, edges: [],
            nodes: [{ id: "a", name: "backup", state: "success", run: null }],
        } });
    });
    await act(async () => {
        render(<SessionContext.Provider value={{ user: "anna", role: "viewer", rights: [], version: "0", commands: [], chat: false }}>
            <WorkflowSteps id="r1" />
        </SessionContext.Provider>);
    });
    assert.equal(screen.queryAllByText("database is locked").length, 1);
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 2100)); });
    assert.equal(screen.queryAllByText("database is locked").length, 0);
    assert.equal(screen.queryAllByText("backup").length > 0, true);
});

test("the steps of a run give their revision, and a warning names a project whose steps ran at different ones", async () => {
    const step = (id: string, name: string, revision: string) => ({
        id, name, state: "success", run: { id: `r${id}`, status: "successful", revision, started_at: 1_700_000_000, finished_at: 1_700_000_090 },
        carried: false, error: "", approval: "none", inventory: "", limit: "",
    });
    setSpawnHandler(() => JSON.stringify({ ok: true, data: {
        run: { id: "r1", status: "successful" }, resumed_from: null, edges: [{ from: "a", to: "b", condition: "success" }],
        nodes: [step("a", "resume", "0123456789abcdef"), step("b", "pause", "fedcba9876543210")],
        mixed_revisions: [{ project_id: "p1", project: "edulab", revisions: ["0123456789abcdef", "fedcba9876543210"] }],
    } }));
    await act(async () => {
        render(<SessionContext.Provider value={{ user: "anna", role: "viewer", rights: [], version: "0", commands: [], chat: false }}>
            <WorkflowSteps id="r1" />
        </SessionContext.Provider>);
    });
    assert.equal(screen.queryAllByText("Steps of edulab ran at different revisions: 0123456789, fedcba9876").length, 1);
    assert.deepEqual([...document.querySelectorAll(".fleet-wf-step code")].map(code => code.textContent), ["0123456789", "fedcba9876"]);
});

test("the steps of a run are a list of layers in order, steps of a layer together, the number of layers named for the layout", async () => {
    const step = (id: string, name: string, state: string) => ({ id, name, state, run: null, carried: false, error: "", approval: "none", inventory: "", limit: "" });
    setSpawnHandler(() => JSON.stringify({ ok: true, data: {
        run: { id: "r1", status: "failed" }, resumed_from: null,
        nodes: [step("a", "backup", "success"), step("b", "update", "skipped"), step("c", "restore", "success"), step("d", "reboot", "success")],
        edges: MAINTAIN.edges,
    } }));
    await act(async () => {
        render(<SessionContext.Provider value={{ user: "anna", role: "viewer", rights: [], version: "0", commands: [], chat: false }}>
            <WorkflowSteps id="r1" />
        </SessionContext.Provider>);
    });
    const steps = screen.getByRole("list", { name: "Steps" });
    assert.equal(steps.tagName, "OL");
    assert.equal(steps.classList.contains("fleet-wf-cols-3"), true);
    const layers = [...steps.children].map(layer => [...layer.querySelectorAll(".pf-v6-c-card__title")].map(title => title.textContent));
    assert.deepEqual(layers, [["backup"], ["update", "restore"], ["reboot"]]);
});

test("the steps of a run say what came of them, name a shared inventory once, mark the one running, and a plain link not at all", async () => {
    const step = (id: string, name: string, state: string, status: string | null) => ({
        id, name, state, run: status ? { id: `r${id}`, status, started_at: 1_700_000_000, finished_at: status === "running" ? null : 1_700_000_090 } : null,
        carried: false, error: "", approval: "none", inventory: "office", limit: "",
    });
    setSpawnHandler(() => JSON.stringify({ ok: true, data: {
        run: { id: "r1", status: "failed" }, resumed_from: null,
        nodes: [step("a", "chkdsk", "success", "successful"), step("b", "wim-scan", "active", "running"), step("c", "sfc", "waiting", null), step("d", "optimize", "waiting", null)],
        edges: [{ from: "a", to: "b", condition: "success" }, { from: "b", to: "c", condition: "success" }, { from: "c", to: "d", condition: "always" }],
    } }));
    await act(async () => {
        render(<SessionContext.Provider value={{ user: "anna", role: "viewer", rights: [], version: "0", commands: [], chat: false }}>
            <WorkflowSteps id="r1" />
        </SessionContext.Provider>);
    });
    assert.equal(document.querySelector(".fleet-wf-summary")?.textContent, "1 of 4 steps successful · Inventory: office");
    assert.equal(screen.queryAllByText(/^Inventory:/).length, 0);
    assert.deepEqual([...document.querySelectorAll("[aria-current=step] .pf-v6-c-card__title")].map(title => title.textContent), ["wim-scan"]);
    assert.equal(screen.queryAllByText(/^after /).map(one => one.textContent).join("|"), "after sfc, if it ends, either way");
    assert.equal(screen.queryAllByText(/· 1 min 30 s$/).length, 1);
});

test("a workflow keeps its variables and sets for every step, in order", async () => {
    await page("admin");
    const row = screen.getAllByRole("row").find(item => within(item).queryByText("maintain"))!;
    await act(async () => fireEvent.click(within(row).getByRole("button", { name: "Actions" })));
    await act(async () => fireEvent.click(screen.getByRole("menuitem", { name: "Edit" })));
    const dialog = screen.getByRole("dialog");
    assert.equal(within(dialog).queryByText("1. tolerant") !== null, true);
    await act(async () => fireEvent.change(within(dialog).getByLabelText("Add a set of variables"), { target: { value: "v2" } }));
    assert.equal(within(dialog).queryByText("2. office") !== null, true);
    await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: "Save" })));
    const updates = calls.filter(call => last(call.args) === "workflow.update");
    const sent = JSON.parse(updates[updates.length - 1]?.input ?? "{}");
    assert.deepEqual([sent.extra_vars, sent.variable_set_ids], [{ wf_tolerant: true }, ["v1", "v2"]]);
});

test("a workflow keeps forks, output detail and limit for every step, and a step may ignore the limit", async () => {
    await page("admin");
    const row = screen.getAllByRole("row").find(item => within(item).queryByText("maintain"))!;
    await act(async () => fireEvent.click(within(row).getByRole("button", { name: "Actions" })));
    await act(async () => fireEvent.click(screen.getByRole("menuitem", { name: "Edit" })));
    const dialog = screen.getByRole("dialog");
    await expandAll(dialog);
    const forks = dialog.querySelector("#wf-values-forks") as HTMLInputElement;
    const verbosity = dialog.querySelector("#wf-values-verbosity") as HTMLSelectElement;
    assert.deepEqual([forks.value, verbosity.value, (dialog.querySelector("#wf-values-limit") as HTMLInputElement).value], ["3", "", "lab1"]);
    await act(async () => fireEvent.change(forks, { target: { value: "4" } }));
    await act(async () => fireEvent.change(verbosity, { target: { value: "2" } }));
    await act(async () => fireEvent.click(dialog.querySelector("#wf-d-ignore-limit")!));
    await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: "Save" })));
    const updates = calls.filter(call => last(call.args) === "workflow.update");
    const sent = JSON.parse(updates[updates.length - 1]?.input ?? "{}");
    assert.deepEqual([sent.forks, sent.verbosity, sent.limit], [4, 2, "lab1"]);
    assert.deepEqual(sent.nodes.map((one: WorkflowNode) => one.ignore_limit ?? false), [false, false, false, true]);
});

test("a step keeps forks and output detail of its own, which the workflow's values name", async () => {
    await page("admin");
    const row = screen.getAllByRole("row").find(item => within(item).queryByText("maintain"))!;
    await act(async () => fireEvent.click(within(row).getByRole("button", { name: "Actions" })));
    await act(async () => fireEvent.click(screen.getByRole("menuitem", { name: "Edit" })));
    const dialog = screen.getByRole("dialog");
    await expandAll(dialog);
    const value = (selector: string) => (dialog.querySelector(selector) as HTMLInputElement).value;
    assert.deepEqual([value("#wf-a-forks"), value("#wf-a-verbosity"), value("#wf-b-forks"), value("#wf-b-verbosity")], ["", "", "1", ""]);
    const kept = () => within(dialog).queryAllByText(/^Steps with forks or output detail of their own/).map(one => one.textContent).join("|");
    assert.equal(kept(), "Steps with forks or output detail of their own keep them: update.");
    await act(async () => fireEvent.change(dialog.querySelector("#wf-a-verbosity")!, { target: { value: "3" } }));
    assert.equal(kept(), "Steps with forks or output detail of their own keep them: backup, update.");
    await act(async () => fireEvent.change(dialog.querySelector("#wf-b-forks")!, { target: { value: "" } }));
    await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: "Save" })));
    const updates = calls.filter(call => last(call.args) === "workflow.update");
    const sent = JSON.parse(updates[updates.length - 1]?.input ?? "{}");
    assert.deepEqual(sent.nodes.map((one: WorkflowNode) => [one.forks ?? null, one.verbosity ?? null]),
        [[null, 3], [null, null], [null, null], [null, null]]);
});

test("a launch sends only the values that differ from the workflow's", async () => {
    await page("operator");
    const row = screen.getAllByRole("row").find(item => within(item).queryByText("maintain"))!;
    await act(async () => fireEvent.click(within(row).getByRole("button", { name: "Launch" })));
    const dialog = screen.getByRole("dialog");
    await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: "Values of the workflow" })));
    const forks = dialog.querySelector("#wfl-values-forks") as HTMLInputElement;
    assert.equal(forks.value, "3");
    assert.equal(within(dialog).queryByText("Steps with forks or output detail of their own keep them: update.") !== null, true);
    await act(async () => fireEvent.change(forks, { target: { value: "8" } }));
    await act(async () => fireEvent.change(dialog.querySelector("#wfl-values-limit")!, { target: { value: "" } }));
    assert.equal(within(dialog).queryByRole("button", { name: "Values of the workflow (2 replaced)" }) !== null, true);
    await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: "Launch" })));
    const launches = calls.filter(call => last(call.args) === "workflow.launch");
    assert.deepEqual(JSON.parse(launches[launches.length - 1]?.input ?? ""), { id: "w1", forks: 8, limit: "" });
});

test("the form previews its steps as a graph where it fits, a step's name leading to its fields", async () => {
    // happy-dom lays nothing out: a box as wide as a large dialog.
    const width = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth");
    Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 1000 });
    try {
        await page("admin");
        const row = screen.getAllByRole("row").find(item => within(item).queryByText("maintain"))!;
        await act(async () => fireEvent.click(within(row).getByRole("button", { name: "Actions" })));
        await act(async () => fireEvent.click(screen.getByRole("menuitem", { name: "Edit" })));
        const dialog = screen.getByRole("dialog");
        assert.equal(dialog.querySelector(".fleet-wfg") !== null, true);
        assert.equal(dialog.querySelectorAll(".fleet-wfg-arrows .fleet-wfg-link > path").length, 4);
        const preview = within(dialog).getByRole("list", { name: "Steps" });
        // How a step is reached is written on its card too: the arrows are hidden from assistive technology.
        assert.equal(preview.textContent?.includes("after backup, if it fails"), true);
        await act(async () => fireEvent.click(within(preview).getByRole("button", { name: "restore" })));
        assert.equal(document.activeElement?.id, "wf-c-step");
    } finally {
        if (width) Object.defineProperty(HTMLElement.prototype, "clientWidth", width);
        else delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth;
    }
});

test("a step of a chain trades places with the one next to it, from the graph or its fields, the links staying where they are", async () => {
    const width = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth");
    Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 1000 });
    // backup → update, update → reboot if it fails.
    const patch: Workflow = {
        ...MAINTAIN, id: "w2", name: "patch", extra_vars: {}, variable_set_ids: [],
        nodes: [node("a", "t1"), node("b", "t2"), node("c", "t4")],
        edges: [{ from: "a", to: "b", condition: "success" }, { from: "b", to: "c", condition: "failure" }],
    };
    try {
        await page("admin", [patch, MAINTAIN]);
        const edit = async (name: string) => {
            const row = screen.getAllByRole("row").find(item => within(item).queryByText(name))!;
            await act(async () => fireEvent.click(within(row).getByRole("button", { name: "Actions" })));
            await act(async () => fireEvent.click(screen.getByRole("menuitem", { name: "Edit" })));
            return screen.getByRole("dialog");
        };
        let dialog = await edit("patch");
        const buttons = () => within(dialog).queryAllByRole("button", { name: /^Move .* (earlier|later)$/ }).map(item => item.getAttribute("aria-label"));
        // Each once in the graph and once in the fields.
        assert.deepEqual(buttons().filter(label => label?.startsWith("Move reboot")), ["Move reboot earlier", "Move reboot earlier"]);
        const preview = within(dialog).getByRole("list", { name: "Steps" });
        await act(async () => fireEvent.click(within(preview).getByRole("button", { name: "Move reboot earlier" })));
        assert.equal(document.activeElement?.getAttribute("aria-label"), "Move reboot earlier");
        assert.equal(document.activeElement?.id, "wf-c-graph-earlier");
        const later = async () => act(async () => fireEvent.click(within(dialog).getAllByRole("button", { name: "Move backup later" }).slice(-1)[0]));
        await later();
        assert.equal(document.activeElement?.id, "wf-a-fields-later");
        await later();
        // At the end now: the focus goes to the button left.
        assert.equal(document.activeElement?.id, "wf-a-fields-earlier");
        await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: "Save" })));
        const updates = calls.filter(call => last(call.args) === "workflow.update");
        const sent = JSON.parse(updates[updates.length - 1]?.input ?? "{}");
        assert.deepEqual(sent.nodes.map((one: WorkflowNode) => `${one.id}:${one.template_id}`), ["c:t4", "b:t2", "a:t1"]);
        assert.deepEqual(sent.edges, [{ from: "c", to: "b", condition: "success" }, { from: "b", to: "a", condition: "failure" }]);
        // Where the graph branches, no step moves.
        dialog = await edit("maintain");
        assert.deepEqual(buttons(), []);
    } finally {
        if (width) Object.defineProperty(HTMLElement.prototype, "clientWidth", width);
        else delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth;
    }
});

test("the steps of an existing workflow open folded, to their name and the buttons that move them", async () => {
    const width = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth");
    Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 1000 });
    // backup → update → a step whose template is gone.
    const patch: Workflow = {
        ...MAINTAIN, id: "w2", name: "patch", extra_vars: {}, variable_set_ids: [],
        nodes: [node("a", "t1", "backup"), node("b", "t2"), node("c", "t9")],
        edges: [{ from: "a", to: "b", condition: "success" }, { from: "b", to: "c", condition: "success" }],
    };
    try {
        await page("admin", [patch]);
        const row = screen.getAllByRole("row").find(item => within(item).queryByText("patch"))!;
        await act(async () => fireEvent.click(within(row).getByRole("button", { name: "Actions" })));
        await act(async () => fireEvent.click(screen.getByRole("menuitem", { name: "Edit" })));
        const dialog = screen.getByRole("dialog");
        const titles = () => [...dialog.querySelectorAll("[id$='-step'] .pf-v6-c-card__title")].map(title => title.textContent).join("|");
        const open = () => ["a", "b", "c"].filter(id => dialog.querySelector(`#wf-${id}-fold`)?.getAttribute("aria-expanded") === "true").join("");
        // The step's own "Remove", not the × of one of its links.
        const removes = () => within(dialog).queryAllByRole("button", { name: "Remove" }).filter(button => button.textContent === "Remove").length;
        const toComplete = () => within(dialog).queryAllByText("To complete").length;
        assert.equal(titles(), "Step a · backup|Step b · update|Step c");
        assert.equal(open(), "");
        assert.equal(dialog.querySelector("#wf-a-forks") === null, true);
        assert.deepEqual([removes(), toComplete()], [0, 1]);
        assert.equal(within(dialog).getAllByRole("button", { name: "Move update earlier" }).length, 2);
        // One step at a time.
        await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: "Show the fields of update" })));
        assert.equal(open(), "b");
        assert.equal(removes(), 1);
        await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: "Hide the fields of update" })));
        assert.equal(open(), "");
        // Its title folds it too.
        const title = (id: string) => dialog.querySelector(`#${id}-step .pf-v6-c-card__title-text`)!;
        await act(async () => fireEvent.click(title("wf-b")));
        assert.equal(open(), "b");
        await act(async () => fireEvent.click(title("wf-b")));
        assert.equal(open(), "");
        // All of them; open, a step says no more that it is to complete.
        await expandAll(dialog);
        assert.deepEqual([open(), removes(), toComplete()], ["abc", 3, 0]);
        await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: "Collapse all" })));
        assert.equal(open(), "");
        assert.equal(within(dialog).queryAllByRole("button", { name: "Expand all" }).length, 1);
        // Moved, a step stays folded and the focus on it: first now, on the button left.
        await act(async () => fireEvent.click(dialog.querySelector("#wf-b-fields-earlier")!));
        assert.equal(document.activeElement?.id, "wf-b-fields-later");
        assert.equal(open(), "");
        // The name in the preview opens the step and leads to its fields.
        const preview = within(dialog).getByRole("list", { name: "Steps" });
        await act(async () => fireEvent.click(within(preview).getByRole("button", { name: "backup" })));
        assert.equal(open(), "a");
        assert.equal(document.activeElement?.id, "wf-a-step");
    } finally {
        if (width) Object.defineProperty(HTMLElement.prototype, "clientWidth", width);
        else delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth;
    }
});

test("a new workflow opens its step, and a step added opens", async () => {
    await page("admin");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "New workflow" })));
    const dialog = screen.getByRole("dialog");
    const open = () => [...dialog.querySelectorAll("[id$='-fold']")].map(toggle => toggle.getAttribute("aria-expanded")).join(",");
    assert.equal(open(), "true");
    assert.equal(within(dialog).queryAllByRole("button", { name: /^(Expand|Collapse) all$/ }).length, 0);
    await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: "Add a step" })));
    assert.equal(open(), "true,true");
    assert.equal(within(dialog).queryAllByRole("button", { name: "Collapse all" }).length, 1);
});
