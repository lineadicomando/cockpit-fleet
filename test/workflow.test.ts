import { test } from "node:test";
import assert from "node:assert/strict";
import {
    replacedValues, stepValueFields, stepValues, stepsWithOwnValues, workflowValueFields, workflowValues,
    DEFAULT_WORKFLOWS_VIEW, graphFits, graphLayout, inScope, initiallyFolded, inventoryScope, linkPath, linkState, isWorkflowGroupOpen, layers, listWorkflows, nextStepId, plainLink, readWorkflowsView, stepApproval, stepColumns, stepFollowed, stepNeighbour, stepOutcome,
    stepProblem, stepsSummary, swapSteps, templateGroups,
    withoutWorkflowFilters, withWorkflowGroupsOpen, workflowInventories, workflowInventoriesByName, type WorkflowNames, type WorkflowsView,
} from "../src/lib/workflow.ts";
import type { RunStatus, StepState, Template, Workflow, WorkflowNode } from "../src/lib/types.ts";

test("steps go in columns after the longest chain they follow", () => {
    const edges = [
        { from: "a", to: "b", condition: "success" as const },
        { from: "b", to: "d", condition: "success" as const },
        { from: "a", to: "c", condition: "failure" as const },
        { from: "c", to: "d", condition: "always" as const },
        { from: "a", to: "d", condition: "always" as const },
    ];
    assert.deepEqual(layers(["a", "b", "c", "d", "e"], edges), [["a", "e"], ["b", "c"], ["d"]]);
});

const link = (from: string, to: string, condition: "success" | "failure" | "always" = "success") => ({ from, to, condition });
const placesOf = (layout: ReturnType<typeof graphLayout>) =>
    layout.layers.map(layer => layer.map(place => place.step ?? `link ${place.link}`));

test("a chain of steps is laid out one step to a layer, in one row", () => {
    const layout = graphLayout(["a", "b", "c"], [link("a", "b"), link("b", "c")]);
    assert.deepEqual(placesOf(layout), [["a"], ["b"], ["c"]]);
    assert.equal(layout.tracks, 2);
    assert.deepEqual([...layout.steps.values()].map(cell => cell.track), [0, 0, 0]);
    assert.deepEqual(layout.links[1].cells, [{ layer: 1, track: 0 }, { layer: 2, track: 0 }]);
    assert.equal(layout.crossings, 0);
});

test("a link that skips a layer goes through a place of its own there", () => {
    const edges = [link("a", "b"), link("b", "c"), link("a", "c", "always")];
    const layout = graphLayout(["a", "b", "c"], edges);
    assert.deepEqual(placesOf(layout), [["a"], ["b", "link 2"], ["c"]]);
    assert.equal(layout.tracks, 4);
    // A layer of fewer places is centred: one place in four tracks starts at the second.
    assert.deepEqual(layout.links[2].cells, [{ layer: 0, track: 1 }, { layer: 1, track: 2 }, { layer: 2, track: 1 }]);
    assert.equal(layout.links[2].edge.condition, "always");
});

test("the places of a layer are ordered so that links cross less", () => {
    const crossed = graphLayout(["a", "b", "c", "d"], [link("a", "d"), link("b", "c")]);
    assert.deepEqual(placesOf(crossed), [["a", "b"], ["d", "c"]]);
    assert.equal(crossed.crossings, 0);
    // Through the place of a long link too.
    const long = graphLayout(["x", "a", "b", "c"], [link("a", "b"), link("b", "c"), link("x", "c", "failure")]);
    assert.deepEqual(placesOf(long), [["x", "a"], ["link 2", "b"], ["c"]]);
    assert.equal(long.crossings, 0);
});

test("a link that skips several layers has a place of its own in each, ordered there by its neighbours", () => {
    const edges = [link("prepare", "verify"), link("prepare", "clean"), link("verify", "repair"), link("repair", "alert", "failure"),
        link("clean", "report", "always"), link("alert", "report", "always"), link("prepare", "report", "failure")];
    const layout = graphLayout(["prepare", "verify", "clean", "repair", "alert", "report"], edges);
    assert.deepEqual(placesOf(layout), [["prepare"], ["verify", "clean", "link 6"], ["repair", "link 4", "link 6"], ["alert", "link 4", "link 6"], ["report"]]);
    assert.equal(layout.crossings, 0);
    const long = layout.links[6];
    assert.equal(new Set(long.places).size, 5);
    assert.deepEqual(long.cells.map(cell => cell.track), [2, 4, 4, 4, 2]);
});

