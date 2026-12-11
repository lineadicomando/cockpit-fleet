// What overview.get answers, and how the Overview page turns it into
// figures and chart data, apart from the page so that it can be tested.

import { runFilterOptions } from "./runs.ts";
import type { RunStatus, StateName } from "./types.ts";

export const WINDOWS = [7, 14, 30] as const;
export type Window = typeof WINDOWS[number];
export const DEFAULT_WINDOW: Window = 14;

// A hard state, a check not run yet on a host, or one on a host that cannot
// be reached: expected, apart from the states.
export type CountName = StateName | "pending" | "unreachable";
export const STATE_ORDER: CountName[] = ["critical", "warning", "unknown", "pending", "ok", "unreachable"];
export type CheckCounts = Record<CountName, number>;

export interface RunDay { start: number; successful: number; failed: number; stopped: number }
export interface AlertDay { start: number; problems: number; recoveries: number }

export interface Problem {
    host_id: string;
    host: string;
    check_id: string;
    check: string;
    state: Exclude<StateName, "ok">;
    summary: string;
    since: number | null;
    acknowledged: boolean;
    flapping: boolean;
    in_maintenance: boolean;
    paused: boolean;
}

// The open problems, each in one part: of a host whose checks a maintenance
// window pauses, of one in maintenance, acknowledged, or to handle.
export const PROBLEM_PARTS = ["to_handle", "acknowledged", "in_maintenance", "paused"] as const;
export type ProblemPart = typeof PROBLEM_PARTS[number];

// The hosts of a reachability check by its last state on each, or paused
// (a maintenance window pauses their checks: their state is old).
export const REACH_PARTS = ["ok", "critical", "unreachable", "warning", "unknown", "pending", "paused"] as const;
export type ReachPart = typeof REACH_PARTS[number];
export interface ReachCheck extends Record<ReachPart, number> {
    id: string;
    name: string;
    inventory: string;
    group: string;
    hosts: number;
    // A host it does not reach is a problem (critical), else expected (unreachable).
    down_is_problem: boolean;
    // The oldest result among its hosts, none before the first.
    oldest_at: number | null;
}

// What the card "Switched on" shows of a check: on, off, not known (an
// answer without a result), never checked, paused; each leading to the
// check's hosts in that state, with the facet State of its page.
export const SHOWN_REACH = ["on", "off", "unknown", "pending", "paused"] as const;
export type ShownReach = typeof SHOWN_REACH[number];
const REACH_STATES: Record<ShownReach, ReachPart[]> = {
    on: ["ok"], off: ["critical", "unreachable"], unknown: ["warning", "unknown"], pending: ["pending"], paused: ["paused"],
};

export function reachParts(check: ReachCheck): { part: ShownReach; count: number; link: Link }[] {
    return SHOWN_REACH.map(part => {
        const states = REACH_STATES[part];
        return {
            part,
            count: states.reduce((sum, state) => sum + check[state], 0),
            link: { path: ["checks", check.id], options: { state: states.length === 1 ? states[0] : states } },
        };
    }).filter(item => item.count > 0);
}

export interface Overview {
    now: number;
    since: number;
    hosts: {
        total: number;
        reachable: number;
        unreachable: number;
        unknown: number;
        in_maintenance: number;
        systems: { name: string; hosts: number }[];
        uptime: { days: number; known: number; longer: number };
    };
    // The hosts of each reachability check that is on, and how many are off.
    reachability: { checks: ReachCheck[]; off: number };
    // The checks turned on, one per host, by hard state, and on how many hosts.
    checks: { states: CheckCounts; hosts: number };
    problems: { open: number; unacknowledged: number; top: Problem[] } & Record<ProblemPart, number>;
    runs: {
        days: RunDay[];
        successful: number;
        failed: number;
        stopped: number;
        // Every run created in the window, whatever its status.
        created: number;
        success_rate: number | null;
        duration_median: number | null;
        duration_max: number | null;
        recent_failures: { id: string; title: string; status: RunStatus; created_by: string; finished_at: number | null }[];
        templates: { id: string; name: string; runs: number; failed: number }[];
        // How many runs a host failed in, of how many that reached it.
        hosts: { name: string; failed: number; runs: number }[];
        queue: { pending_approval: number; queued: number; running: number };
    };
    alerts: { days: AlertDay[]; recovered: number; time_to_recover: number | null };
    updates: { updates: number; security: number; hosts: number; security_hosts: number; known: number };
    compliance: { compliant: number; drifted: number };
    upcoming: {
        schedules: {
            id: string; name: string; next_at: number;
            template_id: string | null; template: string; workflow_id: string | null; workflow: string;
        }[];
        maintenances: {
            id: string; starts_at: number; ends_at: number; host_group: string; comment: string;
            inventory: string; host: string; active: boolean;
        }[];
    };
    controller: { damaged: number; behind: number; unprepared: number; notifications: { failed: number; pending: number } };
}

