// The steps of a workflow in columns, the job templates a step may take, and
// the list of workflows: filters, groups and order, from what workflow.list,
// template.list and schedule.list return.

import { byGroupName, byGroupOrder, isOpen, oneOf, readObject, readOpen, readText, rowInventory, withOpen, type Group } from "./listview.ts";
import type { SearchGroup } from "./search.ts";
import { answerProblem, type Answers } from "./survey.ts";
import { hasWarnings, OUTCOMES, outcomeOfRun, type Outcome } from "./templates.ts";
import type { ApprovalMode, RunStatus, StepCondition, StepState, Template, Workflow, WorkflowEdge, WorkflowRun } from "./types.ts";

// The steps in columns: each one after the longest chain of steps it follows.
export function layers(nodes: string[], edges: WorkflowEdge[]): string[][] {
    const depth = new Map<string, number>();
    const visit = (node: string, seen: Set<string>): number => {
        const known = depth.get(node);
        if (known !== undefined) return known;
        if (seen.has(node)) return 0; // a loop: the backend refuses them
        seen.add(node);
        const parents = edges.filter(edge => edge.to === node).map(edge => edge.from).filter(parent => nodes.includes(parent));
        const value = parents.length ? Math.max(...parents.map(parent => visit(parent, seen))) + 1 : 0;
        depth.set(node, value);
        return value;
    };
    const columns: string[][] = [];
    for (const node of nodes) {
        const at = visit(node, new Set());
        (columns[at] ??= []).push(node);
    }
    return columns.filter(column => column);
}

// --- the graph of a workflow ----------------------------------------------------

// A place in a layer of the graph: a step, or a cell a link crosses on its way
// to a later layer (link: its index among the edges given; layer: which).
export type GraphPlace = { step: string; link?: undefined } | { step?: undefined; link: number; layer: number };

// Where a place goes in the grid: its layer (a column across), and the first of
// the two tracks it spans in it, so that a layer of fewer places is centred.
export interface GraphCell {
    layer: number;
    track: number;
}

export interface GraphLink {
    edge: WorkflowEdge;
    // The places it goes through (placeKey), from its step to the one it leads to, and their cells.
    places: string[];
    cells: GraphCell[];
}

// A name for a place, unique in its graph.
export const placeKey = (place: GraphPlace) => place.step !== undefined ? `s:${place.step}` : `l:${place.link}:${place.layer}`;

export interface GraphLayout {
    // The places of each layer, in their order.
    layers: GraphPlace[][];
    // The grid: a track per half place of the widest layer.
    tracks: number;
    steps: Map<string, GraphCell>;
    // Every place's, by placeKey.
    cells: Map<string, GraphCell>;
    links: GraphLink[];
    crossings: number;
}

const SWEEPS = 8;

