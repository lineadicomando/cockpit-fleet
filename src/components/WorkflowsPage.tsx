import React, { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
    Button,
    Card,
    CardBody,
    CardExpandableContent,
    CardHeader,
    CardTitle,
    Checkbox,
    Content,
    Flex,
    FlexItem,
    FormGroup,
    FormHelperText,
    FormSelect,
    FormSelectOption,
    Grid,
    GridItem,
    HelperText,
    HelperTextItem,
    Label,
    ModalVariant,
    TextArea,
    TextInput,
    Tooltip,
} from "@patternfly/react-core";
import { Table, Tbody, Td, Th, Thead, Tr } from "@patternfly/react-table";
import { TimesIcon, UserClockIcon } from "@patternfly/react-icons";
import cockpit from "cockpit";
import { call } from "../lib/fleet.ts";
import { formatTime, runDuration } from "../lib/format.ts";
import { useLoad, usePolling, type Loaded } from "../lib/hooks.ts";
import { useCan } from "../lib/session.tsx";
import { collectAnswers, storedAnswers, type Answers } from "../lib/survey.ts";
import { OUTCOMES, outcomesByInventory, type Outcome } from "../lib/templates.ts";
import {
    EACH_STEPS_OWN, PREVIEW_SIZE, allowsInventory, inScope, initiallyFolded, inventoryScope, isWorkflowGroupOpen, lastWorkflowRun, layers, linkState, listWorkflows, nextStepId, plainLink, readWorkflowsView, stepApproval, stepAsksApproval, stepColumns,
    stepNeighbour, stepOutcome, stepProblem, stepSurvey, stepsSummary, swapSteps,
    stepName, templateGroups, withoutWorkflowFilters, withWorkflowGroupsOpen, workflowInventories, workflowInventoriesByName, workflowProjects,
    replacedValues, stepValueFields, stepValues, stepsWithOwnValues, workflowValueFields, workflowValues,
    type StepCell, type StepValueFields, type StepScope, type WorkflowGroup, type WorkflowNames, type WorkflowSort, type WorkflowsView, type WorkflowTrait,
} from "../lib/workflow.ts";
import { rowInventory } from "../lib/listview.ts";
import { parseVariables } from "../lib/variables.ts";
import type { ApprovalMode, Inventory, Project, Run, Schedule, StepCondition, Template, VariableSet, Workflow, WorkflowEdge, WorkflowProgress, WorkflowRun, StepState } from "../lib/types.ts";
import { ApprovalModeField, ApprovalModeLabel } from "./ApprovalsPage.tsx";
import { ExtraVariablesField, SetOrderField } from "./VariablesPage.tsx";
import { WorkflowValuesFields, WorkflowValuesSection } from "./Overrides.tsx";
import { ConfirmDelete, FormModal, InventoryOutcomes, ListState, RunStatusLabel, SectionHeader, StaleAlert, message, announceRun, openRun, isActiveRun, When } from "./common.tsx";
import { StatusLabel, type Tone } from "./StatusLabel.tsx";
import { MultiSearchSelect, SearchSelect } from "./SearchSelect.tsx";
import { SurveyAnswers } from "./SurveyEditor.tsx";
import { StepsShape } from "./WorkflowGraph.tsx";
import { FilterChips, GroupByChoice, GroupRow, NothingMatches, useStoredView } from "./ListView.tsx";
import { ActionsColumn, Alert, SearchInput } from "./pf.tsx";
import { useOutcomeNames } from "./TemplatesPage.tsx";

interface StepDraft {
    id: string;
    name: string;
    template_id: string;
    limit: string;
    ignoreLimit: boolean;
    values: StepValueFields;
    approval: ApprovalMode;
    answers: Answers;
    after: { from: string; condition: StepCondition }[];
}

function toDrafts(workflow: Workflow | undefined, templates: Template[]): StepDraft[] {
    if (!workflow) return [{ id: "s1", name: "", template_id: "", limit: "", ignoreLimit: false, values: stepValueFields({}), approval: "none", answers: {}, after: [] }];
    return workflow.nodes.map(node => ({
        id: node.id, name: node.name, template_id: node.template_id, limit: node.limit, ignoreLimit: !!node.ignore_limit, values: stepValueFields(node), approval: node.approval,
        answers: storedAnswers(templates.find(item => item.id === node.template_id), node.answers),
        after: workflow.edges.filter(edge => edge.to === node.id).map(edge => ({ from: edge.from, condition: edge.condition })),
    }));
}

function useConditions() {
    const { t } = useTranslation();
    return { success: t("succeeds"), failure: t("fails"), always: t("ends, either way") } as Record<StepCondition, string>;
}

// The steps of a workflow in columns, one after the other: those of a column may
// start together, or be alternatives, a step reached only when one before it fails.
export function StepColumns({ columns }: { columns: StepCell[][] }) {
    const { t } = useTranslation();
    const branchText = { failure: t("if it fails"), always: t("anyway") };
    const waits = { confirm: t("Waits for a confirmation"), other: t("Waits for another person's approval") };
    const waitsAside = { confirm: t("waits for a confirmation"), other: t("waits for another person's approval") };
    const step = (cell: StepCell) => {
        const label = (
            <Label isCompact variant={cell.branch ? "outline" : "filled"} color={cell.branch === "failure" ? "red" : "grey"}
                icon={cell.approval !== "none" ? <UserClockIcon /> : undefined}>
                {cell.name}
                {cell.branch && <span className="pf-v6-u-text-color-subtle"> · {branchText[cell.branch]}</span>}
                {cell.approval !== "none" && <span className="pf-v6-screen-reader"> ({waitsAside[cell.approval]})</span>}
            </Label>
        );
        return <React.Fragment key={cell.id}>{cell.approval !== "none" ? <Tooltip content={waits[cell.approval]}>{label}</Tooltip> : label}</React.Fragment>;
    };
    return (
        <ol className="fleet-step-columns" aria-label={t("Steps in order")}>
            {columns.map((column, index) => (
                <li key={index}>{column.length > 1 ? <span className="fleet-step-together">{column.map(step)}</span> : column.map(step)}</li>
            ))}
        </ol>
    );
}

// Where the fields of a step are, in the form.
const stepFields = (id: string) => `wf-${id}-step`;

// A step trades places with the one before it (-1) or after it (1) in a chain,
// from its card in the graph or from its fields; the button keeps the focus.
type MoveStep = (id: string, way: -1 | 1, where: "graph" | "fields") => void;
const moveButton = (id: string, way: -1 | 1, where: "graph" | "fields") => `wf-${id}-${where}-${way < 0 ? "earlier" : "later"}`;
const draftEdges = (steps: StepDraft[]): WorkflowEdge[] =>
    steps.flatMap(step => step.after.filter(link => link.from).map(link => ({ from: link.from, to: step.id, condition: link.condition })));

