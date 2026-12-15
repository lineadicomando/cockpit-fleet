import React, { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
    Button,
    Checkbox,
    Content,
    Flex,
    FormGroup,
    FormHelperText,
    FormSelect,
    FormSelectOption,
    Grid,
    GridItem,
    HelperText,
    HelperTextItem,
    InputGroup,
    InputGroupItem,
    ModalVariant,
    Radio,
    Switch,
    TextInput,
} from "@patternfly/react-core";
import { Table, Tbody, Td, Th, Thead, Tr } from "@patternfly/react-table";
import { call } from "../lib/fleet.ts";
import { formatTime } from "../lib/format.ts";
import { useLoad, usePolling } from "../lib/hooks.ts";
import {
    DEFAULT_SHAPE, EVERY_MINUTES, SCHEDULE_LAST, WEEKDAYS, calendarOf, matchesSchedule, scheduleFacets, shapeOf, type Repeat, type Shape,
} from "../lib/schedule.ts";
import { useCan } from "../lib/session.tsx";
import { answerProblem, collectAnswers, storedAnswers, type Answers } from "../lib/survey.ts";
import { allowedInventories, overrideFields, overridesOf } from "../lib/templates.ts";
import { replacedValues, stepName, stepsWithOwnValues, templateGroups, workflowValueFields } from "../lib/workflow.ts";
import type { Inventory, Overlap, Project, Run, Schedule, SchedulePreview, Template, Workflow } from "../lib/types.ts";
import { ConfirmDelete, FormModal, ListState, RunStatusLabel, SectionHeader, message, announceRun, openRun, isActiveRun, When } from "./common.tsx";
import { SearchSelect } from "./SearchSelect.tsx";
import { StatusLabel } from "./StatusLabel.tsx";
import { SurveyAnswers } from "./SurveyEditor.tsx";
import { OverridesSection, WorkflowValuesSection } from "./Overrides.tsx";
import { foundValues } from "../lib/filters.ts";
import { FilterBar, NothingMatches, useListFilters, usePaged } from "./ListView.tsx";
import { ActionsColumn, Alert } from "./pf.tsx";

// The time zones the browser knows, to pick from; the backend checks the name.
const TIME_ZONES: string[] = (Intl as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf?.("timeZone") ?? [];

// When the calendar says, from the backend: the expression is systemd's to read.
function Preview({ calendar, timezone }: { calendar: string; timezone: string }) {
    const { t, i18n } = useTranslation();
    const [preview, setPreview] = useState<SchedulePreview | null>(null);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        setPreview(null);
        setError(null);
        if (!calendar.trim()) return;
        let current = true;
        const timer = window.setTimeout(() => {
            call<SchedulePreview>("schedule.preview", { calendar, timezone: timezone.trim(), count: 5 }).then(
                result => { if (current) setPreview(result) },
                ex => { if (current) setError(message(ex)) });
        }, 400);
        return () => { current = false; window.clearTimeout(timer) };
    }, [calendar, timezone]);

    if (error) return <HelperTextItem variant="error">{error}</HelperTextItem>;
    if (!preview) return null;
    if (preview.next.length === 0) return <HelperTextItem variant="error">{t("This calendar has no time left to run at.")}</HelperTextItem>;
    return (
        <HelperTextItem>
            {t("Next times: {{times}}", { times: preview.next.map(time => formatTime(time, i18n.language)).join(" · ") })}
        </HelperTextItem>
    );
}

