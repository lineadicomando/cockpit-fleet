// What the pages of the inventory of hosts compute from what the backend
// sends: a filter, the hosts by system, and the export as CSV.

import type { CmdbHost } from "./types.ts";

// #/assets?updates=security (or any): the hosts that lack updates, as the
// Overview counts them.
export type UpdatesFilter = "" | "any" | "security";

export function readUpdatesFilter(value: unknown): UpdatesFilter {
    return value === "any" || value === "security" ? value : "";
}

export function lacksUpdates(host: CmdbHost, filter: UpdatesFilter): boolean {
    return filter === "security" ? host.security_updates > 0 : filter === "any" ? host.updates > 0 : true;
}

// #/assets?compliance=drifted: the hosts a compliance check found drifted,
// as the Overview counts them.
export type ComplianceFilter = "" | "drifted";

export interface AssetFilters { updates: UpdatesFilter; compliance: ComplianceFilter }

export function readAssetFilters(options: Record<string, unknown>): AssetFilters {
    return { updates: readUpdatesFilter(options.updates), compliance: options.compliance === "drifted" ? "drifted" : "" };
}

// The options of the address for these filters, those not in use left out.
export function assetFilterOptions(filters: AssetFilters): Record<string, string> {
    return Object.fromEntries(Object.entries(filters).filter(([, value]) => value !== ""));
}

export function keptByFilters(host: CmdbHost, filters: AssetFilters): boolean {
    return lacksUpdates(host, filters.updates) && (filters.compliance !== "drifted" || host.compliant === false);
}

// The updates the hosts lack, security ones alone if asked, and on how many
// hosts: the figure of the Overview found again in the list.
export function updatesOf(hosts: CmdbHost[], security: boolean): { updates: number; hosts: number } {
    const counts = hosts.map(host => security ? host.security_updates : host.updates);
    return { updates: counts.reduce((sum, n) => sum + n, 0), hosts: counts.filter(n => n > 0).length };
}

// Whether a host matches what is typed in the filter: every word somewhere
// in its name, inventory, groups, system, hardware or addresses.
export function matches(host: CmdbHost, text: string): boolean {
    const words = text.toLowerCase().split(/\s+/).filter(Boolean);
    if (words.length === 0) return true;
    const hardware = host.hardware;
    const haystack = [
        host.name, host.inventory, ...host.groups, host.os, host.kernel, host.arch,
        hardware.vendor, hardware.model, hardware.serial, hardware.cpu_model, hardware.virtual,
        ...(hardware.interfaces ?? []).flatMap(nic => [nic.mac, ...nic.addresses]),
    ].filter(Boolean).join(" ").toLowerCase();
    return words.every(word => haystack.includes(word));
}

// How many hosts run each system, the most common first; "" for those not known yet.
export function bySystem(hosts: CmdbHost[]): [string, number][] {
    const counts = new Map<string, number>();
    for (const host of hosts)
        counts.set(host.os, (counts.get(host.os) ?? 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

// A cell of CSV. What a node wrote could start a formula in a spreadsheet:
// such a cell is opened by an apostrophe.
export function csvCell(value: unknown): string {
    let text = value === null || value === undefined ? "" : String(value);
    if (/^[=+\-@\t\r]/.test(text)) text = "'" + text;
    // Quoted also with ";" and tabs, which a spreadsheet may take for separators.
    return /[",;\t\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function toCsv(rows: unknown[][]): string {
    return rows.map(row => row.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

export const CSV_COLUMNS = [
    "name", "inventory", "groups", "system", "kernel", "arch", "vendor", "model", "serial", "virtual",
    "cpu_model", "cpus", "memory_bytes", "disks", "addresses", "packages", "services", "updates",
    "security_updates", "compliant", "collected_at",
];

export function hostRows(hosts: CmdbHost[]): unknown[][] {
    return [CSV_COLUMNS, ...hosts.map(host => {
        const hardware = host.hardware;
        return [
            host.name, host.inventory, host.groups.join(" "), host.os, host.kernel, host.arch,
            hardware.vendor, hardware.model, hardware.serial, hardware.virtual, hardware.cpu_model,
            hardware.cpus, hardware.memory,
            (hardware.disks ?? []).map(disk => `${disk.name}:${disk.size}`).join(" "),
            (hardware.interfaces ?? []).flatMap(nic => nic.addresses).join(" "),
            host.packages, host.services, host.updates, host.security_updates,
            host.compliant === null ? "" : host.compliant ? "yes" : "no",
            hardware.collected_at ? new Date(hardware.collected_at * 1000).toISOString() : "",
        ];
    })];
}

// The document a download starts from. Firefox takes the click on a blob:
// link for a navigation of the page's iframe and checks it against the
// frame-src of Cockpit's shell, which a package cannot widen: started from
// the shell's own document, the same link is no frame's navigation.
function downloadDocument(): Document {
    try {
        return window.parent.document;
    } catch {
        return window.document;
    }
}

// Save a blob as a file the browser downloads. Firefox reads the URL after
// click() returns, so it is revoked later.
export function saveBlob(blob: Blob, name: string): void {
    const target = downloadDocument();
    const url = URL.createObjectURL(blob);
    const link = target.createElement("a");
    link.href = url;
    link.download = name;
    link.style.display = "none";
    target.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function download(text: string, name: string, type: string): void {
    saveBlob(new Blob([text], { type }), name);
}
