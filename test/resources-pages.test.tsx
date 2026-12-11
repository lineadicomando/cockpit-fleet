import "./dom.ts";
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import cockpit, { setSpawnHandler, type SpawnCall } from "./mocks/cockpit.ts";
import { CredentialsPage } from "../src/components/CredentialsPage.tsx";
import { InventoriesPage } from "../src/components/InventoriesPage.tsx";
import { ProjectsPage } from "../src/components/ProjectsPage.tsx";
import { VariablesPage } from "../src/components/VariablesPage.tsx";
import { SessionContext } from "../src/lib/session.tsx";
import type { Session } from "../src/lib/types.ts";

const go = cockpit.location.go;
afterEach(() => {
    cleanup();
    cockpit.location.options = {};
    cockpit.location.go = go;
});

const last = (args: string[]) => args[args.length - 1] ?? "";

const SESSION: Session = { user: "anna", role: "viewer", rights: [], version: "0", commands: [], chat: false };

const credential = (id: string, name: string, kind: string, used: boolean) => ({
    id, name, kind, username: "ansible", vault_id: "", secrets: {}, secret_names: {}, used_by: used ? [{ kind: "template", name: "Update" }] : [],
});

const project = (id: string, name: string, kind: string) => ({
    id, name, kind, path: "", url: kind === "git" ? `https://example.org/${name}.git` : "", ref: "main", credential_id: null,
    revision: "", synced_at: null, sync_error: "", remote: { revision: "", checked_at: null, error: "" },
    collections: { file: "", state: "none", installed_at: null, error: "" }, starter: false,
});

const inventory = (id: string, name: string, projectId: string | null) => ({
    id, name, kind: projectId ? "file" : "managed", project_id: projectId, path: projectId ? "hosts.yml" : "", format: "yaml",
    vault_credential_id: null, machine_credential_id: null, variable_set_ids: [], parsed_at: 1, parse_error: "", host_count: 12,
    revision: "", starter: false,
});

const HOSTS = Array.from({ length: 12 }, (_, n) => ({
    name: `pc${String(n + 1).padStart(2, "0")}`, address: `10.0.0.${n + 11}`, port: null, connection: "ssh", groups: [n < 6 ? "room1" : "room2"],
}));

const DATA: Record<string, unknown> = {
    "credential.list": { credentials: [credential("c1", "lab", "machine", true), credential("c2", "vault-office", "vault", false), credential("c3", "git", "source", false)] },
    "project.list": { projects: [project("p1", "infra", "git"), project("p2", "drafts", "managed")], local_roots: [], max_upload_mb: 20 },
    "inventory.list": { inventories: [inventory("i1", "room", "p1"), inventory("i2", "server", null)] },
    "inventory.get": { ...inventory("i1", "room", "p1"), hosts: HOSTS },
    "varset.list": { variable_sets: [
        { id: "v1", name: "proxy", description: "", variables: { http_proxy: "x" }, secrets: [], templates: [], inventories: [{ id: "i1", name: "room" }], workflows: [], updated_at: 1 },
        { id: "v2", name: "domain", description: "", variables: { domain: "x" }, secrets: [{ name: "join_password", secret_name: "s", set: false }], templates: [], inventories: [], workflows: [], updated_at: 1 },
    ] },
};

let went: Record<string, string | string[]>[] = [];

async function draw(page: React.ReactElement, options: Record<string, string | string[]> = {}) {
    window.localStorage.clear();
    went = [];
    cockpit.location.options = options;
    cockpit.location.go = (...args: unknown[]) => { went.push((args[1] ?? {}) as Record<string, string | string[]>); };
    setSpawnHandler((call: SpawnCall) => JSON.stringify({ ok: true, data: DATA[last(call.args)] ?? null }));
    await act(async () => {
        render(<SessionContext.Provider value={SESSION}>{page}</SessionContext.Provider>);
    });
}

// The first cell of each row of the table NAME.
const firsts = (name: string) => within(screen.getByRole("grid", { name })).getAllByRole("row").slice(1)
    .map(row => row.querySelector("td")?.textContent ?? "");

const text = () => document.body.textContent ?? "";

async function type(label: string, value: string) {
    await act(async () => fireEvent.change(screen.getByRole("textbox", { name: label }), { target: { value } }));
}

test("credentials are filtered by text, and by a facet of the address", async () => {
    await draw(<CredentialsPage />);
    assert.deepEqual(firsts("Credentials"), ["lab", "vault-office", "git"]);
    await type("Filter credentials", "update");
    assert.deepEqual(firsts("Credentials"), ["lab"]);
    assert.equal(text().includes("Shown: 1 of 3"), true);
    cleanup();
    await draw(<CredentialsPage />, { use: "unused", kind: ["vault", "machine"] });
    assert.deepEqual(firsts("Credentials"), ["vault-office"]);
    // Removing a filter is a change of address.
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Clear all filters" })));
    assert.deepEqual(went, [{}]);
});

test("nothing matching says so, with a way back", async () => {
    await draw(<CredentialsPage />, { kind: "vault", use: "used" });
    assert.equal(text().includes("No credential matches the filters"), true);
});

test("projects are filtered by source", async () => {
    await draw(<ProjectsPage />, { kind: "managed" });
    assert.deepEqual(firsts("Projects"), ["drafts"]);
});

test("sets of variables are found by a variable's name and by a secret not set", async () => {
    await draw(<VariablesPage />);
    await type("Filter sets of variables", "http_proxy");
    assert.deepEqual(firsts("Sets of variables"), ["proxy"]);
    cleanup();
    await draw(<VariablesPage />, { secrets: "unset" });
    assert.deepEqual(firsts("Sets of variables"), ["domain"]);
});

test("inventories are found by their project's name; the hosts of one by group", async () => {
    await draw(<InventoriesPage />);
    await type("Filter inventories", "infra");
    const grid = () => screen.getByRole("grid", { name: "Inventories" }).textContent ?? "";
    assert.equal(grid().includes("room") && !grid().includes("server"), true);
    assert.equal(text().includes("Shown: 1 of 2"), true);
    await act(async () => fireEvent.click(screen.getAllByRole("button", { name: "Details" })[0]));
    assert.equal(within(screen.getByRole("grid", { name: "Hosts" })).getAllByRole("row").length, 13);
    await type("Filter hosts", "room2");
    const hosts = firsts("Hosts");
    assert.deepEqual(hosts, ["pc07", "pc08", "pc09", "pc10", "pc11", "pc12"]);
    assert.equal(text().includes("Shown: 6 of 12"), true);
});

test("a project facet is offered only for inventories of a project", async () => {
    await draw(<InventoriesPage />, { project: "p1" });
    assert.equal(text().includes("Shown: 1 of 2"), true);
    assert.equal(screen.getAllByRole("button", { name: /Project/ }).length > 0, true);
});