// The graph laid out: the layers of layers(), a place in each layer a link
// crosses, and the places of each layer ordered so that links cross less,
// each by the mean position of its neighbours in the layer before, then in
// the one after (barycentres), the best order of the sweeps kept. Steps
// start in the order given, so a graph that need not cross keeps it.
export function graphLayout(nodes: string[], edges: WorkflowEdge[]): GraphLayout {
    const known = new Set(nodes);
    const kept = edges.map((edge, index) => ({ edge, index })).filter(({ edge }) => known.has(edge.from) && known.has(edge.to));
    const columns = layers(nodes, kept.map(({ edge }) => edge));
    const layerOf = new Map(columns.flatMap((column, at) => column.map(id => [id, at] as const)));
    const keyOf = placeKey;

    const order: GraphPlace[][] = columns.map(column => column.map(step => ({ step })));
    // Each link as the places it goes through, one per layer.
    const routes = kept.map(({ edge, index }) => {
        const from = layerOf.get(edge.from)!, to = layerOf.get(edge.to)!;
        const route: string[] = [`s:${edge.from}`];
        for (let at = from + 1; at < to; at++) {
            order[at].push({ link: index, layer: at });
            route.push(`l:${index}:${at}`);
        }
        route.push(`s:${edge.to}`);
        return route;
    });
    const segments: [string, string][] = routes.flatMap(route => route.slice(1).map((key, at) => [route[at], key] as [string, string]));
    const before = new Map<string, string[]>(), after = new Map<string, string[]>();
    for (const [up, down] of segments) {
        before.set(down, [...(before.get(down) ?? []), up]);
        after.set(up, [...(after.get(up) ?? []), down]);
    }

    const positions = (layout: GraphPlace[][]) => new Map(layout.flatMap(layer => layer.map((place, at) => [keyOf(place), at] as const)));
    // Two segments between the same layers cross when their ends are in opposite orders.
    const crossingsOf = (layout: GraphPlace[][]) => {
        const at = positions(layout);
        const layer = new Map(layout.flatMap((places, index) => places.map(place => [keyOf(place), index] as const)));
        const byLayer = new Map<number, [string, string][]>();
        for (const segment of segments) {
            const index = layer.get(segment[0])!;
            byLayer.set(index, [...(byLayer.get(index) ?? []), segment]);
        }
        let count = 0;
        for (const between of byLayer.values()) {
            for (let i = 0; i < between.length; i++) {
                for (let j = i + 1; j < between.length; j++) {
                    const [a, b] = between[i], [c, d] = between[j];
                    if ((at.get(a)! - at.get(c)!) * (at.get(b)! - at.get(d)!) < 0) count++;
                }
            }
        }
        return count;
    };
    const reorder = (layout: GraphPlace[][], index: number, neighbours: Map<string, string[]>) => {
        const at = positions(layout);
        const weighed = layout[index].map((place, current) => {
            const near = neighbours.get(keyOf(place)) ?? [];
            const centre = near.length ? near.reduce((sum, key) => sum + at.get(key)!, 0) / near.length : current;
            return { place, centre, current };
        });
        weighed.sort((a, b) => a.centre - b.centre || a.current - b.current);
        layout[index] = weighed.map(({ place }) => place);
    };

    let best = order.map(layer => [...layer]);
    let fewest = crossingsOf(best);
    const layout = order.map(layer => [...layer]);
    for (let sweep = 0; sweep < SWEEPS && fewest > 0; sweep++) {
        if (sweep % 2 === 0) for (let index = 1; index < layout.length; index++) reorder(layout, index, before);
        else for (let index = layout.length - 2; index >= 0; index--) reorder(layout, index, after);
        const count = crossingsOf(layout);
        if (count < fewest) {
            fewest = count;
            best = layout.map(layer => [...layer]);
        }
    }

    const widest = Math.max(0, ...best.map(layer => layer.length));
    const cells = new Map(best.flatMap((layer, index) =>
        layer.map((place, at) => [keyOf(place), { layer: index, track: widest - layer.length + 2 * at }] as const)));
    return {
        layers: best,
        tracks: 2 * widest,
        cells,
        steps: new Map(best.flat().filter(place => place.step !== undefined).map(place => [place.step!, cells.get(keyOf(place))!])),
        links: kept.map(({ edge }, at) => ({ edge, places: routes[at], cells: routes[at].map(key => cells.get(key)!) })),
        crossings: fewest,
    };
}

// The graph's columns, in rem: a layer's, at least, and the gap the arrows
// cross; on a run's page, and in the preview of a workflow's form.
export interface GraphSize {
    layer: number;
    gap: number;
}
export const GRAPH_SIZE: GraphSize = { layer: 16, gap: 3 };
export const PREVIEW_SIZE: GraphSize = { layer: 10, gap: 2.5 };

// Whether the graph of this many layers fits a box this wide (px, a rem being
// rem px); one layer has nothing to draw and is listed.
export function graphFits(layerCount: number, width: number, rem: number, size: GraphSize = GRAPH_SIZE): boolean {
    return layerCount > 1 && width >= (layerCount * size.layer + (layerCount - 1) * size.gap) * rem;
}

export interface Point {
    x: number;
    y: number;
}

