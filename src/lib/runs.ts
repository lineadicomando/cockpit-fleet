// The outcome of a run told in a line: which hosts went wrong, how many
// changed, how many went well.

import type { ChatSessionRuns, HostStats } from "./types.ts";

export interface RecapSummary {
    // A host that could not be reached is told so, whatever else it did.
    unreachable: string[];
    failed: string[];
    // Neither of those: changed something, or nothing.
    changed: string[];
    ok: string[];
}

export function recapSummary(stats: Record<string, HostStats>): RecapSummary {
    const summary: RecapSummary = { unreachable: [], failed: [], changed: [], ok: [] };
    const names = Object.keys(stats).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    for (const name of names) {
        const host = stats[name];
        if (host.unreachable) summary.unreachable.push(name);
        else if (host.failures) summary.failed.push(name);
        else if (host.changed) summary.changed.push(name);
        else summary.ok.push(name);
    }
    return summary;
}

// Which run of a conversation was launched last. Its runs come as those not
// ended and those ended, each in the order of their launch: the last of those
// not seen before is the newest, also once it has ended before another.
export interface LaunchedLast {
    known: Set<string>;
    last: string;
}

export function launchedLast(before: LaunchedLast, runs: ChatSessionRuns | null): LaunchedLast {
    const all = runs ? [...runs.ended, ...runs.not_ended] : [];
    const fresh = all.filter(run => !before.known.has(run.id));
    if (fresh.length === 0) return before;
    return { known: new Set([...before.known, ...fresh.map(run => run.id)]), last: fresh[fresh.length - 1].id };
}