function CalendarBuilder({ calendar, onChange }: { calendar: string; onChange: (calendar: string) => void }) {
    const { t } = useTranslation();
    const [shape, setShape] = useState<Shape>(() => calendar ? shapeOf(calendar) : DEFAULT_SHAPE);
    const [cron, setCron] = useState("");
    const [cronError, setCronError] = useState<string | null>(null);

    function change(next: Partial<Shape>) {
        const changed = { ...shape, ...next };
        setShape(changed);
        const expression = calendarOf(changed);
        if (expression !== null) onChange(expression);
    }

    async function convert() {
        setCronError(null);
        try {
            const result = await call<SchedulePreview>("schedule.preview", { cron: cron.trim(), count: 1 });
            setShape(shapeOf(result.calendar));
            onChange(result.calendar);
            setCron("");
        } catch (ex) {
            setCronError(message(ex));
        }
    }

    const repeats: [Repeat, string][] = [
        ["minutes", t("Every few minutes")], ["hourly", t("Every hour")], ["daily", t("Every day")],
        ["weekdays", t("Monday to Friday")], ["weekly", t("Every week")], ["monthly", t("Every month")],
        ["custom", t("Custom expression")],
    ];
    const dayNames: Record<string, string> = {
        Mon: t("Monday"), Tue: t("Tuesday"), Wed: t("Wednesday"), Thu: t("Thursday"), Fri: t("Friday"), Sat: t("Saturday"), Sun: t("Sunday"),
    };
    const withTime = ["daily", "weekdays", "weekly", "monthly"].includes(shape.repeat);

    return (
        <>
            <Grid hasGutter md={4}>
                <GridItem>
                    <FormGroup label={t("Repeat")} fieldId="sch-repeat">
                        <FormSelect id="sch-repeat" value={shape.repeat} onChange={(_e, value) => change({ repeat: value as Repeat })}>
                            {repeats.map(([value, label]) => <FormSelectOption key={value} value={value} label={label} />)}
                        </FormSelect>
                    </FormGroup>
                </GridItem>
                {shape.repeat === "minutes" && (
                    <GridItem>
                        <FormGroup label={t("Every")} fieldId="sch-every">
                            <FormSelect id="sch-every" value={String(shape.every)} onChange={(_e, value) => change({ every: Number(value) })}>
                                {EVERY_MINUTES.map(value => <FormSelectOption key={value} value={String(value)} label={t("minutes_count", { count: value })} />)}
                            </FormSelect>
                        </FormGroup>
                    </GridItem>
                )}
                {shape.repeat === "hourly" && (
                    <GridItem>
                        <FormGroup label={t("At minute")} fieldId="sch-minute">
                            <TextInput id="sch-minute" type="number" min={0} max={59} value={String(shape.minute)} onChange={(_e, value) => change({ minute: Number(value) })} />
                        </FormGroup>
                    </GridItem>
                )}
                {shape.repeat === "weekly" && (
                    <GridItem>
                        <FormGroup label={t("On")} fieldId="sch-weekday">
                            <FormSelect id="sch-weekday" value={shape.weekday} onChange={(_e, value) => change({ weekday: value })}>
                                {WEEKDAYS.map(day => <FormSelectOption key={day} value={day} label={dayNames[day]} />)}
                            </FormSelect>
                        </FormGroup>
                    </GridItem>
                )}
                {shape.repeat === "monthly" && (
                    <GridItem>
                        <FormGroup label={t("On day")} fieldId="sch-day">
                            <TextInput id="sch-day" type="number" min={1} max={28} value={String(shape.day)} onChange={(_e, value) => change({ day: Number(value) })} />
                        </FormGroup>
                    </GridItem>
                )}
                {withTime && (
                    <GridItem>
                        <FormGroup label={t("At")} fieldId="sch-time">
                            <TextInput id="sch-time" type="time" value={shape.time} onChange={(_e, value) => change({ time: value })} />
                        </FormGroup>
                    </GridItem>
                )}
            </Grid>
            <FormGroup label={t("Calendar")} isRequired fieldId="sch-calendar">
                <TextInput id="sch-calendar" value={calendar} isRequired
                    onChange={(_e, value) => { setShape({ ...shape, repeat: "custom" }); onChange(value); }} />
                <FormHelperText>
                    <HelperText>
                        <HelperTextItem>{t("An OnCalendar expression of systemd, such as \"Mon..Fri *-*-* 06:00\" or \"*:0/15\". The builder above writes it; it can also be typed.")}</HelperTextItem>
                    </HelperText>
                </FormHelperText>
            </FormGroup>
            <FormGroup label={t("From a cron line")} fieldId="sch-cron">
                <InputGroup>
                    <InputGroupItem isFill>
                        <TextInput id="sch-cron" value={cron} onChange={(_e, value) => setCron(value)} placeholder="30 6 * * 1-5" />
                    </InputGroupItem>
                    <InputGroupItem>
                        <Button variant="control" onClick={convert} isDisabled={!cron.trim()}>{t("Convert")}</Button>
                    </InputGroupItem>
                </InputGroup>
                {cronError && (
                    <FormHelperText><HelperText><HelperTextItem variant="error">{cronError}</HelperTextItem></HelperText></FormHelperText>
                )}
            </FormGroup>
        </>
    );
}

