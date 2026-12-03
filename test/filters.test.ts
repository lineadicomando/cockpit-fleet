import { test } from "node:test";
import assert from "node:assert/strict";
import { anyChosen, facetCounts, foundValues, passes, readSelection, selectionOptions, toggled } from "../src/lib/filters.ts";
import type { Facet } from "../src/lib/filters.ts";

interface Host { name: string; os: string; groups: string[] }
const hosts: Host[] = [
    { name: "a", os: "Debian", groups: ["web", "lab"] },
    { name: "b", os: "Debian", groups: ["db"] },
    { name: "c", os: "Windows", groups: ["lab"] },
];
const facets: Facet<Host>[] = [
    { key: "system", values: host => [host.os] },
    { key: "group", values: host => host.groups },
];

test("a selection is read from the address, one value or several", () => {
    assert.deepEqual(readSelection({ system: "Debian", group: ["web", "lab", "web"], other: "x" }, ["system", "group"]),
        { system: ["Debian"], group: ["web", "lab"] });
    // Nothing but strings, none empty or too long.
    assert.deepEqual(readSelection({ system: 3, group: ["", "x".repeat(300)] }, ["system", "group"]), {});
    assert.deepEqual(selectionOptions({ system: ["Debian"], group: ["web", "lab"], reach: [] }),
        { system: "Debian", group: ["web", "lab"] });
});

test("an item is kept with any value chosen of each facet", () => {
    const names = (selection: Record<string, string[]>) => hosts.filter(host => passes(host, facets, selection)).map(host => host.name);
    assert.deepEqual(names({}), ["a", "b", "c"]);
    assert.deepEqual(names({ group: ["lab", "db"] }), ["a", "b", "c"]);
    assert.deepEqual(names({ group: ["lab"], system: ["Debian"] }), ["a"]);
    assert.deepEqual(names(toggled({ group: ["lab"] }, "group", "lab", false)), ["a", "b", "c"]);
    assert.equal(anyChosen({ group: [] }), false);
});

test("the counts of a facet are what choosing a value would leave", () => {
    const selection = { system: ["Debian"] };
    // Its own choice apart: every system still counted, within the other facets.
    assert.deepEqual([...facetCounts(hosts, facets, selection, "system")], [["Debian", 2], ["Windows", 1]]);
    assert.deepEqual([...facetCounts(hosts, facets, selection, "group")], [["web", 1], ["lab", 1], ["db", 1]]);
    assert.deepEqual(foundValues(hosts, facets[1]), ["lab", "db", "web"]);
});