// An arrow through the points of its cells: the side of its step, then the two
// sides of each place it crosses, then the side of the step it leads to. Across
// a gap a curve that leaves and arrives level; across a place a straight line.
// Its mark goes halfway across the last gap.
export function linkPath(points: Point[]): { d: string; mark: Point } {
    const at = (point: Point) => `${round(point.x)} ${round(point.y)}`;
    const parts = [`M ${at(points[0])}`];
    for (let index = 1; index < points.length; index++) {
        const from = points[index - 1], to = points[index];
        if (index % 2 === 0) {
            parts.push(`L ${at(to)}`);
            continue;
        }
        const middle = (from.x + to.x) / 2;
        parts.push(`C ${at({ x: middle, y: from.y })} ${at({ x: middle, y: to.y })} ${at(to)}`);
    }
    const last = points.length - 2;
    const from = points[Math.max(0, last)], to = points[points.length - 1];
    return { d: parts.join(" "), mark: { x: round((from.x + to.x) / 2), y: round((from.y + to.y) / 2) } };
}

const round = (value: number) => Math.round(value * 10) / 10;

// An id for a new step: s1, s2 … the first one not taken.
export function nextStepId(taken: string[]): string {
    for (let n = 1; ; n++) {
        const id = `s${n}`;
        if (!taken.includes(id)) return id;
    }
}

// The step a step may trade places with, before it (-1) or after it (1): the
// one it alone follows that leads to it alone, or the other way round; null
// where the graph branches or ends.
export function stepNeighbour(edges: WorkflowEdge[], id: string, way: -1 | 1): string | null {
    const near = edges.filter(edge => (way < 0 ? edge.to : edge.from) === id);
    if (near.length !== 1) return null;
    const other = way < 0 ? near[0].from : near[0].to;
    return edges.filter(edge => (way < 0 ? edge.from : edge.to) === other).length === 1 ? other : null;
}

// Two steps of a form trade places: each keeps its id and fields, takes the
// other's place in the list and its links, conditions and all.
export function swapSteps<T extends { id: string; after: { from: string }[] }>(steps: T[], a: string, b: string): T[] {
    const one = steps.find(step => step.id === a), other = steps.find(step => step.id === b);
    if (!one || !other || a === b) return steps;
    const rename = (id: string) => id === a ? b : id === b ? a : id;
    return steps.map(step => {
        const moved = step.id === a ? { ...other, after: one.after } : step.id === b ? { ...one, after: other.after } : step;
        return { ...moved, after: moved.after.map(link => ({ ...link, from: rename(link.from) })) };
    });
}

// The project and the inventory a workflow takes its steps from: "" is any.
export interface StepScope {
    project_id: string;
    inventory_id: string;
    // Those a launch chooses from, in place of one inventory_id.
    inventory_ids?: string[];
}

type Allowing = Pick<Template, "inventory_id" | "inventory_ids" | "any_inventory">;

// Whether a run of a template may be on an inventory.
export function allowsInventory(template: Allowing, inventoryId: string): boolean {
    return template.any_inventory || template.inventory_id === inventoryId || (template.inventory_ids ?? []).includes(inventoryId);
}

// Whether a template may be a step of a workflow of this project and inventory:
// of the project, and allowing the inventory, where every step runs, or each it lists.
export function inScope(template: Pick<Template, "project_id"> & Allowing, scope: StepScope): boolean {
    return (!scope.project_id || template.project_id === scope.project_id)
        && (!scope.inventory_id || allowsInventory(template, scope.inventory_id))
        && (scope.inventory_ids ?? []).every(id => allowsInventory(template, id));
}

// The survey a step answers: without the secret questions, nothing secret is stored.
export const stepSurvey = (template: Pick<Template, "survey"> | undefined) => (template?.survey ?? []).filter(field => field.type !== "secret");