// Minutes east of UTC, as overview.get takes them, for a date.
export function tzOffset(date: Date): number {
    return -date.getTimezoneOffset();
}

export function readWindow(text: string | null): Window {
    const value = Number(text);
    return (WINDOWS as readonly number[]).includes(value) ? value as Window : DEFAULT_WINDOW;
}

// "92 %", rounded down below 100 so that one failure never shows as 100 %.
export function formatRate(rate: number | null, language: string): string {
    if (rate === null) return "–";
    const percent = rate < 1 ? Math.min(Math.floor(rate * 1000) / 10, 99.9) : 100;
    return new Intl.NumberFormat(language, { style: "percent", maximumFractionDigits: 1 }).format(percent / 100);
}

// The slices of the states, worst first, without the empty ones.
export function stateSlices(states: CheckCounts): { state: CountName; count: number }[] {
    return STATE_ORDER.map(state => ({ state, count: states[state] ?? 0 })).filter(slice => slice.count > 0);
}

export function totalOf(states: CheckCounts): number {
    return STATE_ORDER.reduce((sum, state) => sum + (states[state] ?? 0), 0);
}

// The one state every check is in, said in a sentence above a ring of one
// colour; null when there are more, or none.
export function onlyState(states: CheckCounts): CountName | null {
    const slices = stateSlices(states);
    return slices.length === 1 ? slices[0].state : null;
}

// The parts of the open problems that are not empty, those to handle first.
export function problemParts(problems: Record<ProblemPart, number>): { part: ProblemPart; count: number }[] {
    return PROBLEM_PARTS.map(part => ({ part, count: problems[part] })).filter(item => item.count > 0);
}

// "16 nov", in the language of the page, for the day starting at a time.
export function dayLabel(start: number, language: string): string {
    return new Intl.DateTimeFormat(language, { day: "numeric", month: "short" }).format(new Date(start * 1000));
}

// Whether any day has something to draw.
export function anyDay<T extends { start: number }>(days: T[], keys: (keyof T)[]): boolean {
    return days.some(day => keys.some(key => Number(day[key]) > 0));
}

// The ticks of the days axis: every day up to a week, then one in two up
// to a fortnight and one in five beyond, always the last (today) included.
export function dayTicks(starts: number[]): number[] {
    const step = starts.length <= 7 ? 1 : starts.length <= 14 ? 2 : 5;
    const last = starts.length - 1;
    return starts.filter((_start, index) => (last - index) % step === 0);
}

// The ticks of a count axis up to at least `highest`: whole numbers, about
// four steps, starting at 0.
export function countTicks(highest: number): number[] {
    const step = Math.max(1, Math.ceil(highest / 4));
    const top = Math.max(step, Math.ceil(highest / step) * step);
    const ticks: number[] = [];
    for (let value = 0; value <= top; value += step) ticks.push(value);
    return ticks;
}

