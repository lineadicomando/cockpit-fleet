import "./dom.ts";
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { act, cleanup, render } from "@testing-library/react";
import cockpit, { setSpawnHandler, type SpawnCall } from "./mocks/cockpit.ts";
import { RunsPage } from "../src/components/RunsPage.tsx";
import { SessionContext } from "../src/lib/session.tsx";

afterEach(cleanup);

const last = (args: string[]) => args[args.length - 1] ?? "";

test("a link of the Overview opens the runs its figure counts, the filters shown with the total", async () => {
    cockpit.location.options = { outcome: "failed", since: "1700000000", template_id: "t1" };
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
        };
        return JSON.stringify({ ok: true, data: data[command] ?? null });
    });
    await act(async () => {
        render(<SessionContext.Provider value={{ user: "anna", role: "viewer", rights: [], version: "0", commands: ["run.list"], chat: false }}>
            <RunsPage />
        </SessionContext.Provider>);
    });
    const params = JSON.parse(asked[0]);
    assert.deepEqual([params.outcome, params.since, params.template_id, params.status], ["failed", 1700000000, "t1", undefined]);
    const text = document.body.textContent ?? "";
    assert.equal(text.includes("Status: Failed or error"), true);
    assert.equal(text.includes("Job template: deploy"), true);
    assert.equal(text.includes("Shown: 1 of 1"), true);
});