function MoveButtons({ id, name, edges, where, onMove }: { id: string; name: string; edges: WorkflowEdge[]; where: "graph" | "fields"; onMove: MoveStep }) {
    const { t } = useTranslation();
    const glyphs = where === "graph" ? ["←", "→"] : ["↑", "↓"];
    return (
        <>
            {([-1, 1] as const).map((way, index) => stepNeighbour(edges, id, way) && (
                <Button key={way} id={moveButton(id, way, where)} variant="plain" hasNoPadding onClick={() => onMove(id, way, where)}
                    aria-label={way < 0 ? t("Move {{name}} earlier", { name }) : t("Move {{name}} later", { name })}>{glyphs[index]}</Button>
            ))}
        </>
    );
}

// The steps of the workflow being edited, as its graph where it fits, else in
// columns. A step's name leads to its fields below.
function StepsPreview({ steps, templates, onMove, onShow }: { steps: StepDraft[]; templates: Template[]; onMove: MoveStep; onShow: (id: string) => void }) {
    const { t } = useTranslation();
    const conditions = useConditions();
    const edges = draftEdges(steps);
    const name = (step: StepDraft) => step.name || templates.find(item => item.id === step.template_id)?.name || step.id;
    const approval = (step: StepDraft) => stepApproval(step, id => templates.find(item => item.id === id));
    const byId = new Map(steps.map(step => [step.id, step]));
    const columns = layers(steps.map(step => step.id), edges);
    const card = (id: string) => {
        const step = byId.get(id)!;
        const after = plainLink(id, columns, edges) ? [] : edges.filter(edge => edge.to === id && byId.has(edge.from));
        const mode = approval(step);
        return (
            <Card isCompact className="fleet-wf-step">
                <CardTitle>
                    <Flex flexWrap={{ default: "nowrap" }} gap={{ default: "gapSm" }} alignItems={{ default: "alignItemsCenter" }}>
                        <FlexItem grow={{ default: "grow" }}><Button variant="link" isInline onClick={() => onShow(id)}>{name(step)}</Button></FlexItem>
                        <MoveButtons id={id} name={name(step)} edges={edges} where="graph" onMove={onMove} />
                    </Flex>
                </CardTitle>
                {(mode !== "none" || after.length > 0) && (
                    <CardBody>
                        {mode !== "none" && <ApprovalModeLabel mode={mode} color="orange" />}
                        {after.map(edge => (
                            <Content key={edge.from} component="small" style={{ display: "block" }}>
                                {t("after {{step}}, if it {{condition}}", { step: name(byId.get(edge.from)!), condition: conditions[edge.condition] })}
                            </Content>
                        ))}
                    </CardBody>
                )}
            </Card>
        );
    };
    return (
        <StepsShape nodes={steps.map(step => step.id)} edges={edges} graph size={PREVIEW_SIZE} card={card} state={() => "waiting"}
            list={<StepColumns columns={stepColumns(steps, edges, name, approval)} />} />
    );
}

interface Choices {
    templates: Template[];
    projects: Project[];
    inventories: Inventory[];
    sets: VariableSet[];
}

function StepEditor({ step, steps, templates, scope, inventories, projects, folded, onFold, onChange, onRemove, onMove }: {
    step: StepDraft;
    steps: StepDraft[];
    templates: Template[];
    scope: StepScope;
    inventories: Map<string, string>;
    projects: Map<string, string>;
    folded: boolean;
    onFold: (folded: boolean) => void;
    onChange: (step: StepDraft) => void;
    onRemove?: () => void;
    onMove: MoveStep;
}) {
    const { t } = useTranslation();
    const conditions = useConditions();
    const template = templates.find(item => item.id === step.template_id);
    const others = steps.filter(other => other.id !== step.id);
    const label = (other: StepDraft) => other.name || templates.find(item => item.id === other.template_id)?.name || other.id;
    const needsSecret = (template?.survey ?? []).some(field => field.type === "secret" && field.required);
    const outside = !!template && !inScope(template, scope);
    // The one chosen stays in the list when it no longer fits, to be seen and changed.
    const offered = templates.filter(item => inScope(item, scope) || item.id === step.template_id);
    const groups = templateGroups(offered, scope, inventories, projects, t("Chosen at launch"));
    // Where it runs: the workflow's inventory, one it lists, else its template's default.
    const listed = scope.inventory_ids ?? [];
    const runsOn = listed.length ? "" : scope.inventory_id || template?.inventory_id || "";
    const inventory = runsOn ? inventories.get(runsOn) ?? runsOn : "";
    const among = listed.map(id => inventories.get(id) ?? id).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).join(", ");
    const name = label(step);
    const problem = folded && stepProblem(step, template, scope);

    return (
        // The card of a step in the preview leads here (stepFields); folded, its header alone.
        <Card isCompact isExpanded={!folded} id={stepFields(step.id)} tabIndex={-1}>
            <CardHeader onExpand={() => onFold(!folded)}
                toggleButtonProps={{ id: `wf-${step.id}-fold`, "aria-label": folded ? t("Show the fields of {{name}}", { name }) : t("Hide the fields of {{name}}", { name }), "aria-expanded": !folded }}
                actions={{ hasNoOffset: true, actions: (
                    <Flex gap={{ default: "gapMd" }} alignItems={{ default: "alignItemsCenter" }} flexWrap={{ default: "nowrap" }}>
                        {problem && <Label color="red" isCompact>{t("To complete")}</Label>}
                        <MoveButtons id={step.id} name={name} edges={draftEdges(steps)} where="fields" onMove={onMove} />
                        {onRemove && !folded && <FlexItem><Button variant="link" isDanger isInline onClick={onRemove}>{t("Remove")}</Button></FlexItem>}
                    </Flex>
                ) }}>
                {/* The title folds it too, by mouse; the keyboard has the toggle. */}
                <CardTitle className="fleet-wf-fold-title" onClick={() => onFold(!folded)}>
                    {t("Step {{id}}", { id: step.id })}{name !== step.id && ` · ${name}`}
                </CardTitle>
            </CardHeader>
            <CardExpandableContent>
            <CardBody>
                <Flex direction={{ default: "column" }} gap={{ default: "gapMd" }}>
                <Grid hasGutter md={6}>
                    <GridItem>
                        <FormGroup label={t("Job template")} isRequired fieldId={`wf-${step.id}-template`}>
                            <SearchSelect id={`wf-${step.id}-template`} label={t("Job template")} value={step.template_id}
                                groups={groups} placeholder={t("Choose a job template")} toggleLabel={t("Show the job templates")}
                                emptyText={t("No job template matches what was typed")}
                                onChange={value => onChange({ ...step, template_id: value, answers: storedAnswers(templates.find(item => item.id === value), {}) })} />
                            {template && (
                                <FormHelperText><HelperText><HelperTextItem>
                                    {inventory
                                        ? t("Runs on the inventory {{inventory}}.", { inventory })
                                        : among
                                            ? t("Runs on the inventory chosen at launch, among {{inventories}}.", { inventories: among })
                                            : t("Runs on the inventory chosen at launch: the job template has no default.")}
                                </HelperTextItem></HelperText></FormHelperText>
                            )}
                        </FormGroup>
                    </GridItem>
                    <GridItem>
                        <FormGroup label={t("Name")} fieldId={`wf-${step.id}-name`}>
                            <TextInput id={`wf-${step.id}-name`} value={step.name} placeholder={template?.name} onChange={(_e, value) => onChange({ ...step, name: value })} />
                        </FormGroup>
                    </GridItem>
                </Grid>
                {outside && <Alert variant="danger" isInline title={t("This job template is not of the project or the inventory of the workflow: choose another one.")} />}
                {needsSecret && <Alert variant="warning" isInline title={t("This job template asks for a secret at launch, so it cannot be a step: a workflow never stores a secret.")} />}
                <Grid hasGutter>
                    <GridItem md={6}>
                        <FormGroup label={t("Limit to hosts")} fieldId={`wf-${step.id}-limit`}>
                            <TextInput id={`wf-${step.id}-limit`} value={step.limit} placeholder={template?.limit_hosts || "web01,web02"} onChange={(_e, value) => onChange({ ...step, limit: value })} />
                            {template && (
                                <FormHelperText><HelperText><HelperTextItem>
                                    {inventory
                                        ? t("Hosts or groups of {{inventory}}, to narrow the job template's; empty for all of them.", { inventory })
                                        : t("Hosts or groups of the inventory chosen at launch, to narrow the job template's; empty for all of them.")}
                                </HelperTextItem></HelperText></FormHelperText>
                            )}
                        </FormGroup>
                    </GridItem>
                    <GridItem md={6}>
                        <StepValues id={`wf-${step.id}`} fields={step.values} onChange={values => onChange({ ...step, values })} />
                    </GridItem>
                </Grid>
                <Checkbox id={`wf-${step.id}-ignore-limit`} label={t("Ignore the workflow's limit")} isChecked={step.ignoreLimit}
                    onChange={(_e, checked) => onChange({ ...step, ignoreLimit: checked })}
                    description={t("For a step on other hosts than the rest, such as a report on localhost.")} />
                <SurveyAnswers survey={stepSurvey(template)} answers={step.answers} onChange={answers => onChange({ ...step, answers })} />
                <ApprovalModeField id={`wf-${step.id}-approval`} value={step.approval} floor={template?.approval ?? "none"}
                    onChange={approval => onChange({ ...step, approval })} />
                <FormGroup label={t("Runs after")} fieldId={`wf-${step.id}-after`} role="group">
                    {step.after.map((link, index) => (
                        <Grid key={index} hasGutter style={{ marginBlockEnd: "0.5rem" }}>
                            <GridItem span={6}>
                            <FormSelect aria-label={t("Step before")} value={link.from}
                                onChange={(_e, value) => onChange({ ...step, after: step.after.map((item, at) => at === index ? { ...item, from: value } : item) })}>
                                <FormSelectOption value="" label={t("Choose a step")} isPlaceholder />
                                {others.map(other => <FormSelectOption key={other.id} value={other.id} label={label(other)} />)}
                            </FormSelect>
                            </GridItem>
                            <GridItem span={5}>
                            <FormSelect aria-label={t("When it")} value={link.condition}
                                onChange={(_e, value) => onChange({ ...step, after: step.after.map((item, at) => at === index ? { ...item, condition: value as StepCondition } : item) })}>
                                {(Object.keys(conditions) as StepCondition[]).map(condition => <FormSelectOption key={condition} value={condition} label={conditions[condition]} />)}
                            </FormSelect>
                            </GridItem>
                            <GridItem span={1}>
                                <Button variant="plain" icon={<TimesIcon />} aria-label={t("Remove")} onClick={() => onChange({ ...step, after: step.after.filter((_item, at) => at !== index) })} />
                            </GridItem>
                        </Grid>
                    ))}
                    {others.length > 0 && (
                        <Button variant="link" isInline onClick={() => onChange({ ...step, after: [...step.after, { from: "", condition: "success" }] })}>{t("Add a step it follows")}</Button>
                    )}
                    <FormHelperText><HelperText><HelperTextItem>
                        {step.after.length === 0 ? t("It runs as soon as the workflow is launched.") : t("It runs once all these steps have ended, if one of them ended as said.")}
                    </HelperTextItem></HelperText></FormHelperText>
                </FormGroup>
                </Flex>
            </CardBody>
            </CardExpandableContent>
        </Card>
    );
}

