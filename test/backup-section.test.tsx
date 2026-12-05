import "./dom.ts";
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { calls, setSpawnHandler, type SpawnCall } from "./mocks/cockpit.ts";
import { BackupSection, LastBackup } from "../src/components/BackupSection.tsx";
import type { BackupList, BackupOutcome } from "../src/lib/types.ts";

afterEach(cleanup);

const last = (args: string[]) => args[args.length - 1] ?? "";
const MADE: BackupOutcome = { at: 1764900000, ok: true, error: "", path: "cockpit-fleet-20251205-030000.tar.gz", bytes: 2048, seconds: 1.2, told: false };
const LIST: BackupList = {
    files: [
        { path: "cockpit-fleet-20251204-030000.tar.gz", bytes: 1024, modified: 1764813600 },
        { path: "cockpit-fleet-20251205-030000.tar.gz", bytes: 2048, modified: 1764900000 },
    ],
    bytes: 3072, dir: "/var/backups/cockpit-fleet", hour: 3, keep: 7, last: MADE,
};

async function section(now: BackupOutcome = MADE) {
    setSpawnHandler((call: SpawnCall) => JSON.stringify({ ok: true, data: last(call.args) === "backup.now" ? now : LIST }));
    await act(async () => { render(<BackupSection />); });
}

test("when backups are made and where, the latest first", async () => {
    await section();
    assert.equal(screen.queryByText("Every day at 3:00, the last 7 kept in /var/backups/cockpit-fleet") !== null, true);
    const order = screen.getAllByRole("button", { name: /^Download / }).map(button => button.getAttribute("aria-label")).join(" ");
    assert.equal(order, "Download cockpit-fleet-20251205-030000.tar.gz Download cockpit-fleet-20251204-030000.tar.gz");
});

test("a backup made now, and one that fails says why", async () => {
    await section({ ...MADE, ok: false, error: "No space left on device" });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Back up now" })));
    assert.equal(calls.filter(call => last(call.args) === "backup.now").length, 1);
    assert.equal(screen.queryByText("The backup failed") !== null, true);
    assert.equal(screen.queryAllByText("No space left on device").length > 0, true);
});

test("the health says when the last was made, why it failed, or that none is made", async () => {
    render(<LastBackup last={MADE} kept={7} />);
    assert.equal(screen.queryByText("Made") !== null, true);
    cleanup();
    render(<LastBackup last={{ ...MADE, ok: false, error: "disk full" }} kept={7} />);
    assert.equal(screen.queryByText("Not made") !== null && screen.queryByText("disk full") !== null, true);
    cleanup();
    render(<LastBackup last={null} kept={0} />);
    assert.equal(screen.queryByText("Turned off ([backup] keep = 0)") !== null, true);
});
