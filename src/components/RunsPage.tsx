import React, { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
    Card,
    CardBody,
    Content,
    DescriptionList,
    DescriptionListDescription,
    DescriptionListGroup,
    DescriptionListTerm,
    ExpandableSection,
    Flex,
    FlexItem,
    Label,
    ModalVariant,
    Tab,
    TabTitleText,
} from "@patternfly/react-core";
import { Table, Tbody, Td, Th, Thead, Tr } from "@patternfly/react-table";
import cockpit from "cockpit";
import { changesByHost, countOutcomes, diffLines, type HostChanges, type TaskView } from "../lib/events.ts";
import { call } from "../lib/fleet.ts";
import { RUN_OUTCOMES, readRunFilters, recapSummary, runFilterOptions, runListParams, runSelection, selectionFilters, type RunOutcome } from "../lib/runs.ts";
import { anyChosen, type Selection } from "../lib/filters.ts";
import { useRunOutput } from "../lib/run-output.ts";
import { formatTime, runDuration } from "../lib/format.ts";
import { useCockpitLocation, useLoad, usePolling } from "../lib/hooks.ts";
import { originLocation } from "../lib/sections.ts";
import { useCan, useSession } from "../lib/session.tsx";
import { chat } from "../lib/chat-agent.ts";
import type { HostStats, Overrides, Run, Template } from "../lib/types.ts";
import { AtTerminal, FormModal, ListState, PageNav, RunStatusLabel, SectionHeader, StaleAlert, isActiveRun, openRun, When } from "./common.tsx";
import { runCommand } from "../lib/terminal.ts";
import { AdhocModal } from "./AdhocModal.tsx";
import { DecideButtons, PendingApprovals } from "./ApprovalsPage.tsx";
import { WorkflowOutput } from "./WorkflowOutput.tsx";
import { CycleOutcomeTable } from "./ChecksPage.tsx";
import { FilterBar, usePaged, type FacetMenu } from "./ListView.tsx";
import { Output } from "./Output.tsx";
import { Answered } from "./SurveyEditor.tsx";
import { Alert, Button, TabPanel, Tabs } from "./pf.tsx";

const isActive = isActiveRun;
function useKinds() {
    const { t } = useTranslation();
    return { playbook: t("Playbook"), adhoc: t("Ad-hoc command"), inventory: t("Inventory reading"), sync: t("Project update"), syntax: t("Syntax check"), unpack: t("Archive upload"), galaxy: t("Collection installation"), check: t("Check cycle"), workflow: t("Workflow"), download: t("Download into the store"), copy: t("Copy within the store"), netscan: t("Network scan") } as Record<Run["kind"], string>;
}

