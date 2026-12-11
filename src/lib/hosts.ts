// The lists of hosts of the pages Hosts and Assets: what is typed in the
// filter, the groups by inventory, and the view kept in the browser.

import { byGroupName, groupItems, isOpen, oneOf, readObject, readOpen, readText, withOpen, type Group } from "./listview.ts";
import { worstState } from "./checks.ts";
import type { Facet, Selection } from "./filters.ts";
import type { CheckState, FleetHost, StateName } from "./types.ts";

export type HostGroupBy = "inventory" | "none";
export type HostsShow = "problems" | "hosts" | "grid";

export interface HostListView {
    search: string;
    groupBy: HostGroupBy;
    // Groups opened or closed by hand, by "groupBy:key"; every group starts open.
    open: Record<string, boolean>;
}

export interface HostsView extends HostListView {
    show: HostsShow;
}

export const DEFAULT_HOST_LIST_VIEW: HostListView = { search: "", groupBy: "inventory", open: {} };
export const DEFAULT_HOSTS_VIEW: HostsView = { ...DEFAULT_HOST_LIST_VIEW, show: "problems" };

export function readHostListView(text: string | null): HostListView {
    const raw = readObject(text);
    return {
        search: readText(raw.search),
        groupBy: oneOf(raw.groupBy, ["inventory", "none"], DEFAULT_HOST_LIST_VIEW.groupBy),
        open: readOpen(raw.open),
    };
}

export function readHostsView(text: string | null): HostsView {
    return { ...readHostListView(text), show: oneOf(readObject(text).show, ["problems", "hosts", "grid"], DEFAULT_HOSTS_VIEW.show) };
}

// The words typed, each of which must be found somewhere.
function words(text: string): string[] {
    return text.toLowerCase().split(/\s+/).filter(Boolean);
}

function hostText(host: FleetHost): string[] {
    return [host.name, host.address, host.inventory, ...host.groups, host.os];
}

function every(found: (string | null | undefined)[], text: string): boolean {
    const wanted = words(text);
    if (wanted.length === 0) return true;
    const haystack = found.filter(Boolean).join(" ").toLowerCase();
    return wanted.every(word => haystack.includes(word));
}

// Every word somewhere in the host's name, address, inventory, groups or system.
export function hostMatches(host: FleetHost, text: string): boolean {
    return every(hostText(host), text);
}

// A state matches by its host (as above, when known), its check or what it found.
export function stateMatches(state: CheckState, host: FleetHost | undefined, text: string): boolean {
    return every([...(host ? hostText(host) : [state.host]), state.check, state.summary], text);
}

// One group per inventory, by name; a host in two inventories is a row of each.
export function groupByInventory<T extends { inventory_id: string }>(items: T[], nameOf: (item: T) => string): Group<T>[] {
    return byGroupName(groupItems(items, item => item.inventory_id, nameOf));
}

// The list as it is shown: in groups by inventory, or in one group of key "".
export function hostGroups<T extends { inventory_id: string }>(items: T[], grouped: boolean, nameOf: (item: T) => string): Group<T>[] {
    return grouped ? groupByInventory(items, nameOf) : [{ key: "", name: "", items }];
}

export function isHostGroupOpen(view: HostListView, group: Group<unknown>): boolean {
    return isOpen(view.open, view.groupBy, group.key, true);
}

export function withHostGroupsOpen<V extends HostListView>(view: V, groups: Group<unknown>[], open: boolean): V {
    return { ...view, open: withOpen(view.open, view.groupBy, groups.map(group => group.key), open) };
}

// The facets of the lists of the page Hosts, kept in the address
// (#/hosts?show=hosts&reach=unreachable): the inventory is asked of the
// backend, the others filter what it sent.
export const HOSTS_FACETS = ["inventory", "checks", "reach", "state", "handling", "confirmed", "check", "group", "system"] as const;
// Those of one view alone, left when another view is chosen.
export const FACETS_OF_VIEW: Record<HostsShow, string[]> = {
    problems: ["inventory", "state", "handling", "confirmed", "check", "group", "system"],
    hosts: ["inventory", "checks", "reach", "state", "group", "system"],
    grid: ["inventory", "checks", "reach", "check", "group", "system"],
};

export type Reach = "reachable" | "unreachable" | "unknown";

export function reachOf(host: { reachable: boolean | null }): Reach {
    return host.reachable === true ? "reachable" : host.reachable === false ? "unreachable" : "unknown";
}

// The state a host is listed by: the worst of its checks. One that cannot be
// reached is apart, as the Overview counts it, unless a reachability check
// says that is a problem (its checks counted as unreachable are not).
export function hostState(host: FleetHost): StateName | "pending" | "unreachable" {
    const worst = worstState(host.states);
    if (host.reachable === false) return worst && worst !== "ok" ? worst : "unreachable";
    return worst ?? "pending";
}

// How a problem is in hand, in one part as the Overview counts it.
export type Handling = "to_handle" | "acknowledged" | "in_maintenance" | "paused";

export function handlingOf(state: CheckState): Handling {
    return state.paused ? "paused" : state.in_maintenance ? "in_maintenance" : state.acknowledged ? "acknowledged" : "to_handle";
}

// The state a problem counts as: its hard state once confirmed, as the
// counters have it, else what it found last.
export function problemState(state: CheckState): StateName | "pending" {
    return state.open_problem ? state.hard_state : state.state ?? "pending";
}

// Since when a problem is what it shows: the change of its hard state once
// confirmed; else its last result, as changed_at is of the hard state (ok).
export function problemSince(state: CheckState): number | null {
    return state.open_problem ? state.changed_at ?? state.checked_at : state.checked_at;
}

const system = (host: FleetHost | undefined) => [host?.os ?? ""];

export function hostFacets(checksOf: (host: FleetHost) => string[]): Facet<FleetHost>[] {
    return [
        { key: "reach", values: host => [reachOf(host)] },
        { key: "state", values: host => [hostState(host)] },
        { key: "check", values: checksOf },
        { key: "group", values: host => host.groups },
        { key: "system", values: host => system(host) },
        // Whether some check that is on looks after it, as the Overview counts hosts.
        { key: "checks", values: host => [host.checked ? "on" : "off"] },
    ];
}

export function problemFacets(hostOf: (state: CheckState) => FleetHost | undefined): Facet<CheckState>[] {
    return [
        { key: "state", values: state => [problemState(state)] },
        { key: "handling", values: state => [handlingOf(state)] },
        { key: "confirmed", values: state => [state.open_problem ? "yes" : "no"] },
        { key: "check", values: state => [state.check_id] },
        { key: "group", values: state => hostOf(state)?.groups ?? [] },
        { key: "system", values: state => system(hostOf(state)) },
    ];
}

// The selection of a view: the facets of another left out.
export function selectionOfView(selection: Selection, show: HostsShow): Selection {
    return Object.fromEntries(Object.entries(selection).filter(([key]) => FACETS_OF_VIEW[show].includes(key)));
}
