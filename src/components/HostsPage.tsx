import React, { Suspense, lazy, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
    Button,
    Content,
    DescriptionList,
    DescriptionListDescription,
    DescriptionListGroup,
    DescriptionListTerm,
    EmptyState,
    EmptyStateActions,
    EmptyStateBody,
    EmptyStateFooter,
    Flex,
    FlexItem,
    FormGroup,
    Label,
    TextInput,
    Title,
    ToggleGroup,
    ToggleGroupItem,
    Tooltip,
} from "@patternfly/react-core";
import { ExpandableRowContent, Table, Tbody, Td, Th, Thead, Tr } from "@patternfly/react-table";
import cockpit from "cockpit";
import { bySeverity, detailLines, formatMetric, worstState } from "../lib/checks.ts";
import { call } from "../lib/fleet.ts";
import { formatTime } from "../lib/format.ts";
import { useCockpitLocation, useLoad, usePolling } from "../lib/hooks.ts";
import { originPath } from "../lib/sections.ts";
import { anyChosen, facetCounts, foundValues, passes, readSelection, selectionOptions, type Selection } from "../lib/filters.ts";
import {
    HOSTS_FACETS, hostFacets, hostGroups, hostMatches, isHostGroupOpen, problemFacets, readHostsView, selectionOfView, stateMatches, withHostGroupsOpen,
    type Handling, type HostsShow, type HostsView, type Reach,
} from "../lib/hosts.ts";
import type { CheckCounts, CountName } from "../lib/overview.ts";
import { pageGroups, type Group, type PagedGroup } from "../lib/listview.ts";
import { useCan, useSession } from "../lib/session.tsx";
import { chat } from "../lib/chat-agent.ts";
import type { CheckDef, CheckState, FleetHost, HostDetail, Inventory, StateName } from "../lib/types.ts";
import { HostInventory } from "./AssetsPage.tsx";
import { MaintenanceModal, StateCountLabels, StateLabel, useStateNames } from "./ChecksPage.tsx";
import { FormModal, ListState, PageNav, SectionHeader, StaleAlert, message, openCheck, openHost, When } from "./common.tsx";
import { FilterBar, GroupByChoice, GroupedRows, ListPagination, NothingMatches, usePaging, useStoredView, type FacetMenu } from "./ListView.tsx";
import { Alert, AlertActionCloseButton, ExpandCell, Spinner } from "./pf.tsx";

const POLL = 15_000;

function ChartsMissing() {
    const { t } = useTranslation();
    return <Alert variant="warning" isInline isPlain title={t("The charts could not be loaded: reload the page.")} />;
}

// The charts bring their own library, loaded the first time one is shown. A
// page loaded before an upgrade asks for a chunk that is gone: say so.
export const MetricHistory = lazy(() => import("./charts.tsx").then(
    module => ({ default: module.MetricHistory }),
    () => ({ default: ChartsMissing }),
));

export function Flags({ state }: { state: CheckState }) {
    const { t } = useTranslation();
    return (
        <Flex gap={{ default: "gapXs" }} style={{ display: "inline-flex", marginInlineStart: "0.5rem" }}>
            {state.state_type === "soft" && state.state !== "ok" && (
                <Tooltip content={t("Not confirmed yet: it is checked again before it is told about.")}>
                    <Label isCompact color="grey">{t("attempt {{attempt}} of {{max}}", { attempt: state.attempt, max: state.max_attempts })}</Label>
                </Tooltip>
            )}
            {state.acknowledged && (
                <Tooltip content={state.ack_comment ? `${state.ack_by}: ${state.ack_comment}` : state.ack_by}>
                    <Label isCompact color="blue">{t("Acknowledged")}</Label>
                </Tooltip>
            )}
            {state.in_maintenance && <Label isCompact color="blue">{t("In maintenance")}</Label>}
            {state.paused && (
                <Tooltip content={t("A maintenance window keeps its checks from running until it ends.")}>
                    <Label isCompact color="grey" tabIndex={0}>{t("Checks paused")}</Label>
                </Tooltip>
            )}
            {state.flapping && (
                <Tooltip content={t("It keeps changing: nothing is told about it until it settles.")}>
                    <Label isCompact color="orange">{t("Flapping")}</Label>
                </Tooltip>
            )}
            {state.suppressed && (
                <Tooltip content={t("The host cannot be reached: only its reachability is told about.")}>
                    <Label isCompact color="grey">{t("Host unreachable")}</Label>
                </Tooltip>
            )}
            {state.stale && (
                <Tooltip content={t("It should have been checked again by now: the result may no longer hold. The check cycles are late, cannot start or fail: see System.")}>
                    <Label isCompact color="orange">{t("Not updated")}</Label>
                </Tooltip>
            )}
            {state.running && <Label isCompact color="grey">{t("Being checked")}</Label>}
        </Flex>
    );
}

