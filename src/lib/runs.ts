// The outcome of a run told in a line: which hosts went wrong, how many
// changed, how many went well, and which passed only because a failure of
// theirs was rescued or ignored.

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
