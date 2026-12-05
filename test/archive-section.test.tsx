import "./dom.ts";
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { calls, setSpawnHandler, type SpawnCall } from "./mocks/cockpit.ts";
import { ArchiveSection } from "../src/components/ArchiveSection.tsx";
import type { ArchiveList } from "../src/lib/types.ts";

afterEach(cleanup);

const last = (args: string[]) => args[args.length - 1] ?? "";

const LIST: ArchiveList = {
    files: [
        { path: "audit-2025-10.jsonl.gz", table: "audit", month: "2025-10", bytes: 2048, modified: 0 },
        { path: "runs-2025-10.jsonl.gz", table: "runs", month: "2025-10", bytes: 1024, modified: 0 },
    ],
    bytes: 3072,
    days: { audit: 365, state_changes: 365, runs: 0 },
};

async function section(list: ArchiveList) {
    setSpawnHandler((call: SpawnCall) => JSON.stringify({ ok: true, data: last(call.args) === "archive.list" ? list : { deleted: true } }));
    await act(async () => { render(<ArchiveSection />); });
}

test("how much is archived, and how long each table keeps its rows", async () => {
    await section(LIST);
    assert.equal(screen.queryByText("3.0 KiB in 2 files") !== null, true);
    assert.equal(screen.queryByText("Runs: always, never archived · State changes: 365 days · Audit records: 365 days") !== null, true);
    assert.equal(screen.getAllByRole("button", { name: /^Download / }).length, 2);
});

test("the latest month comes first, its tables in a fixed order", async () => {
    await section({ ...LIST, files: [
        { path: "audit-2025-09.jsonl.gz", table: "audit", month: "2025-09", bytes: 1, modified: 0 },
        { path: "audit-2025-10.jsonl.gz", table: "audit", month: "2025-10", bytes: 1, modified: 0 },
        { path: "runs-2025-09.jsonl.gz", table: "runs", month: "2025-09", bytes: 1, modified: 0 },
        { path: "runs-2025-10.jsonl.gz", table: "runs", month: "2025-10", bytes: 1, modified: 0 },
    ] });
    const order = screen.getAllByRole("button", { name: /^Download / }).map(button => button.getAttribute("aria-label")).join(" ");
    assert.equal(order, "Download runs-2025-10.jsonl.gz Download audit-2025-10.jsonl.gz"
        + " Download runs-2025-09.jsonl.gz Download audit-2025-09.jsonl.gz");
});

test("nothing archived yet says so, with no table", async () => {
    await section({ ...LIST, files: [], bytes: 0 });
    assert.equal(screen.queryByText("Nothing yet") !== null, true);
    assert.equal(screen.queryByRole("button", { name: /^Delete / }) === null, true);
});

test("a file is deleted after it is confirmed, by its name", async () => {
    await section(LIST);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Delete runs-2025-10.jsonl.gz" })));
    assert.equal(calls.some(call => last(call.args) === "archive.delete"), false);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Delete" })));
    const deleted = calls.filter(call => last(call.args) === "archive.delete").map(call => JSON.parse(call.input ?? "{}"));
    assert.deepEqual(deleted, [{ path: "runs-2025-10.jsonl.gz" }]);
});
