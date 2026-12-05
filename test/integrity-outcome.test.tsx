import "./dom.ts";
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { calls, setSpawnHandler, type SpawnCall } from "./mocks/cockpit.ts";
import { IntegrityOutcome } from "../src/components/SystemPage.tsx";
import { SessionContext } from "../src/lib/session.tsx";
import type { Integrity } from "../src/lib/types.ts";

afterEach(cleanup);

const last = (args: string[]) => args[args.length - 1] ?? "";
const SOUND: Integrity = { checked_at: 1764900000, mode: "quick", sound: true, seconds: 0.6, errors: [], told: false };
const DAMAGED: Integrity = { ...SOUND, mode: "full", sound: false, errors: ["Tree 12 page 12: btreeInitPage() returns error code 11"], told: true };

async function outcome(integrity: Integrity | null, commands: string[], onChecked = () => {}) {
    setSpawnHandler((call: SpawnCall) => JSON.stringify({ ok: true, data: last(call.args) === "system.integrity" ? SOUND : {} }));
    await act(async () => {
        render(<SessionContext.Provider value={{ user: "anna", role: "admin", rights: [], version: "0", commands, chat: false }}>
            <IntegrityOutcome integrity={integrity} onChecked={onChecked} />
        </SessionContext.Provider>);
    });
}

test("a sound database says when and how it was checked", async () => {
    await outcome(SOUND, []);
    assert.equal(screen.queryByText("Sound") !== null, true);
    assert.equal(screen.queryByText(/^quick check of /) !== null, true);
    assert.equal(screen.queryByText("The database is damaged") !== null, false);
    // Not an administrator: no full check.
    assert.equal(screen.queryByRole("button", { name: "Full check" }) === null, true);
});

test("a damaged one shows what SQLite found and the way back", async () => {
    await outcome(DAMAGED, []);
    assert.equal(screen.queryByText("Damaged") !== null, true);
    assert.equal(screen.queryByText("The database is damaged") !== null, true);
    assert.equal(screen.queryByText("Tree 12 page 12: btreeInitPage() returns error code 11") !== null, true);
});

test("before the first check it says when one comes", async () => {
    await outcome(null, []);
    assert.equal(screen.queryByText("Not checked yet: the scheduler checks it once a day") !== null, true);
});

test("an administrator asks for a full check, then the health is read again", async () => {
    let checked = 0;
    await outcome(SOUND, ["system.integrity"], () => { checked += 1; });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Full check" })));
    assert.equal(calls.filter(call => last(call.args) === "system.integrity").length, 1);
    assert.equal(checked, 1);
});