// Forks and output detail of one step: they win over the workflow's and the launch's.
function StepValues({ id, fields, onChange }: { id: string; fields: StepValueFields; onChange: (fields: StepValueFields) => void }) {
    const { t } = useTranslation();
    return (
        <>
            <Grid hasGutter md={6}>
                <GridItem>
                    <FormGroup label={t("Hosts in parallel (forks)")} fieldId={`${id}-forks`}>
                        <TextInput id={`${id}-forks`} type="number" min={1} value={fields.forks} placeholder={t("The workflow's")}
                            onChange={(_e, value) => onChange({ ...fields, forks: value })} />
                    </FormGroup>
                </GridItem>
                <GridItem>
                    <FormGroup label={t("Output detail")} fieldId={`${id}-verbosity`}>
                        <FormSelect id={`${id}-verbosity`} value={fields.verbosity} onChange={(_e, value) => onChange({ ...fields, verbosity: value })}>
                            <FormSelectOption value="" label={t("The workflow's")} />
                            <FormSelectOption value="0" label={t("Normal")} />
                            <FormSelectOption value="1" label="-v" />
                            <FormSelectOption value="2" label="-vv" />
                            <FormSelectOption value="3" label="-vvv" />
                            <FormSelectOption value="4" label="-vvvv" />
                        </FormSelect>
                    </FormGroup>
                </GridItem>
            </Grid>
            <HelperText><HelperTextItem>
                {t("Of this step alone: they win over the workflow's and the launch's; empty, the workflow's, else the job template's.")}
            </HelperTextItem></HelperText>
        </>
    );
}

