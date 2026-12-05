// The filters of the lists of Resources (projects, inventories, sets of
// variables, credentials) and of the hosts of an inventory: a text, every
// word of it somewhere in what a row shows or names, and facets kept in the
// address.

import type { Facet } from "./filters.ts";
import { updateAvailable } from "./projects.ts";
import { fold } from "./search.ts";
import type { Credential, Inventory, InventoryHost, Project, VariableSet } from "./types.ts";

// Whether every word typed is in one of the texts, in any order, with no
// regard to case or accents.
export function hasWords(texts: (string | null | undefined)[], typed: string): boolean {
    const words = fold(typed).split(/\s+/).filter(Boolean);
    if (words.length === 0) return true;
    const haystack = fold(texts.filter(Boolean).join(" "));
    return words.every(word => haystack.includes(word));
}

// The states a project can be in, several at once: "ok" when none of the others.
export const PROJECT_STATES = ["failed", "update", "collections", "starter", "ok"] as const;

export function projectStates(project: Project): string[] {
    const states = [
        ...(project.sync_error ? ["failed"] : []),
        ...(updateAvailable(project) ? ["update"] : []),
        ...(project.collections.state === "missing" || project.collections.error ? ["collections"] : []),
        ...(project.starter ? ["starter"] : []),
    ];
    return states.length > 0 ? states : ["ok"];
}

export const projectFacets: Facet<Project>[] = [
    { key: "kind", values: project => [project.kind] },
    { key: "state", values: projectStates },
];

export function matchesProject(project: Project, text: string): boolean {
    return hasWords([project.name, project.url, project.ref, project.path, project.revision.slice(0, 10)], text);
}

export const INVENTORY_STATES = ["read", "failed", "unread", "starter"] as const;

export function inventoryStates(inventory: Inventory): string[] {
    const read = inventory.parse_error ? "failed" : inventory.parsed_at ? "read" : "unread";
    return inventory.starter ? [read, "starter"] : [read];
}

export const inventoryFacets: Facet<Inventory>[] = [
    { key: "kind", values: inventory => [inventory.kind] },
    { key: "state", values: inventoryStates },
    // Of a project only: one written here is in none.
    { key: "project", values: inventory => inventory.project_id ? [inventory.project_id] : [] },
];

export function matchesInventory(inventory: Inventory, text: string, projectName: (id: string) => string): boolean {
    return hasWords([inventory.name, inventory.path, inventory.project_id ? projectName(inventory.project_id) : ""], text);
}

export function matchesInventoryHost(host: InventoryHost, text: string): boolean {
    return hasWords([host.name, host.address, ...host.groups], text);
}

export const credentialFacets: Facet<Credential>[] = [
    { key: "kind", values: credential => [credential.kind] },
    { key: "use", values: credential => [credential.used_by.length > 0 ? "used" : "unused"] },
];

export function matchesCredential(credential: Credential, text: string): boolean {
    return hasWords([credential.name, credential.username, credential.vault_id, ...credential.used_by.map(user => user.name)], text);
}

// The names of what takes the set: templates, inventories, workflows.
export function setUsers(set: VariableSet): string[] {
    return [...set.templates, ...(set.inventories ?? []), ...(set.workflows ?? [])].map(user => user.name);
}

// Whether it has secret variables, and whether one of them has no value
// (the runs that take it stop).
export function setSecrets(set: VariableSet): string[] {
    const secrets = set.secrets ?? [];
    if (secrets.length === 0) return ["without"];
    return secrets.some(secret => !secret.set) ? ["with", "unset"] : ["with"];
}

export const varsetFacets: Facet<VariableSet>[] = [
    { key: "use", values: set => [setUsers(set).length > 0 ? "used" : "unused"] },
    { key: "secrets", values: setSecrets },
];

// Its variables are found by name, not by value.
export function matchesVarset(set: VariableSet, text: string): boolean {
    return hasWords([set.name, set.description, ...Object.keys(set.variables), ...(set.secrets ?? []).map(secret => secret.name), ...setUsers(set)], text);
}