function AckModal({ state, onClose, onDone }: { state: CheckState; onClose: () => void; onDone: () => void }) {
    const { t } = useTranslation();
    const [comment, setComment] = useState("");
    return (
        <FormModal title={t("Acknowledge {{check}} on {{host}}", { check: state.check, host: state.host })} submitLabel={t("Acknowledge")}
            onSubmit={async () => { await call("state.ack", { host_id: state.host_id, check_id: state.check_id, comment: comment.trim() }); onDone(); onClose(); }}
            onClose={onClose}>
            <Content component="p">{t("Someone is on it: no reminder is sent while the problem lasts. The acknowledgement ends when the check is OK again.")}</Content>
            <FormGroup label={t("Comment")} fieldId="ack-comment">
                <TextInput id="ack-comment" value={comment} onChange={(_e, value) => setComment(value)} placeholder={t("Disk being replaced")} />
            </FormGroup>
        </FormModal>
    );
}

// What can be done about one state: acknowledge it, or check it again now.
export function StateActions({ state, onChanged, onError }: { state: CheckState; onChanged: () => void; onError: (text: string) => void }) {
    const { t } = useTranslation();
    const can = useCan();
    const session = useSession();
    const names = useStateNames();
    const [acking, setAcking] = useState(false);

    async function act(command: string, params: Record<string, unknown>) {
        try {
            await call(command, params);
        } catch (ex) {
            onError(message(ex));
        }
        onChanged();
    }

    const problem = state.hard_state !== "ok";
    // A result that is not ok, soft or confirmed, may be asked about.
    const helped = session.chat && state.state !== null && state.state !== "ok";

    // Prepares the request in the composer of the chat, never sends it. The
    // output of check cycles is read only by those who may read a run's.
    function askForHelp() {
        const values = { state: names[state.state ?? "pending"], check: state.check, host: state.host, summary: state.summary, check_id: state.check_id, host_id: state.host_id };
        const parts = [
            t("Investigate the state {{state}} of the check {{check}} ({{check_id}}) on the host {{host}} ({{host_id}}), which found: {{summary}}", values),
            t("Read the check, its state on every host and the host's recent changes with check_get and host_get."),
            can("run.log") && t("Look at the latest check cycles with run_list of kind check, and search their output for this host with run_log and match."),
            t("Where your profile allows it, look at the node itself with ad-hoc commands that only read (system logs, services, configuration)."),
            t("Say whether it is a real problem or an expected change, find its cause, and propose solutions."),
        ];
        chat.prepare(parts.filter(Boolean).join(" "), "diagnostic");
        cockpit.location.go(["chat"]);
    }

    return (
        <Flex gap={{ default: "gapSm" }} flexWrap={{ default: "nowrap" }}>
            {problem && !state.acknowledged && can("state.ack") && (
                <Button variant="secondary" size="sm" onClick={() => setAcking(true)}>{t("Acknowledge")}</Button>
            )}
            {state.acknowledged && can("state.unack") && (
                <Button variant="link" size="sm" onClick={() => act("state.unack", { host_id: state.host_id, check_id: state.check_id })}>{t("Take back")}</Button>
            )}
            {helped && (
                <Button variant="link" size="sm" onClick={askForHelp}>{t("Assistance")}</Button>
            )}
            {can("check.run") && !state.running && (
                <Button variant="link" size="sm" onClick={() => act("check.run", { id: state.check_id, host_id: state.host_id })}>{t("Check now")}</Button>
            )}
            {acking && <AckModal state={state} onClose={() => setAcking(false)} onDone={onChanged} />}
        </Flex>
    );
}

// When a check ran, is due, changed: how long ago, the date in a tooltip.
export function Since({ seconds }: { seconds: number | null }) {
    return <When seconds={seconds} />;
}

// The checks by hard state, as the Overview's ring counts them, those of
// hosts that cannot be reached apart in grey; a count of problems lists them.
function Counters({ counts, onProblems }: { counts: CheckCounts; onProblems: (state: StateName) => void }) {
    const { t } = useTranslation();
    const names = useStateNames();
    const tiles: [CountName, string][] = [
        ["critical", names.critical], ["unknown", names.unknown], ["warning", names.warning], ["ok", names.ok], ["pending", names.pending],
        ["unreachable", t("Cannot be reached")],
    ];
    return (
        <Flex gap={{ default: "gapLg" }} style={{ marginBlockEnd: "1rem" }} aria-label={t("States")}>
            {tiles.filter(([key]) => key !== "unreachable" || counts.unreachable > 0).map(([key, label]) => {
                const problem = (key === "critical" || key === "unknown" || key === "warning") && counts[key] > 0;
                const tile = (
                    <Flex gap={{ default: "gapSm" }} alignItems={{ default: "alignItemsCenter" }}>
                        <Title headingLevel="h3" size="2xl">{counts[key]}</Title>
                        {key === "unreachable"
                            ? <Label isCompact color="grey">{label}</Label>
                            : <StateLabel state={key === "pending" ? null : key} />}
                    </Flex>
                );
                return (
                    <FlexItem key={key}>
                        {problem
                            ? (
                                <Tooltip content={t("Show the open problems: {{state}}", { state: label })}>
                                    <Button variant="plain" style={{ padding: 0 }} onClick={() => onProblems(key as StateName)}
                                        aria-label={t("Show the open problems: {{state}}", { state: label })}>{tile}</Button>
                                </Tooltip>
                            )
                            : tile}
                        <span className="pf-v6-screen-reader">{label}</span>
                    </FlexItem>
                );
            })}
        </Flex>
    );
}

// How the rows of a list of hosts are grouped, and the view that keeps it.
interface Grouping {
    grouped: boolean;
    view: HostsView;
    onView: (view: HostsView) => void;
}

