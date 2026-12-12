import React, { Suspense, useState } from "react";
import { useTranslation } from "react-i18next";
import {
    Button,
    Content,
    DescriptionList,
    DescriptionListDescription,
    DescriptionListGroup,
    DescriptionListTerm,
    Flex,
    FlexItem,
    Label,
    Title,
} from "@patternfly/react-core";
import { ExpandableRowContent, Table, Tbody, Td, Th, Thead, Tr } from "@patternfly/react-table";
import cockpit from "cockpit";
import { bySeverity, formatInterval, shownState } from "../lib/checks.ts";
import { facetCounts, passes, readSelection, selectionOptions } from "../lib/filters.ts";
import type { Facet, Selection } from "../lib/filters.ts";
import { call } from "../lib/fleet.ts";
import { formatDuration, formatTime } from "../lib/format.ts";
import { useCockpitLocation, useLoad, usePolling } from "../lib/hooks.ts";
import { originLocation } from "../lib/sections.ts";
import { useCan } from "../lib/session.tsx";
import type { CheckDetail, CheckState, Run } from "../lib/types.ts";
import { DisableChecksModal, StaleLabel, StateCountLabels, StateLabel, useKindNames, useStateNames } from "./ChecksPage.tsx";
import { Details, Flags, MetricHistory, Metrics, Since, StateActions } from "./HostsPage.tsx";
import { ListState, PageNav, RunStatusLabel, SectionHeader, StaleAlert, announceRun, isActiveRun, message, openHost, openRun, When } from "./common.tsx";
import { FilterBar, usePaged } from "./ListView.tsx";
import { Alert, ExpandCell, Spinner } from "./pf.tsx";

const POLL = 15_000;
// While a cycle holds the check, its end is followed closely.
const CYCLE_POLL = 3_000;
// Past this many hosts, a filter by name.
const MANY_HOSTS = 10;
// The facet State of its hosts, in the address (the Overview links each
// part of a reachability check to it): a host whose checks are paused is
// under "paused" alone, its state being old; one that cannot be reached and
// may be off under "unreachable".
const STATES = ["critical", "warning", "unknown", "pending", "ok", "unreachable", "paused"] as const;
const FACETS: Facet<CheckState>[] = [{ key: "state", values: state => [state.paused ? "paused" : shownState(state) ?? "pending"] }];