test("steps keep the order given where no link crosses, and crossings that cannot go are counted", () => {
    assert.deepEqual(placesOf(graphLayout(["a", "b", "c", "d"], [link("a", "c"), link("b", "d")])), [["a", "b"], ["c", "d"]]);
    assert.deepEqual(placesOf(graphLayout(["a", "b", "c"], [])), [["a", "b", "c"]]);
    const full = graphLayout(["a", "b", "c", "d"], [link("a", "c"), link("a", "d"), link("b", "c"), link("b", "d")]);
    assert.equal(full.crossings, 1);
});

test("a link to a step that is not there is left out, and an empty graph has no layers", () => {
    const layout = graphLayout(["a", "b"], [link("a", "gone"), link("a", "b")]);
    assert.deepEqual(layout.links.map(one => one.edge.to), ["b"]);
    assert.deepEqual(placesOf(layout), [["a"], ["b"]]);
    const empty = graphLayout([], []);
    assert.deepEqual(empty.layers, []);
    assert.equal(empty.tracks, 0);
});

test("fifty steps and two hundred links are laid out with no fewer places than links need", () => {
    const nodes = Array.from({ length: 50 }, (_, n) => `s${n}`);
    const edges = Array.from({ length: 200 }, (_, n) => {
        const from = (n * 7) % 49, to = from + 1 + ((n * 13) % (49 - from));
        return link(`s${from}`, `s${to}`);
    }).filter((edge, n, all) => all.findIndex(other => other.from === edge.from && other.to === edge.to) === n);
    const layout = graphLayout(nodes, edges);
    assert.equal(layout.steps.size, 50);
    for (const one of layout.links) {
        const layers = one.cells.map(cell => cell.layer);
        assert.deepEqual(layers, layers.map((_, at) => layers[0] + at));
    }
});

test("the graph is drawn where all its layers fit, and only with two at least", () => {
    // Three layers of 16rem and two gaps of 3rem: 54rem, 864 px.
    assert.equal(graphFits(3, 864, 16), true);
    assert.equal(graphFits(3, 863, 16), false);
    assert.equal(graphFits(3, 1080, 20), true);
    assert.equal(graphFits(1, 5000, 16), false);
    // The preview of the form: 10rem a layer, 2.5rem a gap; five layers in 60rem.
    assert.equal(graphFits(5, 960, 16, { layer: 10, gap: 2.5 }), true);
    assert.equal(graphFits(6, 960, 16, { layer: 10, gap: 2.5 }), false);
});

test("an arrow curves across a gap and goes straight across a place, its mark halfway across the last gap", () => {
    const direct = linkPath([{ x: 100, y: 20 }, { x: 148, y: 60 }]);
    assert.equal(direct.d, "M 100 20 C 124 20 124 60 148 60");
    assert.deepEqual(direct.mark, { x: 124, y: 40 });
    const through = linkPath([{ x: 100, y: 20 }, { x: 148, y: 40 }, { x: 400, y: 40 }, { x: 448, y: 20 }]);
    assert.equal(through.d, "M 100 20 C 124 20 124 40 148 40 L 400 40 C 424 40 424 20 448 20");
    assert.deepEqual(through.mark, { x: 424, y: 30 });
});

test("a link of a run is taken when its step ended and its condition held, left when not, else waiting", () => {
    const states = new Map<string, StepState>([["ok", "success"], ["ko", "failure"], ["no", "skipped"], ["on", "active"], ["later", "waiting"]]);
    const of = (from: string, condition: "success" | "failure" | "always", ended = false) => linkState(link(from, "x", condition), states, ended);
    assert.deepEqual([of("ok", "success"), of("ok", "failure"), of("ok", "always")], ["taken", "left", "taken"]);
    assert.deepEqual([of("ko", "success"), of("ko", "failure"), of("ko", "always")], ["left", "taken", "taken"]);
    assert.deepEqual([of("no", "always"), of("on", "success"), of("later", "failure")], ["left", "waiting", "waiting"]);
    // A run that ended (canceled) takes nothing more.
    assert.equal(of("on", "always", true), "left");
});