function groupProps<T>(grouping: Grouping) {
    return {
        grouped: grouping.grouped,
        isOpen: (group: Group<T>) => isHostGroupOpen(grouping.view, group),
        onToggle: (group: Group<T>) => grouping.onView(withHostGroupsOpen(grouping.view, [group], !isHostGroupOpen(grouping.view, group))),
        title: (group: Group<T>) => group.name || group.key,
    };
}

function Problems({ groups, grouping, onChanged, onError }: {
    groups: PagedGroup<CheckState>[];
    grouping: Grouping;
    onChanged: () => void;
    onError: (text: string) => void;
}) {
    const { t } = useTranslation();
    const grouped = grouping.grouped;
    return (
        <Table variant="compact" aria-label={t("Problems")}>
            <Thead>
                <Tr>
                    {grouped && <Th screenReaderText={t("Group")} />}
                    <Th>{t("State")}</Th><Th>{t("Host")}</Th><Th>{t("Which check")}</Th><Th>{t("What it found")}</Th><Th>{t("Since")}</Th><Th screenReaderText={t("Actions")} />
                </Tr>
            </Thead>
            <GroupedRows groups={groups} width={grouped ? 7 : 6} {...groupProps<CheckState>(grouping)}
                count={group => t("checks_failed_count", { count: group.items.length })}
                row={(state, open) => (
                    <Tr key={`${state.host_id}-${state.check_id}`} isHidden={grouped && !open}>
                        {grouped && <Td />}
                        <Td dataLabel={t("State")}><div><StateLabel state={state.state} /><Flags state={state} /></div></Td>
                        <Td dataLabel={t("Host")}>
                            <Button variant="link" isInline className="pf-v6-u-text-nowrap" onClick={() => openHost(state.host_id)}>{state.host}</Button>
                        </Td>
                        <Td dataLabel={t("Which check")}><Button variant="link" isInline className="pf-v6-u-text-nowrap" onClick={() => openCheck(state.check_id)}>{state.check}</Button></Td>
                        <Td dataLabel={t("What it found")}>{state.summary}</Td>
                        <Td dataLabel={t("Since")} modifier="nowrap"><Since seconds={state.changed_at ?? state.checked_at} /></Td>
                        <Td isActionCell><StateActions state={state} onChanged={onChanged} onError={onError} /></Td>
                    </Tr>
                )} />
        </Table>
    );
}

// What the view counts, as the Overview does: the open problems and those not
// confirmed yet, or the hosts; and the hosts that cannot be reached, expected
// (switched off), never problems, with a link to them.
function Summary({ show, states, hosts }: { show: HostsShow; states: CheckState[]; hosts: FleetHost[] }) {
    const { t } = useTranslation();
    const unreachable = hosts.filter(host => host.reachable === false).length;
    const open = states.filter(state => state.open_problem).length;
    const parts = show === "problems"
        ? [t("open_problems_count", { count: open }), states.length > open ? t("not_confirmed_count", { count: states.length - open }) : ""]
        : [t("hosts_count", { count: hosts.length })];
    return (
        <Content component="p" style={{ marginBlockEnd: "1rem" }}>
            {parts.filter(Boolean).join(" · ")}
            {unreachable > 0 && (
                <>
                    {" · "}
                    <span style={{ color: "var(--pf-t--global--text--color--subtle)" }}>{t("unreachable_hosts_count", { count: unreachable })}</span>{" "}
                    <Button variant="link" isInline onClick={() => cockpit.location.go(["hosts"], { show: "hosts", reach: "unreachable" })}>{t("Show them")}</Button>
                </>
            )}
        </Content>
    );
}

// The worst first, then by name.
function bySeverityOfHost(hosts: FleetHost[]): FleetHost[] {
    const rank = (host: FleetHost) => ["ok", "warning", "unknown", "critical"].indexOf(worstState(host.states) ?? "ok");
    return [...hosts].sort((a, b) => rank(b) - rank(a) || a.name.localeCompare(b.name));
}

function HostList({ groups, grouping, many }: { groups: PagedGroup<FleetHost>[]; grouping: Grouping; many: boolean }) {
    const { t } = useTranslation();
    const grouped = grouping.grouped;
    // The inventory is the group's name when grouped by it.
    const inventory = many && !grouped;
    return (
        <Table variant="compact" aria-label={t("Hosts")}>
            <Thead>
                <Tr>
                    {grouped && <Th screenReaderText={t("Group")} />}
                    <Th>{t("Host")}</Th>{inventory && <Th>{t("Inventory")}</Th>}<Th>{t("Groups")}</Th><Th>{t("System")}</Th><Th>{t("Checks")}</Th>
                </Tr>
            </Thead>
            <GroupedRows groups={groups} width={grouped ? 5 : 4 + (inventory ? 1 : 0)} {...groupProps<FleetHost>(grouping)}
                count={group => t("hosts_count", { count: group.items.length })}
                row={(host, open) => (
                    <Tr key={host.id} isHidden={grouped && !open}>
                        {grouped && <Td />}
                        <Td dataLabel={t("Host")}>
                            <div>
                                <Button variant="link" isInline onClick={() => openHost(host.id)}>{host.name}</Button>
                                {host.reachable === false && <Label isCompact color="grey" style={{ marginInlineStart: "0.5rem" }}>{t("Not reachable")}</Label>}
                            </div>
                        </Td>
                        {inventory && <Td dataLabel={t("Inventory")}>{host.inventory}</Td>}
                        <Td dataLabel={t("Groups")}>{host.groups.join(", ")}</Td>
                        <Td dataLabel={t("System")}>{host.os || <Content component="small">{t("Not known yet")}</Content>}</Td>
                        <Td dataLabel={t("Checks")}>
                            {/* Not run, expected: no state of its own (the Overview's grey). */}
                            {host.reachable === false
                                ? <Label isCompact color="grey">{t("checks_not_run_count", { count: Object.values(host.states).reduce((sum, n) => sum + n, 0) })}</Label>
                                : <StateCountLabels counts={host.states} />}
                        </Td>
                    </Tr>
                )} />
        </Table>
    );
}

