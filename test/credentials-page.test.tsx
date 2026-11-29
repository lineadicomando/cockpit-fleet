import "./dom.ts";
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { calls, setSpawnHandler, type SpawnCall } from "./mocks/cockpit.ts";
import { CredentialsPage } from "../src/components/CredentialsPage.tsx";
import { SessionContext } from "../src/lib/session.tsx";
import type { Credential, Session } from "../src/lib/types.ts";

afterEach(cleanup);

const SECRET = "s3cret-Pa55";

// The command of a call to fleetctl: the last of its argv.
const last = (args: string[]) => args[args.length - 1] ?? "";

const MACHINE: Credential = {
    id: "c1", name: "lab", kind: "machine", username: "ansible", vault_id: "",
    secrets: { password: true }, used_by: [],
    secret_names: { password: "cred-c1-password", private_key: "cred-c1-private_key", key_passphrase: "cred-c1-key_passphrase", become_password: "cred-c1-become_password" },
};

function session(commands: string[]): Session {
    return { user: "anna", role: "viewer", rights: [], version: "0", commands, chat: false };
}

// What the page asked of fleetctl, by command, and what reached fleet-secret.
function backend() {
    setSpawnHandler((call: SpawnCall) => {
        const command = last(call.args);
        if (command === "credential.list") return JSON.stringify({ ok: true, data: { credentials: [MACHINE] } });
        if (command === "credential.create") return JSON.stringify({ ok: true, data: { ...MACHINE, id: "c2", name: "new" } });
        if (command === "credential.update") return JSON.stringify({ ok: true, data: MACHINE });
        return JSON.stringify({ ok: true, data: null });
    });
}

async function draw(commands: string[]) {
    backend();
    await act(async () => {
        render(<SessionContext.Provider value={session(commands)}><CredentialsPage /></SessionContext.Provider>);
    });
}

test("a viewer sees the credentials and nothing to change them", async () => {
    await draw(["credential.list"]);
    assert.ok(screen.getByText("lab"));
    assert.equal(screen.queryByRole("button", { name: "New credential" }), null);
    assert.equal(screen.queryByRole("button", { name: "Actions" }), null);
});

test("an operator has them", async () => {
    await draw(["credential.list", "credential.create", "credential.update", "credential.delete"]);
    assert.ok(screen.getByRole("button", { name: "New credential" }));
    assert.ok(screen.getByRole("button", { name: "Actions" }));
});

test("a secret goes to fleet-secret on stdin, never to fleetctl", async () => {
    await draw(["credential.list", "credential.create", "credential.update", "credential.delete"]);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "New credential" })));
    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText(/^Name/), { target: { value: "new" } });
    fireEvent.change(within(dialog).getByLabelText("Password"), { target: { value: SECRET } });
    await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: "Create" })));

    const fleetctl = calls.filter(call => call.args.includes("/usr/libexec/cockpit-fleet/fleetctl"));
    const create = fleetctl.find(call => last(call.args) === "credential.create");
    assert.ok(create);
    assert.deepEqual(JSON.parse(create.input ?? ""), { kind: "machine", name: "new", username: "", vault_id: "" });
    for (const call of fleetctl) assert.ok(!(call.input ?? "").includes(SECRET), `${last(call.args)} got the secret`);

    const secret = calls.find(call => call.args.includes("/usr/libexec/cockpit-fleet/fleet-secret"));
    assert.ok(secret);
    assert.deepEqual(secret.args.slice(-3), ["/usr/libexec/cockpit-fleet/fleet-secret", "set", "cred-c1-password"]);
    assert.equal(secret.input, SECRET);
    for (const call of calls) assert.ok(!call.args.some(arg => arg.includes(SECRET)), "a secret in argv");
});

test("a secret already set can be removed when the credential is saved", async () => {
    await draw(["credential.list", "credential.create", "credential.update", "credential.delete"]);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Actions" })));
    await act(async () => fireEvent.click(screen.getByRole("menuitem", { name: "Edit" })));
    const dialog = screen.getByRole("dialog");
    // Only the one set has the choice.
    assert.equal(within(dialog).getAllByLabelText("Remove it").length, 1);
    await act(async () => fireEvent.click(within(dialog).getByLabelText("Remove it")));
    assert.equal((within(dialog).getByLabelText("Password") as HTMLInputElement).disabled, true);
    assert.equal(within(dialog).queryByText("Removed when you save.") !== null, true);
    await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: "Save" })));
    const secrets = calls.filter(call => call.args.includes("/usr/libexec/cockpit-fleet/fleet-secret"));
    assert.deepEqual(secrets.map(call => call.args.slice(-2)), [["delete", "cred-c1-password"]]);
});

test("unticked, a secret already set stays as it is", async () => {
    await draw(["credential.list", "credential.create", "credential.update", "credential.delete"]);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Actions" })));
    await act(async () => fireEvent.click(screen.getByRole("menuitem", { name: "Edit" })));
    const dialog = screen.getByRole("dialog");
    await act(async () => fireEvent.click(within(dialog).getByLabelText("Remove it")));
    await act(async () => fireEvent.click(within(dialog).getByLabelText("Remove it")));
    await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: "Save" })));
    assert.equal(calls.some(call => call.args.includes("/usr/libexec/cockpit-fleet/fleet-secret")), false);
});