function WorkflowModal({ workflow, choices, onClose, onDone }: { workflow?: Workflow; choices: Choices; onClose: () => void; onDone: () => void }) {
    const { t } = useTranslation();
    const templates = choices.templates;
    const [name, setName] = useState(workflow?.name ?? "");
    const [description, setDescription] = useState(workflow?.description ?? "");
    const [projectId, setProjectId] = useState(workflow?.project_id ?? "");
    // One inventory is the workflow's own, several those a launch chooses from.
    const [chosen, setChosen] = useState<string[]>(workflow?.inventory_id ? [workflow.inventory_id] : workflow?.launch_inventory_ids ?? []);
    const scope: StepScope = { project_id: projectId, ...inventoryScope(chosen) };
    const inventories = new Map(choices.inventories.map(item => [item.id, item.name]));
    const projects = new Map(choices.projects.map(item => [item.id, item.name]));
    const [steps, setSteps] = useState<StepDraft[]>(() => toDrafts(workflow, templates));
    const [folded, setFolded] = useState<Set<string>>(() => initiallyFolded(workflow));
    const fold = (id: string, value: boolean) => setFolded(now => {
        const next = new Set(now);
        if (value) next.add(id); else next.delete(id);
        return next;
    });
    const [setIds, setSetIds] = useState<string[]>(workflow?.variable_set_ids ?? []);
    const [extraVars, setExtraVars] = useState(workflow && Object.keys(workflow.extra_vars ?? {}).length ? JSON.stringify(workflow.extra_vars, null, 2) : "");
    const [values, setValues] = useState(() => workflowValueFields(workflow));

    const invalid = !name.trim() || steps.some(step => stepProblem(step, templates.find(item => item.id === step.template_id), scope));

    async function submit() {
        const vars = parseVariables(extraVars);
        if (vars === null) throw new Error(t("Extra variables must be a JSON object, for example {\"version\": \"1.2\"}."));
        const nodes = steps.map(step => ({
            id: step.id, name: step.name.trim(), template_id: step.template_id, limit: step.limit.trim(),
            ...(step.ignoreLimit ? { ignore_limit: true } : {}), ...stepValues(step.values), approval: step.approval,
            answers: collectAnswers(stepSurvey(templates.find(item => item.id === step.template_id)), step.answers),
        }));
        const edges = draftEdges(steps);
        const params = {
            name, description, project_id: scope.project_id || null, inventory_id: scope.inventory_id || null,
            launch_inventory_ids: scope.inventory_ids ?? [], nodes, edges,
            extra_vars: vars, variable_set_ids: setIds, ...workflowValues(values),
        };
        await call(workflow ? "workflow.update" : "workflow.create", workflow ? { id: workflow.id, ...params } : params);
        onDone();
        onClose();
    }

    // The button pressed follows its step; at an end, the other one takes the focus.
    const moving = useRef<{ id: string; way: -1 | 1; where: "graph" | "fields" } | null>(null);
    useEffect(() => {
        const last = moving.current;
        if (!last) return;
        moving.current = null;
        (document.getElementById(moveButton(last.id, last.way, last.where))
            ?? document.getElementById(moveButton(last.id, last.way < 0 ? 1 : -1, last.where)))?.focus();
    }, [steps]);
    const move: MoveStep = (id, way, where) => {
        const other = stepNeighbour(draftEdges(steps), id, way);
        if (!other) return;
        moving.current = { id, way, where };
        setSteps(swapSteps(steps, id, other));
    };

    // Those every step chosen allows; one chosen that no longer fits stays, to be seen and removed.
    const stepTemplates = steps.map(step => templates.find(item => item.id === step.template_id)).filter((item): item is Template => !!item);
    const inventoryOptions = choices.inventories
        .filter(item => chosen.includes(item.id) || stepTemplates.every(template => allowsInventory(template, item.id)))
        .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
        .map(item => ({ id: item.id, label: item.name }));

    // A step's name in the preview opens its fields, then, once they are drawn, leads to them.
    const [shown, setShown] = useState<{ id: string } | null>(null);
    useEffect(() => {
        if (!shown) return;
        const fields = document.getElementById(stepFields(shown.id));
        fields?.scrollIntoView?.({ block: "start", behavior: "smooth" });
        fields?.focus({ preventScroll: true });
    }, [shown]);
    const show = (id: string) => {
        fold(id, false);
        setShown({ id });
    };
    const anyFolded = steps.some(step => folded.has(step.id));

    function remove(id: string) {
        setSteps(steps.filter(step => step.id !== id).map(step => ({ ...step, after: step.after.filter(link => link.from !== id) })));
    }

    return (
        <FormModal title={workflow ? t("Edit workflow") : t("New workflow")} submitLabel={t("Save")} onSubmit={submit} onClose={onClose} guardClose isDisabled={invalid}
            variant={ModalVariant.large}>
            <FormGroup label={t("Name")} isRequired fieldId="wf-name">
                <TextInput id="wf-name" value={name} onChange={(_e, value) => setName(value)} isRequired />
            </FormGroup>
            <FormGroup label={t("Description")} fieldId="wf-description">
                <TextArea id="wf-description" value={description} onChange={(_e, value) => setDescription(value)} rows={2} />
            </FormGroup>
            <Grid hasGutter md={6}>
                <GridItem>
                    <FormGroup label={t("Project")} fieldId="wf-project">
                        <FormSelect id="wf-project" value={projectId} onChange={(_e, value) => setProjectId(value)}>
                            <FormSelectOption value="" label={t("Any project")} />
                            {choices.projects.map(item => <FormSelectOption key={item.id} value={item.id} label={item.name} />)}
                        </FormSelect>
                    </FormGroup>
                </GridItem>
                <GridItem>
                    <FormGroup label={t("Inventories")} fieldId="wf-inventory">
                        <MultiSearchSelect id="wf-inventory" label={t("Inventories")} values={chosen} onChange={setChosen}
                            groups={[{ label: "", options: inventoryOptions }]} placeholder={t("Any inventory")}
                            toggleLabel={t("Show the inventories")} emptyText={t("No inventory that every step allows matches what was typed")} />
                        <FormHelperText><HelperText><HelperTextItem>
                            {chosen.length === 0
                                ? t("None: a launch may choose any inventory every step allows, or leave each step on its own.")
                                : chosen.length === 1
                                    ? t("Every step runs on this inventory.")
                                    : t("Every launch chooses one of these inventories, and every step runs on it.")}
                        </HelperTextItem></HelperText></FormHelperText>
                    </FormGroup>
                </GridItem>
            </Grid>
            <FormHelperText><HelperText><HelperTextItem>
                {t("With a project, only its job templates can be steps; with inventories, only job templates that allow every one of them.")}
            </HelperTextItem></HelperText></FormHelperText>
            <SetOrderField sets={choices.sets} ids={setIds} onChange={setSetIds} fieldId="wf-varsets"
                help={t("Every step takes them in this order, after its job template's variables and before the extra variables below: a later one wins.")} />
            <ExtraVariablesField id="wf-vars" value={extraVars} onChange={setExtraVars} placeholder={'{\n  "wf_tolerant": true\n}'}
                help={t("A JSON object, for every step: it wins over its job template's variables; the answers of a step and what earlier steps pass on win over it. Launched on its own, a job template has none of these. Not for secrets: they go among the secret variables of a set.")} />
            <FormGroup label={t("Values for every step")} fieldId="wf-values" role="group">
                <WorkflowValuesFields id="wf-values" fields={values} onChange={setValues}
                    kept={steps.filter(step => Object.keys(stepValues(step.values)).length > 0)
                        .map(step => step.name.trim() || templates.find(item => item.id === step.template_id)?.name || step.id)} />
            </FormGroup>
            <Content component="small">{t("Each step passes on to the steps after it the variables its playbook sets with set_stats (with per_host: false). They are kept in clear with the run: not for secrets.")}</Content>
            {steps.length > 1 && (
                <FormGroup label={t("Steps in order")} fieldId="wf-shape" role="group">
                    <StepsPreview steps={steps} templates={templates} onMove={move} onShow={show} />
                </FormGroup>
            )}
            {steps.length > 1 && (
                <div>
                    <Button variant="link" isInline onClick={() => setFolded(anyFolded ? new Set() : new Set(steps.map(step => step.id)))}>
                        {anyFolded ? t("Expand all") : t("Collapse all")}
                    </Button>
                </div>
            )}
            {steps.map(step => (
                <StepEditor key={step.id} step={step} steps={steps} templates={templates} scope={scope} inventories={inventories} projects={projects}
                    folded={folded.has(step.id)} onFold={value => fold(step.id, value)}
                    onChange={changed => setSteps(steps.map(item => item.id === step.id ? changed : item))}
                    onRemove={steps.length > 1 ? () => remove(step.id) : undefined} onMove={move} />
            ))}
            <div>
                <Button variant="secondary" onClick={() => {
                    const last = steps[steps.length - 1];
                    const id = nextStepId(steps.map(step => step.id));
                    setSteps([...steps, { id, name: "", template_id: "", limit: "", ignoreLimit: false, values: stepValueFields({}), approval: "none", answers: {}, after: last ? [{ from: last.id, condition: "success" }] : [] }]);
                    // An id may come back from a step removed folded: a step added opens.
                    fold(id, false);
                }}>{t("Add a step")}</Button>
            </div>
        </FormModal>
    );
}

