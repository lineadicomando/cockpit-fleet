import "./dom.ts";
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { act, cleanup, render, screen } from "@testing-library/react";
import { setSpawnHandler, type SpawnCall } from "./mocks/cockpit.ts";
import { RunDetailPage } from "../src/components/RunsPage.tsx";
import { SessionContext } from "../src/lib/session.tsx";

afterEach(cleanup);

const last = (args: string[]) => args[args.length - 1] ?? "";

// Seven hosts failed: five named, the rest counted.
const STATS: Record<string, object> = { "pc-down": { unreachable: 1 }, "srv": { ok: 4, changed: 2 }, "web": { ok: 5 } };
for (let n = 1; n <= 7; n++) STATS[`lab${n}`] = { ok: 1, failures: 1 };

async function page(stats: Record<string, object>) {
    setSpawnHandler((call: SpawnCall) => {
        const data: Record<string, unknown> = {
            "run.get": {
                id: "r1", kind: "playbook", status: "failed", title: "update", created_at: 1_700_000_000,
                started_at: 1_700_000_000, finished_at: 1_700_000_060, created_by: "anna", options: {}, stats,
            },
        };
        return JSON.stringify({ ok: true, data: data[last(call.args)] ?? null });
    });
    await act(async () => {
        render(<SessionContext.Provider value={{ user: "anna", role: "viewer", rights: [], version: "0", commands: ["run.get"], chat: false }}>
            <RunDetailPage id="r1" />
        </SessionContext.Provider>);
    });
}

test("a run's outcome is told in a line under its title, the hosts that went wrong by name", async () => {
    await page(STATS);
    const line = screen.getByRole("group", { name: "Outcome" }).textContent ?? "";
    assert.equal(line, "1 unreachablepc-down7 failedlab1, lab2, lab3, lab4, lab5 and 2 more1 changed1 OK");
});

test("a run with no hosts yet has no outcome line", async () => {
    await page({});
    assert.equal(screen.queryByRole("group", { name: "Outcome" }) !== null, false);
});

// A playbook that carries on without a host passes: the hosts it carried on without are named.
test("the hosts a rescue or ignore_errors let pass are named, and come first after those that failed", async () => {
    await page({ "pc1": { ok: 4 }, "pc2": { ok: 3, rescued: 1 }, "pc3": { ok: 2, ignored: 1 } });
    const line = screen.getByRole("group", { name: "Outcome" }).textContent ?? "";
    assert.equal(line, "1 rescuedpc21 with errors ignoredpc33 OK");
    const rows = screen.getAllByRole("row").map(row => row.textContent ?? "");
    assert.deepEqual(rows.slice(1, 4).map(text => text.slice(0, 3)), ["pc2", "pc3", "pc1"]);
    assert.equal(screen.getAllByRole("columnheader").map(head => head.textContent).join(","),
        "Host,OK,Changed,Failures,Unreachable,Rescued,Ignored,Skipped");
});
