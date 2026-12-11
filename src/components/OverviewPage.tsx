import React, { Suspense, lazy } from "react";
import { useTranslation } from "react-i18next";
import cockpit from "cockpit";
import {
    Card,
    CardBody,
    CardFooter,
    CardHeader,
    CardTitle,
    Content,
    DescriptionList,
    DescriptionListDescription,
    DescriptionListGroup,
    DescriptionListTerm,
    Flex,
    Gallery,
    Grid,
    GridItem,
    Icon,
    Label,
    List,
    ListItem,
    Title,
    ToggleGroup,
    ToggleGroupItem,
} from "@patternfly/react-core";
import chart_color_black_200 from "@patternfly/react-tokens/dist/esm/chart_color_black_200";
import chart_color_black_400 from "@patternfly/react-tokens/dist/esm/chart_color_black_400";
import t_global_color_status_danger_default from "@patternfly/react-tokens/dist/esm/t_global_color_status_danger_default";
import t_global_color_status_success_default from "@patternfly/react-tokens/dist/esm/t_global_color_status_success_default";
import { CheckCircleIcon, ExclamationCircleIcon, ExclamationTriangleIcon, HelpIcon } from "@patternfly/react-icons";
import { call } from "../lib/fleet.ts";
import { formatAge, formatDuration, formatTime } from "../lib/format.ts";
import { useLoad, usePolling, useStoredState } from "../lib/hooks.ts";
import {
    WINDOWS, anyDay, controllerTrouble, dayLabel, figureLinks, formatRate, onlyState, problemParts, queueTotal, reachParts, readWindow, todo, topSystems, totalOf, tzOffset,
} from "../lib/overview.ts";
import type { AlertDay, CountName, Link, Overview, ProblemPart, ReachCheck, RunDay, ShownReach, TodoKey, Window } from "../lib/overview.ts";
import type { Check, Session } from "../lib/types.ts";
import { RunStatusLabel, openHost, openRun, When } from "./common.tsx";
import { StateLabel, useStateNames } from "./ChecksPage.tsx";
import { StatusLabel } from "./StatusLabel.tsx";
import { Alert, Button, Popover, Spinner } from "./pf.tsx";

const POLL = 30_000;

function ChartsMissing() {
    const { t } = useTranslation();
    return <Alert variant="warning" isInline isPlain title={t("The charts could not be loaded: reload the page.")} />;
}

// The charts bring their own library, loaded the first time one is shown. A
// page loaded before an upgrade asks for a chunk that is gone: say so.
let charts: Promise<typeof import("./charts.tsx")> | null = null;
const loadCharts = () => (charts ??= import("./charts.tsx"));
const StatesDonut = lazy(() => loadCharts().then(module => ({ default: module.StatesDonut }), () => ({ default: ChartsMissing })));
const RunsChart = lazy(() => loadCharts().then(module => ({ default: module.RunsChart }), () => ({ default: ChartsMissing })));
const AlertsChart = lazy(() => loadCharts().then(module => ({ default: module.AlertsChart }), () => ({ default: ChartsMissing })));

function go(...path: string[]) {
    cockpit.location.go(path);
}

function follow(link: Link) {
    cockpit.location.go(link.path, link.options);
}

// A link inside a line of text, to the list that a part of it counts.
function To({ link, children }: { link: Link; children: React.ReactNode }) {
    return <Button variant="link" isInline onClick={() => follow(link)}>{children}</Button>;
}

// A figure at the top of the page: a number, what it counts (a definition
// behind the icon), a line about it, and the list it leads to, whose total
// it is.
function Figure({ title, value, children, link, tone, definition }: {
    title: string; value: string; children?: React.ReactNode; link: Link; tone?: "good" | "warning" | "bad"; definition: string;
}) {
    const { t } = useTranslation();
    const color = tone === "bad"
        ? "var(--pf-t--global--text--color--status--danger--default)"
        : tone === "warning" ? "var(--pf-t--global--text--color--status--warning--default)" : undefined;
    return (
        <Card isCompact isFullHeight>
            {/* The definition outside the heading, which names the figure alone. */}
            <CardHeader actions={{
                hasNoOffset: true,
                actions: (
                    <Popover headerContent={title} bodyContent={definition}>
                        <Button variant="plain" aria-label={t("What it counts: {{figure}}", { figure: title })} icon={<HelpIcon />} />
                    </Popover>
                ),
            }}>
                <CardTitle component="h2">
                    <Button variant="link" isInline onClick={() => follow(link)}>{title}</Button>
                </CardTitle>
            </CardHeader>
            <CardBody>
                <div style={{ fontSize: "var(--pf-t--global--font--size--heading--h1)", fontWeight: "var(--pf-t--global--font--weight--heading--default)", color }}>
                    {value}
                </div>
                {children && <Content component="small">{children}</Content>}
            </CardBody>
        </Card>
    );
}

