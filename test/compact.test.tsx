import "./dom.ts";
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { calls, setSpawnHandler, type SpawnCall } from "./mocks/cockpit.ts";
import { Compact } from "../src/components/SystemPage.tsx";
import { SessionContext } from "../src/lib/session.tsx";
import type { Health } from "../src/lib/types.ts";

afterEach(cleanup);

const last = (args: string[]) => args[args.length - 1] ?? "";
const DATABASE: Health["database"] = {
    bytes: 2 * 2 ** 30, free_bytes: 2 ** 30, wal_bytes: 0, incremental: false, integrity: null, backup: null, backups_kept: 7,
};

async function compact(commands: string[]) {
    let done = 0;
    setSpawnHandler((call: SpawnCall) => JSON.stringify({ ok: true, data: last(call.args) === "system.vacuum" ? { before: 2 * 2 ** 30, after: 2 ** 30, seconds: 6.2 } : {} }));
    await act(async () => {
        render(<SessionContext.Provider value={{ user: "anna", role: "admin", rights: [], version: "0", commands, chat: false }}>
            <Compact database={DATABASE} onDone={() => { done += 1; }} />
        </SessionContext.Provider>);
    });
    return () => done;
}

test("not offered to who may not", async () => {
    await compact([]);
    assert.equal(screen.queryByRole("button", { name: "Compact" }) === null, true);
});

test("asked first, with what it gives back and how long it holds the controller", async () => {
    const done = await compact(["system.vacuum"]);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Compact" })));
    assert.equal(calls.some(call => last(call.args) === "system.vacuum"), false);
    assert.equal(screen.queryByText(/giving back 1\.0 GiB/) !== null, true);
    assert.equal(screen.queryByText(/For about 6 s/) !== null, true);
    const buttons = screen.getAllByRole("button", { name: "Compact" });
    await act(async () => fireEvent.click(buttons[buttons.length - 1]));
    assert.equal(calls.filter(call => last(call.args) === "system.vacuum").length, 1);
    assert.equal(done(), 1);
    assert.equal(screen.queryByText(/^Compacted: 2\.0 GiB to 1\.0 GiB/) !== null, true);
});
