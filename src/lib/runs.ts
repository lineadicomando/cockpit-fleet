// The outcome of a run told in a line: which hosts went wrong, how many
// changed, how many went well.

import type { HostStats } from "./types.ts";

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