// The days of a chart as a table, for a screen reader. The class is on a
// wrapper: Firefox does not clip the caption of a table that carries it.
function DaysTable<T extends { start: number }>({ caption, days, columns }: {
    caption: string; days: T[]; columns: [keyof T & string, string][];
}) {
    const { t, i18n } = useTranslation();
    return (
        <div className="pf-v6-screen-reader">
            <table>
                <caption>{caption}</caption>
                <thead><tr><th>{t("Day")}</th>{columns.map(([key, name]) => <th key={key}>{name}</th>)}</tr></thead>
                <tbody>
                    {days.map(day => (
                        <tr key={day.start}>
                            <td>{dayLabel(day.start, i18n.language)}</td>
                            {columns.map(([key]) => <td key={key}>{String(day[key])}</td>)}
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );
}

function Empty({ children }: { children: React.ReactNode }) {
    return <Content component="p" style={{ color: "var(--pf-t--global--text--color--subtle)" }}>{children}</Content>;
}

// What a sentence says above a ring of one colour, which alone reads as
// nothing to see.
function OnlyState({ state }: { state: CountName }) {
    const { t } = useTranslation();
    const names = useStateNames();
    if (state === "ok") return <>{t("All OK")}</>;
    if (state === "pending") return <>{t("None has run yet.")}</>;
    if (state === "unreachable") return <>{t("All on hosts that cannot be reached: expected, no problem.")}</>;
    return <>{t("All: {{state}}.", { state: names[state] })}</>;
}

// What asks for someone now, as Cockpit's health card: a sentence each, the
// worst first, each leading to the list it counts.
function TodoCard({ data }: { data: Overview }) {
    const { t } = useTranslation();
    const items = todo(data);
    const text: Record<TodoKey, (count: number) => string> = {
        damaged: () => t("The database of the controller is damaged"),
        problems: count => t("todo_problems", { count }),
        behind: count => t("cycles_behind_count", { count }),
        unprepared: count => t("cycles_unprepared_count", { count }),
        approval: count => t("todo_approval", { count }),
        failed_today: count => t("todo_failed_today", { count }),
        security: count => t("todo_security", { count }),
        notifications: count => t("notifications_failed_count", { count }),
    };
    return (
        <Card isCompact>
            <CardTitle component="h2">{t("To do")}</CardTitle>
            <CardBody>
                {items.length === 0
                    ? (
                        <Flex gap={{ default: "gapSm" }} alignItems={{ default: "alignItemsCenter" }}>
                            <Icon status="success"><CheckCircleIcon /></Icon>
                            <span>{t("Nothing asks for you now.")}</span>
                        </Flex>
                    )
                    : (
                        <List isPlain>
                            {items.map(item => (
                                <ListItem key={item.key}>
                                    <Flex gap={{ default: "gapSm" }} alignItems={{ default: "alignItemsCenter" }}>
                                        <Icon status={item.tone}>{item.tone === "danger" ? <ExclamationCircleIcon /> : <ExclamationTriangleIcon />}</Icon>
                                        <To link={item.link}>{text[item.key](item.count)}</To>
                                    </Flex>
                                </ListItem>
                            ))}
                        </List>
                    )}
            </CardBody>
        </Card>
    );
}

function ChecksCard({ data }: { data: Overview }) {
    const { t, i18n } = useTranslation();
    const states = data.checks.states;
    const total = totalOf(states);
    const only = onlyState(states);
    return (
        <Card isFullHeight>
            <CardTitle component="h3">{t("State of the checks")}</CardTitle>
            <CardBody>
                {total > 0 && (
                    <Content component="small">
                        {t("checks_count", { count: total })} {t("on_hosts_count", { count: data.checks.hosts })}
                    </Content>
                )}
                {total === 0
                    ? <Empty>{t("No check runs on the hosts yet.")}</Empty>
                    : (
                        <>
                            {only && (
                                <Flex gap={{ default: "gapSm" }} alignItems={{ default: "alignItemsCenter" }} style={{ marginBlock: "0.5rem" }}>
                                    {only === "ok" && <Icon status="success"><CheckCircleIcon /></Icon>}
                                    <span><OnlyState state={only} /></span>
                                </Flex>
                            )}
                            <Suspense fallback={<Spinner size="lg" aria-label={t("Loading")} />}><StatesDonut states={states} /></Suspense>
                        </>
                    )}
                {data.problems.top.length > 0 && (
                    <>
                        <Title headingLevel="h4" size="md" style={{ marginBlock: "1rem 0.5rem" }}>
                            {t("Open problems, the worst first")}
                        </Title>
                        <List isPlain>
                            {data.problems.top.map(problem => (
                                <ListItem key={`${problem.host_id}/${problem.check_id}`}>
                                    <Flex gap={{ default: "gapSm" }} alignItems={{ default: "alignItemsCenter" }}>
                                        <StateLabel state={problem.state} />
                                        <Button variant="link" isInline onClick={() => openHost(problem.host_id)}>{problem.host}</Button>
                                        <span>{problem.check}</span>
                                        {problem.acknowledged && <Label isCompact color="blue">{t("Acknowledged")}</Label>}
                                        {problem.paused
                                            ? <Label isCompact color="grey">{t("Checks paused")}</Label>
                                            : problem.in_maintenance && <Label isCompact color="blue">{t("In maintenance")}</Label>}
                                        {problem.since && (
                                            <Content component="small">
                                                <span title={formatTime(problem.since, i18n.language)}>{t("for {{duration}}", { duration: formatAge(Date.now() / 1000 - problem.since) })}</span>
                                            </Content>
                                        )}
                                    </Flex>
                                </ListItem>
                            ))}
                        </List>
                    </>
                )}
            </CardBody>
            <CardFooter>
                <Button variant="link" isInline onClick={() => go("hosts")}>{t("Show the hosts")}</Button>
            </CardFooter>
        </Card>
    );
}

function RunsCard({ data, days }: { data: Overview; days: Window }) {
    const { t, i18n } = useTranslation();
    const runs = data.runs;
    const columns: [keyof RunDay & string, string][] = [["successful", t("Successful")], ["failed", t("Failed")], ["stopped", t("Stopped")]];
    return (
        <Card isFullHeight>
            <CardTitle component="h3">{t("Runs")}</CardTitle>
            <CardBody>
                {anyDay(runs.days, ["successful", "failed", "stopped"])
                    ? (
                        <>
                            <Suspense fallback={<Spinner size="lg" aria-label={t("Loading")} />}><RunsChart days={runs.days} /></Suspense>
                            <DaysTable caption={t("Runs by day and outcome")} days={runs.days} columns={columns} />
                            <DescriptionList isHorizontal isCompact>
                                <DescriptionListGroup>
                                    <DescriptionListTerm>{t("Usual duration")}</DescriptionListTerm>
                                    <DescriptionListDescription>{runs.duration_median === null ? "–" : formatDuration(runs.duration_median)}</DescriptionListDescription>
                                </DescriptionListGroup>
                                <DescriptionListGroup>
                                    <DescriptionListTerm>{t("Longest")}</DescriptionListTerm>
                                    <DescriptionListDescription>{runs.duration_max === null ? "–" : formatDuration(runs.duration_max)}</DescriptionListDescription>
                                </DescriptionListGroup>
                            </DescriptionList>
                        </>
                    )
                    : <Empty>{t("No runs in these days.")}</Empty>}
                {runs.recent_failures.length > 0 && (
                    <>
                        <Title headingLevel="h4" size="md" style={{ marginBlock: "1rem 0.5rem" }}>{t("Latest failures")}</Title>
                        <List isPlain>
                            {runs.recent_failures.map(run => (
                                <ListItem key={run.id}>
                                    <Flex gap={{ default: "gapSm" }} alignItems={{ default: "alignItemsCenter" }}>
                                        <RunStatusLabel status={run.status} />
                                        <Button variant="link" isInline onClick={() => openRun(run.id)}>{run.title}</Button>
                                        <Content component="small"><When seconds={run.finished_at} /></Content>
                                    </Flex>
                                </ListItem>
                            ))}
                        </List>
                    </>
                )}
            </CardBody>
            <CardFooter>
                <To link={figureLinks(data).runs}>{t("Show the runs")}</To>
            </CardFooter>
        </Card>
    );
}

function AlertsCard({ data, days }: { data: Overview; days: Window }) {
    const { t } = useTranslation();
    const alerts = data.alerts;
    const columns: [keyof AlertDay & string, string][] = [["problems", t("Problems")], ["recoveries", t("Recoveries")]];
    return (
        <Card isFullHeight>
            <CardTitle component="h3">{t("Problems and recoveries")}</CardTitle>
            <CardBody>
                {anyDay(alerts.days, ["problems", "recoveries"])
                    ? (
                        <>
                            <Suspense fallback={<Spinner size="lg" aria-label={t("Loading")} />}><AlertsChart days={alerts.days} /></Suspense>
                            <DaysTable caption={t("Problems and recoveries by day")} days={alerts.days} columns={columns} />
                        </>
                    )
                    : <Empty>{t("no_alerts_in_days", { count: days })}</Empty>}
                <DescriptionList isHorizontal isCompact>
                    <DescriptionListGroup>
                        <DescriptionListTerm>{t("Mean time to recover")}</DescriptionListTerm>
                        <DescriptionListDescription>
                            {alerts.time_to_recover === null
                                ? "–"
                                : t("time_to_recover_over", { duration: formatDuration(alerts.time_to_recover), count: alerts.recovered })}
                        </DescriptionListDescription>
                    </DescriptionListGroup>
                </DescriptionList>
            </CardBody>
            <CardFooter>
                <Button variant="link" isInline onClick={() => go("checks")}>{t("Go to the checks")}</Button>
            </CardFooter>
        </Card>
    );
}

function FailingCard({ data }: { data: Overview }) {
    const { t } = useTranslation();
    const { templates, hosts } = data.runs;
    return (
        <Card isFullHeight>
            <CardTitle component="h3">{t("Failing most")}</CardTitle>
            <CardBody>
                {templates.length === 0 && hosts.length === 0 && <Empty>{t("Nothing failed in these days.")}</Empty>}
                {templates.length > 0 && (
                    <>
                        <Title headingLevel="h4" size="md" style={{ marginBlockEnd: "0.5rem" }}>{t("Job templates")}</Title>
                        <List isPlain>
                            {templates.map(item => (
                                <ListItem key={item.id}>
                                    <To link={figureLinks(data).template(item.id)}>{item.name}</To>{" "}
                                    <Content component="small">{t("failed {{failed}} of {{runs}}", { failed: item.failed, runs: item.runs })}</Content>
                                </ListItem>
                            ))}
                        </List>
                    </>
                )}
                {hosts.length > 0 && (
                    <>
                        <Title headingLevel="h4" size="md" style={{ marginBlock: "1rem 0.5rem" }}>{t("Hosts")}</Title>
                        <List isPlain>
                            {hosts.map(item => (
                                <ListItem key={item.name}>
                                    <To link={figureLinks(data).host(item.name)}>{item.name}</To>{" "}
                                    <Content component="small">{t("failed_in_runs_of", { failed: item.failed, count: item.runs })}</Content>
                                </ListItem>
                            ))}
                        </List>
                    </>
                )}
            </CardBody>
        </Card>
    );
}

// The parts of the hosts of a reachability check: off is grey when a PC
// switched off is expected, red when the check says it is a problem; paused
// striped.
const REACH_LOOK: Record<ShownReach, string> = {
    on: t_global_color_status_success_default.var,
    off: chart_color_black_400.var,
    unknown: chart_color_black_200.var,
    pending: chart_color_black_200.var,
    paused: `repeating-linear-gradient(135deg, ${chart_color_black_200.var} 0 4px, transparent 4px 8px)`,
};

// A bar of the hosts of a check in parts, for the eye alone: the parts are
// read under it.
function ReachBar({ check }: { check: ReachCheck }) {
    return (
        <div aria-hidden="true" style={{
            display: "flex", height: "0.75rem", borderRadius: "var(--pf-t--global--border--radius--small)", overflow: "hidden",
            border: `1px solid ${chart_color_black_200.var}`, marginBlock: "0.25rem",
        }}>
            {reachParts(check).map(({ part, count }) => (
                <div key={part} style={{ flexGrow: count, flexBasis: 0, background: part === "off" && check.down_is_problem ? t_global_color_status_danger_default.var : REACH_LOOK[part] }} />
            ))}
        </div>
    );
}

// How many hosts are switched on, for each reachability check: a check picks
// its hosts (an inventory, or one of its groups: an office, a classroom).
function ReachabilityCard({ data }: { data: Overview }) {
    const { t } = useTranslation();
    const { checks, off } = data.reachability;
    const partText: Record<ShownReach, (count: number) => string> = {
        on: count => t("reach_on_count", { count }),
        off: count => t("reach_off_count", { count }),
        unknown: count => t("reach_unknown_count", { count }),
        pending: count => t("reach_pending_count", { count }),
        paused: count => t("reach_paused_count", { count }),
    };
    return (
        <Card isFullHeight>
            <CardTitle component="h3">{t("Switched on")}</CardTitle>
            <CardBody>
                {checks.length === 0
                    ? (
                        <Empty>
                            {t("Add a Reachability check to an inventory, or to one of its groups, to count its hosts switched on.")}{" "}
                            <To link={{ path: ["checks"], options: {} }}>{t("Checks")}</To>
                        </Empty>
                    )
                    : (
                        <List isPlain>
                            {checks.map(check => {
                                const on = check.ok;
                                return (
                                    <ListItem key={check.id}>
                                        <Flex justifyContent={{ default: "justifyContentSpaceBetween" }} flexWrap={{ default: "nowrap" }} gap={{ default: "gapSm" }}>
                                            <span>
                                                <To link={{ path: ["checks", check.id], options: {} }}>{check.name}</To>{" "}
                                                <Content component="small">{check.group === "all" ? check.inventory : `${check.inventory} / ${check.group}`}</Content>
                                            </span>
                                            <span className="pf-v6-u-text-nowrap">{t("{{on}} of {{total}} on", { on, total: check.hosts })}</span>
                                        </Flex>
                                        {check.hosts > 0 && <ReachBar check={check} />}
                                        <Content component="small">
                                            {check.hosts === 0
                                                ? t("No host of its inventory is in its group yet.")
                                                : reachParts(check).map(({ part, count, link }, index) => (
                                                    <React.Fragment key={part}>
                                                        {index > 0 && " · "}
                                                        <To link={link}>{partText[part](count)}</To>
                                                    </React.Fragment>
                                                ))}
                                            {check.oldest_at !== null && <> · {t("results at most {{age}} old", { age: formatAge(data.now - check.oldest_at) })}</>}
                                        </Content>
                                    </ListItem>
                                );
                            })}
                        </List>
                    )}
                {off > 0 && (
                    <Content component="small">
                        <To link={{ path: ["checks"], options: {} }}>{t("reach_checks_off_count", { count: off })}</To>
                    </Content>
                )}
            </CardBody>
        </Card>
    );
}

function UpcomingCard({ data }: { data: Overview }) {
    const { t, i18n } = useTranslation();
    const { schedules, maintenances } = data.upcoming;
    return (
        <Card isFullHeight>
            <CardTitle component="h3">{t("Coming up")}</CardTitle>
            <CardBody>
                <Title headingLevel="h4" size="md" style={{ marginBlockEnd: "0.5rem" }}>{t("Schedules")}</Title>
                {schedules.length === 0
                    ? <Empty>{t("No schedule is enabled.")}</Empty>
                    : (
                        <List isPlain>
                            {schedules.map(schedule => (
                                <ListItem key={schedule.id}>
                                    <Button variant="link" isInline onClick={() => go("schedules")}>{schedule.name}</Button>{" "}
                                    <Content component="small"><When seconds={schedule.next_at} /> · {schedule.workflow || schedule.template}</Content>
                                </ListItem>
                            ))}
                        </List>
                    )}
                <Title headingLevel="h4" size="md" style={{ marginBlock: "1rem 0.5rem" }}>{t("Maintenance windows")}</Title>
                {maintenances.length === 0
                    ? <Empty>{t("None open or to come.")}</Empty>
                    : (
                        <List isPlain>
                            {maintenances.map(window => (
                                <ListItem key={window.id}>
                                    {window.active && <><Label isCompact color="blue">{t("Under way")}</Label>{" "}</>}
                                    {window.host || window.host_group || t("all hosts")} · {window.inventory}{" "}
                                    <Content component="small">
                                        {window.active
                                            ? t("until {{time}}", { time: formatTime(window.ends_at, i18n.language) })
                                            : t("from {{start}} to {{end}}", { start: formatTime(window.starts_at, i18n.language), end: formatTime(window.ends_at, i18n.language) })}
                                    </Content>
                                </ListItem>
                            ))}
                        </List>
                    )}
            </CardBody>
        </Card>
    );
}

function HostsCard({ data }: { data: Overview }) {
    const { t } = useTranslation();
    const { hosts, updates, compliance } = data;
    const links = figureLinks(data);
    const systems = topSystems(hosts.systems);
    return (
        <Card isFullHeight>
            <CardTitle component="h3">{t("What the hosts are")}</CardTitle>
            <CardBody>
                {hosts.total === 0
                    ? <Empty>{t("No host yet: they come from the inventories that checks use.")}</Empty>
                    : (
                        <DescriptionList isHorizontal isCompact>
                            {systems.map(system => (
                                <DescriptionListGroup key={`${system.name}/${system.other ? 1 : 0}`}>
                                    <DescriptionListTerm>{system.other ? t("Other systems") : system.name || t("Not known yet")}</DescriptionListTerm>
                                    <DescriptionListDescription>{t("hosts_count", { count: system.hosts })}</DescriptionListDescription>
                                </DescriptionListGroup>
                            ))}
                            <DescriptionListGroup>
                                <DescriptionListTerm>{t("Updates")}</DescriptionListTerm>
                                <DescriptionListDescription>
                                    {updates.known === 0
                                        ? t("Not collected yet")
                                        : updates.updates === 0
                                            ? <StatusLabel tone="good">{t("Up to date")}</StatusLabel>
                                            : (
                                                <Flex gap={{ default: "gapSm" }}>
                                                    <To link={links.updates}>{t("updates_on_hosts", { count: updates.updates, hosts: updates.hosts })}</To>
                                                    {updates.security > 0 && (
                                                        <StatusLabel tone="bad">{t("security_updates_count", { count: updates.security })}</StatusLabel>
                                                    )}
                                                </Flex>
                                            )}
                                </DescriptionListDescription>
                            </DescriptionListGroup>
                            {compliance.compliant + compliance.drifted > 0 && (
                                <DescriptionListGroup>
                                    <DescriptionListTerm>{t("Compliance")}</DescriptionListTerm>
                                    <DescriptionListDescription>
                                        {compliance.drifted > 0
                                            ? <To link={links.drifted}><StatusLabel tone="warning">{t("hosts_drifted_count", { count: compliance.drifted })}</StatusLabel></To>
                                            : <StatusLabel tone="good">{t("All compliant")}</StatusLabel>}
                                    </DescriptionListDescription>
                                </DescriptionListGroup>
                            )}
                            {hosts.uptime.known > 0 && (
                                <DescriptionListGroup>
                                    <DescriptionListTerm>{t("Not restarted for {{days}} days", { days: hosts.uptime.days })}</DescriptionListTerm>
                                    <DescriptionListDescription>{t("hosts_of_known", { count: hosts.uptime.longer, known: hosts.uptime.known })}</DescriptionListDescription>
                                </DescriptionListGroup>
                            )}
                        </DescriptionList>
                    )}
            </CardBody>
            <CardFooter>
                <Button variant="link" isInline onClick={() => go("assets")}>{t("Show the assets")}</Button>
            </CardFooter>
        </Card>
    );
}

// Who is looking and what the installation says: the content of the page
// before it had figures, kept at its bottom.
function AccessCard({ session, data }: { session: Session; data: Overview | null }) {
    const { t } = useTranslation();
    const checks = useLoad(() => call<{ checks: Check[] }>("selfcheck"));
    const roles = {
        viewer: {
            name: t("Viewer"),
            allows: t("See the state of the fleet, the history of runs and the collected data."),
        },
        operator: {
            name: t("Operator"),
            allows: t("Everything a viewer can do, plus launching the existing job templates and acknowledging alerts."),
        },
        admin: {
            name: t("Administrator"),
            allows: t("Everything an operator can do, plus configuring projects, inventories, credentials, schedules and notifications."),
        },
    };
    // The page is not shown to an approver without a role.
    const role = roles[session.role ?? "viewer"];
    const approves = session.rights.includes("approve");
    const count = (status: Check["status"]) => checks.data?.checks.filter(check => check.status === status).length ?? 0;
    const controller = data?.controller;

    return (
        <Card>
            <CardTitle component="h2">{t("Your access and the installation")}</CardTitle>
            <CardBody>
                <Grid hasGutter>
                    <GridItem md={6}>
                        <DescriptionList isHorizontal isCompact>
                            <DescriptionListGroup>
                                <DescriptionListTerm>{t("User")}</DescriptionListTerm>
                                <DescriptionListDescription>{session.user}</DescriptionListDescription>
                            </DescriptionListGroup>
                            <DescriptionListGroup>
                                <DescriptionListTerm>{t("Role")}</DescriptionListTerm>
                                <DescriptionListDescription>{approves ? t("{{role}}, approver", { role: role.name }) : role.name}</DescriptionListDescription>
                            </DescriptionListGroup>
                            <DescriptionListGroup>
                                <DescriptionListTerm>{t("Allows")}</DescriptionListTerm>
                                <DescriptionListDescription>
                                    {role.allows}
                                    {approves && <> {t("Also approving the runs of the job templates that need it, except those you launched.")}</>}
                                </DescriptionListDescription>
                            </DescriptionListGroup>
                        </DescriptionList>
                    </GridItem>
                    <GridItem md={6}>
                        <DescriptionList isHorizontal isCompact>
                            <DescriptionListGroup>
                                <DescriptionListTerm>{t("Version")}</DescriptionListTerm>
                                <DescriptionListDescription>{session.version}</DescriptionListDescription>
                            </DescriptionListGroup>
                            <DescriptionListGroup>
                                <DescriptionListTerm>{t("Installation")}</DescriptionListTerm>
                                <DescriptionListDescription>
                                    {checks.loading && <Spinner size="md" aria-label={t("Loading")} />}
                                    {checks.error && <StatusLabel tone="bad">{checks.error.message}</StatusLabel>}
                                    {checks.data && !checks.loading && (
                                        <Flex gap={{ default: "gapSm" }}>
                                            {count("fail") > 0 && <StatusLabel tone="bad">{t("checks_failed_count", { count: count("fail") })}</StatusLabel>}
                                            {count("warn") > 0 && <StatusLabel tone="warning">{t("checks_warning_count", { count: count("warn") })}</StatusLabel>}
                                            <StatusLabel tone="good">{t("checks_passed_count", { count: count("ok") })}</StatusLabel>
                                        </Flex>
                                    )}
                                </DescriptionListDescription>
                            </DescriptionListGroup>
                            {controller && (
                                <DescriptionListGroup>
                                    <DescriptionListTerm>{t("Keeping up")}</DescriptionListTerm>
                                    <DescriptionListDescription>
                                        {controllerTrouble(controller)
                                            ? (
                                                <Flex gap={{ default: "gapSm" }}>
                                                    {controller.damaged > 0 && <StatusLabel tone="bad">{t("Database damaged")}</StatusLabel>}
                                                    {controller.behind > 0 && <StatusLabel tone="bad">{t("cycles_behind_count", { count: controller.behind })}</StatusLabel>}
                                                    {controller.unprepared > 0 && <StatusLabel tone="bad">{t("cycles_unprepared_count", { count: controller.unprepared })}</StatusLabel>}
                                                    {controller.notifications.failed > 0 && (
                                                        <StatusLabel tone="warning">{t("notifications_failed_count", { count: controller.notifications.failed })}</StatusLabel>
                                                    )}
                                                </Flex>
                                            )
                                            : <StatusLabel tone="good">{t("Yes")}</StatusLabel>}
                                    </DescriptionListDescription>
                                </DescriptionListGroup>
                            )}
                        </DescriptionList>
                        <Button variant="link" isInline onClick={() => go("system")} style={{ marginBlockStart: "0.5rem" }}>
                            {t("Show the checks of the system")}
                        </Button>
                    </GridItem>
                </Grid>
            </CardBody>
        </Card>
    );
}

export function OverviewPage({ session }: { session: Session }) {
    const { t, i18n } = useTranslation();
    const [days, setDays] = useStoredState<Window>("fleet-overview-days", readWindow);
    const overview = useLoad(
        () => call<Overview>("overview.get", { days, tz_offset: tzOffset(new Date()) }),
        [days],
    );
    usePolling(overview.reload, POLL, true);
    const data = overview.data;
    const links = data && figureLinks(data);
    const partText = (part: ProblemPart, count: number) => ({
        to_handle: t("to_handle_count", { count }),
        acknowledged: t("acknowledged_count", { count }),
        in_maintenance: t("in_maintenance_count", { count }),
        paused: t("checks_paused_count", { count }),
    })[part];

    return (
        <Flex direction={{ default: "column" }} gap={{ default: "gapMd" }}>
            {overview.error && <Alert variant="danger" isInline title={overview.error.message} />}
            {!data && !overview.error && <Spinner aria-label={t("Loading")} />}
            {data && links && (
                <>
                    <TodoCard data={data} />
                    <Gallery hasGutter minWidths={{ default: "12rem" }}>
                        {/* A host that cannot be reached is expected (switched off): no alarm. */}
                        <Figure title={t("Hosts")} definition={t("The hosts of every inventory, as Fleet last read them. One that cannot be reached is expected, a PC switched off, unless its reachability check says that is a problem.")}
                            value={String(data.hosts.total)} link={links.hosts}>
                            {data.hosts.total === 0
                                ? t("none yet")
                                : (
                                    <>
                                        {data.hosts.unreachable > 0
                                            ? <To link={links.unreachable}>{t("unreachable_count", { count: data.hosts.unreachable })}</To>
                                            : t("all reachable")}
                                        {data.hosts.in_maintenance > 0 && <> · {t("in_maintenance_count", { count: data.hosts.in_maintenance })}</>}
                                    </>
                                )}
                        </Figure>
                        {/* Red only for what nobody has taken in hand yet. */}
                        <Figure title={t("Open problems")} definition={t("Problems confirmed (seen as many times in a row as their check asks) of the checks turned on; of a host that cannot be reached, only its reachability, when its check says that is a problem. Red while some are to handle: neither acknowledged nor in a maintenance window.")}
                            value={String(data.problems.open)} link={links.problems}
                            tone={data.problems.to_handle > 0 ? "bad" : undefined}>
                            {data.problems.open === 0 ? t("none") : problemParts(data.problems).map(({ part, count }) => partText(part, count)).join(" · ")}
                        </Figure>
                        <Figure title={t("Successful runs")} definition={t("Of the runs created in the days shown below that ended, successful or failed, how many succeeded. Check cycles are left out, stopped runs not counted.")}
                            value={formatRate(data.runs.success_rate, i18n.language)} link={links.runs}
                            tone={data.runs.failed > 0 ? "warning" : undefined}>
                            {data.runs.failed > 0
                                ? <To link={links.failed}>{t("failed_count", { count: data.runs.failed })}</To>
                                : t("none failed")}
                            {" · "}{t("runs_in_days", { count: data.runs.created, days })}
                        </Figure>
                        <Figure title={t("Queue")} definition={t("The runs that have not ended: running, queued, or waiting for an approval.")}
                            value={String(queueTotal(data))} link={links.queue}>
                            {[
                                t("running_count", { count: data.runs.queue.running }),
                                t("queued_count", { count: data.runs.queue.queued }),
                                data.runs.queue.pending_approval > 0 ? t("awaiting_approval_count", { count: data.runs.queue.pending_approval }) : "",
                            ].filter(Boolean).join(" · ")}
                        </Figure>
                        <Figure title={t("Security updates")} definition={t("Security updates the hosts lack, as their updates check last found them, and on how many hosts.")}
                            value={data.updates.known === 0 ? "–" : String(data.updates.security)} link={links.security}
                            tone={data.updates.security > 0 ? "bad" : undefined}>
                            {data.updates.known === 0
                                ? t("not collected yet")
                                : t("on_hosts_count", { count: data.updates.security_hosts })}
                        </Figure>
                    </Gallery>
                    <Title headingLevel="h2" size="lg">{t("Right now")}</Title>
                    <Gallery hasGutter minWidths={{ default: "24rem" }}>
                        <ChecksCard data={data} />
                        <ReachabilityCard data={data} />
                        <UpcomingCard data={data} />
                        <HostsCard data={data} />
                    </Gallery>
                    {/* The window counts only here, and in the successful runs, which say it. */}
                    <Flex alignItems={{ default: "alignItemsCenter" }} gap={{ default: "gapMd" }}>
                        <Title headingLevel="h2" size="lg">{t("In the last")}</Title>
                        <ToggleGroup isCompact aria-label={t("Days shown")}>
                            {WINDOWS.map(window => (
                                <ToggleGroupItem key={window} text={t("days_count", { count: window })}
                                    isSelected={days === window} onChange={() => setDays(window)} />
                            ))}
                        </ToggleGroup>
                        {overview.loading && <Spinner size="md" aria-label={t("Loading")} />}
                    </Flex>
                    <Gallery hasGutter minWidths={{ default: "24rem" }}>
                        <RunsCard data={data} days={days} />
                        <AlertsCard data={data} days={days} />
                        <FailingCard data={data} />
                    </Gallery>
                </>
            )}
            <AccessCard session={session} data={data} />
        </Flex>
    );
}