// Whether a step of the form keeps it from being saved: no template, one
// out of the workflow's scope or that asks for a secret, an answer missing,
// a link with no step.
export function stepProblem(step: { answers: Answers; after: { from: string }[] }, template: Template | undefined, scope: StepScope): boolean {
    return !template || !inScope(template, scope) || step.after.some(link => !link.from)
        || stepSurvey(template).some(field => answerProblem(field, step.answers[field.name]) !== null)
        || (template.survey ?? []).some(field => field.type === "secret" && field.required);
}

// The steps folded when the form opens: every one of an existing workflow of
// several, its preview shows the shape; none of a new one or of a single step.
export function initiallyFolded(workflow: Pick<Workflow, "nodes"> | undefined): Set<string> {
    const nodes = workflow?.nodes ?? [];
    return new Set(nodes.length > 1 ? nodes.map(node => node.id) : []);
}

// The inventories chosen in a workflow's form as what it saves: one is its
// own inventory, several a list a launch chooses from, none any.
export function inventoryScope(chosen: string[]): Pick<StepScope, "inventory_id" | "inventory_ids"> {
    return chosen.length === 1 ? { inventory_id: chosen[0], inventory_ids: [] } : { inventory_id: "", inventory_ids: chosen };
}

// The job templates a choice may take, by name in groups, each with what is not its group under it.
// By inventory (a workflow's steps): by default inventory unless the workflow names one, those with
// none under noDefault, project and playbook under each. By project (schedules, rules of
// notifications): by project unless the scope names one, default inventory and playbook under each.
// A group with no label is the one of a scope that names what groups them.
export function templateGroups(offered: Template[], scope: StepScope, inventories: Map<string, string>, projects: Map<string, string>,
    noDefault = "", by: "inventory" | "project" = "inventory"): SearchGroup[] {
    const byName = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });
    const groups = new Map<string | null, Template[]>();
    for (const item of offered) {
        const key = by === "project" ? (scope.project_id ? "" : item.project_id) : scope.inventory_id ? "" : item.inventory_id;
        groups.set(key, [...(groups.get(key) ?? []), item]);
    }
    const names = by === "project" ? projects : inventories;
    const under = (item: Template) => by === "project"
        ? [item.inventory_id === null ? "" : inventories.get(item.inventory_id) ?? "", item.playbook]
        : [projects.get(item.project_id) ?? "", item.playbook];
    return [...groups.entries()]
        .map(([id, items]) => ({
            label: id === null ? noDefault : id ? names.get(id) ?? id : "",
            options: [...items].sort((a, b) => byName(a.name, b.name)).map(item => ({
                id: item.id,
                label: item.name,
                description: under(item).filter(Boolean).join(" · "),
            })),
        }))
        .sort((a, b) => byName(a.label, b.label));
}

// A step as the list shows it: how it is reached, when not only by success.
export interface StepCell {
    id: string;
    name: string;
    // failure: only when a step before it fails; always: whatever they did; "" otherwise.
    branch: "" | "failure" | "always";
    // How it waits for a person before it starts, "none" if it does not.
    approval: ApprovalMode;
}

// The steps in the columns of layers(), each marked by the links that reach it:
// steps of a column may start together, or be alternatives, one on failure.
export function stepColumns<N extends { id: string }>(nodes: N[], edges: WorkflowEdge[], name: (node: N) => string,
    approval: (node: N) => ApprovalMode): StepCell[][] {
    const byId = new Map(nodes.map(node => [node.id, node]));
    const branchOf = (id: string): StepCell["branch"] => {
        const conditions = new Set<StepCondition>(edges.filter(edge => edge.to === id && byId.has(edge.from)).map(edge => edge.condition));
        if (conditions.size !== 1) return "";
        const [only] = conditions;
        return only === "success" ? "" : only;
    };
    return layers(nodes.map(node => node.id), edges).map(column => column.map(id => {
        const node = byId.get(id)!;
        return { id, name: name(node), branch: branchOf(id), approval: approval(node) };
    }));
}

// --- the steps of a workflow run ---------------------------------------------

// Where a step of a run is: its run's status when it has one, else the state
// the workflow gives it (a step done in the run resumed has none). "warning":
// successful, and hosts let pass.
export type StepOutcome = "successful" | "warning" | "failed" | "current" | "not_run" | "waiting";