export function RunsPage() {
    const { t, i18n } = useTranslation();
    const can = useCan();
    const kinds = useKinds();
    // The filters are in the address: a link of the Overview opens the list its figure counts.
    const location = useCockpitLocation();
    const filters = readRunFilters(location.options);
    const [commanding, setCommanding] = useState(false);
    const [limit, setLimit] = useState(50);
    const key = JSON.stringify(runListParams(filters));
    const list = useLoad(() => call<{ runs: Run[]; more: boolean; total: number | null }>("run.list", { limit, ...runListParams(filters) }), [key, limit]);
    const templates = useLoad(async () => (await call<{ templates: Template[] }>("template.list")).templates);
    const inventories = useLoad(async () => (await call<{ inventories: { id: string; name: string }[] }>("inventory.list")).inventories);
    const anyActive = list.data?.runs.some(run => isActive(run.status)) ?? false;
    usePolling(list.reload, 3000, anyActive);
    const now = Date.now() / 1000;

    const statuses: Record<string, string> = {
        "": t("Any status"), pending_approval: t("Waiting for approval"), running: t("Running"), queued: t("Queued"),
        successful: t("Successful"), failed: t("Failed"), canceled: t("Canceled"), error: t("Error"),
        rejected: t("Rejected"), expired: t("Expired"),
    };
    // Groups of statuses, as the Overview counts them.
    const outcomes: Record<RunOutcome, string> = {
        successful: t("Successful"), warning: t("With warnings"), failed: t("Failed or error"), stopped: t("Stopped"), waiting: t("Not ended yet"),
    };
    const selection = runSelection(filters);
    const choose = (next: Selection) => cockpit.location.go(["runs"], runFilterOptions(selectionFilters(next)));
    const filtered = anyChosen(selection);
    // Times to start from; one a link brought is among them.
    const minute = Math.floor(now / 60) * 60;
    const sinceOptions = [[1, t("Last 24 hours")], [7, t("Last 7 days")], [30, t("Last 30 days")]]
        .map(([days, label]) => ({ value: String(minute - (days as number) * 86400), label: label as string }));
    if (filters.since !== null && !sinceOptions.some(option => option.value === String(filters.since)))
        sinceOptions.push({ value: String(filters.since), label: formatTime(filters.since, i18n.language) });
    const menus: FacetMenu[] = [
        {
            key: "kind", name: t("Type"), single: true,
            options: Object.entries(kinds).sort((a, b) => a[1].localeCompare(b[1])).map(([value, label]) => ({ value, label })),
        },
        {
            key: "status", name: t("Status"), single: true,
            options: [
                ...RUN_OUTCOMES.filter(one => one !== "successful").map(one => ({ value: `@${one}`, label: outcomes[one] })),
                ...Object.entries(statuses).filter(([value]) => value).map(([value, label]) => ({ value, label })),
            ],
        },
        { key: "since", name: t("Since"), single: true, options: sinceOptions },
        {
            key: "template_id", name: t("Job template"), single: true,
            options: (templates.data ?? []).map(item => ({ value: item.id, label: item.name }))
                .concat(filters.template_id && !templates.data?.some(item => item.id === filters.template_id) ? [{ value: filters.template_id, label: filters.template_id }] : []),
        },
        {
            key: "inventory_id", name: t("Inventory"), single: true,
            options: (inventories.data ?? []).map(item => ({ value: item.id, label: item.name }))
                .concat(filters.inventory_id && !inventories.data?.some(item => item.id === filters.inventory_id) ? [{ value: filters.inventory_id, label: filters.inventory_id }] : []),
        },
        // A host comes from a link of the Overview only: its menu holds it alone.
        ...(filters.host ? [{ key: "host", name: t("Failed on"), single: true, options: [{ value: filters.host, label: filters.host }] }] : []),
    ];

    return (
        <>
            {can("approval.list") && <PendingApprovals />}
            <SectionHeader title={t("Runs")}>
                <Button variant="secondary" onClick={list.reload}>{t("Refresh")}</Button>
                {can("run.adhoc") && <Button variant="primary" onClick={() => setCommanding(true)}>{t("Run a command")}</Button>}
            </SectionHeader>
            <FilterBar menus={menus} selection={selection} onSelection={choose}
                shown={list.data?.runs.length ?? 0} total={list.data?.total ?? list.data?.runs.length ?? 0} />
            <ListState loaded={list} isEmpty={data => data.runs.length === 0}
                emptyTitle={filtered ? t("No runs match the filters") : t("No runs yet")}
                emptyBody={filtered ? t("Remove a filter to see more.") : t("Launch a job template to see its run here.")}>
                {data => (
                    <>
                        <Table variant="compact" aria-label={t("Runs")}>
                            <Thead>
                                <Tr><Th>{t("Run")}</Th><Th>{t("Status")}</Th><Th>{t("Type")}</Th><Th>{t("Launched by")}</Th><Th>{t("Started")}</Th><Th>{t("Duration")}</Th></Tr>
                            </Thead>
                            <Tbody>
                                {data.runs.map(run => (
                                    <Tr key={run.id} isClickable onRowClick={() => openRun(run.id)}>
                                        <Td dataLabel={t("Run")}>
                                            {/* The row opens it too: once is enough. */}
                                            <Button variant="link" isInline onClick={event => { event.stopPropagation(); openRun(run.id); }}>{run.title}</Button>
                                            {run.options.check && <Label isCompact color="blue" style={{ marginInlineStart: "0.5rem" }}>{t("Dry run")}</Label>}
                                        </Td>
                                        <Td dataLabel={t("Status")}>
                                            <RunStatusLabel status={run.status} warnings={run.warnings} />
                                            {run.waiting_for && <Content component="small" style={{ display: "block" }}>{t("After {{title}}", { title: run.waiting_for.title })}</Content>}
                                        </Td>
                                        <Td dataLabel={t("Type")}>{kinds[run.kind]}</Td>
                                        <Td dataLabel={t("Launched by")}>{run.created_by}</Td>
                                        <Td dataLabel={t("Started")}><When seconds={run.started_at ?? run.created_at} /></Td>
                                        <Td dataLabel={t("Duration")}>{runDuration(run, now)}</Td>
                                    </Tr>
                                ))}
                            </Tbody>
                        </Table>
                        {data.more && <Button variant="link" onClick={() => setLimit(limit + 50)}>{t("Show older runs")}</Button>}
                    </>
                )}
            </ListState>
            {commanding && <AdhocModal onClose={() => setCommanding(false)} />}
        </>
    );
}