// The filters and the grouping above the list of workflows.
function WorkflowsToolbar({ view, onChange, projects, inventories, groups, shown, total }: {
    view: WorkflowsView;
    onChange: (view: WorkflowsView) => void;
    // Those that some workflow uses.
    projects: { id: string; name: string }[];
    inventories: { id: string; name: string }[];
    groups: WorkflowGroup[];
    shown: number;
    total: number;
}) {
    const { t } = useTranslation();
    const outcomeNames = useOutcomeNames();
    const set = (change: Partial<WorkflowsView>) => onChange({ ...view, ...change });
    const traitNames: Record<Exclude<WorkflowTrait, "">, string> = {
        approval: t("With approval"), choose: t("Inventory chosen at launch"), scheduled: t("Scheduled"), unscheduled: t("Not scheduled"),
    };
    const nameIn = (items: { id: string; name: string }[], id: string) => items.find(item => item.id === id)?.name ?? "";
    const allOpen = groups.every(group => isWorkflowGroupOpen(view, group));
    const chip = (key: string, text: string, clear: Partial<WorkflowsView>) => ({ key, text, onClear: () => set(clear) });
    const chips = [
        ...(view.search.trim() ? [chip("search", t("Text: {{text}}", { text: view.search.trim() }), { search: "" })] : []),
        ...(view.project ? [chip("project", t("Project: {{value}}", { value: nameIn(projects, view.project) }), { project: "" })] : []),
        ...(view.inventory ? [chip("inventory", t("Inventory: {{value}}", { value: nameIn(inventories, view.inventory) }), { inventory: "" })] : []),
        ...(view.trait ? [chip("trait", traitNames[view.trait], { trait: "" })] : []),
        ...(view.outcome ? [chip("outcome", outcomeNames[view.outcome], { outcome: "" })] : []),
    ];

    return (
        <div style={{ marginBlockEnd: "1rem" }}>
            <Flex gap={{ default: "gapSm" }} alignItems={{ default: "alignItemsCenter" }}>
                <FlexItem style={{ width: "18rem" }}>
                    <SearchInput aria-label={t("Filter workflows")} placeholder={t("Name, description, step, project, inventory…")} value={view.search}
                        onChange={(_e, value) => set({ search: value })} onClear={() => set({ search: "" })} />
                </FlexItem>
                {projects.length > 1 && (
                    <FlexItem style={{ width: "12rem" }}>
                        <FormSelect aria-label={t("Project")} value={view.project} onChange={(_e, value) => set({ project: value })}>
                            <FormSelectOption value="" label={t("Every project")} />
                            {projects.map(item => <FormSelectOption key={item.id} value={item.id} label={item.name} />)}
                        </FormSelect>
                    </FlexItem>
                )}
                {inventories.length > 1 && (
                    <FlexItem style={{ width: "12rem" }}>
                        <FormSelect aria-label={t("Inventory")} value={view.inventory} onChange={(_e, value) => set({ inventory: value })}>
                            <FormSelectOption value="" label={t("Every inventory")} />
                            {inventories.map(item => <FormSelectOption key={item.id} value={item.id} label={item.name} />)}
                        </FormSelect>
                    </FlexItem>
                )}
                <FlexItem style={{ width: "14rem" }}>
                    <FormSelect aria-label={t("Filter by feature")} value={view.trait} onChange={(_e, value) => set({ trait: value as WorkflowTrait })}>
                        <FormSelectOption value="" label={t("Any feature")} />
                        {Object.entries(traitNames).map(([value, label]) => <FormSelectOption key={value} value={value} label={label} />)}
                    </FormSelect>
                </FlexItem>
                <FlexItem style={{ width: "13rem" }}>
                    <FormSelect aria-label={t("Filter by last run")} value={view.outcome} onChange={(_e, value) => set({ outcome: value as WorkflowsView["outcome"] })}>
                        <FormSelectOption value="" label={t("Any outcome")} />
                        {OUTCOMES.map(item => <FormSelectOption key={item} value={item} label={outcomeNames[item]} />)}
                    </FormSelect>
                </FlexItem>
                <GroupByChoice id="wf-group-by" value={view.groupBy} onChange={groupBy => set({ groupBy })}
                    options={[["project", t("Project")], ["inventory", t("Inventory")], ["outcome", t("Last run")], ["none", t("No grouping")]]}
                    groups={groups.length} allOpen={allOpen} onToggleAll={() => onChange(withWorkflowGroupsOpen(view, groups, !allOpen))} />
            </Flex>
            <FilterChips chips={chips} onClearAll={() => onChange(withoutWorkflowFilters(view))} shown={shown} total={total} />
        </div>
    );
}