test("a new step takes the first id not taken", () => {
    assert.equal(nextStepId([]), "s1");
    assert.equal(nextStepId(["s1", "s3"]), "s2");
});

test("a step trades places only with the one next to it in a chain", () => {
    // a → b → c, c → d and e → d: b and c are a chain inside a graph.
    const edges = [link("a", "b"), link("b", "c"), link("c", "d"), link("e", "d")];
    const near = (id: string) => [stepNeighbour(edges, id, -1), stepNeighbour(edges, id, 1)];
    assert.deepEqual(near("a"), [null, "b"]);
    assert.deepEqual(near("b"), ["a", "c"]);
    assert.deepEqual(near("c"), ["b", null], "d follows c and e");
    assert.deepEqual(near("d"), [null, null]);
    assert.deepEqual(near("e"), [null, null]);
    const fork = [link("a", "b"), link("a", "c")];
    assert.deepEqual([stepNeighbour(fork, "a", 1), stepNeighbour(fork, "b", -1)], [null, null]);
    assert.equal(stepNeighbour([], "a", 1), null);
});

test("two steps trade places, each with its id, the links and their conditions staying where they are", () => {
    const step = (id: string, ...after: [string, "success" | "failure" | "always"][]) =>
        ({ id, template_id: `t-${id}`, after: after.map(([from, condition]) => ({ from, condition })) });
    // x → a → b on failure → y, z after b anyway.
    const steps = [step("x"), step("a", ["x", "success"]), step("b", ["a", "failure"]), step("y", ["b", "success"]), step("z", ["b", "always"])];
    const swapped = swapSteps(steps, "b", "a");
    assert.deepEqual(swapped.map(one => `${one.id}:${one.template_id}`), ["x:t-x", "b:t-b", "a:t-a", "y:t-y", "z:t-z"]);
    const links = swapped.flatMap(one => one.after.map(item => `${item.from}→${one.id} ${item.condition}`));
    assert.deepEqual(links, ["x→b success", "b→a failure", "a→y success", "a→z always"]);
    assert.equal(swapSteps(steps, "a", "nowhere"), steps);
});

test("a workflow of a project or an inventory takes only their templates", () => {
    const template = { project_id: "p1", inventory_id: "i1", inventory_ids: [], any_inventory: false };
    assert.ok(inScope(template, { project_id: "", inventory_id: "" }));
    assert.ok(inScope({ ...template, inventory_ids: ["i2"] }, { project_id: "p1", inventory_id: "i2" }));
    assert.ok(inScope({ ...template, any_inventory: true }, { project_id: "p1", inventory_id: "i3" }));
    assert.ok(inScope(template, { project_id: "p1", inventory_id: "" }));
    assert.ok(inScope(template, { project_id: "p1", inventory_id: "i1" }));
    assert.ok(!inScope(template, { project_id: "p1", inventory_id: "i2" }));
    assert.ok(!inScope(template, { project_id: "p2", inventory_id: "" }));
    // Listing inventories, a step allows every one of them.
    const two = { ...template, inventory_ids: ["i2"] };
    assert.ok(inScope(two, { project_id: "", inventory_id: "", inventory_ids: ["i1", "i2"] }));
    assert.ok(!inScope(two, { project_id: "", inventory_id: "", inventory_ids: ["i1", "i3"] }));
    assert.ok(inScope({ ...template, any_inventory: true }, { project_id: "", inventory_id: "", inventory_ids: ["i3", "i4"] }));
});

test("the inventories chosen in a workflow's form: one its own, several a list, none any", () => {
    assert.deepEqual(inventoryScope([]), { inventory_id: "", inventory_ids: [] });
    assert.deepEqual(inventoryScope(["i1"]), { inventory_id: "i1", inventory_ids: [] });
    assert.deepEqual(inventoryScope(["i1", "i2"]), { inventory_id: "", inventory_ids: ["i1", "i2"] });
});