// A check, from its row on the page of the checks: its state on each host, its
// recent cycles and the changes of state on its hosts, each opening what it names.
export function CheckDetailPage({ id }: { id: string }) {
    const { t, i18n } = useTranslation();
    const can = useCan();
    const names = useStateNames();
    const kindNames = useKindNames();
    const check = useLoad(() => call<CheckDetail>("check.get", { id }));
    const cycles = useLoad(() => call<{ runs: Run[] }>("run.list", { check_id: id, limit: 50 }));
    const location = useCockpitLocation();
    const origin = originLocation(location.options.from, "checks");
    const selection = readSelection(location.options, ["state"]);
    const choose = (next: Selection) => {
        const { state: _state, ...others } = location.options;
        cockpit.location.go(location.path, { ...others, ...selectionOptions(next) } as Record<string, string | string[]>);
    };
    const [expanded, setExpanded] = useState<Set<string>>(new Set());
    const [search, setSearch] = useState("");
    const [error, setError] = useState<string | null>(null);
    const [disabling, setDisabling] = useState(false);
    const cycling = !!check.data && (check.data.checking || (!!check.data.last_cycle && isActiveRun(check.data.last_cycle.status)));
    const reload = () => { check.reload(); cycles.reload(); };
    usePolling(reload, cycling ? CYCLE_POLL : POLL, true);
    const wanted = search.trim().toLowerCase();
    const hosts = bySeverity([...(check.data?.hosts ?? [])].sort((a, b) => a.host.localeCompare(b.host, undefined, { numeric: true })), shownState)
        .filter(state => (!wanted || state.host.toLowerCase().includes(wanted)) && passes(state, FACETS, selection));
    const paged = usePaged("check-hosts", hosts, `${wanted}/${(selection.state ?? []).join()}`, "page");
    const stateCounts = facetCounts(check.data?.hosts ?? [], FACETS, selection, "state");
    const stateNames: Record<string, string> = { ...names, paused: t("Checks paused") };

    if (check.error && !check.data) return <Alert variant="danger" isInline title={check.error.message} />;
    if (!check.data) return null;
    const data = check.data;
    const toggle = (key: string) => setExpanded(current => {
        const next = new Set(current);
        if (next.has(key)) next.delete(key); else next.add(key);
        return next;
    });

    async function runNow() {
        setError(null);
        try {
            const queued = await call<{ runs: string[]; cycles: string[] }>("check.run", { id });
            queued.cycles.forEach(cycle => announceRun(cycle, data.name));
        } catch (ex) {
            setError(message(ex));
        }
        reload();
    }

    async function turnOn() {
        setError(null);
        try {
            await call("check.enable", { ids: [id] });
        } catch (ex) {
            setError(message(ex));
        }
        reload();
    }

    const off = [
        data.resume_at ? t("Turns on again: {{when}}", { when: formatTime(data.resume_at, i18n.language) }) : "",
        data.disabled_by ? t("Turned off by {{user}}: {{when}}", { user: data.disabled_by, when: formatTime(data.disabled_at, i18n.language) }) : "",
        data.disabled_note,
    ].filter(Boolean).join(" · ");

    return (
        <>
            <PageNav links={[
                origin && { label: t("Back"), onClick: () => cockpit.location.go(origin.path, origin.options) },
                { label: t("All checks"), onClick: () => cockpit.location.go(["checks"]) },
            ]} />
            <StaleAlert loaded={check} />
            <SectionHeader title={data.name}>
                {can("check.run") && data.enabled && <Button variant="secondary" onClick={runNow}>{t("Check now")}</Button>}
                {can("check.disable") && (data.enabled
                    ? <Button variant="secondary" onClick={() => setDisabling(true)}>{t("Turn off")}</Button>
                    : <Button variant="secondary" onClick={turnOn}>{t("Turn on")}</Button>)}
            </SectionHeader>
            {error && <Alert variant="danger" isInline title={error} style={{ marginBottom: "1rem" }} />}
            {!data.enabled && (
                <Alert variant="info" isInline title={t("This check is not enabled: its hosts are not checked, and their states are not shown.")} style={{ marginBottom: "1rem" }}>
                    {off}
                </Alert>
            )}
            {disabling && <DisableChecksModal checks={[data]} onClose={() => setDisabling(false)} onDone={reload} />}
            <Flex direction={{ default: "column" }} gap={{ default: "gapLg" }}>
                <FlexItem>
                    <DescriptionList isHorizontal isCompact columnModifier={{ default: "2Col" }}>
                        <DescriptionListGroup>
                            <DescriptionListTerm>{t("What")}</DescriptionListTerm>
                            <DescriptionListDescription>
                                {kindNames[data.kind] ?? data.kind}
                                {data.playbook && <Content component="small"> · <code>{data.playbook}</code></Content>}
                            </DescriptionListDescription>
                        </DescriptionListGroup>
                        <DescriptionListGroup>
                            <DescriptionListTerm>{t("Hosts")}</DescriptionListTerm>
                            <DescriptionListDescription>
                                {data.group === "all" ? data.inventory : `${data.inventory} / ${data.group}`}
                            </DescriptionListDescription>
                        </DescriptionListGroup>
                        <DescriptionListGroup>
                            <DescriptionListTerm>{t("Every")}</DescriptionListTerm>
                            <DescriptionListDescription>{formatInterval(data.interval)}</DescriptionListDescription>
                        </DescriptionListGroup>
                        <DescriptionListGroup>
                            <DescriptionListTerm>{t("A problem is confirmed")}</DescriptionListTerm>
                            <DescriptionListDescription>
                                {data.max_attempts > 1
                                    ? t("after {{attempts}} attempts, one every {{retry}}", { attempts: data.max_attempts, retry: formatInterval(data.retry_interval) })
                                    : t("at once")}
                            </DescriptionListDescription>
                        </DescriptionListGroup>
                        <DescriptionListGroup>
                            <DescriptionListTerm>{t("States")}</DescriptionListTerm>
                            <DescriptionListDescription>
                                <StateCountLabels counts={data.states} />
                                {data.stale > 0 && <StaleLabel count={data.stale} />}
                            </DescriptionListDescription>
                        </DescriptionListGroup>
                        <DescriptionListGroup>
                            <DescriptionListTerm>{t("Last cycle")}</DescriptionListTerm>
                            <DescriptionListDescription>
                                {data.last_cycle ? (
                                    <Button variant="link" isInline onClick={() => openRun(data.last_cycle!.id)}>
                                        <RunStatusLabel status={data.last_cycle.status} /> <When inline seconds={data.last_cycle.started_at ?? data.last_cycle.created_at} />
                                    </Button>
                                ) : t("None yet")}
                                {data.checking && <Label isCompact color="blue" style={{ marginInlineStart: "0.5rem" }}>{t("Checking")}</Label>}
                            </DescriptionListDescription>
                        </DescriptionListGroup>
                    </DescriptionList>
                </FlexItem>
                <FlexItem>
                    <Flex justifyContent={{ default: "justifyContentSpaceBetween" }} alignItems={{ default: "alignItemsCenter" }} style={{ marginBlockEnd: "0.5rem" }}>
                        <Title headingLevel="h3" size="md">{t("On its hosts")}</Title>
                        {paged.pages("top")}
                    </Flex>
                    {data.hosts.length > 0 && (
                        <FilterBar search={search} onSearch={data.hosts.length > MANY_HOSTS ? setSearch : undefined}
                            label={t("Filter hosts")} placeholder={t("Host")}
                            menus={[{ key: "state", name: t("State"), options: STATES.map(value => ({ value, label: stateNames[value], count: stateCounts.get(value) ?? 0 })) }]}
                            selection={selection} onSelection={choose} shown={hosts.length} total={data.hosts.length} />
                    )}
                    {data.hosts.length === 0 ? (
                        <Content component="p">{data.enabled ? t("No host of its inventory is in its group yet.") : t("Not enabled: no host is checked.")}</Content>
                    ) : hosts.length === 0 ? (
                        <Content component="p">{t("No host matches the filter.")}</Content>
                    ) : (
                        <Table variant="compact" aria-label={t("On its hosts")}>
                            <Thead>
                                <Tr><Th screenReaderText={t("Details")} /><Th>{t("State")}</Th><Th>{t("Host")}</Th><Th>{t("What it found")}</Th><Th modifier="nowrap">{t("Checked")}</Th><Th modifier="nowrap">{t("Next")}</Th><Th screenReaderText={t("Actions")} /></Tr>
                            </Thead>
                            {paged.items.map(state => {
                                const key = state.host_id;
                                const open = expanded.has(key);
                                return (
                                    <Tbody key={key} isExpanded={open}>
                                        <Tr>
                                            <ExpandCell isExpanded={open} onToggle={() => toggle(key)} />
                                            <Td dataLabel={t("State")}><div><StateLabel state={shownState(state)} /><Flags state={state} /></div></Td>
                                            <Td dataLabel={t("Host")} modifier="nowrap">
                                                <Button variant="link" isInline className="pf-v6-u-text-nowrap" onClick={() => openHost(state.host_id)}>{state.host}</Button>
                                            </Td>
                                            <Td dataLabel={t("What it found")}>{state.summary}</Td>
                                            <Td dataLabel={t("Checked")} modifier="nowrap"><Since seconds={state.checked_at} /></Td>
                                            <Td dataLabel={t("Next")} modifier="nowrap"><Since seconds={state.next_at} /></Td>
                                            <Td isActionCell><StateActions state={state} onChanged={reload} onError={setError} /></Td>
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
                                                            <MetricHistory hostId={state.host_id} checkId={id} version={state.checked_at} />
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
                    {paged.pages("bottom")}
                </FlexItem>
                <FlexItem>
                    <Title headingLevel="h3" size="md" style={{ marginBlockEnd: "0.5rem" }}>{t("Recent cycles")}</Title>
                    <ListState loaded={cycles} isEmpty={list => list.runs.length === 0}
                        emptyTitle={t("No cycle kept")}
                        emptyBody={t("A cycle is kept for the days config.toml says ([checks] keep_days), then only what it found stays, in the states.")}>
                        {list => (
                            <Table variant="compact" aria-label={t("Recent cycles")}>
                                <Thead><Tr><Th>{t("Started")}</Th><Th>{t("Status")}</Th><Th>{t("Hosts")}</Th><Th>{t("Duration")}</Th></Tr></Thead>
                                <Tbody>
                                    {list.runs.map(run => (
                                        <Tr key={run.id}>
                                            <Td dataLabel={t("Started")} modifier="nowrap">
                                                <Button variant="link" isInline onClick={() => openRun(run.id)}>
                                                    <When inline seconds={run.started_at ?? run.created_at} />
                                                </Button>
                                            </Td>
                                            <Td dataLabel={t("Status")}><RunStatusLabel status={run.status} /></Td>
                                            <Td dataLabel={t("Hosts")}>{run.title}</Td>
                                            <Td dataLabel={t("Duration")}>{run.started_at && run.finished_at ? formatDuration(run.finished_at - run.started_at) : ""}</Td>
                                        </Tr>
                                    ))}
                                </Tbody>
                            </Table>
                        )}
                    </ListState>
                </FlexItem>
                <FlexItem>
                    <Title headingLevel="h3" size="md" style={{ marginBlockEnd: "0.5rem" }}>{t("Changes of state")}</Title>
                    {data.changes.length === 0 ? (
                        <Content component="p">{t("No change of state yet.")}</Content>
                    ) : (
                        <Table variant="compact" aria-label={t("Changes of state")}>
                            <Thead><Tr><Th>{t("When")}</Th><Th>{t("Host")}</Th><Th>{t("State")}</Th><Th>{t("What it found")}</Th></Tr></Thead>
                            <Tbody>
                                {data.changes.map((change, index) => (
                                    <Tr key={index}>
                                        <Td dataLabel={t("When")}>{formatTime(change.ts, i18n.language)}</Td>
                                        <Td dataLabel={t("Host")}>
                                            <Button variant="link" isInline className="pf-v6-u-text-nowrap" onClick={() => openHost(change.host_id)}>{change.host}</Button>
                                        </Td>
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
        </>
    );
}
