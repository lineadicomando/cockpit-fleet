import "./dom.ts";
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import cockpit, { setSpawnHandler, type SpawnCall } from "./mocks/cockpit.ts";
import { RunsPage } from "../src/components/RunsPage.tsx";
import { SessionContext } from "../src/lib/session.tsx";

afterEach(cleanup);

const last = (args: string[]) => args[args.length - 1] ?? "";

test("a link of the Overview opens the runs its figure counts, the filters shown with the total", async () => {
    cockpit.location.options = { outcome: "failed", since: "1700000000", template_id: "t1", inventory_id: "i1" };
    const asked: string[] = [];
    setSpawnHandler((call: SpawnCall) => {
        const command = last(call.args);
        if (command === "run.list") asked.push(call.input ?? "");
        const data: Record<string, unknown> = {
            "run.list": {
                runs: [{ id: "r1", kind: "playbook", status: "failed", title: "deploy", created_at: 1_700_000_100, started_at: 1_700_000_100, finished_at: 1_700_000_160, created_by: "anna", options: {}, stats: {} }],
                more: false, total: 1,
            },
            "template.list": { templates: [{ id: "t1", name: "deploy" }] },
            "inventory.list": { inventories: [{ id: "i1", name: "office" }] },
        };
        return JSON.stringify({ ok: true, data: data[command] ?? null });
    });
    await act(async () => {
        render(<SessionContext.Provider value={{ user: "anna", role: "viewer", rights: [], version: "0", commands: ["run.list"], chat: false }}>
            <RunsPage />
        </SessionContext.Provider>);
    });
    const params = JSON.parse(asked[0]);
    assert.deepEqual([params.outcome, params.since, params.template_id, params.inventory_id, params.status], ["failed", 1700000000, "t1", "i1", undefined]);
    const text = document.body.textContent ?? "";
    // Each filter a label under the name of its menu, removed on its own.
    const groups = [...document.querySelectorAll(".pf-v6-c-label-group")].map(element => element.textContent ?? "");
    assert.deepEqual([groups[0], groups[1].startsWith("Since11/14/23"), groups[2], groups[3]], ["StatusFailed or error", true, "Job templatedeploy", "Inventoryoffice"]);
    assert.equal(text.includes("Shown: 1 of 1"), true);
    // The same filters are chosen on the page: another status replaces the group.
    went = [];
    cockpit.location.go = (...args: unknown[]) => { went.push(args[1] as Record<string, string>); };
    await act(async () => fireEvent.click(screen.getByRole("button", { name: /^Status/ })));
    await act(async () => fireEvent.click(screen.getByRole("option", { name: "Queued" })));
    assert.deepEqual(went, [{ status: "queued", since: "1700000000", template_id: "t1", inventory_id: "i1" }]);
});

let went: Record<string, string>[] = [];