type StepRun = { status: RunStatus; warnings?: number };

export function stepOutcome(node: { state: StepState; run: StepRun | null }): StepOutcome {
    if (node.run) {
        const status = node.run.status;
        if (status === "successful") return hasWarnings(node.run) ? "warning" : "successful";
        return status === "running" || status === "queued" || status === "pending_approval" ? "current" : "failed";
    }
    const byState: Record<StepState, StepOutcome> = {
        success: "successful", failure: "failed", active: "current", ready: "current", skipped: "not_run", waiting: "waiting",
    };
    return byState[node.state];
}

// What a run's steps came to, and the inventory, when every step has the same.
export interface StepsSummary {
    count: number;
    // Those with warnings among them.
    successful: number;
    warnings: number;
    failed: number;
    notRun: number;
    inventory: string;
}

export function stepsSummary(nodes: { state: StepState; run: StepRun | null; inventory: string }[]): StepsSummary {
    const outcomes = nodes.map(stepOutcome);
    const inventories = new Set(nodes.map(node => node.inventory));
    const [only] = inventories;
    return {
        count: nodes.length,
        successful: outcomes.filter(one => one === "successful" || one === "warning").length,
        warnings: outcomes.filter(one => one === "warning").length,
        failed: outcomes.filter(one => one === "failed").length,
        notRun: outcomes.filter(one => one === "not_run").length,
        inventory: inventories.size === 1 ? only : "",
    };
}

// The step whose output is worth showing: the one running (the last
// started, of several), else the first that failed, in the order of the
// steps, else the first with warnings, else the last that ended; "" before
// any has a run.
export function stepFollowed(nodes: { id: string; state: StepState; run: StepRun & { started_at: number | null; finished_at: number | null } | null }[]): string {
    const withRun = nodes.filter(node => node.run);
    const latest = (key: "started_at" | "finished_at") => (a: typeof withRun[number], b: typeof withRun[number]) => (b.run![key] ?? 0) - (a.run![key] ?? 0);
    const current = withRun.filter(node => stepOutcome(node) === "current").sort(latest("started_at"));
    if (current.length) return current[0].id;
    const failed = withRun.find(node => stepOutcome(node) === "failed");
    if (failed) return failed.id;
    const warned = withRun.find(node => stepOutcome(node) === "warning");
    if (warned) return warned.id;
    return [...withRun].sort(latest("finished_at"))[0]?.id ?? "";
}

// Where a link of a run is: taken, its step ended and its condition held;
// left, the step ended otherwise, was not run, or the run ended before it;
// waiting, for its step. As the backend decides (workflows._fires).
export type LinkState = "taken" | "left" | "waiting";

export function linkState(edge: WorkflowEdge, states: Map<string, StepState>, ended: boolean): LinkState {
    const from = states.get(edge.from);
    if (from === "success" || from === "failure") {
        return edge.condition === "always" || (edge.condition === "success") === (from === "success") ? "taken" : "left";
    }
    return from === "skipped" || ended ? "left" : "waiting";
}

// Whether the links that reach a step say no more than the line drawn to it:
// one, on success, from the only step of the layer before, to the only step of its own.
export function plainLink(id: string, columns: string[][], edges: WorkflowEdge[]): boolean {
    const at = columns.findIndex(column => column.includes(id));
    const reaching = edges.filter(edge => edge.to === id);
    return at > 0 && columns[at].length === 1 && columns[at - 1].length === 1
        && reaching.length === 1 && reaching[0].condition === "success" && reaching[0].from === columns[at - 1][0];
}

// How a step waits for a person: by its own mode or its template's, whichever asks more.
export function stepApproval(node: { approval: ApprovalMode; template_id: string }, template: (id: string) => Template | undefined): ApprovalMode {
    const modes: ApprovalMode[] = ["none", "confirm", "other"];
    const theirs = template(node.template_id)?.approval ?? "none";
    return modes.indexOf(theirs) > modes.indexOf(node.approval) ? theirs : node.approval;
}

