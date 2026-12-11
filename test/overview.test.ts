import { test } from "node:test";
import assert from "node:assert/strict";
import {
    anyDay, controllerTrouble, countTicks, dayTicks, figureLinks, formatRate, onlyState, todo, problemParts, queueTotal, reachParts, readWindow, stateSlices, topSystems, totalOf, tzOffset,
} from "../src/lib/overview.ts";
import type { Overview, ReachCheck } from "../src/lib/overview.ts";
import { readRunFilters } from "../src/lib/runs.ts";

test("the window is one of those offered", () => {
    assert.equal(readWindow("7"), 7);
    assert.equal(readWindow("30"), 30);
    assert.equal(readWindow(null), 14);
    assert.equal(readWindow("90"), 14);
    assert.equal(readWindow("x"), 14);
});

test("the offset is minutes east of UTC", () => {
    const date = new Date();
    assert.equal(tzOffset(date), -date.getTimezoneOffset());
});

test("a rate below one never shows as all", () => {
    assert.equal(formatRate(null, "en"), "–");
    assert.equal(formatRate(1, "en"), "100%");
    assert.equal(formatRate(0.9999, "en"), "99.9%");
    assert.equal(formatRate(0.5, "en"), "50%");
    assert.equal(formatRate(0, "en"), "0%");
});

test("slices go worst first and leave out the empty states", () => {
    const states = { ok: 10, warning: 2, critical: 1, unknown: 0, pending: 3, unreachable: 4 };
    assert.deepEqual(stateSlices(states).map(slice => slice.state), ["critical", "warning", "pending", "ok", "unreachable"]);
    assert.equal(totalOf(states), 20);
    assert.deepEqual(stateSlices({ ok: 0, warning: 0, critical: 0, unknown: 0, pending: 0, unreachable: 0 }), []);
});

test("one state that is all of it is said, not drawn", () => {
    const none = { ok: 0, warning: 0, critical: 0, unknown: 0, pending: 0, unreachable: 0 };
    assert.equal(onlyState({ ...none, unreachable: 340 }), "unreachable");
    assert.equal(onlyState({ ...none, ok: 3, unreachable: 1 }), null);
    assert.equal(onlyState(none), null);
});

test("the parts of the open problems, those to handle first, none empty", () => {
    assert.deepEqual(problemParts({ to_handle: 0, acknowledged: 2, in_maintenance: 0, paused: 1 }),
        [{ part: "acknowledged", count: 2 }, { part: "paused", count: 1 }]);
    assert.deepEqual(problemParts({ to_handle: 1, acknowledged: 0, in_maintenance: 0, paused: 0 }),
        [{ part: "to_handle", count: 1 }]);
});

test("an empty window has nothing to draw", () => {
    const days = [{ start: 0, problems: 0, recoveries: 0 }, { start: 86400, problems: 0, recoveries: 1 }];
    assert.equal(anyDay(days, ["problems", "recoveries"]), true);
    assert.equal(anyDay(days, ["problems"]), false);
});

test("the ticks of the days always include today", () => {
    const starts = (n: number) => Array.from({ length: n }, (_value, index) => index * 86400);
    assert.deepEqual(dayTicks(starts(7)), starts(7));
    const fourteen = dayTicks(starts(14));
    assert.equal(fourteen.length, 7);
    assert.equal(fourteen[fourteen.length - 1], 13 * 86400);
    const thirty = dayTicks(starts(30));
    assert.equal(thirty[thirty.length - 1], 29 * 86400);
    assert.equal(thirty.length, 6);
});

test("systems beyond the first ones are folded, the unknown apart", () => {
    const systems = [
        { name: "Debian 13", hosts: 9 }, { name: "", hosts: 4 }, { name: "AlmaLinux 10", hosts: 3 },
        { name: "Windows 11", hosts: 2 }, { name: "Fedora 44", hosts: 1 },
    ];
    assert.deepEqual(topSystems(systems, 2), [
        { name: "Debian 13", hosts: 9 }, { name: "AlmaLinux 10", hosts: 3 },
        { name: "", hosts: 3, other: true }, { name: "", hosts: 4 },
    ]);
    assert.deepEqual(topSystems(systems.slice(0, 1)), [{ name: "Debian 13", hosts: 9 }]);
});

test("the controller is in trouble when it falls behind or cannot deliver", () => {
    const fine = { damaged: 0, behind: 0, unprepared: 0, notifications: { failed: 0, pending: 5 } };
    assert.equal(controllerTrouble(fine), false);
    assert.equal(controllerTrouble({ ...fine, damaged: 1 }), true);
    assert.equal(controllerTrouble({ ...fine, behind: 1 }), true);
    assert.equal(controllerTrouble({ ...fine, notifications: { failed: 1, pending: 0 } }), true);
});

