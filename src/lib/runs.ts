// The outcome of a run told in a line: which hosts went wrong, how many
// changed, how many went well, and which passed only because a failure of
// theirs was rescued or ignored.

import type { Selection } from "./filters.ts";
import type { ChatSessionRuns, HostStats } from "./types.ts";

export interface RecapSummary {
    // A host that could not be reached is told so, whatever else it did.
    unreachable: string[];
    failed: string[];
    // Neither of those: changed something, or nothing.
    changed: string[];
    ok: string[];
    // Among those that neither failed nor were unreachable, also counted
    // above: a task of theirs failed and a rescue block took it (a playbook
    // that carries on without a host, then passes), or ignore_errors did.
    rescued: string[];
    ignored: string[];
}

export function recapSummary(stats: Record<string, HostStats>): RecapSummary {
    const summary: RecapSummary = { unreachable: [], failed: [], changed: [], ok: [], rescued: [], ignored: [] };
    const names = Object.keys(stats).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    for (const name of names) {
        const host = stats[name];
        if (host.unreachable) summary.unreachable.push(name);
        else if (host.failures) summary.failed.push(name);
        else if (host.changed) summary.changed.push(name);
        else summary.ok.push(name);
        if (host.unreachable || host.failures) continue;
        if (host.rescued) summary.rescued.push(name);
        if (host.ignored) summary.ignored.push(name);
    }
    return summary;
}

// The run of a conversation shown unless another is chosen: the newest of
// those running (one queued after another, or awaiting approval, is not
// yet), else the newest of those ended, else the newest launched. Each list
// comes in the order of launch.
export function runFollowed(runs: ChatSessionRuns | null): string {
    if (!runs) return "";
    const newest = (list: { id: string }[]) => list[list.length - 1]?.id;
    return newest(runs.not_ended.filter(run => run.status === "running")) ?? newest(runs.ended) ?? newest(runs.not_ended) ?? "";
}

// The statuses by outcome, as run.list takes them (OUTCOMES of runs.py), and
// "warning": successful with warnings, among the successful too (WARNING there).
export const RUN_OUTCOMES = ["successful", "warning", "failed", "stopped", "waiting"] as const;
export type RunOutcome = typeof RUN_OUTCOMES[number];

// The filters of the list of runs, kept in its address (#/runs?outcome=failed&since=…)
// so that a link of the Overview opens the list its figure counts.
export interface RunFilters {
    kind: string;
    status: string;
    outcome: RunOutcome | "";
    // Created at this time (seconds) or after.
    since: number | null;
    template_id: string;
    inventory_id: string;
    host: string;
}

export const NO_RUN_FILTERS: RunFilters = { kind: "", status: "", outcome: "", since: null, template_id: "", inventory_id: "", host: "" };

function id(value: unknown): string {
    return typeof value === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(value) ? value : "";
}

function word(value: unknown): string {
    return typeof value === "string" && /^[a-z_]{1,20}$/.test(value) ? value : "";
}

export function readRunFilters(options: Record<string, unknown>): RunFilters {
    // Digits, not 0: Number("") is 0, a filter from 1970 where none was chosen
    // (and an address saved with it).
    const since = typeof options.since === "string" && /^[1-9]\d{0,11}$/.test(options.since) ? Number(options.since) : null;
    const outcome = RUN_OUTCOMES.find(one => one === options.outcome) ?? "";
    return {
        kind: word(options.kind),
        // One or the other: an outcome is a group of statuses.
        status: outcome ? "" : word(options.status),
        outcome,
        since,
        template_id: id(options.template_id),
        inventory_id: id(options.inventory_id),
        host: typeof options.host === "string" ? options.host.slice(0, 255) : "",
    };
}

// The options of the address for these filters, those not in use left out.
export function runFilterOptions(filters: Partial<RunFilters>): Record<string, string> {
    const options: Record<string, string> = {};
    for (const [key, value] of Object.entries(filters)) {
        if (value !== "" && value !== null && value !== undefined) options[key] = String(key === "since" ? Math.floor(value as number) : value);
    }
    return options;
}

// What run.list is asked for these filters.
export function runListParams(filters: RunFilters): Record<string, string | number> {
    const params: Record<string, string | number> = {};
    for (const [key, value] of Object.entries(filters)) {
        if (value !== "" && value !== null) params[key] = value as string | number;
    }
    return params;
}

// The filters as the bar of filters shows them, one value of each facet:
// the status, or a group of statuses ("@failed"), in one menu.
export function runSelection(filters: RunFilters): Selection {
    const one = (value: string) => value ? [value] : [];
    return {
        kind: one(filters.kind),
        status: one(filters.outcome ? `@${filters.outcome}` : filters.status),
        since: one(filters.since === null ? "" : String(Math.floor(filters.since))),
        template_id: one(filters.template_id),
        inventory_id: one(filters.inventory_id),
        host: one(filters.host),
    };
}

// The filters a choice in the bar makes, read as from the address.
export function selectionFilters(selection: Selection): RunFilters {
    const first = (key: string) => selection[key]?.[0] ?? "";
    const status = first("status");
    return readRunFilters({
        kind: first("kind"),
        ...(status.startsWith("@") ? { outcome: status.slice(1) } : { status }),
        since: first("since"),
        template_id: first("template_id"),
        inventory_id: first("inventory_id"),
        host: first("host"),
    });
}