function Tasks({ tasks }: { tasks: TaskView[] }) {
    const { t } = useTranslation();
    if (tasks.length === 0) return <Content component="p">{t("No task has started yet.")}</Content>;
    return (
        <Table variant="compact" aria-label={t("Tasks")}>
            <Thead><Tr><Th>{t("Task")}</Th><Th>{t("Hosts")}</Th><Th>{t("Problems")}</Th></Tr></Thead>
            <Tbody>
                {tasks.map(task => {
                    const counts = countOutcomes(task);
                    const problems = Object.entries(task.messages);
                    return (
                        <Tr key={task.uuid}>
                            <Td dataLabel={t("Task")}>
                                {task.name}
                                {task.play && <Content component="small" style={{ display: "block" }}>{task.play}</Content>}
                            </Td>
                            <Td dataLabel={t("Hosts")} style={{ whiteSpace: "nowrap" }}>
                                {counts.ok > 0 && <Label isCompact color="green">{t("ok {{n}}", { n: counts.ok })}</Label>}{" "}
                                {counts.changed > 0 && <Label isCompact color="orange">{t("changed {{n}}", { n: counts.changed })}</Label>}{" "}
                                {counts.failed > 0 && <Label isCompact color="red">{t("failed {{n}}", { n: counts.failed })}</Label>}{" "}
                                {counts.unreachable > 0 && <Label isCompact color="red">{t("unreachable {{n}}", { n: counts.unreachable })}</Label>}{" "}
                                {counts.skipped > 0 && <Label isCompact color="grey">{t("skipped {{n}}", { n: counts.skipped })}</Label>}
                            </Td>
                            <Td dataLabel={t("Problems")}>
                                {problems.map(([host, said]) => (
                                    <div key={host}><strong>{host}</strong>: {said}</div>
                                ))}
                            </Td>
                        </Tr>
                    );
                })}
            </Tbody>
        </Table>
    );
}

export function Diff({ text }: { text: string }) {
    const lines = useMemo(() => diffLines(text), [text]);
    return (
        <pre className="fleet-log fleet-diff">
            {lines.map((line, index) => <span key={index} className={`fleet-diff-${line.kind}`}>{line.text}{"\n"}</span>)}
        </pre>
    );
}

function HostDiffs({ entry }: { entry: HostChanges }) {
    const { t } = useTranslation();
    const [open, setOpen] = useState(false);
    return (
        <ExpandableSection
            isExpanded={open}
            onToggle={(_event, expanded) => setOpen(expanded)}
            toggleContent={<>{entry.host} <Label isCompact color="orange">{entry.changes.length}</Label></>}
        >
            {/* Drawn only when open: on a large fleet most hosts are never looked at. */}
            {open && entry.changes.map((change, index) => (
                <div key={index} className="fleet-change">
                    <strong>{change.task}</strong>
                    {change.item && <> <code>{change.item}</code></>}
                    {change.play && <Content component="small" style={{ display: "block" }}>{change.play}</Content>}
                    <Diff text={change.text} />
                    {change.cut && <Content component="small">{t("This is only the beginning of the differences: the output has all of them.")}</Content>}
                </div>
            ))}
        </ExpandableSection>
    );
}

function Changes({ tasks, run }: { tasks: TaskView[]; run: Run }) {
    const { t } = useTranslation();
    const hosts = useMemo(() => changesByHost(tasks), [tasks]);
    if (hosts.length === 0) {
        if (!run.options.diff) return <Content component="p">{t("This run was not asked to show differences. Launch it as a dry run to see them.")}</Content>;
        return <Content component="p">{isActive(run.status) ? t("No differences so far.") : t("No task reported a difference.")}</Content>;
    }
    return (
        <>
            {run.options.check && <Content component="p">{t("Dry run: this is what would change, nothing was changed.")}</Content>}
            {hosts.map(entry => <HostDiffs key={entry.host} entry={entry} />)}
        </>
    );
}