export function WorkflowsPage() {
    const { t, i18n } = useTranslation();
    const can = useCan();
    const outcomeNames = useOutcomeNames();
    const [stored, setView] = useStoredView("workflows-view", readWorkflowsView);
    const list = useLoad(() => call<{ workflows: Workflow[] }>("workflow.list"));
    const templates = useLoad(() => call<{ templates: Template[] }>("template.list"));
    const schedules = useLoad(() => call<{ schedules: Schedule[] }>("schedule.list"));
    const places = useLoad(() => Promise.all([
        call<{ projects: Project[] }>("project.list"),
        call<{ inventories: Inventory[] }>("inventory.list"),
        call<{ variable_sets: VariableSet[] }>("varset.list"),
    ]).then(([p, i, v]) => ({ projects: p.projects, inventories: i.inventories, sets: v.variable_sets })));
    const [editing, setEditing] = useState<Workflow | "new" | null>(null);
    const [launching, setLaunching] = useState<{ workflow: Workflow; inventory?: string } | null>(null);
    const [deleting, setDeleting] = useState<Workflow | null>(null);
    const templateById = new Map((templates.data?.templates ?? []).map(item => [item.id, item]));
    const projectNames = new Map((places.data?.projects ?? []).map(item => [item.id, item.name]));
    const inventoryNames = new Map((places.data?.inventories ?? []).map(item => [item.id, item.name]));
    const scheduleCount = new Map<string, number>();
    for (const { workflow_id: id } of schedules.data?.schedules ?? [])
        if (id) scheduleCount.set(id, (scheduleCount.get(id) ?? 0) + 1);
    // A starter is used by no run: it is not offered.
    const choices: Choices | null = templates.data && places.data ? {
        templates: templates.data.templates,
        projects: places.data.projects.filter(one => !one.starter),
        inventories: places.data.inventories.filter(one => !one.starter),
        sets: places.data.sets,
    } : null;
    const names: WorkflowNames = {
        template: id => templateById.get(id),
        project: id => projectNames.get(id) ?? "",
        inventory: id => id === EACH_STEPS_OWN ? t("Each step's own inventory") : inventoryNames.get(id) ?? "",
        schedules: id => scheduleCount.get(id) ?? 0,
        inventories: (choices?.inventories ?? []).map(one => one.id),
    };
    // A last run not over yet, on any inventory, is followed, so that its outcome shows.
    usePolling(list.reload, 3000, list.data?.workflows.some(item => Object.values(item.last_runs ?? {}).concat(item.last_run ?? [])
        .some(run => isActiveRun(run.status))) ?? false);

    // A workflow on no inventory of its own may be launched on one its steps all allow, by name.
    function inventoryChoices(workflow: Workflow): string[] {
        if (workflow.inventory_id) return [];
        const usable = (choices?.inventories ?? []).map(one => one.id);
        const offered = workflow.inventory_ids === null ? usable : workflow.inventory_ids.filter(id => usable.includes(id));
        const name = (id: string) => inventoryNames.get(id) ?? id;
        return [...offered].sort((a, b) => name(a).localeCompare(name(b), undefined, { numeric: true }));
    }

    return (
        <>
            <SectionHeader title={t("Workflows")}>
                <Button variant="secondary" onClick={list.reload}>{t("Refresh")}</Button>
                {can("workflow.create") && <Button variant="primary" onClick={() => setEditing("new")} isDisabled={!choices}>{t("New workflow")}</Button>}
            </SectionHeader>
            <ListState loaded={list} isEmpty={data => data.workflows.length === 0}
                emptyTitle={t("No workflows yet")}
                emptyBody={t("A workflow runs job templates one after the other: each step starts by how the steps before it ended.")}>
                {data => {
                    const used = (ids: string[], name: (id: string) => string) => [...new Set(ids)]
                        .map(id => ({ id, name: name(id) })).sort((a, b) => a.name.localeCompare(b.name));
                    const projects = used(data.workflows.flatMap(item => workflowProjects(item, names)), names.project);
                    const inventories = used(data.workflows.flatMap(item => workflowInventories(item, names.inventories))
                        .filter(id => id !== EACH_STEPS_OWN), names.inventory);
                    // A stored project or inventory that no workflow uses any more is not a
                    // filter, nor is the only one, whose select is not shown.
                    const view = {
                        ...stored,
                        project: projects.length > 1 && projects.some(item => item.id === stored.project) ? stored.project : "",
                        inventory: inventories.length > 1 && inventories.some(item => item.id === stored.inventory) ? stored.inventory : "",
                    };
                    const { groups, shown } = listWorkflows(data.workflows, view, names);
                    const grouped = view.groupBy !== "none";
                    const width = grouped ? 6 : 5;
                    const columns: WorkflowSort[] = ["name", "last_run"];
                    const sortBy = (column: WorkflowSort) => ({
                        columnIndex: columns.indexOf(column),
                        sortBy: { index: columns.indexOf(view.sort), direction: view.descending ? "desc" as const : "asc" as const },
                        onSort: (_e: unknown, _index: number, direction: "asc" | "desc") => setView({ ...view, sort: column, descending: direction === "desc" }),
                    });
                    const title = (group: WorkflowGroup) => view.groupBy === "outcome" ? outcomeNames[group.key as Outcome] : group.name;

                    const runLink = (run: WorkflowRun) => (
                        <Button variant="link" isInline onClick={() => openRun(run.id)}>
                            <span className="pf-v6-u-text-nowrap"><RunStatusLabel status={run.status} warnings={run.warnings} /> <When inline seconds={run.created_at} /></span>
                        </Button>
                    );
                    // Under an inventory, or filtered on one, the last run there, or the last elsewhere, muted;
                    // otherwise the last on any and, of one that may run on several, the last on each.
                    const inventoryOrOwn = (id: string) => id === EACH_STEPS_OWN ? t("Each step's own") : names.inventory(id);
                    const lastRunCell = (workflow: Workflow, where?: string) => {
                        const run = lastWorkflowRun(workflow, where);
                        const any = workflow.last_run;
                        if (where !== undefined && !run && any) {
                            const on = Object.entries(workflow.last_runs ?? {}).find(([, one]) => one.id === any.id)?.[0];
                            const inventory = on === undefined ? "" : on === EACH_STEPS_OWN ? t("the inventory of each step") : names.inventory(on);
                            return (
                                <div>
                                    {t("Never here")}
                                    <div className="pf-v6-u-font-size-sm pf-v6-u-text-color-subtle">
                                        {t("Last on {{inventory}}:", { inventory: inventory || t("an inventory deleted") })} {runLink(any)}
                                    </div>
                                </div>
                            );
                        }
                        const byName = where === undefined ? workflowInventoriesByName(workflow, names.inventories, names.inventory) : [];
                        return (
                            <div>
                                {run ? runLink(run) : t("Never")}
                                {byName.length > 1 && <InventoryOutcomes outcomes={outcomesByInventory(workflow.last_runs, byName)} name={inventoryOrOwn} />}
                            </div>
                        );
                    };

                    // where: the inventory it is listed under or the list is filtered on, if any (rowInventory).
                    const row = (workflow: Workflow, open: boolean, where?: string) => {
                        const count = names.schedules(workflow.id);
                        const asks = workflow.nodes.some(node => stepAsksApproval(node, names.template));
                        return (
                            <Tr key={workflow.id} isHidden={grouped && !open}>
                                {grouped && <Td />}
                                <Td dataLabel={t("Name")}>
                                    {/* One block: on a narrow screen the cell is a grid, which would stretch each label. */}
                                    <div>
                                        {workflow.name}
                                        {asks && <Label isCompact color="purple" style={{ marginInlineStart: "0.5rem" }}>{t("Approval")}</Label>}
                                        {workflow.description && <Content component="small" style={{ display: "block" }}>{workflow.description}</Content>}
                                        {(workflow.project_id || workflow.inventory_id || (workflow.launch_inventory_ids ?? []).length > 0) && (
                                            <Flex gap={{ default: "gapSm" }} style={{ marginBlockStart: "0.25rem" }}>
                                                {workflow.project_id && <Label isCompact color="blue">{t("Project")}: {names.project(workflow.project_id)}</Label>}
                                                {workflow.inventory_id && <Label isCompact color="teal">{t("Inventory")}: {names.inventory(workflow.inventory_id)}</Label>}
                                                {(workflow.launch_inventory_ids ?? []).length > 0 && (
                                                    <Label isCompact color="teal">
                                                        {t("Inventories")}: {(workflow.launch_inventory_ids ?? []).map(id => names.inventory(id) || id)
                                                            .sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).join(", ")}
                                                    </Label>
                                                )}
                                            </Flex>
                                        )}
                                    </div>
                                </Td>
                                <Td dataLabel={t("Steps")}>
                                    <StepColumns columns={stepColumns(workflow.nodes, workflow.edges, node => stepName(node, names),
                                        node => stepApproval(node, names.template))} />
                                </Td>
                                <Td dataLabel={t("Last run")}>{lastRunCell(workflow, where)}</Td>
                                <Td dataLabel={t("Schedules")}>
                                    {count > 0 && <Button variant="link" isInline onClick={() => cockpit.location.go(["schedules"])}>{count}</Button>}
                                </Td>
                                <Td isActionCell>
                                    <Flex gap={{ default: "gapSm" }} flexWrap={{ default: "nowrap" }} justifyContent={{ default: "justifyContentFlexEnd" }}>
                                        {can("workflow.launch") && <Button variant="secondary" size="sm"
                                            onClick={() => setLaunching({ workflow, inventory: where })}>{t("Launch")}</Button>}
                                        {can("workflow.update") && (
                                            <ActionsColumn items={[
                                                { title: t("Edit"), onClick: () => setEditing(workflow), isDisabled: !choices },
                                                { title: t("Delete"), onClick: () => setDeleting(workflow) },
                                            ]} />
                                        )}
                                    </Flex>
                                </Td>
                            </Tr>
                        );
                    };

                    return (
                        <>
                            <WorkflowsToolbar view={view} onChange={setView} projects={projects} inventories={inventories} groups={groups}
                                shown={shown} total={data.workflows.length} />
                            {shown === 0 ? (
                                <NothingMatches title={t("No workflow matches the filters")} onClearAll={() => setView(withoutWorkflowFilters(view))} />
                            ) : (
                                <Table variant="compact" aria-label={t("Workflows")}>
                                    <Thead>
                                        <Tr>
                                            {grouped && <Th screenReaderText={t("Group")} />}
                                            <Th sort={sortBy("name")}>{t("Name")}</Th><Th>{t("Steps")}</Th>
                                            <Th sort={sortBy("last_run")}>{t("Last run")}</Th><Th modifier="fitContent">{t("Schedules")}</Th>
                                            <Th screenReaderText={t("Actions")} />
                                        </Tr>
                                    </Thead>
                                    {grouped ? groups.map(group => {
                                        const open = isWorkflowGroupOpen(view, group);
                                        return (
                                            <Tbody key={group.key} isExpanded={open}>
                                                <GroupRow title={title(group)} count={t("workflows_count", { count: group.items.length })} open={open} width={width}
                                                    onToggle={() => setView(withWorkflowGroupsOpen(view, [group], !open))} />
                                                {group.items.map(workflow => row(workflow, open, rowInventory(view, group.key)))}
                                            </Tbody>
                                        );
                                    }) : <Tbody>{groups[0].items.map(workflow => row(workflow, true, rowInventory(view, "")))}</Tbody>}
                                </Table>
                            )}
                        </>
                    );
                }}
            </ListState>
            {editing && choices && (
                <WorkflowModal workflow={editing === "new" ? undefined : editing} choices={choices}
                    onClose={() => setEditing(null)} onDone={list.reload} />
            )}
            {launching && (
                <LaunchWorkflowModal workflow={launching.workflow} inventories={inventoryChoices(launching.workflow)} names={inventoryNames}
                    initial={launching.inventory} onClose={() => setLaunching(null)} onLaunched={list.reload}
                    kept={stepsWithOwnValues(launching.workflow.nodes).map(node => stepName(node, names))}
                    steps={<StepColumns columns={stepColumns(launching.workflow.nodes, launching.workflow.edges, node => stepName(node, names),
                        node => stepApproval(node, names.template))} />} />
            )}
            {deleting && (
                <ConfirmDelete what={t("Its past runs stay.")} name={deleting.name}
                    onDelete={async () => { await call("workflow.delete", { id: deleting.id }); list.reload(); setDeleting(null); }}
                    onClose={() => setDeleting(null)} />
            )}
        </>
    );
}