test("the templates a step may take go by inventory, by name in each", () => {
    const inventories = new Map([["i1", "lab2"], ["i2", "lab10"]]);
    const projects = new Map([["p1", "warehouse"], ["p2", "office"]]);
    const template = (id: string, name: string, project_id: string, inventory_id: string | null) =>
        ({ id, name, project_id, inventory_id, playbook: `${name}.yaml` }) as Template;
    const templates = [
        template("t1", "shutdown", "p1", "i2"),
        template("t2", "wol", "p1", "i1"),
        template("t3", "ping", "p2", "i1"),
    ];
    assert.deepEqual(templateGroups(templates, { project_id: "", inventory_id: "" }, inventories, projects), [
        { label: "lab2", options: [
            { id: "t3", label: "ping", description: "office · ping.yaml" },
            { id: "t2", label: "wol", description: "warehouse · wol.yaml" },
        ] },
        { label: "lab10", options: [{ id: "t1", label: "shutdown", description: "warehouse · shutdown.yaml" }] },
    ]);
    // Those with no default inventory: under the label given for them.
    const free = templateGroups([...templates, template("t4", "audit", "p2", null)], { project_id: "", inventory_id: "" },
        inventories, projects, "Chosen at launch");
    assert.deepEqual(free.map(group => [group.label, group.options.map(option => option.id)]),
        [["Chosen at launch", ["t4"]], ["lab2", ["t3", "t2"]], ["lab10", ["t1"]]]);
    // A workflow of one inventory: one group with no label.
    const one = templateGroups(templates.slice(1), { project_id: "", inventory_id: "i1" }, inventories, projects);
    assert.deepEqual(one.map(group => group.label), [""]);
    // By project (schedules, rules of notifications): the default inventory under each, none with no default.
    const byProject = templateGroups([...templates, template("t4", "audit", "p2", null)], { project_id: "", inventory_id: "" },
        inventories, projects, "", "project");
    assert.deepEqual(byProject, [
        { label: "office", options: [
            { id: "t4", label: "audit", description: "audit.yaml" },
            { id: "t3", label: "ping", description: "lab2 · ping.yaml" },
        ] },
        { label: "warehouse", options: [
            { id: "t1", label: "shutdown", description: "lab10 · shutdown.yaml" },
            { id: "t2", label: "wol", description: "lab2 · wol.yaml" },
        ] },
    ]);
    const ofOne = templateGroups(templates, { project_id: "p1", inventory_id: "" }, inventories, projects, "", "project");
    assert.deepEqual(ofOne.map(group => group.label), [""]);
});

test("each step is marked by the links that reach it", () => {
    const node = (id: string, name = "", approval: "none" | "confirm" = "none") => ({ id, name, template_id: `t-${id}`, approval });
    const nodes = [node("a", "backup"), node("b"), node("c", "restore"), node("d", "", "confirm"), node("e")];
    const edges = [
        { from: "a", to: "b", condition: "success" as const },
        { from: "a", to: "c", condition: "failure" as const },
        { from: "b", to: "d", condition: "always" as const },
        { from: "c", to: "d", condition: "always" as const },
        { from: "b", to: "e", condition: "success" as const },
        { from: "c", to: "e", condition: "always" as const },
    ];
    const columns = stepColumns(nodes, edges, item => item.name || item.id, item => item.approval);
    assert.deepEqual(columns, [
        [{ id: "a", name: "backup", branch: "", approval: "none" }],
        [{ id: "b", name: "b", branch: "", approval: "none" }, { id: "c", name: "restore", branch: "failure", approval: "none" }],
        // Reached always by all its links; by links of two kinds, unmarked.
        [{ id: "d", name: "d", branch: "always", approval: "confirm" }, { id: "e", name: "e", branch: "", approval: "none" }],
    ]);
});

