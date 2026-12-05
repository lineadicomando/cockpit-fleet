import "./dom.ts";
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { setSpawnHandler, type SpawnCall } from "./mocks/cockpit.ts";
import { ProjectsPage } from "../src/components/ProjectsPage.tsx";
import { SessionContext } from "../src/lib/session.tsx";
import type { Project, Session } from "../src/lib/types.ts";

afterEach(cleanup);

const last = (args: string[]) => args[args.length - 1] ?? "";

const GIT: Project = {
    id: "p1", name: "lab", kind: "git", path: "", url: "https://example.org/lab.git", ref: "main",
    credential_id: null, revision: "a".repeat(40), synced_at: 1764900000, sync_error: "",
    remote: { revision: "a".repeat(40), checked_at: 1764900000, error: "" },
    collections: { file: "", state: "none", installed_at: null, error: "" }, starter: false,
};

const SESSION: Session = { user: "anna", role: "admin", rights: [], version: "0", commands: ["project.check"], chat: false };

test("Check for updates stays busy until every project asked about is answered", async () => {
    let checkedAt = GIT.remote.checked_at;
    setSpawnHandler((call: SpawnCall) => {
        const command = last(call.args);
        if (command === "project.check") return JSON.stringify({ ok: true, data: { projects: ["p1"] } });
        return JSON.stringify({ ok: true, data: { projects: [{ ...GIT, remote: { ...GIT.remote, checked_at: checkedAt } }] } });
    });
    await act(async () => {
        render(<SessionContext.Provider value={SESSION}><ProjectsPage /></SessionContext.Provider>);
    });
    const button = () => screen.getByRole("button", { name: /Check for updates/ });
    assert.equal(button().hasAttribute("disabled"), false);
    await act(async () => fireEvent.click(button()));
    assert.equal(button().hasAttribute("disabled"), true);
    checkedAt = 1764900100;
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 2100)); });
    assert.equal(button().hasAttribute("disabled"), false);
});
