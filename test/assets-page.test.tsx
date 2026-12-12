import "./dom.ts";
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import cockpit, { moveTo, setSpawnHandler, type SpawnCall } from "./mocks/cockpit.ts";
import { AssetsPage } from "../src/components/AssetsPage.tsx";
import { SessionContext } from "../src/lib/session.tsx";

afterEach(cleanup);

const last = (args: string[]) => args[args.length - 1] ?? "";

// pc1 lacks two security updates, pc2 one other, srv none; pc3 was never
// asked, and no check that is on looks after it.
const HOSTS = [["pc1", "Windows 11", 3, 2, false], ["pc2", "Windows 11", 1, 0, true], ["srv", "Debian 13", 0, 0, null], ["pc3", "Windows 11", 0, 0, null]]
    .map(([name, os, updates, security, compliant]) => ({
        id: name, name, inventory_id: "i1", inventory: "lab", groups: [], platform: "linux", os, os_id: "", os_version: "", kernel: "",
        arch: "", reachable: true, packages: 0, services: 0, updates, security_updates: security, compliant,
        hardware: name === "pc3" ? {} : { collected_at: 1, updates_at: 1 }, checked: name !== "pc3",
    }));

const HITS = Array.from({ length: 120 }, (_, i) => ({ host_id: `h${i}`, host: `pc${i}`, inventory: "lab", name: "openssl", version: "3", arch: "x86_64" }));

let went: [string[], Record<string, string | string[]>][] = [];

async function page(options: Record<string, string | string[]> = {}, hosts: object[] = HOSTS) {
    window.localStorage.clear();
    went = [];
    cockpit.location.path = ["assets"];
    cockpit.location.options = options;
    cockpit.location.go = (...args: unknown[]) => {
        went.push([args[0] as string[], (args[1] ?? {}) as Record<string, string | string[]>]);
        moveTo(args[0] as string[], (args[1] ?? {}) as Record<string, string | string[]>);
    };
    setSpawnHandler((call: SpawnCall) => {
        const data: Record<string, unknown> = {
            "inventory.list": { inventories: [{ id: "i1", name: "lab" }] },
            "cmdb.list": { hosts },
            "cmdb.packages": { packages: HITS, more: false },
        };
        return JSON.stringify({ ok: true, data: data[last(call.args)] ?? null });
    });
    await act(async () => {
        render(<SessionContext.Provider value={{ user: "anna", role: "viewer", rights: [], version: "0", commands: ["cmdb.list"], chat: false }}>
            <AssetsPage />
        </SessionContext.Provider>);
    });
}

const packageRows = () => within(screen.getByRole("grid", { name: "Packages found" })).getAllByRole("row").slice(1);

const names = () => within(screen.getByRole("grid", { name: "Assets" })).getAllByRole("row").slice(1)
    .map(row => within(row).getAllByRole("button")[0]?.textContent);

test("the Overview's security updates are found again, the filter one of the page's", async () => {
    await page({ checks: "on", updates: "security" });
    assert.deepEqual(names(), ["pc1"]);
    const text = document.body.textContent ?? "";
    assert.equal(text.includes("2 security updates on 1 hosts"), true);
    assert.equal(text.includes("Shown: 1 of 4"), true);
    assert.equal(text.includes("With security updates"), true);
});

test("the hosts no check that is on looks after are told apart", async () => {
    await page({ checks: "off" });
    assert.deepEqual(names(), ["pc3"]);
    assert.equal((document.body.textContent ?? "").includes("None turned on"), true);
});

test("a filter is chosen on the page from what the hosts are, each choice counted", async () => {
    await page();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Updates" })));
    assert.deepEqual(screen.getAllByRole("menuitem").map(item => item.textContent),
        ["With security updates (1)", "Other updates only (1)", "Up to date (1)", "Not collected yet (1)"]);
    await act(async () => fireEvent.click(within(screen.getByRole("menuitem", { name: /Other updates only/ })).getByRole("checkbox")));
    assert.equal(JSON.stringify(went[went.length - 1]), JSON.stringify([["assets"], { updates: "other" }]));
    cleanup();
    // The hosts of every kind of update, as the Overview's card of the hosts links them.
    await page({ updates: "any", system: "Windows 11" });
    assert.deepEqual(names(), ["pc1", "pc2"]);
    assert.equal((document.body.textContent ?? "").includes("4 updates on 2 hosts"), true);
});

test("a long list of assets is drawn a page at a time", async () => {
    const many = Array.from({ length: 120 }, (_, i) => ({ ...HOSTS[2], id: `srv${i}`, name: `srv${String(i).padStart(3, "0")}` }));
    await page({}, many);
    assert.deepEqual([names().length, names()[0], names()[49]], [50, "srv000", "srv049"]);
    await act(async () => fireEvent.click(screen.getAllByRole("button", { name: "Go to the next page" })[0]));
    assert.deepEqual([names().length, names()[0]], [50, "srv050"]);
    await act(async () => fireEvent.change(screen.getByRole("textbox", { name: "Filter hosts" }), { target: { value: "srv1" } }));
    // srv100 to srv119, from the first page again.
    assert.deepEqual([names().length, names()[0]], [20, "srv100"]);
});

test("the packages found are shown a page at a time", async () => {
    await page();
    await act(async () => fireEvent.click(screen.getByRole("tab", { name: "Find a package" })));
    await act(async () => fireEvent.change(screen.getByRole("textbox", { name: "Package" }), { target: { value: "openssl" } }));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Find" })));
    assert.equal(packageRows().length, 50);
    await act(async () => fireEvent.click(screen.getAllByRole("button", { name: "Go to the last page" })[0]));
    assert.equal(packageRows().length, 20);
    // Back from a host's page is the same address: the tab, the search, the page.
    assert.equal(JSON.stringify(cockpit.location.options), JSON.stringify({ tab: "packages", package: "openssl", page: "3" }));
    // A new search, from the first page.
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Find" })));
    assert.equal(packageRows().length, 50);
});

test("the address finds the packages searched for again, on their page", async () => {
    await page({ tab: "packages", package: "openssl", page: "3" });
    assert.deepEqual([packageRows().length, within(packageRows()[0]).getByRole("button").textContent], [20, "pc100"]);
    assert.equal((screen.getByRole("textbox", { name: "Package" }) as HTMLInputElement).value, "openssl");
});

test("a host opened from the list carries its filters and its page, for Back", async () => {
    const many = Array.from({ length: 120 }, (_, i) => ({ ...HOSTS[2], id: `srv${i}`, name: `srv${String(i).padStart(3, "0")}` }));
    await page({ system: "Debian 13" }, many);
    await act(async () => fireEvent.click(screen.getAllByRole("button", { name: "Go to the next page" })[0]));
    assert.equal(names()[0], "srv050");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "srv050" })));
    assert.equal(JSON.stringify(went[went.length - 1]), JSON.stringify([["hosts", "srv50"], { from: "assets?system=Debian+13&page=2" }]));
});