// Whether a step waits for a person.
export function stepAsksApproval(node: { approval: ApprovalMode; template_id: string }, template: (id: string) => Template | undefined): boolean {
    return stepApproval(node, template) !== "none";
}

// --- the list of workflows ---------------------------------------------------

// The group of the runs on each step's own inventory, among the inventories.
export const EACH_STEPS_OWN = "";

export type WorkflowTrait = "" | "approval" | "choose" | "scheduled" | "unscheduled";
export type WorkflowGroupBy = "inventory" | "project" | "outcome" | "none";
export type WorkflowSort = "name" | "last_run";

export interface WorkflowsView {
    search: string;
    project: string;
    inventory: string;
    trait: WorkflowTrait;
    outcome: "" | Outcome;
    groupBy: WorkflowGroupBy;
    sort: WorkflowSort;
    descending: boolean;
    // Groups opened or closed by hand, by "groupBy:key"; the others are open.
    open: Record<string, boolean>;
}

export const DEFAULT_WORKFLOWS_VIEW: WorkflowsView = {
    search: "", project: "", inventory: "", trait: "", outcome: "", groupBy: "project", sort: "name", descending: false, open: {},
};

export function readWorkflowsView(text: string | null): WorkflowsView {
    const raw = readObject(text);
    return {
        search: readText(raw.search),
        project: readText(raw.project, 64),
        inventory: readText(raw.inventory, 64),
        trait: oneOf(raw.trait, ["", "approval", "choose", "scheduled", "unscheduled"], ""),
        outcome: oneOf(raw.outcome, ["", ...OUTCOMES], ""),
        groupBy: oneOf(raw.groupBy, ["inventory", "project", "outcome", "none"], DEFAULT_WORKFLOWS_VIEW.groupBy),
        sort: oneOf(raw.sort, ["name", "last_run"], "name"),
        descending: raw.descending === true,
        open: readOpen(raw.open),
    };
}

export function withoutWorkflowFilters(view: WorkflowsView): WorkflowsView {
    return { ...view, search: "", project: "", inventory: "", trait: "", outcome: "" };
}

// What the page knows: the templates, the names of projects and inventories
// ("" names each step's own), how many schedules launch each workflow, the
// inventories runs may be on (those kept as starters left out).
export interface WorkflowNames {
    template: (id: string) => Template | undefined;
    project: (id: string) => string;
    inventory: (id: string) => string;
    schedules: (id: string) => number;
    inventories: string[];
}

export const stepName = (node: { id: string; name: string; template_id: string }, names: Pick<WorkflowNames, "template">) =>
    node.name || names.template(node.template_id)?.name || node.id;

// Where a workflow may run: its inventory, else those a launch may choose,
// and each step's own when it may be launched without one.
export function workflowInventories(workflow: Workflow, usable: string[]): string[] {
    if (workflow.inventory_id) return [workflow.inventory_id];
    const chosen = workflow.inventory_ids === null ? usable : workflow.inventory_ids.filter(id => usable.includes(id));
    return workflow.needs_inventory ? [...chosen] : [...chosen, EACH_STEPS_OWN];
}

// The same by name, each step's own last.
export function workflowInventoriesByName(workflow: Workflow, usable: string[], name: (id: string) => string): string[] {
    const all = workflowInventories(workflow, usable);
    const named = all.filter(id => id !== EACH_STEPS_OWN).sort((a, b) => name(a).localeCompare(name(b), undefined, { numeric: true }));
    return all.includes(EACH_STEPS_OWN) ? [...named, EACH_STEPS_OWN] : named;
}

// Its project, else those of the templates of its steps.
export function workflowProjects(workflow: Workflow, names: Pick<WorkflowNames, "template">): string[] {
    if (workflow.project_id) return [workflow.project_id];
    return [...new Set(workflow.nodes.map(node => names.template(node.template_id)?.project_id).filter((id): id is string => !!id))];
}

