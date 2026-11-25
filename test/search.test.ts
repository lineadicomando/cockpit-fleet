import { test } from "node:test";
import assert from "node:assert/strict";
import { flatOptions, fold, searchGroups } from "../src/lib/search.ts";

const groups = [
    { label: "site_north", options: [
        { id: "a", label: "site_north-ping", description: "office · ping.yaml" },
        { id: "b", label: "site_north-wu-run", description: "office · updates.yaml" },
    ] },
    { label: "site_south", options: [
        { id: "c", label: "site_south-wu-run", description: "office · updates.yaml" },
        { id: "d", label: "Riavvio", keywords: ["perché"] },
    ] },
];

const ids = (found: ReturnType<typeof searchGroups>) => flatOptions(found.groups).map(option => option.id);

test("nothing typed offers everything", () => {
    assert.deepEqual(ids(searchGroups(groups, "  ", 100)), ["a", "b", "c", "d"]);
});

test("every word typed must be found, in any order and anywhere", () => {
    assert.deepEqual(ids(searchGroups(groups, "wu", 100)), ["b", "c"]);
    // One word in the group's label, one in the option's.
    assert.deepEqual(ids(searchGroups(groups, "south wu", 100)), ["c"]);
    assert.deepEqual(ids(searchGroups(groups, "run NORTH", 100)), ["b"]);
    // In the description.
    assert.deepEqual(ids(searchGroups(groups, "updates.yaml", 100)), ["b", "c"]);
    assert.deepEqual(ids(searchGroups(groups, "nowhere", 100)), []);
});

test("case and accents do not count, keywords are searched", () => {
    assert.equal(fold("Perché RIAVVIO"), "perche riavvio");
    assert.deepEqual(ids(searchGroups(groups, "PERCHE", 100)), ["d"]);
    assert.deepEqual(ids(searchGroups(groups, "riavvìo", 100)), ["d"]);
});

test("groups with nothing that matches are left out, and the rest beyond the limit counted", () => {
    const found = searchGroups(groups, "wu", 100);
    assert.deepEqual(found.groups.map(group => group.label), ["site_north", "site_south"]);
    const limited = searchGroups(groups, "", 3);
    assert.deepEqual(ids(limited), ["a", "b", "c"]);
    assert.equal(limited.more, 1);
    assert.deepEqual(limited.groups.map(group => group.label), ["site_north", "site_south"]);
    assert.equal(searchGroups(groups, "", 2).groups.length, 1);
});
