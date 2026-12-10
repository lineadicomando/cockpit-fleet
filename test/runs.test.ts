import { test } from "node:test";
import assert from "node:assert/strict";
import { NO_RUN_FILTERS, readRunFilters, recapSummary, runFilterOptions, runListParams, runSelection, selectionFilters } from "../src/lib/runs.ts";

test("recapSummary puts each host once, the worst of what it did, names in order", () => {
    const summary = recapSummary({
        "pc10": { ok: 3 },
        "pc2": { ok: 2, changed: 1 },
        "srv": { ok: 1, failures: 1 },
        "pc1": { unreachable: 1, failures: 1 },
        "pc3": { ok: 1, changed: 2, failures: 1 },
        "pc4": { ok: 1, skipped: 4 },
    });
    assert.deepEqual(summary, {
        unreachable: ["pc1"],
        failed: ["pc3", "srv"],
        changed: ["pc2"],
        ok: ["pc4", "pc10"],
        rescued: [],
        ignored: [],
    });
    assert.deepEqual(recapSummary({}), { unreachable: [], failed: [], changed: [], ok: [], rescued: [], ignored: [] });
});

test("recapSummary names the hosts a rescue or ignore_errors let pass, also counted as they ended", () => {
    const summary = recapSummary({
        "pc1": { ok: 4, rescued: 1 },
        "pc2": { ok: 3, changed: 1, ignored: 2 },
        "pc3": { ok: 2, rescued: 1, ignored: 1 },
        "pc4": { ok: 1, failures: 1, rescued: 1 },
        "pc5": { ok: 5 },
    });
    assert.deepEqual(summary, {
        unreachable: [],
        failed: ["pc4"],
        changed: ["pc2"],
        ok: ["pc1", "pc3", "pc5"],
        rescued: ["pc1", "pc3"],
        ignored: ["pc2", "pc3"],
    });
});

test("the filters of the runs come from the address, each checked", () => {
    assert.deepEqual(readRunFilters({}), NO_RUN_FILTERS);
    const read = readRunFilters({ outcome: "failed", since: "1700000000", template_id: "t-1", inventory_id: "i-1", host: "pc01", status: "queued", kind: "playbook" });
    // An outcome is a group of statuses: a status beside it is dropped.
    assert.deepEqual(read, { kind: "playbook", status: "", outcome: "failed", since: 1700000000, template_id: "t-1", inventory_id: "i-1", host: "pc01" });
    assert.deepEqual(readRunFilters({ outcome: "lost", since: "-3", status: "Bad Status", template_id: "a/b", inventory_id: "../i", kind: "x".repeat(30) }), NO_RUN_FILTERS);
    assert.equal(readRunFilters({ since: "1.5" }).since, null);
    // An empty value is no time at all, not 1970.
    assert.equal(readRunFilters({ since: "" }).since, null);
    assert.equal(readRunFilters({ since: "0" }).since, null);
});

test("the filters go to the address and to run.list as they are, those not in use left out", () => {
    const filters = { ...NO_RUN_FILTERS, outcome: "failed" as const, since: 1700000000 };
    assert.deepEqual(runFilterOptions(filters), { outcome: "failed", since: "1700000000" });
    assert.deepEqual(runFilterOptions({ since: 1700000000.7 }), { since: "1700000000" });
    assert.deepEqual(runListParams(filters), { outcome: "failed", since: 1700000000 });
    assert.deepEqual(readRunFilters(runFilterOptions(filters)), filters);
    // Successful with warnings: an outcome run.list takes.
    assert.deepEqual(runListParams(readRunFilters({ outcome: "warning" })), { outcome: "warning" });
    assert.deepEqual(runSelection(readRunFilters({ outcome: "warning" })).status, ["@warning"]);
});

test("the filters of the runs go through the bar of filters unchanged", () => {
    const filters = readRunFilters({ outcome: "failed", since: "1700000000", template_id: "t1", inventory_id: "i1", host: "pc01", kind: "playbook" });
    assert.deepEqual(runSelection(filters), { kind: ["playbook"], status: ["@failed"], since: ["1700000000"], template_id: ["t1"], inventory_id: ["i1"], host: ["pc01"] });
    assert.deepEqual(selectionFilters(runSelection(filters)), filters);
    // A status chosen in place of a group, and a filter removed.
    assert.deepEqual(selectionFilters({ ...runSelection(filters), status: ["queued"], host: [] }),
        { ...filters, outcome: "", status: "queued", host: "" });
    // The time removed, or never chosen, stays out of the filters.
    assert.equal(selectionFilters({ ...runSelection(filters), since: [] }).since, null);
    assert.equal(selectionFilters({ status: ["queued"] }).since, null);
});