export function lastWorkflowRun(workflow: Workflow, where?: string): WorkflowRun | null {
    return where === undefined ? workflow.last_run : workflow.last_runs?.[where] ?? null;
}

export function filterWorkflows(workflows: Workflow[], view: WorkflowsView, names: WorkflowNames): Workflow[] {
    const needle = view.search.trim().toLowerCase();
    return workflows.filter(workflow => {
        if (view.project && !workflowProjects(workflow, names).includes(view.project)) return false;
        if (view.inventory && !workflowInventories(workflow, names.inventories).includes(view.inventory)) return false;
        if (view.outcome && outcomeOfRun(lastWorkflowRun(workflow, view.inventory || undefined)) !== view.outcome) return false;
        if (view.trait === "approval" && !workflow.nodes.some(node => stepAsksApproval(node, names.template))) return false;
        if (view.trait === "choose" && workflow.inventory_id) return false;
        if (view.trait === "scheduled" && names.schedules(workflow.id) === 0) return false;
        if (view.trait === "unscheduled" && names.schedules(workflow.id) > 0) return false;
        if (needle) {
            const text = [workflow.name, workflow.description, ...workflow.nodes.map(node => stepName(node, names)),
                ...workflow.nodes.map(node => names.template(node.template_id)?.name ?? ""),
                ...workflowProjects(workflow, names).map(names.project),
                ...workflowInventories(workflow, names.inventories).filter(Boolean).map(names.inventory)].join("\n").toLowerCase();
            if (!text.includes(needle)) return false;
        }
        return true;
    });
}

const compareText = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: "base" });

// By last run (on the inventory `where`, if given): the oldest first, those never launched before any.
export function sortWorkflows(workflows: Workflow[], column: WorkflowSort, descending: boolean, where?: string): Workflow[] {
    const byName = (a: Workflow, b: Workflow) => compareText(a.name, b.name);
    const compare: Record<WorkflowSort, (a: Workflow, b: Workflow) => number> = {
        name: byName,
        last_run: (a, b) => (lastWorkflowRun(a, where)?.created_at ?? 0) - (lastWorkflowRun(b, where)?.created_at ?? 0) || byName(a, b),
    };
    const sorted = [...workflows].sort(compare[column]);
    return descending ? sorted.reverse() : sorted;
}

export type WorkflowGroup = Group<Workflow>;

// Under each key a workflow has, by name; each step's own after the inventories.
// With ONLY, the group of that key alone, the one the list is filtered on.
function groupUnder(workflows: Workflow[], keys: (workflow: Workflow) => string[], name: (key: string) => string, only = ""): WorkflowGroup[] {
    const groups = new Map<string, WorkflowGroup>();
    for (const workflow of workflows) {
        for (const key of keys(workflow)) {
            if (only && key !== only) continue;
            const group = groups.get(key) ?? { key, name: name(key), items: [] };
            group.items.push(workflow);
            groups.set(key, group);
        }
    }
    const named = byGroupName([...groups.values()].filter(group => group.key !== EACH_STEPS_OWN));
    const own = groups.get(EACH_STEPS_OWN);
    return own ? [...named, own] : named;
}

// The groups the page shows and how many workflows are in them. Under an
// inventory, or filtered on one, a row speaks of that inventory: its last run
// there decides the outcome and the order by last run.
export function listWorkflows(workflows: Workflow[], view: WorkflowsView, names: WorkflowNames): { groups: WorkflowGroup[]; shown: number } {
    if (view.groupBy === "none" || view.groupBy === "outcome" || view.groupBy === "project") {
        const where = rowInventory(view, "");
        const shown = sortWorkflows(filterWorkflows(workflows, view, names), view.sort, view.descending, where);
        const groups = view.groupBy === "none" ? [{ key: "", name: "", items: shown }]
            : view.groupBy === "project" ? groupUnder(shown, workflow => workflowProjects(workflow, names), names.project, view.project)
            : byGroupOrder(groupUnder(shown, workflow => [outcomeOfRun(lastWorkflowRun(workflow, where))], () => ""), OUTCOMES);
        return { groups, shown: shown.length };
    }
    const kept = filterWorkflows(workflows, { ...view, outcome: "" }, names);
    const groups = groupUnder(kept, workflow => workflowInventories(workflow, names.inventories), names.inventory, view.inventory)
        .map(group => ({
            ...group,
            items: sortWorkflows(group.items.filter(item => !view.outcome || outcomeOfRun(lastWorkflowRun(item, group.key)) === view.outcome),
                view.sort, view.descending, group.key),
        }))
        .filter(group => group.items.length > 0);
    return { groups, shown: new Set(groups.flatMap(group => group.items)).size };
}