// Hosts down, checks across: one cell per state.
function Grid({ groups, grouping, states, only }: { groups: PagedGroup<FleetHost>[]; grouping: Grouping; states: CheckState[]; only: string[] }) {
    const { t } = useTranslation();
    const grouped = grouping.grouped;
    const checks = [...new Map(states.map(state => [state.check_id, state.check])).entries()]
        .filter(([id]) => only.length === 0 || only.includes(id)).sort((a, b) => a[1].localeCompare(b[1]));
    const cell = new Map(states.map(state => [`${state.host_id} ${state.check_id}`, state]));
    return (
        <div style={{ overflowX: "auto" }}>
            <Table variant="compact" aria-label={t("Hosts and checks")}>
                <Thead>
                    <Tr>
                        {grouped && <Th screenReaderText={t("Group")} />}
                        <Th>{t("Host")}</Th>{checks.map(([id, name]) => <Th key={id}>{name}</Th>)}
                    </Tr>
                </Thead>
                <GroupedRows groups={groups} width={checks.length + (grouped ? 2 : 1)} {...groupProps<FleetHost>(grouping)}
                    count={group => t("hosts_count", { count: group.items.length })}
                    row={(host, open) => (
                        <Tr key={host.id} isHidden={grouped && !open}>
                            {grouped && <Td />}
                            <Td dataLabel={t("Host")}>
                                <Button variant="link" isInline onClick={() => openHost(host.id)}>{host.name}</Button>
                            </Td>
                            {checks.map(([id, name]) => {
                                const state = cell.get(`${host.id} ${id}`);
                                return (
                                    <Td key={id} dataLabel={name}>
                                        {state && (
                                            <Tooltip content={state.stale ? t("Not updated: {{summary}}", { summary: state.summary }) : state.summary || t("Not checked yet")}>
                                                {/* A stale result is faded: it may no longer hold. */}
                                                <span tabIndex={0} style={state.stale ? { opacity: 0.5 } : undefined}><StateLabel state={state.state} /></span>
                                            </Tooltip>
                                        )}
                                    </Td>
                                );
                            })}
                        </Tr>
                    )} />
            </Table>
        </div>
    );
}

// The grid asks for an inventory first: one button each, with its hosts
// and the checks turned on there.
function PickInventory({ inventories, hosts, checks, onPick }: {
    inventories: Inventory[]; hosts: FleetHost[]; checks: CheckDef[]; onPick: (id: string) => void;
}) {
    const { t } = useTranslation();
    const count = <T extends { inventory_id: string }>(items: T[], id: string) => items.filter(item => item.inventory_id === id).length;
    return (
        <EmptyState titleText={t("Choose an inventory to see its grid")} headingLevel="h3">
            <EmptyStateBody>{t("Each inventory has checks of its own: the grid shows the hosts of one, a column for each of its checks.")}</EmptyStateBody>
            <EmptyStateFooter>
                <EmptyStateActions>
                    {inventories.map(item => (
                        <Button key={item.id} variant="secondary" onClick={() => onPick(item.id)}>
                            {item.name}{" "}
                            <span className="pf-v6-u-text-color-subtle">
                                ({t("hosts_count", { count: count(hosts, item.id) })} · {t("checks_count", { count: count(checks.filter(check => check.enabled), item.id) })})
                            </span>
                        </Button>
                    ))}
                </EmptyStateActions>
            </EmptyStateFooter>
        </EmptyState>
    );
}

