import "./dom.ts";
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { act, cleanup, render, screen } from "@testing-library/react";
import { calls, setSpawnHandler, type SpawnCall } from "./mocks/cockpit.ts";
import { AskModal } from "../src/components/ChatPage.tsx";
import type { Ask } from "../src/lib/chat.ts";
import { objectIds } from "../src/lib/objects.ts";
import { SessionContext } from "../src/lib/session.tsx";

afterEach(cleanup);

const last = (args: string[]) => args[args.length - 1] ?? "";

const ASK: Ask = {
    title: "template_launch",
    tool: {
        name: "template_launch", command: "template.launch", description: "Launch a job template.", readOnly: false,
        class: "run", question: "ask", inputSchema: { properties: { id: { description: "The job template" } } },
    } as Ask["tool"],
    input: { id: "t0123456789ab", inventory_id: "i0123456789ab", vault_credential_ids: ["c0123456789ab"], limit: "pc01" },
    always: true,
};

async function dialog(commands: string[]) {
    setSpawnHandler((call: SpawnCall) => JSON.stringify({
        ok: true,
        data: last(call.args) === "object.names"
            ? { names: { t0123456789ab: { kind: "template", name: "deploy" }, c0123456789ab: { kind: "credential", name: "vault" } } }
            : null,
    }));
    await act(async () => {
        render(<SessionContext.Provider value={{ user: "anna", role: "operator", rights: [], version: "0", commands, chat: true }}>
            <AskModal ask={ASK} profile="assisted" />
        </SessionContext.Provider>);
    });
}

test("the identifiers of a call are the ones of its fields that name objects", () => {
    assert.deepEqual(objectIds(ASK.input), ["t0123456789ab", "i0123456789ab", "c0123456789ab"]);
    assert.deepEqual(objectIds({ name: "t0123456789ab", id: "deploy" }), []);
    assert.deepEqual(objectIds(["t0123456789ab"]), []);
});

test("the question names what its identifiers name, and says which name nothing", async () => {
    await dialog(["object.names"]);
    const asked = calls.filter(call => last(call.args) === "object.names").pop();
    assert.deepEqual(JSON.parse(asked?.input ?? ""), { ids: ["t0123456789ab", "i0123456789ab", "c0123456789ab"] });
    assert.equal(screen.queryByText("deploy")?.closest("span")?.textContent, "Job template deploy t0123456789ab");
    assert.equal(screen.queryByText("vault") !== null, true);
    // The inventory is not one: the agent named something that is not there.
    assert.equal(screen.getAllByText("Nothing in Fleet has this identifier").length, 1);
    // A field that names no object is shown as it is.
    assert.equal(screen.queryByText("pc01") !== null, true);
});

test("without object.names the identifiers are shown as they are, none said missing", async () => {
    await dialog([]);
    assert.equal(calls.some(call => last(call.args) === "object.names"), false);
    assert.equal(screen.queryByText("t0123456789ab") !== null, true);
    assert.equal(screen.queryByText("Nothing in Fleet has this identifier") !== null, false);
});

test("a page of the web is asked about with its address and its site, not as an unknown tool", async () => {
    const ask: Ask = {
        title: "Fetch", tool: null, input: { url: "https://forum.example.com/a", prompt: "x" }, always: true,
        web: { kind: "page", value: "https://forum.example.com/a", site: "forum.example.com" },
    };
    await act(async () => {
        render(<SessionContext.Provider value={{ user: "anna", role: "operator", rights: [], version: "0", commands: [], chat: true }}>
            <AskModal ask={ask} profile="assisted" />
        </SessionContext.Provider>);
    });
    assert.equal(screen.queryByText("https://forum.example.com/a") !== null, true);
    assert.equal(screen.queryByText("Always allow forum.example.com in this conversation") !== null, true);
    assert.equal(screen.queryByText(/not one of your tools/) !== null, false);
});