// Workflows are there to be launched: every group starts open.
export function isWorkflowGroupOpen(view: WorkflowsView, group: WorkflowGroup): boolean {
    return isOpen(view.open, view.groupBy, group.key, true);
}

export function withWorkflowGroupsOpen(view: WorkflowsView, groups: WorkflowGroup[], open: boolean): WorkflowsView {
    return { ...view, open: withOpen(view.open, view.groupBy, groups.map(group => group.key), open) };
}

// --- values every step takes -------------------------------------------------

// Forks, verbosity and limit of a workflow, as fields: "" leaves forks and
// verbosity to what comes after (the workflow's, else each template's).
export interface WorkflowValueFields {
    forks: string;
    verbosity: string;
    limit: string;
}

export interface WorkflowValues {
    forks: number | null;
    verbosity: number | null;
    limit: string;
}

export function workflowValueFields(values?: Partial<WorkflowValues>): WorkflowValueFields {
    return {
        forks: values?.forks ? String(values.forks) : "",
        verbosity: values?.verbosity === null || values?.verbosity === undefined ? "" : String(values.verbosity),
        limit: values?.limit ?? "",
    };
}

// What the form of a workflow saves: every value, null for none.
export function workflowValues(fields: WorkflowValueFields): WorkflowValues {
    return {
        forks: fields.forks.trim() ? Number(fields.forks) : null,
        verbosity: fields.verbosity === "" ? null : Number(fields.verbosity),
        limit: fields.limit.trim(),
    };
}

// Forks and output detail of one step, as fields: "" is none (the
// workflow's, else its template's).
export interface StepValueFields {
    forks: string;
    verbosity: string;
}

export function stepValueFields(node: { forks?: number | null; verbosity?: number | null }): StepValueFields {
    return {
        forks: node.forks ? String(node.forks) : "",
        verbosity: node.verbosity === null || node.verbosity === undefined ? "" : String(node.verbosity),
    };
}

// What a step saves: those given alone.
export function stepValues(fields: StepValueFields): { forks?: number; verbosity?: number } {
    return {
        ...(fields.forks.trim() ? { forks: Number(fields.forks) } : {}),
        ...(fields.verbosity !== "" ? { verbosity: Number(fields.verbosity) } : {}),
    };
}

// The steps with forks or output detail of their own: a launch does not change them.
export function stepsWithOwnValues<T extends { forks?: number | null; verbosity?: number | null }>(nodes: T[]): T[] {
    return nodes.filter(node => Object.keys(stepValues(stepValueFields(node))).length > 0);
}

// What a launch or a schedule sends in place of the workflow's: what differs
// from it. Forks or verbosity left empty keep the workflow's; a limit
// emptied drops it.
export function replacedValues(workflow: WorkflowValues | undefined, fields: WorkflowValueFields): Partial<{ forks: number; verbosity: number; limit: string }> {
    const out: Partial<{ forks: number; verbosity: number; limit: string }> = {};
    const given = workflowValues(fields);
    if (given.forks !== null && given.forks !== (workflow?.forks ?? null)) out.forks = given.forks;
    if (given.verbosity !== null && given.verbosity !== (workflow?.verbosity ?? null)) out.verbosity = given.verbosity;
    if (given.limit !== (workflow?.limit ?? "")) out.limit = given.limit;
    return out;
}