export function HostsPage() {
    const { t } = useTranslation();
    const names = useStateNames();
    const [view, setView] = useStoredView("hosts-view", readHostsView);
    // A link that names what to show (#/hosts?show=problems, from the
    // Overview) shows it, whatever view was kept, and with no text filter.
    const location = useCockpitLocation();
    const asked = location.options.show;
    useEffect(() => {
        if (asked === "problems" || asked === "hosts" || asked === "grid") setView({ ...view, show: asked, search: "" });
    }, [asked]); // eslint-disable-line react-hooks/exhaustive-deps
    const show = view.show;
    // The filters are in the address: a link of the Overview is a choice made here.
    const selection = selectionOfView(readSelection(location.options, [...HOSTS_FACETS]), show);
    const choose = (next: Selection, nextShow: HostsShow = show) => cockpit.location.go(["hosts"], selectionOptions(selectionOfView(next, nextShow)));
    const inventoryId = selection.inventory?.[0] ?? "";
    const paging = usePaging("hosts", [show, view.search, selection, view.groupBy]);
    const [error, setError] = useState<string | null>(null);
    const inventories = useLoad(() => call<{ inventories: Inventory[] }>("inventory.list"));
    // The grid is of one inventory: those of several have checks of their
    // own, its columns would be mostly empty, and every state of the fleet
    // thousands. With one inventory alone, that one; until they are known,
    // as if there were several.
    const pickInventory = show === "grid" && !inventoryId && (inventories.data?.inventories.length ?? 2) > 1;
    const data = useLoad(async () => {
        const filter = inventoryId ? { inventory_id: inventoryId } : {};
        const grid = show === "grid" && !pickInventory;
        // Only the grid shows every state: at hundreds of hosts they are thousands.
        const [states, hosts, checks] = await Promise.all([
            call<{ states: CheckState[]; counts: CheckCounts }>("state.list", { ...filter, problems: !grid }),
            call<{ hosts: FleetHost[] }>("host.list", filter),
            pickInventory ? call<{ checks: CheckDef[] }>("check.list") : Promise.resolve({ checks: [] as CheckDef[] }),
        ]);
        return { ...states, hosts: hosts.hosts, checks: checks.checks, every: grid };
    }, [inventoryId, show, pickInventory]);
    usePolling(() => data.reload(), POLL, true);

    const many = (inventories.data?.inventories.length ?? 0) > 1;
    const grouping: Grouping = { grouped: many && view.groupBy === "inventory", view, onView: setView };
    const inventoryNames = new Map((inventories.data?.inventories ?? []).map(item => [item.id, item.name]));
    const setShow = (next: HostsShow) => {
        setView({ ...view, show: next });
        choose(selection, next);
    };
    // A counter of problems: the open problems of that state.
    const openProblems = (state: StateName) => {
        setView({ ...view, show: "problems", search: "" });
        cockpit.location.go(["hosts"], selectionOptions({ ...(inventoryId ? { inventory: [inventoryId] } : {}), state: [state], confirmed: ["yes"] }));
    };

    // What is shown of what was loaded, in groups, and the menus of the filters.
    function lists(loaded: { states: CheckState[]; hosts: FleetHost[] }) {
        const byId = new Map(loaded.hosts.map(host => [host.id, host]));
        const checkNames = new Map(loaded.states.map(state => [state.check_id, state.check]));
        const sorted = (values: string[]) => [...values].sort((a, b) => a.localeCompare(b));
        const menu = (key: string, name: string, values: string[], label: (value: string) => string, counts: Map<string, number>): FacetMenu =>
            ({ key, name, options: values.map(value => ({ value, label: label(value), count: counts.get(value) ?? 0 })) });
        const stateNames: Record<string, string> = { ...names, unreachable: t("Cannot be reached") };
        const inventoryMenu: FacetMenu[] = many
            ? [{
                key: "inventory", name: t("Inventory"), single: true,
                options: (inventories.data?.inventories ?? []).map(item => ({ value: item.id, label: item.name })),
            }]
            : [];
        if (show === "problems") {
            // As state.list has them: none of a host that cannot be reached.
            const all = bySeverity(loaded.states);
            const facets = problemFacets(state => byId.get(state.host_id));
            const counts = (key: string) => facetCounts(all, facets, selection, key);
            const shown = all.filter(state => passes(state, facets, selection) && stateMatches(state, byId.get(state.host_id), view.search));
            const nameOf = (state: CheckState) => byId.get(state.host_id)?.inventory ?? inventoryNames.get(state.inventory_id) ?? "";
            const handling: Record<Handling, string> = {
                to_handle: t("To handle"), acknowledged: t("Acknowledged"), in_maintenance: t("In maintenance"), paused: t("Checks paused"),
            };
            const menus = [
                ...inventoryMenu,
                menu("state", t("State"), ["critical", "unknown", "warning"], value => stateNames[value], counts("state")),
                menu("handling", t("In hand"), ["to_handle", "acknowledged", "in_maintenance", "paused"], value => handling[value as Handling], counts("handling")),
                menu("confirmed", t("Confirmed"), ["yes", "no"], value => value === "yes" ? t("Confirmed") : t("Not confirmed yet"), counts("confirmed")),
                menu("check", t("Which check"), sorted([...checkNames.keys()]).sort((a, b) => (checkNames.get(a) ?? "").localeCompare(checkNames.get(b) ?? "")),
                    value => checkNames.get(value) ?? value, counts("check")),
                menu("group", t("Group"), foundValues(loaded.hosts, { key: "group", values: host => host.groups }), value => value, counts("group")),
                menu("system", t("System"), foundValues(loaded.hosts, { key: "system", values: host => [host.os] }), value => value || t("Not known yet"), counts("system")),
            ];
            return { total: all.length, shown: shown.length, states: hostGroups(shown, grouping.grouped, nameOf), hosts: [], menus };
        }
        // The grid has a row for a host with some check only.
        const checksOf = new Map<string, string[]>();
        for (const state of loaded.states) checksOf.set(state.host_id, [...(checksOf.get(state.host_id) ?? []), state.check_id]);
        const rows = show === "grid" ? loaded.hosts.filter(host => checksOf.has(host.id)) : loaded.hosts;
        const facets = hostFacets(host => checksOf.get(host.id) ?? []);
        const counts = (key: string) => facetCounts(rows, facets, selection, key);
        const shown = bySeverityOfHost(rows.filter(host => passes(host, facets, selection) && hostMatches(host, view.search)));
        const reach: Record<Reach, string> = { reachable: t("Can be reached"), unreachable: t("Cannot be reached"), unknown: t("Not verified yet") };
        const menus = [
            ...inventoryMenu,
            menu("reach", t("Reachability"), ["reachable", "unreachable", "unknown"], value => reach[value as Reach], counts("reach")),
            ...(show === "hosts"
                ? [menu("state", t("State"), ["critical", "unknown", "warning", "ok", "pending", "unreachable"], value => stateNames[value], counts("state"))]
                : [menu("check", t("Which check"), [...checkNames.keys()].sort((a, b) => (checkNames.get(a) ?? "").localeCompare(checkNames.get(b) ?? "")),
                    value => checkNames.get(value) ?? value, counts("check"))]),
            menu("group", t("Group"), foundValues(rows, facets[3]), value => value, counts("group")),
            menu("system", t("System"), foundValues(rows, facets[4]), value => value || t("Not known yet"), counts("system")),
            menu("checks", t("Checks"), ["on", "off"], value => value === "on" ? t("Some turned on") : t("None turned on"), counts("checks")),
        ];
        return { total: rows.length, shown: shown.length, states: [], hosts: hostGroups(shown, grouping.grouped, (host: FleetHost) => host.inventory), menus };
    }

    return (
        <>
            <SectionHeader title={t("Hosts")}>
                <ToggleGroup aria-label={t("View")}>
                    <ToggleGroupItem text={t("Problems")} isSelected={show === "problems"} onChange={() => setShow("problems")} />
                    <ToggleGroupItem text={t("Hosts")} isSelected={show === "hosts"} onChange={() => setShow("hosts")} />
                    <ToggleGroupItem text={t("Grid")} isSelected={show === "grid"} onChange={() => setShow("grid")} />
                </ToggleGroup>
            </SectionHeader>
            {error && <Alert variant="danger" isInline title={error} style={{ marginBottom: "1rem" }} actionClose={<AlertActionCloseButton onClose={() => setError(null)} />} />}
            <ListState loaded={data} isEmpty={loaded => loaded.hosts.length === 0}
                emptyTitle={t("No hosts yet")}
                emptyBody={t("The hosts of an inventory are listed here once it has been read. Configure what to check on them in Checks.")}>
                {loaded => {
                    if (pickInventory) {
                        return (
                            <>
                                <Counters counts={loaded.counts} onProblems={openProblems} />
                                <PickInventory inventories={inventories.data?.inventories ?? []} hosts={loaded.hosts} checks={loaded.checks}
                                    onPick={id => choose({ ...selection, inventory: [id] })} />
                            </>
                        );
                    }
                    // Until the grid's states arrive, those loaded are the problems of the view before.
                    if (show === "grid" && !loaded.every) return <Counters counts={loaded.counts} onProblems={openProblems} />;
                    const shown = lists(loaded);
                    const groups: Group<unknown>[] = show === "problems" ? shown.states : shown.hosts;
                    const allOpen = groups.every(group => isHostGroupOpen(view, group));
                    const nothing = shown.total > 0 && shown.shown === 0;
                    const clearAll = () => { setView({ ...view, search: "" }); choose({}); };
                    // A closed group is one row of a page.
                    const page = <T,>(list: Group<T>[]) =>
                        pageGroups(list, group => !grouping.grouped || isHostGroupOpen(view, group), paging.page, paging.perPage);
                    const states = page(shown.states);
                    const hosts = page(shown.hosts);
                    const paged = show === "problems" ? states : hosts;
                    const pages = (where: "top" | "bottom") => shown.shown > 0 && (
                        <ListPagination id="hosts" rows={paged.rows} page={paged.page} paging={paging} where={where} />
                    );
                    return (
                        <>
                            <Counters counts={loaded.counts} onProblems={openProblems} />
                            {show !== "grid" && <Summary show={show} states={loaded.states} hosts={loaded.hosts} />}
                            {(shown.total > 0 || view.search || anyChosen(selection)) && (
                                <FilterBar search={view.search} onSearch={search => setView({ ...view, search })}
                                    placeholder={t("Name, address, group, system…")} label={t("Filter hosts")}
                                    menus={shown.menus} selection={selection} onSelection={next => choose(next)}
                                    shown={shown.shown} total={shown.total}
                                    end={many && (
                                        <GroupByChoice id="hosts-group-by" value={view.groupBy} onChange={groupBy => setView({ ...view, groupBy })}
                                            options={[["inventory", t("Inventory")], ["none", t("No grouping")]]}
                                            groups={grouping.grouped ? groups.length : 0} allOpen={allOpen}
                                            onToggleAll={() => setView(withHostGroupsOpen(view, groups, !allOpen))} />
                                    )} />
                            )}
                            {nothing && <NothingMatches title={t("No host matches the filters")} onClearAll={clearAll} />}
                            {show === "problems" && shown.total === 0 && (
                                <Alert variant="success" isInline isPlain title={t("No problems: every check is OK, or not checked yet.")} />
                            )}
                            {pages("top")}
                            {show === "problems" && shown.shown > 0 && <Problems groups={states.groups} grouping={grouping} onChanged={data.reload} onError={setError} />}
                            {show === "hosts" && shown.shown > 0 && <HostList groups={hosts.groups} grouping={grouping} many={many} />}
                            {show === "grid" && shown.shown > 0 && <Grid groups={hosts.groups} grouping={grouping} states={loaded.states} only={selection.check ?? []} />}
                            {pages("bottom")}
                        </>
                    );
                }}
            </ListState>
        </>
    );
}