test("a step waits as its template does, or more", () => {
    const template = (id: string) => ({ t1: { approval: "none" }, t2: { approval: "other" }, t3: { approval: "confirm" } } as unknown as Record<string, Template>)[id];
    assert.equal(stepApproval({ approval: "none", template_id: "t1" }, template), "none");
    assert.equal(stepApproval({ approval: "confirm", template_id: "t1" }, template), "confirm");
    assert.equal(stepApproval({ approval: "confirm", template_id: "t2" }, template), "other");
    assert.equal(stepApproval({ approval: "other", template_id: "t3" }, template), "other");
    assert.equal(stepApproval({ approval: "none", template_id: "gone" }, template), "none");
});

const run = (id: string, status: RunStatus, created_at: number) => ({ id, status, created_at });

function workflow(id: string, name: string, extra: Partial<Workflow> = {}): Workflow {
    const nodes: WorkflowNode[] = [{ id: "a", name: "", template_id: "t1", limit: "", answers: {}, approval: "none", needs_approval: false }];
    return {
        id, name, description: "", project_id: null, inventory_id: null, launch_inventory_ids: [], inventory_ids: null, needs_inventory: false,
        nodes, edges: [], extra_vars: {}, variable_set_ids: [], forks: null, verbosity: null, limit: "",
        created_at: 0, updated_at: 0, last_run: null, last_runs: {}, ...extra,
    };
}

const names: WorkflowNames = {
    template: id => ({ t1: { id: "t1", name: "deploy", project_id: "p1", approval: "none" },
        t2: { id: "t2", name: "reboot", project_id: "p2", approval: "other" } } as unknown as Record<string, Template>)[id],
    project: id => ({ p1: "warehouse", p2: "office" } as Record<string, string>)[id] ?? "",
    inventory: id => ({ i1: "lab1", i2: "lab2", "": "Each step's own" } as Record<string, string>)[id] ?? "",
    schedules: id => id === "w2" ? 1 : 0,
    inventories: ["i1", "i2"],
};

// By inventory, where a row is of one: the cases below are about that.
const view = (change: Partial<WorkflowsView> = {}): WorkflowsView => ({ ...DEFAULT_WORKFLOWS_VIEW, groupBy: "inventory", ...change });

test("a workflow may run on its inventory, those a launch chooses, or each step's own", () => {
    assert.deepEqual(workflowInventories(workflow("w", "w", { inventory_id: "i2" }), names.inventories), ["i2"]);
    assert.deepEqual(workflowInventories(workflow("w", "w"), names.inventories), ["i1", "i2", ""]);
    // A starter, not usable, is left out; a step with no default needs one chosen.
    assert.deepEqual(workflowInventories(workflow("w", "w", { inventory_ids: ["i1", "starter"], needs_inventory: true }), names.inventories), ["i1"]);
    // By name, each step's own last, whatever order they were chosen in.
    assert.deepEqual(workflowInventoriesByName(workflow("w", "w", { inventory_ids: ["i2", "i1"] }), names.inventories, names.inventory), ["i1", "i2", ""]);
});

test("the workflows are listed under each inventory, by its last run there", () => {
    const workflows = [
        workflow("w1", "update", { inventory_id: "i1", last_run: run("r1", "failed", 5), last_runs: { i1: run("r1", "failed", 5) } }),
        workflow("w2", "backup", { inventory_ids: ["i2"], last_run: run("r3", "successful", 9),
            last_runs: { i2: run("r2", "failed", 7), "": run("r3", "successful", 9) } }),
    ];
    const listed = listWorkflows(workflows, view(), names);
    assert.deepEqual(listed.groups.map(group => [group.key, group.items.map(item => item.id)]), [["i1", ["w1"]], ["i2", ["w2"]], ["", ["w2"]]]);
    assert.equal(listed.shown, 2);
    // Failed on lab2, successful on each step's own.
    const failed = listWorkflows(workflows, view({ outcome: "failed" }), names);
    assert.deepEqual(failed.groups.map(group => [group.key, group.items.map(item => item.id)]), [["i1", ["w1"]], ["i2", ["w2"]]]);
    // Not grouped, the last run on any inventory.
    const flat = listWorkflows(workflows, view({ groupBy: "none", outcome: "failed" }), names);
    assert.deepEqual(flat.groups[0].items.map(item => item.id), ["w1"]);
});