// The step of a workflow that would wait for a person, if one would: a
// schedule launches only a workflow that needs no approval. The backend checks.
function waitingStep(workflow: Workflow, templates: Template[]): string | null {
    for (const node of workflow.nodes) {
        const template = templates.find(item => item.id === node.template_id);
        if (node.approval !== "none" || (template && template.approval !== "none"))
            return node.name || template?.name || node.id;
    }
    return null;
}

function ScheduleModal({ schedule, templates, workflows, onClose, onDone }: {
    schedule?: Schedule; templates: Template[]; workflows: Workflow[]; onClose: () => void; onDone: () => void;
}) {
    const { t } = useTranslation();
    const [name, setName] = useState(schedule?.name ?? "");
    const [launches, setLaunches] = useState<"template" | "workflow">(schedule?.workflow_id ? "workflow" : "template");
    const [templateId, setTemplateId] = useState(schedule?.template_id ?? "");
    const [workflowId, setWorkflowId] = useState(schedule?.workflow_id ?? "");
    const [inventoryId, setInventoryId] = useState(schedule?.inventory_id ?? "");
    const [calendar, setCalendar] = useState(schedule?.calendar ?? calendarOf(DEFAULT_SHAPE)!);
    const [timezone, setTimezone] = useState(schedule?.timezone ?? "");
    const [enabled, setEnabled] = useState(schedule?.enabled ?? true);
    const [limit, setLimit] = useState(schedule?.limit ?? "");
    const [check, setCheck] = useState(schedule?.check ?? false);
    const [overlap, setOverlap] = useState<Overlap>(schedule?.overlap ?? "skip");
    const [catchUp, setCatchUp] = useState(schedule?.catch_up ?? false);
    const [priority, setPriority] = useState(String(schedule?.priority ?? 0));
    const [delay, setDelay] = useState(String((schedule?.random_delay ?? 0) / 60));
    const template = launches === "template" ? templates.find(item => item.id === templateId) : undefined;
    const workflow = launches === "workflow" ? workflows.find(item => item.id === workflowId) : undefined;
    const waiting = workflow ? waitingStep(workflow, templates) : null;
    const places = useLoad(() => Promise.all([
        call<{ projects: Project[] }>("project.list"),
        call<{ inventories: Inventory[] }>("inventory.list"),
    ]).then(([p, i]) => ({
        projects: new Map(p.projects.map(item => [item.id, item.name])),
        inventories: new Map(i.inventories.map(item => [item.id, item.name])),
        usable: i.inventories.filter(item => !item.starter).map(item => item.id),
    })));
    // The inventories it may launch on besides the default ("" below): none
    // to choose for a template that allows one only, nor for a workflow on its own.
    // With no default, one of them must be chosen.
    const usable = places.data?.usable ?? [];
    const noDefault = template ? template.inventory_id === null : !!workflow?.needs_inventory;
    const inventoryChoices = template
        ? allowedInventories(template, usable).slice(noDefault ? 0 : 1)
        : workflow && !workflow.inventory_id ? (workflow.inventory_ids ?? usable) : [];
    const inventoryName = (id: string) => places.data?.inventories.get(id) ?? id;
    const templateChoices = templateGroups(templates, { project_id: "", inventory_id: "" },
        places.data?.inventories ?? new Map(), places.data?.projects ?? new Map(), "", "project");
    const workflowGroups = [{
        label: "",
        options: [...workflows].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
            .map(item => ({ id: item.id, label: item.name, description: item.description })),
    }];
    const [answers, setAnswers] = useState<Answers>(() => storedAnswers(template, schedule?.answers ?? {}));
    const [fields, setFields] = useState(() => overrideFields(template, schedule?.overrides));
    // A workflow's: its own, else the workflow's, which those that differ replace.
    const ownValues = (chosen: Workflow | undefined, own?: Schedule) => workflowValueFields({
        forks: own?.overrides.forks ?? chosen?.forks, verbosity: own?.overrides.verbosity ?? chosen?.verbosity,
        limit: own?.limit || chosen?.limit,
    });
    const [values, setValues] = useState(() => ownValues(workflow, schedule));

    // A secret is never stored with a schedule: the questions that ask for one are left out.
    const survey = (template?.survey ?? []).filter(field => field.type !== "secret");
    const needsSecret = (template?.survey ?? []).some(field => field.type === "secret" && field.required);

    async function submit() {
        const common = {
            name, calendar: calendar.trim(), timezone: timezone.trim(), enabled, overlap, catch_up: catchUp,
            priority: Number(priority), random_delay: Math.round(Number(delay) * 60),
        };
        // A workflow takes no answers nor tags: they are not sent.
        const params = launches === "workflow"
            ? { ...common, workflow_id: workflowId, inventory_id: inventoryId || null, ...replacedValues(workflow, values) }
            : {
                ...common, template_id: templateId, inventory_id: inventoryId || null,
                limit: limit.trim(), check, answers: collectAnswers(survey, answers),
                ...overridesOf(template, fields),
            };
        await call(schedule ? "schedule.update" : "schedule.create", schedule ? { id: schedule.id, ...params } : params);
        onDone();
        onClose();
    }

    return (
        <FormModal title={schedule ? t("Edit schedule") : t("New schedule")} submitLabel={t("Save")} onSubmit={submit} onClose={onClose} guardClose
            isDisabled={!name.trim() || !calendar.trim() || (noDefault && !inventoryId) || (launches === "workflow"
                ? !workflow || waiting !== null
                : !template || needsSecret || survey.some(field => answerProblem(field, answers[field.name])))}>
            <FormGroup label={t("Launches")} role="radiogroup" isInline fieldId="sch-launches">
                <Radio id="sch-launches-template" name="sch-launches" label={t("Job template")} isChecked={launches === "template"} onChange={() => setLaunches("template")} />
                <Radio id="sch-launches-workflow" name="sch-launches" label={t("Workflow")} isChecked={launches === "workflow"} onChange={() => setLaunches("workflow")} />
            </FormGroup>
            <Grid hasGutter md={6}>
                <GridItem>
                    <FormGroup label={t("Name")} isRequired fieldId="sch-name">
                        <TextInput id="sch-name" value={name} onChange={(_e, value) => setName(value)} isRequired />
                    </FormGroup>
                </GridItem>
                <GridItem>
                    {launches === "workflow" ? (
                        <FormGroup label={t("Workflow")} isRequired fieldId="sch-workflow">
                            <SearchSelect id="sch-workflow" label={t("Workflow")} value={workflowId}
                                onChange={value => {
                                    setWorkflowId(value);
                                    setInventoryId("");
                                    setValues(ownValues(workflows.find(item => item.id === value)));
                                }}
                                groups={workflowGroups} placeholder={t("Choose a workflow")} toggleLabel={t("Show the workflows")}
                                emptyText={t("No workflow matches what was typed")} />
                        </FormGroup>
                    ) : (
                        <FormGroup label={t("Job template")} isRequired fieldId="sch-template">
                            <SearchSelect id="sch-template" label={t("Job template")} value={templateId}
                                groups={templateChoices} placeholder={t("Choose a job template")} toggleLabel={t("Show the job templates")}
                                emptyText={t("No job template matches what was typed")}
                                onChange={value => {
                                    const chosen = templates.find(item => item.id === value);
                                    setTemplateId(value);
                                    setInventoryId("");
                                    setAnswers(storedAnswers(chosen, {}));
                                    setFields(overrideFields(chosen));
                                }} />
                        </FormGroup>
                    )}
                </GridItem>
            </Grid>
            {inventoryChoices.length > 0 && (
                <FormGroup label={t("Inventory")} isRequired={noDefault} fieldId="sch-inventory">
                    <FormSelect id="sch-inventory" value={inventoryId} onChange={(_e, value) => setInventoryId(value)}>
                        {noDefault
                            ? !inventoryId && <FormSelectOption value="" label={t("Choose an inventory")} isPlaceholder />
                            : <FormSelectOption value="" label={template?.inventory_id
                                ? t("{{name}} (default)", { name: inventoryName(template.inventory_id) })
                                : t("Each step's own")} />}
                        {inventoryChoices.filter(id => !template || id !== template.inventory_id)
                            .map(id => <FormSelectOption key={id} value={id} label={inventoryName(id)} />)}
                    </FormSelect>
                </FormGroup>
            )}
            {waiting !== null && <Alert variant="warning" isInline title={t("The step {{step}} of this workflow waits for an approval, so it cannot be scheduled: nobody would be there to give it.", { step: waiting })} />}
            {launches === "workflow" && <Content component="small">{t("A scheduled workflow takes no answers of its own: each step keeps those it has. A step whose job template comes to need an approval fails instead of waiting.")}</Content>}
            {needsSecret && <Alert variant="warning" isInline title={t("This job template asks for a secret at launch, so it cannot be scheduled: a schedule never stores a secret.")} />}
            <CalendarBuilder calendar={calendar} onChange={setCalendar} />
            <FormGroup label={t("Time zone")} fieldId="sch-timezone">
                <TextInput id="sch-timezone" value={timezone} onChange={(_e, value) => setTimezone(value)} list="sch-timezones" placeholder={t("The controller's own")} />
                <datalist id="sch-timezones">
                    {TIME_ZONES.map(zone => <option key={zone} value={zone} />)}
                </datalist>
                <FormHelperText><HelperText><Preview calendar={calendar} timezone={timezone} /></HelperText></FormHelperText>
            </FormGroup>
            {launches === "template" && (
                <>
                    <SurveyAnswers survey={survey} answers={answers} onChange={setAnswers} />
                    <FormGroup label={t("Limit to hosts")} fieldId="sch-limit">
                        <TextInput id="sch-limit" value={limit} onChange={(_e, value) => setLimit(value)} placeholder={template?.limit_hosts || "web01,web02"} />
                        <FormHelperText><HelperText><HelperTextItem>{t("Narrows the template's own limit; it cannot widen it.")}</HelperTextItem></HelperText></FormHelperText>
                    </FormGroup>
                </>
            )}
            {template && <OverridesSection key={template.id} id="sch" template={template} fields={fields} onChange={setFields} />}
            {workflow && <WorkflowValuesSection key={workflow.id} id="sch-values" workflow={workflow} fields={values} onChange={setValues}
                kept={stepsWithOwnValues(workflow.nodes).map(node => stepName(node, { template: id => templates.find(item => item.id === id) }))} />}
            <Grid hasGutter md={4}>
                <GridItem>
                    <FormGroup label={t("If the previous run is not over")} fieldId="sch-overlap">
                        <FormSelect id="sch-overlap" value={overlap} onChange={(_e, value) => setOverlap(value as Overlap)}>
                            <FormSelectOption value="skip" label={t("Skip this time")} />
                            <FormSelectOption value="queue" label={t("Queue this one too")} />
                            <FormSelectOption value="cancel" label={t("Cancel the previous one")} />
                        </FormSelect>
                    </FormGroup>
                </GridItem>
                <GridItem>
                    <FormGroup label={t("Priority in the queue")} fieldId="sch-priority">
                        <TextInput id="sch-priority" type="number" min={-10} max={10} value={priority} onChange={(_e, value) => setPriority(value)} />
                    </FormGroup>
                </GridItem>
                <GridItem>
                    <FormGroup label={t("Random delay, up to (minutes)")} fieldId="sch-delay">
                        <TextInput id="sch-delay" type="number" min={0} max={360} value={delay} onChange={(_e, value) => setDelay(value)} />
                    </FormGroup>
                </GridItem>
            </Grid>
            <FormGroup fieldId="sch-flags" role="group">
                <Checkbox id="sch-catch-up" label={t("When times were missed while the controller was off, launch once at start-up")} isChecked={catchUp} onChange={(_e, value) => setCatchUp(value)} />
                {launches === "template" && <Checkbox id="sch-check" label={t("Dry run: show what would change, change nothing")} isChecked={check} onChange={(_e, value) => setCheck(value)} />}
                <Checkbox id="sch-enabled" label={t("Enabled")} isChecked={enabled} onChange={(_e, value) => setEnabled(value)} />
            </FormGroup>
        </FormModal>
    );
}