export function Metrics({ state }: { state: CheckState }) {
    const { t } = useTranslation();
    if (state.metrics.length === 0) return <Content component="small">{t("No measures")}</Content>;
    return (
        <Table variant="compact" borders={false} aria-label={t("Measures")}>
            <Thead><Tr><Th>{t("Measure")}</Th><Th>{t("Of")}</Th><Th>{t("Value")}</Th></Tr></Thead>
            <Tbody>
                {state.metrics.map((metric, index) => (
                    <Tr key={index}>
                        <Td><code>{metric.name}</code></Td>
                        <Td>{metric.instance ?? ""}</Td>
                        <Td>{formatMetric(metric)}</Td>
                    </Tr>
                ))}
            </Tbody>
        </Table>
    );
}

// The details of a result: the certificates and their dates, the services and their states, and so on.
export function Details({ state }: { state: CheckState }) {
    const { t } = useTranslation();
    const lines = detailLines(state.details, state.kind);
    if (lines.length === 0) return null;
    return (
        <DescriptionList isHorizontal isCompact aria-label={t("Details")} style={{ marginBlock: "0.5rem" }}>
            {lines.map(line => (
                <DescriptionListGroup key={line.key}>
                    <DescriptionListTerm><code>{line.key}</code></DescriptionListTerm>
                    <DescriptionListDescription>
                        {line.block ? <pre className="fleet-details">{line.text}</pre> : line.text}
                    </DescriptionListDescription>
                </DescriptionListGroup>
            ))}
        </DescriptionList>
    );
}