// The outcome in a line under the title, for a run whose details are long:
// the hosts that went wrong by name, the others counted. Recap has them all.
// A host whose failure a rescue block took, or ignore_errors, is named too:
// the run may pass while it did not do everything.
const NAMED = 5;

function RecapLine({ stats }: { stats: Record<string, HostStats> }) {
    const { t } = useTranslation();
    const summary = recapSummary(stats);
    const named = (hosts: string[]) => hosts.length <= NAMED
        ? hosts.join(", ")
        : `${hosts.slice(0, NAMED).join(", ")} ${t("more_count", { count: hosts.length - NAMED })}`;
    const parts: [string[], string, "red" | "orange" | "yellow" | "green", boolean, string?][] = [
        [summary.unreachable, t("recap_unreachable_count", { count: summary.unreachable.length }), "red", true],
        [summary.failed, t("recap_failed_count", { count: summary.failed.length }), "red", true],
        [summary.rescued, t("recap_rescued_count", { count: summary.rescued.length }), "yellow", true,
            t("A task failed on these hosts and a rescue block took it: the run may pass while they did not do everything.")],
        [summary.ignored, t("recap_ignored_count", { count: summary.ignored.length }), "yellow", true,
            t("A task failed on these hosts and its error was ignored (ignore_errors).")],
        [summary.changed, t("recap_changed_count", { count: summary.changed.length }), "orange", false],
        [summary.ok, t("recap_ok_count", { count: summary.ok.length }), "green", false],
    ];
    if (Object.keys(stats).length === 0) return null;
    return (
        <Flex gap={{ default: "gapMd" }} alignItems={{ default: "alignItemsCenter" }} aria-label={t("Outcome")} role="group" style={{ marginBottom: "1rem" }}>
            {parts.filter(([hosts]) => hosts.length > 0).map(([hosts, text, color, withNames, why]) => (
                <FlexItem key={text}>
                    <Label color={color} title={why}>{text}</Label>
                    {withNames && <span style={{ marginInlineStart: "0.5rem" }}>{named(hosts)}</span>}
                </FlexItem>
            ))}
        </Flex>
    );
}

function Recap({ stats }: { stats: Record<string, HostStats> }) {
    const { t } = useTranslation();
    const bad = (host: HostStats) => (host.failures ?? 0) + (host.unreachable ?? 0);
    const saved = (host: HostStats) => (host.rescued ?? 0) + (host.ignored ?? 0);
    // Hosts with problems first, then those a rescue or ignore_errors let
    // pass: on a large fleet they are what one looks for.
    const hosts = Object.entries(stats).sort(([a, x], [b, y]) =>
        bad(y) - bad(x) || Number(saved(y) > 0) - Number(saved(x) > 0) || a.localeCompare(b));
    const paged = usePaged("run-hosts", hosts);
    if (hosts.length === 0) return null;
    const cell = (value: number | undefined, color: "green" | "orange" | "red" | "yellow" | "grey") =>
        value ? <Label isCompact color={color}>{value}</Label> : <span aria-hidden>·</span>;
    return (
        <>
            {paged.pages("top")}
            <Table variant="compact" aria-label={t("Result per host")}>
                <Thead>
                    <Tr><Th>{t("Host")}</Th><Th>{t("OK")}</Th><Th>{t("Changed")}</Th><Th>{t("Failures")}</Th><Th>{t("Unreachable")}</Th><Th>{t("Rescued")}</Th><Th>{t("Ignored")}</Th><Th>{t("Skipped")}</Th></Tr>
                </Thead>
                <Tbody>
                    {paged.items.map(([name, host]) => (
                        <Tr key={name}>
                            <Td dataLabel={t("Host")}>{name}</Td>
                            <Td dataLabel={t("OK")}>{cell(host.ok, "green")}</Td>
                            <Td dataLabel={t("Changed")}>{cell(host.changed, "orange")}</Td>
                            <Td dataLabel={t("Failures")}>{cell(host.failures, "red")}</Td>
                            <Td dataLabel={t("Unreachable")}>{cell(host.unreachable, "red")}</Td>
                            <Td dataLabel={t("Rescued")}>{cell(host.rescued, "yellow")}</Td>
                            <Td dataLabel={t("Ignored")}>{cell(host.ignored, "yellow")}</Td>
                            <Td dataLabel={t("Skipped")}>{cell(host.skipped, "grey")}</Td>
                        </Tr>
                    ))}
                </Tbody>
            </Table>
            {paged.pages("bottom")}
        </>
    );
}