test("a count axis has whole steps and reaches the highest value", () => {
    assert.deepEqual(countTicks(0), [0, 1]);
    assert.deepEqual(countTicks(1), [0, 1]);
    assert.deepEqual(countTicks(3), [0, 1, 2, 3]);
    assert.deepEqual(countTicks(8), [0, 2, 4, 6, 8]);
    assert.deepEqual(countTicks(9), [0, 3, 6, 9]);
    assert.deepEqual(countTicks(41), [0, 11, 22, 33, 44]);
});

test("each figure leads to the list filtered as overview.get counts it", () => {
    const data = { since: 1700000000.25, runs: { queue: { running: 1, queued: 2, pending_approval: 3 } } } as unknown as Overview;
    const links = figureLinks(data);
    assert.deepEqual(links.failed, { path: ["runs"], options: { outcome: "failed", since: "1700000000" } });
    assert.deepEqual(links.runs.options, { since: "1700000000" });
    assert.deepEqual(links.queue.options, { outcome: "waiting" });
    assert.deepEqual(links.template("t1").options, { outcome: "failed", since: "1700000000", template_id: "t1" });
    assert.deepEqual(readRunFilters(links.host("pc 01").options).host, "pc 01");
    assert.deepEqual(links.problems, { path: ["hosts"], options: { show: "problems", confirmed: "yes" } });
    assert.deepEqual(links.unreachable, { path: ["hosts"], options: { show: "hosts", checks: "on", reach: "unreachable" } });
    assert.deepEqual(links.security, { path: ["assets"], options: { checks: "on", updates: "security" } });
    assert.deepEqual(links.drifted, { path: ["assets"], options: { compliance: "drifted" } });
    // The queue counts what its list shows: runs waiting for approval too.
    assert.equal(queueTotal(data), 6);
});

test("what is to do, the worst first, each leading to what it counts", () => {
    const data = {
        since: 1000,
        problems: { to_handle: 2 },
        controller: { damaged: 0, behind: 0, unprepared: 1, notifications: { failed: 0, pending: 3 } },
        runs: { queue: { running: 1, queued: 0, pending_approval: 1 }, days: [{ start: 1000, failed: 4 }, { start: 87400, failed: 1 }] },
        updates: { security_hosts: 0 },
    } as unknown as Overview;
    const items = todo(data);
    assert.deepEqual(items.map(item => [item.key, item.tone, item.count]), [
        ["problems", "danger", 2], ["unprepared", "danger", 1], ["approval", "warning", 1], ["failed_today", "warning", 1],
    ]);
    assert.deepEqual(items[3].link, { path: ["runs"], options: { outcome: "failed", since: "87400" } });
    assert.deepEqual(items[2].link.options, { status: "pending_approval" });
    // The problems to handle: confirmed, neither acknowledged nor in maintenance.
    assert.deepEqual(items[0].link, { path: ["hosts"], options: { show: "problems", confirmed: "yes", handling: "to_handle" } });
    // A damaged database comes before everything, to the System tab.
    const damaged = todo({ ...data, controller: { ...data.controller, damaged: 1 } });
    assert.deepEqual([damaged[0].key, damaged[0].tone, damaged[0].link.path.join("/")], ["damaged", "danger", "system"]);
    // Nothing to do: an empty list, said in a sentence by the page.
    assert.deepEqual(todo({ ...data, problems: { to_handle: 0 }, controller: { damaged: 0, behind: 0, unprepared: 0, notifications: { failed: 0 } },
        runs: { queue: { pending_approval: 0 }, days: [] } } as unknown as Overview), []);
});

test("each part of a reachability check leads to its hosts in that state", () => {
    const check: ReachCheck = { id: "k1", name: "Classroom 1", inventory: "site", group: "room1", hosts: 9, oldest_at: 1000,
        ok: 4, critical: 1, unreachable: 1, warning: 1, unknown: 1, pending: 0, paused: 1, down_is_problem: false };
    const parts = reachParts(check);
    // None empty; an answer without a result is not known, whatever its state.
    assert.deepEqual(parts.map(item => [item.part, item.count]), [["on", 4], ["off", 2], ["unknown", 2], ["paused", 1]]);
    assert.deepEqual(parts[0].link, { path: ["checks", "k1"], options: { state: "ok" } });
    assert.deepEqual(parts[2].link.options, { state: ["warning", "unknown"] });
    assert.equal(parts.reduce((sum, item) => sum + item.count, 0), check.hosts);
});