test("filtered on an inventory or a project, the workflows are under that one alone", () => {
    const workflows = [
        workflow("w1", "update", { last_run: run("r1", "failed", 5), last_runs: { i1: run("r1", "failed", 5) }, nodes: [
            { id: "a", name: "", template_id: "t1", limit: "", answers: {}, approval: "none", needs_approval: false },
            { id: "b", name: "", template_id: "t2", limit: "", answers: {}, approval: "none", needs_approval: false },
        ] }),
        workflow("w2", "fixed", { inventory_id: "i1" }),
    ];
    const shown = (change: Partial<WorkflowsView>) => listWorkflows(workflows, view(change), names).groups
        .map(group => [group.key, group.items.map(item => item.id)]);
    assert.deepEqual(shown({ inventory: "i2" }), [["i2", ["w1"]]]);
    // Failed on the other inventory.
    assert.deepEqual(shown({ inventory: "i2", outcome: "failed" }), []);
    assert.deepEqual(shown({ groupBy: "project", project: "p2" }), [["p2", ["w1"]]]);
    // Grouped otherwise, the last run there too.
    assert.deepEqual(shown({ groupBy: "outcome", inventory: "i2" }), [["never", ["w1"]]]);
    assert.deepEqual(shown({ groupBy: "project", inventory: "i2", outcome: "failed" }), []);
});

test("the workflows are filtered by text, project, feature and grouped by project", () => {
    const workflows = [
        workflow("w1", "update", { description: "monthly" }),
        workflow("w2", "restart", { nodes: [
            { id: "a", name: "stop", template_id: "t1", limit: "", answers: {}, approval: "none", needs_approval: false },
            { id: "b", name: "", template_id: "t2", limit: "", answers: {}, approval: "none", needs_approval: false },
        ] }),
        workflow("w3", "fixed", { inventory_id: "i1", project_id: "p1" }),
    ];
    const ids = (change: Partial<WorkflowsView>) => listWorkflows(workflows, view({ groupBy: "none", ...change }), names).groups[0].items.map(item => item.id);
    assert.deepEqual(ids({ search: "MONTH" }), ["w1"]);
    assert.deepEqual(ids({ search: "reboot" }), ["w2"]);
    assert.deepEqual(ids({ search: "office" }), ["w2"]);
    assert.deepEqual(ids({ project: "p2" }), ["w2"]);
    assert.deepEqual(ids({ trait: "approval" }), ["w2"]);
    assert.deepEqual(ids({ trait: "scheduled" }), ["w2"]);
    assert.deepEqual(ids({ trait: "unscheduled" }), ["w3", "w1"]);
    assert.deepEqual(ids({ trait: "choose" }), ["w2", "w1"]);
    assert.deepEqual(ids({ inventory: "i2" }), ["w2", "w1"]);
    const byProject = listWorkflows(workflows, view({ groupBy: "project" }), names);
    assert.deepEqual(byProject.groups.map(group => [group.name, group.items.map(item => item.id)]),
        [["office", ["w2"]], ["warehouse", ["w3", "w2", "w1"]]]);
    assert.equal(byProject.shown, 3);
});

test("the workflows sort by last run, never launched first", () => {
    const workflows = [
        workflow("w1", "b", { last_run: run("r1", "successful", 9) }),
        workflow("w2", "a"),
        workflow("w3", "c", { last_run: run("r2", "successful", 3) }),
    ];
    const ids = (descending: boolean) => listWorkflows(workflows, view({ groupBy: "none", sort: "last_run", descending }), names)
        .groups[0].items.map(item => item.id);
    assert.deepEqual(ids(false), ["w2", "w3", "w1"]);
    assert.deepEqual(ids(true), ["w1", "w3", "w2"]);
});

test("the view of the workflows is read back, groups open and filters cleared", () => {
    assert.deepEqual(readWorkflowsView(null), DEFAULT_WORKFLOWS_VIEW);
    assert.equal(DEFAULT_WORKFLOWS_VIEW.groupBy, "project");
    assert.deepEqual(readWorkflowsView("{not json"), DEFAULT_WORKFLOWS_VIEW);
    const read = readWorkflowsView(JSON.stringify({ groupBy: "project", trait: "nonsense", outcome: "failed", sort: "last_run", descending: true }));
    assert.deepEqual([read.groupBy, read.trait, read.outcome, read.sort, read.descending], ["project", "", "failed", "last_run", true]);
    const group = { key: "i1", name: "lab1", items: [] };
    assert.ok(isWorkflowGroupOpen(view(), group));
    assert.ok(!isWorkflowGroupOpen(withWorkflowGroupsOpen(view(), [group], false), group));
    assert.deepEqual(withoutWorkflowFilters(view({ search: "x", project: "p1", inventory: "i1", trait: "choose", outcome: "never" })), view());
});

