import "./dom.ts";
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import cockpit, { setSpawnHandler, type SpawnCall } from "./mocks/cockpit.ts";
import { NotificationsPage } from "../src/components/NotificationsPage.tsx";
import { SchedulesPage } from "../src/components/SchedulesPage.tsx";
import { passes } from "../src/lib/filters.ts";
import { matchesRule, ruleFacets } from "../src/lib/notify.ts";
import { matchesSchedule, scheduleFacets, scheduleLast } from "../src/lib/schedule.ts";
import { SessionContext } from "../src/lib/session.tsx";
import type { NotifyRule, Schedule, Session } from "../src/lib/types.ts";

const go = cockpit.location.go;
afterEach(() => {
    cleanup();
    cockpit.location.options = {};
    cockpit.location.go = go;
});

const last = (args: string[]) => args[args.length - 1] ?? "";
const SESSION: Session = { user: "anna", role: "viewer", rights: [], version: "0", commands: [], chat: false };

function schedule(id: string, name: string, extra: Partial<Schedule> = {}): Schedule {
    return {
        id, name, template_id: "t1", workflow_id: null, inventory_id: null, template: "Aggiorna", workflow: "", inventory: "",
        calendar: "*-*-* 02:00:00", timezone: "", enabled: true, limit: "", check: false, diff: false, answers: {},
        overlap: "skip", catch_up: false, priority: 0, random_delay: 0, overrides: {}, next_at: null, last_at: null,
        last_outcome: "", last_error: "", last_run_id: null, last_status: "", created_by: "anna", ...extra,
    } as Schedule;
}

const SCHEDULES = [
    schedule("s1", "notte", { last_at: 1, last_outcome: "launched", last_run_id: "r1", last_status: "failed" }),
    schedule("s2", "postazioni", { template_id: null, workflow_id: "w1", template: "", workflow: "Prepara postazioni", inventory_id: "i1", inventory: "room1" }),
    schedule("s3", "domenica", { enabled: false, last_at: 1, last_outcome: "missed" }),
];

const rule = (id: string, name: string, extra: Partial<NotifyRule> = {}): NotifyRule => ({
    id, name, channel_id: "c1", channel: "telegram", events: ["failed"], scope: "all", scope_id: null, scope_name: "", group: "",
    enabled: true, ...extra,
});

const RULES = [
    rule("n1", "fallimenti"),
    rule("n2", "problemi room", { channel_id: "c2", channel: "posta", events: ["problem", "recovery"], scope: "inventory", scope_name: "room1" }),
    rule("n3", "vecchia", { enabled: false, events: ["succeeded"] }),
];

test("a schedule's last time: its run's outcome, not launched, or never", () => {
    assert.equal(scheduleLast(SCHEDULES[0]), "failed");
    assert.equal(scheduleLast(SCHEDULES[1]), "never");
    assert.equal(scheduleLast(SCHEDULES[2]), "not_launched");
    assert.equal(scheduleLast(schedule("x", "x", { last_at: 1, last_outcome: "launched", last_status: "running" })), "active");
    assert.equal(matchesSchedule(SCHEDULES[1], "prepara room1"), true);
    assert.equal(matchesSchedule(SCHEDULES[0], "02:00 aggiorna"), true);
    assert.deepEqual(SCHEDULES.filter(one => passes(one, scheduleFacets, { inventory: [""], enabled: ["on"] })).map(one => one.id), ["s1"]);
});

test("a rule is found by the words its row shows, and filtered by event", () => {
    const labels = { events: { problem: "A problem", recovery: "Its recovery", failed: "Failed" }, scopes: { all: "Everything", inventory: "Runs and checks of an inventory" } as never };
    assert.equal(matchesRule(RULES[1], "posta recovery room1", labels), true);
    assert.equal(matchesRule(RULES[0], "everything failed", labels), true);
    assert.equal(matchesRule(RULES[0], "room1", labels), false);
    assert.deepEqual(RULES.filter(one => passes(one, ruleFacets, { event: ["problem", "failed"], enabled: ["on"] })).map(one => one.id), ["n1", "n2"]);
});

