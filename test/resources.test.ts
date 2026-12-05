import { test } from "node:test";
import assert from "node:assert/strict";
import { passes } from "../src/lib/filters.ts";
import { hasWords } from "../src/lib/search.ts";
import {
    credentialFacets, inventoryFacets, inventoryStates, matchesCredential, matchesInventory, matchesInventoryHost,
    matchesProject, matchesVarset, projectStates, setSecrets, varsetFacets,
} from "../src/lib/resources.ts";
import type { Credential, Inventory, Project, VariableSet } from "../src/lib/types.ts";

const GIT: Project = {
    id: "p1", name: "Magazzino", kind: "git", path: "", url: "https://example.org/lab.git", ref: "main",
    credential_id: null, revision: "abcdef0123456789", synced_at: 1, sync_error: "",
    remote: { revision: "abcdef0123456789", checked_at: 1, error: "" },
    collections: { file: "", state: "none", installed_at: null, error: "" }, starter: false,
};

const INVENTORY: Inventory = {
    id: "i1", name: "room", kind: "file", project_id: "p1", path: "inventory/room.yml", format: "yaml",
    vault_credential_id: null, machine_credential_id: null, variable_set_ids: [], parsed_at: 1, parse_error: "",
    host_count: 2, revision: "", starter: false,
};

const CREDENTIAL: Credential = {
    id: "c1", name: "lab", kind: "machine", username: "ansible", vault_id: "", secrets: {}, secret_names: {},
    used_by: [{ kind: "template", name: "Aggiorna" }],
};

const SET: VariableSet = {
    id: "v1", name: "proxy", description: "Il proxy della sede", variables: { http_proxy: "http://10.0.0.1:3128" },
    secrets: [{ name: "proxy_password", secret_name: "x", set: false }],
    templates: [], inventories: [{ id: "i1", name: "room" }], workflows: [], updated_at: 1,
};

test("every word typed is somewhere, in any order, with no regard to case or accents", () => {
    assert.equal(hasWords(["Perché", "sì"], ""), true);
    assert.equal(hasWords(["Perché", "sì"], "SI perche"), true);
    assert.equal(hasWords(["Perché", null, undefined], "perche no"), false);
});

test("a project is found by name, URL, directory, reference and revision", () => {
    assert.equal(matchesProject(GIT, "magazzino"), true);
    assert.equal(matchesProject(GIT, "example.org main"), true);
    assert.equal(matchesProject(GIT, "abcdef01"), true);
    // Only the part of the revision that is shown.
    assert.equal(matchesProject(GIT, "456789"), false);
});

test("a project's states: several at once, nothing to report when none", () => {
    assert.deepEqual(projectStates(GIT), ["ok"]);
    const behind = { ...GIT, remote: { ...GIT.remote, revision: "f".repeat(16) }, collections: { ...GIT.collections, state: "missing" as const } };
    assert.deepEqual(projectStates(behind), ["update", "collections"]);
    assert.deepEqual(projectStates({ ...GIT, sync_error: "no route", starter: true }), ["failed", "starter"]);
});

test("an inventory is found by its project's name, and filtered by state and project", () => {
    const name = (id: string) => id === "p1" ? "Magazzino" : id;
    assert.equal(matchesInventory(INVENTORY, "magazzino room.yml", name), true);
    assert.equal(matchesInventory({ ...INVENTORY, kind: "managed", project_id: null }, "magazzino", name), false);
    assert.deepEqual(inventoryStates({ ...INVENTORY, parse_error: "bad" }), ["failed"]);
    assert.deepEqual(inventoryStates({ ...INVENTORY, parsed_at: null, starter: true }), ["unread", "starter"]);
    assert.equal(passes(INVENTORY, inventoryFacets, { project: ["p1"], state: ["read"] }), true);
    // One written here is of no project.
    assert.equal(passes({ ...INVENTORY, project_id: null }, inventoryFacets, { project: ["p1"] }), false);
});

test("a host of an inventory is found by name, address and group", () => {
    const host = { name: "pc01", address: "10.0.0.11", port: null, connection: "ssh", groups: ["room1", "windows"] };
    assert.equal(matchesInventoryHost(host, "10.0.0.11"), true);
    assert.equal(matchesInventoryHost(host, "pc01 windows"), true);
    assert.equal(matchesInventoryHost(host, "linux"), false);
});

test("a credential is found by what uses it, and filtered by type and use", () => {
    assert.equal(matchesCredential(CREDENTIAL, "aggiorna"), true);
    assert.equal(matchesCredential(CREDENTIAL, "ansible lab"), true);
    assert.equal(passes(CREDENTIAL, credentialFacets, { kind: ["machine"], use: ["used"] }), true);
    assert.equal(passes({ ...CREDENTIAL, used_by: [] }, credentialFacets, { use: ["used"] }), false);
});

test("a set of variables is found by its variables' names, not their values", () => {
    assert.equal(matchesVarset(SET, "http_proxy"), true);
    assert.equal(matchesVarset(SET, "proxy_password"), true);
    assert.equal(matchesVarset(SET, "sede room"), true);
    assert.equal(matchesVarset(SET, "10.0.0.1"), false);
    assert.deepEqual(setSecrets(SET), ["with", "unset"]);
    assert.deepEqual(setSecrets({ ...SET, secrets: [] }), ["without"]);
    assert.equal(passes(SET, varsetFacets, { use: ["used"], secrets: ["unset"] }), true);
});
