import "./dom.ts";
import { afterEach, mock, test } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { setSpawnHandler, type SpawnCall } from "./mocks/cockpit.ts";
import { StorePage } from "../src/components/StorePage.tsx";
import { SessionContext } from "../src/lib/session.tsx";

// Booleans and strings, never elements: a failing assertion prints what it compares.

afterEach(() => {
    cleanup();
    mock.timers.reset();
});

const listing = (names: string[], token: string) => ({
    files: names.map(name => ({ path: name, size: 1, sha256: null, origin: "upload", source: name, updated_by: "anna", updated_at: 0, usable: true })),
    directories: [], complete: true, used: names.length, free: 1000, limit: 0, token,
});

const shown = (name: string) => screen.queryAllByText(name).length > 0;

test("a poll asked before a reload and answered after it does not bring the older listing back", async () => {
    mock.timers.enable({ apis: ["setTimeout"] });
    // What the store holds; a poll's answer waits until the test lets it go.
    let names = ["a.iso"];
    let token = 1;
    let release: (() => void) | null = null;
    setSpawnHandler((call: SpawnCall) => {
        const command = call.args[call.args.length - 1];
        const params = JSON.parse(call.input || "{}");
        const answer = (data: unknown) => JSON.stringify({ ok: true, data });
        if (command !== "store.list") return answer(null);
        const now = answer(listing(names, `t${token}`));
        if (!params.since) return now;
        return new Promise<string>(resolve => { release = () => resolve(now); });
    });
    await act(async () => {
        render(<SessionContext.Provider value={{ user: "anna", role: "viewer", rights: [], version: "0", commands: ["store.list"], chat: false }}>
            <StorePage directory="" />
        </SessionContext.Provider>);
    });
    assert.equal(shown("a.iso"), true);

    // The poll asks, and the store changes before it answers.
    names = ["a.iso", "b.iso"];
    token = 2;
    await act(async () => { mock.timers.tick(10_000); });
    assert.equal(release !== null, true, "the poll asked");
    names = ["a.iso", "b.iso", "c.iso"];
    token = 3;
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Refresh" })));
    assert.equal(shown("c.iso"), true);

    await act(async () => { release!(); });
    assert.equal(shown("c.iso"), true, "the reloaded listing stays");
});