function LastTime({ schedule }: { schedule: Schedule }) {
    const { t, i18n } = useTranslation();
    if (!schedule.last_at) return <>{t("Never")}</>;
    const when = formatTime(schedule.last_at, i18n.language);
    let outcome: React.ReactNode;
    if (schedule.last_outcome === "launched" && schedule.last_run_id) {
        outcome = (
            <Button variant="link" isInline onClick={() => openRun(schedule.last_run_id!)}>
                {schedule.last_status ? <RunStatusLabel status={schedule.last_status} /> : t("Run")}
            </Button>
        );
    } else if (schedule.last_outcome === "error") {
        outcome = <StatusLabel tone="bad">{t("Not launched")}</StatusLabel>;
    } else if (schedule.last_outcome === "skipped") {
        outcome = <StatusLabel tone="warning">{t("Skipped: the previous run was not over")}</StatusLabel>;
    } else if (schedule.last_outcome === "missed") {
        outcome = <StatusLabel tone="warning">{t("Missed while the controller was off")}</StatusLabel>;
    }
    return (
        <Flex direction={{ default: "column" }} gap={{ default: "gapXs" }}>
            <span>{when}</span>
            {outcome}
            {schedule.last_error && <Content component="small">{schedule.last_error}</Content>}
        </Flex>
    );
}

