import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { GROUPS, SECTIONS, detailLocation, groupOf, originLocation, runLocation, visibleGroups } from "../src/lib/sections.ts";

test("every section is in exactly one group", () => {
    assert.equal(new Set(SECTIONS).size, SECTIONS.length);
    assert.equal(SECTIONS[0], "overview");
});

test("a group of one section is keyed by it", () => {
    for (const group of GROUPS.filter(item => item.sections.length === 1)) {
        assert.equal(group.key, group.sections[0]);
    }
});

test("every section is drawn by the page", () => {
    const app = readFileSync(new URL("../src/app.tsx", import.meta.url), "utf8");
    for (const section of SECTIONS) {
        assert.ok(app.includes(`section === "${section}"`), section);
    }
});

test("sections a user may not see leave their group, and an empty group goes", () => {
    const groups = visibleGroups(section => section !== "audit" && section !== "chat");
    assert.deepEqual(groups.find(group => group.key === "administration")?.sections, ["system", "notifications"]);
    assert.equal(groups.find(group => group.key === "chat"), undefined);
});

test("a section is found in its group, an unknown one falls back to the first", () => {
    const groups = visibleGroups(() => true);
    assert.equal(groupOf(groups, "workflows").key, "automation");
    assert.equal(groupOf(groups, "hostkeys").key, "nodes");
    assert.equal(groupOf(groups, "nothing").key, "overview");
});

test("the manifest's keywords lead to sections that exist", () => {
    const manifest = JSON.parse(readFileSync(new URL("../src/manifest.json", import.meta.url), "utf8")) as {
        menu: { index: { keywords: { matches: string[]; goto?: string }[] } };
    };
    for (const keyword of manifest.menu.index.keywords) {
        for (const match of keyword.matches) assert.equal(match, match.toLowerCase());
        // Without a leading slash a goto is the hash of the page: #runs.
        if (keyword.goto !== undefined) assert.ok(SECTIONS.includes(keyword.goto), keyword.goto);
    }
});

test("a run's page knows where it was opened from", () => {
    assert.deepEqual(runLocation("r1", ["templates"]), { path: ["runs", "r1"], options: { from: "templates" } });
    assert.deepEqual(runLocation("r1", ["hosts", "h1"]), { path: ["runs", "r1"], options: { from: "hosts/h1" } });
    assert.deepEqual(runLocation("r1", []), { path: ["runs", "r1"], options: { from: "overview" } });
    assert.deepEqual(runLocation("r1", ["runs"]), { path: ["runs", "r1"], options: {} });
    assert.deepEqual(runLocation("r1", ["runs", "r1"]), { path: ["runs", "r1"], options: {} });
    assert.deepEqual(runLocation("r2", ["runs", "r1"]), { path: ["runs", "r2"], options: { from: "runs/r1" } });
});

test("a host's page knows where it was opened from", () => {
    assert.deepEqual(detailLocation("hosts", "h1", ["assets"]), { path: ["hosts", "h1"], options: { from: "assets" } });
    assert.deepEqual(detailLocation("hosts", "h1", ["hosts"]), { path: ["hosts", "h1"], options: {} });
    assert.deepEqual(detailLocation("hosts", "h1", ["runs", "r1"]), { path: ["hosts", "h1"], options: { from: "runs/r1" } });
    assert.deepEqual(originLocation("assets", "hosts"), { path: ["assets"], options: {} });
    assert.equal(originLocation("hosts", "hosts"), null);
    assert.deepEqual(originLocation("runs", "hosts"), { path: ["runs"], options: {} });
});

test("Back finds the page opened from with its filters and its page", () => {
    const opened = detailLocation("hosts", "h1", ["assets"], { inventory: "i1", system: ["Debian 13", "Windows 11"], page: "2" });
    assert.deepEqual(opened, { path: ["hosts", "h1"], options: { from: "assets?inventory=i1&system=Debian+13&system=Windows+11&page=2" } });
    assert.deepEqual(originLocation(opened.options.from, "hosts"),
        { path: ["assets"], options: { inventory: "i1", system: ["Debian 13", "Windows 11"], page: "2" } });
    // Its own list, filtered: Back to it as it was, "All hosts" to all of them.
    const own = detailLocation("hosts", "h1", ["hosts"], { state: "critical" });
    assert.deepEqual(own.options, { from: "hosts?state=critical" });
    assert.deepEqual(originLocation(own.options.from, "hosts"), { path: ["hosts"], options: { state: "critical" } });
    // What a value holds is not taken for the address's own signs.
    assert.deepEqual(originLocation(detailLocation("hosts", "h1", ["assets"], { system: "a&b=c?d/e" }).options.from, "hosts"),
        { path: ["assets"], options: { system: "a&b=c?d/e" } });
});

test("Back goes back twice, and the address grows no further", () => {
    // Assets, filtered, then a host, then a run of the host's.
    const host = detailLocation("hosts", "h1", ["assets"], { inventory: "i1" });
    const run = runLocation("r1", host.path, host.options);
    assert.deepEqual(originLocation(run.options.from), { path: ["hosts", "h1"], options: { from: "assets?inventory=i1" } });
    // On from the run to another host: the run's own origin, not the one under it.
    const other = detailLocation("hosts", "h2", run.path, run.options);
    assert.deepEqual(originLocation(other.options.from, "hosts"), { path: ["runs", "r1"], options: { from: "hosts/h1" } });
    // Too long, without its options.
    const long = detailLocation("hosts", "h1", ["assets"], { system: "x".repeat(3000) });
    assert.deepEqual(long.options, { from: "assets" });
});

test("only a known section is gone back to", () => {
    assert.deepEqual(originLocation("templates")?.path, ["templates"]);
    assert.deepEqual(originLocation("projects/p1/drafts/d1")?.path, ["projects", "p1", "drafts", "d1"]);
    assert.deepEqual(originLocation("runs/r0")?.path, ["runs", "r0"]);
    assert.deepEqual(originLocation("overview")?.path, []);
    assert.equal(originLocation("runs"), null);
    assert.equal(originLocation(undefined), null);
    assert.equal(originLocation(""), null);
    assert.equal(originLocation("elsewhere"), null);
});