test("a step of a run is where its run is, else where the workflow put it", () => {
    const step = (state: StepState, status: RunStatus | null = null) => stepOutcome({ state, run: status ? { status } : null });
    assert.equal(step("success", "successful"), "successful");
    // Hosts let pass: successful, with warnings; a failure is not.
    assert.equal(stepOutcome({ state: "success", run: { status: "successful", warnings: 2 } }), "warning");
    assert.equal(stepOutcome({ state: "success", run: { status: "successful", warnings: 0 } }), "successful");
    assert.equal(stepOutcome({ state: "failure", run: { status: "failed", warnings: 2 } }), "failed");
    for (const status of ["running", "queued", "pending_approval"] as const) assert.equal(step("active", status), "current");
    for (const status of ["failed", "error", "canceled", "rejected", "expired"] as const) assert.equal(step("failure", status), "failed");
    // Done in the run resumed, or not started at all.
    assert.equal(step("success"), "successful");
    assert.equal(step("failure"), "failed");
    assert.equal(step("ready"), "current");
    assert.equal(step("skipped"), "not_run");
    assert.equal(step("waiting"), "waiting");
});

test("the steps of a run are counted by outcome, the inventory named only when they share it", () => {
    const step = (state: StepState, status: RunStatus | null, inventory = "room") => ({ state, run: status ? { status } : null, inventory });
    const nodes = [step("success", "successful"), step("failure", "failed"), step("skipped", null), step("skipped", null)];
    assert.deepEqual(stepsSummary(nodes), { count: 4, successful: 1, warnings: 0, failed: 1, notRun: 2, inventory: "room" });
    // One with warnings is among the successful, and counted apart too.
    const warned = { state: "success" as StepState, run: { status: "successful" as RunStatus, warnings: 1 }, inventory: "room" };
    assert.deepEqual([stepsSummary([...nodes, warned]).successful, stepsSummary([...nodes, warned]).warnings], [2, 1]);
    assert.equal(stepsSummary([...nodes, step("waiting", null, "lab")]).inventory, "");
    assert.equal(stepsSummary([]).inventory, "");
});

test("a link is plain where the line between two lone steps says it: on success, from the layer before", () => {
    const success = (from: string, to: string) => ({ from, to, condition: "success" as const });
    const chain = [success("a", "b"), success("b", "c")];
    const columns = layers(["a", "b", "c"], chain);
    assert.deepEqual(["a", "b", "c"].map(id => plainLink(id, columns, chain)), [false, true, true]);
    const onFailure = [success("a", "b"), { from: "b", to: "c", condition: "failure" as const }];
    assert.equal(plainLink("c", layers(["a", "b", "c"], onFailure), onFailure), false);
    // Alternatives, and the step after them.
    const branches = [success("a", "b"), { from: "a", to: "c", condition: "failure" as const }, success("b", "d"), success("c", "d")];
    const split = layers(["a", "b", "c", "d"], branches);
    assert.deepEqual(["b", "c", "d"].map(id => plainLink(id, split, branches)), [false, false, false]);
    // A step reached from two layers back.
    const skip = [success("a", "b"), success("b", "c"), success("a", "d"), success("c", "d")];
    assert.equal(plainLink("d", layers(["a", "b", "c", "d"], skip), skip), false);
});

