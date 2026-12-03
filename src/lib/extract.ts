// Files of a project in the user's home: fleet project extract and extracted,
// spawned as the user. The one place the page does not go through call():
// fleetctl runs as the service account, which cannot write a home; fleet runs
// as whoever is logged in to Cockpit, and calls fleetctl itself.

import cockpit from "cockpit";

export const FLEET = "/usr/bin/fleet";

export interface PlannedFile {
    path: string;
    target: string;
    // new, extracted (there and unchanged), in the way (nothing is written then)
    state: "new" | "extracted" | "in the way";
}

export interface ExtractPlan {
    project: string;
    target: string;
    files: PlannedFile[];
}

export interface ExtractedFile {
    project: string;
    path: string;
    target: string;
    state: "up to date" | "behind" | "changed here" | "missing" | "gone from the project";
    diff?: string;
}

interface Failure {
    message?: string;
    problem?: string | null;
    exit_status?: number | null;
}

// fleet with ARGS and --json, as the user; its answer, or what it said on stderr.
async function fleet<T>(args: string[]): Promise<T> {
    let output: string;
    try {
        output = await cockpit.spawn([FLEET, "--json", ...args], { err: "message", environ: ["LC_ALL=C"] });
    } catch (ex) {
        const failure = ex as Failure;
        const said = (failure?.message ?? "").trim().split("\n").filter(Boolean).slice(-2).join(" ");
        throw new Error(said.replace(/^fleet: /, "") || failure?.problem || `fleet: exit status ${failure?.exit_status ?? "?"}`);
    }
    return JSON.parse(output) as T;
}

// Positionals after --: a path may begin with "-".
const where = (folder: string) => (folder ? ["--to", folder] : []);

export function extractPlan(project: string, path: string, folder = ""): Promise<ExtractPlan> {
    return fleet(["project", "extract", "--dry-run", ...where(folder), "--", project, path]);
}

export function extractFiles(project: string, path: string, folder = ""): Promise<ExtractPlan> {
    return fleet(["project", "extract", ...where(folder), "--", project, path]);
}

export async function extracted(project: string, path: string): Promise<ExtractedFile[]> {
    return (await fleet<{ files: ExtractedFile[] }>(["project", "extracted", "--diff", "--", project, path])).files;
}

export async function updateExtracted(project: string, path: string): Promise<string[]> {
    return (await fleet<{ updated: string[] }>(["project", "extracted", "--update", "--yes", "--", project, path])).updated;
}