// The systems of the hosts, the most common first, folded into "other"
// beyond `keep`: a name of "" is a host whose system is not known yet.
export function topSystems(systems: { name: string; hosts: number }[], keep = 5): { name: string; hosts: number; other?: boolean }[] {
    const known = systems.filter(system => system.name !== "");
    const unknown = systems.find(system => system.name === "")?.hosts ?? 0;
    const shown: { name: string; hosts: number; other?: boolean }[] = known.slice(0, keep);
    const rest = known.slice(keep).reduce((sum, system) => sum + system.hosts, 0);
    if (rest > 0) shown.push({ name: "", hosts: rest, other: true });
    if (unknown > 0) shown.push({ name: "", hosts: unknown });
    return shown;
}

// Whether the controller has something to say: its database damaged, cycles
// behind or that could not be prepared, notifications that could not be delivered.
export function controllerTrouble(controller: Overview["controller"]): boolean {
    return controller.damaged > 0 || controller.behind > 0 || controller.unprepared > 0 || controller.notifications.failed > 0;
}

// A place of the interface: a path and the options of its address.
export interface Link { path: string[]; options: Record<string, string | string[]> }

// Where each figure leads: the list whose total it is, filtered by the same
// predicate as overview.get counts it (backend/tests/test_overview.py).
export function figureLinks(data: Overview) {
    const since = Math.floor(data.since);
    const runs = (filters: Parameters<typeof runFilterOptions>[0]): Link => ({ path: ["runs"], options: runFilterOptions(filters) });
    return {
        hosts: { path: ["hosts"], options: { show: "hosts", checks: "on" } } as Link,
        unreachable: { path: ["hosts"], options: { show: "hosts", checks: "on", reach: "unreachable" } } as Link,
        // The confirmed ones: the list also has those not confirmed yet.
        problems: { path: ["hosts"], options: { show: "problems", confirmed: "yes" } } as Link,
        runs: runs({ since }),
        failed: runs({ outcome: "failed", since }),
        queue: runs({ outcome: "waiting" }),
        security: { path: ["assets"], options: { checks: "on", updates: "security" } } as Link,
        updates: { path: ["assets"], options: { checks: "on", updates: "any" } } as Link,
        drifted: { path: ["assets"], options: { compliance: "drifted" } } as Link,
        template: (id: string) => runs({ template_id: id, outcome: "failed", since }),
        host: (name: string) => runs({ host: name, outcome: "failed", since }),
    };
}

// The runs that have not ended: running, queued, or waiting for approval.
export function queueTotal(data: Overview): number {
    const queue = data.runs.queue;
    return queue.running + queue.queued + queue.pending_approval;
}

// What asks for someone now, the worst first: each a count and the list it
// leads to, filtered so that the count is found again there. A host that
// cannot be reached is expected and asks nothing.
export type TodoKey = "damaged" | "problems" | "behind" | "unprepared" | "approval" | "failed_today" | "security" | "notifications";
export interface Todo { key: TodoKey; tone: "danger" | "warning"; count: number; link: Link }

export function todo(data: Overview): Todo[] {
    const links = figureLinks(data);
    const today = data.runs.days[data.runs.days.length - 1];
    const items: Todo[] = [
        { key: "damaged", tone: "danger", count: data.controller.damaged, link: { path: ["system"], options: {} } },
        { key: "problems", tone: "danger", count: data.problems.to_handle,
            link: { path: ["hosts"], options: { ...links.problems.options, handling: "to_handle" } } },
        { key: "behind", tone: "danger", count: data.controller.behind, link: { path: ["system"], options: {} } },
        { key: "unprepared", tone: "danger", count: data.controller.unprepared, link: { path: ["system"], options: {} } },
        { key: "approval", tone: "warning", count: data.runs.queue.pending_approval, link: { path: ["runs"], options: runFilterOptions({ status: "pending_approval" }) } },
        { key: "failed_today", tone: "warning", count: today?.failed ?? 0, link: { path: ["runs"], options: runFilterOptions({ outcome: "failed", since: today?.start ?? data.since }) } },
        { key: "security", tone: "warning", count: data.updates.security_hosts, link: links.security },
        { key: "notifications", tone: "warning", count: data.controller.notifications.failed, link: { path: ["notifications"], options: {} } },
    ];
    return items.filter(item => item.count > 0);
}
