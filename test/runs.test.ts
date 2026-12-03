import { test } from "node:test";
import assert from "node:assert/strict";
import { recapSummary } from "../src/lib/runs.ts";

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