// What a launch or a schedule set in place of the template's values.
function Replaced({ overrides }: { overrides: Overrides }) {
    const { t } = useTranslation();
    const tags = (list: string[]) => list.length ? <code>{list.join(", ")}</code> : t("None");
    return (
        <Content component="ul" isPlainList>
            {overrides.tags && <Content component="li">{t("Tags")}: {tags(overrides.tags)}</Content>}
            {overrides.skip_tags && <Content component="li">{t("Skip tags")}: {tags(overrides.skip_tags)}</Content>}
            {overrides.forks !== undefined && <Content component="li">{t("Hosts in parallel (forks)")}: {overrides.forks}</Content>}
            {overrides.verbosity !== undefined && (
                <Content component="li">{t("Output detail")}: {overrides.verbosity ? "-" + "v".repeat(overrides.verbosity) : t("Normal")}</Content>
            )}
        </Content>
    );
}

// What a run names by id: a link to its list, or that it is gone (nothing while the names load).
function Named({ names, id, section }: { names?: Map<string, string>; id: string; section: string }) {
    const { t } = useTranslation();
    if (!names) return null;
    const name = names.get(id);
    return name
        ? <Button variant="link" isInline onClick={() => cockpit.location.go([section])}>{name}</Button>
        : <>{t("Deleted since")}</>;
}