test("the step followed is the last started of those running, else the first failed, else the first with warnings, else the last ended", () => {
    const step = (id: string, status: RunStatus | null, started = 0, finished: number | null = null, warnings = 0) =>
        ({ id, state: "waiting" as StepState, run: status ? { status, started_at: started, finished_at: finished, warnings } : null });
    assert.equal(stepFollowed([]), "");
    assert.equal(stepFollowed([step("a", null)]), "");
    assert.equal(stepFollowed([step("a", "successful", 1, 5), step("b", "successful", 2, 4)]), "a");
    assert.equal(stepFollowed([step("a", "failed", 1, 2), step("b", "failed", 3, 4), step("c", "successful", 5, 6)]), "a");
    assert.equal(stepFollowed([step("a", "failed", 1, 2), step("b", "running", 3), step("c", "queued", 4)]), "c");
    assert.equal(stepFollowed([step("a", "successful", 1, 2), step("b", "successful", 3, 4, 1), step("c", "successful", 5, 6, 2)]), "b");
    assert.equal(stepFollowed([step("a", "successful", 1, 2, 1), step("b", "failed", 3, 4)]), "b");
});

test("a step's own values: empty is none, and only the steps with some keep them", () => {
    assert.deepEqual(stepValueFields({}), { forks: "", verbosity: "" });
    assert.deepEqual(stepValueFields({ forks: 2, verbosity: 0 }), { forks: "2", verbosity: "0" });
    assert.deepEqual(stepValues({ forks: " ", verbosity: "" }), {});
    assert.deepEqual(stepValues({ forks: "1", verbosity: "0" }), { forks: 1, verbosity: 0 });
    const nodes = [{ id: "a" }, { id: "b", verbosity: 0 }, { id: "c", forks: 1 }, { id: "d", forks: null }];
    assert.deepEqual(stepsWithOwnValues(nodes).map(node => node.id), ["b", "c"]);
});

test("a workflow's values: empty is none in its form, the workflow's at a launch", () => {
    const fields = workflowValueFields({ forks: 3, verbosity: 0, limit: "lab1" });
    assert.deepEqual(fields, { forks: "3", verbosity: "0", limit: "lab1" });
    assert.deepEqual(workflowValues({ forks: " ", verbosity: "", limit: " pc01 " }), { forks: null, verbosity: null, limit: "pc01" });
    const workflow = { forks: 3, verbosity: null, limit: "lab1" };
    assert.deepEqual(replacedValues(workflow, workflowValueFields(workflow)), {});
    // Forks emptied keep the workflow's; a limit emptied drops it.
    assert.deepEqual(replacedValues(workflow, { forks: "", verbosity: "2", limit: "" }), { verbosity: 2, limit: "" });
    assert.deepEqual(replacedValues(workflow, { forks: "8", verbosity: "", limit: "lab2" }), { forks: 8, limit: "lab2" });
});

test("a step keeps the form from being saved until its template, answers and links are right", () => {
    const survey = [{ name: "room", label: "Room", type: "text", required: true }, { name: "key", label: "Key", type: "secret", required: false }];
    const template = { id: "t1", name: "wake", project_id: "p1", any_inventory: false, inventory_id: "i1", survey } as unknown as Template;
    const scope = { project_id: "p1", inventory_id: "i1" };
    const step = { answers: { room: "lab" }, after: [{ from: "s1" }] };
    assert.equal(stepProblem(step, template, scope), false);
    assert.equal(stepProblem(step, undefined, scope), true);
    assert.equal(stepProblem(step, template, { project_id: "p2", inventory_id: "" }), true);
    assert.equal(stepProblem(step, template, { project_id: "", inventory_id: "i2" }), true);
    assert.equal(stepProblem({ ...step, answers: {} }, template, scope), true);
    assert.equal(stepProblem({ ...step, after: [{ from: "" }] }, template, scope), true);
    // A secret it asks for, a step cannot store; one it may do without is no problem.
    const asking = { ...template, survey: [{ ...survey[1], required: true }] } as unknown as Template;
    assert.equal(stepProblem(step, asking, scope), true);
});

test("an existing workflow of several steps opens them folded, a new one or one of a single step open", () => {
    const one = (id: string) => ({ id }) as WorkflowNode;
    assert.deepEqual([...initiallyFolded({ nodes: [one("a"), one("b")] })], ["a", "b"]);
    assert.deepEqual([...initiallyFolded({ nodes: [one("a")] })], []);
    assert.deepEqual([...initiallyFolded(undefined)], []);
});
