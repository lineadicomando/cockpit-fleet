import "./dom.ts";
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { setSpawnHandler, type SpawnCall } from "./mocks/cockpit.ts";
import { HostKeysPage } from "../src/components/HostKeysPage.tsx";
import { SessionContext } from "../src/lib/session.tsx";

afterEach(cleanup);

const last = (args: string[]) => args[args.length - 1] ?? "";

// 120 hosts of an inventory, none with a key trusted yet.
const UNTRUSTED = Array.from({ length: 120 }, (_, i) => ({
    host: `10.0.0.${i + 1}`, inventories: [{ id: "i1", name: "lab", host: `pc${i + 1}` }],
}));

async function page(view?: object) {
    window.localStorage.clear();
    if (view) window.localStorage.setItem("cockpit-fleet.hostkeys.anna", JSON.stringify(view));
    setSpawnHandler((call: SpawnCall) => {
        const data: Record<string, unknown> = { "hostkey.list": { keys: [], untrusted: UNTRUSTED } };
        return JSON.stringify({ ok: true, data: data[last(call.args)] ?? null });
    });
    await act(async () => {
        render(<SessionContext.Provider value={{ user: "anna", role: "admin", rights: [], version: "0", commands: ["hostkey.list", "hostkey.scan"], chat: false }}>
            <HostKeysPage />
        </SessionContext.Provider>);
    });
}

const rows = () => within(screen.getByRole("grid", { name: "Trusted host keys" })).getAllByRole("row").length - 1;
const text = () => document.body.textContent ?? "";

test("a long list of host keys is drawn a page at a time", async () => {
    await page();
    assert.equal(rows(), 50);
    assert.equal(text().includes("10.0.0.50"), true);
    assert.equal(text().includes("10.0.0.51"), false);
    await act(async () => fireEvent.click(screen.getAllByRole("button", { name: "Go to the next page" })[0]));
    assert.equal(text().includes("10.0.0.51"), true);
    assert.equal(text().includes("10.0.0.50"), false);
    // A filter goes back to the first page.
    await act(async () => fireEvent.change(screen.getByRole("textbox", { name: "Filter hosts" }), { target: { value: "10.0.0.1" } }));
    assert.equal(text().includes("10.0.0.1"), true);
    assert.equal(screen.queryAllByRole("button", { name: "Go to the next page" }).length, 0);
});

test("the head selects the page, and a link every host that matches", async () => {
    await page();
    await act(async () => fireEvent.click(screen.getByRole("checkbox", { name: "Select the page" })));
    assert.equal(text().includes("50 hosts selected"), true);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Select all 120 hosts that match" })));
    assert.equal(text().includes("120 hosts selected"), true);
    assert.equal(text().includes("Select all 120 hosts that match"), false);
});

test("a closed inventory is one row of a page", async () => {
    await page({ groupBy: "inventory", open: { "inventory:i1": false } });
    assert.equal(rows(), 1);
    assert.equal(text().includes("120 hosts"), true);
    assert.equal(screen.queryAllByRole("button", { name: "Go to the next page" }).length, 0);
});