export function RunDetailPage({ id }: { id: string }) {
    const { t, i18n } = useTranslation();
    const can = useCan();
    const kinds = useKinds();
    const run = useLoad(() => call<Run>("run.get", { id }));
    // The names of what the run was launched from and on: one template serves
    // several inventories, and its title alone does not say where it ran.
    const names = useLoad(async () => {
        const list = <T,>(command: string, key: string) => call<Record<string, T[]>>(command).then(data => data[key] ?? [], () => [] as T[]);
        const [inventories, templates] = await Promise.all([
            list<{ id: string; name: string }>("inventory.list", "inventories"),
            list<{ id: string; name: string }>("template.list", "templates"),
        ]);
        const byId = (items: { id: string; name: string }[]) => new Map(items.map(item => [item.id, item.name]));
        return { inventory: byId(inventories), template: byId(templates) };
    });
    const [tab, setTab] = useState("output");
    const [confirmCancel, setConfirmCancel] = useState(false);
    // A run that cannot be loaded (deleted, say) is not asked for again and again.
    const active = run.data ? isActive(run.data.status) : !run.error;
    // The output of a scan is a map of the network, for administrators.
    const mayRead = can("run.log") && (run.data?.kind !== "netscan" || can("netscan.result"));
    const { log, tasks, error } = useRunOutput(id, { mayRead, active, ended: !!run.data && !active, events: true });
    usePolling(run.reload, 1500, active);
    const session = useSession();
    const origin = originLocation(useCockpitLocation().options.from);

    // FormModal shows the error and stays open when this throws.
    async function cancel() {
        await call("run.cancel", { id });
        setConfirmCancel(false);
        run.reload();
    }

    if (run.error && !run.data) return <Alert variant="danger" isInline title={run.error.message} />;
    if (!run.data) return null;
    const data = run.data;
    const hasTasks = data.kind === "playbook" || data.kind === "adhoc";
    const isWorkflow = data.kind === "workflow";
    // The assistant reads a run with the caller's role: its output, as on this
    // page, and that of reading an inventory only for administrators. A run
    // still running too, that misbehaves or seems stuck; not one that waits.
    const helped = session.chat && mayRead && (!active || data.status === "running")
        && data.status !== "rejected" && data.status !== "expired"
        && (session.role === "admin" || !(data.kind === "inventory" || data.kind === "syntax" && data.inventory_id));

    // Prepares the request in the composer of the chat, never sends it.
    function askForHelp() {
        const values = { id: data.id, title: data.title, duration: runDuration(data, Date.now() / 1000) };
        chat.prepare(data.status === "running"
            ? t("The run {{id}} ({{title}}) has been running for {{duration}} and may be stuck or misbehaving. Read where it is with run_result, without wait (of a workflow, its step running with workflow_progress, then that step's run); read the end of its output with run_log, from its size less a few KB, and search it with match (a host, fatal, FAILED, WARNING) where it helps. Tell whether it is going on or seems stuck: which task holds it, on which hosts, since when. Where the profile allows, look at those hosts with ad-hoc commands that only read (what Ansible's tasks run there, with lineadicomando.fleet.processes and ansible true; services, free resources). Do not cancel the run: propose whether to wait, cancel it or act on the hosts, and why.", values)
            : t("Examine the run {{id}} ({{title}}): read how it went with run_result, then search its output with run_log and match (a host, fatal, FAILED, WARNING) where it helps. Find any anomalies (failed or unreachable hosts, unexpected changes, warnings, tasks that took long), investigate their causes, and propose solutions.", values), "diagnostic");
        cockpit.location.go(["chat"]);
    }

    return (
        <>
            <PageNav links={[
                origin && { label: t("Back"), onClick: () => cockpit.location.go(origin.path, origin.options) },
                { label: t("All runs"), onClick: () => cockpit.location.go(["runs"]) },
                data.kind === "netscan" && can("netscan.result") && { label: t("Hosts found"), onClick: () => cockpit.location.go(["network", data.id]) },
            ]} />
            <StaleAlert loaded={run} />
            <SectionHeader title={data.title}>
                {data.approval && <DecideButtons runId={data.id} title={data.title} canDecide={!!data.approval.can_decide} onDone={run.reload} />}
                {helped && <Button variant="secondary" onClick={askForHelp}>{t("Assistance")}</Button>}
                {active && can("run.cancel") && (
                    <Button variant="secondary" isDanger onClick={() => setConfirmCancel(true)}>{t("Cancel run")}</Button>
                )}
            </SectionHeader>
            {/* Gone by itself if the run ends while it is open. */}
            {confirmCancel && active && (
                <FormModal
                    title={t("Cancel the run {{name}}?", { name: data.title })}
                    submitLabel={t("Cancel run")}
                    cancelLabel={t("Keep running")}
                    onSubmit={cancel}
                    onClose={() => setConfirmCancel(false)}
                    isDanger
                    variant={ModalVariant.small}
                >
                    <Content component="p">
                        {data.status === "running"
                            ? t("Ansible is stopped where it is: a task under way on a host may be left half done, and what the run has already changed stays changed.")
                            : t("The run has not started yet: it will not start.")}
                    </Content>
                </FormModal>
            )}
            {error && <Alert variant="danger" isInline title={error} style={{ marginBottom: "1rem" }} />}
            {data.error && <Alert variant="danger" isInline title={data.error} style={{ marginBottom: "1rem" }} />}
            <RecapLine stats={data.stats} />
            <Flex direction={{ default: "column" }} gap={{ default: "gapLg" }}>
                <FlexItem>
                    <AtTerminal text={runCommand(data.id, active && mayRead)} />
                </FlexItem>
                <FlexItem>
                    <DescriptionList isHorizontal isCompact columnModifier={{ default: "2Col" }}>
                        <DescriptionListGroup>
                            <DescriptionListTerm>{t("Status")}</DescriptionListTerm>
                            <DescriptionListDescription><RunStatusLabel status={data.status} warnings={data.warnings} /></DescriptionListDescription>
                        </DescriptionListGroup>
                        <DescriptionListGroup>
                            <DescriptionListTerm>{t("Type")}</DescriptionListTerm>
                            <DescriptionListDescription>
                                {kinds[data.kind]}
                                {data.options.check && <Label isCompact color="blue" style={{ marginInlineStart: "0.5rem" }}>{t("Dry run")}</Label>}
                            </DescriptionListDescription>
                        </DescriptionListGroup>
                        {data.template_id && (
                            <DescriptionListGroup>
                                <DescriptionListTerm>{t("Job template")}</DescriptionListTerm>
                                <DescriptionListDescription>
                                    <Named names={names.data?.template} id={data.template_id} section="templates" />
                                </DescriptionListDescription>
                            </DescriptionListGroup>
                        )}
                        {data.inventory_id && (
                            <DescriptionListGroup>
                                <DescriptionListTerm>{t("Inventory")}</DescriptionListTerm>
                                <DescriptionListDescription>
                                    <Named names={names.data?.inventory} id={data.inventory_id} section="inventories" />
                                </DescriptionListDescription>
                            </DescriptionListGroup>
                        )}
                        <DescriptionListGroup>
                            <DescriptionListTerm>{t("Launched by")}</DescriptionListTerm>
                            <DescriptionListDescription>{data.created_by}</DescriptionListDescription>
                        </DescriptionListGroup>
                        <DescriptionListGroup>
                            <DescriptionListTerm>{t("Started")}</DescriptionListTerm>
                            <DescriptionListDescription>{formatTime(data.started_at ?? data.created_at, i18n.language)}</DescriptionListDescription>
                        </DescriptionListGroup>
                        <DescriptionListGroup>
                            <DescriptionListTerm>{t("Duration")}</DescriptionListTerm>
                            <DescriptionListDescription>{runDuration(data, Date.now() / 1000)}</DescriptionListDescription>
                        </DescriptionListGroup>
                        {data.kind === "galaxy" && data.options.path && (
                            <DescriptionListGroup>
                                <DescriptionListTerm>{t("Requirements")}</DescriptionListTerm>
                                <DescriptionListDescription>{data.options.path}</DescriptionListDescription>
                            </DescriptionListGroup>
                        )}
                        {data.options.filename && (
                            <DescriptionListGroup>
                                <DescriptionListTerm>{t("Archive")}</DescriptionListTerm>
                                <DescriptionListDescription>{data.options.filename}</DescriptionListDescription>
                            </DescriptionListGroup>
                        )}
                        {data.options.module && (
                            <DescriptionListGroup>
                                <DescriptionListTerm>{t("Module")}</DescriptionListTerm>
                                <DescriptionListDescription>
                                    <code>{data.options.module}</code>
                                    {data.options.become && <Label isCompact color="orange" style={{ marginInlineStart: "0.5rem" }}>{t("become")}</Label>}
                                </DescriptionListDescription>
                            </DescriptionListGroup>
                        )}
                        {(data.options.free_form || Object.keys(data.options.args ?? {}).length > 0) && (
                            <DescriptionListGroup>
                                <DescriptionListTerm>{t("Arguments")}</DescriptionListTerm>
                                <DescriptionListDescription>
                                    {data.options.free_form && <code>{data.options.free_form}</code>}
                                    {Object.keys(data.options.args ?? {}).length > 0 && <code style={{ display: "block" }}>{JSON.stringify(data.options.args)}</code>}
                                </DescriptionListDescription>
                            </DescriptionListGroup>
                        )}
                        {data.options.limit && (
                            <DescriptionListGroup>
                                <DescriptionListTerm>{data.kind === "adhoc" ? t("Hosts") : t("Limit to hosts")}</DescriptionListTerm>
                                <DescriptionListDescription><code>{data.options.limit}</code></DescriptionListDescription>
                            </DescriptionListGroup>
                        )}
                        {data.options.workflow_limit && (
                            <DescriptionListGroup>
                                <DescriptionListTerm>{t("Limit of the workflow")}</DescriptionListTerm>
                                <DescriptionListDescription><code>{data.options.workflow_limit}</code></DescriptionListDescription>
                            </DescriptionListGroup>
                        )}
                        {data.options.overrides && Object.keys(data.options.overrides).length > 0 && (
                            <DescriptionListGroup>
                                <DescriptionListTerm>{t("In place of the template's")}</DescriptionListTerm>
                                <DescriptionListDescription><Replaced overrides={data.options.overrides} /></DescriptionListDescription>
                            </DescriptionListGroup>
                        )}
                        {(data.options.variable_sets ?? []).length > 0 && (
                            <DescriptionListGroup>
                                <DescriptionListTerm>{t("Sets of variables")}</DescriptionListTerm>
                                <DescriptionListDescription>{data.options.variable_sets!.map(one => one.name).join(", ")}</DescriptionListDescription>
                            </DescriptionListGroup>
                        )}
                        {Object.keys(data.options.answers ?? {}).length + (data.options.secret_answers ?? []).length > 0 && (
                            <DescriptionListGroup>
                                <DescriptionListTerm>{t("Answers")}</DescriptionListTerm>
                                <DescriptionListDescription><Answered answers={data.options.answers ?? {}} secrets={data.options.secret_answers} /></DescriptionListDescription>
                            </DescriptionListGroup>
                        )}
                        {data.options.serial && (
                            <DescriptionListGroup>
                                <DescriptionListTerm>{t("In series")}</DescriptionListTerm>
                                <DescriptionListDescription>
                                    {data.waiting_for
                                        ? <>{t("Waits for")} <Button variant="link" isInline onClick={() => openRun(data.waiting_for!.id)}>{data.waiting_for.title}</Button></>
                                        : t("After the runs launched before it on its inventory")}
                                </DescriptionListDescription>
                            </DescriptionListGroup>
                        )}
                        {data.workflow_run_id && (
                            <DescriptionListGroup>
                                <DescriptionListTerm>{t("Step of")}</DescriptionListTerm>
                                <DescriptionListDescription>
                                    <Button variant="link" isInline onClick={() => openRun(data.workflow_run_id!)}>{t("a workflow run")}</Button>
                                </DescriptionListDescription>
                            </DescriptionListGroup>
                        )}
                        {data.revision && (
                            <DescriptionListGroup>
                                <DescriptionListTerm>{t("Revision")}</DescriptionListTerm>
                                <DescriptionListDescription><code>{data.revision.slice(0, 10)}</code></DescriptionListDescription>
                            </DescriptionListGroup>
                        )}
                        {data.approval && (
                            <DescriptionListGroup>
                                <DescriptionListTerm>{t("Approval")}</DescriptionListTerm>
                                <DescriptionListDescription>
                                    {data.approval.decision === "approved" && t("Approved by {{user}} on {{when}}", { user: data.approval.decided_by, when: formatTime(data.approval.decided_at, i18n.language) })}
                                    {data.approval.decision === "rejected" && t("Rejected by {{user}} on {{when}}", { user: data.approval.decided_by, when: formatTime(data.approval.decided_at, i18n.language) })}
                                    {data.approval.decision === "expired" && t("Nobody approved it by {{when}}", { when: formatTime(data.approval.expires_at, i18n.language) })}
                                    {data.approval.decision === "" && (data.status === "pending_approval"
                                        ? t("Waiting, until {{when}}", { when: formatTime(data.approval.expires_at, i18n.language) })
                                        : t("Not decided"))}
                                    {data.approval.comment && <Content component="small" style={{ display: "block" }}>{data.approval.comment}</Content>}
                                </DescriptionListDescription>
                            </DescriptionListGroup>
                        )}
                    </DescriptionList>
                </FlexItem>
                {isWorkflow && <FlexItem><WorkflowOutput id={data.id} /></FlexItem>}
                {data.kind === "check" && <FlexItem><CycleOutcomeTable id={data.id} status={data.status} /></FlexItem>}
                <FlexItem><Recap stats={data.stats} /></FlexItem>
                <FlexItem>
                    {isWorkflow ? null : mayRead && data.pruned_at ? (
                        <Alert variant="info" isInline title={t("The output of this run was deleted on {{when}}, as runs this old keep only their outcome.", { when: formatTime(data.pruned_at, i18n.language) })} />
                    ) : mayRead ? (
                        <Card isPlain>
                            <Tabs panelId="run-detail" activeKey={tab} onSelect={(_event, key) => setTab(String(key))}>
                                <Tab eventKey="output" title={<TabTitleText>{t("Output")}</TabTitleText>} />
                                {hasTasks && <Tab eventKey="tasks" title={<TabTitleText>{t("Tasks")}</TabTitleText>} />}
                                {hasTasks && <Tab eventKey="changes" title={<TabTitleText>{t("Differences")}</TabTitleText>} />}
                            </Tabs>
                            <CardBody style={{ paddingInline: 0 }}>
                                <TabPanel panelId="run-detail" active={tab}>
                                    {tab === "output" && <Output text={log} />}
                                    {tab === "tasks" && <Tasks tasks={tasks} />}
                                    {tab === "changes" && <Changes tasks={tasks} run={data} />}
                                </TabPanel>
                            </CardBody>
                        </Card>
                    ) : (
                        <Alert variant="info" isInline title={t("The output of a run is shown to operators and administrators only, because it may contain sensitive data.")} />
                    )}
                </FlexItem>
            </Flex>
        </>
    );
}