export function HostDetailPage({ id }: { id: string }) {
    const { t, i18n } = useTranslation();
    const can = useCan();
    const names = useStateNames();
    const host = useLoad(() => call<HostDetail>("host.get", { id }));
    const origin = originPath(useCockpitLocation().options.from, "hosts");
    const refs = useLoad(async () => {
        const [inventories, hosts] = await Promise.all([
            call<{ inventories: Inventory[] }>("inventory.list"),
            call<{ hosts: FleetHost[] }>("host.list"),
        ]);
        return { inventories: inventories.inventories, hosts: hosts.hosts };
    });
    const [expanded, setExpanded] = useState<Set<string>>(new Set());
    const [error, setError] = useState<string | null>(null);
    const [maintaining, setMaintaining] = useState(false);
    usePolling(() => host.reload(), POLL, true);

    if (host.error && !host.data) return <Alert variant="danger" isInline title={host.error.message} />;
    if (!host.data) return null;
    const data = host.data;
    const toggle = (key: string) => setExpanded(current => {
        const next = new Set(current);
        if (next.has(key)) next.delete(key); else next.add(key);
        return next;
    });

    return (
        <>
            <PageNav links={[
                origin && { label: t("Back"), onClick: () => cockpit.location.go(origin) },
                { label: t("All hosts"), onClick: () => cockpit.location.go(["hosts"]) },
            ]} />
            <StaleAlert loaded={host} />
            <SectionHeader title={data.name}>
                {can("maintenance.create") && (
                    <Button variant="secondary" onClick={() => setMaintaining(true)} isDisabled={!refs.data}>{t("Maintenance…")}</Button>
                )}
            </SectionHeader>
            {error && <Alert variant="danger" isInline title={error} style={{ marginBottom: "1rem" }} />}
            {data.in_maintenance && <Alert variant="info" isInline title={t("This host is in maintenance: nothing about it is told until the window ends.")} style={{ marginBottom: "1rem" }} />}
            <Flex direction={{ default: "column" }} gap={{ default: "gapLg" }}>
                <FlexItem>
                    <DescriptionList isHorizontal isCompact columnModifier={{ default: "2Col" }}>
                        <DescriptionListGroup>
                            <DescriptionListTerm>{t("Inventory")}</DescriptionListTerm>
                            <DescriptionListDescription>{data.inventory}</DescriptionListDescription>
                        </DescriptionListGroup>
                        <DescriptionListGroup>
                            <DescriptionListTerm>{t("Address")}</DescriptionListTerm>
                            <DescriptionListDescription>{data.address || data.name}</DescriptionListDescription>
                        </DescriptionListGroup>
                        <DescriptionListGroup>
                            <DescriptionListTerm>{t("Groups")}</DescriptionListTerm>
                            <DescriptionListDescription>{data.groups.join(", ") || "—"}</DescriptionListDescription>
                        </DescriptionListGroup>
                        <DescriptionListGroup>
                            <DescriptionListTerm>{t("Reachable")}</DescriptionListTerm>
                            <DescriptionListDescription>
                                {data.reachable === null ? t("Not known yet") : data.reachable ? t("Yes") : <Label isCompact color="red">{t("No")}</Label>}
                            </DescriptionListDescription>
                        </DescriptionListGroup>
                        <DescriptionListGroup>
                            <DescriptionListTerm>{t("System")}</DescriptionListTerm>
                            <DescriptionListDescription>
                                {data.os || t("Not known yet")}
                                {data.facts.kernel && <Content component="small"> · {data.facts.kernel} {data.facts.arch}</Content>}
                            </DescriptionListDescription>
                        </DescriptionListGroup>
                        <DescriptionListGroup>
                            <DescriptionListTerm>{t("Last seen")}</DescriptionListTerm>
                            <DescriptionListDescription><Since seconds={data.facts_at} /></DescriptionListDescription>
                        </DescriptionListGroup>
                    </DescriptionList>
                </FlexItem>
                <FlexItem>
                    <Title headingLevel="h3" size="md" style={{ marginBlockEnd: "0.5rem" }}>{t("Checks")}</Title>
                    {data.checks.length === 0 ? (
                        <Content component="p">{t("No check applies to this host.")}</Content>
                    ) : (
                        <Table variant="compact" aria-label={t("Checks")}>
                            <Thead>
                                <Tr><Th screenReaderText={t("Details")} /><Th>{t("State")}</Th><Th>{t("Which check")}</Th><Th>{t("What it found")}</Th><Th modifier="nowrap">{t("Checked")}</Th><Th modifier="nowrap">{t("Next")}</Th><Th screenReaderText={t("Actions")} /></Tr>
                            </Thead>
                            {bySeverity(data.checks).map((state, index) => {
                                const key = state.check_id;
                                const open = expanded.has(key);
                                return (
                                    <Tbody key={key} isExpanded={open}>
                                        <Tr>
                                            <ExpandCell isExpanded={open} onToggle={() => toggle(key)} />
                                            <Td dataLabel={t("State")}><StateLabel state={state.state} /><Flags state={state} /></Td>
                                            <Td dataLabel={t("Which check")}><Button variant="link" isInline className="pf-v6-u-text-nowrap" onClick={() => openCheck(state.check_id)}>{state.check}</Button></Td>
                                            <Td dataLabel={t("What it found")}>{state.summary}</Td>
                                            <Td dataLabel={t("Checked")} modifier="nowrap"><Since seconds={state.checked_at} /></Td>
                                            <Td dataLabel={t("Next")} modifier="nowrap"><Since seconds={state.next_at} /></Td>
                                            <Td isActionCell><StateActions state={state} onChanged={host.reload} onError={setError} /></Td>
                                        </Tr>
                                        <Tr isExpanded={open}>
                                            <Td colSpan={7}>
                                                <ExpandableRowContent>
                                                    <Metrics state={state} />
                                                    <Details state={state} />
                                                    {state.hard_state !== (state.state ?? "ok") && (
                                                        <Content component="small">{t("Confirmed state: {{state}}", { state: names[state.hard_state] })}</Content>
                                                    )}
                                                    {open && state.metrics.length > 0 && (
                                                        <Suspense fallback={<Spinner size="md" aria-label={t("Loading")} />}>
                                                            <MetricHistory hostId={id} checkId={state.check_id} version={state.checked_at} />
                                                        </Suspense>
                                                    )}
                                                </ExpandableRowContent>
                                            </Td>
                                        </Tr>
                                    </Tbody>
                                );
                            })}
                        </Table>
                    )}
                </FlexItem>
                <FlexItem>
                    <Title headingLevel="h3" size="md" style={{ marginBlockEnd: "0.5rem" }}>{t("What it is made of")}</Title>
                    <HostInventory hostId={id} />
                </FlexItem>
                <FlexItem>
                    <Title headingLevel="h3" size="md" style={{ marginBlockEnd: "0.5rem" }}>{t("Changes of state")}</Title>
                    {data.changes.length === 0 ? (
                        <Content component="p">{t("No change of state yet.")}</Content>
                    ) : (
                        <Table variant="compact" aria-label={t("Changes of state")}>
                            <Thead><Tr><Th>{t("When")}</Th><Th>{t("Which check")}</Th><Th>{t("State")}</Th><Th>{t("What it found")}</Th></Tr></Thead>
                            <Tbody>
                                {data.changes.map((change, index) => (
                                    <Tr key={index}>
                                        <Td dataLabel={t("When")}>{formatTime(change.ts, i18n.language)}</Td>
                                        <Td dataLabel={t("Which check")}><Button variant="link" isInline className="pf-v6-u-text-nowrap" onClick={() => openCheck(change.check_id)}>{change.check}</Button></Td>
                                        <Td dataLabel={t("State")}>
                                            <StateLabel state={change.state} />
                                            {change.state_type === "soft" && <Label isCompact color="grey" style={{ marginInlineStart: "0.5rem" }}>{t("Not confirmed")}</Label>}
                                        </Td>
                                        <Td dataLabel={t("What it found")}>{change.summary}</Td>
                                    </Tr>
                                ))}
                            </Tbody>
                        </Table>
                    )}
                </FlexItem>
            </Flex>
            {maintaining && refs.data && (
                <MaintenanceModal inventories={refs.data.inventories} hosts={refs.data.hosts} host={data}
                    onClose={() => setMaintaining(false)} onDone={host.reload} />
            )}
        </>
    );
}
