import { test } from "node:test";
import assert from "node:assert/strict";
import { effectiveVariables, moved, parseVariables } from "../src/lib/variables.ts";
import type { VariableSet } from "../src/lib/types.ts";

const set = (id: string, name: string, variables: Record<string, unknown>, secrets: string[] = [], unset: string[] = []): VariableSet =>
    ({
        id, name, description: "", variables, templates: [], inventories: [], updated_at: 0,
        secrets: secrets.map(one => ({ name: one, secret_name: `s-${one}`, set: !unset.includes(one) })),
    });

test("sets apply in order, the template's own last", () => {
    const sets = [set("v1", "office", { domain: "a.example", rooms: 1 }), set("v2", "lab", { rooms: 2, iso: "x" })];
    const got = effectiveVariables(sets, ["v1", "v2"], { iso: "mine" });
    assert.deepEqual(got.map(one => [one.name, one.value, one.from, one.overrides]), [
        ["domain", "a.example", "office", []],
        ["iso", "mine", null, ["lab"]],
        ["rooms", 2, "lab", ["office"]],
    ]);
    // The order chosen decides; a set not found is left out.
    assert.equal(effectiveVariables(sets, ["v2", "v1", "gone"], {}).find(one => one.name === "rooms")?.from, "office");
});

test("the inventory's sets come first, and a secret has no value here", () => {
    const sets = [
        set("v1", "licenses", { seats: 12 }, ["serial", "token", "key"], ["key"]),
        set("v2", "lab", { token: "plain" }),
    ];
    const got = effectiveVariables(sets, ["v2"], {}, ["v1"]);
    assert.deepEqual(got.map(one => [one.name, one.value, one.secret, one.unset, one.from, one.ofInventory, one.overrides]), [
        // A secret never given a value is told apart: a run that takes it stops.
        ["key", undefined, true, true, "licenses", true, []],
        ["seats", 12, false, false, "licenses", true, []],
        ["serial", undefined, true, false, "licenses", true, []],
        // A plain variable of a later set wins over a secret of an earlier one.
        ["token", "plain", false, false, "lab", false, ["licenses"]],
    ]);
});

test("the editor's text is an object or nothing", () => {
    assert.deepEqual(parseVariables("  "), {});
    assert.deepEqual(parseVariables('{"a": 1}'), { a: 1 });
    for (const text of ["[1]", "3", "null", "{", '"x"']) assert.equal(parseVariables(text), null, text);
});

test("an item moves within the list", () => {
    assert.deepEqual(moved(["a", "b", "c"], 0, 1), ["b", "a", "c"]);
    assert.deepEqual(moved(["a", "b", "c"], 2, -1), ["a", "c", "b"]);
    assert.deepEqual(moved(["a", "b"], 0, -1), ["a", "b"]);
});