// The inventory every step of a run is to be on, or each step's own.
// initial: the inventory of the group it was launched from ("" each step's own).
// With no inventory to choose it is still asked, with the steps in sight:
// a launch from the list never starts a chain of runs at one click.
function LaunchWorkflowModal({ workflow, inventories, names, initial, steps, kept, onClose, onLaunched }: {
    workflow: Workflow; inventories: string[]; names: Map<string, string>; initial?: string; steps: React.ReactNode; kept: string[];
    onClose: () => void; onLaunched: () => void;
}) {
    const { t } = useTranslation();
    const [inventoryId, setInventoryId] = useState(initial && inventories.includes(initial) ? initial : "");
    const [values, setValues] = useState(() => workflowValueFields(workflow));
    const needed = workflow.needs_inventory;

    async function submit() {
        const run = await call<Run>("workflow.launch", {
            id: workflow.id, ...(inventoryId ? { inventory_id: inventoryId } : {}), ...replacedValues(workflow, values),
        });
        announceRun(run.id, run.title, run.status);
        onLaunched();
        onClose();
    }

    return (
        <FormModal title={t("Launch {{name}}", { name: workflow.name })} submitLabel={t("Launch")} onSubmit={submit} onClose={onClose}
            isDisabled={needed && !inventoryId}>
            {inventories.length > 0
                ? (
                    <FormGroup label={t("Inventory")} isRequired={needed} fieldId="wfl-inventory">
                        <FormSelect id="wfl-inventory" value={inventoryId} onChange={(_e, value) => setInventoryId(value)}>
                            {needed
                                ? !inventoryId && <FormSelectOption value="" label={t("Choose an inventory")} isPlaceholder />
                                : <FormSelectOption value="" label={t("Each step's own")} />}
                            {inventories.map(id => <FormSelectOption key={id} value={id} label={names.get(id) ?? id} />)}
                        </FormSelect>
                        <FormHelperText><HelperText><HelperTextItem>
                            {(workflow.launch_inventory_ids ?? []).length
                                ? t("Every step runs on the inventory chosen, among those the workflow lists.")
                                : t("Every step runs on the inventory chosen; the list has those all of its job templates allow.")}
                        </HelperTextItem></HelperText></FormHelperText>
                    </FormGroup>
                )
                : (
                    <Content component="p">
                        {workflow.inventory_id
                            ? t("Every step runs on {{inventory}}.", { inventory: names.get(workflow.inventory_id) ?? workflow.inventory_id })
                            : t("Each step runs on the inventory of its job template.")}
                    </Content>
                )}
            <WorkflowValuesSection id="wfl-values" workflow={workflow} fields={values} onChange={setValues} kept={kept} />
            <FormGroup label={t("Steps in order")} fieldId="wfl-steps" role="group">{steps}</FormGroup>
        </FormModal>
    );
}

const STATE_TONE: Record<StepState, Tone | null> = {
    success: "good", failure: "bad", active: null, ready: null, waiting: null, skipped: null,
};