const channel = (id: string, name: string, kind: string, settings: Record<string, unknown>) => ({
    id, name, kind, settings, language: "en", enabled: true, window: 0, max_per_hour: 0, secret: true, secret_name: `channel-${id}`,
    secret_required: true, pending: 0, failed: 0,
});

let went: Record<string, string | string[]>[] = [];
let asked: Record<string, unknown>[] = [];

async function draw(page: React.ReactElement, options: Record<string, string | string[]> = {}, more = false, session = SESSION) {
    window.localStorage.clear();
    went = [];
    asked = [];
    cockpit.location.options = options;
    cockpit.location.go = (...args: unknown[]) => { went.push((args[1] ?? {}) as Record<string, string | string[]>); };
    setSpawnHandler((call: SpawnCall) => {
        const command = last(call.args);
        if (command === "notification.list") asked.push(JSON.parse(call.input || "{}"));
        const data: Record<string, unknown> = {
            "schedule.list": { schedules: SCHEDULES },
            "template.list": { templates: [] },
            "workflow.list": { workflows: [] },
            "channel.list": { channels: [channel("c1", "telegram", "telegram", { chat_id: "42" }), channel("c2", "posta", "smtp", { recipients: ["a@example.org"] })] },
            "rule.list": { rules: RULES },
            "notification.list": { notifications: [{
                id: 1, channel_id: "c1", channel: "telegram", event: "failed", run_id: null, host_id: null, check_id: null, title: "notte",
                state: "sent", attempts: 1, next_at: 0, error: "", created_at: 1, sent_at: 1,
            }], more },
        };
        return JSON.stringify({ ok: true, data: data[command] ?? null });
    });
    await act(async () => {
        render(<SessionContext.Provider value={session}>{page}</SessionContext.Provider>);
    });
}

const names = (grid: string) => within(screen.getByRole("grid", { name: grid })).getAllByRole("row").slice(1)
    .map(row => row.querySelector("td")?.textContent ?? "");

test("schedules are filtered by the facets of the address and by text", async () => {
    await draw(<SchedulesPage />, { last: ["failed", "not_launched"] });
    assert.deepEqual(names("Schedules"), ["notte", "domenica"]);
    await act(async () => fireEvent.change(screen.getByRole("textbox", { name: "Filter schedules" }), { target: { value: "domenica" } }));
    assert.deepEqual(names("Schedules"), ["domenica"]);
    assert.equal((document.body.textContent ?? "").includes("Shown: 1 of 3"), true);
});

test("the rules' filters leave the notifications' in the address", async () => {
    await draw(<NotificationsPage />, { channel: "c2", outbox_state: "failed" });
    assert.deepEqual(names("Rules"), ["problemi room"]);
    // The notifications sent are filtered by the backend.
    assert.equal(asked.some(params => params.state === "failed" && params.channel_id === undefined), true);
    // The first bar is the rules'.
    await act(async () => fireEvent.click(screen.getAllByRole("button", { name: "Clear all filters" })[0]));
    assert.deepEqual(went, [{ outbox_state: "failed" }]);
});

test("older notifications are asked for 50 at a time", async () => {
    await draw(<NotificationsPage />, { outbox_channel: "c1" }, true);
    assert.equal(asked.some(params => params.channel_id === "c1" && params.limit === 50), true);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Show older notifications" })));
    assert.equal(asked.some(params => params.channel_id === "c1" && params.limit === 100), true);
});

test("a rule may tell about a run with warnings, between failed and with changes", async () => {
    await draw(<NotificationsPage />, {}, false, { ...SESSION, role: "admin", commands: ["rule.create"] });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "New rule" })));
    const offered = within(screen.getByRole("dialog")).getAllByRole("checkbox")
        .map(box => (box as HTMLInputElement).labels?.[0]?.textContent ?? "");
    assert.deepEqual(offered.slice(0, 4), ["Failed", "With warnings", "With changes", "Successful"]);
});
