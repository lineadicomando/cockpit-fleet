import "./dom.ts";
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import cockpit, { calls, setSpawnHandler, type SpawnCall } from "./mocks/cockpit.ts";
import { NetworkPage, ProbeModal } from "../src/components/NetworkPage.tsx";
import { SessionContext } from "../src/lib/session.tsx";

afterEach(cleanup);

const last = (args: string[]) => args[args.length - 1] ?? "";
const scan = (id: string, subnet: string, status: string) => ({
    id, kind: "netscan", status, title: subnet, created_by: "anna", created_at: 1_700_000_000, started_at: 1_700_000_000,
    options: { subnet, hosts: 1 },
});

const READ = ["run.list", "netscan.result"];
const DELETE = [...READ, "netscan.delete"];

// An ended scan, and one under way unless it is a page of results.
async function page(commands: string[], id?: string, refused = false) {
    window.localStorage.clear();
    const ended = scan("r1", "192.168.1.0/24", "successful");
    let runs = [scan("r2", "192.168.2.0/24", "running"), ended];
    setSpawnHandler((call: SpawnCall) => {
        const command = last(call.args);
        if (command === "netscan.delete") {
            if (refused) return JSON.stringify({ ok: false, error: { code: "conflict", message: "not now" } });
            runs = runs.filter(run => run.id !== "r1");
        }
        const data: Record<string, unknown> = {
            "run.list": { runs, more: false },
            "netscan.result": { run: ended, done: true, hosts: [], subnet: "192.168.1.0/24", on_link: true },
            "netscan.delete": {},
        };
        return JSON.stringify({ ok: true, data: data[command] ?? null });
    });
    await act(async () => {
        render(<SessionContext.Provider value={{ user: "anna", role: "admin", rights: [], version: "0", commands, chat: false }}>
            <NetworkPage id={id} />
        </SessionContext.Provider>);
    });
}

const row = (subnet: string) => screen.getAllByRole("row").filter(line => within(line).queryByText(subnet))[0];
const deleted = () => calls.filter(call => last(call.args) === "netscan.delete").map(call => call.input);

async function menu(subnet: string) {
    await act(async () => fireEvent.click(within(row(subnet)).getByRole("button", { name: "Actions" })));
    return screen.getByRole("menuitem", { name: "Delete" });
}

async function confirm() {
    await act(async () => fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Delete" })));
}

test("an ended scan is deleted from the list, once confirmed", async () => {
    calls.length = 0;
    await page(DELETE);
    const item = await menu("192.168.1.0/24");
    await act(async () => fireEvent.click(item));
    assert.equal(deleted().length, 0);
    await confirm();
    assert.deepEqual(deleted().map(input => JSON.parse(String(input)).id), ["r1"]);
    assert.equal(screen.queryByRole("dialog") !== null, false);
    assert.equal(screen.queryByText("192.168.1.0/24") !== null, false);
    assert.equal(screen.queryByText("192.168.2.0/24") !== null, true);
});

test("a scan under way cannot be deleted", async () => {
    await page(DELETE);
    const item = await menu("192.168.2.0/24");
    assert.equal(item.hasAttribute("disabled") || item.getAttribute("aria-disabled") === "true", true);
});

test("who may not delete scans is not offered to", async () => {
    await page(READ);
    assert.equal(screen.queryAllByRole("button", { name: "Actions" }).length, 0);
    cleanup();
    await page(READ, "r1");
    assert.equal(screen.queryAllByRole("button", { name: "Delete" }).length, 0);
});

test("a scan is deleted from its page, which goes back to the list; a refusal is shown", async (context) => {
    const went: unknown[] = [];
    context.mock.method(cockpit.location, "go", (path: unknown) => { went.push(path); });
    await page(DELETE, "r1", true);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Delete" })));
    await confirm();
    assert.equal(within(screen.getByRole("dialog")).queryByText(/not now/) !== null, true);
    assert.equal(went.length, 0);
    cleanup();
    await page(DELETE, "r1");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Delete" })));
    await confirm();
    assert.deepEqual(went, [["network"]]);
});

test("the hosts a scan found are shown a page at a time; the head chooses the page, a link all of them", async () => {
    const found = Array.from({ length: 120 }, (_, i) => ({
        address: `192.168.1.${i + 1}`, mac: "", mac_source: "", dns_name: "", netbios_name: "", workgroup: "", ports: [], seen: ["icmp"], known: [], self: false,
    }));
    window.localStorage.clear();
    const ended = scan("r1", "192.168.1.0/24", "successful");
    setSpawnHandler((call: SpawnCall) => JSON.stringify({
        ok: true, data: last(call.args) === "netscan.result" ? { run: ended, done: true, hosts: found, subnet: "192.168.1.0/24", on_link: true } : null,
    }));
    await act(async () => {
        render(<SessionContext.Provider value={{ user: "anna", role: "admin", rights: [], version: "0", commands: READ, chat: false }}>
            <NetworkPage id="r1" />
        </SessionContext.Provider>);
    });
    const rows = () => within(screen.getByRole("grid", { name: "Hosts found" })).getAllByRole("row").length - 1;
    assert.equal(rows(), 50);
    const text = () => document.body.textContent ?? "";
    await act(async () => fireEvent.click(screen.getByRole("checkbox", { name: "Select the page" })));
    assert.equal(text().includes("50 hosts chosen"), true);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Select all 120 hosts that match" })));
    assert.equal(text().includes("120 hosts chosen"), true);
    await act(async () => fireEvent.click(screen.getAllByRole("button", { name: "Go to the last page" })[0]));
    assert.equal(rows(), 20);
});

test("the hosts of an inventory probed are shown a page at a time", async () => {
    const hosts = Array.from({ length: 120 }, (_, i) => ({
        name: `pc${i}`, target: `pc${i}`, address: `10.0.0.${i}`, connection_port: 22, seen: [], ports: [], mac: "", dns_name: "",
        netbios_name: "", on_link: true, self: false, cmdb: null, mac_of: [], findings: [],
    }));
    window.localStorage.clear();
    setSpawnHandler(() => JSON.stringify({ ok: true, data: { inventory: { id: "i1", name: "lab" }, parsed_at: null, icmp: true, ports: [22], hosts } }));
    await act(async () => {
        render(<ProbeModal inventory={{ id: "i1", name: "lab" } as Parameters<typeof ProbeModal>[0]["inventory"]} onClose={() => {}} />);
    });
    const rows = () => within(screen.getByRole("grid", { name: "Hosts probed" })).getAllByRole("row").length - 1;
    assert.equal(rows(), 50);
    await act(async () => fireEvent.click(screen.getAllByRole("button", { name: "Go to the last page" })[0]));
    assert.equal(rows(), 20);
});