function StepStateLabel({ node }: { node: WorkflowProgress["nodes"][number] }) {
    const { t } = useTranslation();
    if (node.run) return <RunStatusLabel status={node.run.status} warnings={node.run.warnings} />;
    const text: Record<StepState, string> = {
        success: t("Successful"), failure: t("Could not start"), active: t("Running"), ready: t("Starting"),
        waiting: t("Not yet"), skipped: t("Not run"),
    };
    const tone = STATE_TONE[node.state];
    return tone ? <StatusLabel tone={tone}>{text[node.state]}</StatusLabel> : <Label isCompact color="grey">{text[node.state]}</Label>;
}

// The progress of a workflow run, asked again until it answers, then while the run goes on.
export function useWorkflowProgress(id: string): Loaded<WorkflowProgress> {
    const progress = useLoad(() => call<WorkflowProgress>("workflow.progress", { id }));
    const running = progress.data ? progress.data.run.status === "running" : true;
    usePolling(progress.reload, 2000, running);
    return progress;
}

// The steps of a workflow run, in layers: each after those it follows.
export function WorkflowSteps({ id }: { id: string }) {
    return <WorkflowStepsView id={id} progress={useWorkflowProgress(id)} />;
}

// A step's name opens its run's page; given onShow, it shows the step's
// output where the steps are instead (shown: the step whose it is).
// With graph, the steps are drawn as a graph where it fits (WorkflowGraph.tsx).
export function WorkflowStepsView({ id, progress, shown = "", onShow, graph = false }: {
    id: string; progress: Loaded<WorkflowProgress>; shown?: string; onShow?: (step: string) => void; graph?: boolean;
}) {
    const { t, i18n } = useTranslation();
    const can = useCan();
    const conditions = useConditions();
    const [error, setError] = useState<string | null>(null);

    if (progress.error && !progress.data) return <Alert variant="danger" isInline title={progress.error.message} />;
    if (!progress.data) return null;
    const data = progress.data;
    const byId = new Map(data.nodes.map(node => [node.id, node]));
    const name = (node: WorkflowProgress["nodes"][number]) => node.name || node.run?.title || node.id;
    const columns = layers(data.nodes.map(node => node.id), data.edges);
    const summary = stepsSummary(data.nodes);
    const now = Date.now() / 1000;
    const resumable = ["failed", "error", "canceled"].includes(data.run.status) && can("workflow.resume");
    const states = new Map(data.nodes.map(node => [node.id, node.state]));
    const ended = data.run.status !== "running";

    async function resume() {
        setError(null);
        try {
            const run = await call<Run>("workflow.resume", { id });
            announceRun(run.id, run.title, run.status);
        } catch (ex) {
            setError(message(ex));
        }
    }

    // A step: its state, where and when it ran, and how it is reached unless
    // the line drawn to it says it. The one running is marked as current.
    function card(nodeId: string) {
        const node = byId.get(nodeId)!;
        const outcome = stepOutcome(node);
        const after = plainLink(nodeId, columns, data.edges) ? [] : data.edges.filter(edge => edge.to === nodeId);
        const small = (key: string, text: React.ReactNode, style?: React.CSSProperties) =>
            <Content key={key} component="small" style={{ display: "block", ...style }}>{text}</Content>;
        return (
            <Card isCompact className={`fleet-wf-step fleet-wf-${outcome}${onShow && shown === nodeId ? " fleet-wf-shown" : ""}`}
                aria-current={outcome === "current" ? "step" : undefined}>
                <CardTitle>
                    {node.run
                        ? onShow
                            ? <Button variant="link" isInline aria-pressed={shown === nodeId} onClick={() => onShow(nodeId)}>{name(node)}</Button>
                            : <Button variant="link" isInline onClick={() => openRun(node.run!.id)}>{name(node)}</Button>
                        : name(node)}
                </CardTitle>
                <CardBody>
                    <StepStateLabel node={node} />
                    {node.carried && <Label isCompact color="blue" style={{ marginInlineStart: "0.5rem" }}>{t("Done before")}</Label>}
                    {node.approval !== "none" && <span style={{ marginInlineStart: "0.5rem" }}><ApprovalModeLabel mode={node.approval} color="orange" /></span>}
                    {node.inventory && !summary.inventory && small("inventory", <>{t("Inventory")}: {node.inventory}</>)}
                    {node.limit && small("limit", <code>{node.limit}</code>)}
                    {node.run?.revision && small("revision", <>{t("Revision")}: <code>{node.run.revision.slice(0, 10)}</code></>)}
                    {node.run?.started_at && small("when", `${formatTime(node.run.started_at, i18n.language)} · ${runDuration(node.run, now)}`)}
                    {after.map(edge => small(edge.from, t("after {{step}}, if it {{condition}}", { step: name(byId.get(edge.from)!), condition: conditions[edge.condition] })))}
                    {node.error && small("error", node.error, { color: "var(--pf-t--global--text--color--status--danger--default)" })}
                </CardBody>
            </Card>
        );
    }

    return (
        <>
            <StaleAlert loaded={progress} />
            {error && <Alert variant="danger" isInline title={error} style={{ marginBottom: "1rem" }} />}
            {data.resumed_from && (
                <Content component="p">
                    {t("Resumed from")} <Button variant="link" isInline onClick={() => openRun(data.resumed_from!)}>{data.resumed_from}</Button>
                </Content>
            )}
            {(data.mixed_revisions ?? []).map(project => (
                <Alert key={project.project_id} variant="warning" isInline style={{ marginBottom: "1rem" }}
                    title={t("Steps of {{project}} ran at different revisions: {{revisions}}", {
                        project: project.project || project.project_id,
                        revisions: project.revisions.map(revision => revision.slice(0, 10)).join(", "),
                    })}>
                    {t("The project changed while the workflow went on: steps meant to work together may not have.")}
                </Alert>
            ))}
            <Content component="p" className="fleet-wf-summary">
                {[
                    t("steps_successful_count", { count: summary.count, successful: summary.successful }),
                    summary.warnings > 0 && t("steps_warnings_count", { count: summary.warnings }),
                    summary.failed > 0 && t("steps_failed_count", { count: summary.failed }),
                    summary.notRun > 0 && t("steps_not_run_count", { count: summary.notRun }),
                    summary.inventory && `${t("Inventory")}: ${summary.inventory}`,
                ].filter(Boolean).join(" · ")}
            </Content>
            {/* Across, a column per layer where they all fit, else down: see .fleet-wf in app.scss. */}
            <StepsShape nodes={data.nodes.map(node => node.id)} edges={data.edges} graph={graph} card={card} state={edge => linkState(edge, states, ended)} list={
                <ol className={`fleet-wf-steps fleet-wf-cols-${columns.length}`} aria-label={t("Steps")}>
                    {columns.map((column, index) => (
                        <li key={index} className="fleet-wf-layer">
                            {column.length === 1
                                ? card(column[0])
                                : <ul className="fleet-wf-group">{column.map(nodeId => <li key={nodeId}>{card(nodeId)}</li>)}</ul>}
                        </li>
                    ))}
                </ol>
            } />
            {resumable && (
                <div style={{ marginBlockStart: "1rem" }}>
                    <Button variant="secondary" onClick={resume}>{t("Resume from the failed steps")}</Button>
                </div>
            )}
        </>
    );
}