export function SchedulesPage() {
    const { t, i18n } = useTranslation();
    const can = useCan();
    const list = useLoad(() => call<{ schedules: Schedule[] }>("schedule.list"));
    const templates = useLoad(() => call<{ templates: Template[] }>("template.list"));
    const workflows = useLoad(() => call<{ workflows: Workflow[] }>("workflow.list"));
    const [creating, setCreating] = useState(false);
    const [editing, setEditing] = useState<Schedule | null>(null);
    const [deleting, setDeleting] = useState<Schedule | null>(null);
    const [running, setRunning] = useState<Schedule | null>(null);
    const [error, setError] = useState<string | null>(null);
    usePolling(list.reload, 3000, list.data?.schedules.some(item => isActiveRun(item.last_status)) ?? false);
    const filters = useListFilters("schedules", scheduleFacets);
    const all = list.data?.schedules ?? [];
    const shown = all.filter(schedule => filters.passes(schedule) && matchesSchedule(schedule, filters.search));
    const paged = usePaged("schedules", shown, [filters.search, filters.selection]);
    const inventoryNames = new Map(all.map(schedule => [schedule.inventory_id ?? "", schedule.inventory]));
    const lastNames: Record<string, string> = {
        failed: t("Last run failed"), active: t("Last run under way"), canceled: t("Last run canceled"),
        successful: t("Last run successful"), not_launched: t("Not launched"), never: t("Never"),
    };
    const menus = [
        filters.menu(all, "kind", t("Launches"), ["template", "workflow"], kind => kind === "template" ? t("Job template") : t("Workflow")),
        filters.menu(all, "inventory", t("Inventory"), foundValues(all, scheduleFacets[1]), id => id ? inventoryNames.get(id) || id : t("Not chosen")),
        filters.menu(all, "enabled", t("State"), ["on", "off"], value => value === "on" ? t("Enabled") : t("Off")),
        filters.menu(all, "last", t("Last time"), SCHEDULE_LAST, value => lastNames[value]),
    ];

    async function act(action: () => Promise<unknown>) {
        setError(null);
        try {
            await action();
        } catch (ex) {
            setError(message(ex));
        }
        list.reload();
    }

    async function runNow(schedule: Schedule) {
        const run = await call<Run>("schedule.run", { id: schedule.id });
        announceRun(run.id, run.title, run.status);
        setRunning(null);
        list.reload();
    }

    return (
        <>
            <SectionHeader title={t("Schedules")}>
                {can("schedule.create") && (
                    <Button variant="primary" onClick={() => setCreating(true)} isDisabled={!templates.data || !workflows.data}>{t("New schedule")}</Button>
                )}
            </SectionHeader>
            {error && <Alert variant="danger" isInline title={error} style={{ marginBottom: "1rem" }} />}
            <ListState loaded={list} isEmpty={data => data.schedules.length === 0}
                emptyTitle={t("No schedules")}
                emptyBody={t("A schedule launches a job template or a workflow at the times of a calendar: every night, every quarter of an hour, on the first of the month. Its runs go through the same queue as the others.")}>
                {data => (
                    <>
                        <FilterBar search={filters.search} onSearch={filters.setSearch}
                            placeholder={t("Name, what it launches, inventory, calendar…")} label={t("Filter schedules")}
                            menus={menus} selection={filters.selection} onSelection={filters.choose}
                            shown={shown.length} total={data.schedules.length} />
                        {shown.length === 0 ? (
                            <NothingMatches title={t("No schedule matches the filters")} onClearAll={filters.clearAll} />
                        ) : (
                            <>
                                {paged.pages("top")}
                                <Table variant="compact" aria-label={t("Schedules")}>
                                    <Thead>
                                        <Tr>
                                            <Th>{t("Name")}</Th><Th>{t("Launches")}</Th><Th>{t("Calendar")}</Th><Th>{t("Next time")}</Th>
                                            <Th>{t("Last time")}</Th><Th>{t("Enabled")}</Th><Th screenReaderText={t("Run now")} /><Th screenReaderText={t("Actions")} />
                                        </Tr>
                                    </Thead>
                                    <Tbody>
                                        {paged.items.map(schedule => (
                                            <Tr key={schedule.id}>
                                                <Td dataLabel={t("Name")}>{schedule.name}</Td>
                                                <Td dataLabel={t("Launches")}>
                                                    {schedule.workflow_id
                                                        ? <>{schedule.workflow} <Content component="small">({t("workflow")})</Content></>
                                                        : schedule.template}
                                                    {schedule.inventory && <Content component="small"> {t("on {{inventory}}", { inventory: schedule.inventory })}</Content>}
                                                </Td>
                                                <Td dataLabel={t("Calendar")}>
                                                    <code>{schedule.calendar}</code>
                                                    {schedule.timezone && <Content component="small"> {schedule.timezone}</Content>}
                                                </Td>
                                                <Td dataLabel={t("Next time")}>
                                                    {schedule.next_at ? <When seconds={schedule.next_at} /> : (schedule.enabled ? t("Never") : t("Off"))}
                                                </Td>
                                                <Td dataLabel={t("Last time")}><LastTime schedule={schedule} /></Td>
                                                <Td dataLabel={t("Enabled")}>
                                                    <Switch id={`sch-switch-${schedule.id}`} aria-label={t("Enabled")} isChecked={schedule.enabled}
                                                        isDisabled={!can("schedule.enable")}
                                                        onChange={(_e, on) => act(() => call(on ? "schedule.enable" : "schedule.disable", { id: schedule.id }))} />
                                                </Td>
                                                <Td isActionCell style={{ whiteSpace: "nowrap" }}>
                                                    {can("schedule.run") && <Button variant="secondary" size="sm" onClick={() => setRunning(schedule)}>{t("Run now")}</Button>}
                                                </Td>
                                                <Td isActionCell>
                                                    {can("schedule.update") && (
                                                        <ActionsColumn items={[
                                                            { title: t("Edit"), onClick: () => setEditing(schedule) },
                                                            { title: t("Delete"), onClick: () => setDeleting(schedule) },
                                                        ]} />
                                                    )}
                                                </Td>
                                            </Tr>
                                        ))}
                                    </Tbody>
                                </Table>
                                {paged.pages("bottom")}
                            </>
                        )}
                    </>
                )}
            </ListState>
            {creating && templates.data && workflows.data && <ScheduleModal templates={templates.data.templates} workflows={workflows.data.workflows} onClose={() => setCreating(false)} onDone={list.reload} />}
            {editing && templates.data && workflows.data && <ScheduleModal schedule={editing} templates={templates.data.templates} workflows={workflows.data.workflows} onClose={() => setEditing(null)} onDone={list.reload} />}
            {running && (
                <FormModal title={t("Run {{name}} now?", { name: running.name })} submitLabel={t("Run now")} variant={ModalVariant.small}
                    onSubmit={() => runNow(running)} onClose={() => setRunning(null)}>
                    <Content component="p">{t("It launches at once what it launches at its times, with its answers; its next time stays as it is.")}</Content>
                </FormModal>
            )}
            {deleting && (
                <ConfirmDelete name={deleting.name} what={t("The schedule is deleted. The runs it launched stay in the history.")}
                    onDelete={async () => { await call("schedule.delete", { id: deleting.id }); setDeleting(null); list.reload(); }}
                    onClose={() => setDeleting(null)} />
            )}
        </>
    );
}
